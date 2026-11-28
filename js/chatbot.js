import { CONFIG } from "../config.js";
import { createAgent } from "./agent.js";
import { esc } from "./data.js";

export function initChatbot({ getRows, getDatasetLabel, mode = "site" } = {}) {
  const widget = document.getElementById("chat-widget");
  const fab = document.getElementById("chat-fab");
  const closeBtn = document.getElementById("chat-close");
  const log = document.getElementById("chat-log");
  const form = document.getElementById("chat-form");
  const input = document.getElementById("chat-input");
  const suggestions = document.getElementById("chat-suggestions");
  if (!widget || !fab || !log || !form || !input) return null;

  const rowsFn = getRows || (() => loadStoredRows());
  const labelFn = getDatasetLabel || (() => sessionStorage.getItem("vl_dataset_label") || "No dataset loaded");
  const agent = createAgent({ getRows: rowsFn, getDatasetLabel: labelFn });

  fab.addEventListener("click", () => toggle(true));
  closeBtn?.addEventListener("click", () => toggle(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && widget.classList.contains("open")) toggle(false); });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q) return;
    input.value = "";
    addMsg("user", esc(q));
    await handleQuestion(q);
  });

  suggestions?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-question]");
    if (!btn) return;
    const q = btn.getAttribute("data-question");
    addMsg("user", esc(q));
    await handleQuestion(q);
  });

  function toggle(open) {
    widget.classList.toggle("open", open);
    fab.setAttribute("aria-expanded", String(open));
    widget.setAttribute("aria-hidden", String(!open));
    if (open) input.focus();
    else fab.focus();
  }

  function addMsg(role, html, meta = "") {
    const el = document.createElement("div");
    el.className = `chat-msg ${role}`;
    el.innerHTML = `<div>${html}</div>${meta ? `<div class="meta">${esc(meta)}</div>` : ""}`;
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
    return el;
  }

  async function handleQuestion(q) {
    const local = answerSiteQuestion(q, rowsFn(), labelFn(), mode);
    if (local) { addMsg("bot", local.text, local.meta || ""); return; }
    const pending = addMsg("bot", "Checking the loaded data...", "Local intent engine");
    const res = await agent.ask(q, { config: CONFIG });
    pending.innerHTML = `<div>${res.text || ""}${res.html || ""}</div>${res.meta ? `<div class="meta">${esc(res.meta)}</div>` : `<div class="meta">${CONFIG.llmEndpoint ? "LLM mode configured" : "Local mode, no data sent externally"}</div>`}`;
    if (res.chart) renderMiniChart(pending, res.chart);
    log.scrollTop = log.scrollHeight;
  }

  // The greeting lives in the HTML so it is readable without JavaScript.
  // Only pages that omit it need a generated fallback.
  if (!log.children.length) {
    addMsg("bot", "I can explain the project, method, and how to use the analytics tool. Ask a question to begin.", CONFIG.llmEndpoint ? "LLM mode configured through proxy" : "Local mode, no data sent externally");
  }

  return { addMsg, ask: handleQuestion, toggle };
}

function answerSiteQuestion(q, rows, label, mode) {
  const s = q.toLowerCase();
  if (/(who|author|team|student|narxoz)/.test(s) && /(project|made|created|author)/.test(s)) {
    return { text: "This project was prepared by Yrysbek Sanzhar [and second author] for Digital Engineering at Narxoz University, School of Digital Technologies. See the About page for program and contact details." };
  }
  if (/(method|how.*work|analysis|calculate|kpi)/.test(s) && !/(top|fastest|which|show)/.test(s)) {
    return { text: "The analytics tool parses CSV in the browser with PapaParse, maps columns, cleans values, computes revenue as quantity × unit price × (1 − discount) when needed, then calculates KPIs, Chart.js visualizations, Pareto concentration, and z-score anomalies. No data is sent to a server." };
  }
  if (/(privacy|upload|server|sent|safe)/.test(s)) {
    return { text: "CSV processing happens locally in your browser. The default assistant mode is deterministic and offline. An optional LLM mode can be configured through a serverless proxy in config.js; API keys must never be placed in front-end code." };
  }
  if (/(demo|synthetic)/.test(s)) {
    return { text: "The demo dataset is synthetic retail sales data bundled at data/demo_sales.csv. It contains 1,500 rows over 12 months and is labeled as synthetic demo data everywhere it appears." };
  }
  if (mode !== "data" && /(which|top|fastest|total|average|anomal|compare|show)/.test(s) && rows.length === 0) {
    return { text: "I can answer that once a dataset is loaded. Go to Analytics, click “Load demo dataset” or upload a CSV, then ask your question again. I do not invent figures." };
  }
  return null;
}

function renderMiniChart(msgEl, chart) {
  if (!chart || !window.Chart) return;
  const wrap = document.createElement("div");
  wrap.className = "agent-chart";
  const canvas = document.createElement("canvas");
  wrap.appendChild(canvas);
  msgEl.querySelector("div")?.appendChild(wrap);
  new window.Chart(canvas, {
    type: chart.type || "bar",
    data: { labels: chart.labels, datasets: [{ label: chart.label || "Value", data: chart.values, backgroundColor: "#1E6B3A", borderColor: "#14532D", borderRadius: 3 }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { ticks: { color: "#4A5C52" } }, y: { ticks: { color: "#4A5C52" } } } }
  });
}

function loadStoredRows() {
  try {
    const raw = sessionStorage.getItem("vl_dataset_rows");
    if (!raw) return [];
    const rows = JSON.parse(raw);
    return rows.map((r) => ({ ...r, date: r.date ? new Date(r.date) : null }));
  } catch { return []; }
}
