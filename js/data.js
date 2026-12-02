/**
 * Data loading, cleaning, column mapping, metrics, and insight generation.
 * All processing stays in the browser; no data is uploaded to a server.
 */
import { formatMoney, formatMoneyCompact, formatPercent as fmtPct, formatNumberLocale, formatDateShortLocale, formatDateLocale, getDisplayCurrency, getConfiguredRate } from "./currency.js";
import { getLang, t } from "./i18n.js";

let dataCurrency = "USD";
export function setDataCurrency(cur) { dataCurrency = cur === "KZT" ? "KZT" : "USD"; }
export function getDataCurrency() { return dataCurrency; }

const FIELD_DEFS = [
  { key: "date", label: "Date", required: true },
  { key: "product", label: "Product", required: true },
  { key: "category", label: "Category", required: false },
  { key: "region", label: "Region", required: false },
  { key: "channel", label: "Channel", required: false },
  { key: "quantity", label: "Quantity", required: true },
  { key: "unit_price", label: "Unit price", required: true },
  { key: "discount", label: "Discount", required: false },
  { key: "cost", label: "Unit cost", required: false },
  { key: "customer_id", label: "Customer ID", required: false },
  { key: "revenue", label: "Revenue", required: false },
  { key: "order_id", label: "Order ID", required: false }
];

const NAME_HINTS = {
  date: ["date", "order_date", "invoice_date", "day", "time", "дата", "дата заказа", "день"],
  product: ["product", "item", "sku", "name", "product_name", "товар", "наименование", "продукт", "название"],
  category: ["category", "segment", "type", "product_category", "категория", "сегмент", "тип"],
  region: ["region", "state", "country", "market", "area", "city", "регион", "город", "область", "рынок"],
  channel: ["channel", "source", "store", "platform", "sales_channel", "канал", "источник", "платформа", "магазин"],
  quantity: ["quantity", "qty", "units", "units_sold", "count", "количество", "кол-во", "колво", "шт", "единиц"],
  unit_price: ["unit_price", "price", "unit cost price", "selling_price", "rate", "цена", "цена за единицу", "стоимость единицы"],
  discount: ["discount", "disc", "discount_rate", "скидка"],
  cost: ["cost", "unit_cost", "cogs", "purchase_cost", "себестоимость", "затраты", "расходы", "закупочная цена"],
  customer_id: ["customer_id", "customer", "client", "client_id", "user_id", "клиент", "ид клиента", "код клиента", "покупатель"],
  revenue: ["revenue", "sales", "amount", "total", "total_sales", "net_sales", "выручка", "сумма", "продажи", "доход", "итого"],
  order_id: ["order_id", "order", "invoice", "transaction", "id", "номер заказа", "заказ", "номер", "id заказа"]
};

const CURRENCY_HINTS = ["currency", "валюта", "curr", "ccy"];

export function getFieldDefs() {
  return FIELD_DEFS;
}

async function readTextWithEncoding(file) {
  const buf = await file.arrayBuffer();
  let text = new TextDecoder("utf-8").decode(buf);
  let encoding = "UTF-8";
  if (text.includes("\uFFFD")) {
    try {
      const cp1251 = new TextDecoder("windows-1251").decode(buf);
      // If cp1251 removes replacement chars, prefer it
      if (!cp1251.includes("\uFFFD") || (cp1251.match(/\uFFFD/g) || []).length < (text.match(/\uFFFD/g) || []).length) {
        text = cp1251;
        encoding = "windows-1251";
      }
    } catch { /* windows-1251 may be unavailable; keep UTF-8 */ }
  }
  return { text, encoding };
}

export function parseCSVFile(file, { maxRows = 50000 } = {}) {
  return new Promise(async (resolve, reject) => {
    try {
      if (!file) return reject(new Error("No file selected."));
      const name = file.name || "";
      if (!/\.csv$/i.test(name)) return reject(new Error("Invalid file format. Please upload a .csv file."));
      if (file.size === 0) return reject(new Error("The selected file is empty."));
      if (typeof Papa === "undefined") return reject(new Error("PapaParse could not be loaded. Check the network connection and reload the page."));

      const { text: rawText, encoding } = await readTextWithEncoding(file);
      Papa.parse(rawText, {
        header: true,
        skipEmptyLines: "greedy",
        worker: false,
        transformHeader: (h) => String(h || "").replace(/^\uFEFF/, "").trim(),
        complete: (results) => {
          const fields = (results.meta.fields || []).filter(Boolean);
          if (fields.length < 2) {
            return reject(new Error("The file has too few columns. A sales CSV needs at least two columns, such as date and revenue."));
          }
          const rows = results.data.filter((r) => r && Object.values(r).some((v) => String(v ?? "").trim() !== ""));
          if (rows.length === 0) return reject(new Error("The file contains headers but no data rows."));
          if (rows.length > maxRows) return reject(new Error(`The file has ${rows.length.toLocaleString()} rows. This tool supports up to ${maxRows.toLocaleString()} rows for smooth in-browser analysis.`));
          resolve({ rows, fields, fileName: name, delimiter: results.meta.delimiter || ",", encoding, rawText });
        },
        error: (err) => reject(new Error(err?.message || "Unable to parse the CSV file."))
      });
    } catch (err) {
      reject(err);
    }
  });
}

export function autoMapColumns(fields, rows) {
  const mapping = {};
  const used = new Set();
  const sample = rows.slice(0, 60);

  for (const def of FIELD_DEFS) {
    const hint = NAME_HINTS[def.key] || [];
    let best = "";
    let bestScore = -1;
    for (const field of fields) {
      if (used.has(field)) continue;
      const score = scoreColumn(field, sample, def.key, hint);
      if (score > bestScore) { bestScore = score; best = field; }
    }
    // Require a minimum score to avoid random mappings.
    if (best && bestScore >= 2) {
      mapping[def.key] = best;
      used.add(best);
    } else {
      mapping[def.key] = "";
    }
  }
  return mapping;
}

function scoreColumn(field, sample, key, hints) {
  const norm = normalizeName(field);
  let score = 0;
  for (const h of hints) {
    const hn = normalizeName(h);
    if (norm === hn) score += 10;
    else if (norm.includes(hn) || hn.includes(norm)) score += 6;
  }
  const values = sample.map((r) => String(r[field] ?? "").trim()).filter(Boolean);
  if (!values.length) return score;
  const dateRatio = values.filter(isLikelyDate).length / values.length;
  const numRatio = values.filter(isLikelyNumber).length / values.length;
  if (key === "date" && dateRatio > 0.6) score += 6;
  if (["quantity", "unit_price", "discount", "cost", "revenue"].includes(key) && numRatio > 0.7) score += 4;
  if (["product", "category", "region", "channel", "customer_id", "order_id"].includes(key) && dateRatio < 0.2 && numRatio < 0.5) score += 1;
  return score;
}

function normalizeName(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function isLikelyDate(v) {
  const s = String(v).trim();
  if (!s) return false;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return true;
  if (/^\d{1,2}[\/.]\d{1,2}[\/.]\d{2,4}$/.test(s)) return true;
  const t = Date.parse(s);
  return Number.isFinite(t) && t > Date.parse("1990-01-01") && t < Date.parse("2100-01-01");
}

function isLikelyNumber(v) {
  if (v === null || v === undefined) return false;
  const s = String(v).trim();
  if (!s) return false;
  return parseNumber(s) !== null;
}

export function parseNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  let s = String(value).trim();
  if (!s) return null;
  s = s.replace(/[\s\u00A0]/g, "").replace(/[$€£₸]/g, "");
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  if (s.startsWith("-")) { negative = true; s = s.slice(1); }
  if (s.startsWith("+")) s = s.slice(1);
  // Handle comma decimals (1.234,56 or 12,5) and thousand separators.
  const hasComma = s.includes(",");
  const hasDot = s.includes(".");
  if (hasComma && hasDot) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) { s = s.replace(/\./g, "").replace(",", "."); }
    else { s = s.replace(/,/g, ""); }
  } else if (hasComma) {
    const parts = s.split(",");
    if (parts.length === 2 && parts[1].length !== 3) s = s.replace(",", ".");
    else s = s.replace(/,/g, "");
  } else {
    s = s.replace(/,/g, "");
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

export function parseDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null;
  const s = String(value).trim();
  if (!s) return null;
  // Prefer ISO YYYY-MM-DD to avoid locale ambiguity.
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const d = new Date(Date.UTC(+iso[1], +iso[2] - 1, +iso[3]));
    return Number.isFinite(d.getTime()) ? d : null;
  }
  const m = s.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{2,4})$/);
  if (m) {
    let a = +m[1], b = +m[2], y = +m[3];
    if (y < 100) y += 2000;
    // Heuristic: if first > 12 treat as day/month, else month/day when second > 12; default day/month for ambiguity.
    let day, month;
    if (a > 12) { day = a; month = b; }
    else if (b > 12) { month = a; day = b; }
    else { day = a; month = b; }
    const d = new Date(Date.UTC(y, month - 1, day));
    return Number.isFinite(d.getTime()) ? d : null;
  }
  const t = Date.parse(s);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  return (d.getUTCFullYear() >= 1990 && d.getUTCFullYear() <= 2100) ? d : null;
}

export function cleanAndNormalize(rawRows, mapping) {
  const report = { inputRows: rawRows.length, outputRows: 0, removedDuplicates: 0, missing: {}, trimmedFields: 0, invalidDates: 0, invalidNumbers: 0, computedRevenue: 0 };
  const seen = new Set();
  const cleaned = [];

  for (const raw of rawRows) {
    const obj = {};
    for (const [k, col] of Object.entries(mapping)) {
      if (!col) { obj[k] = ""; continue; }
      let v = raw[col];
      if (typeof v === "string") { const t = v.trim(); if (t !== v) report.trimmedFields++; v = t; }
      obj[k] = v ?? "";
    }

    // Parse typed fields
    const date = parseDate(obj.date);
    if (mapping.date && obj.date && !date) report.invalidDates++;
    obj.date = date;

    for (const nk of ["quantity", "unit_price", "discount", "cost", "revenue"]) {
      const rawVal = obj[nk];
      const n = parseNumber(rawVal);
      if (mapping[nk] && String(rawVal).trim() !== "" && n === null) report.invalidNumbers++;
      obj[nk] = n;
    }

    // Defaults and derived values
    if (obj.quantity === null) obj.quantity = 0;
    if (obj.unit_price === null) obj.unit_price = 0;
    if (obj.discount === null) obj.discount = 0;
    if (obj.discount > 1) obj.discount = obj.discount / 100; // tolerate percent input
    obj.discount = Math.min(Math.max(obj.discount, 0), 0.95);
    if (obj.cost === null) obj.cost = 0;
    let computed = false;
    if (obj.revenue === null || (mapping.revenue === "" && obj.revenue === 0 && (obj.quantity || obj.unit_price))) {
      obj.revenue = obj.quantity * obj.unit_price * (1 - obj.discount);
      if (!mapping.revenue) computed = true;
    }
    obj.profit = obj.revenue - (obj.quantity * obj.cost);
    obj.margin = obj.revenue !== 0 ? obj.profit / obj.revenue : 0;

    for (const sk of ["product", "category", "region", "channel", "customer_id", "order_id"]) {
      obj[sk] = String(obj[sk] ?? "").trim();
      if (!obj[sk] && mapping[sk]) report.missing[sk] = (report.missing[sk] || 0) + 1;
    }
    if (!obj.date && mapping.date) report.missing.date = (report.missing.date || 0) + 1;

    // Deduplication key: order_id if present, else full record signature.
    const dedupeKey = obj.order_id ? `id:${obj.order_id}` : [
      obj.date ? obj.date.toISOString().slice(0,10) : "", obj.product, obj.category, obj.region, obj.channel,
      obj.quantity, obj.unit_price, obj.discount, obj.cost, obj.customer_id
    ].join("|");
    if (seen.has(dedupeKey)) { report.removedDuplicates++; continue; }
    seen.add(dedupeKey);
    if (computed) report.computedRevenue++;
    cleaned.push(obj);
  }

  report.outputRows = cleaned.length;
  // Sort by date for deterministic trend analysis.
  cleaned.sort((a, b) => (a.date?.getTime() || 0) - (b.date?.getTime() || 0));
  return { rows: cleaned, report };
}


export function validateMapping(mapping) {
  const missing = [];
  for (const def of getFieldDefs()) {
    if (def.required && !mapping[def.key]) missing.push(def.label);
  }
  const revenueOk = mapping.revenue || (mapping.quantity && mapping.unit_price);
  const filtered = missing.filter((m) => m !== "Revenue");
  if (!revenueOk) filtered.push("Revenue (or Quantity and Unit price to compute it)");
  return { ok: filtered.length === 0, missing: filtered };
}

export function formatCurrency(n, sourceCurrency = dataCurrency) {
  return formatMoney(n, sourceCurrency, { decimals: 0 });
}
export function formatCurrencyPrecise(n, sourceCurrency = dataCurrency) {
  return formatMoney(n, sourceCurrency, { decimals: 2 });
}
export function formatCompactCurrency(n, sourceCurrency = dataCurrency) {
  return formatMoneyCompact(n, sourceCurrency);
}
export function formatNumber(n, digits = 0) {
  return formatNumberLocale(n, digits);
}
export function formatPercent(n, digits = 1) {
  return fmtPct(n, digits);
}
export function formatDateShort(d) {
  if (!d) return "";
  return formatDateShortLocale(d);
}
export function monthKey(d) {
  if (!d) return "Unknown";
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
export function monthLabel(key) {
  if (!key || key === "Unknown") return getLang() === "ru" ? "Неизвестно" : "Unknown";
  const [y, m] = key.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1, 1));
  return formatDateLocale(d, { month: "short", year: "numeric", timeZone: "UTC" });
}

export function applyFilters(rows, filters) {
  const { dateFrom, dateTo, category, region } = filters || {};
  const from = dateFrom ? new Date(dateFrom + "T00:00:00Z") : null;
  const to = dateTo ? new Date(dateTo + "T23:59:59Z") : null;
  return rows.filter((r) => {
    if (from && (!r.date || r.date < from)) return false;
    if (to && (!r.date || r.date > to)) return false;
    if (category && r.category !== category) return false;
    if (region && r.region !== region) return false;
    return true;
  });
}

export function getFilterOptions(rows) {
  const categories = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort();
  const regions = [...new Set(rows.map((r) => r.region).filter(Boolean))].sort();
  const dates = rows.map((r) => r.date).filter(Boolean).sort((a, b) => a - b);
  return {
    categories,
    regions,
    minDate: dates[0] ? dates[0].toISOString().slice(0, 10) : "",
    maxDate: dates.length ? dates[dates.length - 1].toISOString().slice(0, 10) : ""
  };
}

export function computeKPIs(rows, allRows = null) {
  const revenue = sum(rows, "revenue");
  const profit = sum(rows, "profit");
  const orders = new Set(rows.map((r) => r.order_id || `${monthKey(r.date)}|${r.product}|${r.customer_id}|${r.revenue}`)).size;
  const units = sum(rows, "quantity");
  const customers = new Set(rows.map((r) => r.customer_id).filter(Boolean)).size;
  const avgOrder = orders ? revenue / orders : 0;
  const margin = revenue ? profit / revenue : 0;

  // Growth uses the latest complete month versus the month before it. Comparing
  // two adjacent months keeps the figure meaningful when a full year is loaded,
  // where an "equal preceding period" would fall outside the dataset.
  let growth = null;
  let growthNote = getLang() === "ru"
    ? "Для расчёта роста месяц к месяцу нужно как минимум два месяца данных с датами."
    : "Month-over-month growth needs at least two months of dated revenue.";
  if (allRows && rows.length) {
    const months = aggregateByMonth(rows).filter((m) => m.key !== "Unknown");
    if (months.length) {
      const latest = months[months.length - 1];
      const [year, month] = latest.key.split("-").map(Number);
      const prevKey = monthKey(new Date(Date.UTC(year, month - 2, 1)));
      const prevRevenue = sum(allRows.filter((r) => monthKey(r.date) === prevKey), "revenue");
      if (prevRevenue > 0) {
        growth = (latest.revenue - prevRevenue) / prevRevenue;
        growthNote = getLang() === "ru"
          ? `В ${monthLabel(prevKey)} выручка не зафиксирована, сравнение невозможно.`
          : `No revenue was recorded in ${monthLabel(prevKey)} for comparison.`;
      }
    }
  }

  return { revenue, profit, margin, orders, avgOrder, units, customers, growth, growthNote };
}

function sum(rows, key) { return rows.reduce((a, r) => a + (Number(r[key]) || 0), 0); }

export function aggregate(rows, key, valueKey = "revenue") {
  const map = new Map();
  for (const r of rows) {
    const k = r[key] || "Unknown";
    const cur = map.get(k) || { key: k, revenue: 0, profit: 0, quantity: 0, orders: 0 };
    cur.revenue += Number(r.revenue) || 0;
    cur.profit += Number(r.profit) || 0;
    cur.quantity += Number(r.quantity) || 0;
    cur.orders += 1;
    map.set(k, cur);
  }
  return [...map.values()].sort((a, b) => (b[valueKey] || 0) - (a[valueKey] || 0));
}

export function aggregateByMonth(rows) {
  const map = new Map();
  for (const r of rows) {
    const k = monthKey(r.date);
    const cur = map.get(k) || { key: k, label: monthLabel(k), revenue: 0, profit: 0, orders: 0 };
    cur.revenue += Number(r.revenue) || 0;
    cur.profit += Number(r.profit) || 0;
    cur.orders += 1;
    map.set(k, cur);
  }
  return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
}

export function movingAverage(values, window = 3) {
  return values.map((_, i) => {
    const start = Math.max(0, i - window + 1);
    const slice = values.slice(start, i + 1);
    return slice.reduce((a, b) => a + b, 0) / slice.length;
  });
}

export function topNWithOther(rows, n = 10) {
  const agg = aggregate(rows, "product", "revenue");
  return { top: agg.slice(0, n), all: agg };
}

export function pareto(rows) {
  const agg = aggregate(rows, "product", "revenue").filter((x) => x.key !== "Unknown");
  const total = agg.reduce((a, r) => a + r.revenue, 0) || 1;
  let cum = 0;
  return agg.map((r) => {
    cum += r.revenue;
    return { ...r, share: r.revenue / total, cumulative: cum / total };
  });
}


export function generateInsights(rows) {
  if (!rows.length) return [];
  const insights = [];
  const byProduct = aggregate(rows, "product", "revenue");
  const byRegion = aggregate(rows, "region", "revenue");
  const byMonth = aggregateByMonth(rows);
  const totalRevenue = sum(rows, "revenue");
  const ru = getLang() === "ru";
  const unnamedOrder = ru ? "Без номера" : "Unnamed order";
  const unknownProduct = ru ? "Неизвестный товар" : "Unknown product";

  if (byProduct.length) {
    const best = byProduct[0];
    insights.push({
      title: t("insights.bestProduct"),
      text: t("insights.bestProductText", { name: esc(best.key), revenue: formatCurrency(best.revenue), orders: formatNumber(best.orders) })
    });
    const worst = [...byProduct].sort((a, b) => a.revenue - b.revenue)[0];
    if (worst && worst.key !== best.key) {
      insights.push({
        title: t("insights.worstProduct"),
        text: t("insights.worstProductText", { name: esc(worst.key), revenue: formatCurrency(worst.revenue) })
      });
    }
  }

  if (byMonth.length) {
    const strongest = [...byMonth].sort((a, b) => b.revenue - a.revenue)[0];
    const weakest = [...byMonth].sort((a, b) => a.revenue - b.revenue)[0];
    insights.push({
      title: t("insights.strongestMonth"),
      text: t("insights.strongestMonthText", { best: esc(strongest.label), bestRev: formatCurrency(strongest.revenue), worst: esc(weakest.label), worstRev: formatCurrency(weakest.revenue) })
    });
  }

  const paretoRows = pareto(rows);
  if (paretoRows.length) {
    const topCount = Math.max(1, Math.ceil(paretoRows.length * 0.2));
    const topShare = paretoRows[topCount - 1]?.cumulative || 0;
    insights.push({
      title: t("insights.pareto"),
      text: t("insights.paretoText", { count: topCount, catalogShare: formatPercent(topCount / paretoRows.length, 0), revShare: formatPercent(topShare) })
    });
  }

  if (byRegion.length >= 2) {
    const growth = regionGrowth(rows);
    if (growth.length) {
      const leader = growth[0];
      insights.push({
        title: t("insights.regionLead"),
        text: t("insights.regionLeadText", { region: esc(leader.region), growth: formatPercent(leader.avgGrowth), comparisons: leader.comparisons })
      });
    }
  }

  const marginByProduct = aggregate(rows, "product", "revenue").map((p) => ({ ...p, margin: p.revenue ? p.profit / p.revenue : 0 })).filter((p) => p.revenue > 0);
  if (marginByProduct.length) {
    const low = [...marginByProduct].sort((a, b) => a.margin - b.margin)[0];
    insights.push({
      title: t("insights.lowMargin"),
      text: t("insights.lowMarginText", { name: esc(low.key), margin: formatPercent(low.margin), revenue: formatCurrency(low.revenue) })
    });
  }

  const anomalies = detectAnomalies(rows);
  if (anomalies.length) {
    const a = anomalies[0];
    insights.push({
      title: t("insights.anomaly"),
      text: t("insights.anomalyText", { order: esc(a.order_id || unnamedOrder), product: esc(a.product || unknownProduct), date: formatDateShort(a.date), revenue: formatCurrencyPrecise(a.revenue), z: a.z.toFixed(2) })
    });
  } else {
    insights.push({
      title: t("insights.anomalyNone"),
      text: t("insights.anomalyNoneText")
    });
  }

  if (byRegion.length) {
    const topRegion = byRegion[0];
    insights.push({
      title: t("insights.regionLeader"),
      text: t("insights.regionLeaderText", { region: esc(topRegion.key), revenue: formatCurrency(topRegion.revenue), share: formatPercent(topRegion.revenue / (totalRevenue || 1)) })
    });
  }

  return insights.slice(0, 8);
}

function regionGrowth(rows) {
  const byRegionMonth = new Map();
  for (const r of rows) {
    const region = r.region || "Unknown";
    const mk = monthKey(r.date);
    if (mk === "Unknown") continue;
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

export function detectAnomalies(rows, threshold = 3) {
  const vals = rows.map((r) => Number(r.revenue) || 0);
  const mean = vals.reduce((a, b) => a + b, 0) / (vals.length || 1);
  const variance = vals.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / (vals.length || 1);
  const std = Math.sqrt(variance);
  if (std === 0) return [];
  return rows
    .map((r) => ({ ...r, z: ((Number(r.revenue) || 0) - mean) / std }))
    .filter((r) => Math.abs(r.z) >= threshold)
    .sort((a, b) => Math.abs(b.z) - Math.abs(a.z))
    .slice(0, 5);
}

function normalizeCurrencyToken(v) {
  const s = String(v ?? "").trim().toUpperCase().replace(/\s+/g, "");
  if (!s) return "";
  if (s === "USD" || s === "US$" || s === "$" || s === "ДОЛЛ" || s === "ДОЛЛАР" || s === "ДОЛЛАРОВ" || s === "DOLLAR" || s === "DOLLARS") return "USD";
  if (s === "KZT" || s === "₸" || s === "ТГ" || s === "ТЕНГЕ" || s === "ТЕНГЕ.") return "KZT";
  if (s.includes("KZT") || s.includes("ТЕНГЕ") || s.includes("ТГ")) return "KZT";
  if (s.includes("USD") || s.includes("ДОЛЛ")) return "USD";
  if (s.includes("₸")) return "KZT";
  if (s.includes("$")) return "USD";
  return "";
}

export function detectCurrencyColumn(fields, rows) {
  for (const f of fields) {
    const norm = normalizeName(f);
    if (CURRENCY_HINTS.some((h) => norm.includes(normalizeName(h)))) return f;
  }
  // Also detect by values
  for (const f of fields) {
    const sample = rows.slice(0, 30).map((r) => normalizeCurrencyToken(r[f])).filter(Boolean);
    if (sample.length >= 3) return f;
  }
  return "";
}

export function detectFileCurrency(fields, rows, mapping = {}) {
  const result = { currency: "", source: "unknown", column: "", mixed: false, dominant: "", counts: { USD: 0, KZT: 0 }, mixedRows: 0 };
  const col = detectCurrencyColumn(fields, rows);
  if (col) {
    result.column = col;
    for (const r of rows.slice(0, 200)) {
      const c = normalizeCurrencyToken(r[col]);
      if (c === "USD" || c === "KZT") result.counts[c]++;
    }
    const total = result.counts.USD + result.counts.KZT;
    if (total > 0) {
      result.dominant = result.counts.KZT >= result.counts.USD ? "KZT" : "USD";
      result.currency = result.dominant;
      result.source = "column";
      result.mixed = result.counts.USD > 0 && result.counts.KZT > 0;
      result.mixedRows = result.counts.USD + result.counts.KZT;
      return result;
    }
  }
  // Check headers for currency codes/symbols
  for (const f of fields) {
    const c = normalizeCurrencyToken(f);
    if (c) { result.currency = c; result.source = "header"; return result; }
  }
  // Check first rows for symbols in monetary fields
  const moneyKeys = ["revenue", "unit_price", "cost"];
  for (const key of moneyKeys) {
    const colName = mapping[key];
    if (!colName) continue;
    for (const r of rows.slice(0, 30)) {
      const c = normalizeCurrencyToken(r[colName]);
      if (c) { result.currency = c; result.source = "values"; return result; }
    }
  }
  for (const f of fields) {
    for (const r of rows.slice(0, 20)) {
      const raw = String(r[f] ?? "");
      if (raw.includes("₸") || /тенге/i.test(raw)) { result.currency = "KZT"; result.source = "values"; return result; }
      if (raw.includes("$") || /долл/i.test(raw)) { result.currency = "USD"; result.source = "values"; return result; }
    }
  }
  return result;
}

export function convertMixedCurrencyRows(rawRows, currencyColumn, dominantCurrency, rate) {
  if (!currencyColumn || !rate || rate <= 0) return { rows: rawRows, converted: 0, mixed: false };
  let converted = 0;
  const moneyFields = new Set(["revenue","unit_price","cost","profit","amount","total","sales","price","сумма","выручка","цена","себестоимость"]);
  const rows = rawRows.map((r) => {
    const rowCur = normalizeCurrencyToken(r[currencyColumn]);
    if (!rowCur || rowCur === dominantCurrency) return r;
    const out = { ...r };
    for (const [k, v] of Object.entries(out)) {
      if (k === currencyColumn) continue;
      const nk = normalizeName(k);
      const isMoney = moneyFields.has(nk) || /revenue|price|cost|profit|amount|total|sales|сумм|выруч|цен|себест|затрат/.test(nk);
      if (!isMoney) continue;
      const n = parseNumber(v);
      if (n === null) continue;
      const conv = rowCur === "USD" && dominantCurrency === "KZT" ? n * rate : rowCur === "KZT" && dominantCurrency === "USD" ? n / rate : n;
      out[k] = String(conv);
    }
    converted++;
    return out;
  });
  return { rows, converted, mixed: converted > 0 };
}

export function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
