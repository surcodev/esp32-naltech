// Qué guarda cada tabla y columna. Se graba dentro de SQL Server (propiedades extendidas): lo muestra
// la página «Base de datos» y también SQL Server Management Studio.
import { valor } from "./base.mjs";

const LINEA = "Línea de la planta";
const EDITABLE = "npm run tablas (editable)";
// tabla: [grupo, qué guarda, qué es cada fila, origen de los datos, columnas]
const TABLAS = {
  Lineas: ["referencia", "Características de cada línea de la planta. Es la tabla central del modelo.", "una línea de la planta", "npm run tablas", {
    linea: "Código de la línea: L1, L2 o L3", nombre: "Nombre de la línea", proceso: "Producto o proceso de la línea", equipo: "Máquina principal", capacidad_tnh: "Capacidad máxima, en t/h",
    ritmo_tnh: "Ritmo normal de producción, en t/h. Optix lo utiliza en la simulación", factor_plan: "Proporción de la capacidad definida como plan: 0.8 equivale a 80 %" }],
  Metas: ["referencia", "Metas utilizadas para evaluar el cumplimiento de los indicadores.", "la meta de un indicador", EDITABLE, {
    ambito: "Ámbito de aplicación: vivo (OEE del turno) o semanal", indicador: "Código del indicador", nombre: "Nombre del indicador", valor: "Valor de la meta: 0.75 equivale a 75 %", tipo: "min: valor mínimo por alcanzar. max: valor máximo permitido" }],
  Sensores: ["referencia", "Sensores de la máquina y su rango normal de operación.", "un sensor", EDITABLE, {
    sensor: "Código del sensor, igual a la columna de Telemetria", linea: LINEA, nombre: "Nombre del sensor", unidad: "Unidad de medida", minimo: "Límite inferior del rango normal", maximo: "Límite superior del rango normal",
    decimales: "Cantidad de decimales en pantalla", descripcion: "Variable que mide", orden: "Orden de presentación" }],
  Fallas: ["referencia", "Catálogo de los tipos de falla de la máquina.", "un tipo de falla", EDITABLE, {
    motivo: "Texto que Optix registra en Paradas", nombre: "Nombre que se presenta en el dashboard", aviso: "Mensaje que se presenta al operador en Optix", componente: "Componente afectado",
    detiene: "Indica si detiene la máquina: 1 = sí, 0 = no", efecto: "Efecto en la operación", indicador: "Indicador afectado" }],
  Productos: ["referencia", "Catálogo de los productos que fabrica la planta.", "un producto", EDITABLE, {
    producto: "Código del producto", nombre: "Nombre comercial", descripcion: "Descripción del producto", orden: "Orden de presentación" }],
  Categorias: ["referencia", "Clasificación de las causas de parada.", "un tipo de causa", EDITABLE, { categoria: "Mantenimiento, Proceso o Externa", descripcion: "Descripción de la categoría" }],
  ZonasOee: ["referencia", "Zonas de clasificación del medidor de OEE.", "una zona", EDITABLE, { zona: "Nombre de la zona", hasta: "Límite superior de OEE de la zona: 0.55 equivale a 55 %" }],
  Telemetria: ["vivo", "Lecturas de los sensores de la máquina.", "las lecturas de un segundo", "Optix, cada segundo", {
    id: "Identificador del registro", ts: "Fecha y hora de la lectura", rpm: "Velocidad de giro del tornillo, en rpm", temp_c: "Temperatura del barril, en °C", amperaje: "Corriente eléctrica del motor, en A", vibracion: "Vibración del rodamiento, en mm/s",
    presion: "Presión en el interior del barril, en bar", flujo_tnh: "Producción instantánea, en t/h", estado: "Estado de la máquina: Operando, Advertencia, En falla, entre otros", linea: LINEA }],
  Produccion: ["vivo", "Totales acumulados del turno, utilizados para calcular el OEE.", "el total acumulado hasta ese segundo", "Optix, cada segundo", {
    id: "Identificador del registro", ts: "Fecha y hora del registro", tn_producidas: "Toneladas producidas", tn_teoricas: "Toneladas posibles a capacidad máxima", tn_plan: "Toneladas previstas en el plan",
    tn_conformes: "Toneladas de producto conforme", min_planificados: "Minutos transcurridos del turno", min_parada: "Minutos con la máquina detenida", linea: LINEA }],
  Paradas: ["vivo", "Registro de las fallas de la máquina, con su inicio, término y motivo.", "una falla", "Optix, al inicio y al término de cada falla", {
    id: "Identificador del registro", ts_inicio: "Fecha y hora de inicio", ts_fin: "Fecha y hora de término. Vacío si no se registró el cierre", motivo: "Motivo de la falla", componente: "Componente afectado", minutos: "Duración, en minutos", linea: LINEA }],
  ProduccionDiaria: ["historial", "Producción diaria de cada línea, clasificada por resultado.", "un producto, por línea y por día", "npm run historial", {
    fecha: "Fecha de producción", linea: LINEA, producto: "Código del producto", tn_terminado: "Toneladas de producto conforme", tn_reproceso: "Toneladas destinadas a reproceso", tn_merma: "Toneladas de merma",
    min_planificados: "Minutos planificados: 1,440 equivalen a 24 h" }],
  ParadasDiarias: ["historial", "Tiempo de parada diario de cada línea, con su causa.", "un motivo de parada, por línea y por día", "npm run historial", {
    id: "Identificador del registro", fecha: "Fecha de la parada", linea: LINEA, categoria: "Tipo de causa", motivo: "Motivo de la parada, por ejemplo Limpieza", minutos: "Duración, en minutos" }],
};

const propiedad = (tabla, columna, nombre, texto) => `
IF ${columna ? `COL_LENGTH('dbo.${tabla}','${columna}')` : `OBJECT_ID('dbo.${tabla}','U')`} IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM sys.extended_properties WHERE class = 1 AND major_id = OBJECT_ID('dbo.${tabla}') AND name = '${nombre}'
    AND minor_id = ${columna ? `COLUMNPROPERTY(OBJECT_ID('dbo.${tabla}'), '${columna}', 'ColumnId')` : 0})
  EXEC sys.sp_addextendedproperty '${nombre}', ${valor(texto)}, 'SCHEMA', 'dbo', 'TABLE', '${tabla}'${columna ? `, 'COLUMN', '${columna}'` : ""};`;

/** Graba las descripciones que falten. */
export async function describir(ejecutar) {
  for (const [tabla, [grupo, que, fila, origen, columnas]] of Object.entries(TABLAS)) {
    const partes = [propiedad(tabla, null, "MS_Description", que), propiedad(tabla, null, "Grupo", grupo), propiedad(tabla, null, "Fila", fila), propiedad(tabla, null, "Origen", origen)];
    for (const [c, texto] of Object.entries(columnas)) partes.push(propiedad(tabla, c, "MS_Description", texto));
    await ejecutar(partes.join("\n"));
  }
}
