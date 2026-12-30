import { colorZona, pct, zonaOee, type Zona } from "@/lib/kpi";

const CX = 200, CY = 178, RE = 140, RI = 92;
// Redondeado para que servidor y navegador generen el mismo texto
const punto = (v: number, r: number) => [CX - r * Math.cos(Math.PI * v), CY - r * Math.sin(Math.PI * v)].map(n => Number(n.toFixed(2)));

export function Aguja({ valor, meta, zonas }: { valor: number; meta: number; zonas: Zona[] }) {
  const v = Math.max(0, Math.min(1, valor));
  const [mx, my] = punto(meta, RE + 3), [nx, ny] = punto(meta, RE + 14), [tx, ty] = punto(meta, RE + 19);
  return (
    <svg className="aguja" viewBox="32 12 350 218" role="img" aria-label={`OEE ${pct(valor)}, zona ${zonaOee(valor, zonas)}, meta ${pct(meta, 0)}`}>
      {zonas.map((z, i) => {
        const de = i ? zonas[i - 1].hasta : 0;
        const [a, b, c, d] = [punto(de, RE), punto(z.hasta, RE), punto(z.hasta, RI), punto(de, RI)];
        const [lx, ly] = punto((de + z.hasta) / 2, (RE + RI) / 2);
        const lineas = z.nombre === "Clase mundial" ? ["Clase", "mundial"] : [z.nombre];
        return (
          <g key={z.nombre}>
            <path d={`M${a} A${RE} ${RE} 0 0 1 ${b} L${c} A${RI} ${RI} 0 0 0 ${d}Z`} fill={colorZona(z.nombre).color} stroke="var(--panel)" strokeWidth="2" />
            {lineas.map((t, j) => <text key={t} x={lx} y={ly + 3.5 + (j - (lineas.length - 1) / 2) * 11} className="zona" style={{ fill: colorZona(z.nombre).texto }}>{t}</text>)}
          </g>
        );
      })}
      {[0, ...zonas.map(z => z.hasta)].map(m => {
        const [x, y] = punto(m, RE + 17);
        return <text key={m} x={x} y={y + 4} className="marca">{Math.round(m * 100)} %</text>;
      })}
      <path d={`M${mx} ${my}L${nx} ${ny}`} stroke="var(--tinta)" strokeWidth="2.5" />
      <text x={tx + 3} y={ty + 1} className="meta-t">Meta {pct(meta, 0)}</text>
      <g className="pluma" style={{ transform: `rotate(${v * 180 - 90}deg)`, transformOrigin: `${CX}px ${CY}px` }}>
        <path d={`M${CX - 7} ${CY}L${CX - 1} ${CY - RI + 4}h2L${CX + 7} ${CY}Z`} fill="var(--tinta)" />
      </g>
      <circle cx={CX} cy={CY} r="11" fill="#43606c" stroke="var(--tinta)" strokeWidth="2" />
      <text x={CX} y={CY + 46} className="valor-t">{pct(valor)}</text>
    </svg>
  );
}
