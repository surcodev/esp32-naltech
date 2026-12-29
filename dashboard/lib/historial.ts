import "server-only";
import type { FichaLinea, Historial, Paro, Prod, Semana } from "./semanal";
import { consultar } from "./sql";

// Lunes de cada fecha: 1900-01-01 fue lunes, así no depende del idioma de SQL Server
const LUNES = "DATEADD(day, -(DATEDIFF(day, '19000101', fecha) % 7), fecha)";

/** Historial por semana. Lo crea `npm run historial`; no depende de que Optix esté en marcha. */
export async function leerHistorial(): Promise<Historial> {
  try {
    const [{ existe }] = await consultar<{ existe: number }>("SELECT CASE WHEN OBJECT_ID('dbo.ProduccionDiaria','U') IS NULL THEN 0 ELSE 1 END existe");
    const vacio: Historial = { ok: false, error: "Todavía no hay historial. Ejecuta «npm run historial» en la carpeta dashboard." };
    if (!existe) return vacio;

    const lineas = await consultar<FichaLinea>("SELECT linea, nombre, proceso, capacidad_tnh capacidad FROM dbo.Lineas ORDER BY linea");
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
    return semanas.size ? { ok: true, lineas, semanas: [...semanas.values()] } : vacio;
  } catch (e) {
    console.error("[sql]", e);
    return { ok: false, error: "Sin conexión a SQL Server" };
  }
}
