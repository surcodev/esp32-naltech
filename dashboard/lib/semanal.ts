// Tipos y fórmulas de los indicadores semanales, compartidos entre servidor y navegador.

export const LINEAS = ["L1", "L2", "L3"] as const;
export type Linea = (typeof LINEAS)[number];
export const CATEGORIAS = ["Mantenimiento", "Proceso", "Externa"] as const;
export type Categoria = (typeof CATEGORIAS)[number];
export type Producto = "Soya" | "Camarón" | "Trucha";

export type FichaLinea = { linea: Linea; nombre: string; proceso: string; capacidad: number };
export type Paro = { linea: Linea; categoria: Categoria; motivo: string; minutos: number };
export type Prod = { linea: Linea; producto: Producto; terminado: number; reproceso: number; merma: number; minPlan: number };
export type Semana = { lunes: string; numero: number; anio: number; produccion: Prod[]; paros: Paro[] };
export type MetasSem = Record<"terminado" | "reproceso" | "merma" | "uso" | "muerto", number>;
export type FichaProducto = { producto: Producto; nombre: string };
export type FichaCategoria = { categoria: Categoria; descripcion: string };
/** Lo que Optix registró hoy, con los mismos indicadores del historial. */
export type Hoy = { linea: Linea; hasta: string; producido: number; pctBueno: number; ritmo: number; muerto: number; horas: number; fallas: number };
export type DatosSemana = { lineas: FichaLinea[]; semanas: Semana[]; metas: MetasSem; productos: FichaProducto[]; categorias: FichaCategoria[]; hoy: Hoy | null };
export type Historial = { ok: false; error: string } | ({ ok: true } & DatosSemana);

// Colores de los gráficos; todo lo demás viene de SQL Server
export const COLOR_PRODUCTO: Record<Producto, string> = { Soya: "#5b9440", Camarón: "#00809a", Trucha: "#cf7350" };
export const COLOR_CATEGORIA: Record<Categoria, string> = { Mantenimiento: "#8a5aa8", Proceso: "#d0851a", Externa: "#2f8fc4" };

const suma = <T,>(filas: T[], f: (x: T) => number) => filas.reduce((s, x) => s + f(x), 0);
const div = (a: number, b: number) => (b ? a / b : 0);

/** Indicadores de una semana, para una línea o para toda la planta (sin `linea`). */
export function indicadores(s: Semana, fichas: FichaLinea[], linea?: Linea) {
  const prod = linea ? s.produccion.filter(p => p.linea === linea) : s.produccion;
  const paros = linea ? s.paros.filter(p => p.linea === linea) : s.paros;
  const terminado = suma(prod, p => p.terminado), reproceso = suma(prod, p => p.reproceso), merma = suma(prod, p => p.merma);
  const total = terminado + reproceso + merma;
  const minPlan = suma(prod, p => p.minPlan), minParada = suma(paros, p => p.minutos);
  const posible = suma(prod, p => (p.minPlan / 60) * (fichas.find(f => f.linea === p.linea)?.capacidad ?? 0));
  return {
    terminado,
    pctTerminado: div(terminado, total),
    pctReproceso: div(reproceso, total),
    pctMerma: div(merma, total),
    ritmo: div(total, (minPlan - minParada) / 60), // t por hora en marcha
    uso: div(total, posible),
    muerto: div(minParada, minPlan),
    minPlan,
  };
}

/** Paradas agrupadas por línea y motivo, de mayor a menor. */
export function causas(paros: Paro[]): Paro[] {
  const m = new Map<string, Paro>();
  for (const p of paros) {
    const clave = `${p.linea}|${p.categoria}|${p.motivo}`;
    const previo = m.get(clave);
    if (previo) previo.minutos += p.minutos;
    else m.set(clave, { ...p });
  }
  return [...m.values()].sort((a, b) => b.minutos - a.minutos);
}

export const num = (v: number, dec = 0) => v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
export function rango(lunes: string) {
  const d = new Date(`${lunes}T00:00:00Z`);
  const f = (x: Date) => `${String(x.getUTCDate()).padStart(2, "0")}/${String(x.getUTCMonth() + 1).padStart(2, "0")}`;
  const sabado = new Date(d.getTime() + 5 * 86400000);
  return `${f(d)} al ${f(sabado)}/${sabado.getUTCFullYear()}`;
}
