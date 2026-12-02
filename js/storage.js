/**
 * Browser-only persistence for one uploaded CSV and its analysis settings.
 * IndexedDB is used because CSV text can exceed the small localStorage quota.
 */

const DB_NAME = "verdant-ledger";
const DB_VERSION = 1;
const STORE_NAME = "datasets";
const RECORD_KEY = "current";

export const SCHEMA_VERSION = 2;
export const STORAGE_ERROR_MESSAGE = "Could not save the file in this browser. The analysis works for this session only.";

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined" || !indexedDB) {
      reject(new Error("IndexedDB is unavailable"));
      return;
    }
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open IndexedDB"));
    request.onblocked = () => reject(new Error("IndexedDB is blocked"));
  });
}

// All public calls below catch their own errors: a storage failure must never
// stop the current analysis session.
function runStore(mode, action) {
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    const done = (value) => { try { db.close(); } catch { /* ignore */ } resolve(value); };
    const fail = (err) => { try { db.close(); } catch { /* ignore */ } reject(err); };
    let transaction;
    try {
      transaction = db.transaction(STORE_NAME, mode);
    } catch (err) {
      fail(err);
      return;
    }
    const store = transaction.objectStore(STORE_NAME);
    let request;
    try {
      request = action(store, transaction);
    } catch (err) {
      try { transaction.abort(); } catch { /* ignore */ }
      fail(err);
      return;
    }
    transaction.oncomplete = () => done(request?.result);
    transaction.onerror = () => fail(transaction.error || request?.error || new Error("IndexedDB transaction failed"));
    transaction.onabort = () => fail(transaction.error || new Error("IndexedDB transaction aborted"));
  }));
}

function errorMessage(err) {
  return err && err.message ? err.message : String(err || "Unknown storage error");
}

function normalizeFilters(filters) {
  const f = filters && typeof filters === "object" ? filters : {};
  return {
    dateFrom: String(f.dateFrom ?? ""),
    dateTo: String(f.dateTo ?? ""),
    category: String(f.category ?? ""),
    region: String(f.region ?? "")
  };
}

function isValidRecord(record) {
  return !!record
    && typeof record === "object"
    && typeof record.fileName === "string"
    && typeof record.csvText === "string"
    && record.csvText.length > 0
    && record.mapping && typeof record.mapping === "object"
    && Number.isFinite(Number(record.rowCount));
}

function normalizeFileCurrency(cur) {
  return cur === "KZT" || cur === "USD" ? cur : "USD";
}

export async function saveDataset({ fileName, savedAt, rowCount, csvText, mapping, filters, fileCurrency }) {
  try {
    const record = {
      schemaVersion: SCHEMA_VERSION,
      fileName: String(fileName || "uploaded.csv"),
      savedAt: savedAt || new Date().toISOString(),
      rowCount: Number(rowCount) || 0,
      csvText: String(csvText || ""),
      mapping: { ...(mapping || {}) },
      filters: normalizeFilters(filters),
      fileCurrency: normalizeFileCurrency(fileCurrency)
    };
    if (!record.csvText) throw new Error("No CSV text to save");
    await runStore("readwrite", (store) => store.put(record, RECORD_KEY));
    return { ok: true, record };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

export async function loadDataset() {
  try {
    const record = await runStore("readonly", (store) => store.get(RECORD_KEY));
    if (!record) return { ok: true, record: null };
    if (record.schemaVersion !== SCHEMA_VERSION || !isValidRecord(record)) {
      await clearDataset();
      return { ok: true, record: null, invalid: true };
    }
    return { ok: true, record };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

export async function clearDataset() {
  try {
    await runStore("readwrite", (store) => store.delete(RECORD_KEY));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

export async function updateFilters(filters) {
  try {
    await runStore("readwrite", (store) => {
      const request = store.get(RECORD_KEY);
      // Do not create a record from a filter change alone: only an analyzed
      // user upload is ever stored.
      request.onsuccess = () => {
        const record = request.result;
        if (!record || record.schemaVersion !== SCHEMA_VERSION) return;
        store.put({ ...record, filters: normalizeFilters(filters) }, RECORD_KEY);
      };
      return request;
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}
