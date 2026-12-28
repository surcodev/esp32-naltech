const VENTANAS = [5, 15, 30];

/** Selector de los últimos minutos que se muestran. */
export function Ventana({ titulo, valor, cambiar }: { titulo: string; valor: number; cambiar: (v: number) => void }) {
  return (
    <div className="filtro" role="group" aria-label={titulo}>
      <span>{titulo}:</span>
      {VENTANAS.map(v => <button key={v} aria-pressed={v === valor} onClick={() => cambiar(v)}>{v} min</button>)}
    </div>
  );
}
