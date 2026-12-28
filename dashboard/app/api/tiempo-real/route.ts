import { suscribir } from "@/lib/difusion";

export const dynamic = "force-dynamic";

/** Server-Sent Events: un mensaje por segundo con la instantánea completa. */
export function GET(req: Request) {
  const enc = new TextEncoder();
  let salir = () => {};
  const flujo = new ReadableStream<Uint8Array>({
    start(c) {
      salir = suscribir(json => {
        try {
          c.enqueue(enc.encode(`data: ${json}\n\n`));
        } catch {
          salir();
        }
      });
      req.signal.addEventListener("abort", () => {
        salir();
        try { c.close(); } catch { /* ya cerrado */ }
      });
    },
    cancel: () => salir(),
  });
  return new Response(flujo, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" },
  });
}
