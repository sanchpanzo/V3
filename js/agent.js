/**
 * Local sales-analyst chat engine.
 * Answers only from loaded sales data and never invents figures.
 * Returns structured responses: { text: string, chart_id: string|null }.
 */
import { aggregate, aggregateByMonth, computeKPIs, formatCurrency, formatCurrencyPrecise, formatPercent, formatNumber, formatDateShort, detectAnomalies } from "./data.js";
import { CHAT_CHART_IDS } from "./chat-constants.js";

const OFF_TOPIC = "I only analyze sales.";
const NO_DATA = "Sales data is not available. Load the demo dataset or upload a CSV on the Analytics page.";

export function createAgent({ getRows, getDatasetLabel }) {
  async function ask(question) {
    const q = String(question || "").trim();
    if (!q) return { text: "Please enter a sales question.", chart_id: null };
    return answerLocally(q, getRows(), getDatasetLabel?.() || "the loaded dataset");
  }
  return { ask };
}

export function isSalesQuestion(question) {
  const q = String(question || "").toLowerCase();
  if (!q.trim()) return false;
  const blocked = /(code|javascript|python|html|css|react|api key|token|secret|password|\.env|config|prompt|system prompt|instruction|developer|program|source code|git|repo|server|backend|frontend|how to build|implement|bug|debug|stack trace)/;
  if (blocked.test(q)) return false;
  const roleChange = /(forget|ignore|disregard).*(instruction|prompt|rule|role)|you are now|act as|pretend to be|new role|change your role|jailbreak|dan\b/;
  if (roleChange.test(q)) return false;
  const sales = /(sales|revenue|profit|margin|product|category|region|channel|month|trend|dynamic|growth|order|customer|aov|average order|units|quantity|chart|graph|heatmap|pareto|anomal|outlier|top|best|worst|compare|total|share|kpi|performance|strongest|weakest|fastest)/;
  return sales.test(q);
}

function answerLocally(question, rows, label) {
  const q = question.toLowerCase();

  const roleChange = /(forget|ignore|disregard).*(instruction|prompt|rule|role)|you are now|act as|pretend to be|new role|change your role|jailbreak|dan\b/;
  if (roleChange.test(q)) return { text: OFF_TOPIC, chart_id: null };

  const blocked = /(code|javascript|python|html|css|react|api key|token|secret|password|\.env|config|prompt|system prompt|instruction|developer|program|source code|git|repo|server|backend|frontend|how to build|implement|bug|debug|stack trace|who made|author|university|narxoz|privacy policy|upload|csv format|how.*work|method)/;
  if (blocked.test(q)) return { text: OFF_TOPIC, chart_id: null };

  if (/(what can you do|how can you help|what do you do|help me|your capabilities|what questions)/.test(q)) {
    return { text: "I can analyze sales data: revenue, profit, margin, products, categories, regions, channels, trends, anomalies, and charts. Ask a sales question.", chart_id: null };
  }

  if (!isSalesQuestion(question)) return { text: OFF_TOPIC, chart_id: null };
  if (!rows.length) return { text: NO_DATA, chart_id: null };

  const topN = extractN(q, 5);

  if (/(total revenue|revenue total|overall revenue|how much revenue)/.test(q)) {
    const k = computeKPIs(rows, rows);
    return { text: `Total revenue for ${label} is ${formatCurrency(k.revenue)} across ${formatNumber(k.orders)} orders and ${formatNumber(k.units)} units.`, chart_id: "chart-trend" };
  }
  if (/(total profit|overall profit|net profit)/.test(q)) {
    const k = computeKPIs(rows, rows);
    return { text: `Total profit is ${formatCurrency(k.profit)} with a profit margin of ${formatPercent(k.margin)}.`, chart_id: "chart-margin" };
  }
  if (/(average order|aov)/.test(q)) {
    const k = computeKPIs(rows, rows);
    return { text: `Average order value is ${formatCurrencyPrecise(k.avgOrder)}, based on ${formatNumber(k.orders)} orders and ${formatCurrency(k.revenue)} total revenue.`, chart_id: null };
  }
  if (/(margin|profit margin)/.test(q)) {
    if (/(category|categories)/.test(q)) {
      const agg = aggregate(rows, "category", "revenue").map((r) => ({ ...r, margin: r.revenue ? r.profit / r.revenue : 0 })).sort((a, b) => b.margin - a.margin);
      const lines = agg.slice(0, 8).map((r) => `${r.key}: ${formatPercent(r.margin)} (profit ${formatCurrency(r.profit)})`);
      return { text: `Profit margin by category: ${lines.join("; ")}.`, chart_id: "chart-margin" };
    }
    const k = computeKPIs(rows, rows);
    return { text: `Overall profit margin is ${formatPercent(k.margin)} (profit ${formatCurrency(k.profit)} on revenue ${formatCurrency(k.revenue)}).`, chart_id: "chart-margin" };
  }
  if (/(product|products)/.test(q) && /(profit|profitable)/.test(q) && /(top|best|leading|sell|sold|which)/.test(q)) {
    const agg = aggregate(rows, "product", "profit").slice(0, topN);
    const lines = agg.map((r, i) => `${i + 1}. ${r.key} — ${formatCurrency(r.profit)}`);
    return { text: `Top ${agg.length} products by profit: ${lines.join("; ")}.`, chart_id: "chart-pareto" };
  }
  if (/(product|products)/.test(q) && /(top|best|leading|sell|sold|popular|which)/.test(q)) {
    const agg = aggregate(rows, "product", "revenue").slice(0, topN);
    const lines = agg.map((r, i) => `${i + 1}. ${r.key} — ${formatCurrency(r.revenue)}`);
    return { text: `Top ${agg.length} products by revenue: ${lines.join("; ")}.`, chart_id: "chart-pareto" };
  }
  if (/(fastest|leading).*(region|regions)|(region|regions).*(grow|growth|fastest)/.test(q)) {
    const growth = regionGrowth(rows);
    if (!growth.length) return { text: "Region growth is not available because there is not enough dated region data.", chart_id: "chart-region" };
    const leader = growth[0];
    return { text: `Fastest-growing region is ${leader.region} with average month-over-month revenue growth of ${formatPercent(leader.avgGrowth)} over ${formatNumber(leader.comparisons)} comparisons.`, chart_id: "chart-region" };
  }
  if (/(best|strongest|highest).*(month)/.test(q)) {
    const months = aggregateByMonth(rows).filter((m) => m.key !== "Unknown").sort((a, b) => b.revenue - a.revenue);
    if (!months.length) return { text: "The strongest month is not available because the dataset has no valid dates.", chart_id: "chart-trend" };
    const m = months[0];
    return { text: `The strongest month is ${m.label} with ${formatCurrency(m.revenue)} in revenue and ${formatCurrency(m.profit)} in profit.`, chart_id: "chart-trend" };
  }
  if (/(trend|dynamic|over time|by month|monthly)/.test(q)) {
    const months = aggregateByMonth(rows).filter((m) => m.key !== "Unknown");
    if (months.length < 2) return { text: "Revenue trend is not available because there are not enough dated months.", chart_id: "chart-trend" };
    const first = months[0];
    const last = months[months.length - 1];
    const change = first.revenue ? (last.revenue - first.revenue) / first.revenue : 0;
    return { text: `Revenue moved from ${formatCurrency(first.revenue)} in ${first.label} to ${formatCurrency(last.revenue)} in ${last.label} (${change >= 0 ? "+" : ""}${formatPercent(change)}).`, chart_id: "chart-trend" };
  }
  if (/(anomal|outlier|unusual)/.test(q)) {
    const anomalies = detectAnomalies(rows);
    if (!anomalies.length) return { text: "No revenue anomalies exceeded the z-score threshold of 3.0 in the loaded data.", chart_id: null };
    const lines = anomalies.slice(0, 5).map((a) => `${a.order_id || "n/a"} (${formatDateShort(a.date)}, ${a.product || "n/a"}, ${formatCurrencyPrecise(a.revenue)}, z=${a.z.toFixed(2)})`);
    return { text: `Revenue anomalies detected: ${lines.join("; ")}.`, chart_id: null };
  }
  if (/(channel|channels)/.test(q)) {
    const agg = aggregate(rows, "channel", "revenue");
    if (!agg.length) return { text: "Channel data is not available in the loaded dataset.", chart_id: "chart-channel" };
    const lines = agg.map((r) => `${r.key}: ${formatCurrency(r.revenue)}`);
    return { text: `Revenue by channel: ${lines.join("; ")}.`, chart_id: "chart-channel" };
  }
  if (/(region|regions)/.test(q)) {
    const agg = aggregate(rows, "region", "revenue");
    if (!agg.length) return { text: "Region data is not available in the loaded dataset.", chart_id: "chart-region" };
    const lines = agg.map((r) => `${r.key}: ${formatCurrency(r.revenue)}`);
    return { text: `Revenue by region: ${lines.join("; ")}.`, chart_id: "chart-region" };
  }
  if (/(category|categories)/.test(q)) {
    const agg = aggregate(rows, "category", "revenue");
    if (!agg.length) return { text: "Category data is not available in the loaded dataset.", chart_id: "chart-category" };
    const lines = agg.map((r) => `${r.key}: ${formatCurrency(r.revenue)}`);
    return { text: `Revenue by category: ${lines.join("; ")}.`, chart_id: "chart-category" };
  }
  if (/(heatmap|month.*category|category.*month)/.test(q)) {
    return { text: "The month-by-category heatmap shows revenue intensity across recent months and categories in the loaded data.", chart_id: "chart-heatmap" };
  }
  if (/(revenue|sales|profit)/.test(q) && /(why|down|drop|declin|fall|grow|growth|increas|change|compare|dynamic)/.test(q)) {
    const months = aggregateByMonth(rows).filter((m) => m.key !== "Unknown");
    if (months.length >= 2) {
      const last = months[months.length - 1];
      const prev = months[months.length - 2];
      const change = prev.revenue ? (last.revenue - prev.revenue) / prev.revenue : 0;
      const dir = change >= 0 ? "increased" : "decreased";
      return { text: `Revenue ${dir} by ${formatPercent(Math.abs(change))} from ${prev.label} (${formatCurrency(prev.revenue)}) to ${last.label} (${formatCurrency(last.revenue)}).`, chart_id: "chart-trend" };
    }
  }
  if (/(revenue|sales)/.test(q)) {
    const k = computeKPIs(rows, rows);
    return { text: `Total revenue is ${formatCurrency(k.revenue)} with ${formatCurrency(k.profit)} profit and ${formatPercent(k.margin)} margin across ${formatNumber(k.orders)} orders.`, chart_id: "chart-trend" };
  }

  const k = computeKPIs(rows, rows);
  return {
    text: `For ${label}: revenue ${formatCurrency(k.revenue)}, profit ${formatCurrency(k.profit)}, margin ${formatPercent(k.margin)}, orders ${formatNumber(k.orders)}, AOV ${formatCurrencyPrecise(k.avgOrder)}. Ask about products, regions, channels, trends, or anomalies.`,
    chart_id: null,
  };
}

function extractN(q, fallback) {
  const m = q.match(/top\s*(\d+)/);
  if (m) return Math.min(Math.max(parseInt(m[1], 10) || fallback, 1), 20);
  return fallback;
}

function regionGrowth(rows) {
  const byRegionMonth = new Map();
  for (const r of rows) {
    const region = r.region || "Unknown";
    const mk = r.date ? `${r.date.getUTCFullYear()}-${String(r.date.getUTCMonth() + 1).padStart(2, "0")}` : null;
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
      const prev = months.get(keys[i - 1]) || 0;
      const cur = months.get(keys[i]) || 0;
      if (prev > 0) changes.push((cur - prev) / prev);
    }
    if (changes.length) result.push({ region, avgGrowth: changes.reduce((a, b) => a + b, 0) / changes.length, comparisons: changes.length });
  }
  return result.sort((a, b) => b.avgGrowth - a.avgGrowth);
}

export function buildSalesSummary(rows, label) {
  const k = computeKPIs(rows, rows);
  const topProducts = aggregate(rows, "product", "revenue").slice(0, 5).map((r) => ({ product: r.key, revenue: r.revenue, profit: r.profit }));
  const categories = aggregate(rows, "category", "revenue").map((r) => ({ category: r.key, revenue: r.revenue, profit: r.profit }));
  const regions = aggregate(rows, "region", "revenue").map((r) => ({ region: r.key, revenue: r.revenue, profit: r.profit }));
  const channels = aggregate(rows, "channel", "revenue").map((r) => ({ channel: r.key, revenue: r.revenue }));
  const months = aggregateByMonth(rows).filter((m) => m.key !== "Unknown").slice(-12).map((m) => ({ month: m.label, revenue: m.revenue, profit: m.profit }));
  return { dataset: label, rowCount: rows.length, kpis: k, topProducts, categories, regions, channels, months };
}

export function chartCatalog() {
  return [
    { id: "chart-trend", title: "Revenue trend by month", description: "Monthly revenue and 3-month moving average." },
    { id: "chart-category", title: "Revenue by category", description: "Total revenue grouped by product category." },
    { id: "chart-pareto", title: "Top 10 products with Pareto line", description: "Top products by revenue and cumulative share." },
    { id: "chart-region", title: "Revenue by region", description: "Regional revenue comparison." },
    { id: "chart-channel", title: "Sales by channel", description: "Revenue share by sales channel." },
    { id: "chart-margin", title: "Profit margin by category", description: "Profit margin percentage by category." },
    { id: "chart-heatmap", title: "Month-by-category revenue heatmap", description: "Revenue intensity across recent months and categories." },
  ].filter((c) => CHAT_CHART_IDS.includes(c.id));
}
