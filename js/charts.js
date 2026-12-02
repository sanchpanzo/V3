/**
 * Chart rendering with Chart.js. Charts use a restrained dark-green palette
 * and a warm sand accent for highlights or negative/contrast series.
 */
import { aggregate, aggregateByMonth, movingAverage, topNWithOther, pareto, formatCurrency, formatPercent, monthLabel, getDataCurrency } from "./data.js";
import { getDisplayCurrency, formatMoneyCompact, formatMoney } from "./currency.js";
import { getLang, t } from "./i18n.js";

const PALETTE = {
  greens: ["#14532D", "#1E6B3A", "#2F8555", "#5A9A72", "#8CB79D", "#B7D0C1"],
  sand: "#C49A5A",
  sandSoft: "rgba(196,154,90,0.25)",
  grid: "#DDE5DF",
  text: "#4A5C52",
  dark: "#12201A"
};

const instances = new Map();
let resizeBound = false;

function getChart() { return window.Chart; }
function isNarrow() { return window.matchMedia("(max-width: 480px)").matches; }
function chartFont() { return "'IBM Plex Sans', 'Noto Sans', Roboto, 'Segoe UI', Arial, sans-serif"; }
function compactCurrencyTick(value) { return formatMoneyCompact(value, getDataCurrency()); }
function axisCurrencyLabel() {
  const cur = getDisplayCurrency();
  const suffix = cur === "KZT" ? "(₸)" : "($)";
  return `${t("charts.revenue")} ${suffix}`;
}
function shortLabel(label, max = 12) {
  const s = String(label ?? "");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
function shortMonth(key) {
  const [y, m] = String(key).split("-");
  const names = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return names[(parseInt(m, 10) || 1) - 1] || key;
}

export function destroyChart(id) {
  const c = instances.get(id);
  if (c) { c.destroy(); instances.delete(id); }
}

export function destroyAllCharts() {
  for (const id of [...instances.keys()]) destroyChart(id);
}

function baseOptions() {
  const narrow = isNarrow();
  const tickFont = { family: chartFont(), size: narrow ? 10 : 11 };
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? false : { duration: 450 },
    plugins: {
      legend: { position: "bottom", labels: { color: PALETTE.text, boxWidth: 10, boxHeight: 10, usePointStyle: true, font: { family: chartFont(), size: narrow ? 10 : 12 } } },
      tooltip: {
        backgroundColor: "#12201A",
        titleColor: "#fff",
        bodyColor: "#fff",
        padding: 10,
        cornerRadius: 4,
        titleFont: { family: chartFont(), size: 12 },
        bodyFont: { family: chartFont(), size: 12 }
      }
    },
    scales: {
      x: { ticks: { color: PALETTE.text, font: tickFont, maxTicksLimit: narrow ? 5 : 8, autoSkip: true, maxRotation: narrow ? 35 : 0, minRotation: 0, callback: function(value) { const l = this.getLabelForValue ? this.getLabelForValue(value) : value; return shortLabel(l, narrow ? 10 : 16); } }, grid: { color: "rgba(221,229,223,0.55)" } },
      y: { ticks: { color: PALETTE.text, font: tickFont, maxTicksLimit: narrow ? 5 : 6, callback: (v) => compactCurrencyTick(v) }, grid: { color: PALETTE.grid } }
    }
  };
}

function mountChart(canvasId, config) {
  const Chart = getChart();
  if (!Chart) return null;
  const canvas = document.getElementById(canvasId);
  if (!canvas) return null;
  destroyChart(canvasId);
  const chart = new Chart(canvas, config);
  instances.set(canvasId, chart);
  return chart;
}

// Axis titles keep the visual readable when a chart is separated from its prose.
function withAxisTitle(scale, title) {
  return { ...scale, title: { display: true, text: title, color: PALETTE.text, font: { family: chartFont(), size: 11, weight: "normal" } } };
}

// Every chart has a table alternative so the numbers are available without sight of the canvas.
function fillFallback(id, headers, rows) {
  const host = document.getElementById(`fallback-${id}`);
  if (!host) return;
  if (!rows.length) { host.innerHTML = `<p class="small">${esc(t("charts.noData"))}</p>`; return; }
  const head = `<tr>${headers.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr>`;
  const body = rows.map((r) => `<tr>${r.map((c) => `<td>${esc(String(c))}</td>`).join("")}</tr>`).join("");
  host.innerHTML = `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

function unavailable(reason) { return { ok: false, reason }; }

export function renderRevenueTrend(canvasId, rows) {
  let monthly = aggregateByMonth(rows).filter((m) => m.key !== "Unknown");
  const narrow = isNarrow();
  if (narrow && monthly.length > 6) monthly = monthly.slice(-6);
  const fallbackId = canvasId.replace("chart-", "");
  if (monthly.length < 2) { destroyChart(canvasId); fillFallback(fallbackId, [t("charts.month"), t("charts.revenue"), t("charts.ma3")], []); return unavailable(t("charts.noTrend")); }
  const labels = monthly.map((m) => m.label);
  const values = monthly.map((m) => m.revenue);
  const ma = movingAverage(values, 3);
  fillFallback(fallbackId, [t("charts.month"), t("charts.revenue"), t("charts.ma3")], monthly.map((m, i) => [m.label, formatCurrency(m.revenue), formatCurrency(ma[i])]));
  if (!getChart()) { destroyChart(canvasId); return unavailable(t("charts.noChartJs")); }
  mountChart(canvasId, {
    type: "line",
    data: {
      labels,
      datasets: [
        { label: t("charts.monthlyRevenue"), data: values, borderColor: PALETTE.greens[0], backgroundColor: "rgba(20,83,45,0.08)", fill: true, tension: 0.25, pointRadius: 3 },
        { label: t("charts.ma3"), data: ma, borderColor: PALETTE.sand, backgroundColor: "transparent", borderDash: [6,4], tension: 0.3, pointRadius: 0 }
      ]
    },
    options: {
      ...baseOptions(),
      interaction: { mode: "index", intersect: false },
      scales: {
        x: withAxisTitle(baseOptions().scales.x, t("charts.month")),
        y: withAxisTitle({ ...baseOptions().scales.y, ticks: { ...baseOptions().scales.y.ticks, callback: (v) => compactCurrencyTick(v) } }, axisCurrencyLabel())
      },
      plugins: { ...baseOptions().plugins, tooltip: { ...baseOptions().plugins.tooltip, callbacks: { label: (ctx) => `${ctx.dataset.label}: ${formatCurrency(ctx.parsed.y)}` } } }
    }
  });
  return { ok: true };
}

export function renderCategoryRevenue(canvasId, rows) {
  const agg = aggregate(rows, "category", "revenue").filter((r) => r.key !== "Unknown");
  const fallbackId = canvasId.replace("chart-", "");
  fillFallback(fallbackId, [t("charts.category"), t("charts.revenue")], agg.map((r) => [r.key, formatCurrency(r.revenue)]));
  if (!agg.length) { destroyChart(canvasId); return unavailable(t("charts.noCategory")); }
  if (!getChart()) { destroyChart(canvasId); return unavailable(t("charts.noChartJs")); }
  mountChart(canvasId, {
    type: "bar",
    data: { labels: agg.map((r) => r.key), datasets: [{ label: t("charts.revenue"), data: agg.map((r) => r.revenue), backgroundColor: agg.map((_, i) => PALETTE.greens[i % PALETTE.greens.length]), borderRadius: 3 }] },
    options: {
      ...baseOptions(),
      plugins: { ...baseOptions().plugins, legend: { display: false }, tooltip: { ...baseOptions().plugins.tooltip, callbacks: { label: (ctx) => `${t("charts.revenue")}: ${formatCurrency(ctx.parsed.y)}` } } },
      scales: { x: withAxisTitle(baseOptions().scales.x, t("charts.category")), y: withAxisTitle({ ...baseOptions().scales.y, ticks: { ...baseOptions().scales.y.ticks, callback: (v) => compactCurrencyTick(v) } }, axisCurrencyLabel()) }
    }
  });
  return { ok: true };
}


export function renderTopProductsPareto(canvasId, rows) {
  const topCount = isNarrow() ? 6 : 10;
  const top = topNWithOther(rows, topCount).top;
  const fallbackId = canvasId.replace("chart-", "");
  if (!top.length || !rows.some((r) => r.product)) { destroyChart(canvasId); fillFallback(fallbackId, [t("charts.product"), t("charts.revenue"), t("charts.cumulativeShare")], []); return unavailable(t("charts.noPareto")); }
  const allPareto = pareto(rows);
  const cumMap = new Map(allPareto.map((r) => [r.key, r.cumulative]));
  const cumulative = top.map((r) => (cumMap.get(r.key) || 0) * 100);
  fillFallback(fallbackId, [t("charts.product"), t("charts.revenue"), t("charts.cumulativeShare")], top.map((r, i) => [r.key, formatCurrency(r.revenue), `${cumulative[i].toFixed(1)}%`]));
  if (!getChart()) { destroyChart(canvasId); return unavailable(t("charts.noChartJs")); }
  mountChart(canvasId, {
    data: {
      labels: top.map((r) => r.key),
      datasets: [
        { type: "bar", label: t("charts.revenue"), data: top.map((r) => r.revenue), backgroundColor: PALETTE.greens[1], borderRadius: 3, yAxisID: "y" },
        { type: "line", label: t("charts.cumulativeShare"), data: cumulative, borderColor: PALETTE.sand, backgroundColor: PALETTE.sand, yAxisID: "y1", tension: 0.25, pointRadius: 3 }
      ]
    },
    options: {
      ...baseOptions(),
      interaction: { mode: "index", intersect: false },
      scales: {
        x: withAxisTitle(baseOptions().scales.x, t("charts.product")),
        y: withAxisTitle({ ...baseOptions().scales.y, position: "left", ticks: { ...baseOptions().scales.y.ticks, callback: (v) => compactCurrencyTick(v) } }, axisCurrencyLabel()),
        y1: withAxisTitle({ position: "right", min: 0, max: 100, grid: { drawOnChartArea: false }, ticks: { color: PALETTE.text, callback: (v) => v + "%" } }, t("charts.cumulativeShare"))
      },
      plugins: { ...baseOptions().plugins, tooltip: { ...baseOptions().plugins.tooltip, callbacks: { label: (ctx) => ctx.dataset.yAxisID === "y1" ? `${ctx.dataset.label}: ${ctx.parsed.y.toFixed(1)}%` : `${ctx.dataset.label}: ${formatCurrency(ctx.parsed.y)}` } } }
    }
  });
  return { ok: true };
}

export function renderRegionRevenue(canvasId, rows) {
  const agg = aggregate(rows, "region", "revenue").filter((r) => r.key !== "Unknown");
  const fallbackId = canvasId.replace("chart-", "");
  fillFallback(fallbackId, [t("charts.region"), t("charts.revenue")], agg.map((r) => [r.key, formatCurrency(r.revenue)]));
  if (!agg.length) { destroyChart(canvasId); return unavailable(t("charts.noRegion")); }
  if (!getChart()) { destroyChart(canvasId); return unavailable(t("charts.noChartJs")); }
  mountChart(canvasId, {
    type: "bar",
    data: { labels: agg.map((r) => r.key), datasets: [{ label: t("charts.revenue"), data: agg.map((r) => r.revenue), backgroundColor: PALETTE.greens[2], borderRadius: 3 }] },
    options: {
      ...baseOptions(),
      indexAxis: "y",
      plugins: { ...baseOptions().plugins, legend: { display: false }, tooltip: { ...baseOptions().plugins.tooltip, callbacks: { label: (ctx) => `${t("charts.revenue")}: ${formatCurrency(ctx.parsed.x)}` } } },
      scales: { x: withAxisTitle({ ...baseOptions().scales.x, ticks: { ...baseOptions().scales.x.ticks, callback: (v) => compactCurrencyTick(v) } }, axisCurrencyLabel()), y: withAxisTitle(baseOptions().scales.y, t("charts.region")) }
    }
  });
  return { ok: true };
}

export function renderChannelSales(canvasId, rows) {
  const agg = aggregate(rows, "channel", "revenue").filter((r) => r.key !== "Unknown");
  const fallbackId = canvasId.replace("chart-", "");
  const channelTotal = agg.reduce((a, r) => a + r.revenue, 0) || 1;
  fillFallback(fallbackId, [t("charts.channel"), t("charts.revenue"), t("charts.share")], agg.map((r) => [r.key, formatCurrency(r.revenue), formatPercent(r.revenue / channelTotal)]));
  if (!agg.length) { destroyChart(canvasId); return unavailable(t("charts.noChannel")); }
  if (!getChart()) { destroyChart(canvasId); return unavailable(t("charts.noChartJs")); }
  mountChart(canvasId, {
    type: "doughnut",
    data: { labels: agg.map((r) => r.key), datasets: [{ data: agg.map((r) => r.revenue), backgroundColor: [PALETTE.greens[0], PALETTE.greens[2], PALETTE.sand, PALETTE.greens[4], PALETTE.greens[5]], borderWidth: 0 }] },
    options: {
      responsive: true, maintainAspectRatio: false,
      animation: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? false : { duration: 450 },
      plugins: { legend: { position: "bottom", labels: { color: PALETTE.text, boxWidth: 12, usePointStyle: true } }, tooltip: { ...baseOptions().plugins.tooltip, callbacks: { label: (ctx) => `${ctx.label}: ${formatCurrency(ctx.parsed)} (${formatPercent(ctx.parsed / (agg.reduce((a,r)=>a+r.revenue,0)||1))})` } } }
    }
  });
  return { ok: true };
}

export function renderMarginByCategory(canvasId, rows) {
  const agg = aggregate(rows, "category", "revenue").filter((r) => r.key !== "Unknown");
  const fallbackId = canvasId.replace("chart-", "");
  const hasCost = rows.some((r) => Number(r.cost) !== 0);
  if (!agg.length || !hasCost) { destroyChart(canvasId); fillFallback(fallbackId, [t("charts.category"), t("charts.profitMargin")], []); return unavailable(t("charts.noMargin")); }
  const margins = agg.map((r) => r.revenue ? (r.profit / r.revenue) * 100 : 0);
  fillFallback(fallbackId, [t("charts.category"), t("charts.revenue"), getLang() === "ru" ? "Прибыль" : "Profit", t("charts.profitMargin")], agg.map((r, i) => [r.key, formatCurrency(r.revenue), formatCurrency(r.profit), `${margins[i].toFixed(1)}%`]));
  if (!getChart()) { destroyChart(canvasId); return unavailable(t("charts.noChartJs")); }
  mountChart(canvasId, {
    type: "bar",
    data: { labels: agg.map((r) => r.key), datasets: [{ label: t("charts.profitMargin"), data: margins, backgroundColor: margins.map((m) => m < 20 ? PALETTE.sand : PALETTE.greens[1]), borderRadius: 3 }] },
    options: {
      ...baseOptions(),
      plugins: { ...baseOptions().plugins, legend: { display: false }, tooltip: { ...baseOptions().plugins.tooltip, callbacks: { label: (ctx) => `${t("charts.profitMargin")}: ${ctx.parsed.y.toFixed(1)}%` } } },
      scales: { x: withAxisTitle(baseOptions().scales.x, t("charts.category")), y: withAxisTitle({ ...baseOptions().scales.y, ticks: { ...baseOptions().scales.y.ticks, callback: (v) => v + "%" } }, t("charts.profitMargin") + " (%)") }
    }
  });
  return { ok: true };
}

export function renderHeatmap(containerId, rows) {
  const container = document.getElementById(containerId);
  if (!container) return { ok: false, reason: "Heatmap container not found." };
  const hasDate = rows.some((r) => r.date);
  const hasCategory = rows.some((r) => r.category);
  if (!hasDate || !hasCategory) { container.innerHTML = ""; return { ok: false, reason: t("charts.noHeatmap") }; }
  const months = aggregateByMonth(rows).filter((m) => m.key !== "Unknown").map((m) => m.key);
  const categories = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort();
  if (months.length < 2 || !categories.length) { container.innerHTML = ""; return { ok: false, reason: t("charts.noHeatmapData") }; }
  const matrix = new Map();
  let max = 0;
  for (const r of rows) {
    const mk = r.date ? `${r.date.getUTCFullYear()}-${String(r.date.getUTCMonth()+1).padStart(2,"0")}` : null;
    if (!mk || !r.category) continue;
    const key = mk + "||" + r.category;
    const val = (matrix.get(key) || 0) + (Number(r.revenue) || 0);
    matrix.set(key, val);
    if (val > max) max = val;
  }
  const narrow = isNarrow();
  const cols = months.slice(narrow ? -6 : -12);
  let html = `<div class="table-wrap heatmap-wrap"><table class="data-table heatmap-table${narrow ? " compact" : ""}"><thead><tr><th>${esc(t("charts.category"))}</th>`;
  for (const m of cols) html += `<th>${esc(narrow ? shortMonth(m) : monthLabel(m))}</th>`;
  html += '</tr></thead><tbody>';
  for (const cat of categories) {
    html += `<tr><th scope="row">${esc(narrow ? shortLabel(cat, 8) : cat)}</th>`;
    for (const m of cols) {
      const v = matrix.get(m + "||" + cat) || 0;
      const ratio = max ? v / max : 0;
      const bg = heatColor(ratio);
      const fg = ratio > 0.55 ? "#fff" : "#12201A";
      const val = v ? (narrow ? formatMoneyCompact(v, getDataCurrency()) : formatCurrency(v)) : t("charts.na");
      html += `<td class="num" style="background:${bg};color:${fg}">${esc(val)}</td>`;
    }
    html += '</tr>';
  }
  html += '</tbody></table></div>';
  html += `<p class="chart-meta" style="margin-top:0.75rem;margin-bottom:0">${esc(t("charts.heatmapMeta"))}</p>`;
  container.innerHTML = html;
  return { ok: true };
}

function heatColor(ratio) {
  if (ratio <= 0) return "#F6F8F6";
  // interpolate white -> dark green
  const r = Math.round(246 - (246 - 20) * ratio);
  const g = Math.round(248 - (248 - 83) * ratio);
  const b = Math.round(246 - (246 - 45) * ratio);
  return `rgb(${r},${g},${b})`;
}

function esc(s) { return String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
