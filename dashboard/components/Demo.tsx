"use client";
import { useDatos } from "./Datos";
import { pct } from "@/lib/kpi";

export type LineaDemo = { linea: string; nombre: string; proceso: string };

const VIVA = "L2"; // la línea que simula Optix

/** Extrusora: tolva, tornillo y producto. Solo se mueve si la máquina está en marcha. */
function Maquina({ id }: { id: string }) {
  return (
    <svg className="maq" viewBox="0 0 150 92" aria-hidden="true">
      <clipPath id={`barril-${id}`}><rect x="26" y="34" width="92" height="20" rx="3" /></clipPath>
      <path className="maq-cuerpo" d="M30 6h44l-13 24v6H43v-6z" />
      <path className="maq-grano" d="M37 14h30l-9 16H46z" />
      <g className="maq-cae"><circle cx="48" cy="24" r="2" /><circle cx="56" cy="20" r="2" /><circle cx="52" cy="28" r="2" /></g>
      <path className="maq-cuerpo" d="M34 56h8v26h-8zM100 56h8v26h-8zM4 32h20v24H4z" />
      <rect className="maq-barril" x="26" y="34" width="92" height="20" rx="3" />
      <g clipPath={`url(#barril-${id})`}><path className="maq-tornillo" d={Array.from({ length: 11 }, (_, i) => `M${8 + i * 12} 54l8-20`).join("")} /></g>
      <path className="maq-cuerpo" d="M118 34l12 5v10l-12 5z" />
      <g className="maq-sale"><circle cx="135" cy="46" r="2.5" /><circle cx="135" cy="46" r="2.5" /><circle cx="135" cy="46" r="2.5" /></g>
      <path className="maq-cuerpo" d="M121 72h27l-3 14h-21z" />
    </svg>
  );
}

/** Diagrama de la demo a pantalla completa: planta, Optix, SQL Server y dashboard, con los datos del momento. */
export function Demo({ lineas }: { lineas: LineaDemo[] }) {
  const { datos, aviso } = useDatos();
  const conectado = !!datos && !aviso;
  const girando = conectado && datos.sensores.rpm > 0;
  const estadoViva = conectado ? `En vivo: ${datos.estado.toLowerCase()}` : "Optix detenido";
  const otras = lineas.filter(l => l.linea !== VIVA);

  return (
    <article className="panel demo-panel">
      <div className={`demo ${girando ? "gira" : ""} ${conectado ? "fluye" : ""} ${datos ? "consulta" : ""}`}>
        <section className="planta">
          <h1 className="planta-t">Naltech</h1>
          {lineas.map(l => (
            <div key={l.linea} className={`pieza linea ${l.linea === VIVA ? "viva" : ""}`}>
              <Maquina id={l.linea} />
              <span>
                <b>{l.nombre}</b>
                <small>{l.proceso}</small>
                <em className={l.linea === VIVA && conectado && !girando ? "mal" : ""}>{l.linea === VIVA ? estadoViva : "Historial simulado"}</em>
              </span>
            </div>
          ))}
        </section>
        {otras.map((l, i) => <div key={l.linea} className="cable quieto" style={{ gridRow: i ? 3 : 1 }}><span>Historial cargado previamente</span></div>)}
        <div className="cable a"><span>Señales</span></div>
        <div className="pieza caja viva optix"><b>FactoryTalk Optix</b><small>Simula la máquina</small></div>
        <div className="cable b"><span>Cada segundo</span></div>
        <div className="pieza caja sql">
          <b>Base de datos SQL&nbsp;Server</b><small>Guarda la información</small>
          {datos && <small className="cifra">Último registro<strong>{datos.hora}</strong></small>}
        </div>
        <div className="cable c"><span>Consulta</span></div>
        <div className="pieza caja web">
          <b>Dashboard web</b><small>Presenta los resultados</small>
          <i className="barras" aria-hidden="true">{[45, 70, 58, 86, 74].map((h, i) => <i key={i} style={{ height: `${h}%` }} />)}</i>
          {datos && <small className="cifra">OEE del turno<strong>{pct(datos.kpis.oee)}</strong></small>}
        </div>
      </div>
      <p className="claves"><span><i style={{ background: "var(--serie)" }} />En vivo: Optix genera los datos cada segundo</span><span><i style={{ background: "#9db3bb" }} />Historial simulado: cargado previamente</span></p>
    </article>
  );
}
