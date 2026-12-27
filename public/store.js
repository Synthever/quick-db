export const KEYS = Object.freeze({
  theme: 'qd-theme',
  pageSize: 'qd-page-size',
  maskDefault: 'qd-mask-default',
  mask: 'qd-mask',
  saved: 'qd-saved',
  history: 'qd-history',
  console: 'qd-console',
  sidebar: 'qd-sidebar',
});

export function getStored(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function setStored(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage disabled or full: settings are best-effort
  }
}

export function normalizeSaved(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry) => entry && typeof entry === 'object' && typeof entry.name === 'string' && typeof entry.sql === 'string')
    .map((entry) => ({
      id: typeof entry.id === 'string' ? entry.id : '',
      name: entry.name,
      sql: entry.sql,
    }));
}

export function normalizeHistory(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry) => entry && typeof entry === 'object' && typeof entry.sql === 'string')
    .map((entry) => ({
      sql: entry.sql,
      ok: Boolean(entry.ok),
      at: typeof entry.at === 'string' ? entry.at : '',
    }));
}
