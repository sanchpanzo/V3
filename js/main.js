import { initChatbot } from "./chatbot.js";
import { initI18n, t, getLang, setLang, subscribe as subscribeLang } from "./i18n.js";
import { getDisplayCurrency, setDisplayCurrency, getRateMeta, renderMoneyNodes, subscribe as subscribeCurrency, initRates, CURRENCY_OPTIONS } from "./currency.js";

const LANG_OPTIONS = ["en", "ru"];

export function initShared({ getRows, getDatasetLabel, mode } = {}) {
  initI18n();
  initNav();
  initHeaderControls();
  initChatbot({ getRows, getDatasetLabel, mode: mode || "site" });
  renderMoneyNodes();
  updateRateLine();
  updateCaptionLinks();
  subscribeLang(() => { updateHeaderControls(); renderMoneyNodes(); updateRateLine(); updateCaptionLinks(); document.dispatchEvent(new CustomEvent("vl:langchange", { detail: { lang: getLang() } })); });
  subscribeCurrency(() => { updateHeaderControls(); renderMoneyNodes(); updateRateLine(); document.dispatchEvent(new CustomEvent("vl:currencychange", { detail: { currency: getDisplayCurrency() } })); });
  initRates(); // async, notifies on completion
}

function initNav() {
  const toggle = document.querySelector(".nav-toggle");
  const nav = document.getElementById("site-nav");
  if (!toggle || !nav) return;
  const syncToggle = () => {
    const open = nav.classList.contains("open");
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? t("nav.menuClose") : t("nav.menuOpen"));
  };
  toggle.addEventListener("click", () => {
    nav.classList.toggle("open");
    syncToggle();
  });
  document.addEventListener("click", (e) => {
    if (!nav.classList.contains("open")) return;
    if (e.target.closest(".nav-wrap")) return;
    nav.classList.remove("open");
    syncToggle();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && nav.classList.contains("open")) {
      nav.classList.remove("open");
      syncToggle();
      toggle.focus();
    }
  });
  subscribeLang(syncToggle);
  syncToggle();
}

function initHeaderControls() {
  const nav = document.getElementById("site-nav");
  const wrap = nav?.closest(".nav-wrap");
  if (!nav || !wrap || wrap.querySelector(".header-controls")) return;
  const controls = document.createElement("div");
  controls.className = "header-controls";
  controls.innerHTML = `
    <label class="header-select-wrap">
      <span class="sr-only">${t("nav.language")}</span>
      <select class="header-select" id="lang-select" aria-label="${t("nav.language")}"></select>
    </label>
    <label class="header-select-wrap">
      <span class="sr-only">${t("nav.currency")}</span>
      <select class="header-select" id="currency-select" aria-label="${t("nav.currency")}"></select>
    </label>
    <span class="rate-status-note" id="rate-status-note" aria-live="polite"></span>
  `;
  wrap.appendChild(controls);

  const langSelect = controls.querySelector("#lang-select");
  const curSelect = controls.querySelector("#currency-select");

  langSelect.addEventListener("change", () => setLang(langSelect.value));
  curSelect.addEventListener("change", () => setDisplayCurrency(curSelect.value));

  updateHeaderControls();
}

function updateHeaderControls() {
  const controls = document.querySelector(".header-controls");
  if (!controls) return;
  const lang = getLang();
  const cur = getDisplayCurrency();

  const langSelect = controls.querySelector("#lang-select");
  if (langSelect) {
    langSelect.setAttribute("aria-label", t("nav.language"));
    const prev = langSelect.value;
    langSelect.innerHTML = LANG_OPTIONS.map((l) => `<option value="${l}">${l.toUpperCase()}</option>`).join("");
    langSelect.value = LANG_OPTIONS.includes(lang) ? lang : "en";
    if (!langSelect.value && prev) langSelect.value = prev;
    const sr = langSelect.closest("label")?.querySelector(".sr-only");
    if (sr) sr.textContent = t("nav.language");
  }

  const curSelect = controls.querySelector("#currency-select");
  if (curSelect) {
    curSelect.setAttribute("aria-label", t("nav.currency"));
    curSelect.innerHTML = CURRENCY_OPTIONS.map((c) => `<option value="${c}">${c}</option>`).join("");
    curSelect.value = CURRENCY_OPTIONS.includes(cur) ? cur : "USD";
    const sr = curSelect.closest("label")?.querySelector(".sr-only");
    if (sr) sr.textContent = t("nav.currency");
  }

  const note = controls.querySelector("#rate-status-note");
  if (note) {
    const meta = getRateMeta();
    if (meta.status === "no-cache" && cur === "USD") {
      note.textContent = t("currency.rateUnavailable");
      note.hidden = false;
    } else if (meta.stale && cur !== "USD") {
      note.textContent = t("currency.rateStale", { date: meta.updated || meta.date || "" });
      note.hidden = false;
    } else {
      note.textContent = "";
      note.hidden = true;
    }
  }
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function updateRateLine() {
  const line = document.getElementById("rate-line");
  if (!line) return;
  const cur = getDisplayCurrency();
  const meta = getRateMeta();
  const shouldShow = cur !== "USD" || meta.status === "no-cache" || meta.stale;
  if (!shouldShow) { line.hidden = true; line.textContent = ""; return; }

  const locale = getLang() === "ru" ? "ru-RU" : "en-US";
  const rateFmt = meta.rate > 0 ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(meta.rate) : "";
  const date = meta.updated || meta.date || "";
  const attr = `<a href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer">ExchangeRate-API</a>`;

  let text = "";
  if (meta.status === "no-cache") {
    text = escapeHtml(t("currency.rateUnavailable"));
  } else if (cur !== "USD" && rateFmt) {
    text = `USD → ${escapeHtml(cur)}: 1 USD = ${escapeHtml(rateFmt)} ${escapeHtml(cur)}`;
    if (date) text += ` (${escapeHtml(t("currency.updatedOn", { date }))})`;
    if (meta.stale) text += ` — ${escapeHtml(t("currency.rateStaleShort"))}`;
  } else if (meta.stale) {
    text = escapeHtml(t("currency.rateStale", { date }));
  }

  if (text) text += ` · ${attr}`;
  line.innerHTML = text;
  line.hidden = !text;
}

function updateCaptionLinks() {
  const link = document.getElementById("caption-vtt-link");
  if (!link) return;
  const ru = getLang() === "ru";
  const href = ru ? link.getAttribute("data-caption-ru") : link.getAttribute("data-caption-en");
  if (href) { link.href = href; link.textContent = href.split("/").pop(); }
}
