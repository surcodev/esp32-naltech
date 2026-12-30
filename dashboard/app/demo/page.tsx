import type { Metadata } from "next";
import { connection } from "next/server";
import { Demo, type LineaDemo } from "@/components/Demo";
import { consultar, errorSql } from "@/lib/sql";

export const metadata: Metadata = { title: "Naltech | Cómo funciona la demo" };

const LINEAS = "SELECT linea, nombre, proceso FROM dbo.Lineas ORDER BY linea";

export default async function Pagina() {
  await connection(); // se consulta SQL en cada visita, no al compilar
  let lineas: LineaDemo[];
  try {
    lineas = await consultar<LineaDemo>(LINEAS);
  } catch (e) {
    console.error("[sql]", e);
    return <p className="vacio">{errorSql(e)}</p>;
  }
  return <Demo lineas={lineas} />;
}
