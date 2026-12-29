"use client";
import { useState } from "react";
import { Produccion, TiempoMuerto, Uso, type Punto } from "@/components/GraficosSemana";
import { pct } from "@/lib/kpi";
import {
  CATEGORIAS, COLOR_CATEGORIA, COLOR_PRODUCTO, METAS_SEM, causas, indicadores, num, rango,
  type Categoria, type FichaLinea, type Producto, type Semana,
} from "@/lib/semanal";

const VISIBLES = 8;

const FORMULAS: [string, string, string][] = [
  ["Producción total", "terminado + reproceso + merma", "Todo lo que salió de la línea. Los tres porcentajes suman 100 %"],
  ["% producto terminado, reproceso y merma", "cada uno ÷ producción total", "Qué parte salió bien, qué parte se vuelve a procesar y qué parte se pierde"],
  ["Rendimiento (t/h)", "producción total ÷ horas en marcha", "Velocidad mientras trabaja. Las paradas no cuentan"],
  ["Tiempo muerto", "horas paradas ÷ horas planificadas", "Se planifican 24 h de lunes a sábado: 144 h por línea"],
  ["Uso de capacidad", "producción total ÷ (capacidad en t/h × horas planificadas)", "Baja si la línea se detiene o si trabaja lento"],
  ["Tipos de causa", "Mantenimiento, Proceso, Externa", "Se dañó un equipo; operación normal, como limpieza o cambio de producto; o algo ajeno a la línea, como un corte de energía"],
];

function aPunto(s: Semana, fichas: FichaLinea[], f: FichaLinea): Punto {
  const i = indicadores(s, fichas, f.linea);
  const productos: Punto["productos"] = {};
  for (const p of s.produccion) if (p.linea === f.linea) productos[p.producto] = p.terminado;
  const categorias = Object.fromEntries(
    CATEGORIAS.map(c => [c, s.paros.reduce((t, p) => (p.linea === f.linea && p.categoria === c ? t + p.minutos : t), 0) / i.minPlan]),
  ) as Record<Categoria, number>;
  return { semana: String(s.numero), titulo: `Semana ${s.numero}, ${rango(s.lunes)}`, total: i.terminado, ritmo: i.ritmo, uso: i.uso, muerto: i.muerto, productos, categorias };
}

function Leyenda({ colores }: { colores: [string, string][] }) {
  return <p className="claves">{colores.map(([n, c]) => <span key={n}><i style={{ background: c }} />{n}</span>)}</p>;
}

export function Semanal({ lineas, semanas }: { lineas: FichaLinea[]; semanas: Semana[] }) {
  const ultima = semanas.length - 1, primera = Math.min(VISIBLES - 1, ultima);
  const [sel, setSel] = useState(ultima);
  const actual = semanas[sel], previa = semanas[sel - 1];
  const t = indicadores(actual, lineas), a = previa && indicadores(previa, lineas);
  const acumulado = semanas.slice(0, sel + 1).filter(s => s.anio === actual.anio).reduce((x, s) => x + indicadores(s, lineas).terminado, 0);

  const visibles = semanas.slice(Math.max(0, sel - VISIBLES + 1), sel + 1);
  const series = lineas.map(f => ({ ficha: f, puntos: visibles.map(s => aPunto(s, lineas, f)) }));
  // Misma escala en las tres líneas, para poder compararlas a simple vista
  const maxTon = Math.max(...series.flatMap(s => s.puntos.map(p => p.total))) * 1.12;
  const maxMuerto = Math.max(0.3, ...series.flatMap(s => s.puntos.map(p => p.muerto))) * 1.12;
  const lista = causas(actual.paros), mayor = lista[0]?.minutos ?? 1;
  const nombre = (id: string) => lineas.find(f => f.linea === id)?.nombre ?? id;

  const cambio = (dif: number | undefined, texto: string, subirEsBueno = true) =>
    dif == null ? null : <> <b className={dif >= 0 === subirEsBueno ? "t-bien" : "t-mal"}>{dif >= 0 ? "▲" : "▼"} {texto}</b></>;
  const meta = (titulo: string, v: number, limite: number, minimo: boolean, que: string) => {
    const bien = minimo ? v >= limite : v <= limite;
    return (
      <article key={titulo} className={`panel kpi ${bien ? "bien" : "mal"}`}>
        <h2>{titulo}</h2>
        <div className="val">{pct(v, 2)}</div>
        <p>Meta {minimo ? "mín." : "máx."} {pct(limite)} <b className={bien ? "t-bien" : "t-mal"}>{bien ? "✓ Cumple" : "✗ No cumple"}</b></p>
        <p>{que}</p>
      </article>
    );
  };

  return (
    <>
      <div className="filtro" role="group" aria-label="Semana">
        <button onClick={() => setSel(sel - 1)} disabled={sel <= primera} aria-label="Semana anterior">◀</button>
        <select value={sel} onChange={e => setSel(Number(e.target.value))} aria-label="Elegir semana">
          {semanas.map((s, i) => i >= primera && <option key={s.lunes} value={i}>Semana {s.numero} ({rango(s.lunes)})</option>).reverse()}
        </select>
        <button onClick={() => setSel(sel + 1)} disabled={sel >= ultima} aria-label="Semana siguiente">▶</button>
        <span>Los gráficos muestran la semana seleccionada{visibles.length > 1 && ` y las ${visibles.length - 1} anteriores`}</span>
      </div>

      <section className="rejilla cinco">
        <article className="panel kpi neutro">
          <h2>Producto terminado</h2>
          <div className="val">{num(t.terminado)} t</div>
          <p>Semana anterior{a ? ` ${num(a.terminado)} t` : ": sin datos"}{cambio(a && t.terminado - a.terminado, a ? pct(Math.abs(t.terminado / a.terminado - 1)) : "")}</p>
          <p>Acumulado {actual.anio}: {num(acumulado)} t</p>
        </article>
        <article className="panel kpi neutro">
          <h2>Rendimiento</h2>
          <div className="val">{t.ritmo.toFixed(1)} t/h</div>
          <p>Semana anterior{a ? ` ${a.ritmo.toFixed(1)} t/h` : ": sin datos"}{cambio(a && Math.abs(t.ritmo - a.ritmo) >= 0.05 ? t.ritmo - a.ritmo : undefined, a ? Math.abs(t.ritmo - a.ritmo).toFixed(1) : "")}</p>
          <p>Promedio por línea en marcha</p>
        </article>
        {meta("% producto terminado", t.pctTerminado, METAS_SEM.terminado, true, "Salió bien a la primera")}
        {meta("% reproceso", t.pctReproceso, METAS_SEM.reproceso, false, "Vuelve a entrar al proceso")}
        {meta("% merma", t.pctMerma, METAS_SEM.merma, false, "Se pierde")}
      </section>

      <section className="rejilla tres-iguales">
        {series.map(({ ficha, puntos }) => {
          const p = puntos[puntos.length - 1], c = lista.find(x => x.linea === ficha.linea);
          const productos = (["Soya", "Camarón", "Trucha"] as Producto[]).filter(x => semanas.some(s => s.produccion.some(q => q.linea === ficha.linea && q.producto === x)));
          const bien = p.muerto <= METAS_SEM.muerto;
          return (
            <div key={ficha.linea} className="columna">
              <article className={`panel kpi ${bien ? "bien" : "mal"}`}>
                <h2 className="linea-t">{ficha.nombre} <small>{ficha.proceso}, capacidad {ficha.capacidad} t/h</small></h2>
                <p className="lectura">
                  Produjo <b>{num(p.total)} t</b> y usó el <b>{pct(p.uso, 0)}</b> de su capacidad.
                  Estuvo parada el <b className={bien ? "t-bien" : "t-mal"}>{pct(p.muerto, 0)}</b> del tiempo{bien ? "" : ` (máx. ${pct(METAS_SEM.muerto, 0)})`}.
                  {c && <> Causa principal: <b>{c.motivo.toLowerCase()}</b>, {(c.minutos / 60).toFixed(0)} h.</>}
                </p>
              </article>
              <article className="panel">
                <h2>Producción por semana</h2>
                {productos.length > 1 && <Leyenda colores={productos.map(x => [x, COLOR_PRODUCTO[x]])} />}
                {productos.length === 1 && <p className="claves">Solo {productos[0].toLowerCase()}</p>}
                <Produccion datos={puntos} productos={productos} maximo={maxTon} />
              </article>
              <article className="panel">
                <h2>Uso de capacidad</h2>
                <p className="claves">Línea punteada: meta mínima {pct(METAS_SEM.uso, 0)}</p>
                <Uso datos={puntos} />
              </article>
              <article className="panel">
                <h2>Tiempo muerto por tipo de causa <small>% del tiempo planificado</small></h2>
                <Leyenda colores={CATEGORIAS.map(x => [x, COLOR_CATEGORIA[x]])} />
                <TiempoMuerto datos={puntos} maximo={maxMuerto} />
              </article>
            </div>
          );
        })}
      </section>

      <article className="panel">
        <h2>Qué detuvo más a la planta en la semana {actual.numero}</h2>
        <div className="desliza">
          <table>
            <thead><tr><th>Línea</th><th>Motivo</th><th>Tipo de causa</th><th className="num">Horas</th><th aria-hidden="true" /></tr></thead>
            <tbody>
              {lista.slice(0, 6).map(c => (
                <tr key={c.linea + c.categoria + c.motivo}>
                  <td>{nombre(c.linea)}</td><td>{c.motivo}</td>
                  <td><i className="muestra" style={{ background: COLOR_CATEGORIA[c.categoria] }} />{c.categoria}</td>
                  <td className="num">{(c.minutos / 60).toFixed(1)}</td>
                  <td className="barra"><div className="pista"><i style={{ width: `${(c.minutos / mayor) * 100}%` }} /></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>

      <details className="panel">
        <summary>Cómo se calcula cada indicador</summary>
        <div className="desliza"><table><tbody>{FORMULAS.map(([n, f, q]) => <tr key={n}><td><b>{n}</b></td><td>{f}</td><td>{q}</td></tr>)}</tbody></table></div>
      </details>
    </>
  );
}
