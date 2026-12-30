// Crea las tablas de referencia (metas, sensores, fallas…) y sus relaciones, sin tocar los datos.
// Uso: npm run tablas
import { conectar, prepararTablas } from "./base.mjs";
import { describir } from "./descripciones.mjs";

const { ejecutar, cerrar } = await conectar();
try {
  await ejecutar("SET XACT_ABORT ON; BEGIN TRANSACTION;");
  await prepararTablas(ejecutar);
  await describir(ejecutar);
  await ejecutar("COMMIT;");
  console.log("Tablas de referencia listas.");
} catch (e) {
  await ejecutar("IF @@TRANCOUNT > 0 ROLLBACK;").catch(() => {});
  console.error("No se pudieron preparar las tablas:", e.message);
  process.exitCode = 1;
} finally {
  cerrar();
}
