// Conexión y tablas de referencia que comparten Optix y el dashboard.
// Solo agrega lo que falta: nunca borra filas ni pisa un valor que hayas cambiado en SQL Server.
import { createRequire } from "node:module";

const driver = createRequire(import.meta.url)("msnodesqlv8");
const CADENA =
  process.env.SQL_CADENA ??
  "Driver={ODBC Driver 17 for SQL Server};Server=localhost;Database=NaltechDemo;Trusted_Connection=yes;TrustServerCertificate=yes;";

export async function conectar() {
  const c = await new Promise((ok, mal) => driver.open({ conn_str: CADENA, conn_timeout: 5 }, (e, x) => (e ? mal(e) : ok(x))));
  return {
    ejecutar: sql => new Promise((ok, mal) => c.query({ query_str: sql, query_timeout: 60 }, (e, filas) => (e ? mal(e) : ok(filas)))),
    cerrar: () => c.close(() => {}),
  };
}

export const valor = v => (v === null ? "NULL" : typeof v === "number" ? v : `N'${String(v).replaceAll("'", "''")}'`);

// Capacidad y ritmo en t/h. La máquina que simula Optix es la L2 y trabaja al ritmo de esta tabla
export const LINEAS = [
  { id: "L1", nombre: "Línea 1", proceso: "Soya extruida", equipo: "Extrusora de soya", capacidad: 10, ritmo: 8.4, plan: 0.8 },
  { id: "L2", nombre: "Línea 2", proceso: "Alimento Aquatech", equipo: "Extrusora de alimento Aquatech", capacidad: 5, ritmo: 4.1, plan: 0.8 },
  { id: "L3", nombre: "Línea 3", proceso: "Alimento Aquatech", equipo: "Extrusora de alimento Aquatech", capacidad: 10, ritmo: 8.7, plan: 0.8 },
];

const TABLAS = `
IF OBJECT_ID('dbo.Lineas','U') IS NULL CREATE TABLE dbo.Lineas(
  linea CHAR(2) PRIMARY KEY, nombre NVARCHAR(20) NOT NULL, proceso NVARCHAR(40) NOT NULL, capacidad_tnh FLOAT NOT NULL);
IF COL_LENGTH('dbo.Lineas','equipo') IS NULL ALTER TABLE dbo.Lineas ADD equipo NVARCHAR(60) NULL;
IF COL_LENGTH('dbo.Lineas','ritmo_tnh') IS NULL ALTER TABLE dbo.Lineas ADD ritmo_tnh FLOAT NULL;
IF COL_LENGTH('dbo.Lineas','factor_plan') IS NULL ALTER TABLE dbo.Lineas ADD factor_plan FLOAT NULL;
IF OBJECT_ID('dbo.Productos','U') IS NULL CREATE TABLE dbo.Productos(
  producto NVARCHAR(20) PRIMARY KEY, nombre NVARCHAR(40) NOT NULL, descripcion NVARCHAR(120) NOT NULL, orden INT NOT NULL);
IF OBJECT_ID('dbo.Categorias','U') IS NULL CREATE TABLE dbo.Categorias(
  categoria NVARCHAR(20) PRIMARY KEY, descripcion NVARCHAR(120) NOT NULL);
IF OBJECT_ID('dbo.Metas','U') IS NULL CREATE TABLE dbo.Metas(
  ambito VARCHAR(10) NOT NULL CHECK (ambito IN ('vivo','semanal')), indicador VARCHAR(20) NOT NULL, nombre NVARCHAR(40) NOT NULL,
  valor FLOAT NOT NULL, tipo CHAR(3) NOT NULL CHECK (tipo IN ('min','max')), PRIMARY KEY (ambito, indicador));
IF OBJECT_ID('dbo.Sensores','U') IS NULL CREATE TABLE dbo.Sensores(
  sensor VARCHAR(20) NOT NULL, linea CHAR(2) NOT NULL REFERENCES dbo.Lineas(linea), nombre NVARCHAR(30) NOT NULL, unidad NVARCHAR(10) NOT NULL,
  minimo FLOAT NOT NULL, maximo FLOAT NOT NULL, decimales INT NOT NULL, descripcion NVARCHAR(80) NOT NULL, orden INT NOT NULL, PRIMARY KEY (linea, sensor));
IF OBJECT_ID('dbo.Fallas','U') IS NULL CREATE TABLE dbo.Fallas(
  motivo NVARCHAR(80) PRIMARY KEY, nombre NVARCHAR(80) NOT NULL, aviso NVARCHAR(80) NOT NULL, componente NVARCHAR(80) NOT NULL,
  detiene BIT NOT NULL, efecto NVARCHAR(80) NOT NULL, indicador NVARCHAR(20) NOT NULL);
IF OBJECT_ID('dbo.ZonasOee','U') IS NULL CREATE TABLE dbo.ZonasOee(
  zona NVARCHAR(20) PRIMARY KEY, hasta FLOAT NOT NULL);`;

const FILAS = {
  Lineas: ["linea,nombre,proceso,capacidad_tnh,equipo,ritmo_tnh,factor_plan", ["linea"],
    LINEAS.map(l => [l.id, l.nombre, l.proceso, l.capacidad, l.equipo, l.ritmo, l.plan])],
  Productos: ["producto,nombre,descripcion,orden", ["producto"], [
    ["Soya", "Soya extruida", "Soya procesada en la Línea 1", 1],
    ["Camarón", "Aquatech camarón", "Alimento balanceado para camarón", 2],
    ["Trucha", "Aquatech trucha", "Alimento balanceado para trucha", 3],
  ]],
  Categorias: ["categoria,descripcion", ["categoria"], [
    ["Mantenimiento", "Falla o reparación de un equipo"],
    ["Proceso", "Actividades propias de la operación, como limpieza o cambio de producto"],
    ["Externa", "Factores ajenos a la línea, como un corte de energía"],
  ]],
  Metas: ["ambito,indicador,nombre,valor,tipo", ["ambito", "indicador"], [
    ["vivo", "oee", "OEE", 0.75, "min"],
    ["vivo", "disponibilidad", "Disponibilidad", 0.9, "min"],
    ["vivo", "rendimiento", "Rendimiento", 0.8, "min"],
    ["vivo", "calidad", "Calidad", 0.95, "min"],
    ["vivo", "cumplimiento", "Cumplimiento del plan", 0.95, "min"],
    ["semanal", "terminado", "% producto terminado", 0.96, "min"],
    ["semanal", "reproceso", "% reproceso", 0.025, "max"],
    ["semanal", "merma", "% merma", 0.015, "max"],
    ["semanal", "uso", "Uso de capacidad", 0.65, "min"],
    ["semanal", "muerto", "Tiempo muerto", 0.2, "max"],
  ]],
  Sensores: ["sensor,linea,nombre,unidad,minimo,maximo,decimales,descripcion,orden", ["linea", "sensor"], [
    ["rpm", "L2", "Velocidad", "rpm", 270, 330, 0, "Velocidad de giro del tornillo", 1],
    ["temp_c", "L2", "Temperatura", "°C", 75, 95, 1, "Temperatura del barril", 2],
    ["amperaje", "L2", "Amperaje", "A", 100, 140, 0, "Corriente eléctrica del motor", 3],
    ["vibracion", "L2", "Vibración", "mm/s", 0, 4, 1, "Vibración del rodamiento", 4],
    ["presion", "L2", "Presión", "bar", 35, 45, 0, "Presión en el interior del barril", 5],
    ["flujo_tnh", "L2", "Flujo", "t/h", 3.7, 4.5, 2, "Producción instantánea", 6],
  ]],
  // «motivo» es el texto exacto que Optix guarda en Paradas
  Fallas: ["motivo,nombre,aviso,componente,detiene,efecto,indicador", ["motivo"], [
    ["Sobrecarga del motor / atasco del tornillo", "Sobrecarga del motor / atasco del tornillo", "Sobrecarga del motor / atasco del tornillo", "Motor/Tornillo", 1, "Detiene la máquina", "Disponibilidad"],
    ["Parada de emergencia", "Paro de emergencia", "Paro de emergencia activado", "Máquina", 1, "Detiene la máquina", "Disponibilidad"],
    ["Baja alimentacion (tolva vacia)", "Baja alimentación (tolva vacía)", "Baja alimentación: revisar la tolva", "Tolva/Alimentador", 0, "Reduce el flujo a cerca del 35 % de lo normal", "Rendimiento"],
    ["Sobretemperatura del barril", "Sobretemperatura del barril", "Sobretemperatura del barril", "Barril/Resistencias", 0, "Resta 8 puntos de producto conforme", "Calidad"],
    ["Vibracion excesiva", "Vibración excesiva", "Vibración excesiva en el rodamiento", "Rodamiento", 0, "Resta 5 puntos de producto conforme", "Calidad"],
  ]],
  ZonasOee: ["zona,hasta", ["zona"], [["Crítico", 0.25], ["Por mejorar", 0.55], ["Típico", 0.7], ["Alto", 0.85], ["Clase mundial", 1]]],
};

/** Inserta las filas cuya clave aún no existe. */
function sembrar(tabla, [columnas, clave, filas]) {
  const cols = columnas.split(",");
  return `INSERT INTO dbo.${tabla}(${columnas}) SELECT * FROM (VALUES ${filas.map(f => `(${f.map(valor).join(",")})`).join(",")}) v(${columnas})
    WHERE NOT EXISTS (SELECT 1 FROM dbo.${tabla} t WHERE ${clave.filter(k => cols.includes(k)).map(k => `t.${k} = v.${k}`).join(" AND ")});`;
}

const foranea = (tabla, nombre, columna, padre) => `
IF OBJECT_ID('dbo.${tabla}','U') IS NOT NULL AND OBJECT_ID('dbo.${nombre}','F') IS NULL
  ALTER TABLE dbo.${tabla} WITH CHECK ADD CONSTRAINT ${nombre} FOREIGN KEY (${columna}) REFERENCES dbo.${padre}(${columna});`;

/** Deja listas las tablas de referencia y sus relaciones. Se puede repetir sin efecto. */
export async function prepararTablas(ejecutar) {
  await ejecutar(TABLAS);
  for (const [tabla, def] of Object.entries(FILAS)) await ejecutar(sembrar(tabla, def));
  // Líneas creadas antes de que existieran estas columnas
  for (const l of LINEAS)
    await ejecutar(`UPDATE dbo.Lineas SET equipo = COALESCE(equipo, ${valor(l.equipo)}), ritmo_tnh = COALESCE(ritmo_tnh, ${l.ritmo}), factor_plan = COALESCE(factor_plan, ${l.plan}) WHERE linea = '${l.id}';`);

  // Tablas que escribe Optix: cada fila pertenece a la L2. Con el valor por defecto, Optix no tiene que enviarla
  for (const t of ["Telemetria", "Produccion", "Paradas"]) {
    await ejecutar(`IF OBJECT_ID('dbo.${t}','U') IS NOT NULL AND COL_LENGTH('dbo.${t}','linea') IS NULL
      ALTER TABLE dbo.${t} ADD linea CHAR(2) NOT NULL CONSTRAINT DF_${t}_linea DEFAULT 'L2';`);
    await ejecutar(foranea(t, `FK_${t}_Lineas`, "linea", "Lineas"));
  }
  await ejecutar(`IF OBJECT_ID('dbo.Produccion','U') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Produccion_ts')
    CREATE INDEX IX_Produccion_ts ON dbo.Produccion(ts);`);
  await ejecutar(foranea("Paradas", "FK_Paradas_Fallas", "motivo", "Fallas"));
  await ejecutar(foranea("ProduccionDiaria", "FK_ProduccionDiaria_Productos", "producto", "Productos"));
  await ejecutar(foranea("ParadasDiarias", "FK_ParadasDiarias_Categorias", "categoria", "Categorias"));
}
