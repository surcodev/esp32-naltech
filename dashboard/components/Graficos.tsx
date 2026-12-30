"use client";
import { Area, Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { NOMBRES, pct, type Minuto } from "@/lib/kpi";

export const EJE = { stroke: "var(--borde)", tick: { fill: "var(--tinta2)", fontSize: 12 }, tickLine: false } as const;
const MARGEN = { top: 8, right: 8, bottom: 0, left: 0 };

export function Ayuda({ activo, titulo, filas }: { activo?: boolean; titulo: string; filas: [string, string][] }) {
  if (!activo) return null;
  return (
    <div className="ayuda">
      <b>{titulo}</b>
      {filas.map(([n, v]) => <div key={n}><span>{n}</span><strong>{v}</strong></div>)}
    </div>
  );
}
const fila = (p: unknown) => (p as readonly { payload: Minuto }[] | undefined)?.[0]?.payload;

export function Ritmo({ datos }: { datos: Minuto[] }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <ComposedChart data={datos} margin={MARGEN}>
        <CartesianGrid vertical={false} stroke="var(--linea)" />
        <XAxis dataKey="hora" {...EJE} minTickGap={28} />
        <YAxis {...EJE} axisLine={false} width={36} domain={[0, 100]} allowDataOverflow={false} />
        <Tooltip cursor={{ fill: "#0000000f" }} content={({ active, payload }) => {
          const m = fila(payload);
          return m ? <Ayuda activo={active} titulo={m.hora} filas={[["Producción", `${m.kgMin.toFixed(1)} kg/min`], ["Plan", `${m.planKgMin.toFixed(1)} kg/min`]]} /> : null;
        }} />
        <Bar dataKey="kgMin" fill="var(--serie)" radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
        <Line dataKey="planKgMin" stroke="var(--tinta2)" strokeWidth={2} strokeDasharray="6 4" dot={false} activeDot={false} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function OeeMinuto({ datos, meta }: { datos: Minuto[]; meta: number }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <ComposedChart data={datos} margin={MARGEN}>
        <defs>
          <linearGradient id="relleno" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#00809a" stopOpacity={0.4} />
            <stop offset="1" stopColor="#00809a" stopOpacity={0.05} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="var(--linea)" />
        <XAxis dataKey="hora" {...EJE} minTickGap={28} />
        <YAxis {...EJE} axisLine={false} width={48} domain={[0, 1]} ticks={[0, 0.25, 0.5, 0.75, 1]} tickFormatter={v => pct(v, 0)} />
        <ReferenceLine y={meta} stroke="var(--tinta2)" strokeWidth={2} strokeDasharray="6 4" />
        <Tooltip cursor={{ stroke: "var(--tinta2)" }} content={({ active, payload }) => {
          const m = fila(payload);
          return m ? <Ayuda activo={active} titulo={m.hora} filas={(["oee", "disponibilidad", "rendimiento", "calidad"] as const).map(k => [NOMBRES[k], pct(m[k])])} /> : null;
        }} />
        <Area dataKey="oee" stroke="var(--serie)" strokeWidth={2} fill="url(#relleno)" dot={datos.length < 2} activeDot={{ r: 5, stroke: "var(--panel)", strokeWidth: 2 }} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

/** Minigráfico sin ejes; la banda marca el rango normal. */
export function Mini({ valores, min, max, banda, alerta }: { valores: number[]; min: number; max: number; banda?: boolean; alerta?: boolean }) {
  const lo = Math.min(min, ...valores), hi = Math.max(max, ...valores), rango = hi - lo || 1;
  const y = (v: number) => 30 - ((v - lo) / rango) * 28;
  const n = Math.max(1, valores.length - 1);
  return (
    <svg className={`mini ${alerta ? "alerta" : ""}`} viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
      {banda && <rect x="0" width="100" y={y(max)} height={y(min) - y(max)} />}
      <polyline points={valores.map((v, i) => `${((i / n) * 100).toFixed(1)},${y(v).toFixed(1)}`).join(" ")} />
    </svg>
  );
}
