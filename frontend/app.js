// Dashboard de la mezcladora. Recibe por WebSocket lo que web.py lee de SQL Server.
const $ = id => document.getElementById(id);
const AZUL = "#0B6FA4", TINTA2 = "#5B6B78", GRILLA = "#E6ECF0";

// Rangos normales: los mismos que usa la pantalla de Optix
const SENSORES = [
  ["rpm", "Velocidad", "rpm", 0, 270, 330],
  ["temp_c", "Temperatura", "°C", 1, 75, 95],
  ["amperaje", "Amperaje", "A", 0, 100, 140],
  ["vibracion", "Vibración", "mm/s", 1, 0, 4],
  ["presion", "Presión", "bar", 0, 35, 45],
  ["flujo_tnh", "Flujo", "t/h", 2, 4.5, 5.5],
];
const KPIS = [["cumplimiento", "Cumplimiento del plan"], ["oee", "OEE"], ["disponibilidad", "Disponibilidad"],
  ["rendimiento", "Rendimiento"], ["calidad", "Calidad"]];
const ESTADOS = { "Operando": "ok", "Advertencia": "aviso", "En falla": "falla", "Parada de emergencia": "falla" };
const COMPONENTES = ["disponibilidad", "rendimiento", "calidad"];

const pct = x => (x * 100).toFixed(1) + " %";

// Los textos de SQL entran siempre con textContent
function el(tag, clase, texto) {
  const e = document.createElement(tag);
  if (clase) e.className = clase;
  if (texto != null) e.textContent = texto;
  return e;
}

// ---- graficos ----
Chart.defaults.font.family = '"Segoe UI", system-ui, sans-serif';
Chart.defaults.color = TINTA2;
Chart.defaults.animation = false;
Chart.defaults.maintainAspectRatio = false;

const ejes = (max, fmt) => ({
  x: { grid: { display: false }, border: { color: GRILLA }, ticks: { maxRotation: 0, autoSkipPadding: 16 } },
  y: { min: 0, suggestedMax: max, grid: { color: GRILLA }, border: { display: false }, ticks: { maxTicksLimit: 6, callback: fmt } },
});
const referencia = label => ({ type: "line", label, data: [], borderColor: TINTA2, borderWidth: 1.5, borderDash: [6, 4], pointRadius: 0, pointHitRadius: 0 });
const leyenda = { position: "top", align: "end", labels: { boxWidth: 22, boxHeight: 2 } };

const gRitmo = new Chart($("g-ritmo"), {
  data: { labels: [], datasets: [referencia("Plan"),
    { type: "bar", label: "Producción", data: [], backgroundColor: AZUL, maxBarThickness: 22, borderRadius: { topLeft: 4, topRight: 4 } }] },
  options: {
    interaction: { mode: "index", intersect: false }, scales: ejes(100),
    plugins: { legend: { ...leyenda, labels: { boxWidth: 14, boxHeight: 8 } },
      tooltip: { callbacks: { label: c => `${c.dataset.label}: ${c.parsed.y.toFixed(1)} kg/min` } } },
  },
});

const ejesOee = ejes(1, v => Math.round(v * 100) + " %");
ejesOee.y.max = 1.05;
Object.assign(ejesOee.y.ticks, { stepSize: 0.25, includeBounds: false });

let minutos = [];
const gOee = new Chart($("g-oee"), {
  type: "line",
  data: { labels: [], datasets: [referencia("Meta"),
    { label: "OEE", data: [], borderColor: AZUL, backgroundColor: AZUL + "1A", fill: true, borderWidth: 2, pointRadius: 0, pointHoverRadius: 5 }] },
  options: {
    interaction: { mode: "index", intersect: false }, scales: ejesOee,

    plugins: { legend: leyenda, tooltip: { callbacks: {
      label: c => `${c.dataset.label}: ${pct(c.parsed.y)}`,
      afterBody: t => { const m = minutos[t[0].dataIndex]; return m ? KPIS.slice(2).map(([k, n]) => `${n}: ${pct(m[k])}`) : []; },
    } } },
  },
});

const valores = { // valor al final de cada barra
  id: "valores",
  afterDatasetsDraw(g) {
    const { ctx, data } = g, barras = g.getDatasetMeta(0).data;
    ctx.save(); ctx.fillStyle = "#12303F"; ctx.font = '600 12px "Segoe UI", sans-serif'; ctx.textBaseline = "middle";
    barras.forEach((b, i) => ctx.fillText(data.datasets[0].data[i].toFixed(1) + " kg", b.x + 6, b.y));
    ctx.restore();
  },
};
const gPerdidas = new Chart($("g-perdidas"), {
  type: "bar",
  data: { labels: ["Paradas", "Ritmo bajo", "No conforme"], datasets: [{ data: [0, 0, 0], backgroundColor: AZUL, maxBarThickness: 22, borderRadius: { topRight: 4, bottomRight: 4 } }] },
  options: {
    indexAxis: "y", layout: { padding: { right: 62 } },
    scales: { x: { display: false, min: 0, suggestedMax: 1 }, y: { grid: { display: false }, border: { color: GRILLA }, ticks: { font: { size: 12 } } } },
    plugins: { legend: { display: false }, tooltip: { callbacks: {
      title: t => ["Pérdida de disponibilidad", "Pérdida de rendimiento", "Pérdida de calidad"][t[0].dataIndex],
      label: c => c.parsed.x.toFixed(2) + " kg" } } },
  },
  plugins: [valores],
});

// ---- render ----
function tarjeta(titulo, valor, nota, dif, bien) {
  const k = el("article", "kpi " + (bien ? "bien" : "mal"));
  const m = el("div", "meta", nota + "  ");
  m.append(el("b", "", (bien ? "▲ " : "▼ ") + dif));
  k.append(el("h2", "", titulo), el("div", "val", valor), m);
  return k;
}

function pintarKpis(s) {
  const p = s.produccion, d = p.tn_producidas - p.tn_plan;
  $("kpis").replaceChildren(
    tarjeta("Producción", p.tn_producidas.toFixed(2) + " t", `Plan ${p.tn_plan.toFixed(2)} t`, Math.abs(d).toFixed(2) + " t", d >= 0),
    ...KPIS.map(([k, n]) => {
      const v = s.kpis[k], meta = s.metas[k];
      return tarjeta(n, pct(v), `Meta ${Math.round(meta * 100)} %`, Math.abs((v - meta) * 100).toFixed(1) + " pts", v >= meta);
    }));
}

function mini(datos, lo, hi) {
  const a = Math.min(lo, ...datos), b = Math.max(hi, ...datos), n = Math.max(1, datos.length - 1);
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), l = document.createElementNS(NS, "polyline");
  svg.setAttribute("viewBox", "0 0 100 24"); svg.setAttribute("preserveAspectRatio", "none"); svg.setAttribute("aria-hidden", "true");
  l.setAttribute("points", datos.map((v, i) => `${(i / n * 100).toFixed(1)},${(22 - (v - a) / (b - a) * 20).toFixed(1)}`).join(" "));
  svg.append(l);
  return svg;
}

function pintarSensores(s) {
  $("sensores").replaceChildren(...SENSORES.map(([k, n, u, dec, lo, hi]) => {
    const v = s.telemetria[k], c = el("div", "sensor" + (v < lo || v > hi ? " fuera" : ""));
    c.title = `Normal: ${lo} a ${hi} ${u}`;
    c.append(el("span", "", n), el("strong", "", `${v.toFixed(dec)} ${u}`), mini(s.historia[k], lo, hi));
    return c;
  }));
}

function duracion(f) {
  if (f.estado === "activa") return "Activa";
  if (f.segundos == null) return "Sin cierre";
  return f.segundos < 60 ? `${f.segundos} s` : `${Math.floor(f.segundos / 60)} min ${f.segundos % 60} s`;
}

function pintarFallas(fallas) {
  const filas = fallas.map(f => {
    const tr = el("tr"), m = el("td", "", f.motivo);
    m.title = f.componente;
    tr.append(el("td", "", f.inicio), m, el("td", "num" + (f.estado === "activa" ? " activa" : ""), duracion(f)));
    return tr;
  });
  if (!filas.length) {
    const tr = el("tr"), td = el("td", "", "Sin fallas registradas");
    td.colSpan = 3; tr.append(td); filas.push(tr);
  }
  $("fallas").replaceChildren(...filas);
}

function estado(texto, clase = "") { $("estado").textContent = texto; $("estado").className = "estado " + clase; }

function render(s) {
  if (!s.db_ok) return estado("Sin conexión a SQL Server", "falla");
  if (!s.telemetria || !s.kpis) return estado("Sin datos en SQL Server");

  const hora = s.ts.slice(11);
  if (s.seg_sin_datos > 10) estado(`Sin datos nuevos desde ${hora}`);
  else estado(s.telemetria.estado, ESTADOS[s.telemetria.estado]);
  $("periodo").textContent = `Turno desde las ${s.inicio}. Último dato: ${hora}`;

  pintarKpis(s);
  pintarSensores(s);
  pintarFallas(s.fallas);

  minutos = s.minutos;
  const horas = minutos.map(m => m.hora);
  gRitmo.data.labels = horas;
  gRitmo.data.datasets[0].data = minutos.map(m => m.plan_kg_min);
  gRitmo.data.datasets[0].label = minutos.length ? `Plan ${Math.round(minutos.at(-1).plan_kg_min)} kg/min` : "Plan";
  gRitmo.data.datasets[1].data = minutos.map(m => m.kg_min);
  gRitmo.update();
  gOee.data.labels = horas;
  gOee.data.datasets[0].data = minutos.map(() => s.metas.oee);
  gOee.data.datasets[0].label = `Meta ${Math.round(s.metas.oee * 100)} %`;
  gOee.data.datasets[1].data = minutos.map(m => m.oee);
  gOee.update();
  gPerdidas.data.datasets[0].data = COMPONENTES.map(k => s.perdidas[k]);
  gPerdidas.update();
}

// ---- WebSocket ----
function conectar() {
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws.onmessage = e => render(JSON.parse(e.data));
  ws.onclose = () => { estado("Reconectando"); setTimeout(conectar, 1500); };
}
conectar();
