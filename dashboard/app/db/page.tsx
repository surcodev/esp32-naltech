import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { leerEsquema, type Grupo } from "@/lib/esquema";
import { num } from "@/lib/semanal";

export const metadata: Metadata = { title: "Naltech | Base de datos" };

const GRUPOS: { grupo: Grupo; titulo: string; que: string }[] = [
  { grupo: "vivo", titulo: "En vivo", que: "Registros de la máquina generados por Optix durante la operación" },
  { grupo: "referencia", titulo: "Referencia", que: "Parámetros de configuración: metas, rangos y nombres" },
  { grupo: "historial", titulo: "Historial", que: "Producción y paradas diarias de cada línea" },
];

export default async function BaseDatos() {
  await connection(); // se consulta SQL en cada visita, no al compilar
  const e = await leerEsquema();
  if (!e.ok) return <p className="vacio">{e.error}</p>;
  const de = (g: Grupo) => e.tablas.filter(t => t.grupo === g);
  const otras = e.tablas.filter(t => !t.grupo);
  const central = de("referencia").find(t => t.nombre === "Lineas");
  const nodo = (nombre: string) => {
    const t = e.tablas.find(x => x.nombre === nombre), padres = e.relaciones.filter(r => r.hija === nombre && r.padre !== "Lineas");
    return (
      <div key={nombre} className="nodo">
        <h3>{nombre}</h3><small>{num(t?.filas ?? 0)} filas</small>
        {padres.map(r => <p key={r.padre}>depende de <b>{r.padre}</b></p>)}
      </div>
    );
  };
  const sueltas = de("referencia").filter(t => !e.relaciones.some(r => r.hija === t.nombre || r.padre === t.nombre));

  return (
    <>
      <article className="panel">
        <h2 className="grande">Estructura de la base de datos {e.base}</h2>
        <p className="texto">La información se organiza en tres grupos. Las tablas <b>en vivo</b> almacenan los registros que genera Optix, las de <b>historial</b> conservan los resultados diarios y las de <b>referencia</b> contienen las metas, los rangos y los nombres. El contenido de esta página, incluidas las descripciones, se obtiene directamente de SQL Server.</p>
      </article>

      <article className="panel">
        <h2>Diagrama de relaciones</h2>
        <p>Lineas es la tabla central, ya que cada registro corresponde a una línea de la planta</p>
        <div className="esquema">
          <div className="grupo"><b>En vivo</b>{de("vivo").map(t => nodo(t.nombre))}</div>
          <div className="union"><span>linea</span></div>
          <div className="grupo"><b>Tabla central</b>{central && nodo("Lineas")}{nodo("Sensores")}</div>
          <div className="union"><span>linea</span></div>
          <div className="grupo"><b>Historial</b>{de("historial").map(t => nodo(t.nombre))}</div>
        </div>
        <p className="texto">Las uniones representan claves foráneas, que garantizan la integridad de los datos. Por ejemplo, SQL Server no permite registrar producción de una línea inexistente.{sueltas.length > 0 && <> <b>{sueltas.map(t => t.nombre).join(" y ")}</b> no tienen relación con otras tablas y se consultan de forma independiente.</>}</p>
      </article>

      <section className="rejilla dos">
        <article className="panel">
          <h2>Detalle de relaciones</h2>
          <table>
            <thead><tr><th>Tabla</th><th>Columna</th><th>Tabla relacionada</th></tr></thead>
            <tbody>{e.relaciones.map(r => <tr key={r.hija + r.columna}><td>{r.hija}</td><td><code>{r.columna}</code></td><td><b>{r.padre}</b></td></tr>)}</tbody>
          </table>
        </article>
        <article className="panel">
          <h2>Uso de las tablas por aplicación</h2>
          <table>
            <thead><tr><th>Aplicación</th><th>Escritura</th><th>Lectura</th></tr></thead>
            <tbody>
              <tr><td><b>Optix</b></td><td>Telemetria, Produccion y Paradas</td><td>Lineas, Sensores y Fallas</td></tr>
              <tr><td><Link href="/semanal">Resumen semanal</Link></td><td>Ninguna</td><td>Historial, Lineas, Metas, Productos, Categorias y registros de Optix del día</td></tr>
              <tr><td><Link href="/">Línea 2 en vivo</Link></td><td>Ninguna</td><td>En vivo, Lineas, Metas, Sensores, Fallas y ZonasOee</td></tr>
            </tbody>
          </table>
          <h2 style={{ marginTop: 18 }}>Modificación de parámetros</h2>
          <p className="texto">Las metas se modifican en la tabla <b>Metas</b>. El cambio se refleja en la página en vivo en unos 5 segundos y en el resumen semanal al actualizar la página. Los rangos de la tabla <b>Sensores</b> se actualizan también en Optix, en unos 10 segundos.</p>
        </article>
      </section>

      {GRUPOS.map(g => (
        <section key={g.grupo} className="rejilla">
          <h2>{g.titulo} <small>{g.que}</small></h2>
          <div className="rejilla tres-iguales">
            {de(g.grupo).map(t => (
              <article key={t.nombre} className="panel">
                <h2>{t.nombre} <small>{num(t.filas)} filas</small></h2>
                <p>{t.que}</p>
                <p>Cada fila representa <b>{t.fila}</b>.</p>
                <p>Origen de los datos: {t.origen}.</p>
                <table>
                  <thead><tr><th>Columna</th><th>Descripción</th></tr></thead>
                  <tbody>
                    {t.columnas.map(c => (
                      <tr key={c.nombre}><td><code>{c.nombre}</code></td><td>{c.que}{c.clave && <> <span className="clave">Clave</span></>}{c.apunta && <> <span className="clave">Relacionada con {c.apunta}</span></>}</td></tr>
                    ))}
                  </tbody>
                </table>
              </article>
            ))}
          </div>
        </section>
      ))}

      {otras.length > 0 && (
        <article className="panel">
          <h2>Otras tablas</h2>
          <p>Forman parte de la misma base de datos, pero no son utilizadas por Optix ni por este dashboard: {otras.map(t => `${t.nombre} (${num(t.filas)} filas)`).join(", ")}.</p>
        </article>
      )}
    </>
  );
}
