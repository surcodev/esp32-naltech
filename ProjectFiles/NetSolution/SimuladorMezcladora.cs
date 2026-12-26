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
/// Simula la extrusora/mezcladora Naltech sin PLC y escribe a SQL Server por ODBC.
///
/// Cada tick (1 s):
///  - evoluciona la telemetria segun las fallas activas (variables Falla* del modelo),
///  - acumula la produccion del turno y calcula los 5 KPIs,
///  - publica textos, colores y angulo para el HMI,
///  - encola telemetria/produccion y aperturas/cierres de parada para el hilo SQL.
///
/// La escritura a SQL Server corre en un hilo aparte (SqlLoop) para no bloquear la
/// simulacion si la base de datos no responde. Si no hay SQL, la demo sigue corriendo
/// (SqlOk = false) igual que la version Python (backend/db.py).
///
/// Portado de backend/simulator.py (fisica, efectos de falla, acumuladores, KPIs).
/// </summary>
public class SimuladorMezcladora : BaseNetLogic
{
    // ---- Configuracion (equivale a backend/config.py) ----
    private const double TickSeg = 1.0;
    private const double CapacidadTnh = 5.0;   // capacidad nominal t/h
    private const double FactorPlan = 0.90;    // plan = 90% de la capacidad

    // Valores nominales (operacion sana)
    private const double NomRpm = 300.0, NomTemp = 85.0, NomAmp = 120.0;
    private const double NomVib = 2.0, NomPres = 40.0;
    private static double NomFlujo => CapacidadTnh;

    // Colores por defecto de los componentes (coinciden con Maquina.yaml)
    private const string ColBarril = "#b9c4cd", ColMotor = "#063B59";
    private const string ColRodam = "#8795a3", ColTolva = "#8795a3";
    private const string Rojo = "#C0392B", Verde = "#1C7C54", Naranja = "#E67E22", Gris = "#8795a3";

    // Catalogo de fallas: variable del modelo -> motivo, componente, si detiene produccion
    private sealed class DefFalla
    {
        public string Var, Motivo, Componente;
        public bool Detiene;
    }

    private static readonly DefFalla[] Fallas =
    {
        new DefFalla { Var = "FallaSobretemp",  Motivo = "Sobretemperatura del barril",             Componente = "Barril/Resistencias",  Detiene = false },
        new DefFalla { Var = "FallaSobrecarga", Motivo = "Sobrecarga del motor / atasco del tornillo", Componente = "Motor/Tornillo",    Detiene = true  },
        new DefFalla { Var = "FallaVibracion",  Motivo = "Vibracion excesiva",                       Componente = "Rodamiento",           Detiene = false },
        new DefFalla { Var = "FallaEmergencia", Motivo = "Parada de emergencia",                     Componente = "Maquina",              Detiene = true  },
        new DefFalla { Var = "FallaBajaAlim",   Motivo = "Baja alimentacion (tolva vacia)",          Componente = "Tolva/Alimentador",    Detiene = false },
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
    private PeriodicTask tareaSim, tareaSql;
    private int sqlOcupado;

    // Estado anterior de cada falla, para detectar flancos
    private readonly System.Collections.Generic.Dictionary<string, bool> fallaPrev =
        new System.Collections.Generic.Dictionary<string, bool>();

    // Telemetria viva
    private double rpm, tempC, amp, vib, pres, flujo, nivelTolva = 100.0, angulo;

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

        tareaSql = new PeriodicTask(SqlLoop, (int)(TickSeg * 1000), LogicObject);
        tareaSql.Start();
    }

    public override void Stop()
    {
        tareaSim?.Dispose();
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

        bool detenida = fSobrecarga || fEmergencia;              // fallas con Detiene=true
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

    // ---- KPIs (equivale a Maquina.kpis) ----
    private double Disp() => Div(minPlanificados - minParada, minPlanificados);
    private double Rend() => Div(tnProducidas, tnTeoricas);
    private double Cal() => Div(tnConformes, tnProducidas);
    private double Cumpl() => Div(tnProducidas, tnPlan);
    private static double Div(double a, double b) => b != 0 ? a / b : 0.0;

    private void Publicar()
    {
        bool fSobretemp = Bool("FallaSobretemp");
        bool fSobrecarga = Bool("FallaSobrecarga");
        bool fVibracion = Bool("FallaVibracion");
        bool fEmergencia = Bool("FallaEmergencia");
        bool fBajaAlim = Bool("FallaBajaAlim");
        bool detenida = fSobrecarga || fEmergencia;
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
        Escribir("ColorEstado", color);

        // Resaltado de componentes
        Escribir("ColorBarril", fSobretemp ? Rojo : ColBarril);
        Escribir("ColorMotor", (fSobrecarga || fEmergencia) ? Rojo : ColMotor);
        Escribir("ColorRodamiento", fVibracion ? Rojo : ColRodam);
        Escribir("ColorTolva", fBajaAlim ? Rojo : ColTolva);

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
                cmd.Parameters.AddWithValue("ts", ahora);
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
                cmd.Parameters.AddWithValue("ts", ahora);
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
            Escribir("SqlMensaje", "Sin SQL: " + e.Message);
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
                        cmd.CommandText = "INSERT INTO dbo.Paradas(ts_inicio,motivo,componente) VALUES(?,?,?); SELECT CAST(SCOPE_IDENTITY() AS BIGINT)";
                        cmd.Parameters.AddWithValue("ts", evt.Ts);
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
                        cmd.Parameters.AddWithValue("fin", evt.Ts);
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

    private void Escribir(string nombre, object valor)
    {
        var v = maquina.GetVariable(nombre);
        if (v == null)
            return;
        if (!Equals(v.Value.Value, valor))
            v.Value = new UAValue(valor);
    }
}
