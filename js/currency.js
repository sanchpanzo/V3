import { getLang, subscribe as subscribeLang } from "./i18n.js";

export const CURRENCY_OPTIONS = ["USD", "KZT"];

const STORAGE_KEY = "vl_display_currency";
const RATE_CACHE_KEY = "vl_usd_rates_cache_v1";
const RATE_TTL_MS = 12 * 60 * 60 * 1000;
const RATE_URL = "https://open.er-api.com/v6/latest/USD";

const listeners = new Set();
let displayCurrency = "USD";
let rateCache = loadRateCache(); // { rates: {KZT:...}, time: number }
let rateStatus = { state: "idle", stale: false, message: "" }; // idle|loading|ok|stale|error|no-cache
let fetchPromise = null;

function safeGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function safeSet(key, value) { try { localStorage.setItem(key, value); } catch {} }

function loadRateCache() {
  try {
    const raw = safeGet(RATE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (!parsed.rates || typeof parsed.rates !== "object") return null;
    if (!Number.isFinite(Number(parsed.time))) return null;
    return { rates: parsed.rates, time: Number(parsed.time) };
  } catch { return null; }
}

function saveRateCache(cache) { safeSet(RATE_CACHE_KEY, JSON.stringify(cache)); }

function readInitial() {
  const params = new URLSearchParams(window.location.search);
  const urlCur = (params.get("cur") || "").toUpperCase();
  const saved = (safeGet(STORAGE_KEY) || "").toUpperCase();
  const pick = CURRENCY_OPTIONS.includes(urlCur) ? urlCur : (CURRENCY_OPTIONS.includes(saved) ? saved : "USD");
  displayCurrency = pick;
}
readInitial();
subscribeLang(() => notify());

function isCacheFresh(cache) { return !!cache && (Date.now() - cache.time) < RATE_TTL_MS; }

function cacheDateLabel(time) {
  const d = new Date(Number(time) || Date.now());
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

export async function initRates() {
  if (isCacheFresh(rateCache)) {
    rateStatus = { state: "ok", stale: false, message: "" };
    notify();
    return;
  }
  await fetchRates();
}

async function fetchRates() {
  if (fetchPromise) return fetchPromise;
  fetchPromise = (async () => {
    rateStatus = { ...rateStatus, state: "loading" };
    try {
      const res = await fetch(RATE_URL, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data?.result !== "success" || !data?.rates || typeof data.rates !== "object") throw new Error("Bad rate response");
      rateCache = { rates: data.rates, time: Date.now() };
      saveRateCache(rateCache);
      rateStatus = { state: "ok", stale: false, message: "" };
    } catch (err) {
      if (rateCache && rateCache.rates) {
        rateStatus = { state: "stale", stale: true, message: `Rate may be outdated (updated: ${cacheDateLabel(rateCache.time)})` };
      } else {
        rateStatus = { state: "no-cache", stale: false, message: "Exchange rate unavailable. Showing USD." };
        displayCurrency = "USD";
        safeSet(STORAGE_KEY, "USD");
      }
    } finally {
      fetchPromise = null;
      notify();
    }
  })();
  return fetchPromise;
}

export function getRate(currency = getDisplayCurrency()) {
  const cur = String(currency || "USD").toUpperCase();
  if (cur === "USD") return 1;
  const rate = Number(rateCache?.rates?.[cur]);
  return Number.isFinite(rate) && rate > 0 ? rate : 0;
}

export function getConfiguredRate() { // compat
  const cur = getDisplayCurrency();
  if (cur === "USD") return 1;
  return getRate(cur);
}

export function getRateMeta() {
  const cur = getDisplayCurrency();
  const rate = getRate(cur);
  const cachedAt = rateCache?.time ? cacheDateLabel(rateCache.time) : "";
  return {
    rate: cur === "USD" ? 1 : rate,
    date: cachedAt,
    source: "ExchangeRate-API (open.er-api.com)",
    sourceUrl: "https://www.exchangerate-api.com",
    isManual: false,
    isMissing: cur !== "USD" && rate <= 0,
    stale: !!rateStatus.stale,
    status: rateStatus.state,
    message: rateStatus.message,
    updated: cachedAt,
  };
}

export function setManualRate() { return false; } // compat no-op; live rates used

export function getDisplayCurrency() { return displayCurrency; }

export function setDisplayCurrency(cur) {
  const next = String(cur || "").toUpperCase();
  if (!CURRENCY_OPTIONS.includes(next)) return;
  if (displayCurrency === next) return;
  displayCurrency = next;
  safeSet(STORAGE_KEY, next);
  notify();
  if (next !== "USD" && !isCacheFresh(rateCache)) fetchRates();
}

export function convert(amount, fromCurrency, toCurrency = getDisplayCurrency()) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return 0;
  const from = String(fromCurrency || "USD").toUpperCase();
  let to = String(toCurrency || "USD").toUpperCase();
  if (from === to) return n;
  const fromRate = from === "USD" ? 1 : getRate(from); // 1 USD = fromRate FROM
  let toRate = to === "USD" ? 1 : getRate(to);         // 1 USD = toRate TO
  if (from !== "USD" && fromRate <= 0) return n;
  if (to !== "USD" && toRate <= 0) { to = "USD"; toRate = 1; } // fallback: no rate, show USD
  const usd = from === "USD" ? n : n / fromRate;
  return to === "USD" ? usd : usd * toRate;
}

function locale() { return getLang() === "ru" ? "ru-RU" : "en-US"; }

export function formatMoney(amount, sourceCurrency = "USD", opts = {}) {
  let display = String(opts.displayCurrency || getDisplayCurrency()).toUpperCase();
  if (display !== "USD" && getRate(display) <= 0) display = "USD";
  const value = convert(amount, sourceCurrency, display);
  const abs = Math.abs(value);
  const decimals = display === "KZT"
    ? (opts.decimals != null ? opts.decimals : 0)
    : (opts.decimals != null ? opts.decimals : (abs !== 0 && abs < 100 ? 2 : 2));
  try {
    return new Intl.NumberFormat(locale(), {
      style: "currency",
      currency: display,
      currencyDisplay: "symbol",
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(value);
  } catch {
    const num = new Intl.NumberFormat(locale(), { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);
    return display === "USD" ? `$${num}` : `${num} ₸`;
  }
}

export function formatMoneyCompact(amount, sourceCurrency = "USD", opts = {}) {
  let display = String(opts.displayCurrency || getDisplayCurrency()).toUpperCase();
  if (display !== "USD" && getRate(display) <= 0) display = "USD";
  const value = convert(amount, sourceCurrency, display);
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  let n = abs;
  let suffix = "";
  if (abs >= 1_000_000_000) { n = abs / 1_000_000_000; suffix = getLang() === "ru" ? " млрд" : "B"; }
  else if (abs >= 1_000_000) { n = abs / 1_000_000; suffix = getLang() === "ru" ? " млн" : "M"; }
  else if (abs >= 1_000) { n = abs / 1_000; suffix = getLang() === "ru" ? " тыс." : "K"; }
  const digits = n >= 100 || suffix === "" ? (display === "KZT" ? 0 : 0) : 1;
  const num = new Intl.NumberFormat(locale(), { minimumFractionDigits: 0, maximumFractionDigits: digits }).format(n);
  const body = `${num}${suffix}`;
  if (display === "USD") return locale() === "ru-RU" ? `${sign}${body} $` : `${sign}$${body}`;
  return locale() === "ru-RU" ? `${sign}${body} ₸` : `${sign}₸${body}`;
}

export function formatPercent(value, digits = 1) {
  const n = (Number(value) || 0) * 100;
  return `${new Intl.NumberFormat(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n)}%`;
}

export function formatNumberLocale(value, digits = 0) {
  return new Intl.NumberFormat(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(value) || 0);
}

export function formatDateLocale(date, options) {
  const d = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(d.getTime())) return String(date ?? "");
  const opts = options || { year: "numeric", month: "short", day: "2-digit", timeZone: "UTC" };
  return new Intl.DateTimeFormat(locale(), opts).format(d);
}

export function formatDateShortLocale(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(d.getTime())) return "";
  if (getLang() === "ru") {
    return new Intl.DateTimeFormat("ru-RU", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "UTC" }).format(d);
  }
  return new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "2-digit", timeZone: "UTC" }).format(d);
}

export function subscribe(callback) { listeners.add(callback); return () => listeners.delete(callback); }
function notify() { listeners.forEach((cb) => { try { cb({ currency: displayCurrency, lang: getLang(), rate: getRateMeta() }); } catch (e) { console.error(e); } }); }

export function renderMoneyNodes(root = document) {
  root.querySelectorAll("[data-money]").forEach((node) => {
    const amount = Number(node.getAttribute("data-amount"));
    const source = node.getAttribute("data-currency") || "USD";
    const decimalsAttr = node.getAttribute("data-decimals");
    const opts = {};
    if (decimalsAttr !== null && decimalsAttr !== "") opts.decimals = Number(decimalsAttr);
    node.textContent = node.hasAttribute("data-compact") ? formatMoneyCompact(amount, source, opts) : formatMoney(amount, source, opts);
  });
}

subscribe(() => renderMoneyNodes());
