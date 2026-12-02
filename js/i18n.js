import en from "./i18n/en.js";
import ru from "./i18n/ru.js";

const DICTS = { en, ru };
const STORAGE_KEY = "vl_lang";
const listeners = new Set();
const pluralRules = {
  en: new Intl.PluralRules("en"),
  ru: new Intl.PluralRules("ru"),
};
let lang = "en";

function safeGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function safeSet(key, value) { try { localStorage.setItem(key, value); } catch {} }

function detectInitial() {
  const params = new URLSearchParams(window.location.search);
  const urlLang = (params.get("lang") || "").toLowerCase();
  if (urlLang === "en" || urlLang === "ru") { lang = urlLang; return; }
  const saved = safeGet(STORAGE_KEY);
  if (saved === "en" || saved === "ru") { lang = saved; return; }
  const nav = (navigator.language || "").toLowerCase();
  lang = (nav.startsWith("ru") || nav.startsWith("kk")) ? "ru" : "en";
}

detectInitial();

export function getLang() { return lang; }
export function getLocale() { return lang === "ru" ? "ru-RU" : "en-US"; }

export function setLang(next) {
  if (next !== "en" && next !== "ru") return;
  if (lang === next) return;
  lang = next;
  safeSet(STORAGE_KEY, lang);
  applyToDocument();
  notify();
}

export function subscribe(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

function notify() {
  listeners.forEach((cb) => { try { cb(lang); } catch (e) { console.error(e); } });
}

function resolveKey(dict, key) {
  return key.split(".").reduce((obj, part) => (obj && obj[part] != null ? obj[part] : undefined), dict);
}

function formatValue(value, params) {
  if (value == null) return undefined;
  if (typeof value === "object" && !Array.isArray(value)) {
    // plural object: {one, few, many, other} or {one, other}
    const count = params?.count ?? params?.n ?? 0;
    const rule = (pluralRules[lang] || pluralRules.en).select(Number(count));
    const template = value[rule] ?? value.other ?? value.one ?? "";
    return interpolate(String(template), params);
  }
  if (typeof value === "string") return interpolate(value, params);
  return String(value);
}

function interpolate(str, params) {
  if (!params) return str;
  return str.replace(/\{(\w+)\}/g, (_, k) => (params[k] != null ? String(params[k]) : `{${k}}`));
}

export function t(key, params) {
  const dict = DICTS[lang] || DICTS.en;
  const fallback = DICTS.en;
  let value = resolveKey(dict, key);
  if (value === undefined) value = resolveKey(fallback, key);
  const out = formatValue(value, params);
  return out !== undefined ? out : key;
}

export function applyToDocument(root = document) {
  document.documentElement.lang = lang;
  // title & description from data attributes on <html>
  const titleKey = document.documentElement.dataset.i18nTitle;
  if (titleKey) document.title = t(titleKey);
  const descKey = document.documentElement.dataset.i18nDesc;
  if (descKey) {
    const desc = document.querySelector('meta[name="description"]');
    if (desc) desc.setAttribute("content", t(descKey));
    const ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc) ogDesc.setAttribute("content", t(descKey));
  }
  const ogTitleKey = document.documentElement.dataset.i18nOgTitle;
  if (ogTitleKey) {
    const og = document.querySelector('meta[property="og:title"]');
    if (og) og.setAttribute("content", t(ogTitleKey));
  }

  root.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (!key) return;
    const attr = el.getAttribute("data-i18n-mode");
    const val = t(key);
    if (attr === "html") el.innerHTML = val;
    else el.textContent = val;
  });

  root.querySelectorAll("[data-i18n-html]").forEach((el) => {
    const key = el.getAttribute("data-i18n-html");
    if (!key) return;
    el.innerHTML = t(key);
  });

  root.querySelectorAll("[data-i18n-attr]").forEach((el) => {
    const spec = el.getAttribute("data-i18n-attr") || "";
    spec.split(";").map((s) => s.trim()).filter(Boolean).forEach((pair) => {
      const idx = pair.indexOf(":");
      if (idx === -1) return;
      const attr = pair.slice(0, idx).trim();
      const key = pair.slice(idx + 1).trim();
      if (attr && key) el.setAttribute(attr, t(key));
    });
  });
}

export function initI18n() {
  applyToDocument();
  // apply once on load for default lang too
}

export function getDict() { return DICTS[lang] || DICTS.en; }