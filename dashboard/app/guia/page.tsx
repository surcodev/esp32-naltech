"use client";
import { Fragment } from "react";
import { Aguja } from "@/components/Aguja";
import { useDatos } from "@/components/Datos";
import { NOMBRES, colorZona, kg, pct, zonaOee, type ClaveKpi } from "@/lib/kpi";

const PREGUNTAS: [ClaveKpi, string][] = [
  ["disponibilidad", "¿La máquina operó durante el tiempo planificado?"],
  ["rendimiento", "¿La máquina produjo a la velocidad esperada?"],
  ["calidad", "¿El producto cumple la especificación?"],
];
export default function Guia() {
  const { datos } = useDatos();
  if (!datos) return null;
  const { kpis: k, produccion: p } = datos;
  const { ficha, metas, zonas, sensores, tiposFalla } = datos.config;
  const cap = `${ficha.capacidad} t/h`, kgMin = (t: number) => (t * 1000) / 60;
  const porques: [string, string[]][] = [
    ["Calidad: 99 %", ["En operación normal, 99 de cada 100 kg son conformes: 99 ÷ 100 = 99 %.", "Con sobretemperatura, 91 de cada 100 kg son conformes.", "Con vibración excesiva, 94 de cada 100 kg son conformes."]],
    [`Rendimiento: cerca de ${pct(ficha.ritmo / ficha.capacidad, 0)}`, [`La capacidad de la máquina es de ${cap}, equivalente a ${kgMin(ficha.capacidad).toFixed(1)} kg por minuto.`, `Su ritmo normal es de ${ficha.ritmo} t/h, equivalente a ${kgMin(ficha.ritmo).toFixed(1)} kg por minuto.`, `${kgMin(ficha.ritmo).toFixed(1)} ÷ ${kgMin(ficha.capacidad).toFixed(1)} = ${pct(ficha.ritmo / ficha.capacidad, 0)}. La simulación aplica una variación aleatoria de ±3 %.`]],
    ["Efecto de una parada", ["Disponibilidad: disminuye, porque se reduce el tiempo de operación.", "Rendimiento: no cambia, porque solo considera la velocidad mientras la máquina está en marcha.", "Calidad: no cambia, porque la máquina detenida no genera producto."]],
  ];
  const min = (m: number) => `${m.toFixed(2)} min`;
  const formulas: { clave: ClaveKpi; formula: string; ahora: string; que: string }[] = [
    { clave: "oee", formula: "Disponibilidad × Rendimiento × Calidad", ahora: `${pct(k.disponibilidad)} × ${pct(k.rendimiento)} × ${pct(k.calidad)}`, que: "Proporción de la capacidad de la máquina que se convirtió en producto conforme." },
    { clave: "disponibilidad", formula: "(min planificados − min de parada) ÷ min planificados", ahora: `(${min(p.minPlan)} − ${min(p.minParada)}) ÷ ${min(p.minPlan)}`, que: "Proporción del tiempo planificado en que la máquina estuvo en marcha." },
    { clave: "rendimiento", formula: "kg producidos ÷ (kg teóricos × Disponibilidad)", ahora: `${kg(p.producidas)} ÷ (${kg(p.teoricas)} × ${pct(k.disponibilidad)})`, que: `Producción de la máquina en marcha respecto a su capacidad (${cap}). No considera las paradas.` },
    { clave: "calidad", formula: "kg conformes ÷ kg producidos", ahora: `${kg(p.conformes)} ÷ ${kg(p.producidas)}`, que: "Proporción de la producción que cumple la especificación. Los kg conformes son los kilos de producto apto para la venta." },
    { clave: "cumplimiento", formula: "kg producidos ÷ kg del plan", ahora: `${kg(p.producidas)} ÷ ${kg(p.plan)}`, que: "Avance de la producción respecto al plan del turno. No forma parte del OEE." },
  ];

  return (
    <>
      <section className="rejilla guia-cabeza">
        <article className="panel">
          <h2 className="grande">¿Qué es el OEE?</h2>
          <p className="texto">Eficiencia General de los Equipos (<i lang="en">Overall Equipment Effectiveness</i>). Indicador que evalúa tres aspectos de la operación de la máquina:</p>
          <div className="preguntas">
            {PREGUNTAS.map(([c, t], i) => (
              <Fragment key={c}>
                {i > 0 && <span className="por" aria-hidden="true">×</span>}
                <div className="pregunta">
                  <h3>{NOMBRES[c]}</h3>
                  <p>{t}</p>
                  <strong className={k[c] >= metas[c] ? "t-bien" : "t-mal"}>{pct(k[c])}</strong>
                </div>
              </Fragment>
            ))}
          </div>
          <p className="formula-grande">OEE = Disponibilidad × Rendimiento × Calidad = <b>{pct(k.oee)}</b></p>
        </article>
        <article className="panel heroe">
          <h2>OEE del turno</h2>
          <Aguja valor={k.oee} meta={metas.oee} zonas={zonas} />
          <p>Zona: <b>{zonaOee(k.oee, zonas)}</b></p>
        </article>
      </section>

      <article className="panel">
        <h2>Cálculo de los indicadores con los valores actuales</h2>
        <div className="formulas">
          {formulas.map(f => {
            const bien = k[f.clave] >= metas[f.clave];
            return (
              <div key={f.clave} className="formula">
                <div><h3>{NOMBRES[f.clave]}</h3><strong>{pct(k[f.clave])}</strong><small className={bien ? "t-bien" : "t-mal"}>{bien ? "▲ Cumple" : "▼ Por debajo de"} la meta de {pct(metas[f.clave], 0)}</small></div>
                <div><b>{f.formula}</b><code>{f.ahora} = {pct(k[f.clave])}</code><p>{f.que}</p></div>
              </div>
            );
          })}
        </div>
        <p className="texto">kg teóricos = {cap} × tiempo planificado. kg del plan = {pct(ficha.factorPlan, 0)} de los teóricos. Ambos valores continúan acumulándose con la máquina detenida. El cálculo comienza al iniciar Optix o al usar la opción «Reiniciar KPIs».</p>
      </article>

      <article className="panel">
        <h2>Interpretación de los valores</h2>
        <div className="rejilla tres-iguales porques">
          {porques.map(([t, lineas]) => (
            <div key={t} className="pregunta">
              <h3>{t}</h3>
              <ul>{lineas.map(l => <li key={l}>{l}</li>)}</ul>
            </div>
          ))}
        </div>
        <h3>Ejemplo: turno de 10 minutos con 2 minutos de parada</h3>
        <dl className="ejemplo">
          <div><dt>Disponibilidad</dt><dd>8 ÷ 10 = 80 %</dd></div>
          <div><dt>Rendimiento</dt><dd>100 %</dd></div>
          <div><dt>Calidad</dt><dd>99 %</dd></div>
          <div><dt>OEE</dt><dd>80 % × 100 % × 99 % = 79.2 %</dd></div>
        </dl>
      </article>

      <section className="rejilla tres-iguales">
        <article className="panel">
          <h2>Rango normal de los sensores</h2>
          <table><tbody>{sensores.map(s => <tr key={s.clave}><td><b>{s.nombre}</b></td><td>{s.que}</td><td className="num">{s.min} a {s.max} {s.unidad}</td></tr>)}</tbody></table>
        </article>
        <article className="panel">
          <h2>Indicador afectado por cada falla</h2>
          <table><tbody>{tiposFalla.map(f => <tr key={f.nombre}><td style={{ whiteSpace: "normal" }}><b>{f.nombre}</b></td><td>{f.efecto}</td><td className="num">{f.indicador}</td></tr>)}</tbody></table>
        </article>
        <article className="panel">
          <h2>Zonas del OEE</h2>
          <table><tbody>{zonas.map((z, i) => <tr key={z.nombre}><td><i className="muestra" style={{ background: colorZona(z.nombre).color }} /><b>{z.nombre}</b></td><td className="num">{Math.round((zonas[i - 1]?.hasta ?? 0) * 100)} a {Math.round(z.hasta * 100)} %</td></tr>)}</tbody></table>
          <p>Referencia orientativa: los límites varían según la industria.</p>
        </article>
      </section>
    </>
  );
}
