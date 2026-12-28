#region Using directives
using System;
using System.Collections.Concurrent;
using System.Data.Odbc;
using System.Globalization;
using System.Threading;
using System.Threading.Tasks;
using FTOptix.HMIProject;
using FTOptix.NetLogic;
using UAManagedCore;
#endregion

/// <summary>
/// Simula la extrusora Naltech sin PLC y escribe a SQL Server por ODBC.
///
/// Cada tick (1 s):
///  - evoluciona la telemetria segun las fallas activas (variables Falla* del modelo),
///  - acumula la produccion del turno y calcula los 5 KPIs,
///  - publica textos, colores y angulo para el HMI,
///  - encola telemetria/produccion y aperturas/cierres de parada para el hilo SQL.
///
/// La escritura a SQL Server corre en un hilo aparte (SqlLoop) para no bloquear la
/// simulacion si la base de datos no responde. Si no hay SQL, la demo sigue corriendo
/// (SqlOk = false).
///
/// El dashboard web (dashboard/lib/kpi.ts) repite formulas y metas: si cambian aqui, cambiar alla.
/// </summary>
public class SimuladorMezcladora : BaseNetLogic
{
    // ---- Configuracion ----
    private const double TickSeg = 1.0;
    private const double CapacidadTnh = 5.0;   // capacidad nominal t/h
    private const double FactorPlan = 0.90;    // plan = 90% de la capacidad
    private const double SegDisparo = 3.0;     // la proteccion tarda esto en cortar un motor sobrecargado

    // Valores nominales (operacion sana)
    private const double NomRpm = 300.0, NomTemp = 85.0, NomAmp = 120.0;
    private const double NomVib = 2.0, NomPres = 40.0;
    private static double NomFlujo => CapacidadTnh;

    // Colores por defecto de los componentes (coinciden con Maquina.yaml)
    private const string ColBarril = "#8a96a3", ColMotor = "#4c5a70";
    private const string ColRodam = "#66717f", ColTolva = "#66717f";
    private const string Rojo = "#bf616a", Verde = "#a3be8c", Naranja = "#ebcb8b", Gris = "#66717f";

    // Catalogo de fallas: variable del modelo -> motivo, componente, si detiene produccion
    private sealed class DefFalla
    {
        public string Var, Motivo, Componente;
        public string Aviso;    // texto que ve el operador en el HMI
        public bool Detiene;
    }

    private static readonly DefFalla[] Fallas =
    {
        new DefFalla { Var = "FallaSobretemp", Aviso = "Sobretemperatura del barril",  Motivo = "Sobretemperatura del barril",             Componente = "Barril/Resistencias",  Detiene = false },
        new DefFalla { Var = "FallaSobrecarga", Aviso = "Sobrecarga del motor / atasco del tornillo", Motivo = "Sobrecarga del motor / atasco del tornillo", Componente = "Motor/Tornillo",    Detiene = true  },
        new DefFalla { Var = "FallaVibracion", Aviso = "Vibración excesiva en el rodamiento",  Motivo = "Vibracion excesiva",                       Componente = "Rodamiento",           Detiene = false },
        new DefFalla { Var = "FallaEmergencia", Aviso = "Paro de emergencia activado", Motivo = "Parada de emergencia",                     Componente = "Maquina",              Detiene = true  },
        new DefFalla { Var = "FallaBajaAlim", Aviso = "Baja alimentación: revisar la tolva",   Motivo = "Baja alimentacion (tolva vacia)",          Componente = "Tolva/Alimentador",    Detiene = false },
    };

    private struct ParadaEvt
    {
        public bool Abrir;
        public DateTime Ts;
        public string Motivo, Componente;
        public double Minutos;
        public string Clave;   // nombre de la falla, para casar apertura/cierre
    }

    private readonly object bloqueo = new object();
    private readonly Random rnd = new Random();
    private readonly ConcurrentQueue<ParadaEvt> colaParadas = new ConcurrentQueue<ParadaEvt>();
    private readonly System.Collections.Generic.Dictionary<string, DateTime> paradaIni =
        new System.Collections.Generic.Dictionary<string, DateTime>();
    private readonly System.Collections.Generic.Dictionary<string, long> paradaId =
        new System.Collections.Generic.Dictionary<string, long>();

    private IUANode maquina, dash;
    private PeriodicTask tareaSim, tareaSql, tareaAnim;
    private int cuadro;
    private int sqlOcupado;

    // Estado anterior de cada falla, para detectar flancos
    private readonly System.Collections.Generic.Dictionary<string, bool> fallaPrev =
        new System.Collections.Generic.Dictionary<string, bool>();

    // Telemetria viva
    private double rpm, tempC, amp, vib, pres, flujo, nivelTolva = 100.0, angulo;
    private double segSobrecarga;     // tiempo con el motor sobrecargado
    private bool motorDisparado;      // la proteccion ya corto el motor

    // Acumuladores del turno
    private double tnProducidas, tnTeoricas, tnPlan, tnConformes, minPlanificados, minParada;

    // Conexion ODBC (solo la usa SqlLoop)
    private OdbcConnection conn;
    private bool sqlListo;

    public override void Start()
    {
        maquina = Project.Current.Get("Model/Maquina");
        dash = Project.Current.Get("Model/Dashboard");

        foreach (var f in Fallas)
            fallaPrev[f.Var] = false;

        Reiniciar();

        tareaSim = new PeriodicTask(Ciclo, (int)(TickSeg * 1000), LogicObject);
        tareaSim.Start();

        tareaAnim = new PeriodicTask(Animar, 120, LogicObject);
        tareaAnim.Start();

        tareaSql = new PeriodicTask(SqlLoop, (int)(TickSeg * 1000), LogicObject);
        tareaSql.Start();
    }

    public override void Stop()
    {
        tareaSim?.Dispose();
        tareaAnim?.Dispose();
        tareaSql?.Dispose();
        try { conn?.Close(); } catch { }
    }

    #region Comandos (llamados desde botones del HMI)
    /// <summary>Apaga todas las fallas y rellena la tolva.</summary>
    [ExportMethod]
    public void Reparar()
    {
        lock (bloqueo)
        {
            foreach (var f in Fallas)
                Escribir(f.Var, false);
            nivelTolva = 100.0;
        }
    }

    /// <summary>Reinicia los acumuladores del turno (KPIs a cero).</summary>
    [ExportMethod]
    public void Reiniciar()
    {
        lock (bloqueo)
        {
            tnProducidas = tnTeoricas = tnPlan = tnConformes = 0;
            minPlanificados = minParada = 0;
            nivelTolva = 100.0;
            angulo = 0;
            minutos.Clear();
            minutoActual = DateTime.MinValue;
        }
    }
    #endregion

    // Avanza el cuadro (0-7) del tornillo y de la caida de producto
    private void Animar()
    {
        if (!Bool("Girando"))
            return;
        cuadro = (cuadro + 1) % 8;
        Escribir("Cuadro", cuadro);
    }

    private void Ciclo()
    {
        lock (bloqueo)
        {
            try
            {
                Avanzar();
                Publicar();
                PublicarDashboard();
            }
            catch (Exception e)
            {
                Log.Error("SimuladorMezcladora", e.Message);
            }
        }
    }

    // ---- paso de simulacion (equivale a Maquina.step de simulator.py) ----
    private void Avanzar()
    {
        bool fSobretemp = Bool("FallaSobretemp");
        bool fSobrecarga = Bool("FallaSobrecarga");
        bool fVibracion = Bool("FallaVibracion");
        bool fEmergencia = Bool("FallaEmergencia");
        bool fBajaAlim = Bool("FallaBajaAlim");

        DetectarParadas();

        // El motor sobrecargado sigue girando con el amperaje alto hasta que actua la proteccion
        segSobrecarga = fSobrecarga ? segSobrecarga + TickSeg : 0;
        motorDisparado = segSobrecarga > SegDisparo;
        bool detenida = motorDisparado || fEmergencia;
        bool hayFalla = fSobretemp || fSobrecarga || fVibracion || fEmergencia || fBajaAlim;

        // Telemetria base con ruido 3%
        rpm = Ruido(NomRpm, 0.03);
        tempC = Ruido(NomTemp, 0.03);
        amp = Ruido(NomAmp, 0.03);
        vib = Ruido(NomVib, 0.03);
        pres = Ruido(NomPres, 0.03);
        flujo = Ruido(NomFlujo, 0.03);

        // Efecto de cada falla
        if (fSobretemp) tempC = Ruido(118.0, 0.03);
        if (fVibracion) vib = Ruido(8.5, 0.10);
        if (fSobrecarga) amp = Ruido(185.0, 0.05);
        if (fBajaAlim)
        {
            nivelTolva = Math.Max(0.0, nivelTolva - 2.0);
            flujo = Ruido(CapacidadTnh * 0.35, 0.08);
            pres = Ruido(26.0, 0.05);
        }
        else
        {
            nivelTolva = Math.Min(100.0, nivelTolva + 1.0);
        }

        if (detenida)
        {
            rpm = 0; flujo = 0; pres = 0;
            amp = Ruido(5.0, 0.3);
        }

        // ---- acumular produccion del tick ----
        double dtH = TickSeg / 3600.0;
        minPlanificados += TickSeg / 60.0;
        tnTeoricas += CapacidadTnh * dtH;
        tnPlan += CapacidadTnh * FactorPlan * dtH;

        if (detenida)
        {
            minParada += TickSeg / 60.0;
        }
        else
        {
            double prod = flujo * dtH;
            tnProducidas += prod;
            double tasa = 0.99;
            if (fSobretemp) tasa -= 0.08;
            if (fVibracion) tasa -= 0.05;
            tnConformes += prod * Math.Max(0.80, tasa);
        }

        // Giro del tornillo
        if (!detenida)
            angulo = (angulo + 12.0) % 360.0;
    }

    // Detecta flancos de las fallas y encola apertura/cierre de parada para SQL
    private void DetectarParadas()
    {
        DateTime ahora = DateTime.Now;
        foreach (var f in Fallas)
        {
            bool actual = Bool(f.Var);
            bool previo = fallaPrev[f.Var];
            if (actual == previo)
                continue;

            fallaPrev[f.Var] = actual;
            if (actual)
            {
                paradaIni[f.Var] = ahora;
                ultimas.Insert(0, new FallaVista { Var = f.Var, Aviso = f.Aviso, Inicio = ahora });
                if (ultimas.Count > NumFallas) ultimas.RemoveAt(NumFallas);
                colaParadas.Enqueue(new ParadaEvt { Abrir = true, Ts = ahora, Motivo = f.Motivo, Componente = f.Componente, Clave = f.Var });
            }
            else
            {
                DateTime ini = paradaIni.TryGetValue(f.Var, out var v) ? v : ahora;
                double mins = (ahora - ini).TotalMinutes;
                var vista = ultimas.Find(u => u.Var == f.Var && u.Fin == null);
                if (vista != null) vista.Fin = ahora;
                colaParadas.Enqueue(new ParadaEvt { Abrir = false, Ts = ahora, Minutos = mins, Clave = f.Var });
            }
        }
    }

    #region Dashboard
    private const int NumMinutos = 30, NumFallas = 5;
    private const double MetaCumpl = 0.95, MetaOee = 0.75, MetaDisp = 0.90, MetaRend = 0.85, MetaCal = 0.95;

    // Acumuladores del turno en un instante; la resta de dos da lo ocurrido entre ellos
    private struct Acum
    {
        public double Prod, Teor, Plan, Conf, Min, Parada;

        public static Acum operator -(Acum a, Acum b) => new Acum
        {
            Prod = a.Prod - b.Prod, Teor = a.Teor - b.Teor, Plan = a.Plan - b.Plan,
            Conf = a.Conf - b.Conf, Min = a.Min - b.Min, Parada = a.Parada - b.Parada
        };

        public double Disp => Div(Min - Parada, Min);
        // Teor crece tambien con la maquina parada: se mide solo contra el tiempo operado,
        // si no cada parada se descontaria dos veces en el OEE
        public double Operado => Teor * Disp;
        public double Rend => Div(Prod, Operado);
        public double Cal => Div(Conf, Prod);
        public double Oee => Disp * Rend * Cal;
        public double Cumpl => Div(Prod, Plan);
    }

    private sealed class FallaVista
    {
        public string Var, Aviso;
        public DateTime Inicio;
        public DateTime? Fin;
        public bool SinCierre;   // quedo abierta en una ejecucion anterior
    }

    private sealed class PuntoMinuto
    {
        public DateTime Hora;
        public double Oee;
    }

    private readonly System.Collections.Generic.List<PuntoMinuto> minutos = new System.Collections.Generic.List<PuntoMinuto>();
    private readonly System.Collections.Generic.List<FallaVista> ultimas = new System.Collections.Generic.List<FallaVista>();
    private DateTime minutoActual = DateTime.MinValue;
    private Acum inicioMinuto, anterior;
    private bool fallasLeidas;

    private static double Div(double a, double b) => b != 0 ? a / b : 0.0;

    private void PublicarDashboard()
    {
        var a = new Acum { Prod = tnProducidas, Teor = tnTeoricas, Plan = tnPlan, Conf = tnConformes, Min = minPlanificados, Parada = minParada };

        // Punto del minuto en curso: se recalcula en cada tick hasta que cambia el minuto
        DateTime ahora = DateTime.Now;
        DateTime minuto = ahora.Date.AddMinutes(Math.Floor(ahora.TimeOfDay.TotalMinutes));
        if (minuto != minutoActual)
        {
            inicioMinuto = minutoActual == DateTime.MinValue ? new Acum() : anterior;
            minutoActual = minuto;
            minutos.Add(new PuntoMinuto { Hora = minuto });
            if (minutos.Count > NumMinutos)
                minutos.RemoveAt(0);
        }
        anterior = a;
        minutos[minutos.Count - 1].Oee = (a - inicioMinuto).Oee;

        double difPlan = a.Prod - a.Plan;
        EscribirDash("ProduccionTxt", a.Prod.ToString("0.00") + " t");
        EscribirDash("ProduccionMeta", "Plan " + a.Plan.ToString("0.00") + " t   " + Signo(difPlan) + Math.Abs(difPlan).ToString("0.00") + " t");
        EscribirDash("ProduccionBien", difPlan >= 0);
        Kpi("Cumplimiento", a.Cumpl, MetaCumpl);
        Kpi("Oee", a.Oee, MetaOee);
        Kpi("Disponibilidad", a.Disp, MetaDisp);
        Kpi("Rendimiento", a.Rend, MetaRend);
        Kpi("Calidad", a.Cal, MetaCal);
        PublicarCalculos(a);
        EscribirDash("OeeAguja", (float)(Math.Max(0, Math.Min(1, a.Oee)) * 100));
        EscribirDash("OeeZona", ZonaOee(a.Oee));

        EscribirDash("OeeAhora", "Minuto actual: " + Pct(minutos[minutos.Count - 1].Oee));
        // El minuto mas reciente queda siempre a la derecha
        for (int i = 0; i < NumMinutos; i++)
        {
            int k = i - (NumMinutos - minutos.Count);
            // Minimo visible: un minuto en 0 % debe distinguirse de uno sin datos
            double v = k < 0 ? 0 : Math.Max(1.5, Math.Min(100, minutos[k].Oee * 100));
            EscribirDash("Min" + i.ToString("00"), (float)v);
            EscribirDash("Bajo" + i.ToString("00"), k >= 0 && minutos[k].Oee < MetaOee);
            if (i % 5 == 4)
                EscribirDash("Hora" + (i / 5), k < 0 ? "" : minutos[k].Hora.ToString("HH:mm"));
        }

        double pDisp = (a.Teor - a.Operado) * 1000, pRend = Math.Max(0, a.Operado - a.Prod) * 1000, pCal = (a.Prod - a.Conf) * 1000;
        double mayor = Math.Max(1, Math.Max(pDisp, Math.Max(pRend, pCal)));
        Perdida("Disp", pDisp, mayor);
        Perdida("Rend", pRend, mayor);
        Perdida("Cal", pCal, mayor);

        for (int i = 0; i < NumFallas; i++)
        {
            var f = i < ultimas.Count ? ultimas[i] : null;
            string pre = "Falla" + i;
            EscribirDash(pre + "Inicio", f == null ? "" : f.Inicio.ToString("dd/MM HH:mm:ss"));
            EscribirDash(pre + "Motivo", f == null ? (i == 0 ? "Sin fallas registradas" : "") : f.Aviso);
            EscribirDash(pre + "Duracion", f == null ? "" : f.SinCierre ? "Sin cierre" : Duracion((f.Fin ?? ahora) - f.Inicio) + (f.Fin == null ? " (activa)" : ""));
            EscribirDash(pre + "Activa", f != null && f.Fin == null && !f.SinCierre);
        }
    }

    private static string Pct(double v) => (v * 100).ToString("0.0") + " %";
    private static string Signo(double v) => v >= 0 ? "+" : "-";
    private static string Duracion(TimeSpan t) =>
        t.TotalSeconds < 60 ? (int)t.TotalSeconds + " s" : (int)t.TotalMinutes + " min " + t.Seconds + " s";

    private void Kpi(string nombre, double valor, double meta)
    {
        double dif = (valor - meta) * 100;
        EscribirDash(nombre + "Txt", Pct(valor));
        EscribirDash(nombre + "Meta", "Meta " + (meta * 100).ToString("0") + " %   " + Signo(dif) + Math.Abs(dif).ToString("0.0") + " pts");
        EscribirDash(nombre + "Bien", valor >= meta);
    }

    // Formula de cada KPI con los valores del momento, para la pantalla Guia.
    // Si cambia una formula en Acum hay que cambiarla tambien aqui y en los textos de la Guia.
    private void PublicarCalculos(Acum a)
    {
        EscribirDash("OeeCalc", Pct(a.Disp) + " × " + Pct(a.Rend) + " × " + Pct(a.Cal) + " = " + Pct(a.Oee));
        EscribirDash("DisponibilidadCalc", "(" + Min(a.Min) + " − " + Min(a.Parada) + ") ÷ " + Min(a.Min) + " = " + Pct(a.Disp));
        EscribirDash("RendimientoCalc", Kg(a.Prod) + " ÷ (" + Kg(a.Teor) + " × " + Pct(a.Disp) + ") = " + Pct(a.Rend));
        EscribirDash("CalidadCalc", Kg(a.Conf) + " ÷ " + Kg(a.Prod) + " = " + Pct(a.Cal));
        EscribirDash("CumplimientoCalc", Kg(a.Prod) + " ÷ " + Kg(a.Plan) + " = " + Pct(a.Cumpl));
    }

    // Mismos limites que las zonas dibujadas en ProjectFiles/HMI/oee_arco.svg
    private static string ZonaOee(double v) =>
        v < 0.25 ? "Crítico" : v < 0.55 ? "Por mejorar" : v < 0.70 ? "Típico" : v < 0.85 ? "Alto" : "Clase mundial";

    private static string Kg(double t) => (t * 1000).ToString("0.0") + " kg";
    private static string Min(double m) => m.ToString("0.00") + " min";

    private void Perdida(string nombre, double kg, double mayor)
    {
        EscribirDash("Perdida" + nombre + "Pct", (float)(kg / mayor * 100));
        EscribirDash("Perdida" + nombre + "Txt", kg.ToString("0.0") + " kg");
    }

    // Completa la lista con las fallas de ejecuciones anteriores (una vez, desde el hilo SQL)
    private void LeerFallasPrevias()
    {
        var previas = new System.Collections.Generic.List<FallaVista>();
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "SELECT TOP " + NumFallas + " ts_inicio, ts_fin, motivo FROM dbo.Paradas ORDER BY id DESC";
            using (var r = cmd.ExecuteReader())
                while (r.Read())
                {
                    string motivo = r.IsDBNull(2) ? "" : r.GetString(2);
                    var def = Array.Find(Fallas, f => f.Motivo == motivo);
                    previas.Add(new FallaVista
                    {
                        Inicio = r.GetDateTime(0),
                        Fin = r.IsDBNull(1) ? (DateTime?)null : r.GetDateTime(1),
                        SinCierre = r.IsDBNull(1),
                        Aviso = def == null ? motivo : def.Aviso
                    });
                }
        }
        lock (bloqueo)
        {
            foreach (var f in previas)
                if (ultimas.Count < NumFallas)
                    ultimas.Add(f);
        }
        fallasLeidas = true;
    }
    #endregion

    private void Publicar()
    {
        bool fSobretemp = Bool("FallaSobretemp");
        bool fSobrecarga = Bool("FallaSobrecarga");
        bool fVibracion = Bool("FallaVibracion");
        bool fEmergencia = Bool("FallaEmergencia");
        bool fBajaAlim = Bool("FallaBajaAlim");
        bool detenida = motorDisparado || fEmergencia;
        bool hayFalla = fSobretemp || fSobrecarga || fVibracion || fEmergencia || fBajaAlim;

        // Valores numericos
        Escribir("Rpm", (float)rpm);
        Escribir("TempC", (float)tempC);
        Escribir("Amperaje", (float)amp);
        Escribir("Vibracion", (float)vib);
        Escribir("Presion", (float)pres);
        Escribir("FlujoTnh", (float)flujo);
        Escribir("NivelTolva", (float)nivelTolva);
        Escribir("Angulo", (float)angulo);
        Escribir("Girando", !detenida);

        // Textos para el HMI
        Escribir("RpmTxt", rpm.ToString("0") + " rpm");
        Escribir("TempTxt", tempC.ToString("0.0") + " °C");
        Escribir("AmperajeTxt", amp.ToString("0") + " A");
        Escribir("VibracionTxt", vib.ToString("0.0") + " mm/s");
        Escribir("PresionTxt", pres.ToString("0") + " bar");
        Escribir("FlujoTxt", flujo.ToString("0.00") + " t/h");
        Escribir("NivelTolvaTxt", nivelTolva.ToString("0") + " %");

        // Fuera del rango normal que muestra cada tarjeta. Con la maquina detenida los
        // valores en cero son esperables y no se marcan.
        Escribir("RpmFuera", !detenida && (rpm < 270 || rpm > 330));
        Escribir("TempFuera", tempC < 75 || tempC > 95);
        Escribir("AmpFuera", !detenida && (amp < 100 || amp > 140));
        Escribir("VibFuera", vib > 4);
        Escribir("PresFuera", !detenida && (pres < 35 || pres > 45));
        Escribir("FlujoFuera", !detenida && (flujo < 4.5 || flujo > 5.5));

        var avisos = new System.Collections.Generic.List<string>();
        foreach (var f in Fallas)
            if (Bool(f.Var))
                avisos.Add(f.Aviso);
        Escribir("MensajeFalla", avisos.Count == 0 ? "Sin fallas activas" : string.Join("   |   ", avisos));

        Escribir("HoraTxt", DateTime.Now.ToString("HH:mm:ss"));

        // Estado + color
        int estado;
        string estadoTxt, color;
        if (detenida)
        {
            estado = fEmergencia ? 3 : 2;
            estadoTxt = fEmergencia ? "Parada de emergencia" : "En falla";
            color = Rojo;
        }
        else if (hayFalla)
        {
            estado = 1; estadoTxt = "Advertencia"; color = Naranja;
        }
        else
        {
            estado = 0; estadoTxt = "Operando"; color = Verde;
        }
        Escribir("Estado", estado);
        Escribir("EstadoTxt", estadoTxt);
        EscribirColor("ColorEstado", color);
        EscribirColor("ColorEstadoTexto", detenida ? "#ffffff" : "#2e3440");

        // Resaltado de componentes
        EscribirColor("ColorBarril", fSobretemp ? Rojo : ColBarril);
        EscribirColor("ColorMotor", (fSobrecarga || fEmergencia) ? Rojo : ColMotor);
        EscribirColor("ColorRodamiento", fVibracion ? Rojo : ColRodam);
        EscribirColor("ColorTolva", fBajaAlim ? Rojo : ColTolva);

        // Acumuladores (tambien los lee el hilo SQL)
        Escribir("TnProducidas", tnProducidas);
        Escribir("TnTeoricas", tnTeoricas);
        Escribir("TnPlan", tnPlan);
        Escribir("TnConformes", tnConformes);
        Escribir("MinPlanificados", minPlanificados);
        Escribir("MinParada", minParada);
    }

    private double Ruido(double baseVal, double pct) => baseVal * (1 + (rnd.NextDouble() * 2 - 1) * pct);

    // ========================= Hilo SQL (ODBC) =========================
    private void SqlLoop()
    {
        // Evita solapar llamadas si SQL tarda (timeout de ODBC)
        if (Interlocked.Exchange(ref sqlOcupado, 1) == 1)
            return;

        try
        {
            if (!sqlListo)
            {
                IniciarSql();
                if (!sqlListo)
                    return;
            }

            // Antes de DrenarParadas: asi no se repiten las fallas de esta ejecucion
            if (!fallasLeidas)
                LeerFallasPrevias();

            DateTime ahora = DateTime.Now;

            // Snapshot de la telemetria/produccion bajo lock
            double _rpm, _temp, _amp, _vib, _pres, _flujo;
            double _tp, _tt, _tpl, _tc, _mp, _mpar;
            string estadoTxt;
            lock (bloqueo)
            {
                _rpm = rpm; _temp = tempC; _amp = amp; _vib = vib; _pres = pres; _flujo = flujo;
                _tp = tnProducidas; _tt = tnTeoricas; _tpl = tnPlan; _tc = tnConformes;
                _mp = minPlanificados; _mpar = minParada;
            }
            estadoTxt = (Str("EstadoTxt") ?? "");

            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText =
                    "INSERT INTO dbo.Telemetria(ts,rpm,temp_c,amperaje,vibracion,presion,flujo_tnh,estado) " +
                    "VALUES(?,?,?,?,?,?,?,?)";
                cmd.Parameters.Add(ParamFecha("ts", ahora));
                cmd.Parameters.AddWithValue("rpm", _rpm);
                cmd.Parameters.AddWithValue("temp", _temp);
                cmd.Parameters.AddWithValue("amp", _amp);
                cmd.Parameters.AddWithValue("vib", _vib);
                cmd.Parameters.AddWithValue("pres", _pres);
                cmd.Parameters.AddWithValue("flujo", _flujo);
                cmd.Parameters.AddWithValue("estado", estadoTxt);
                cmd.ExecuteNonQuery();
            }

            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText =
                    "INSERT INTO dbo.Produccion(ts,tn_producidas,tn_teoricas,tn_plan,tn_conformes,min_planificados,min_parada) " +
                    "VALUES(?,?,?,?,?,?,?)";
                cmd.Parameters.Add(ParamFecha("ts", ahora));
                cmd.Parameters.AddWithValue("tp", _tp);
                cmd.Parameters.AddWithValue("tt", _tt);
                cmd.Parameters.AddWithValue("tpl", _tpl);
                cmd.Parameters.AddWithValue("tc", _tc);
                cmd.Parameters.AddWithValue("mp", _mp);
                cmd.Parameters.AddWithValue("mpar", _mpar);
                cmd.ExecuteNonQuery();
            }

            DrenarParadas();
            Escribir("SqlOk", true);
            Escribir("SqlMensaje", "Conectado: " + ahora.ToString("HH:mm:ss"));
        }
        catch (Exception e)
        {
            sqlListo = false;
            try { conn?.Close(); } catch { }
            conn = null;
            Escribir("SqlOk", false);
            Escribir("SqlMensaje", "Sin SQL: " + e.Message.Split('\n')[0].Trim());
        }
        finally
        {
            Interlocked.Exchange(ref sqlOcupado, 0);
        }
    }

    private void IniciarSql()
    {
        string cadena = Str("CadenaODBC");
        if (string.IsNullOrWhiteSpace(cadena))
            return;

        // 1) Crear la base de datos si falta (conectando a master)
        try
        {
            string cadenaMaster = CambiarBase(cadena, "master", out string baseObjetivo);
            using (var cm = new OdbcConnection(cadenaMaster))
            {
                cm.ConnectionTimeout = 5;
                cm.Open();
                using (var cmd = cm.CreateCommand())
                {
                    cmd.CommandText = "IF DB_ID('" + baseObjetivo + "') IS NULL CREATE DATABASE [" + baseObjetivo + "]";
                    cmd.ExecuteNonQuery();
                }
            }
        }
        catch (Exception e)
        {
            Escribir("SqlOk", false);
            Escribir("SqlMensaje", "No se pudo crear la base: " + e.Message);
            throw;
        }

        // 2) Conectar a la base y crear las tablas
        conn = new OdbcConnection(cadena) { ConnectionTimeout = 5 };
        conn.Open();
        foreach (var sentencia in Esquema.Split(new[] { ";\n" }, StringSplitOptions.RemoveEmptyEntries))
        {
            if (string.IsNullOrWhiteSpace(sentencia))
                continue;
            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = sentencia;
                cmd.ExecuteNonQuery();
            }
        }
        sqlListo = true;
    }

    private void DrenarParadas()
    {
        while (colaParadas.TryDequeue(out var evt))
        {
            try
            {
                if (evt.Abrir)
                {
                    using (var cmd = conn.CreateCommand())
                    {
                        cmd.CommandText = "INSERT INTO dbo.Paradas(ts_inicio,motivo,componente) OUTPUT INSERTED.id VALUES(?,?,?)";
                        cmd.Parameters.Add(ParamFecha("ts", evt.Ts));
                        cmd.Parameters.AddWithValue("motivo", evt.Motivo);
                        cmd.Parameters.AddWithValue("comp", evt.Componente);
                        object id = cmd.ExecuteScalar();
                        if (id != null && id != DBNull.Value)
                            paradaId[evt.Clave] = Convert.ToInt64(id);
                    }
                }
                else
                {
                    if (!paradaId.TryGetValue(evt.Clave, out long id))
                        continue;
                    using (var cmd = conn.CreateCommand())
                    {
                        cmd.CommandText = "UPDATE dbo.Paradas SET ts_fin=?, minutos=? WHERE id=?";
                        cmd.Parameters.Add(ParamFecha("fin", evt.Ts));
                        cmd.Parameters.AddWithValue("min", evt.Minutos);
                        cmd.Parameters.AddWithValue("id", id);
                        cmd.ExecuteNonQuery();
                    }
                    paradaId.Remove(evt.Clave);
                }
            }
            catch (Exception e)
            {
                Log.Error("SimuladorMezcladora", "parada: " + e.Message);
            }
        }
    }

    // Reemplaza Database=<x> por Database=<nueva> en la cadena ODBC; devuelve la base original.
    private static string CambiarBase(string cadena, string nueva, out string baseOriginal)
    {
        baseOriginal = "NaltechDemo";
        var partes = cadena.Split(';');
        for (int i = 0; i < partes.Length; i++)
        {
            var kv = partes[i].Split(new[] { '=' }, 2);
            if (kv.Length == 2 && kv[0].Trim().Equals("Database", StringComparison.OrdinalIgnoreCase))
            {
                baseOriginal = kv[1].Trim();
                partes[i] = "Database=" + nueva;
            }
        }
        return string.Join(";", partes);
    }

    private const string Esquema =
        "IF OBJECT_ID('dbo.Telemetria','U') IS NULL CREATE TABLE dbo.Telemetria(" +
        "id BIGINT IDENTITY PRIMARY KEY, ts DATETIME2 NOT NULL, rpm FLOAT, temp_c FLOAT, amperaje FLOAT, " +
        "vibracion FLOAT, presion FLOAT, flujo_tnh FLOAT, estado NVARCHAR(20));\n" +
        "IF OBJECT_ID('dbo.Produccion','U') IS NULL CREATE TABLE dbo.Produccion(" +
        "id BIGINT IDENTITY PRIMARY KEY, ts DATETIME2 NOT NULL, tn_producidas FLOAT, tn_teoricas FLOAT, " +
        "tn_plan FLOAT, tn_conformes FLOAT, min_planificados FLOAT, min_parada FLOAT);\n" +
        "IF OBJECT_ID('dbo.Paradas','U') IS NULL CREATE TABLE dbo.Paradas(" +
        "id BIGINT IDENTITY PRIMARY KEY, ts_inicio DATETIME2 NOT NULL, ts_fin DATETIME2 NULL, " +
        "motivo NVARCHAR(80), componente NVARCHAR(80), minutos FLOAT NULL);\n";

    // AddWithValue declara la fecha con 0 decimales y SQL Server rechaza la fila
    // ("Datetime field overflow"): hay que declarar la escala y no pasarse de ella
    private static OdbcParameter ParamFecha(string nombre, DateTime t) =>
        new OdbcParameter(nombre, OdbcType.DateTime)
        {
            Precision = 23,
            Scale = 3,
            Value = t.AddTicks(-(t.Ticks % TimeSpan.TicksPerMillisecond))
        };

    // ---- helpers de acceso al modelo ----
    private bool Bool(string nombre)
    {
        var v = maquina.GetVariable(nombre);
        return v != null && (bool)v.Value;
    }

    private string Str(string nombre)
    {
        var v = maquina.GetVariable(nombre);
        return v?.Value;
    }

    // Las variables Color guardan un entero ARGB; un texto "#RRGGBB" lanza una excepcion
    private void EscribirColor(string nombre, string hex) =>
        Escribir(nombre, Convert.ToUInt32("FF" + hex.TrimStart('#'), 16));

    private void Escribir(string nombre, object valor) => EscribirEn(maquina, nombre, valor);
    private void EscribirDash(string nombre, object valor) => EscribirEn(dash, nombre, valor);

    private static void EscribirEn(IUANode carpeta, string nombre, object valor)
    {
        var v = carpeta.GetVariable(nombre);
        if (v == null)
            return;
        if (!Equals(v.Value.Value, valor))
            v.Value = new UAValue(valor);
    }
}
