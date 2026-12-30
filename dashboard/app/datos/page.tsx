"use client";
import { useState } from "react";
import { useDatos } from "@/components/Datos";
import { Ventana } from "@/components/Ventana";
import { NOMBRES, pct, type ClaveKpi } from "@/lib/kpi";

const COLUMNAS: ClaveKpi[] = ["oee", "disponibilidad", "rendimiento", "calidad"];

export default function DatosPorMinuto() {
  const { datos } = useDatos();
  const [ventana, setVentana] = useState(30);
  if (!datos) return null;
  const metas = datos.config.metas;
  const minutos = datos.minutos.slice(-ventana).reverse();
  return (
    <>
      <Ventana titulo="Últimos minutos con datos" valor={ventana} cambiar={setVentana} />
      <article className="panel">
        <h2>Datos por minuto</h2>
        <p>El minuto más reciente va arriba y se actualiza cada segundo. En rojo con ▼: por debajo de la meta</p>
        <div className="desliza">
          <table className="minutos">
            <thead>
              <tr>
                <th>Hora</th><th className="num">Producción (kg/min)</th><th className="num">Plan (kg/min)</th>
                {COLUMNAS.map(c => <th key={c} className="num">{NOMBRES[c]} <small>meta {pct(metas[c], 0)}</small></th>)}
              </tr>
            </thead>
            <tbody>
              {minutos.map((m, i) => (
                <tr key={`${m.hora}-${i}`}>
                  <td>{m.hora}</td><td className="num">{m.kgMin.toFixed(1)}</td><td className="num">{m.planKgMin.toFixed(1)}</td>
                  {COLUMNAS.map(c => <td key={c} className={m[c] < metas[c] ? "num t-mal" : "num"}>{m[c] < metas[c] && "▼ "}{pct(m[c])}</td>)}
                </tr>
              ))}
              {!minutos.length && <tr><td colSpan={7}>Todavía no hay minutos registrados</td></tr>}
            </tbody>
          </table>
        </div>
      </article>
    </>
  );
}
