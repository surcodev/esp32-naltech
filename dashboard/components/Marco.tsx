"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useDatos } from "./Datos";

const PAGINAS = [
  { href: "/semanal", nombre: "Semanal, 3 líneas", icono: "M4 5h16v15H4zM4 10h16M8 3v4M16 3v4M8 17v-3M12 17v-4M16 17v-2" },
  { href: "/", nombre: "En vivo, Línea 2", icono: "M4 20V10M10 20V4M16 20v-7M22 20H2" },
  { href: "/datos", nombre: "Datos por minuto", icono: "M3 5h18v14H3zM3 10h18M3 14.5h18M9 5v14" },
  { href: "/guia", nombre: "Guía", icono: "M4 5a2 2 0 0 1 2-2h5v17H6a2 2 0 0 0-2 2zM20 5a2 2 0 0 0-2-2h-5v17h5a2 2 0 0 1 2 2z" },
];
const TONO: Record<string, string> = { Operando: "bien", Advertencia: "aviso", "En falla": "mal", "Parada de emergencia": "mal" };

export function Marco({ children }: { children: React.ReactNode }) {
  const ruta = usePathname();
  const { datos, aviso } = useDatos();
  const semanal = ruta === "/semanal"; // viene del historial: no necesita a Optix en marcha
  const estado = aviso ?? datos?.estado ?? "";
  return (
    <div className="marco">
      <aside>
        <div className="logo">NALTECH</div>
        <nav aria-label="Páginas">
          {PAGINAS.map(p => (
            <Link key={p.href} href={p.href} aria-current={ruta === p.href ? "page" : undefined}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={p.icono} /></svg>
              {p.nombre}
            </Link>
          ))}
        </nav>
        <p className="nota">Datos simulados. No representan la producción real de la planta.</p>
      </aside>
      <div className="contenido">
        <header>
          <div>
            <h1>{semanal ? "Indicadores semanales de planta" : "Línea 2: extrusora de alimento para camarón"}</h1>
            <p>{semanal ? "Semanas cerradas, de lunes a sábado" : datos ? `Turno desde las ${datos.inicioTurno}. Último dato: ${datos.hora}` : "Esperando datos"}</p>
          </div>
          {!semanal && <span className={`estado ${aviso ? "" : TONO[estado] ?? ""}`} role="status">{estado}</span>}
        </header>
        <main>{datos || semanal ? children : <p className="vacio">{aviso}</p>}</main>
      </div>
    </div>
  );
}
