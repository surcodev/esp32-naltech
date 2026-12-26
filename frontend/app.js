// Dashboard de KPIs — Naltech. Lee snapshots de SQL Server via WebSocket (solo lectura).

const SENSORES = [
  ["rpm", "RPM motor", "", v => v.toFixed(0)],
  ["temp_c", "Temp. barril", "°C", v => v.toFixed(1)],
  ["amperaje", "Amperaje", "A", v => v.toFixed(0)],
  ["vibracion", "Vibración", "mm/s", v => v.toFixed(1)],
  ["presion", "Presión", "bar", v => v.toFixed(0)],
  ["flujo_tnh", "Flujo", "t/h", v => v.toFixed(2)],
];
const ALARMA = { temp_c: 110, amperaje: 170, vibracion: 6 };

function pct(x) { return (x * 100).toFixed(1) + "%"; }
function hora(iso) { return iso ? iso.slice(11, 19) : "—"; }

// ---- grafico tendencia ----
const ctx = document.getElementById("chart");
const serie = (lbl, color) => ({ label: lbl, data: [], borderColor: color, backgroundColor: color, tension: .3, pointRadius: 0, borderWidth: 2 });
const chart = new Chart(ctx, {
  type: "line",
  data: { labels: [], datasets: [serie("OEE", "#063B59"), serie("Disponibilidad", "#0B6FA4"), serie("Rendimiento", "#2FA58C"), serie("Calidad", "#C98500")] },
  options: {
    animation: false, responsive: true, maintainAspectRatio: false,
    scales: { y: { min: 0, max: 1, ticks: { callback: v => (v * 100) + "%" } } },
    plugins: { legend: { labels: { boxWidth: 12, font: { size: 11 } } } },
  },
});
const MAXPTS = 60;

function render(s) {
  // pills
  const pdb = document.getElementById("pill-db");
  pdb.textContent = "SQL: " + (s.db_ok ? "conectado" : "sin datos");
  pdb.className = "pill " + (s.db_ok ? "pill-on" : "pill-off");

  // estado maquina (de la ultima telemetria)
  const badge = document.getElementById("estado-maq");
  const est = s.telemetria ? s.telemetria.estado : "—";
  badge.textContent = est;
  badge.className = "badge " + (est || "");

  // KPIs
  if (s.kpis) {
    for (const el of document.querySelectorAll(".kpi")) {
      const k = el.dataset.k;
      const val = s.kpis[k], meta = s.metas[k];
      el.querySelector(".val").textContent = pct(val);
      el.querySelector(".meta").textContent = `Meta ${pct(meta)}`;
      el.classList.toggle("bien", val >= meta);
      el.classList.toggle("mal", val < meta);
    }
  }

  // sensores
  const cont = document.getElementById("sensores");
  cont.innerHTML = "";
  if (s.telemetria) {
    for (const [k, et, u, fmt] of SENSORES) {
      const v = s.telemetria[k];
      const alarma = ALARMA[k] && v >= ALARMA[k];
      const d = document.createElement("div");
      d.className = "sensor" + (alarma ? " alarma" : "");
      d.innerHTML = `<div class="et">${et}</div><div class="nm">${v == null ? "—" : fmt(v)} <small>${u}</small></div>`;
      cont.appendChild(d);
    }
  } else {
    cont.innerHTML = '<div class="vacio">Sin telemetría en SQL todavía.</div>';
  }

  // lista de paradas (desde SQL)
  const ul = document.getElementById("paradas");
  const items = s.paradas || [];
  ul.innerHTML = items.length
    ? items.map(p => {
        const dur = p.fin ? `${p.minutos ?? 0} min` : "en curso";
        return `<li><span class="mo">${p.motivo}</span><span class="cp">${p.componente} · ${hora(p.inicio)} · ${dur}</span></li>`;
      }).join("")
    : '<li class="vacio">Sin paradas</li>';

  // grafico
  if (s.kpis && s.ts) {
    chart.data.labels.push(hora(s.ts));
    chart.data.datasets[0].data.push(s.kpis.oee);
    chart.data.datasets[1].data.push(s.kpis.disponibilidad);
    chart.data.datasets[2].data.push(s.kpis.rendimiento);
    chart.data.datasets[3].data.push(s.kpis.calidad);
    if (chart.data.labels.length > MAXPTS) {
      chart.data.labels.shift();
      chart.data.datasets.forEach(d => d.data.shift());
    }
    chart.update();
  }
}

// ---- WebSocket ----
function conectar() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  const pv = document.getElementById("pill-vivo");
  ws.onopen = () => { pv.className = "pill pill-on"; pv.innerHTML = "<i></i> en vivo"; };
  ws.onmessage = e => render(JSON.parse(e.data));
  ws.onclose = () => {
    pv.className = "pill pill-off"; pv.innerHTML = "<i></i> reconectando…";
    setTimeout(conectar, 1500);
  };
}
conectar();
