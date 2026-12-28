import "server-only";
import { leer } from "./datos";

// Un solo lector de SQL para todos los navegadores: consulta cada segundo y solo
// mientras haya alguien conectado. Vive en globalThis para sobrevivir a la recarga en desarrollo.
type Oyente = (json: string) => void;
type Estado = { oyentes: Set<Oyente>; ultimo: string | null; activo: boolean };
const g = globalThis as unknown as { __naltech?: Estado };
const estado = (g.__naltech ??= { oyentes: new Set(), ultimo: null, activo: false });

async function ciclo() {
  estado.activo = true;
  while (estado.oyentes.size) {
    const inicio = Date.now();
    const json = JSON.stringify(await leer());
    estado.ultimo = json;
    for (const o of estado.oyentes) o(json);
    await new Promise(r => setTimeout(r, Math.max(100, 1000 - (Date.now() - inicio))));
  }
  estado.ultimo = null;
  estado.activo = false;
}

export function suscribir(o: Oyente) {
  estado.oyentes.add(o);
  if (estado.ultimo) o(estado.ultimo);
  if (!estado.activo) void ciclo();
  return () => void estado.oyentes.delete(o);
}
