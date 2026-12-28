import { quoteIdent } from '../db.js';

export { quoteIdent };

const NUMERIC_INT = /^[+-]?\d+$/;
const NUMERIC_REAL = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

export function sanitizeTableName(base) {
  const cleaned = String(base ?? '').replace(/[^A-Za-z0-9_]/g, '_');
  if (cleaned === '') return 't_data';
  if (/^[0-9]/.test(cleaned)) return `t_${cleaned}`;
  return cleaned;
}

export function uniqueTableName(conn, base) {
  const exists = conn.prepare('SELECT 1 AS found FROM sqlite_master WHERE name = ?');
  let name = base;
  let suffix = 2;
  while (exists.get(name)) {
    name = `${base}_${suffix}`;
    suffix++;
  }
  return name;
}

export function normalizeHeaders(row) {
  const kept = [];
  const taken = new Set();
  row.forEach((cell, index) => {
    let name = String(cell ?? '').trim();
    const duplicate = name === '' || taken.has(name.toLowerCase());
    if (duplicate) {
      name = `c${index + 1}`;
      while (taken.has(name.toLowerCase())) name += '_';
    }
    taken.add(name.toLowerCase());
    kept.push(name);
  });
  return kept;
}

export function inferColumnType(values) {
  let seen = 0;
  let allInt = true;
  let allReal = true;
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue;
    seen++;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        allInt = false;
        allReal = false;
      } else if (!Number.isInteger(value)) {
        allInt = false;
      }
      continue;
    }
    const text = String(value);
    if (NUMERIC_INT.test(text)) {
      if (!Number.isSafeInteger(Number(text))) {
        allInt = false;
        allReal = false;
      }
      continue;
    }
    allInt = false;
    if (!NUMERIC_REAL.test(text)) allReal = false;
  }
  if (seen === 0) return 'TEXT';
  if (allInt) return 'INTEGER';
  if (allReal) return 'REAL';
  return 'TEXT';
}

export function coerceCell(value, type) {
  if (value === null || value === undefined || value === '') return null;
  if (type === 'INTEGER') {
    const parsed = Number.parseInt(value, 10);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (type === 'REAL') {
    const parsed = Number.parseFloat(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return typeof value === 'string' ? value : String(value);
}

export function createTable(conn, table, columns) {
  const defs = columns.map((c) => `${quoteIdent(c.name)} ${c.type}`).join(', ');
  conn.exec(`CREATE TABLE ${quoteIdent(table)} (${defs})`);
}

export function insertRows(conn, table, columns, rows) {
  if (rows.length === 0) return 0;
  const names = columns.map((c) => quoteIdent(c.name)).join(', ');
  const marks = columns.map(() => '?').join(', ');
  const stmt = conn.prepare(`INSERT INTO ${quoteIdent(table)} (${names}) VALUES (${marks})`);
  for (const row of rows) {
    stmt.run(...columns.map((column, index) => coerceCell(row[index], column.type)));
  }
  return rows.length;
}
