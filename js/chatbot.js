import { CONFIG } from "../config.js";
import { CHAT_LIMITS, CHAT_CHART_IDS } from "./chat-constants.js";
import { createAgent, buildSalesSummary, chartCatalog } from "./agent.js";

const REPEATED_MSG = "Repeated request. Please ask a different question.";
const EMPTY_MSG = "Please enter a sales question.";
const GENERIC_ERROR = "The chat service is temporarily unavailable. Please try again.";
const RATE_LIMIT_MSG = "Too many requests. Please wait a minute and try again.";

export function initChatbot({ getRows, getDatasetLabel } = {}) {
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
  const history = [];
  let lastQuestion = "";
  let busy = false;

  attachInputControls(form, input);

  fab.addEventListener("click", () => toggle(true));
  closeBtn?.addEventListener("click", () => toggle(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && widget.classList.contains("open")) toggle(false); });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    await submit(input.value);
  });

  suggestions?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-question]");
    if (!btn) return;
    await submit(btn.getAttribute("data-question") || "");
  });

  function toggle(open) {
    widget.classList.toggle("open", open);
    fab.setAttribute("aria-expanded", String(open));
    widget.setAttribute("aria-hidden", String(!open));
    if (open) input.focus();
    else fab.focus();
  }

  async function submit(raw) {
    if (busy) return;
    const q = normalizeInput(raw);
    if (!q) { addMsg(log, "bot", EMPTY_MSG, "Sales analyst mode"); return; }
    if (q.toLowerCase() === lastQuestion) { addMsg(log, "bot", REPEATED_MSG, "Sales analyst mode"); return; }
    lastQuestion = q.toLowerCase();
    input.value = "";
    updateCounter(form, input);
    addMsg(log, "user", q);
    busy = true;
    const pending = addMsg(log, "bot", "Analyzing sales data...", "Sales analyst mode");
    try {
      const res = await askBot(q, rowsFn(), labelFn(), history, agent);
      setMsg(pending, res.text, "Sales analyst mode");
      renderChartInChat(res.chart_id, pending);
      history.push({ role: "user", content: q }, { role: "assistant", content: res.text });
      trimHistory(history);
    } catch {
      setMsg(pending, GENERIC_ERROR, "Sales analyst mode");
    } finally {
      busy = false;
      log.scrollTop = log.scrollHeight;
    }
  }

  if (!log.children.length) {
    addMsg(log, "bot", "I analyze sales data from this site. Ask about revenue, products, trends, or charts.", "Sales analyst mode");
  }

  return { addMsg: (role, text, meta) => addMsg(log, role, text, meta), ask: submit, toggle };
}

export function attachInputControls(form, input) {
  input.maxLength = CHAT_LIMITS.MAX_INPUT_CHARS;
  let counter = form.querySelector(".chat-counter");
  if (!counter) {
    counter = document.createElement("div");
    counter.className = "chat-counter";
    counter.setAttribute("aria-live", "polite");
    form.appendChild(counter);
  }
  const update = () => updateCounter(form, input);
  input.addEventListener("input", update);
  update();
}

function updateCounter(form, input) {
  const counter = form.querySelector(".chat-counter");
  if (!counter) return;
  const len = String(input.value || "").length;
  counter.textContent = `${len}/${CHAT_LIMITS.MAX_INPUT_CHARS}`;
}

function normalizeInput(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, CHAT_LIMITS.MAX_INPUT_CHARS);
}

function trimHistory(history) {
  const max = CHAT_LIMITS.MAX_HISTORY_MESSAGES;
  if (history.length > max) history.splice(0, history.length - max);
}

function addMsg(log, role, text, meta = "") {
  const el = document.createElement("div");
  el.className = `chat-msg ${role}`;
  const body = document.createElement("div");
  body.className = "chat-msg-body";
  body.textContent = String(text ?? "");
  el.appendChild(body);
  if (meta) {
    const m = document.createElement("div");
    m.className = "meta";
    m.textContent = String(meta);
    el.appendChild(m);
  }
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return el;
}

function setMsg(el, text, meta = "") {
  const body = el.querySelector(".chat-msg-body") || el.querySelector("div");
  if (body) body.textContent = String(text ?? "");
  let m = el.querySelector(".meta");
  if (meta) {
    if (!m) { m = document.createElement("div"); m.className = "meta"; el.appendChild(m); }
    m.textContent = String(meta);
  } else if (m) m.remove();
}

async function askBot(question, rows, label, history, agent) {
  // Always call our own endpoint. Never call an external LLM API from the browser.
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question,
        history: history.slice(-CHAT_LIMITS.MAX_HISTORY_MESSAGES),
        salesData: buildSalesSummary(rows, label),
        charts: chartCatalog(),
      }),
    });
    if (res.status === 503) {
      // Server has no API key configured; use local sales analyst.
      return await agent.ask(question);
    }
    if (res.status === 429) return { text: RATE_LIMIT_MSG, chart_id: null };
    if (!res.ok) {
      const data = await safeJson(res);
      return { text: sanitizeReply(data?.error) || GENERIC_ERROR, chart_id: null };
    }
    const data = await res.json();
    return {
      text: sanitizeReply(data?.text) || "The data is not available.",
      chart_id: CHAT_CHART_IDS.includes(data?.chart_id) ? data.chart_id : null,
    };
  } catch {
    // Network/server unavailable: local sales-only fallback, no external API call.
    return await agent.ask(question);
  }
}

async function safeJson(res) { try { return await res.json(); } catch { return null; } }

function sanitizeReply(text) {
  return String(text ?? "").replace(/\u0000/g, "").trim().slice(0, 2000);
}

function renderChartInChat(chartId, msgEl) {
  if (!chartId || !CHAT_CHART_IDS.includes(chartId)) return;
  const body = msgEl.querySelector(".chat-msg-body") || msgEl.querySelector("div");
  if (!body) return;

  if (chartId === "chart-heatmap") {
    const src = document.getElementById("chart-heatmap");
    const table = src?.querySelector("table");
    if (!table) return;
    const wrap = document.createElement("div");
    wrap.className = "chat-chart";
    const clone = table.cloneNode(true);
    clone.classList.add("chat-heatmap-table");
    wrap.appendChild(clone);
    body.appendChild(wrap);
    return;
  }

  const src = window.Chart?.getChart(chartId);
  if (!src) return;
  const wrap = document.createElement("div");
  wrap.className = "chat-chart";
  const canvas = document.createElement("canvas");
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", chartId);
  wrap.appendChild(canvas);
  body.appendChild(wrap);

  try {
    const type = src.config.type;
    const data = JSON.parse(JSON.stringify(src.config.data));
    new window.Chart(canvas, {
      type,
      data,
      options: chatChartOptions(type),
    });
  } catch {
    wrap.remove();
  }
}

function chatChartOptions(type) {
  const text = "#4A5C52";
  const grid = "#DDE5DF";
  const narrow = window.matchMedia("(max-width: 480px)").matches;
  const base = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    plugins: { legend: { display: type === "doughnut", position: "bottom", labels: { color: text, boxWidth: 10, font: { size: narrow ? 10 : 11 } } } },
  };
  if (type === "doughnut") return base;
  return {
    ...base,
    scales: {
      x: { ticks: { color: text, font: { size: 10 }, maxTicksLimit: narrow ? 4 : 6, autoSkip: true, maxRotation: narrow ? 35 : 0, callback: function(v) { const l = this.getLabelForValue ? this.getLabelForValue(v) : v; return String(l).length > 8 ? String(l).slice(0, 7) + "…" : l; } }, grid: { color: "rgba(221,229,223,0.45)" } },
      y: { ticks: { color: text, font: { size: 10 }, maxTicksLimit: 5, callback: (v) => { const n = Number(v), a = Math.abs(n), s = n < 0 ? "-" : ""; return a >= 1e6 ? s+(a/1e6).toFixed(1)+"M" : a >= 1e3 ? s+(a/1e3).toFixed(1)+"K" : String(v); } }, grid: { color: grid } },
    },
  };
}

function loadStoredRows() {
  try {
    const raw = sessionStorage.getItem("vl_dataset_rows");
    if (!raw) return [];
    const rows = JSON.parse(raw);
    return rows.map((r) => ({ ...r, date: r.date ? new Date(r.date) : null }));
  } catch { return []; }
}
