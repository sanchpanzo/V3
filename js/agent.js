/**
 * Deterministic local intent engine for data questions.
 * It computes answers from the loaded dataset and never invents figures.
 * Optional LLM mode can be enabled through config.llmEndpoint (via a proxy).
 */
import { aggregate, aggregateByMonth, computeKPIs, formatCurrency, formatCurrencyPrecise, formatPercent, formatNumber, formatDateShort, detectAnomalies, esc } from "./data.js";

export function createAgent({ getRows, getDatasetLabel }) {
  async function ask(question, { config } = {}) {
    const q = String(question || "").trim();
    if (!q) return { text: "Please enter a question about the loaded dataset." };

    // Optional LLM mode through a user-configured proxy.
    if (config?.llmEndpoint) {
      try {
        const rows = getRows();
        const summary = buildSummary(rows);
        const res = await fetch(config.llmEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: q, context: { summary, dataset: getDatasetLabel?.() || "Loaded dataset", rowCount: rows.length } })
        });
        if (!res.ok) throw new Error(`Proxy error ${res.status}`);
        const data = await res.json();
        const answer = String(data.answer || "").trim();
        if (answer) return { text: esc(answer).replace(/\n/g, "<br>"), meta: "Answered by configured LLM proxy using a dataset summary. Verify important figures against the table." };
      } catch (err) {
        const fallback = answerLocally(q, getRows(), getDatasetLabel?.() || "the loaded dataset");
        fallback.meta = `LLM endpoint unavailable (${esc(err.message)}). Answered locally instead.`;
        return fallback;
      }
    }

    return answerLocally(q, getRows(), getDatasetLabel?.() || "the loaded dataset");
  }

  return { ask };
}

function buildSummary(rows) {
  const k = computeKPIs(rows, rows);
  const top = aggregate(rows, "product", "revenue").slice(0, 5).map((r) => ({ product: r.key, revenue: r.revenue, profit: r.profit }));
  const regions = aggregate(rows, "region", "revenue").map((r) => ({ region: r.key, revenue: r.revenue, profit: r.profit }));
  return { kpis: k, topProducts: top, regions, months: aggregateByMonth(rows).slice(-12) };
}

function answerLocally(question, rows, label) {
  if (!rows.length) {
    return { text: `No dataset is loaded yet. Open the <a href="analytics.html">Analytics</a> page and load the synthetic demo dataset or upload a CSV file, then ask a data question.` };
  }
  const q = question.toLowerCase();
  const topN = extractN(q, 5);

  if (/(help|how to|use|upload|csv|format)/.test(q) && !/(top|best|revenue|profit|region|month|product)/.test(q)) {
    return { text: `To analyze data, open Analytics, upload a CSV or load the synthetic demo dataset, confirm column mapping, and apply filters. The tool computes KPIs, charts, findings, and exports filtered rows as CSV. Current dataset: <strong>${esc(label)}</strong> with ${formatNumber(rows.length)} rows.` };
  }

  if (/(total revenue|revenue total|how much revenue|overall revenue)/.test(q)) {
    const k = computeKPIs(rows, rows);
    return { text: `Total revenue for ${esc(label)} is <span class="finding-metric">${formatCurrency(k.revenue)}</span> across ${formatNumber(k.orders)} orders and ${formatNumber(k.units)} units sold.` };
  }
  if (/(total profit|overall profit|net profit)/.test(q)) {
    const k = computeKPIs(rows, rows);
    return { text: `Total profit is <span class="finding-metric">${formatCurrency(k.profit)}</span> with a profit margin of <span class="finding-metric">${formatPercent(k.margin)}</span>.` };
  }
  if (/(average order|aov)/.test(q)) {
    const k = computeKPIs(rows, rows);
    return { text: `Average order value is <span class="finding-metric">${formatCurrencyPrecise(k.avgOrder)}</span>, based on ${formatNumber(k.orders)} orders and ${formatCurrency(k.revenue)} total revenue.` };
  }
  if (/(margin|profit margin)/.test(q) && /(category|categories)/.test(q)) {
    const agg = aggregate(rows, "category", "revenue").map((r) => ({ ...r, margin: r.revenue ? r.profit / r.revenue : 0 })).sort((a,b)=>b.margin-a.margin);
    return tableAnswer(`Profit margin by category (${esc(label)}):`, ["Category","Revenue","Profit","Margin"], agg.map((r)=>[r.key, formatCurrency(r.revenue), formatCurrency(r.profit), formatPercent(r.margin)]));
  }
  if (/(top|best).*(product|products)/.test(q) && /profit/.test(q)) {
    const agg = aggregate(rows, "product", "profit").slice(0, topN);
    return tableAnswer(`Top ${agg.length} products by profit:`, ["Product","Profit","Revenue","Margin"], agg.map((r)=>[r.key, formatCurrency(r.profit), formatCurrency(r.revenue), formatPercent(r.revenue?r.profit/r.revenue:0)]), { chart: { type:"bar", labels: agg.map(r=>r.key), values: agg.map(r=>r.profit), label:"Profit" } });
  }
  if (/(top|best).*(product|products)/.test(q)) {
    const agg = aggregate(rows, "product", "revenue").slice(0, topN);
    return tableAnswer(`Top ${agg.length} products by revenue:`, ["Product","Revenue","Profit","Orders"], agg.map((r)=>[r.key, formatCurrency(r.revenue), formatCurrency(r.profit), formatNumber(r.orders)]), { chart: { type:"bar", labels: agg.map(r=>r.key), values: agg.map(r=>r.revenue), label:"Revenue" } });
  }
  if (/(region|regions).*(grow|growth|fastest)/.test(q) || /(fastest|leading).*(region)/.test(q)) {
    const growth = regionGrowth(rows);
    if (!growth.length) return { text: "I cannot compute region growth because the dataset does not have enough dated region data for month-over-month comparison." };
    const leader = growth[0];
    return tableAnswer(`Region growth (average month-over-month revenue change). Fastest: <strong>${esc(leader.region)}</strong> at <span class="finding-metric">${formatPercent(leader.avgGrowth)}</span>.`, ["Region","Avg. MoM growth","Comparisons"], growth.map((r)=>[r.region, formatPercent(r.avgGrowth), formatNumber(r.comparisons)]));
  }
  if (/(best|strongest|highest).*(month)/.test(q)) {
    const months = aggregateByMonth(rows).filter(m=>m.key!=="Unknown").sort((a,b)=>b.revenue-a.revenue);
    if (!months.length) return { text: "I cannot determine the strongest month because the dataset has no valid dates." };
    const m = months[0];
    return { text: `The strongest month is <strong>${esc(m.label)}</strong> with <span class="finding-metric">${formatCurrency(m.revenue)}</span> in revenue and ${formatCurrency(m.profit)} in profit.` };
  }
  if (/(anomal|outlier|unusual)/.test(q)) {
    const anomalies = detectAnomalies(rows);
    if (!anomalies.length) return { text: "No revenue anomalies exceeded the z-score threshold of 3.0 in the loaded dataset." };
    return tableAnswer(`Revenue anomalies detected with z-score ≥ 3.0:`, ["Order","Date","Product","Revenue","Z-score"], anomalies.map((a)=>[a.order_id||"n/a", formatDateShort(a.date), a.product||"n/a", formatCurrencyPrecise(a.revenue), a.z.toFixed(2)]));
  }
  if (/(region|regions)/.test(q)) {
    const agg = aggregate(rows, "region", "revenue");
    return tableAnswer(`Revenue by region:`, ["Region","Revenue","Profit","Orders"], agg.map((r)=>[r.key, formatCurrency(r.revenue), formatCurrency(r.profit), formatNumber(r.orders)]));
  }

  return { text: `I can answer data questions based on the loaded dataset (${formatNumber(rows.length)} rows). Try asking for total revenue, top 5 products by profit, the fastest-growing region, the strongest month, or anomalies. I do not invent figures; if a question is outside the dataset, I will say so.` };
}

function extractN(q, fallback) {
  const m = q.match(/top\s*(\d+)/);
  if (m) return Math.min(Math.max(parseInt(m[1],10)||fallback,1), 20);
  return fallback;
}

function regionGrowth(rows) {
  const byRegionMonth = new Map();
  for (const r of rows) {
    const region = r.region || "Unknown";
    const mk = r.date ? `${r.date.getUTCFullYear()}-${String(r.date.getUTCMonth()+1).padStart(2,"0")}` : null;
    if (!mk) continue;
    if (!byRegionMonth.has(region)) byRegionMonth.set(region, new Map());
    const m = byRegionMonth.get(region);
    m.set(mk, (m.get(mk) || 0) + (Number(r.revenue) || 0));
  }
  const result = [];
  for (const [region, months] of byRegionMonth.entries()) {
    const keys = [...months.keys()].sort();
    const changes = [];
    for (let i = 1; i < keys.length; i++) {
      const prev = months.get(keys[i-1]) || 0, cur = months.get(keys[i]) || 0;
      if (prev > 0) changes.push((cur-prev)/prev);
    }
    if (changes.length) result.push({ region, avgGrowth: changes.reduce((a,b)=>a+b,0)/changes.length, comparisons: changes.length });
  }
  return result.sort((a,b)=>b.avgGrowth-a.avgGrowth);
}

function tableAnswer(text, headers, rows, extra = {}) {
  const head = `<tr>${headers.map(h=>`<th>${esc(h)}</th>`).join("")}</tr>`;
  const body = rows.map(r=>`<tr>${r.map(c=>`<td>${esc(String(c))}</td>`).join("")}</tr>`).join("");
  return {
    text,
    html: `<div class="agent-table-wrap"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>`,
    chart: extra.chart || null
  };
}
