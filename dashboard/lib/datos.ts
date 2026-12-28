import "server-only";
import { calcular, type Acumulado, type Falla, type Instantanea, type Lectura } from "./kpi";
import { consultar } from "./sql";

const ACUM = "tn_producidas producidas, tn_teoricas teoricas, tn_plan [plan], tn_conformes conformes, min_planificados minPlan, min_parada minParada";
const SENS = "rpm, temp_c, amperaje, vibracion, presion, flujo_tnh";

// Optix guarda estos motivos sin tildes; aquí solo se corrige cómo se muestran
const TILDES: Record<string, string> = {
  "Vibracion excesiva": "Vibración excesiva",
  "Baja alimentacion (tolva vacia)": "Baja alimentación (tolva vacía)",
};

// Últimos 30 min, por minuto. Se filtra por id (clave primaria, una fila por segundo) para no
// recorrer la tabla. dmin <= 0 es un reinicio de los acumuladores: esa diferencia no vale.
const POR_MINUTO = `
WITH d AS (
  SELECT ts,
    tn_producidas - LAG(tn_producidas) OVER (ORDER BY id) prod, tn_teoricas - LAG(tn_teoricas) OVER (ORDER BY id) teor,
    tn_plan - LAG(tn_plan) OVER (ORDER BY id) pl, tn_conformes - LAG(tn_conformes) OVER (ORDER BY id) conf,
    min_planificados - LAG(min_planificados) OVER (ORDER BY id) dmin, min_parada - LAG(min_parada) OVER (ORDER BY id) par
  FROM dbo.Produccion WHERE id > (SELECT MAX(id) FROM dbo.Produccion) - 1801)
SELECT CONVERT(varchar(16), ts, 120) minuto, SUM(prod) producidas, SUM(teor) teoricas, SUM(pl) [plan],
  SUM(conf) conformes, SUM(dmin) minPlan, SUM(par) minParada
FROM d WHERE dmin > 0 AND ts > DATEADD(minute, -30, (SELECT MAX(ts) FROM d))
GROUP BY CONVERT(varchar(16), ts, 120) ORDER BY minuto`;

type FilaTel = Lectura & { hora: string; estado: string; segSinDatos: number };
type FilaProd = Acumulado & { inicio: string };
type FilaParada = { id: number; inicio: string; orden: string; cerrada: number; motivo: string | null; componente: string | null; minutos: number | null };

export async function leer(): Promise<Instantanea> {
  try {
    // Las fechas salen de SQL ya como texto en hora local: así no hay conversiones de zona horaria
    const [tel] = await consultar<FilaTel>(
      `SELECT TOP 1 ${SENS}, estado, CONVERT(varchar(8), ts, 108) hora, DATEDIFF(second, ts, SYSDATETIME()) segSinDatos FROM dbo.Telemetria ORDER BY id DESC`,
    );
    const [prod] = await consultar<FilaProd>(
      `SELECT TOP 1 ${ACUM}, CONVERT(varchar(19), DATEADD(second, -min_planificados * 60 - 2, ts), 120) inicio FROM dbo.Produccion ORDER BY id DESC`,
    );
    if (!tel || !prod) return { ok: false, error: "Todavía no hay datos. Ejecuta la aplicación de Optix." };

    const historia = await consultar<Lectura>(
      `SELECT ${SENS} FROM (SELECT TOP 60 id, ${SENS} FROM dbo.Telemetria ORDER BY id DESC) t ORDER BY id`,
    );
    const minutos = await consultar<Acumulado & { minuto: string }>(POR_MINUTO);
    const paradas = await consultar<FilaParada>(
      `SELECT TOP 8 CAST(id AS int) id, CONVERT(varchar(5), ts_inicio, 103) + ' ' + CONVERT(varchar(8), ts_inicio, 108) inicio,
         CONVERT(varchar(19), ts_inicio, 120) orden, CASE WHEN ts_fin IS NULL THEN 0 ELSE 1 END cerrada, motivo, componente, minutos
       FROM dbo.Paradas ORDER BY id DESC`,
    );

    const { inicio, ...produccion } = prod;
    const { hora, estado, segSinDatos, ...sensores } = tel;
    return {
      ok: true,
      hora,
      estado,
      segSinDatos: Math.max(0, segSinDatos),
      inicioTurno: inicio.slice(11, 16),
      sensores,
      historia,
      produccion,
      kpis: calcular(produccion),
      minutos: minutos.map(m => ({
        hora: m.minuto.slice(11),
        kgMin: (m.producidas / m.minPlan) * 1000,
        planKgMin: (m.plan / m.minPlan) * 1000,
        ...calcular(m),
      })),
      fallas: paradas.map((p): Falla => ({
        id: p.id,
        inicio: p.inicio,
        motivo: TILDES[p.motivo ?? ""] ?? p.motivo ?? "",
        componente: p.componente ?? "",
        segundos: p.minutos == null ? null : Math.round(p.minutos * 60),
        // Abierta desde antes de este turno: Optix se cerró con la falla activa
        estado: p.cerrada ? "cerrada" : p.orden < inicio ? "sin cierre" : "activa",
      })),
    };
  } catch (e) {
    console.error("[sql]", e);
    return { ok: false, error: "Sin conexión a SQL Server" };
  }
}
