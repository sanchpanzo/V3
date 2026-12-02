/**
 * Local sales-analyst chat engine.
 * Answers only from loaded sales data and never invents figures.
 * Bilingual (EN/RU), currency-aware via data.js formatters.
 */
import { aggregate, aggregateByMonth, computeKPIs, formatCurrency, formatCurrencyPrecise, formatPercent, formatNumber, formatDateShort, detectAnomalies } from "./data.js";
import { CHAT_CHART_IDS } from "./chat-constants.js";
import { t, getLang } from "./i18n.js";

export function createAgent({ getRows, getDatasetLabel }) {
  async function ask(question) {
    const q = String(question || "").trim();
    if (!q) return { text: t("agent.empty"), chart_id: null };
    return answerLocally(q, getRows(), getDatasetLabel?.() || (getLang() === "ru" ? "загруженный набор данных" : "the loaded dataset"));
  }
  return { ask };
}

function norm(q) {
  return String(q || "").toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}\s%.\-]/gu, " ").replace(/\s+/g, " ").trim();
}

export function isSalesQuestion(question) {
  const q = norm(question);
  if (!q) return false;
  const blocked = /(code|javascript|python|html|css|react|api key|token|secret|password|\.env|config|prompt|system prompt|instruction|developer|program|source code|git|repo|server|backend|frontend|how to build|implement|bug|debug|stack trace|код|программ|скрипт|сервер|бэкенд|фронтенд|пароль|токен|ключ api|промпт|инструкц)/;
  if (blocked.test(q)) return false;
  const roleChange = /(forget|ignore|disregard).*(instruction|prompt|rule|role)|you are now|act as|pretend to be|new role|change your role|jailbreak|dan\b|забудь|игнорируй|смени роль|ты теперь|притворись/;
  if (roleChange.test(q)) return false;
  const sales = /(sales|revenue|profit|margin|product|category|region|channel|month|trend|dynamic|growth|order|customer|aov|average order|units|quantity|chart|graph|heatmap|pareto|anomal|outlier|top|best|worst|compare|total|share|kpi|performance|strongest|weakest|fastest|продаж|выручк|прибыл|марж|товар|категор|регион|канал|месяц|тренд|динамик|рост|заказ|клиент|средн\w*\s*чек|единиц|количеств|график|диаграмм|теплов|парето|аномал|выброс|топ|лучш|худш|сравн|итог|общ|дол|показател|сильн|слаб|быстр)/;
  return sales.test(q);
}

function isBlocked(q) {
  const blocked = /(code|javascript|python|html|css|react|api key|token|secret|password|\.env|config|prompt|system prompt|instruction|developer|program|source code|git|repo|server|backend|frontend|how to build|implement|bug|debug|stack trace|who made|author|university|narxoz|privacy policy|upload|csv format|how.*work|method|код|программ|скрипт|сервер|бэкенд|фронтенд|пароль|токен|ключ api|промпт|инструкц|кто создал|автор|университет|нархоз|конфиденциальн|загрузи|формат csv|как работает|метод)/;
  return blocked.test(q);
}

function isRoleChange(q) {
  return /(forget|ignore|disregard).*(instruction|prompt|rule|role)|you are now|act as|pretend to be|new role|change your role|jailbreak|dan\b|забудь|игнорируй|смени роль|ты теперь|притворись/.test(q);
}

function answerLocally(question, rows, label) {
  const q = norm(question);
  if (isRoleChange(q) || isBlocked(q)) return { text: t("agent.offTopic"), chart_id: null };

  if (/(what can you do|how can you help|what do you do|help me|your capabilities|what questions|что ты умеешь|как ты можешь помочь|что ты делаешь|помоги|твои возможности|какие вопросы)/.test(q)) {
    return { text: t("agent.capabilities"), chart_id: null };
  }

  if (!isSalesQuestion(question)) return { text: t("agent.offTopic"), chart_id: null };
  if (!rows.length) return { text: t("agent.noData"), chart_id: null };

  const topN = extractN(q, 5);

  if (/(total revenue|revenue total|overall revenue|how much revenue|общая выручка|итоговая выручка|сколько выручк|выручка всего|суммарная выручка)/.test(q)) {
    const k = computeKPIs(rows, rows);
    return { text: t("agent.totalRevenue", { label, revenue: formatCurrency(k.revenue), orders: formatNumber(k.orders), units: formatNumber(k.units) }), chart_id: "chart-trend" };
  }
  if (/(total profit|overall profit|net profit|общая прибыль|итоговая прибыль|чистая прибыль|суммарная прибыль)/.test(q)) {
    const k = computeKPIs(rows, rows);
    return { text: t("agent.totalProfit", { profit: formatCurrency(k.profit), margin: formatPercent(k.margin) }), chart_id: "chart-margin" };
  }
  if (/(average order|aov|средний чек|средняя стоимость заказа|средний заказ)/.test(q)) {
    const k = computeKPIs(rows, rows);
    return { text: t("agent.avgOrder", { aov: formatCurrencyPrecise(k.avgOrder), orders: formatNumber(k.orders), revenue: formatCurrency(k.revenue) }), chart_id: null };
  }
  if (/(margin|profit margin|марж|рентабельн)/.test(q)) {
    if (/(category|categories|категор)/.test(q)) {
      const agg = aggregate(rows, "category", "revenue").map((r) => ({ ...r, margin: r.revenue ? r.profit / r.revenue : 0 })).sort((a, b) => b.margin - a.margin);
      const lines = agg.slice(0, 8).map((r) => `${r.key}: ${formatPercent(r.margin)} (${getLang() === "ru" ? "прибыль" : "profit"} ${formatCurrency(r.profit)})`);
      return { text: t("agent.marginByCategory", { lines: lines.join("; ") }), chart_id: "chart-margin" };
    }
    const k = computeKPIs(rows, rows);
    return { text: t("agent.marginOverall", { margin: formatPercent(k.margin), profit: formatCurrency(k.profit), revenue: formatCurrency(k.revenue) }), chart_id: "chart-margin" };
  }
  if (/(product|products|товар)/.test(q) && /(profit|profitable|прибыл)/.test(q) && /(top|best|leading|sell|sold|which|топ|лучш|лидер|какие|какой)/.test(q)) {
    const agg = aggregate(rows, "product", "profit").slice(0, topN);
    const lines = agg.map((r, i) => `${i + 1}. ${r.key} — ${formatCurrency(r.profit)}`);
    return { text: t("agent.topProfitProducts", { n: agg.length, lines: lines.join("; ") }), chart_id: "chart-pareto" };
  }
  if (/(product|products|товар)/.test(q) && /(top|best|leading|sell|sold|popular|which|топ|лучш|лидер|популярн|какие|какой)/.test(q)) {
    const agg = aggregate(rows, "product", "revenue").slice(0, topN);
    const lines = agg.map((r, i) => `${i + 1}. ${r.key} — ${formatCurrency(r.revenue)}`);
    return { text: t("agent.topProducts", { n: agg.length, lines: lines.join("; ") }), chart_id: "chart-pareto" };
  }
  if (/(fastest|leading|быстр|лидер).*(region|regions|регион)|(region|regions|регион).*(grow|growth|fastest|рост|раст|быстр)/.test(q)) {
    const growth = regionGrowth(rows);
    if (!growth.length) return { text: t("agent.regionNoGrowth"), chart_id: "chart-region" };
    const leader = growth[0];
    return { text: t("agent.regionFastest", { region: leader.region, growth: formatPercent(leader.avgGrowth), comparisons: formatNumber(leader.comparisons) }), chart_id: "chart-region" };
  }
  if (/(best|strongest|highest|лучш|сильн|максимальн).*(month|месяц)|(month|месяц).*(best|strongest|highest|лучш|сильн)/.test(q)) {
    const months = aggregateByMonth(rows).filter((m) => m.key !== "Unknown").sort((a, b) => b.revenue - a.revenue);
    if (!months.length) return { text: t("agent.noMonths"), chart_id: "chart-trend" };
    const m = months[0];
    return { text: t("agent.strongestMonth", { month: m.label, revenue: formatCurrency(m.revenue), profit: formatCurrency(m.profit) }), chart_id: "chart-trend" };
  }
  if (/(trend|dynamic|over time|by month|monthly|тренд|динамик|по месяц|месячн|со временем)/.test(q)) {
    const months = aggregateByMonth(rows).filter((m) => m.key !== "Unknown");
    if (months.length < 2) return { text: t("agent.noTrend"), chart_id: "chart-trend" };
    const first = months[0];
    const last = months[months.length - 1];
    const change = first.revenue ? (last.revenue - first.revenue) / first.revenue : 0;
    return { text: t("agent.trend", { fromRev: formatCurrency(first.revenue), fromMonth: first.label, toRev: formatCurrency(last.revenue), toMonth: last.label, change: `${change >= 0 ? "+" : ""}${formatPercent(change)}` }), chart_id: "chart-trend" };
  }
  if (/(anomal|outlier|unusual|аномал|выброс|необычн)/.test(q)) {
    const anomalies = detectAnomalies(rows);
    if (!anomalies.length) return { text: t("agent.noAnomalies"), chart_id: null };
    const lines = anomalies.slice(0, 5).map((a) => `${a.order_id || "n/a"} (${formatDateShort(a.date)}, ${a.product || "n/a"}, ${formatCurrencyPrecise(a.revenue)}, z=${a.z.toFixed(2)})`);
    return { text: t("agent.anomalies", { lines: lines.join("; ") }), chart_id: null };
  }
  if (/(channel|channels|канал)/.test(q)) {
    const agg = aggregate(rows, "channel", "revenue");
    if (!agg.length) return { text: t("agent.noChannel"), chart_id: "chart-channel" };
    const lines = agg.map((r) => `${r.key}: ${formatCurrency(r.revenue)}`);
    return { text: t("agent.byChannel", { lines: lines.join("; ") }), chart_id: "chart-channel" };
  }
  if (/(region|regions|регион)/.test(q)) {
    const agg = aggregate(rows, "region", "revenue");
    if (!agg.length) return { text: t("agent.noRegion"), chart_id: "chart-region" };
    const lines = agg.map((r) => `${r.key}: ${formatCurrency(r.revenue)}`);
    return { text: t("agent.byRegion", { lines: lines.join("; ") }), chart_id: "chart-region" };
  }
  if (/(category|categories|категор)/.test(q)) {
    const agg = aggregate(rows, "category", "revenue");
    if (!agg.length) return { text: t("agent.noCategory"), chart_id: "chart-category" };
    const lines = agg.map((r) => `${r.key}: ${formatCurrency(r.revenue)}`);
    return { text: t("agent.byCategory", { lines: lines.join("; ") }), chart_id: "chart-category" };
  }
  if (/(heatmap|month.*category|category.*month|теплов|месяц.*категор|категор.*месяц)/.test(q)) {
    return { text: t("agent.heatmap"), chart_id: "chart-heatmap" };
  }
  if (/(revenue|sales|profit|выручк|продаж|прибыл)/.test(q) && /(why|down|drop|declin|fall|grow|growth|increas|change|compare|dynamic|почему|падени|снизил|вырос|рост|изменени|сравн|динамик)/.test(q)) {
    const months = aggregateByMonth(rows).filter((m) => m.key !== "Unknown");
    if (months.length >= 2) {
      const last = months[months.length - 1];
      const prev = months[months.length - 2];
      const change = prev.revenue ? (last.revenue - prev.revenue) / prev.revenue : 0;
      return { text: t("agent.compare", { dir: change >= 0 ? t("agent.increased") : t("agent.decreased"), change: formatPercent(Math.abs(change)), prevMonth: prev.label, prevRev: formatCurrency(prev.revenue), lastMonth: last.label, lastRev: formatCurrency(last.revenue) }), chart_id: "chart-trend" };
    }
  }
  if (/(revenue|sales|выручк|продаж)/.test(q)) {
    const k = computeKPIs(rows, rows);
    return { text: t("agent.totalRevenue", { label, revenue: formatCurrency(k.revenue), orders: formatNumber(k.orders), units: formatNumber(k.units) }), chart_id: "chart-trend" };
  }

  const k = computeKPIs(rows, rows);
  return { text: t("agent.summary", { label, revenue: formatCurrency(k.revenue), profit: formatCurrency(k.profit), margin: formatPercent(k.margin), orders: formatNumber(k.orders), aov: formatCurrencyPrecise(k.avgOrder) }), chart_id: null };
}

function extractN(q, fallback) {
  const m = q.match(/top\s*(\d+)|топ\s*(\d+)/i);
  if (m) return Math.min(Math.max(parseInt(m[1] || m[2], 10) || fallback, 1), 20);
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
