"use client";
import { useEffect, useRef } from "react";
import { CartesianGrid, ComposedChart, Line, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Ayuda, EJE } from "./Graficos";
import type { LecturaHora, Sensor } from "@/lib/kpi";

/** Ventana con el último minuto de un sensor en grande. Sigue actualizándose mientras está abierta. */
export function DetalleSensor({ sensor: s, historia, cerrar }: { sensor: Sensor; historia: LecturaHora[]; cerrar: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);

  const datos = historia.map(h => ({ hora: h.hora, valor: h[s.clave] }));
  const valores = datos.map(d => d.valor);
  const fuera = (v: number) => v < s.min || v > s.max;
  const texto = (v: number) => `${v.toFixed(s.dec)} ${s.unidad}`;
  const ultimo = datos[datos.length - 1];
  const mal = !!ultimo && fuera(ultimo.valor);
  const numFuera = valores.filter(fuera).length;

  return (
    <dialog ref={ref} className="detalle" aria-labelledby="detalle-t" onClose={cerrar} onClick={e => e.target === e.currentTarget && e.currentTarget.close()}>
      <div>
        <div className="detalle-cabeza">
          <div>
            <h2 id="detalle-t">{s.nombre}</h2>
            <p>{s.que}. Rango normal: {s.min} a {s.max} {s.unidad}</p>
          </div>
          <button type="button" onClick={() => ref.current?.close()}>Cerrar</button>
        </div>
        {ultimo ? (
          <>
            <dl className="ejemplo">
              <div className={mal ? "t-mal" : ""}><dt>Valor a las {ultimo.hora}</dt><dd>{texto(ultimo.valor)}{mal && " · fuera de rango"}</dd></div>
              <div><dt>Mínimo</dt><dd>{texto(Math.min(...valores))}</dd></div>
              <div><dt>Promedio</dt><dd>{texto(valores.reduce((a, v) => a + v, 0) / valores.length)}</dd></div>
              <div><dt>Máximo</dt><dd>{texto(Math.max(...valores))}</dd></div>
              <div className={numFuera ? "t-mal" : ""}><dt>Lecturas fuera de rango</dt><dd>{numFuera} de {valores.length}</dd></div>
            </dl>
            <p className="leyenda">Último minuto, una lectura por segundo <span className="linea">{s.nombre} ({s.unidad})</span><span className="franja">Rango normal</span></p>
            <ResponsiveContainer width="100%" height={320}>
              <ComposedChart data={datos} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <ReferenceArea y1={s.min} y2={s.max} fill="var(--serie)" fillOpacity={0.14} ifOverflow="extendDomain" />
                <CartesianGrid vertical={false} stroke="var(--linea)" />
                <XAxis dataKey="hora" {...EJE} minTickGap={40} />
                <YAxis {...EJE} axisLine={false} width={48} domain={["auto", "auto"]} />
                <Tooltip cursor={{ stroke: "var(--tinta2)" }} content={({ active, payload }) => {
                  const d = (payload as readonly { payload: (typeof datos)[number] }[] | undefined)?.[0]?.payload;
                  return d ? <Ayuda activo={active} titulo={d.hora} filas={[[s.nombre, texto(d.valor)], ["Estado", fuera(d.valor) ? "Fuera de rango" : "Normal"]]} /> : null;
                }} />
                <Line dataKey="valor" stroke="var(--serie)" strokeWidth={2} dot={false} activeDot={{ r: 5, stroke: "var(--panel)", strokeWidth: 2 }} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
            <details>
              <summary>Ver registro detallado</summary>
              <div className="valores">
                {[...datos].reverse().map((d, i) => (
                  <div key={i} className={fuera(d.valor) ? "t-mal" : ""}><span>{d.hora}</span><b>{texto(d.valor)}</b></div>
                ))}
              </div>
            </details>
          </>
        ) : <p>Todavía no hay lecturas</p>}
      </div>
    </dialog>
  );
}
