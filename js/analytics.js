import { CONFIG } from "../config.js";
import { initShared } from "./main.js";
import { parseCSVFile, autoMapColumns, cleanAndNormalize, validateMapping, getFieldDefs, computeKPIs, applyFilters, getFilterOptions, generateInsights, formatCurrency, formatCurrencyPrecise, formatPercent, formatNumber, esc, detectFileCurrency, convertMixedCurrencyRows, setDataCurrency, getDataCurrency } from "./data.js";
import { renderRevenueTrend, renderCategoryRevenue, renderTopProductsPareto, renderRegionRevenue, renderChannelSales, renderMarginByCategory, renderHeatmap, destroyAllCharts } from "./charts.js";
import { createDataTable } from "./table.js";
import { createAgent, buildSalesSummary, chartCatalog } from "./agent.js";
import { CHAT_LIMITS, CHAT_CHART_IDS } from "./chat-constants.js";
import { clearDataset, loadDataset, saveDataset, updateFilters, STORAGE_ERROR_MESSAGE } from "./storage.js";
import { t, getLang, subscribe as subscribeLang } from "./i18n.js";
import { getDisplayCurrency, getRate, getRateMeta, subscribe as subscribeCurrency } from "./currency.js";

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
  filterSaveTimer: 0,
  fileCurrency: "USD",
  fileCurrencySource: "default",
  encoding: "UTF-8",
  mixedCurrency: null
};

const el = (id) => document.getElementById(id);
const emptyHtml = {};

init();

async function init() {
  captureEmptyState();
  initShared({ getRows: () => state.filteredRows.length ? state.filteredRows : state.cleanedRows, getDatasetLabel: () => datasetLabel(), mode: "site" });
  setupUpload();
  setupMapping();
  setupFilters();
  setupAgent();
  setupSavedDataButton();
  setupResponsiveCharts();
  document.fonts?.ready?.then(() => { if (state.cleanedRows.length) renderCharts(state.filteredRows.length ? state.filteredRows : state.cleanedRows); }).catch(() => {});
  document.addEventListener("vl:langchange", () => { if (state.cleanedRows.length) { renderAll(); } else { refreshEmptyLabels(); } updateAnalysisStatus(); syncFileCurrencyUI(); });
  document.addEventListener("vl:currencychange", () => { if (state.cleanedRows.length) { renderAll(); } updateAnalysisStatus(); });
  await restoreSavedDataset();
}

function captureEmptyState() {
  emptyHtml.kpis = el("kpi-grid").innerHTML;
  emptyHtml.cleaning = el("cleaning-report").innerHTML;
  emptyHtml.table = el("table-container").innerHTML;
  emptyHtml.findings = el("findings-list").innerHTML;
  emptyHtml.mapping = el("mapping-grid").innerHTML;
}

function datasetLabel() {
  if (!state.fileName) return t("analytics.datasetNone");
  const demo = state.fileName.includes("demo_sales.csv") ? (getLang() === "ru" ? " (синтетические демо-данные)" : " (synthetic demo data)") : "";
  return `${state.fileName}${demo}`;
}

function syncFileCurrencyUI() {
  const row = el("file-currency-row");
  const sel = el("file-currency");
  if (!row || !sel) return;
  const hasFile = !!state.rawRows.length;
  row.hidden = !hasFile;
  sel.value = state.fileCurrency;
}

function showFileCurrencyNote(detected) {
  const note = el("file-currency-note");
  if (!note) return;
  if (!detected || !detected.currency) {
    note.textContent = t("analytics.fileCurrencyDefault", { currency: state.fileCurrency });
  } else if (detected.mixed) {
    note.textContent = t("analytics.fileCurrencyMixed", { currency: state.fileCurrency });
  } else {
    note.textContent = t("analytics.fileCurrencyAuto", { currency: state.fileCurrency });
  }
}

function updateAnalysisStatus() {
  const node = el("analysis-status");
  if (!node) return;
  if (!state.cleanedRows.length) { node.textContent = ""; node.className = "status-line"; return; }
  const rateMeta = getRateMeta();
  const display = getDisplayCurrency();
  const origin = state.fileCurrencySource === "defaulted" ? t("currency.defaulted") : t("currency.fromFile");
  let rateInfo = "";
  if (display !== state.fileCurrency) {
    const dispRate = getRate(display);
    if (dispRate > 0) {
      const rateFmt = new Intl.NumberFormat(getLang() === "ru" ? "ru-RU" : "en-US", { maximumFractionDigits: 2 }).format(dispRate);
      rateInfo = t("currency.rateInfo", { rate: rateFmt });
    } else if (display !== "USD") {
      rateInfo = getLang() === "ru" ? " (курс недоступен; показаны значения в USD)" : " (rate unavailable; showing USD)";
    }
  }
  let statusText = t("currency.analysisCurrency", { currency: state.fileCurrency, origin, display, rateInfo });
  if (rateMeta.stale && display !== "USD") statusText += ` ${t("currency.rateStale", { date: rateMeta.updated || rateMeta.date || "" })}`;
  node.textContent = statusText;
  node.className = "status-line";
}

function renderAll() {
  if (!state.cleanedRows.length) return;
  setDataCurrency(state.fileCurrency);
  renderCleaningReport(state.report);
  populateFilterOptions(state.cleanedRows);
  syncTableFiltersToGlobal();
  updateAll();
  updateAnalysisStatus();
}

function refreshEmptyLabels() {
  // no-op: i18n applyToDocument handles static; dynamic empty states refreshed on next load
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
    resetToEmptyState(t("analytics.savedRemoved"));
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

async function handleFile(file, { isDemo = false, restoredCurrency = "", restoredRecord = null } = {}) {
  setStatus("upload-status", t("analytics.parsing") || "Parsing CSV file...", "");
  try {
    const parsed = await parseCSVFile(file, { maxRows: CONFIG.maxRows });
    state.rawRows = parsed.rows;
    state.fields = parsed.fields;
    state.fileName = file.name;
    state.mapping = (restoredRecord && restoredRecord.mapping) ? { ...restoredRecord.mapping } : autoMapColumns(parsed.fields, parsed.rows);
    state.rawCsvText = parsed.rawText || await readCsvText(file);
    state.isDemo = isDemo;
    state.encoding = parsed.encoding || "UTF-8";
    const detected = detectFileCurrency(parsed.fields, parsed.rows, state.mapping);
    let fileCur = restoredCurrency || detected.currency || getDisplayCurrency();
    let src = restoredCurrency ? "restored" : (detected.currency ? detected.source : "defaulted");
    if (isDemo) { fileCur = "USD"; src = "demo"; }
    state.fileCurrency = (fileCur === "KZT") ? "KZT" : "USD";
    state.fileCurrencySource = src;
    state.mixedCurrency = detected.mixed ? detected : null;
    setDataCurrency(state.fileCurrency);

    FILTER_IDS.forEach((id) => { el(id).value = ""; });
    const rowsN = parsed.rows.length.toLocaleString(getLang() === "ru" ? "ru-RU" : "en-US");
    const colsN = parsed.fields.length;
    setStatus("upload-status", t("analytics.loadedStatus", { file: file.name, rows: rowsN, cols: colsN, delim: parsed.delimiter === "\t" ? "tab" : parsed.delimiter }), "success");
    el("file-meta").innerHTML = `<strong>${esc(t("analytics.fileLabel"))}:</strong> ${esc(file.name)} · <strong>${esc(t("analytics.rowsLabel"))}:</strong> ${rowsN} · <strong>${esc(t("analytics.colsLabel"))}:</strong> ${colsN} · <strong>${esc(t("analytics.delimLabel"))}:</strong> ${esc(parsed.delimiter === "\t" ? "tab" : parsed.delimiter)}${state.encoding !== "UTF-8" ? ` · <strong>${esc(t("analytics.encodingLabel"))}:</strong> ${esc(state.encoding)}` : ""}`;
    renderMappingForm();
    el("apply-mapping").disabled = false;
    syncFileCurrencyUI();
    el("dataset-label").textContent = t("analytics.datasetLoaded", { file: file.name, rows: rowsN });
    showFileCurrencyNote(detected);
  } catch (err) {
    setStatus("upload-status", err.message || t("analytics.readError"), "error");
  }
}

async function loadDemo() {
  const saved = await loadDataset();
  if (!saved.ok) showStorageError();
  if (saved.ok && saved.record && !window.confirm(t("analytics.demoConfirm"))) return;

  setStatus("upload-status", t("analytics.demoLoading"), "");
  try {
    const res = await fetch(CONFIG.demoDataPath);
    if (!res.ok) throw new Error("Demo dataset could not be loaded.");
    const text = await res.text();
    const blob = new File([text], "demo_sales.csv", { type: "text/csv" });
    await handleFile(blob, { isDemo: true });
    // Auto-analyze demo for a smooth first experience.
    applyMappingAndAnalyze();
    if (saved.ok && saved.record) setStatus("upload-status", t("analytics.demoLoaded"), "success");
  } catch (err) {
    setStatus("upload-status", err.message || t("analytics.demoError"), "error");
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
  el("file-currency")?.addEventListener("change", (e) => {
    state.fileCurrency = e.target.value === "KZT" ? "KZT" : "USD";
    state.fileCurrencySource = "manual";
    setDataCurrency(state.fileCurrency);
    showFileCurrencyNote({ currency: state.fileCurrency });
    if (state.rawRows.length && state.cleanedRows.length) {
      // Re-analyze with selected file currency (affects mixed conversion and display source)
      applyMappingAndAnalyze({ persist: !state.isDemo });
    } else {
      updateAnalysisStatus();
    }
  });
}

function applyMappingAndAnalyze({ persist = true } = {}) {
  if (!state.rawRows.length) { setStatus("mapping-status", t("analytics.loadFirst"), "error"); return false; }
  const defs = getFieldDefs();
  for (const def of defs) {
    const sel = el(`map-${def.key}`);
    state.mapping[def.key] = sel ? sel.value : "";
  }
  const validation = validateMapping(state.mapping);
  if (!validation.ok) {
    setStatus("mapping-status", t("analytics.missingMapping", { fields: validation.missing.join(", ") }), "error");
    return false;
  }
  try {
    let rowsToClean = state.rawRows;
    let mixedInfo = null;
    const det = detectFileCurrency(state.fields, state.rawRows, state.mapping);
    if (det.mixed && det.column) {
      const rate = getRate("KZT");
      if (rate > 0) {
        const conv = convertMixedCurrencyRows(state.rawRows, det.column, state.fileCurrency, rate);
        rowsToClean = conv.rows;
        mixedInfo = { converted: conv.converted, dominant: state.fileCurrency, rate };
      } else {
        mixedInfo = { converted: 0, dominant: state.fileCurrency, rate: 0, missingRate: true };
      }
    }
    const { rows, report } = cleanAndNormalize(rowsToClean, state.mapping);
    report.fileCurrency = state.fileCurrency;
    report.mixedCurrency = mixedInfo;
    report.encoding = state.encoding;
    state.cleanedRows = rows;
    state.report = report;
    state.filteredRows = [...rows];
    setDataCurrency(state.fileCurrency);
    const rowsN = rows.length.toLocaleString(getLang() === "ru" ? "ru-RU" : "en-US");
    setStatus("mapping-status", t("analytics.analysisReady", { rows: rowsN }), "success");
    el("dataset-label").textContent = `${t("analytics.currentDatasetPrefix")} ${datasetLabel()} · ${rowsN} ${t("analytics.cleanedRowsSuffix")}.`;
    renderCleaningReport(report);
    populateFilterOptions(rows);
    syncTableFiltersToGlobal();
    updateAll();
    persistRows(rows);
    updateAnalysisStatus();
  } catch (err) {
    setStatus("mapping-status", err.message || t("analytics.analyzeError"), "error");
    return false;
  }
  if (persist && !state.isDemo && state.rawCsvText) void persistCurrentDataset();
  return true;
}

async function persistCurrentDataset() {
  const result = await saveDataset({
    fileName: state.fileName,
    rowCount: state.rawRows.length,
    csvText: state.rawCsvText,
    mapping: state.mapping,
    filters: currentFilters(),
    fileCurrency: state.fileCurrency
  });
  if (!result.ok) { showStorageError(); return; }
  updateRestoreStatus(result.record);
}

function renderCleaningReport(report) {
  if (!report) return;
  const loc = getLang() === "ru" ? "ru-RU" : "en-US";
  const missingEntries = Object.entries(report.missing || {}).filter(([, v]) => v > 0);
  const missingText = missingEntries.length ? missingEntries.map(([k, v]) => `${k}: ${Number(v).toLocaleString(loc)}`).join(", ") : t("analytics.noMissing");
  const mixed = report.mixedCurrency;
  let mixedLine = "";
  if (mixed && mixed.missingRate) {
    mixedLine = `<p class="small mb-1"><strong>${esc(t("analytics.mixedCurrencyLabel"))}:</strong> ${esc(t("analytics.mixedCurrencyNoRate"))}</p>`;
  } else if (mixed && mixed.converted > 0) {
    mixedLine = `<p class="small mb-1"><strong>${esc(t("analytics.mixedCurrencyLabel"))}:</strong> ${esc(t("analytics.mixedCurrencyConverted", { count: mixed.converted.toLocaleString(loc), currency: mixed.dominant }))}</p>`;
  }
  const encLine = report.encoding && report.encoding !== "UTF-8"
    ? `<p class="small mb-1"><strong>${esc(t("analytics.encodingLabel"))}:</strong> ${esc(t("analytics.encodingConverted", { encoding: report.encoding }))}</p>` : "";
  el("cleaning-report").innerHTML = `
    <div class="kpi-grid" style="margin-bottom:1rem">
      <div class="kpi-card"><div class="kpi-label">${esc(t("analytics.inputRows"))}</div><div class="kpi-value mono-num">${report.inputRows.toLocaleString(loc)}</div><p class="kpi-note">${esc(t("analytics.inputRowsNote"))}</p></div>
      <div class="kpi-card"><div class="kpi-label">${esc(t("analytics.cleanedRows"))}</div><div class="kpi-value mono-num">${report.outputRows.toLocaleString(loc)}</div><p class="kpi-note">${esc(t("analytics.cleanedRowsNote"))}</p></div>
      <div class="kpi-card"><div class="kpi-label">${esc(t("analytics.dupesRemoved"))}</div><div class="kpi-value mono-num">${report.removedDuplicates.toLocaleString(loc)}</div><p class="kpi-note">${esc(t("analytics.dupesRemovedNote"))}</p></div>
      <div class="kpi-card"><div class="kpi-label">${esc(t("analytics.revenueComputed"))}</div><div class="kpi-value mono-num">${report.computedRevenue.toLocaleString(loc)}</div><p class="kpi-note">${esc(t("analytics.revenueComputedNote"))}</p></div>
    </div>
    ${mixedLine}${encLine}
    <p class="small mb-1"><strong>${esc(t("analytics.trimmedFields"))}:</strong> ${report.trimmedFields.toLocaleString(loc)}. <strong>${esc(t("analytics.invalidDates"))}:</strong> ${report.invalidDates.toLocaleString(loc)}. <strong>${esc(t("analytics.invalidNumbers"))}:</strong> ${report.invalidNumbers.toLocaleString(loc)}.</p>
    <p class="small mb-0"><strong>${esc(t("analytics.missingValues"))}:</strong> ${esc(missingText)}</p>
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
  fillSelect("filter-category", opts.categories, t("analytics.allCategories"));
  fillSelect("filter-region", opts.regions, t("analytics.allRegions"));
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
  const growthValue = k.growth === null ? t("common.noData") : `${k.growth > 0 ? "+" : ""}${formatPercent(k.growth)}`;
  const growthNote = localizeGrowthNote(k.growthNote);
  const cards = [
    { label: t("analytics.kpiRevenue"), value: formatCurrency(k.revenue), note: t("analytics.kpiRevenueNote") },
    { label: t("analytics.kpiProfit"), value: formatCurrency(k.profit), note: t("analytics.kpiProfitNote") },
    { label: t("analytics.kpiMargin"), value: formatPercent(k.margin), note: t("analytics.kpiMarginNote") },
    { label: t("analytics.kpiOrders"), value: formatNumber(k.orders), note: t("analytics.kpiOrdersNote") },
    { label: t("analytics.kpiAov"), value: formatCurrencyPrecise(k.avgOrder), note: t("analytics.kpiAovNote") },
    { label: t("analytics.kpiUnits"), value: formatNumber(k.units), note: t("analytics.kpiUnitsNote") },
    { label: t("analytics.kpiGrowth"), value: growthValue, note: growthNote, negative: k.growth !== null && k.growth < 0 },
    { label: t("analytics.kpiCustomers"), value: formatNumber(k.customers), note: t("analytics.kpiCustomersNote") }
  ];
  el("kpi-grid").innerHTML = cards.map((c) => `
    <div class="kpi-card">
      <div class="kpi-label">${esc(c.label)}</div>
      <div class="kpi-value mono-num${c.negative ? " negative" : ""}">${esc(c.value)}</div>
      <p class="kpi-note">${esc(c.note)}</p>
    </div>`).join("");
}

function localizeGrowthNote(note) {
  if (!note) return "";
  if (getLang() !== "ru") return note;
  // translate known English notes from data.js
  if (note.includes("needs at least two months")) return "Для расчёта темпа роста по месяцам нужно как минимум два месяца данных с датами.";
  const mVs = note.match(/^Revenue in (.+) versus (.+), month-over-month\.$/);
  if (mVs) return `Выручка за ${mVs[1]} по сравнению с ${mVs[2]}, месяц к месяцу.`;
  const mNo = note.match(/^No revenue was recorded in (.+) for comparison\.$/);
  if (mNo) return `В ${mNo[1]} выручка не зафиксирована, сравнение невозможно.`;
  return note;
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
  msg.textContent = result.reason || t("charts.noData");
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
  if (!insights.length) { list.innerHTML = `<li class="text-muted">${esc(t("analytics.noFindings"))}</li>`; return; }
  list.innerHTML = insights.map((i) => `<li><strong>${esc(i.title)}.</strong> ${i.text}</li>`).join("");
}

function setupAgent() {
  const log = el("agent-log");
  const form = el("agent-form");
  const input = el("agent-input");
  const suggestions = el("agent-suggestions");
  const rowsFn = () => state.filteredRows.length ? state.filteredRows : state.cleanedRows;
  const labelFn = () => datasetLabel();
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

  add("bot", t("chat.greeting"), t("chat.mode"));

  async function handle(raw) {
    if (busy) return;
    const q = String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, CHAT_LIMITS.MAX_INPUT_CHARS);
    if (!q) { add("bot", t("chat.empty"), t("chat.mode")); return; }
    if (q.toLowerCase() === lastQuestion) { add("bot", t("chat.repeated"), t("chat.mode")); return; }
    lastQuestion = q.toLowerCase();
    input.value = "";
    updateCounter();
    add("user", q);
    busy = true;
    const pending = add("bot", t("chat.analyzing"), t("chat.mode"));
    try {
      const res = await askSalesBot(q, rowsFn(), labelFn(), history, agent);
      setMsg(pending, res.text, t("chat.mode"));
      renderAgentChart(res.chart_id, pending);
      history.push({ role: "user", content: q }, { role: "assistant", content: res.text });
      if (history.length > CHAT_LIMITS.MAX_HISTORY_MESSAGES) history.splice(0, history.length - CHAT_LIMITS.MAX_HISTORY_MESSAGES);
    } catch {
      setMsg(pending, t("chat.unavailable"), t("chat.mode"));
    } finally { busy = false; log.scrollTop = log.scrollHeight; }
  }

  form.addEventListener("submit", async (e) => { e.preventDefault(); await handle(input.value); });
  suggestions.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-question], [data-i18n-question]");
    if (!btn) return;
    const qKey = btn.getAttribute("data-i18n-question");
    await handle(qKey ? t(qKey) : (btn.getAttribute("data-question") || ""));
  });
  subscribeLang(() => { updateCounter(); });
}

async function askSalesBot(question, rows, label, history, agent) {
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question,
        lang: getLang(),
        displayCurrency: getDisplayCurrency(),
        history: history.slice(-CHAT_LIMITS.MAX_HISTORY_MESSAGES),
        salesData: buildSalesSummary(rows, label),
        charts: chartCatalog(),
      }),
    });
    if (res.status === 503) return await agent.ask(question);
    if (res.status === 429) return { text: t("chat.rateLimit"), chart_id: null };
    if (!res.ok) {
      let data = null; try { data = await res.json(); } catch {}
      return { text: String(data?.error || t("chat.unavailable")).slice(0, 300), chart_id: null };
    }
    const data = await res.json();
    return {
      text: String(data?.text || t("chat.noData")).slice(0, 2000),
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
    const compact = (v) => formatCurrencyCompactTick(v);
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

function formatCurrencyCompactTick(v) {
  const n = Number(v);
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  let val = abs;
  let suffix = "";
  if (abs >= 1_000_000_000) { val = abs / 1_000_000_000; suffix = getLang() === "ru" ? " млрд" : "B"; }
  else if (abs >= 1_000_000) { val = abs / 1_000_000; suffix = getLang() === "ru" ? " млн" : "M"; }
  else if (abs >= 1_000) { val = abs / 1_000; suffix = getLang() === "ru" ? " тыс." : "K"; }
  const digits = val >= 100 || suffix === "" ? 0 : 1;
  return sign + val.toFixed(digits).replace(/\.0$/, "") + suffix;
}

async function restoreSavedDataset() {
  const loaded = await loadDataset();
  if (!loaded.ok) { showStorageError(); return; }
  if (loaded.invalid) {
    resetToEmptyState(t("analytics.savedInvalid"));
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
    state.rawCsvText = parsed.rawText || record.csvText;
    state.isDemo = false;
    state.restoredRecord = record;
    state.encoding = parsed.encoding || "UTF-8";
    state.fileCurrency = (record.fileCurrency === "KZT") ? "KZT" : "USD";
    state.fileCurrencySource = "restored";
    setDataCurrency(state.fileCurrency);
    renderMappingForm();
    syncFileCurrencyUI();
    showFileCurrencyNote({ currency: state.fileCurrency });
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
    setStatus("upload-status", t("analytics.restoredStatus", { file: record.fileName }), "success");
    updateAnalysisStatus();
  } catch (err) {
    const cleared = await clearDataset();
    if (!cleared.ok) showStorageError();
    resetToEmptyState(t("analytics.savedInvalid"));
  }
}

function updateRestoreStatus(record) {
  const line = el("restore-line");
  const node = el("restore-status");
  if (!line || !node) return;
  const loc = getLang() === "ru" ? "ru-RU" : "en-US";
  node.textContent = t("analytics.restoredLine", { file: record.fileName, rows: Number(record.rowCount).toLocaleString(loc), date: formatSavedDate(record.savedAt) });
  node.className = "status-line success";
  line.hidden = false;
}

function formatSavedDate(iso) {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleString(getLang() === "ru" ? "ru-RU" : "en-US") : String(iso || "");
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
  el("filter-category").innerHTML = `<option value="">${esc(t("analytics.allCategories"))}</option>`;
  el("filter-region").innerHTML = `<option value="">${esc(t("analytics.allRegions"))}</option>`;
  el("apply-mapping").disabled = true;
  el("dataset-label").textContent = t("analytics.datasetNone");
  setStatus("upload-status", t("analytics.noFile"), "");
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
