/**
 * Dynamic data table: search, filters, sort, pagination, totals, CSV export.
 * Locale/currency-aware via data.js and i18n.
 */
import { formatCurrencyPrecise, formatDateShort, esc, getDataCurrency } from "./data.js";
import { t, getLang } from "./i18n.js";
import { getDisplayCurrency, convert } from "./currency.js";

export function createDataTable({ container, rows, pageSize = 15 }) {
  const state = {
    rows: rows || [],
    filtered: [],
    search: "",
    category: "",
    region: "",
    dateFrom: "",
    dateTo: "",
    sortKey: "date",
    sortDir: "desc",
    page: 1,
    pageSize
  };

  const columns = () => [
    { key: "order_id", label: getLang() === "ru" ? "ID заказа" : "Order ID", type: "string" },
    { key: "date", label: getLang() === "ru" ? "Дата" : "Date", type: "date" },
    { key: "product", label: getLang() === "ru" ? "Товар" : "Product", type: "string" },
    { key: "category", label: getLang() === "ru" ? "Категория" : "Category", type: "string" },
    { key: "region", label: getLang() === "ru" ? "Регион" : "Region", type: "string" },
    { key: "channel", label: getLang() === "ru" ? "Канал" : "Channel", type: "string" },
    { key: "quantity", label: getLang() === "ru" ? "Кол-во" : "Qty", type: "number", num: true },
    { key: "unit_price", label: getLang() === "ru" ? "Цена за ед." : "Unit price", type: "number", num: true, money: true },
    { key: "discount", label: getLang() === "ru" ? "Скидка" : "Discount", type: "number", num: true, percent: true },
    { key: "revenue", label: getLang() === "ru" ? "Выручка" : "Revenue", type: "number", num: true, money: true },
    { key: "profit", label: getLang() === "ru" ? "Прибыль" : "Profit", type: "number", num: true, money: true },
    { key: "customer_id", label: getLang() === "ru" ? "Клиент" : "Customer", type: "string" }
  ];

  function loc() { return getLang() === "ru" ? "ru-RU" : "en-US"; }

  function apply() {
    const q = state.search.toLowerCase().trim();
    const from = state.dateFrom ? new Date(state.dateFrom + "T00:00:00Z") : null;
    const to = state.dateTo ? new Date(state.dateTo + "T23:59:59Z") : null;
    state.filtered = state.rows.filter((r) => {
      if (from && (!r.date || r.date < from)) return false;
      if (to && (!r.date || r.date > to)) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.region && r.region !== state.region) return false;
      if (q) {
        const hay = [r.order_id, r.product, r.category, r.region, r.channel, r.customer_id].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const cols = columns();
    const col = cols.find((c) => c.key === state.sortKey) || cols[1];
    state.filtered.sort((a, b) => compare(a, b, col, state.sortDir));
    const totalPages = Math.max(1, Math.ceil(state.filtered.length / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;
    if (state.page < 1) state.page = 1;
  }

  function compare(a, b, col, dir) {
    let va = a[col.key], vb = b[col.key];
    let cmp = 0;
    if (col.type === "number") { cmp = (Number(va) || 0) - (Number(vb) || 0); }
    else if (col.type === "date") { cmp = (va?.getTime() || 0) - (vb?.getTime() || 0); }
    else { cmp = String(va || "").localeCompare(String(vb || ""), getLang() === "ru" ? "ru" : "en", { sensitivity: "base" }); }
    return dir === "asc" ? cmp : -cmp;
  }

  function render() {
    apply();
    const cols = columns();
    const totalPages = Math.max(1, Math.ceil(state.filtered.length / state.pageSize));
    const start = (state.page - 1) * state.pageSize;
    const pageRows = state.filtered.slice(start, start + state.pageSize);
    const totals = computeTotals(state.filtered);

    container.innerHTML = `
      <div class="table-controls">
        <div class="field search-field">
          <label for="table-search">${esc(t("table.search"))}</label>
          <input type="search" id="table-search" placeholder="${esc(t("table.searchPlaceholder"))}" value="${esc(state.search)}">
        </div>
        <div class="field">
          <label for="table-category">${esc(t("table.category"))}</label>
          <select id="table-category"><option value="">${esc(t("table.allCategories"))}</option>${optionsHtml("category")}</select>
        </div>
        <div class="field">
          <label for="table-region">${esc(t("table.region"))}</label>
          <select id="table-region"><option value="">${esc(t("table.allRegions"))}</option>${optionsHtml("region")}</select>
        </div>
        <div class="field">
          <label for="table-from">${esc(t("table.fromDate"))}</label>
          <input type="date" id="table-from" value="${esc(state.dateFrom)}">
        </div>
        <div class="field">
          <label for="table-to">${esc(t("table.toDate"))}</label>
          <input type="date" id="table-to" value="${esc(state.dateTo)}">
        </div>
      </div>
      <div class="table-wrap" tabindex="0" role="region" aria-label="${esc(t("table.ariaTable"))}">
        <table class="data-table">
          <thead><tr>${cols.map(colHead).join("")}</tr></thead>
          <tbody>${pageRows.length ? pageRows.map((r) => rowHtml(r, cols)).join("") : `<tr><td colspan="${cols.length}" style="padding:1.5rem;color:var(--text-muted);">${esc(t("table.noRows"))}</td></tr>`}</tbody>
          <tfoot><tr>${totalsRow(totals, cols)}</tr></tfoot>
        </table>
      </div>
      <div class="table-footer">
        <div>${esc(t("table.showing", { from: pageRows.length ? start + 1 : 0, to: start + pageRows.length, filtered: state.filtered.length.toLocaleString(loc()), total: state.rows.length.toLocaleString(loc()) }))}</div>
        <div class="pagination">
          <button type="button" class="btn btn-ghost btn-sm" data-page="prev" ${state.page <= 1 ? "disabled" : ""}>${esc(t("table.prev"))}</button>
          <span class="mono-num">${esc(t("table.pageOf", { page: state.page, pages: totalPages }))}</span>
          <button type="button" class="btn btn-ghost btn-sm" data-page="next" ${state.page >= totalPages ? "disabled" : ""}>${esc(t("table.next"))}</button>
          <button type="button" class="btn btn-secondary btn-sm" id="export-csv">${esc(t("table.export"))}</button>
        </div>
      </div>
    `;
    bind();
  }

  function optionsHtml(key) {
    const vals = [...new Set(state.rows.map((r) => r[key]).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), getLang() === "ru" ? "ru" : "en"));
    return vals.map((v) => `<option value="${esc(v)}" ${state[key] === v ? "selected" : ""}>${esc(v)}</option>`).join("");
  }

  function colHead(col) {
    const active = state.sortKey === col.key;
    const arrow = active ? (state.sortDir === "asc" ? " ↑" : " ↓") : "";
    const ariaSort = active ? (state.sortDir === "asc" ? "ascending" : "descending") : "none";
    return `<th scope="col" aria-sort="${ariaSort}" class="${col.num ? "num" : ""}"><button type="button" class="sort-btn" data-sort="${col.key}">${esc(col.label)}<span aria-hidden="true">${arrow}</span></button></th>`;
  }

  function cell(col, r) {
    let v = r[col.key];
    if (col.type === "date") v = formatDateShort(v);
    else if (col.percent) v = ((Number(v) || 0) * 100).toFixed(1) + "%";
    else if (col.money) v = formatCurrencyPrecise(v);
    else if (col.type === "number") v = (Number(v) || 0).toLocaleString(loc());
    else v = v ?? "";
    return `<td class="${col.num ? "num" : ""}">${esc(String(v))}</td>`;
  }

  function rowHtml(r, cols) { return `<tr>${cols.map((c) => cell(c, r)).join("")}</tr>`; }

  function computeTotals(rows) {
    return {
      quantity: rows.reduce((a, r) => a + (Number(r.quantity) || 0), 0),
      revenue: rows.reduce((a, r) => a + (Number(r.revenue) || 0), 0),
      profit: rows.reduce((a, r) => a + (Number(r.profit) || 0), 0)
    };
  }

  function totalsRow(totals, cols) {
    return cols.map((c) => {
      if (c.key === "order_id") return `<td>${esc(t("table.totals", { count: state.filtered.length.toLocaleString(loc()) }))}</td>`;
      if (c.key === "quantity") return `<td class="num">${totals.quantity.toLocaleString(loc())}</td>`;
      if (c.key === "revenue") return `<td class="num">${formatCurrencyPrecise(totals.revenue)}</td>`;
      if (c.key === "profit") return `<td class="num">${formatCurrencyPrecise(totals.profit)}</td>`;
      return `<td></td>`;
    }).join("");
  }

  function bind() {
    container.querySelector("#table-search")?.addEventListener("input", (e) => { state.search = e.target.value; state.page = 1; render(); });
    container.querySelector("#table-category")?.addEventListener("change", (e) => { state.category = e.target.value; state.page = 1; render(); });
    container.querySelector("#table-region")?.addEventListener("change", (e) => { state.region = e.target.value; state.page = 1; render(); });
    container.querySelector("#table-from")?.addEventListener("change", (e) => { state.dateFrom = e.target.value; state.page = 1; render(); });
    container.querySelector("#table-to")?.addEventListener("change", (e) => { state.dateTo = e.target.value; state.page = 1; render(); });
    container.querySelectorAll("[data-sort]").forEach((btn) => btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-sort");
      if (state.sortKey === key) state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
      else { state.sortKey = key; state.sortDir = key === "date" ? "desc" : "asc"; }
      render();
    }));
    container.querySelectorAll("[data-page]").forEach((btn) => btn.addEventListener("click", () => {
      const dir = btn.getAttribute("data-page");
      const totalPages = Math.max(1, Math.ceil(state.filtered.length / state.pageSize));
      if (dir === "prev" && state.page > 1) state.page--;
      if (dir === "next" && state.page < totalPages) state.page++;
      render();
    }));
    container.querySelector("#export-csv")?.addEventListener("click", exportCSV);
  }

  function exportCSV() {
    apply();
    const cols = columns();
    const displayCur = getDisplayCurrency();
    const fileCur = getDataCurrency();
    // Export values in displayed currency; include currency code in numeric money headers
    const headers = cols.map((c) => {
      if (c.money) return `${c.key}_${displayCur}`;
      if (c.key === "quantity") return "quantity";
      return c.key;
    });
    const lines = [headers.join(",")];
    for (const r of state.filtered) {
      lines.push(cols.map((c) => csvCell(r, c, fileCur, displayCur)).join(","));
    }
    const bom = "\uFEFF";
    const blob = new Blob([bom + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "filtered-sales-data.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function csvCell(r, col, fileCur, displayCur) {
    let v = r[col.key];
    if (col.type === "date") v = v ? v.toISOString().slice(0, 10) : "";
    else if (col.percent) v = (Number(v) || 0).toFixed(4);
    else if (col.money) {
      const n = Number(v) || 0;
      const converted = convert(n, fileCur, displayCur);
      v = displayCur === "KZT" ? Math.round(converted) : Number(converted.toFixed(2));
    } else if (col.type === "number") v = (Number(v) || 0);
    else v = v ?? "";
    const s = String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  return {
    render,
    setRows(rows) { state.rows = rows || []; state.page = 1; render(); },
    setFilters(filters) {
      if ("search" in filters) state.search = filters.search;
      if ("category" in filters) state.category = filters.category;
      if ("region" in filters) state.region = filters.region;
      if ("dateFrom" in filters) state.dateFrom = filters.dateFrom;
      if ("dateTo" in filters) state.dateTo = filters.dateTo;
      state.page = 1;
      render();
    },
    getFiltered() { apply(); return state.filtered; }
  };
}
