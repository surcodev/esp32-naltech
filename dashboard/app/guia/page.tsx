"use client";
import { Fragment } from "react";
import { Aguja } from "@/components/Aguja";
import { useDatos } from "@/components/Datos";
import { METAS, NOMBRES, SENSORES, ZONAS, kg, pct, zonaOee, type ClaveKpi } from "@/lib/kpi";

const PREGUNTAS: [ClaveKpi, string][] = [
  ["disponibilidad", "¿Estuvo en marcha cuando debía?"],
  ["rendimiento", "¿Produjo a la velocidad esperada?"],
  ["calidad", "¿Lo producido salió bien?"],
];
const FALLAS = [
  ["Sobrecarga del motor", "Detiene la máquina", "Disponibilidad"],
  ["Paro de emergencia", "Detiene la máquina", "Disponibilidad"],
  ["Baja alimentación", "El flujo cae a cerca de 35 %", "Rendimiento"],
  ["Sobretemperatura", "Resta 8 puntos de producto conforme", "Calidad"],
  ["Vibración excesiva", "Resta 5 puntos de producto conforme", "Calidad"],
];
const PORQUES: [string, string[]][] = [
  ["¿Por qué Calidad da 99 %?", ["El simulador saca 99 kg buenos de cada 100: 99 ÷ 100 = 99 %.", "Con sobretemperatura salen buenos 91 de cada 100.", "Con vibración excesiva, 94 de cada 100."]],
  ["¿Por qué Rendimiento da cerca de 100 %?", ["En marcha debe hacer 5 t/h, es decir 83.3 kg por minuto.", "La simulación varía el flujo ±3 % al azar.", "Si hace 83.4 kg: 83.4 ÷ 83.3 = 100.1 %. Por eso a veces pasa un poco de 100 %."]],
  ["¿Por qué no cambian con un paro?", ["Piensa en un auto que va 1 hora a 100 km/h y luego para 30 minutos.", "Rendimiento: su velocidad en marcha sigue siendo 100 km/h.", "Disponibilidad: baja, porque estuvo menos tiempo andando.", "Calidad: queda igual, porque detenida no produce nada, ni bueno ni malo."]],
];

export default function Guia() {
  const { datos } = useDatos();
  if (!datos) return null;
  const { kpis: k, produccion: p } = datos;
  const min = (m: number) => `${m.toFixed(2)} min`;
  const formulas: { clave: ClaveKpi; formula: string; ahora: string; que: string }[] = [
    { clave: "oee", formula: "Disponibilidad × Rendimiento × Calidad", ahora: `${pct(k.disponibilidad)} × ${pct(k.rendimiento)} × ${pct(k.calidad)}`, que: "De todo lo que la máquina pudo producir, qué parte salió como producto bueno." },
    { clave: "disponibilidad", formula: "(min planificados − min de parada) ÷ min planificados", ahora: `(${min(p.minPlan)} − ${min(p.minParada)}) ÷ ${min(p.minPlan)}`, que: "Parte del tiempo planificado en que la máquina estuvo en marcha." },
    { clave: "rendimiento", formula: "kg producidos ÷ (kg teóricos × Disponibilidad)", ahora: `${kg(p.producidas)} ÷ (${kg(p.teoricas)} × ${pct(k.disponibilidad)})`, que: "Qué tan cerca de su capacidad (5 t/h) produjo mientras estuvo en marcha. Las paradas no cuentan aquí." },
    { clave: "calidad", formula: "kg conformes ÷ kg producidos", ahora: `${kg(p.conformes)} ÷ ${kg(p.producidas)}`, que: "Parte de lo producido que salió bien. kg conformes = kilos de producto bueno, los que cumplen la especificación y se pueden vender." },
    { clave: "cumplimiento", formula: "kg producidos ÷ kg del plan", ahora: `${kg(p.producidas)} ÷ ${kg(p.plan)}`, que: "Avance frente al plan del turno. No forma parte del OEE." },
  ];

  return (
    <>
      <section className="rejilla guia-cabeza">
        <article className="panel">
          <h2 className="grande">¿Qué es el OEE?</h2>
          <p className="texto">Eficiencia General de los Equipos (<i lang="en">Overall Equipment Effectiveness</i>). Combina tres preguntas sobre la máquina:</p>
          <div className="preguntas">
            {PREGUNTAS.map(([c, t], i) => (
              <Fragment key={c}>
                {i > 0 && <span className="por" aria-hidden="true">×</span>}
                <div className="pregunta">
                  <h3>{NOMBRES[c]}</h3>
                  <p>{t}</p>
                  <strong className={k[c] >= METAS[c] ? "t-bien" : "t-mal"}>{pct(k[c])}</strong>
                </div>
              </Fragment>
            ))}
          </div>
          <p className="formula-grande">OEE = Disponibilidad × Rendimiento × Calidad = <b>{pct(k.oee)}</b></p>
        </article>
        <article className="panel heroe">
          <h2>OEE del turno</h2>
          <Aguja valor={k.oee} />
          <p>Zona: <b>{zonaOee(k.oee).nombre}</b></p>
        </article>
      </section>

      <article className="panel">
        <h2>Cómo se calcula cada KPI, con los números de ahora</h2>
        <div className="formulas">
          {formulas.map(f => {
            const bien = k[f.clave] >= METAS[f.clave];
            return (
              <div key={f.clave} className="formula">
                <div><h3>{NOMBRES[f.clave]}</h3><strong>{pct(k[f.clave])}</strong><small className={bien ? "t-bien" : "t-mal"}>{bien ? "▲ Cumple" : "▼ Bajo"} la meta de {pct(METAS[f.clave], 0)}</small></div>
                <div><b>{f.formula}</b><code>{f.ahora} = {pct(k[f.clave])}</code><p>{f.que}</p></div>
              </div>
            );
          })}
        </div>
        <p className="texto">kg teóricos = 5 t/h × tiempo planificado. kg del plan = 90 % de los teóricos. Ambos siguen sumando con la máquina parada. Todo se acumula desde que arranca Optix o desde el último «Reiniciar KPIs».</p>
      </article>

      <article className="panel">
        <h2>¿Por qué los KPIs dan esos valores?</h2>
        <div className="rejilla tres-iguales porques">
          {PORQUES.map(([t, lineas]) => (
            <div key={t} className="pregunta">
              <h3>{t}</h3>
              <ul>{lineas.map(l => <li key={l}>{l}</li>)}</ul>
            </div>
          ))}
        </div>
        <h3>Ejemplo: 10 minutos de turno, 2 en paro</h3>
        <dl className="ejemplo">
          <div><dt>Disponibilidad</dt><dd>8 ÷ 10 = 80 %</dd></div>
          <div><dt>Rendimiento</dt><dd>100 %</dd></div>
          <div><dt>Calidad</dt><dd>99 %</dd></div>
          <div><dt>OEE</dt><dd>80 % × 100 % × 99 % = 79.2 %</dd></div>
        </dl>
      </article>

      <section className="rejilla tres-iguales">
        <article className="panel">
          <h2>Sensores y su rango normal</h2>
          <table><tbody>{SENSORES.map(s => <tr key={s.clave}><td><b>{s.nombre}</b></td><td>{s.que}</td><td className="num">{s.min} a {s.max} {s.unidad}</td></tr>)}</tbody></table>
        </article>
        <article className="panel">
          <h2>Qué KPI golpea cada falla</h2>
          <table><tbody>{FALLAS.map(([n, e, c]) => <tr key={n}><td><b>{n}</b></td><td>{e}</td><td className="num">{c}</td></tr>)}</tbody></table>
        </article>
        <article className="panel">
          <h2>Zonas del OEE</h2>
          <table><tbody>{ZONAS.map((z, i) => <tr key={z.nombre}><td><i className="muestra" style={{ background: z.color }} /><b>{z.nombre}</b></td><td className="num">{Math.round((ZONAS[i - 1]?.hasta ?? 0) * 100)} a {Math.round(z.hasta * 100)} %</td></tr>)}</tbody></table>
          <p>Referencia orientativa: los límites varían según la industria.</p>
        </article>
      </section>
    </>
  );
}
