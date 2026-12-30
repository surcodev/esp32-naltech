import "server-only";
import { consultar, errorSql } from "./sql";

export type Grupo = "referencia" | "vivo" | "historial";
export type Columna = { nombre: string; que: string; clave: boolean; apunta: string | null };
export type Tabla = { nombre: string; filas: number; grupo: Grupo | null; que: string; fila: string; origen: string; columnas: Columna[] };
export type Relacion = { hija: string; columna: string; padre: string };
export type Esquema = { ok: false; error: string } | { ok: true; base: string; tablas: Tabla[]; relaciones: Relacion[] };

const prop = (nombre: string, columna = "0") =>
  `(SELECT CAST(value AS nvarchar(200)) FROM sys.extended_properties e WHERE e.class = 1 AND e.major_id = t.object_id AND e.minor_id = ${columna} AND e.name = '${nombre}')`;

/** Tablas, columnas y relaciones tal como existen ahora en SQL Server. */
export async function leerEsquema(): Promise<Esquema> {
  try {
    const [{ base }] = await consultar<{ base: string }>("SELECT DB_NAME() base");
    const tablas = await consultar<Omit<Tabla, "columnas">>(
      `SELECT t.name nombre, (SELECT CAST(SUM(p.rows) AS int) FROM sys.partitions p WHERE p.object_id = t.object_id AND p.index_id IN (0, 1)) filas,
         ${prop("Grupo")} grupo, COALESCE(${prop("MS_Description")}, '') que, COALESCE(${prop("Fila")}, '') fila, COALESCE(${prop("Origen")}, '') origen
       FROM sys.tables t WHERE t.name <> 'sysdiagrams' ORDER BY t.create_date, t.name`,
    );
    const relaciones = await consultar<Relacion>(
      `SELECT OBJECT_NAME(k.parent_object_id) hija, COL_NAME(k.parent_object_id, k.parent_column_id) columna, OBJECT_NAME(k.referenced_object_id) padre
       FROM sys.foreign_key_columns k ORDER BY padre, hija`,
    );
    const columnas = await consultar<{ tabla: string; nombre: string; que: string; clave: number }>(
      `SELECT t.name tabla, c.name nombre, COALESCE(${prop("MS_Description", "c.column_id")}, '') que,
         CASE WHEN EXISTS (SELECT 1 FROM sys.indexes i JOIN sys.index_columns x ON x.object_id = i.object_id AND x.index_id = i.index_id
           WHERE i.is_primary_key = 1 AND i.object_id = t.object_id AND x.column_id = c.column_id) THEN 1 ELSE 0 END clave
       FROM sys.tables t JOIN sys.columns c ON c.object_id = t.object_id ORDER BY t.name, c.column_id`,
    );
    return {
      ok: true, base, relaciones,
      tablas: tablas.map(t => ({
        ...t,
        columnas: columnas.filter(c => c.tabla === t.nombre).map(c => ({
          nombre: c.nombre, que: c.que, clave: !!c.clave,
          apunta: relaciones.find(r => r.hija === t.nombre && r.columna === c.nombre)?.padre ?? null,
        })),
      })),
    };
  } catch (e) {
    console.error("[sql]", e);
    return { ok: false, error: errorSql(e) };
  }
}
