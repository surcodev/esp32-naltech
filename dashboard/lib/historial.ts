import "server-only";
import type { FichaCategoria, FichaLinea, FichaProducto, Historial, Hoy, Linea, MetasSem, Paro, Prod, Semana } from "./semanal";
import { consultar, errorSql } from "./sql";

// Lunes de cada fecha: 1900-01-01 fue lunes, así no depende del idioma de SQL Server
const LUNES = "DATEADD(day, -(DATEDIFF(day, '19000101', fecha) % 7), fecha)";

// Los acumuladores de Optix se reinician: se suman solo los avances entre filas seguidas de hoy
const HOY = `
WITH d AS (
  SELECT linea, ts, tn_producidas - LAG(tn_producidas) OVER (ORDER BY id) prod, tn_conformes - LAG(tn_conformes) OVER (ORDER BY id) conf,
    min_planificados - LAG(min_planificados) OVER (ORDER BY id) dmin, min_parada - LAG(min_parada) OVER (ORDER BY id) par
  FROM dbo.Produccion WHERE ts >= CAST(SYSDATETIME() AS date))
SELECT linea, CONVERT(varchar(5), MAX(ts), 108) hasta, SUM(prod) producido, SUM(conf) conforme, SUM(dmin) minutos, SUM(par) parado,
  (SELECT COUNT(*) FROM dbo.Paradas p WHERE p.linea = d.linea AND p.ts_inicio >= CAST(SYSDATETIME() AS date)) fallas
FROM d WHERE dmin > 0 GROUP BY linea`;

async function leerHoy(): Promise<Hoy | null> {
  const [{ existe }] = await consultar<{ existe: number }>("SELECT CASE WHEN OBJECT_ID('dbo.Produccion','U') IS NULL OR OBJECT_ID('dbo.Paradas','U') IS NULL THEN 0 ELSE 1 END existe");
  if (!existe) return null;
  const [f] = await consultar<{ linea: Linea; hasta: string; producido: number; conforme: number; minutos: number; parado: number; fallas: number }>(HOY);
  if (!f) return null;
  const marcha = f.minutos - f.parado;
  return {
    linea: f.linea, hasta: f.hasta, producido: f.producido, fallas: f.fallas, horas: f.minutos / 60, muerto: f.parado / f.minutos,
    pctBueno: f.producido ? f.conforme / f.producido : 0, ritmo: marcha > 0 ? f.producido / (marcha / 60) : 0,
  };
}

/** Historial por semana. Lo crea `npm run historial`; no depende de que Optix esté en marcha. */
export async function leerHistorial(): Promise<Historial> {
  try {
    const [{ existe }] = await consultar<{ existe: number }>("SELECT CASE WHEN OBJECT_ID('dbo.ProduccionDiaria','U') IS NULL THEN 0 ELSE 1 END existe");
    const vacio: Historial = { ok: false, error: "Todavía no hay historial. Ejecuta «npm run historial» en la carpeta dashboard." };
    if (!existe) return vacio;

    const lineas = await consultar<FichaLinea>("SELECT linea, nombre, proceso, capacidad_tnh capacidad FROM dbo.Lineas ORDER BY linea");
    const metas = await consultar<{ indicador: keyof MetasSem; valor: number }>("SELECT indicador, valor FROM dbo.Metas WHERE ambito = 'semanal'");
    const productos = await consultar<FichaProducto>("SELECT producto, nombre FROM dbo.Productos ORDER BY orden");
    const categorias = await consultar<FichaCategoria>("SELECT categoria, descripcion FROM dbo.Categorias ORDER BY categoria");
    const hoy = await leerHoy();
    // La semana ISO pertenece al año de su jueves
    const produccion = await consultar<Prod & { lunes: string; numero: number; anio: number }>(`
      WITH d AS (SELECT *, ${LUNES} lun FROM dbo.ProduccionDiaria)
      SELECT CONVERT(varchar(10), lun, 23) lunes, DATEPART(ISO_WEEK, lun) numero, YEAR(DATEADD(day, 3, lun)) anio, linea, producto,
        SUM(tn_terminado) terminado, SUM(tn_reproceso) reproceso, SUM(tn_merma) merma, SUM(min_planificados) minPlan
      FROM d GROUP BY lun, linea, producto ORDER BY lun, linea, producto`);
    const paros = await consultar<Paro & { lunes: string }>(`
      WITH d AS (SELECT *, ${LUNES} lun FROM dbo.ParadasDiarias)
      SELECT CONVERT(varchar(10), lun, 23) lunes, linea, categoria, motivo, SUM(minutos) minutos
      FROM d GROUP BY lun, linea, categoria, motivo`);

    const semanas = new Map<string, Semana>();
    for (const { lunes, numero, anio, ...p } of produccion) {
      const s = semanas.get(lunes) ?? { lunes, numero, anio, produccion: [], paros: [] };
      s.produccion.push(p);
      semanas.set(lunes, s);
    }
    for (const { lunes, ...p } of paros) semanas.get(lunes)?.paros.push(p);
    if (!semanas.size) return vacio;
    return { ok: true, lineas, semanas: [...semanas.values()], metas: Object.fromEntries(metas.map(m => [m.indicador, m.valor])) as MetasSem, productos, categorias, hoy };
  } catch (e) {
    console.error("[sql]", e);
    return { ok: false, error: errorSql(e) };
  }
}
