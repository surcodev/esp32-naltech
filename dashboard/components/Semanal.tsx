"use client";
import { useState } from "react";
import { Produccion, TiempoMuerto, Uso, type Punto } from "@/components/GraficosSemana";
import { Titulo } from "@/components/Titulo";
import type { ClaveAyuda } from "@/lib/ayudas";
import { pct } from "@/lib/kpi";
import {
  CATEGORIAS, COLOR_CATEGORIA, COLOR_PRODUCTO, causas, indicadores, num, rango,
  type Categoria, type DatosSemana, type FichaLinea, type Semana,
} from "@/lib/semanal";

const VISIBLES = 8;

const FORMULAS: [string, string, string][] = [
  ["Producción total", "terminado + reproceso + merma", "Producción completa de la línea. Los tres porcentajes suman 100 %"],
  ["% producto terminado, reproceso y merma", "cada uno ÷ producción total", "Proporción de producto conforme, de producto que se vuelve a procesar y de producto perdido"],
  ["Rendimiento (t/h)", "producción total ÷ horas en marcha", "Velocidad de producción en marcha. No considera las paradas"],
  ["Tiempo muerto", "horas de parada ÷ horas planificadas", "La semana planificada es de lunes a sábado, 24 h al día: 144 h por línea"],
  ["Uso de capacidad", "producción total ÷ (capacidad en t/h × horas planificadas)", "Disminuye con las paradas o con una velocidad de producción menor"],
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

export function Semanal({ lineas, semanas, metas, productos: catalogo, categorias, hoy }: DatosSemana) {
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
  const deLinea = indicadores(actual, lineas, hoy?.linea ?? "L2");
  const nombre = (id: string) => lineas.find(f => f.linea === id)?.nombre ?? id;

  const cambio = (dif: number | undefined, texto: string, subirEsBueno = true) =>
    dif == null ? null : <> <b className={dif >= 0 === subirEsBueno ? "t-bien" : "t-mal"}>{dif >= 0 ? "▲" : "▼"} {texto}</b></>;
  const meta = (ayuda: ClaveAyuda, titulo: string, v: number, limite: number, minimo: boolean, que: string) => {
    const bien = minimo ? v >= limite : v <= limite;
    return (
      <article key={titulo} className={`panel kpi ${bien ? "bien" : "mal"}`}>
        <Titulo ayuda={ayuda}>{titulo}</Titulo>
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
        <select value={sel} onChange={e => setSel(Number(e.target.value))} aria-label="Seleccionar semana">
          {semanas.map((s, i) => i >= primera && <option key={s.lunes} value={i}>Semana {s.numero} ({rango(s.lunes)})</option>).reverse()}
        </select>
        <button onClick={() => setSel(sel + 1)} disabled={sel >= ultima} aria-label="Semana siguiente">▶</button>
        <span>Los gráficos muestran la semana seleccionada{visibles.length > 1 && ` y las ${visibles.length - 1} anteriores`}. Cada número corresponde a una semana del año</span>
      </div>

      <section className="rejilla cinco">
        <article className="panel kpi neutro">
          <Titulo ayuda="terminado">Producto terminado</Titulo>
          <div className="val">{num(t.terminado)} t</div>
          <p>Semana anterior{a ? ` ${num(a.terminado)} t` : ": sin datos"}{cambio(a && t.terminado - a.terminado, a ? pct(Math.abs(t.terminado / a.terminado - 1)) : "")}</p>
          <p>Acumulado {actual.anio}: {num(acumulado)} t</p>
        </article>
        <article className="panel kpi neutro">
          <Titulo ayuda="ritmoSemana">Rendimiento</Titulo>
          <div className="val">{t.ritmo.toFixed(1)} t/h</div>
          <p>Semana anterior{a ? ` ${a.ritmo.toFixed(1)} t/h` : ": sin datos"}{cambio(a && Math.abs(t.ritmo - a.ritmo) >= 0.05 ? t.ritmo - a.ritmo : undefined, a ? Math.abs(t.ritmo - a.ritmo).toFixed(1) : "")}</p>
          <p>Promedio por línea en marcha</p>
        </article>
        {meta("pctTerminado", "% producto terminado", t.pctTerminado, metas.terminado, true, "Conforme sin reproceso")}
        {meta("pctReproceso", "% reproceso", t.pctReproceso, metas.reproceso, false, "Producto que se vuelve a procesar")}
        {meta("pctMerma", "% merma", t.pctMerma, metas.merma, false, "Producto no recuperable")}
      </section>

      <section className="rejilla tres-iguales">
        {series.map(({ ficha, puntos }) => {
          const p = puntos[puntos.length - 1], c = lista.find(x => x.linea === ficha.linea);
          const productos = catalogo.filter(x => semanas.some(s => s.produccion.some(q => q.linea === ficha.linea && q.producto === x.producto)));
          const bien = p.muerto <= metas.muerto;
          return (
            <div key={ficha.linea} className="columna">
              <article className={`panel kpi ${bien ? "bien" : "mal"}`}>
                <Titulo ayuda="linea" className="linea-t">{ficha.nombre} <small>{ficha.proceso}, capacidad {ficha.capacidad} t/h</small></Titulo>
                <p className="lectura">
                  Producto terminado: <b>{num(p.total)} t</b>, con un uso de capacidad del <b>{pct(p.uso, 0)}</b>.
                  Tiempo muerto: <b className={bien ? "t-bien" : "t-mal"}>{pct(p.muerto, 0)}</b>{bien ? "" : ` (máx. ${pct(metas.muerto, 0)})`}.
                  {c && <> Causa principal: <b>{c.motivo.toLowerCase()}</b>, {(c.minutos / 60).toFixed(0)} h.</>}
                </p>
              </article>
              <article className="panel">
                <Titulo ayuda="produccionSemana">Producción por semana</Titulo>
                {productos.length > 1 && <Leyenda colores={productos.map(x => [x.nombre, COLOR_PRODUCTO[x.producto]])} />}
                {productos.length === 1 && <p className="claves">Producto: {productos[0].nombre.toLowerCase()}</p>}
                <Produccion datos={puntos} productos={productos.map(x => x.producto)} maximo={maxTon} />
              </article>
              <article className="panel">
                <Titulo ayuda="uso">Uso de capacidad</Titulo>
                <p className="claves">Línea punteada: meta mínima {pct(metas.uso, 0)}</p>
                <Uso datos={puntos} meta={metas.uso} />
              </article>
              <article className="panel">
                <Titulo ayuda="muerto">Tiempo muerto por tipo de causa <small>% del tiempo planificado</small></Titulo>
                <Leyenda colores={CATEGORIAS.map(x => [x, COLOR_CATEGORIA[x]])} />
                <TiempoMuerto datos={puntos} maximo={maxMuerto} />
              </article>
            </div>
          );
        })}
      </section>

      {hoy && (
        <article className="panel">
          <Titulo ayuda="hoy">{nombre(hoy.linea)}: resultados del día <small>registrados por Optix hasta las {hoy.hasta}</small></Titulo>
          <p>Comparación del día en curso con la semana {actual.numero}. Los datos de hoy aún no forman parte del historial</p>
          <div className="desliza">
            <table>
              <thead><tr><th>Periodo</th><th className="num">Producción total</th><th className="num">Horas planificadas</th><th className="num">Rendimiento</th><th className="num">Producto conforme</th><th className="num">Tiempo muerto</th></tr></thead>
              <tbody>
                <tr><td><b>Hoy</b> ({hoy.fallas} {hoy.fallas === 1 ? "falla" : "fallas"})</td><td className="num">{hoy.producido.toFixed(2)} t</td><td className="num">{hoy.horas.toFixed(1)} h</td><td className="num">{hoy.ritmo.toFixed(1)} t/h</td><td className="num">{pct(hoy.pctBueno)}</td><td className="num">{pct(hoy.muerto)}</td></tr>
                <tr><td>Semana {actual.numero}</td><td className="num">{num(deLinea.terminado / (deLinea.pctTerminado || 1))} t</td><td className="num">{num(deLinea.minPlan / 60)} h</td><td className="num">{deLinea.ritmo.toFixed(1)} t/h</td><td className="num">{pct(deLinea.pctTerminado)}</td><td className="num">{pct(deLinea.muerto)}</td></tr>
              </tbody>
            </table>
          </div>
        </article>
      )}

      <article className="panel">
        <Titulo ayuda="causas">Principales causas de parada en la semana {actual.numero}</Titulo>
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
        <summary>Método de cálculo de los indicadores</summary>
        <div className="desliza"><table><tbody>{FORMULAS.map(([n, f, q]) => <tr key={n}><td><b>{n}</b></td><td>{f}</td><td>{q}</td></tr>)}{categorias.map(x => <tr key={x.categoria}><td><b>{x.categoria}</b></td><td>tipo de causa</td><td>{x.descripcion}</td></tr>)}</tbody></table></div>
      </details>
    </>
  );
}
