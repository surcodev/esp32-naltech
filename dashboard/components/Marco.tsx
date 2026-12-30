"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useDatos } from "./Datos";

const PAGINAS = [
  { href: "/semanal", nombre: "Resumen semanal", icono: "M4 5h16v15H4zM4 10h16M8 3v4M16 3v4M8 17v-3M12 17v-4M16 17v-2" },
  { href: "/", nombre: "Línea 2 en vivo", icono: "M4 20V10M10 20V4M16 20v-7M22 20H2" },
  { href: "/datos", nombre: "Datos por minuto", icono: "M3 5h18v14H3zM3 10h18M3 14.5h18M9 5v14" },
  { href: "/guia", nombre: "Guía", icono: "M4 5a2 2 0 0 1 2-2h5v17H6a2 2 0 0 0-2 2zM20 5a2 2 0 0 0-2-2h-5v17h5a2 2 0 0 1 2 2z" },
  { href: "/db", nombre: "Base de datos", icono: "M4 6c0-4 16-4 16 0s-16 4-16 0v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0" },
];
// Páginas que no necesitan a Optix en marcha: título y bajada propios
const SIN_OPTIX: Record<string, [string, string]> = {
  "/semanal": ["Indicadores semanales de planta", "Las 3 líneas, por semanas cerradas de lunes a sábado"],
  "/db": ["Base de datos", "Estructura, contenido y relaciones de las tablas"],
};
const SIN_TITULO = "/demo"; // el diagrama ocupa toda la pantalla
const TONO: Record<string, string> = { Operando: "bien", Advertencia: "aviso", "En falla": "mal", "Parada de emergencia": "mal" };

export function Marco({ children }: { children: React.ReactNode }) {
  const ruta = usePathname();
  const { datos, aviso } = useDatos();
  const propia = SIN_OPTIX[ruta];
  const estado = aviso ?? datos?.estado ?? "";
  return (
    <div className="marco">
      <aside>
        <div className="logo">Naltech<small lang="en">Nutritional Technologies</small></div>
        <nav aria-label="Páginas">
          {PAGINAS.map(p => (
            <Link key={p.href} href={p.href} aria-current={ruta === p.href ? "page" : undefined}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={p.icono} /></svg>
              {p.nombre}
            </Link>
          ))}
        </nav>
        <Link className="ir-demo" href="/demo" aria-label="Cómo funciona la demo" aria-current={ruta === "/demo" ? "page" : undefined}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
        </Link>
      </aside>
      <div className="contenido">
        {ruta !== SIN_TITULO && <header>
          <div>
            <h1>{propia ? propia[0] : datos ? `${datos.config.ficha.nombre}: ${datos.config.ficha.equipo.toLowerCase().replace("aquatech", "Aquatech")}` : "Línea 2 en vivo"}</h1>
            <p>{propia ? propia[1] : datos ? `Turno desde las ${datos.inicioTurno}. Último dato: ${datos.hora}` : "Esperando datos"}</p>
          </div>
          {!propia && <span className={`estado ${aviso ? "" : TONO[estado] ?? ""}`} role="status">{estado}</span>}
        </header>}
        <main>{datos || propia || ruta === SIN_TITULO ? children : <p className="vacio">{aviso}</p>}</main>
      </div>
    </div>
  );
}
