// Fórmulas y tipos compartidos entre servidor y navegador. Metas, rangos y catálogos vienen de SQL Server.
// Los KPIs se calculan aquí. Optix solo guarda los acumulados del turno (SimuladorMezcladora.cs).

export type Acumulado = {
  producidas: number; // toneladas
  teoricas: number;
  plan: number;
  conformes: number;
  minPlan: number;
  minParada: number;
};

export type ClaveKpi = "oee" | "disponibilidad" | "rendimiento" | "calidad" | "cumplimiento";
export type Kpis = Record<ClaveKpi, number>;
export type ClaveSensor = "rpm" | "temp_c" | "amperaje" | "vibracion" | "presion" | "flujo_tnh";
export type Lectura = Record<ClaveSensor, number>;
export type LecturaHora = Lectura & { hora: string };

export type Falla = {
  id: number;
  inicio: string;
  motivo: string;
  componente: string;
  segundos: number | null;
  estado: "activa" | "cerrada" | "sin cierre";
};
export type Minuto = Kpis & { hora: string; kgMin: number; planKgMin: number };

export type Sensor = { clave: ClaveSensor; nombre: string; unidad: string; dec: number; min: number; max: number; que: string };
export type Zona = { nombre: string; hasta: number };
export type TipoFalla = { nombre: string; componente: string; efecto: string; indicador: string };
export type FichaVivo = { linea: string; nombre: string; equipo: string; capacidad: number; ritmo: number; factorPlan: number };
/** Lo que no cambia segundo a segundo: tablas Lineas, Metas, Sensores, ZonasOee y Fallas. */
export type Config = { ficha: FichaVivo; metas: Kpis; sensores: Sensor[]; zonas: Zona[]; tiposFalla: TipoFalla[] };

export type Instantanea =
  | { ok: false; error: string }
  | {
      ok: true;
      config: Config;
      hora: string;
      inicioTurno: string;
      segSinDatos: number;
      estado: string;
      sensores: Lectura;
      historia: LecturaHora[];
      produccion: Acumulado;
      kpis: Kpis;
      minutos: Minuto[];
      fallas: Falla[];
    };

export const NOMBRES: Record<ClaveKpi, string> = {
  oee: "OEE",
  disponibilidad: "Disponibilidad",
  rendimiento: "Rendimiento",
  calidad: "Calidad",
  cumplimiento: "Cumplimiento del plan",
};

// Solo el color se decide aquí; los límites están en la tabla ZonasOee
const COLOR_ZONA: Record<string, { color: string; texto: string }> = {
  "Crítico": { color: "#bf616a", texto: "#ffffff" },
  "Por mejorar": { color: "#ebcb8b", texto: "#0f2f3e" },
  "Típico": { color: "#00809a", texto: "#ffffff" },
  "Alto": { color: "#a3be8c", texto: "#0f2f3e" },
  "Clase mundial": { color: "#8fbcbb", texto: "#0f2f3e" },
};
export const colorZona = (nombre: string) => COLOR_ZONA[nombre] ?? { color: "#9db8c0", texto: "#0f2f3e" };
export const zonaOee = (v: number, zonas: Zona[]) => (zonas.find(z => v < z.hasta) ?? zonas[zonas.length - 1])?.nombre ?? "";

const div = (a: number, b: number) => (b ? a / b : 0);

/** teoricas crece también con la máquina parada; por eso el rendimiento se mide contra
 *  el tiempo operado. Si no, cada parada se descontaría dos veces en el OEE. */
export function calcular(a: Acumulado): Kpis {
  const disponibilidad = div(a.minPlan - a.minParada, a.minPlan);
  const rendimiento = div(a.producidas, a.teoricas * disponibilidad);
  const calidad = div(a.conformes, a.producidas);
  return { disponibilidad, rendimiento, calidad, oee: disponibilidad * rendimiento * calidad, cumplimiento: div(a.producidas, a.plan) };
}

/** Kilos que se dejaron de producir, o salieron no conformes, por componente del OEE. */
export function perdidas(a: Acumulado, k: Kpis) {
  const operado = a.teoricas * k.disponibilidad;
  return [
    { nombre: "Paradas", de: "Disponibilidad", kg: (a.teoricas - operado) * 1000 },
    { nombre: "Ritmo bajo", de: "Rendimiento", kg: Math.max(0, operado - a.producidas) * 1000 },
    { nombre: "No conforme", de: "Calidad", kg: (a.producidas - a.conformes) * 1000 },
  ];
}

export const pct = (v: number, dec = 1) => `${(v * 100).toFixed(dec)} %`;
export const kg = (t: number) => `${(t * 1000).toFixed(1)} kg`;
export function duracion(f: Falla) {
  if (f.estado === "activa") return "Activa";
  if (f.segundos == null) return "Sin cierre";
  return f.segundos < 60 ? `${f.segundos} s` : `${Math.floor(f.segundos / 60)} min ${f.segundos % 60} s`;
}
