import type { Metadata } from "next";
import { connection } from "next/server";
import { Semanal } from "@/components/Semanal";
import { leerHistorial } from "@/lib/historial";

export const metadata: Metadata = { title: "Naltech | Indicadores semanales" };

export default async function Pagina() {
  await connection(); // se consulta SQL en cada visita, no al compilar
  const h = await leerHistorial();
  return h.ok ? <Semanal lineas={h.lineas} semanas={h.semanas} /> : <p className="vacio">{h.error}</p>;
}
