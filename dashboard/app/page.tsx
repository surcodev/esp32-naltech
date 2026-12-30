"use client";
import { useState } from "react";
import { Aguja } from "@/components/Aguja";
import { useDatos } from "@/components/Datos";
import { DetalleSensor } from "@/components/DetalleSensor";
import { Mini, OeeMinuto, Ritmo } from "@/components/Graficos";
import { Titulo } from "@/components/Titulo";
import { Ventana } from "@/components/Ventana";
import { NOMBRES, duracion, pct, perdidas, zonaOee, type ClaveKpi, type ClaveSensor } from "@/lib/kpi";

function Diferencia({ bien, children }: { bien: boolean; children: React.ReactNode }) {
  return <b className={bien ? "t-bien" : "t-mal"}>{bien ? "▲" : "▼"} {children}</b>;
}

export default function Resumen() {
  const { datos } = useDatos();
  const [ventana, setVentana] = useState(30);
  const [abierto, setAbierto] = useState<ClaveSensor | null>(null);
  if (!datos) return null;
  const { kpis, produccion: p, sensores, config: { metas, zonas, sensores: rangos } } = datos;
  const minutos = datos.minutos.slice(-ventana);
  const lista = perdidas(p, kpis), mayor = Math.max(1, ...lista.map(l => l.kg));
  const dif = p.producidas - p.plan;
  const detalle = rangos.find(s => s.clave === abierto);

  const tarjeta = (k: ClaveKpi) => {
    const bien = kpis[k] >= metas[k];
    return (
      <article key={k} className={`panel kpi ${bien ? "bien" : "mal"}`}>
        <Titulo ayuda={k}>{NOMBRES[k]}</Titulo>
        <div className="val">{pct(kpis[k])}</div>
        <p>Meta {pct(metas[k], 0)} <Diferencia bien={bien}>{Math.abs((kpis[k] - metas[k]) * 100).toFixed(1)} pts</Diferencia></p>
        <Mini valores={minutos.map(m => m[k])} min={0} max={1} />
      </article>
    );
  };

  return (
    <>
      <Ventana titulo="Gráficos por minuto" valor={ventana} cambiar={setVentana} />

      <section className="rejilla cabeza">
        <article className="panel heroe">
          <Titulo ayuda="oee">OEE del turno</Titulo>
          <Aguja valor={kpis.oee} meta={metas.oee} zonas={zonas} />
          <p>Zona: <b>{zonaOee(kpis.oee, zonas)}</b></p>
        </article>
        {(["disponibilidad", "rendimiento", "calidad"] as const).map(tarjeta)}
        <article className={`panel kpi ancho ${dif >= 0 ? "bien" : "mal"}`}>
          <Titulo ayuda="produccionTurno" turno={datos.inicioTurno}>Producción del turno</Titulo>
          <div className="val">{p.producidas.toFixed(2)} t</div>
          <p>Plan {p.plan.toFixed(2)} t <Diferencia bien={dif >= 0}>{Math.abs(dif).toFixed(2)} t</Diferencia></p>
          <div className="pista grande" role="img" aria-label={`${pct(kpis.cumplimiento)} del plan`}><i style={{ width: `${Math.min(100, kpis.cumplimiento * 100)}%` }} /></div>
        </article>
        {tarjeta("cumplimiento")}
      </section>

      <section className="rejilla dos">
        <article className="panel">
          <Titulo ayuda="ritmo">Ritmo de producción</Titulo>
          <p className="leyenda">kg por minuto <span className="cuadro">Producción</span><span className="raya">Plan</span></p>
          <Ritmo datos={minutos} />
        </article>
        <article className="panel">
          <Titulo ayuda="oeeMinuto">OEE por minuto</Titulo>
          <p className="leyenda">Efecto inmediato de cada falla <span className="linea">OEE</span><span className="raya">Meta {pct(metas.oee, 0)}</span></p>
          <OeeMinuto datos={minutos} meta={metas.oee} />
        </article>
      </section>

      <section className="rejilla tres">
        <article className="panel">
          <Titulo ayuda="sensores">Sensores</Titulo>
          <p>Valor actual y tendencia del último minuto. La banda indica el rango normal. Seleccione un sensor para ver el detalle</p>
          <div className="sensores">
            {rangos.map(s => {
              const v = sensores[s.clave], fuera = v < s.min || v > s.max;
              return (
                <button key={s.clave} type="button" aria-haspopup="dialog" onClick={() => setAbierto(s.clave)} className={fuera ? "sensor fuera" : "sensor"} title={`Normal: ${s.min} a ${s.max} ${s.unidad}`}>
                  <span>{s.nombre}{fuera && " · fuera de rango"}</span>
                  <strong>{v.toFixed(s.dec)} <small>{s.unidad}</small></strong>
                  <Mini valores={datos.historia.map(h => h[s.clave])} min={s.min} max={s.max} banda alerta={fuera} />
                </button>
              );
            })}
          </div>
          {detalle && <DetalleSensor sensor={detalle} historia={datos.historia} cerrar={() => setAbierto(null)} />}
        </article>
        <article className="panel">
          <Titulo ayuda="perdidas">Pérdidas de producción</Titulo>
          <p>kg perdidos en el turno, por componente del OEE</p>
          {lista.map(l => (
            <div key={l.nombre} className="perdida">
              <div><span>{l.nombre} <small>{l.de}</small></span><strong>{l.kg.toFixed(1)} kg</strong></div>
              <div className="pista"><i style={{ width: `${(l.kg / mayor) * 100}%` }} /></div>
            </div>
          ))}
        </article>
        <article className="panel">
          <Titulo ayuda="fallas">Registro de fallas</Titulo>
          <p>Eventos más recientes de la máquina, con su motivo y duración</p>
          <table>
            <thead><tr><th>Inicio</th><th>Motivo</th><th className="num">Duración</th></tr></thead>
            <tbody>
              {datos.fallas.map(f => (
                <tr key={f.id} className={f.estado === "activa" ? "activa" : ""}>
                  <td>{f.inicio}</td><td title={f.componente}>{f.motivo}</td><td className="num">{duracion(f)}</td>
                </tr>
              ))}
              {!datos.fallas.length && <tr><td colSpan={3}>Sin fallas registradas</td></tr>}
            </tbody>
          </table>
        </article>
      </section>
    </>
  );
}
