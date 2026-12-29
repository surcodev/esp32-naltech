// Crea y llena el historial SIMULADO de las 3 líneas: las últimas 52 semanas cerradas (lunes a sábado).
// Solo toca sus tablas (Lineas, ProduccionDiaria y ParadasDiarias); las que escribe Optix no cambian.
// Se puede ejecutar de nuevo cuando se quiera: borra su historial y lo genera hasta la semana pasada.
// Uso: npm run historial
import { createRequire } from "node:module";

const driver = createRequire(import.meta.url)("msnodesqlv8");
const CADENA =
  process.env.SQL_CADENA ??
  "Driver={ODBC Driver 17 for SQL Server};Server=localhost;Database=NaltechDemo;Trusted_Connection=yes;TrustServerCertificate=yes;";

const SEMANAS = 52, DIAS = 6, MIN_DIA = 1440;

// Capacidad y ritmo en t/h; paradas en minutos por día
const LINEAS = [
  { id: "L1", nombre: "Línea 1", proceso: "Soya extruida", capacidad: 10, ritmo: 8.4, paradas: { Proceso: 80, Mantenimiento: 35, Externa: 12 } },
  { id: "L2", nombre: "Línea 2", proceso: "Alimento extruido", capacidad: 5, ritmo: 4.1, paradas: { Proceso: 150, Mantenimiento: 45, Externa: 20 } },
  { id: "L3", nombre: "Línea 3", proceso: "Alimento extruido", capacidad: 10, ritmo: 8.7, paradas: { Proceso: 170, Mantenimiento: 50, Externa: 20 } },
];

// Los de mantenimiento son las mismas fallas que se pueden provocar en Optix
const MOTIVOS = {
  Proceso: ["Cambio de producto", "Cambio de matriz", "Limpieza", "Ajuste de humedad"],
  Mantenimiento: ["Atasco del tornillo", "Vibración excesiva", "Sobretemperatura del barril"],
  Externa: ["Falta de materia prima", "Corte de energía"],
};

// Sucesos puestos a propósito para tener algo que explicar. "hace" = semanas antes de la última
const SUCESOS = [
  { hace: 5, linea: "L3", dias: [0, 1, 2, 3], categoria: "Mantenimiento", motivo: "Rotura del reductor", minutos: 1300 },
  { hace: 3, linea: "L2", dias: [2, 3, 4], categoria: "Externa", motivo: "Falta de materia prima", minutos: 1000 },
  { hace: 2, linea: "L1", dias: [0, 1, 2, 3, 4], categoria: "Proceso", motivo: "Ajuste de humedad", minutos: 260, malo: 0.05 },
  { hace: 20, linea: "L1", dias: [1, 2, 3], categoria: "Externa", motivo: "Corte de energía", minutos: 900 },
  { hace: 31, linea: "L2", dias: [0, 1, 2], categoria: "Mantenimiento", motivo: "Atasco del tornillo", minutos: 1000 },
];

// Azar con semilla fija (mulberry32): cada ejecución genera las mismas cifras
let semilla = 2026;
function azar() {
  semilla = (semilla + 0x6d2b79f5) | 0;
  let t = Math.imul(semilla ^ (semilla >>> 15), 1 | semilla);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const entre = (a, b) => a + (b - a) * azar();
const elegir = lista => lista[Math.floor(azar() * lista.length)];

function generar() {
  const hoy = new Date();
  const lunesActual = Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - ((hoy.getDay() + 6) % 7));
  const produccion = [], paradas = [];
  for (let s = 0; s < SEMANAS; s++) {
    const hace = SEMANAS - 1 - s;
    for (const l of LINEAS) {
      // La trucha se fabrica en campañas cortas, al inicio de la semana
      const diasTrucha = l.id === "L3" ? elegir([0, 1, 2, 3]) : l.id === "L2" ? elegir([0, 0, 1]) : 0;
      for (let d = 0; d < DIAS; d++) {
        const fecha = new Date(lunesActual + (d - 7 * (hace + 1)) * 86400000).toISOString().slice(0, 10);
        const suceso = SUCESOS.find(x => x.hace === hace && x.linea === l.id && x.dias.includes(d));
        const producto = l.id === "L1" ? "Soya" : d < diasTrucha ? "Trucha" : "Camarón";

        const delDia = suceso ? [[suceso.categoria, suceso.motivo, suceso.minutos]] : [];
        // Con un suceso grande, el resto de paradas del día es menor: no puede pasar de 24 h
        const factor = suceso ? (MIN_DIA - suceso.minutos) / MIN_DIA : 1;
        for (const [categoria, media] of Object.entries(l.paradas))
          delDia.push([categoria, elegir(MOTIVOS[categoria]), Math.round(media * entre(0.4, 1.6) * factor)]);
        let parado = 0;
        for (const [categoria, motivo, minutos] of delDia) {
          parado += minutos;
          paradas.push([fecha, l.id, categoria, motivo, minutos]);
        }

        const total = ((MIN_DIA - parado) / 60) * l.ritmo * (producto === "Trucha" ? 1.05 : 1) * entre(0.96, 1.04);
        const reproceso = total * (entre(0.012, 0.026) + (suceso?.malo ?? 0) * 0.7);
        const merma = total * (entre(0.007, 0.016) + (suceso?.malo ?? 0) * 0.3);
        produccion.push([fecha, l.id, producto, (total - reproceso - merma).toFixed(3), reproceso.toFixed(3), merma.toFixed(3), MIN_DIA]);
      }
    }
  }
  return { produccion, paradas };
}

const ESQUEMA = `
IF OBJECT_ID('dbo.Lineas','U') IS NULL CREATE TABLE dbo.Lineas(
  linea CHAR(2) PRIMARY KEY, nombre NVARCHAR(20) NOT NULL, proceso NVARCHAR(40) NOT NULL, capacidad_tnh FLOAT NOT NULL);
IF OBJECT_ID('dbo.ProduccionDiaria','U') IS NULL CREATE TABLE dbo.ProduccionDiaria(
  fecha DATE NOT NULL, linea CHAR(2) NOT NULL REFERENCES dbo.Lineas(linea), producto NVARCHAR(20) NOT NULL,
  tn_terminado FLOAT NOT NULL, tn_reproceso FLOAT NOT NULL, tn_merma FLOAT NOT NULL, min_planificados FLOAT NOT NULL,
  PRIMARY KEY (fecha, linea, producto));
IF OBJECT_ID('dbo.ParadasDiarias','U') IS NULL CREATE TABLE dbo.ParadasDiarias(
  id INT IDENTITY PRIMARY KEY, fecha DATE NOT NULL, linea CHAR(2) NOT NULL REFERENCES dbo.Lineas(linea),
  categoria NVARCHAR(20) NOT NULL, motivo NVARCHAR(60) NOT NULL, minutos FLOAT NOT NULL);`;

const valor = v => (typeof v === "number" ? v : `N'${String(v).replaceAll("'", "''")}'`);
function insertar(tabla, columnas, filas) {
  const partes = [];
  for (let i = 0; i < filas.length; i += 500) // SQL Server admite hasta 1000 filas por INSERT
    partes.push(`INSERT INTO dbo.${tabla}(${columnas}) VALUES ${filas.slice(i, i + 500).map(f => `(${f.map(valor).join(",")})`).join(",")};`);
  return partes;
}

const conexion = await new Promise((ok, mal) => driver.open({ conn_str: CADENA, conn_timeout: 5 }, (e, c) => (e ? mal(e) : ok(c))));
const ejecutar = sql => new Promise((ok, mal) => conexion.query({ query_str: sql, query_timeout: 60 }, (e, filas) => (e ? mal(e) : ok(filas))));

const { produccion, paradas } = generar();
try {
  await ejecutar(ESQUEMA);
  await ejecutar("SET XACT_ABORT ON; BEGIN TRANSACTION;");
  await ejecutar("DELETE dbo.ParadasDiarias; DELETE dbo.ProduccionDiaria; DELETE dbo.Lineas;");
  const lotes = [
    ...insertar("Lineas", "linea,nombre,proceso,capacidad_tnh", LINEAS.map(l => [l.id, l.nombre, l.proceso, l.capacidad])),
    ...insertar("ProduccionDiaria", "fecha,linea,producto,tn_terminado,tn_reproceso,tn_merma,min_planificados", produccion),
    ...insertar("ParadasDiarias", "fecha,linea,categoria,motivo,minutos", paradas),
  ];
  for (const sql of lotes) await ejecutar(sql);
  await ejecutar("COMMIT;");
  console.log(`Historial listo: ${produccion[0][0]} a ${produccion.at(-1)[0]}, ${produccion.length} días de línea y ${paradas.length} paradas.`);
} catch (e) {
  await ejecutar("IF @@TRANCOUNT > 0 ROLLBACK;").catch(() => {});
  console.error("No se pudo crear el historial:", e.message);
  process.exitCode = 1;
} finally {
  conexion.close(() => {});
}
