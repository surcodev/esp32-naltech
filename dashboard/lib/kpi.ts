// Fórmulas, metas y tipos compartidos entre servidor y navegador.
// Las fórmulas y metas son las mismas de Optix (SimuladorMezcladora.cs): si cambian allá, cambiar aquí.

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

export type Falla = {
  id: number;
  inicio: string;
  motivo: string;
  componente: string;
  segundos: number | null;
  estado: "activa" | "cerrada" | "sin cierre";
};
export type Minuto = Kpis & { hora: string; kgMin: number; planKgMin: number };

export type Instantanea =
  | { ok: false; error: string }
  | {
      ok: true;
      hora: string;
      inicioTurno: string;
      segSinDatos: number;
      estado: string;
      sensores: Lectura;
      historia: Lectura[];
      produccion: Acumulado;
      kpis: Kpis;
      minutos: Minuto[];
      fallas: Falla[];
    };

export const METAS: Kpis = { oee: 0.75, disponibilidad: 0.9, rendimiento: 0.85, calidad: 0.95, cumplimiento: 0.95 };

export const NOMBRES: Record<ClaveKpi, string> = {
  oee: "OEE",
  disponibilidad: "Disponibilidad",
  rendimiento: "Rendimiento",
  calidad: "Calidad",
  cumplimiento: "Cumplimiento del plan",
};

export const ZONAS = [
  { hasta: 0.25, nombre: "Crítico", color: "#bf616a", texto: "#ffffff" },
  { hasta: 0.55, nombre: "Por mejorar", color: "#ebcb8b", texto: "#2e3440" },
  { hasta: 0.7, nombre: "Típico", color: "#5e81ac", texto: "#ffffff" },
  { hasta: 0.85, nombre: "Alto", color: "#a3be8c", texto: "#2e3440" },
  { hasta: 1, nombre: "Clase mundial", color: "#8fbcbb", texto: "#2e3440" },
];
export const zonaOee = (v: number) => ZONAS.find(z => v < z.hasta) ?? ZONAS[ZONAS.length - 1];

// Rangos normales: los mismos de la pantalla Máquina en Optix
export const SENSORES: { clave: ClaveSensor; nombre: string; unidad: string; dec: number; min: number; max: number; que: string }[] = [
  { clave: "rpm", nombre: "Velocidad", unidad: "rpm", dec: 0, min: 270, max: 330, que: "Giro del tornillo" },
  { clave: "temp_c", nombre: "Temperatura", unidad: "°C", dec: 1, min: 75, max: 95, que: "Calor del barril" },
  { clave: "amperaje", nombre: "Amperaje", unidad: "A", dec: 0, min: 100, max: 140, que: "Carga del motor" },
  { clave: "vibracion", nombre: "Vibración", unidad: "mm/s", dec: 1, min: 0, max: 4, que: "Estado del rodamiento" },
  { clave: "presion", nombre: "Presión", unidad: "bar", dec: 0, min: 35, max: 45, que: "Presión en el barril" },
  { clave: "flujo_tnh", nombre: "Flujo", unidad: "t/h", dec: 2, min: 4.5, max: 5.5, que: "Producción instantánea" },
];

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
