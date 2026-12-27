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
