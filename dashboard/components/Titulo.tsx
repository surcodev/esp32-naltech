"use client";
import { useEffect, useId, useRef, useState } from "react";
import { AYUDAS, type ClaveAyuda } from "@/lib/ayudas";

/**
 * Título de una tarjeta con un «?» que explica qué significa. Se asoma al pasar el mouse o con el teclado.
 * Con un clic queda fijo, para poder seleccionar el texto, hasta hacer clic en otro lado o pulsar Esc.
 */
export function Titulo({ ayuda, turno = "", className, children }: { ayuda: ClaveAyuda; turno?: string; className?: string; children: React.ReactNode }) {
  const [asomada, setAsomada] = useState(false);
  const [fija, setFija] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();
  const abierta = asomada || fija;
  const cerrar = () => { setAsomada(false); setFija(false); };

  useEffect(() => {
    if (!fija) return;
    const fuera = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) cerrar(); };
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") cerrar(); };
    document.addEventListener("pointerdown", fuera);
    document.addEventListener("keydown", tecla);
    return () => { document.removeEventListener("pointerdown", fuera); document.removeEventListener("keydown", tecla); };
  }, [fija]);

  return (
    <div className="titulo">
      <h2 className={className}>{children}</h2>
      <span ref={ref} className="info" onMouseEnter={() => setAsomada(true)} onMouseLeave={() => setAsomada(false)}>
        <button type="button" aria-label="Qué significa" aria-describedby={abierta ? id : undefined}
          onFocus={() => setAsomada(true)} onClick={() => setFija(true)}
          onBlur={e => { setAsomada(false); if (e.relatedTarget) setFija(false); }}
          onKeyDown={e => e.key === "Escape" && cerrar()}>?</button>
        {abierta && <span role="tooltip" id={id} className="info-caja">{AYUDAS[ayuda].replace("{turno}", turno)}</span>}
      </span>
    </div>
  );
}
