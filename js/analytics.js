import { CONFIG } from "../config.js";
import { initShared } from "./main.js";
import { parseCSVFile, autoMapColumns, cleanAndNormalize, validateMapping, getFieldDefs, computeKPIs, applyFilters, getFilterOptions, generateInsights, formatCurrency, formatCurrencyPrecise, formatPercent, formatNumber, esc } from "./data.js";
import { renderRevenueTrend, renderCategoryRevenue, renderTopProductsPareto, renderRegionRevenue, renderChannelSales, renderMarginByCategory, renderHeatmap, destroyAllCharts } from "./charts.js";
import { createDataTable } from "./table.js";
import { createAgent, buildSalesSummary, chartCatalog } from "./agent.js";
import { CHAT_LIMITS, CHAT_CHART_IDS } from "./chat-constants.js";
import { clearDataset, loadDataset, saveDataset, updateFilters, STORAGE_ERROR_MESSAGE } from "./storage.js";

const FILTER_IDS = ["filter-from", "filter-to", "filter-category", "filter-region"];

const state = {
  rawRows: [],
  fields: [],
  fileName: "",
  mapping: {},
  rawCsvText: "",
  cleanedRows: [],
  filteredRows: [],
  report: null,
  table: null,
  isDemo: false,
  restoredRecord: null,
  filterSaveTimer: 0
};

const el = (id) => document.getElementById(id);
const emptyHtml = {};

init();

async function init() {
  captureEmptyState();
  initShared({ getRows: () => state.filteredRows.length ? state.filteredRows : state.cleanedRows, getDatasetLabel: () => state.fileName ? `${state.fileName}${state.fileName.includes("demo_sales.csv") ? " (synthetic demo data)" : ""}` : "No dataset loaded", mode: "site" });
  setupUpload();
  setupMapping();
  setupFilters();
  setupAgent();
  setupSavedDataButton();
  setupResponsiveCharts();
  // Restoring uses the same analyzed pipeline as a fresh upload.
  await restoreSavedDataset();
}

function captureEmptyState() {
  emptyHtml.kpis = el("kpi-grid").innerHTML;
  emptyHtml.cleaning = el("cleaning-report").innerHTML;
  emptyHtml.table = el("table-container").innerHTML;
  emptyHtml.findings = el("findings-list").innerHTML;
  emptyHtml.mapping = el("mapping-grid").innerHTML;
}

function setupUpload() {
  const zone = el("upload-zone");
  const input = el("file-input");
  const demoBtn = el("load-demo");

  input.addEventListener("change", async (e) => { const f = e.target.files?.[0]; if (f) await handleFile(f); input.value = ""; });
  demoBtn.addEventListener("click", loadDemo);

  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("dragover"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("dragover"));
  zone.addEventListener("drop", async (e) => {
    e.preventDefault(); zone.classList.remove("dragover");
    const f = e.dataTransfer?.files?.[0];
    if (f) await handleFile(f);
  });
}

function setupSavedDataButton() {
  el("remove-saved").addEventListener("click", async () => {
    const result = await clearDataset();
    if (!result.ok) showStorageError();
    resetToEmptyState("Saved data removed. Upload a CSV to start a new analysis.");
  });
}

async function readCsvText(file) {
  if (typeof file.text === "function") return await file.text();
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Unable to read the CSV file."));
    reader.readAsText(file);
  });
}

async function handleFile(file, { isDemo = false } = {}) {
  setStatus("upload-status", "Parsing CSV file...", "");
  try {
    // Keep the exact raw text for IndexedDB; analysis still uses the same parser.
    const csvText = await readCsvText(file);
    const parsed = await parseCSVFile(file, { maxRows: CONFIG.maxRows });
    state.rawRows = parsed.rows;
    state.fields = parsed.fields;
    state.fileName = file.name;
    state.mapping = autoMapColumns(parsed.fields, parsed.rows);
    state.rawCsvText = csvText;
    state.isDemo = isDemo;
    // A new file is a new context: old category/region choices must not silently filter it.
    FILTER_IDS.forEach((id) => { el(id).value = ""; });
    setStatus("upload-status", `Loaded ${file.name} (${parsed.rows.length.toLocaleString()} rows, ${parsed.fields.length} columns).`, "success");
    el("file-meta").innerHTML = `<strong>File:</strong> ${esc(file.name)} · <strong>Rows:</strong> ${parsed.rows.length.toLocaleString()} · <strong>Columns:</strong> ${parsed.fields.length} · <strong>Delimiter:</strong> ${esc(parsed.delimiter === "\t" ? "tab" : parsed.delimiter)}`;
    renderMappingForm();
    el("apply-mapping").disabled = false;
    el("dataset-label").textContent = `Current dataset: ${file.name} (${parsed.rows.length.toLocaleString()} rows). Confirm column mapping to analyze.`;
  } catch (err) {
    setStatus("upload-status", err.message || "Unable to read the CSV file.", "error");
  }
}

async function loadDemo() {
  const saved = await loadDataset();
  if (!saved.ok) showStorageError();
  if (saved.ok && saved.record && !window.confirm("Loading the demo will replace the current analysis for this session. Your saved CSV will stay in this browser. Continue?")) return;

  setStatus("upload-status", "Loading synthetic demo dataset...", "");
  try {
    const res = await fetch(CONFIG.demoDataPath);
    if (!res.ok) throw new Error("Demo dataset could not be loaded.");
    const text = await res.text();
    const blob = new File([text], "demo_sales.csv", { type: "text/csv" });
    await handleFile(blob, { isDemo: true });
    // Auto-analyze demo for a smooth first experience.
    applyMappingAndAnalyze();
    if (saved.ok && saved.record) setStatus("upload-status", "Demo loaded for this session. Your saved CSV is still in this browser.", "success");
  } catch (err) {
    setStatus("upload-status", err.message, "error");
  }
}

function renderMappingForm() {
  const grid = el("mapping-grid");
  const defs = getFieldDefs();
  grid.innerHTML = defs.map((def) => {
    const options = [`<option value="">Not mapped</option>`].concat(state.fields.map((f) => `<option value="${esc(f)}" ${state.mapping[def.key] === f ? "selected" : ""}>${esc(f)}</option>`)).join("");
    return `<div class="field"><label for="map-${def.key}">${def.label}${def.required ? " *" : ""}</label><select id="map-${def.key}" data-key="${def.key}">${options}</select></div>`;
  }).join("");
}

function setupMapping() {
  el("mapping-form").addEventListener("submit", (e) => { e.preventDefault(); applyMappingAndAnalyze(); });
}

function applyMappingAndAnalyze({ persist = true } = {}) {
  if (!state.rawRows.length) { setStatus("mapping-status", "Load a dataset first.", "error"); return false; }
  const defs = getFieldDefs();
  for (const def of defs) {
    const sel = el(`map-${def.key}`);
    state.mapping[def.key] = sel ? sel.value : "";
  }
  const validation = validateMapping(state.mapping);
  if (!validation.ok) {
    setStatus("mapping-status", `Missing required mapping: ${validation.missing.join(", ")}.`, "error");
    return false;
  }
  try {
    const { rows, report } = cleanAndNormalize(state.rawRows, state.mapping);
    state.cleanedRows = rows;
    state.report = report;
    state.filteredRows = [...rows];
    setStatus("mapping-status", `Analysis ready. ${rows.length.toLocaleString()} cleaned rows available.`, "success");
    el("dataset-label").textContent = `Current dataset: ${state.fileName}${state.fileName.includes("demo_sales.csv") ? " (synthetic demo data)" : ""} · ${rows.length.toLocaleString()} cleaned rows.`;
    renderCleaningReport(report);
    populateFilterOptions(rows);
    syncTableFiltersToGlobal();
    updateAll();
    persistRows(rows);
  } catch (err) {
    setStatus("mapping-status", err.message || "Unable to analyze this dataset.", "error");
    return false;
  }
  // Only a confirmed user upload is persisted; the demo stays session-only.
  if (persist && !state.isDemo && state.rawCsvText) void persistCurrentDataset();
  return true;
}

async function persistCurrentDataset() {
  const result = await saveDataset({
    fileName: state.fileName,
    rowCount: state.rawRows.length,
    csvText: state.rawCsvText,
    mapping: state.mapping,
    filters: currentFilters()
  });
  if (!result.ok) { showStorageError(); return; }
  updateRestoreStatus(result.record);
}

function renderCleaningReport(report) {
  const missingEntries = Object.entries(report.missing).filter(([, v]) => v > 0);
  const missingText = missingEntries.length ? missingEntries.map(([k, v]) => `${k}: ${v.toLocaleString()}`).join(", ") : "No missing mapped values detected.";
  el("cleaning-report").innerHTML = `
    <div class="kpi-grid" style="margin-bottom:1rem">
      <div class="kpi-card"><div class="kpi-label">Input rows</div><div class="kpi-value mono-num">${report.inputRows.toLocaleString()}</div><p class="kpi-note">Rows read from the source file.</p></div>
      <div class="kpi-card"><div class="kpi-label">Cleaned rows</div><div class="kpi-value mono-num">${report.outputRows.toLocaleString()}</div><p class="kpi-note">Rows available after cleaning and deduplication.</p></div>
      <div class="kpi-card"><div class="kpi-label">Duplicates removed</div><div class="kpi-value mono-num">${report.removedDuplicates.toLocaleString()}</div><p class="kpi-note">Duplicate records removed by order ID or full-row signature.</p></div>
      <div class="kpi-card"><div class="kpi-label">Revenue computed</div><div class="kpi-value mono-num">${report.computedRevenue.toLocaleString()}</div><p class="kpi-note">Rows where revenue was calculated as quantity × price × (1 − discount).</p></div>
    </div>
    <p class="small mb-1"><strong>Trimmed text fields:</strong> ${report.trimmedFields.toLocaleString()} values. <strong>Invalid dates:</strong> ${report.invalidDates.toLocaleString()}. <strong>Invalid numbers:</strong> ${report.invalidNumbers.toLocaleString()}.</p>
    <p class="small mb-0"><strong>Missing values in mapped columns:</strong> ${esc(missingText)}</p>
  `;
}

function setupFilters() {
  const onChange = () => { syncTableFiltersToGlobal(); updateAll(); persistFiltersDebounced(); };
  FILTER_IDS.forEach((id) => { el(id).addEventListener("change", onChange); });
  el("reset-filters").addEventListener("click", () => {
    FILTER_IDS.forEach((id) => { el(id).value = ""; });
    syncTableFiltersToGlobal();
    updateAll();
    persistFiltersDebounced();
  });
}

function persistFiltersDebounced() {
  if (state.filterSaveTimer) clearTimeout(state.filterSaveTimer);
  // Filter changes are frequent; debounce so IndexedDB is written once per pause.
  state.filterSaveTimer = setTimeout(async () => {
    state.filterSaveTimer = 0;
    const result = await updateFilters(currentFilters());
    if (!result.ok) showStorageError();
  }, 400);
}

function populateFilterOptions(rows) {
  const opts = getFilterOptions(rows);
  fillSelect("filter-category", opts.categories, "All categories");
  fillSelect("filter-region", opts.regions, "All regions");
  el("filter-from").value = opts.minDate;
  el("filter-to").value = opts.maxDate;
}

function fillSelect(id, values, allLabel) {
  const sel = el(id);
  const current = sel.value;
  sel.innerHTML = `<option value="">${allLabel}</option>` + values.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
  if (values.includes(current)) sel.value = current;
}

function currentFilters() {
  return {
    dateFrom: el("filter-from").value,
    dateTo: el("filter-to").value,
    category: el("filter-category").value,
    region: el("filter-region").value
  };
}

function updateAll() {
  const filters = currentFilters();
  state.filteredRows = applyFilters(state.cleanedRows, filters);
  renderKPIs(state.filteredRows, state.cleanedRows);
  renderCharts(state.filteredRows);
  renderTable(state.filteredRows);
  renderFindings(state.filteredRows);
}

function renderKPIs(rows, allRows) {
  const k = computeKPIs(rows, allRows);
  const growthValue = k.growth === null ? "N/A" : `${k.growth > 0 ? "+" : ""}${formatPercent(k.growth)}`;
  const cards = [
    { label: "Total revenue", value: formatCurrency(k.revenue), note: "Sum of revenue for filtered rows." },
    { label: "Total profit", value: formatCurrency(k.profit), note: "Revenue minus quantity × cost." },
    { label: "Profit margin", value: formatPercent(k.margin), note: "Profit divided by revenue." },
    { label: "Orders", value: formatNumber(k.orders), note: "Count of unique orders in the filtered data." },
    { label: "Average order value", value: formatCurrencyPrecise(k.avgOrder), note: "Total revenue divided by order count." },
    { label: "Units sold", value: formatNumber(k.units), note: "Sum of quantity across filtered rows." },
    { label: "Growth vs previous month", value: growthValue, note: k.growthNote, negative: k.growth !== null && k.growth < 0 },
    { label: "Unique customers", value: formatNumber(k.customers), note: "Distinct customer IDs in filtered rows." }
  ];
  el("kpi-grid").innerHTML = cards.map((c) => `
    <div class="kpi-card">
      <div class="kpi-label">${esc(c.label)}</div>
      <div class="kpi-value mono-num${c.negative ? " negative" : ""}">${esc(c.value)}</div>
      <p class="kpi-note">${esc(c.note)}</p>
    </div>`).join("");
}

function renderCharts(rows) {
  const results = [
    ["card-trend", renderRevenueTrend("chart-trend", rows)],
    ["card-category", renderCategoryRevenue("chart-category", rows)],
    ["card-pareto", renderTopProductsPareto("chart-pareto", rows)],
    ["card-region", renderRegionRevenue("chart-region", rows)],
    ["card-channel", renderChannelSales("chart-channel", rows)],
    ["card-margin", renderMarginByCategory("chart-margin", rows)]
  ];
  for (const [cardId, res] of results) setChartAvailability(cardId, res);
  const heat = renderHeatmap("chart-heatmap", rows);
  setChartAvailability("card-heatmap", heat, true);
}

function setChartAvailability(cardId, result, isHtml = false) {
  const card = el(cardId);
  if (!card) return;
  let msg = card.querySelector(".chart-empty");
  if (result.ok) {
    if (msg) msg.remove();
    const wrap = card.querySelector(".chart-wrap, #chart-heatmap");
    if (wrap) wrap.style.display = "";
    return;
  }
  const wrap = card.querySelector(".chart-wrap, #chart-heatmap");
  if (wrap) wrap.style.display = "none";
  if (!msg) { msg = document.createElement("div"); msg.className = "chart-empty"; card.appendChild(msg); }
  msg.textContent = result.reason || "This chart is not available for the current data.";
}

function renderTable(rows) {
  const container = el("table-container");
  if (!state.table) {
    state.table = createDataTable({ container, rows, pageSize: 15 });
  } else {
    state.table.setRows(rows);
  }
  state.table.render();
}

function syncTableFiltersToGlobal() {
  if (!state.table) return;
  state.table.setFilters(currentFilters());
}

function renderFindings(rows) {
  const list = el("findings-list");
  const insights = generateInsights(rows);
  if (!insights.length) { list.innerHTML = `<li class="text-muted">No findings available for the current filter selection.</li>`; return; }
  list.innerHTML = insights.map((i) => `<li><strong>${esc(i.title)}.</strong> ${i.text}</li>`).join("");
}

function setupAgent() {
  const log = el("agent-log");
  const form = el("agent-form");
  const input = el("agent-input");
  const suggestions = el("agent-suggestions");
  const rowsFn = () => state.filteredRows.length ? state.filteredRows : state.cleanedRows;
  const labelFn = () => state.fileName ? `${state.fileName}${state.fileName.includes("demo_sales.csv") ? " (synthetic demo data)" : ""}` : "No dataset loaded";
  const agent = createAgent({ getRows: rowsFn, getDatasetLabel: labelFn });
  const history = [];
  let lastQuestion = "";
  let busy = false;

  input.maxLength = CHAT_LIMITS.MAX_INPUT_CHARS;
  let counter = form.querySelector(".chat-counter");
  if (!counter) { counter = document.createElement("div"); counter.className = "chat-counter"; counter.setAttribute("aria-live", "polite"); form.appendChild(counter); }
  const updateCounter = () => { counter.textContent = `${String(input.value || "").length}/${CHAT_LIMITS.MAX_INPUT_CHARS}`; };
  input.addEventListener("input", updateCounter);
  updateCounter();

  const add = (role, text, meta = "") => {
    const div = document.createElement("div");
    div.className = `chat-msg ${role}`;
    const body = document.createElement("div");
    body.className = "chat-msg-body";
    body.textContent = String(text ?? "");
    div.appendChild(body);
    if (meta) { const m = document.createElement("div"); m.className = "meta"; m.textContent = String(meta); div.appendChild(m); }
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    return div;
  };
  const setMsg = (node, text, meta = "") => {
    const body = node.querySelector(".chat-msg-body") || node.querySelector("div");
    if (body) body.textContent = String(text ?? "");
    let m = node.querySelector(".meta");
    if (meta) { if (!m) { m = document.createElement("div"); m.className = "meta"; node.appendChild(m); } m.textContent = String(meta); }
    else if (m) m.remove();
  };

  add("bot", "I analyze sales data from this site. Ask about revenue, products, trends, or charts.", "Sales analyst mode");

  async function handle(raw) {
    if (busy) return;
    const q = String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, CHAT_LIMITS.MAX_INPUT_CHARS);
    if (!q) { add("bot", "Please enter a sales question.", "Sales analyst mode"); return; }
    if (q.toLowerCase() === lastQuestion) { add("bot", "Repeated request. Please ask a different question.", "Sales analyst mode"); return; }
    lastQuestion = q.toLowerCase();
    input.value = "";
    updateCounter();
    add("user", q);
    busy = true;
    const pending = add("bot", "Analyzing sales data...", "Sales analyst mode");
    try {
      const res = await askSalesBot(q, rowsFn(), labelFn(), history, agent);
      setMsg(pending, res.text, "Sales analyst mode");
      renderAgentChart(res.chart_id, pending);
      history.push({ role: "user", content: q }, { role: "assistant", content: res.text });
      if (history.length > CHAT_LIMITS.MAX_HISTORY_MESSAGES) history.splice(0, history.length - CHAT_LIMITS.MAX_HISTORY_MESSAGES);
    } catch {
      setMsg(pending, "The chat service is temporarily unavailable. Please try again.", "Sales analyst mode");
    } finally { busy = false; log.scrollTop = log.scrollHeight; }
  }

  form.addEventListener("submit", async (e) => { e.preventDefault(); await handle(input.value); });
  suggestions.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-question]");
    if (!btn) return;
    await handle(btn.getAttribute("data-question") || "");
  });
}

async function askSalesBot(question, rows, label, history, agent) {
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
    if (res.status === 503) return await agent.ask(question);
    if (res.status === 429) return { text: "Too many requests. Please wait a minute and try again.", chart_id: null };
    if (!res.ok) {
      let data = null; try { data = await res.json(); } catch {}
      return { text: String(data?.error || "The chat service is temporarily unavailable. Please try again.").slice(0, 300), chart_id: null };
    }
    const data = await res.json();
    return {
      text: String(data?.text || "The data is not available.").slice(0, 2000),
      chart_id: CHAT_CHART_IDS.includes(data?.chart_id) ? data.chart_id : null,
    };
  } catch {
    return await agent.ask(question);
  }
}

function renderAgentChart(chartId, msgEl) {
  if (!chartId || !CHAT_CHART_IDS.includes(chartId)) return;
  const body = msgEl.querySelector(".chat-msg-body") || msgEl.querySelector("div");
  if (!body) return;
  if (chartId === "chart-heatmap") {
    const src = document.getElementById("chart-heatmap");
    const table = src?.querySelector("table");
    if (!table) return;
    const wrap = document.createElement("div");
    wrap.className = "chat-chart";
    wrap.appendChild(table.cloneNode(true));
    body.appendChild(wrap);
    return;
  }
  const src = window.Chart?.getChart(chartId);
  if (!src) return;
  const wrap = document.createElement("div");
  wrap.className = "chat-chart";
  const canvas = document.createElement("canvas");
  wrap.appendChild(canvas);
  body.appendChild(wrap);
  try {
    const narrow = window.matchMedia("(max-width: 480px)").matches;
    const compact = (v) => { const n = Number(v), a = Math.abs(n), s = n < 0 ? "-" : ""; return a >= 1e6 ? s + (a / 1e6).toFixed(1).replace(/\.0$/, "") + "M" : a >= 1e3 ? s + (a / 1e3).toFixed(1).replace(/\.0$/, "") + "K" : String(v); };
    const data = JSON.parse(JSON.stringify(src.config.data));
    new window.Chart(canvas, {
      type: src.config.type,
      data,
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: { legend: { display: src.config.type === "doughnut", position: "bottom", labels: { color: "#4A5C52", boxWidth: 10, font: { size: narrow ? 10 : 11 } } } },
        scales: src.config.type === "doughnut" ? undefined : {
          x: { ticks: { color: "#4A5C52", font: { size: 10 }, maxTicksLimit: narrow ? 4 : 6, autoSkip: true, maxRotation: narrow ? 35 : 0, callback: function(v) { const l = this.getLabelForValue ? this.getLabelForValue(v) : v; const s = String(l); return s.length > 8 ? s.slice(0, 7) + "…" : s; } }, grid: { color: "rgba(221,229,223,0.45)" } },
          y: { ticks: { color: "#4A5C52", font: { size: 10 }, maxTicksLimit: 5, callback: compact }, grid: { color: "#DDE5DF" } }
        }
      }
    });
  } catch { wrap.remove(); }
}

async function restoreSavedDataset() {
  const loaded = await loadDataset();
  if (!loaded.ok) { showStorageError(); return; }
  if (loaded.invalid) {
    resetToEmptyState("Saved data was invalid and has been removed. Upload a CSV to start a new analysis.");
    return;
  }
  const record = loaded.record;
  if (!record) return;
  try {
    const file = new File([record.csvText], record.fileName, { type: "text/csv" });
    const parsed = await parseCSVFile(file, { maxRows: CONFIG.maxRows });
    state.rawRows = parsed.rows;
    state.fields = parsed.fields;
    state.fileName = record.fileName;
    state.mapping = { ...record.mapping };
    state.rawCsvText = record.csvText;
    state.isDemo = false;
    state.restoredRecord = record;
    renderMappingForm();
    const analyzed = applyMappingAndAnalyze({ persist: false });
    if (!analyzed || !state.cleanedRows.length) throw new Error("Saved record could not be analyzed");
    FILTER_IDS.forEach((id) => { el(id).value = ""; });
    const f = record.filters || {};
    if (f.dateFrom) el("filter-from").value = f.dateFrom;
    if (f.dateTo) el("filter-to").value = f.dateTo;
    if (f.category) el("filter-category").value = f.category;
    if (f.region) el("filter-region").value = f.region;
    syncTableFiltersToGlobal();
    updateAll();
    updateRestoreStatus(record);
    setStatus("upload-status", `Restored ${record.fileName} from this browser.`, "success");
  } catch (err) {
    // A corrupt or outdated record must not leave a half-restored analysis.
    const cleared = await clearDataset();
    if (!cleared.ok) showStorageError();
    resetToEmptyState("Saved data was invalid and has been removed. Upload a CSV to start a new analysis.");
  }
}

function updateRestoreStatus(record) {
  const line = el("restore-line");
  const node = el("restore-status");
  if (!line || !node) return;
  node.textContent = `Restored from this browser: ${record.fileName} · ${Number(record.rowCount).toLocaleString()} rows · saved ${formatSavedDate(record.savedAt)}`;
  node.className = "status-line success";
  line.hidden = false;
}

function formatSavedDate(iso) {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleString() : String(iso || "unknown date");
}

function showStorageError() {
  const node = el("storage-status");
  if (!node) return;
  node.textContent = STORAGE_ERROR_MESSAGE;
  node.hidden = false;
}

function resetToEmptyState(message) {
  if (state.filterSaveTimer) { clearTimeout(state.filterSaveTimer); state.filterSaveTimer = 0; }
  Object.assign(state, {
    rawRows: [], fields: [], fileName: "", mapping: {}, rawCsvText: "",
    cleanedRows: [], filteredRows: [], report: null, table: null,
    isDemo: false, restoredRecord: null
  });
  destroyAllCharts();
  document.querySelectorAll("#chart-grid .chart-empty").forEach((n) => n.remove());
  document.querySelectorAll("#chart-grid .chart-wrap").forEach((n) => { n.style.display = ""; });
  const heat = el("chart-heatmap");
  if (heat) { heat.innerHTML = ""; heat.style.display = ""; }
  document.querySelectorAll("#chart-grid [id^='fallback-']").forEach((n) => { n.innerHTML = ""; });
  el("kpi-grid").innerHTML = emptyHtml.kpis;
  el("cleaning-report").innerHTML = emptyHtml.cleaning;
  el("table-container").innerHTML = emptyHtml.table;
  el("findings-list").innerHTML = emptyHtml.findings;
  el("mapping-grid").innerHTML = emptyHtml.mapping;
  FILTER_IDS.forEach((id) => { el(id).value = ""; });
  el("filter-category").innerHTML = `<option value="">All categories</option>`;
  el("filter-region").innerHTML = `<option value="">All regions</option>`;
  el("apply-mapping").disabled = true;
  el("dataset-label").textContent = "Current dataset: none loaded. Load the synthetic demo data or upload your own CSV.";
  setStatus("upload-status", "No file loaded yet.", "");
  setStatus("mapping-status", "", "");
  el("file-meta").textContent = "";
  const line = el("restore-line");
  const node = el("restore-status");
  if (line) line.hidden = false;
  if (node) { node.textContent = message; node.className = "status-line success"; }
  try {
    sessionStorage.removeItem("vl_dataset_rows");
    sessionStorage.removeItem("vl_dataset_label");
  } catch { /* sessionStorage may be unavailable; ignore */ }
}

function persistRows(rows) {
  try {
    const compact = rows.map((r) => ({ ...r, date: r.date ? r.date.toISOString().slice(0,10) : "" }));
    const json = JSON.stringify(compact);
    if (json.length < 2_000_000) {
      sessionStorage.setItem("vl_dataset_rows", json);
      sessionStorage.setItem("vl_dataset_label", state.fileName + (state.fileName.includes("demo_sales.csv") ? " (synthetic demo data)" : ""));
    }
  } catch { /* sessionStorage may be unavailable or full; ignore */ }
}

function setStatus(id, msg, type) {
  const node = el(id);
  if (!node) return;
  node.textContent = msg;
  node.className = "status-line" + (type ? ` ${type}` : "");
}

function setupResponsiveCharts() {
  let lastNarrow = window.matchMedia('(max-width: 480px)').matches;
  let timer = 0;
  const rerender = () => {
    if (!state.cleanedRows.length) return;
    const narrow = window.matchMedia('(max-width: 480px)').matches;
    // Re-render when breakpoint changes or on orientation resize so charts fit.
    renderCharts(state.filteredRows.length ? state.filteredRows : state.cleanedRows);
    lastNarrow = narrow;
  };
  const onChange = () => {
    clearTimeout(timer);
    timer = setTimeout(rerender, 150);
  };
  window.addEventListener('resize', onChange);
  window.addEventListener('orientationchange', onChange);
}
