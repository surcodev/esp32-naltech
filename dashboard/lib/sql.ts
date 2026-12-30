import "server-only";
import { createRequire } from "node:module";

// Driver ODBC nativo: admite la autenticación de Windows que ya usa Optix
type Conexion = {
  query(q: { query_str: string; query_timeout: number }, cb: (e: Error | null, filas?: unknown[]) => void): void;
  close(cb: () => void): void;
};
type Driver = { open(q: { conn_str: string; conn_timeout: number }, cb: (e: Error | null, c: Conexion) => void): void };
const driver = createRequire(import.meta.url)("msnodesqlv8") as Driver;

const CADENA =
  process.env.SQL_CADENA ??
  "Driver={ODBC Driver 17 for SQL Server};Server=localhost;Database=NaltechDemo;Trusted_Connection=yes;TrustServerCertificate=yes;";

let conexion: Conexion | null = null;

const abrir = () =>
  new Promise<Conexion>((ok, mal) => driver.open({ conn_str: CADENA, conn_timeout: 5 }, (e, c) => (e ? mal(e) : ok(c))));

export async function consultar<T>(sql: string): Promise<T[]> {
  const c = (conexion ??= await abrir());
  try {
    return await new Promise<T[]>((ok, mal) =>
      c.query({ query_str: sql, query_timeout: 5 }, (e, filas) => (e ? mal(e) : ok((filas ?? []) as T[]))),
    );
  } catch (e) {
    // La próxima consulta vuelve a conectar
    conexion = null;
    c.close(() => {});
    throw e;
  }
}

/** Mensaje para la pantalla: distingue una tabla que falta de una conexión caída. */
export const errorSql = (e: unknown) =>
  /Invalid (object|column) name|El nombre de (objeto|columna)/i.test(String((e as Error)?.message ?? e))
    ? "Faltan tablas en SQL Server. Ejecuta «npm run tablas» en la carpeta dashboard."
    : "Sin conexión a SQL Server";
