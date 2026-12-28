"use client";
import { createContext, useContext, useEffect, useState } from "react";
import type { Instantanea } from "@/lib/kpi";

export type Vivo = Extract<Instantanea, { ok: true }>;
type Valor = { datos: Vivo | null; aviso: string | null };
const Ctx = createContext<Valor>({ datos: null, aviso: null });
export const useDatos = () => useContext(Ctx);

export function ProveedorDatos({ children }: { children: React.ReactNode }) {
  const [v, setV] = useState<Valor>({ datos: null, aviso: "Conectando" });
  useEffect(() => {
    const es = new EventSource("/api/tiempo-real");
    es.onmessage = e => {
      const s = JSON.parse(e.data) as Instantanea;
      // Ante un corte se conserva la última lectura en pantalla, con el aviso encima
      setV(a => (s.ok ? { datos: s, aviso: s.segSinDatos > 10 ? `Optix detenido. Último dato: ${s.hora}` : null } : { ...a, aviso: s.error }));
    };
    es.onerror = () => setV(a => ({ ...a, aviso: "Reconectando con el servidor" }));
    return () => es.close();
  }, []);
  return <Ctx value={v}>{children}</Ctx>;
}
