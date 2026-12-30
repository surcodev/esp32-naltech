import "server-only";
import { calcular, type Acumulado, type ClaveKpi, type Config, type Falla, type FichaVivo, type Instantanea, type Kpis, type Lectura, type LecturaHora, type Sensor, type TipoFalla, type Zona } from "./kpi";
import { consultar, errorSql } from "./sql";

const ACUM = "tn_producidas producidas, tn_teoricas teoricas, tn_plan [plan], tn_conformes conformes, min_planificados minPlan, min_parada minParada";
const SENS = "rpm, temp_c, amperaje, vibracion, presion, flujo_tnh";

// Metas, rangos y catálogos. Se releen cada 5 s: un cambio en SQL Server se ve sin reiniciar nada
let config: { valor: Config; leida: number } | null = null;
async function leerConfig(): Promise<Config> {
  if (config && Date.now() - config.leida < 5000) return config.valor;
  // La línea en vivo es la que Optix está escribiendo
  const [ficha] = await consultar<FichaVivo>(
    `SELECT l.linea, l.nombre, l.equipo, l.capacidad_tnh capacidad, l.ritmo_tnh ritmo, l.factor_plan factorPlan
     FROM dbo.Lineas l WHERE l.linea = (SELECT TOP 1 linea FROM dbo.Telemetria ORDER BY id DESC)`,
  );
  const metas = await consultar<{ indicador: ClaveKpi; valor: number }>("SELECT indicador, valor FROM dbo.Metas WHERE ambito = 'vivo'");
  const sensores = await consultar<Sensor>(
    `SELECT sensor clave, nombre, unidad, decimales [dec], minimo [min], maximo [max], descripcion que
     FROM dbo.Sensores WHERE linea = (SELECT TOP 1 linea FROM dbo.Telemetria ORDER BY id DESC) ORDER BY orden`,
  );
  const zonas = await consultar<Zona>("SELECT zona nombre, hasta FROM dbo.ZonasOee ORDER BY hasta");
  const tiposFalla = await consultar<TipoFalla>("SELECT nombre, componente, efecto, indicador FROM dbo.Fallas ORDER BY detiene DESC, indicador DESC, nombre");
  const valor = { ficha, metas: Object.fromEntries(metas.map(m => [m.indicador, m.valor])) as Kpis, sensores, zonas, tiposFalla };
  config = { valor, leida: Date.now() };
  return valor;
}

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
type FilaParada = { id: number; inicio: string; estado: Falla["estado"]; motivo: string | null; componente: string | null; minutos: number | null };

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

    const conf = await leerConfig();
    const historia = await consultar<LecturaHora>(
      `SELECT ${SENS}, CONVERT(varchar(8), ts, 108) hora FROM (SELECT TOP 60 id, ts, ${SENS} FROM dbo.Telemetria ORDER BY id DESC) t ORDER BY id`,
    );
    const minutos = await consultar<Acumulado & { minuto: string }>(POR_MINUTO);
    // Sin hora de fin: sigue activa si la máquina no volvió a operar desde entonces. Si volvió, Optix se cerró
    // con la falla activa y nunca registró el final.
    const paradas = await consultar<FilaParada>(
      `SELECT TOP 8 CAST(id AS int) id, CONVERT(varchar(5), ts_inicio, 103) + ' ' + CONVERT(varchar(8), ts_inicio, 108) inicio,
         CASE WHEN ts_fin IS NOT NULL THEN 'cerrada'
              WHEN DATEADD(second, 2, ts_inicio) >= (SELECT TOP 1 ts FROM dbo.Telemetria WHERE estado = 'Operando' ORDER BY id DESC)
                AND NOT EXISTS (SELECT 1 FROM dbo.Paradas q WHERE q.id > p.id AND q.motivo = p.motivo) THEN 'activa'
              ELSE 'sin cierre' END estado, f.nombre motivo, f.componente, minutos
       FROM dbo.Paradas p LEFT JOIN dbo.Fallas f ON f.motivo = p.motivo ORDER BY id DESC`,
    );

    const { inicio, ...produccion } = prod;
    const { hora, estado, segSinDatos, ...sensores } = tel;
    return {
      ok: true,
      config: conf,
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
        motivo: p.motivo ?? "",
        componente: p.componente ?? "",
        segundos: p.minutos == null ? null : Math.round(p.minutos * 60),
        estado: p.estado,
      })),
    };
  } catch (e) {
    console.error("[sql]", e);
    return { ok: false, error: errorSql(e) };
  }
}
