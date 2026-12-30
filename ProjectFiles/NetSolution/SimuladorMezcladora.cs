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
///  - acumula la produccion del turno (los KPIs los calcula el dashboard web),
///  - publica textos, colores y angulo para el HMI,
///  - encola telemetria/produccion y aperturas/cierres de parada para el hilo SQL.
///
/// La escritura a SQL Server corre en un hilo aparte (SqlLoop) para no bloquear la
/// simulacion si la base de datos no responde. Si no hay SQL, la demo sigue corriendo
/// (SqlOk = false).
///
/// Capacidad, ritmo, plan, rangos y avisos se leen de SQL Server (Lineas, Sensores y Fallas),
/// las mismas tablas que usa el dashboard web. Sin esas tablas se usan los valores de este archivo.
/// </summary>
public class SimuladorMezcladora : BaseNetLogic
{
    // ---- Configuracion ----
    private const double TickSeg = 1.0;
    private const string Linea = "L2";         // linea de la planta que representa esta maquina
    private const double SegDisparo = 3.0;     // la proteccion tarda esto en cortar un motor sobrecargado

    // El barril guarda el calor: con la maquina detenida se enfria despacio y al arrancar se recupera
    private const double TempAmbiente = 25.0, SegEnfriar = 3600.0, SegCalentar = 120.0;

    // Valores nominales (operacion sana)
    private const double NomRpm = 300.0, NomTemp = 85.0, NomAmp = 120.0;
    private const double NomVib = 2.0, NomPres = 40.0;

    // Valores de respaldo: LeerConfig los reemplaza con los de SQL Server (siempre bajo lock(bloqueo))
    private double CapacidadTnh = 5.0;         // capacidad nominal t/h
    private double NomFlujo = 4.1;             // ritmo normal de la linea, t/h
    private double FactorPlan = 0.80;          // plan = 80% de la capacidad
    private string titulo = "Línea 2: extrusora de alimento Aquatech";

    private sealed class Rango
    {
        public double Min, Max;
        public string Unidad;
        public bool Fuera(double v) => v < Min || v > Max;
        public string Texto => "Normal " + Min.ToString("0.##") + " - " + Max.ToString("0.##") + " " + Unidad;
    }

    private readonly System.Collections.Generic.Dictionary<string, Rango> rangos =
        new System.Collections.Generic.Dictionary<string, Rango>
        {
            ["rpm"] = new Rango { Min = 270, Max = 330, Unidad = "rpm" },
            ["temp_c"] = new Rango { Min = 75, Max = 95, Unidad = "°C" },
            ["amperaje"] = new Rango { Min = 100, Max = 140, Unidad = "A" },
            ["vibracion"] = new Rango { Min = 0, Max = 4, Unidad = "mm/s" },
            ["presion"] = new Rango { Min = 35, Max = 45, Unidad = "bar" },
            ["flujo_tnh"] = new Rango { Min = 3.7, Max = 4.5, Unidad = "t/h" },
        };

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

    private IUANode maquina;
    private PeriodicTask tareaSim, tareaSql, tareaAnim;
    private int cuadro;
    private int sqlOcupado;

    // Estado anterior de cada falla, para detectar flancos
    private readonly System.Collections.Generic.Dictionary<string, bool> fallaPrev =
        new System.Collections.Generic.Dictionary<string, bool>();

    // Telemetria viva
    private double rpm, tempC, amp, vib, pres, flujo, nivelTolva = 100.0, angulo;
    private double tempBarril = NomTemp;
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
        tempBarril += detenida ? (TempAmbiente - tempBarril) * TickSeg / SegEnfriar
                               : (NomTemp - tempBarril) * TickSeg / SegCalentar;
        tempC = Ruido(tempBarril, 0.03);
        amp = Ruido(NomAmp, 0.03);
        vib = Ruido(NomVib, 0.03);
        pres = Ruido(NomPres, 0.03);
        flujo = Ruido(NomFlujo, 0.03);

        // Efecto de cada falla
        if (fSobretemp) tempC = Ruido(118.0, 0.03);
        if (fSobrecarga)
        {
            amp = Ruido(185.0, 0.05);
            vib = Ruido(3.5, 0.05);     // el tornillo forzado vibra mas, sin salir del rango normal
        }
        if (fVibracion) vib = Ruido(8.5, 0.10);
        if (fBajaAlim)
        {
            nivelTolva = Math.Max(0.0, nivelTolva - 2.0);
            flujo = Ruido(NomFlujo * 0.35, 0.08);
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
            vib = Ruido(0.05, 0.5);     // nada gira: solo queda el ruido del sensor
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
                colaParadas.Enqueue(new ParadaEvt { Abrir = true, Ts = ahora, Motivo = f.Motivo, Componente = f.Componente, Clave = f.Var });
            }
            else
            {
                DateTime ini = paradaIni.TryGetValue(f.Var, out var v) ? v : ahora;
                double mins = (ahora - ini).TotalMinutes;
                colaParadas.Enqueue(new ParadaEvt { Abrir = false, Ts = ahora, Minutos = mins, Clave = f.Var });
            }
        }
    }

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
        Escribir("RpmFuera", !detenida && rangos["rpm"].Fuera(rpm));
        Escribir("TempFuera", rangos["temp_c"].Fuera(tempC));
        Escribir("AmpFuera", !detenida && rangos["amperaje"].Fuera(amp));
        Escribir("VibFuera", rangos["vibracion"].Fuera(vib));
        Escribir("PresFuera", !detenida && rangos["presion"].Fuera(pres));
        Escribir("FlujoFuera", !detenida && rangos["flujo_tnh"].Fuera(flujo));

        var avisos = new System.Collections.Generic.List<string>();
        foreach (var f in Fallas)
            if (Bool(f.Var))
                avisos.Add(f.Aviso);
        Escribir("MensajeFalla", avisos.Count == 0 ? "Sin fallas activas" : string.Join("   |   ", avisos));

        Escribir("Titulo", titulo);
        Escribir("RpmRango", rangos["rpm"].Texto);
        Escribir("TempRango", rangos["temp_c"].Texto);
        Escribir("AmperajeRango", rangos["amperaje"].Texto);
        Escribir("VibracionRango", rangos["vibracion"].Texto);
        Escribir("PresionRango", rangos["presion"].Texto);
        Escribir("FlujoRango", rangos["flujo_tnh"].Texto);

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
        EscribirColor("ColorEstadoTexto", detenida ? "#ffffff" : "#0f2f3e");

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

            // Cada 10 s: un cambio en las tablas se ve sin reiniciar
            if (DateTime.Now >= proximaConfig)
            {
                proximaConfig = DateTime.Now.AddSeconds(10);
                LeerConfig();
            }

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

    private DateTime proximaConfig = DateTime.MinValue;

    // Lineas, Sensores y Fallas las crea "npm run tablas" (carpeta dashboard)
    private void LeerConfig()
    {
        var filas = Consultar(
            "SELECT CASE WHEN COL_LENGTH('dbo.Lineas','factor_plan') IS NULL " +
            "OR OBJECT_ID('dbo.Sensores','U') IS NULL OR OBJECT_ID('dbo.Fallas','U') IS NULL THEN 0 ELSE 1 END");
        if (Convert.ToInt32(filas[0][0]) == 0)
            return;

        var ficha = Consultar("SELECT nombre, equipo, capacidad_tnh, ritmo_tnh, factor_plan FROM dbo.Lineas WHERE linea = '" + Linea + "'");
        var sensores = Consultar("SELECT sensor, minimo, maximo, unidad FROM dbo.Sensores WHERE linea = '" + Linea + "'");
        var avisos = Consultar("SELECT motivo, aviso FROM dbo.Fallas");

        lock (bloqueo)
        {
            foreach (var f in ficha)
            {
                string equipo = f[1] as string ?? "";
                if (equipo.Length > 0)
                    titulo = f[0] + ": " + char.ToLower(equipo[0]) + equipo.Substring(1);
                CapacidadTnh = Numero(f[2], CapacidadTnh);
                NomFlujo = Numero(f[3], NomFlujo);
                FactorPlan = Numero(f[4], FactorPlan);
            }
            foreach (var s in sensores)
                if (rangos.TryGetValue((string)s[0], out var r))
                {
                    r.Min = Numero(s[1], r.Min);
                    r.Max = Numero(s[2], r.Max);
                    r.Unidad = (string)s[3];
                }
            foreach (var a in avisos)
            {
                var def = Array.Find(Fallas, f => f.Motivo == (string)a[0]);
                if (def != null) def.Aviso = (string)a[1];
            }
        }
    }

    private static double Numero(object v, double respaldo) => v == null || v is DBNull ? respaldo : Convert.ToDouble(v);

    private System.Collections.Generic.List<object[]> Consultar(string sql)
    {
        var filas = new System.Collections.Generic.List<object[]>();
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = sql;
            using (var r = cmd.ExecuteReader())
                while (r.Read())
                {
                    var fila = new object[r.FieldCount];
                    r.GetValues(fila);
                    filas.Add(fila);
                }
        }
        return filas;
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

    private void Escribir(string nombre, object valor)
    {
        var v = maquina.GetVariable(nombre);
        if (v == null)
            return;
        if (!Equals(v.Value.Value, valor))
            v.Value = new UAValue(valor);
    }
}
