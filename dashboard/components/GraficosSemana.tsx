"use client";
import { Bar, CartesianGrid, ComposedChart, LabelList, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Ayuda, EJE } from "@/components/Graficos";
import { pct } from "@/lib/kpi";
import { CATEGORIAS, COLOR_CATEGORIA, COLOR_PRODUCTO, METAS_SEM, num, type Categoria, type Producto } from "@/lib/semanal";

export type Punto = {
  semana: string;
  titulo: string;
  total: number;
  ritmo: number;
  uso: number;
  muerto: number;
  productos: Partial<Record<Producto, number>>;
  categorias: Record<Categoria, number>; // parte del tiempo planificado
};

const MARGEN = { top: 20, right: 14, bottom: 0, left: 14 };
const TEXTO = { fill: "var(--tinta)", fontSize: 12 };
const punto = (p: unknown) => (p as readonly { payload: Punto }[] | undefined)?.[0]?.payload;
const PUNTEADO = { r: 3.5, strokeWidth: 0 };

/** Ritmo arriba y toneladas abajo: comparten las semanas, pero no la escala. */
export function Produccion({ datos, productos, maximo }: { datos: Punto[]; productos: Producto[]; maximo: number }) {
  const ayuda = ({ active, payload }: { active?: boolean; payload?: unknown }) => {
    const p = punto(payload);
    return p ? (
      <Ayuda activo={active} titulo={p.titulo} filas={[
        ["Ritmo", `${p.ritmo.toFixed(1)} t/h`],
        ...productos.map((x): [string, string] => [x, `${num(p.productos[x] ?? 0)} t`]),
        ["Total", `${num(p.total)} t`],
      ]} />
    ) : null;
  };
  return (
    <>
      <p className="eje-t">Ritmo en marcha (t/h)</p>
      <ResponsiveContainer width="100%" height={64}>
        <ComposedChart data={datos} margin={MARGEN} syncId="prod">
          <XAxis dataKey="semana" hide padding={{ left: 0, right: 0 }} scale="band" />
          <YAxis hide domain={[(min: number) => min * 0.9, (max: number) => max * 1.03]} />
          <Tooltip cursor={{ fill: "#0000000f" }} content={ayuda} />
          <Line dataKey="ritmo" stroke="var(--tinta2)" strokeWidth={2} dot={{ ...PUNTEADO, fill: "var(--tinta2)" }} isAnimationActive={false}>
            <LabelList dataKey="ritmo" position="top" formatter={v => Number(v).toFixed(1)} {...TEXTO} />
          </Line>
        </ComposedChart>
      </ResponsiveContainer>
      <p className="eje-t">Producto terminado (t)</p>
      <ResponsiveContainer width="100%" height={170}>
        <ComposedChart data={datos} margin={MARGEN}>
          <XAxis dataKey="semana" {...EJE} interval={0} />
          <YAxis hide domain={[0, maximo]} />
          <Tooltip cursor={{ fill: "#0000000f" }} content={ayuda} />
          {productos.map(x => (
            <Bar key={x} dataKey={(p: Punto) => p.productos[x] ?? 0} name={x} stackId="t" fill={COLOR_PRODUCTO[x]} stroke="var(--panel)" strokeWidth={1} maxBarSize={34} isAnimationActive={false} />
          ))}
          <Line dataKey="total" stroke="none" dot={false} activeDot={false} isAnimationActive={false}>
            <LabelList dataKey="total" position="top" formatter={v => num(Number(v))} {...TEXTO} />
          </Line>
        </ComposedChart>
      </ResponsiveContainer>
    </>
  );
}

export function Uso({ datos }: { datos: Punto[] }) {
  return (
    <ResponsiveContainer width="100%" height={190}>
      <ComposedChart data={datos} margin={MARGEN}>
        <CartesianGrid vertical={false} stroke="var(--linea)" />
        <XAxis dataKey="semana" {...EJE} interval={0} scale="band" />
        <YAxis hide domain={[0, 1]} ticks={[0, 0.25, 0.5, 0.75, 1]} />
        <Tooltip cursor={{ fill: "#0000000f" }} content={({ active, payload }) => {
          const p = punto(payload);
          return p ? <Ayuda activo={active} titulo={p.titulo} filas={[["Uso de capacidad", pct(p.uso)], ["Meta mínima", pct(METAS_SEM.uso, 0)]]} /> : null;
        }} />
        <ReferenceLine y={METAS_SEM.uso} stroke="var(--tinta2)" strokeDasharray="6 4" />
        <Line dataKey="uso" stroke="var(--serie)" strokeWidth={2} dot={{ ...PUNTEADO, fill: "var(--serie)" }} isAnimationActive={false}>
          <LabelList dataKey="uso" content={({ x, y, width, value, index }) => {
            // En una caída el número va debajo, para que la línea no lo tache
            const i = index ?? 0, v = Number(value);
            const caida = v < (datos[i - 1]?.uso ?? 0) - 0.05 || v < (datos[i + 1]?.uso ?? 0) - 0.05;
            return <text x={Number(x) + Number(width ?? 0) / 2} y={Number(y) + (caida ? 19 : -9)} textAnchor="middle" {...TEXTO}>{pct(v, 0)}</text>;
          }} />
        </Line>
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function TiempoMuerto({ datos, maximo }: { datos: Punto[]; maximo: number }) {
  return (
    <ResponsiveContainer width="100%" height={180}>
      <ComposedChart data={datos} margin={MARGEN}>
        <XAxis dataKey="semana" {...EJE} interval={0} />
        <YAxis hide domain={[0, maximo]} />
        <Tooltip cursor={{ fill: "#0000000f" }} content={({ active, payload }) => {
          const p = punto(payload);
          return p ? <Ayuda activo={active} titulo={p.titulo} filas={[...CATEGORIAS.map((c): [string, string] => [c, pct(p.categorias[c])]), ["Total", pct(p.muerto)]]} /> : null;
        }} />
        {CATEGORIAS.map(c => (
          <Bar key={c} dataKey={(p: Punto) => p.categorias[c]} name={c} stackId="m" fill={COLOR_CATEGORIA[c]} stroke="var(--panel)" strokeWidth={1} maxBarSize={34} isAnimationActive={false} />
        ))}
        <Line dataKey="muerto" stroke="none" dot={false} activeDot={false} isAnimationActive={false}>
          <LabelList dataKey="muerto" position="top" formatter={v => pct(Number(v), 0)} {...TEXTO} />
        </Line>
      </ComposedChart>
    </ResponsiveContainer>
  );
}
