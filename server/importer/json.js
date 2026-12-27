import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { HttpError } from '../errors.js';
import { inferColumnType, createTable, insertRows, normalizeHeaders } from './common.js';

const MAX_BYTES = 200 * 1024 * 1024;
const BATCH = 1000;

function mapValue(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

function asItem(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { value };
  return value;
}

function checkSize(filePath, maxBytes) {
  if (statSync(filePath).size > maxBytes) {
    throw new HttpError(413, 'TOO_LARGE', 'file is too large to import');
  }
}

function buildColumns(keys, samples) {
  const names = normalizeHeaders(keys);
  return keys.map((key, index) => ({
    name: names[index],
    type: inferColumnType(samples.get(key) ?? []),
  }));
}

function rowFor(keys, item) {
  return keys.map((key) => mapValue(item[key]));
}

export async function importJson({ filePath, ndjson = false, conn, tableName, maxBytes = MAX_BYTES }) {
  checkSize(filePath, maxBytes);
  if (ndjson) return importNdjson({ filePath, conn, tableName });
  return importPlainJson({ filePath, conn, tableName });
}

function importPlainJson({ filePath, conn, tableName }) {
  let root;
  try {
    root = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new HttpError(400, 'BAD_JSON', err.message);
  }
  const items = (Array.isArray(root) ? root : [root]).map(asItem);
  const keys = [];
  const seen = new Set();
  const samples = new Map();
  const rows = [];
  for (const item of items) {
    for (const [key, value] of Object.entries(item)) {
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
        samples.set(key, []);
      }
      const bucket = samples.get(key);
      if (bucket.length < BATCH) bucket.push(mapValue(value));
    }
    rows.push(rowFor(keys, item));
  }
  if (keys.length === 0) return { table: tableName, okCount: 0 };
  // Rows built before later keys appeared are padded by insertRows (missing cells become NULL)
  const columns = buildColumns(keys, samples);
  createTable(conn, tableName, columns);
  conn.exec('BEGIN');
  try {
    const okCount = insertRows(conn, tableName, columns, rows);
    conn.exec('COMMIT');
    return { table: tableName, okCount };
  } catch (err) {
    try {
      conn.exec('ROLLBACK');
    } catch {
      // transaction already gone
    }
    throw err;
  }
}

async function importNdjson({ filePath, conn, tableName }) {
  const keys = [];
  const seen = new Set();
  const samples = new Map();

  for await (const line of readLines(filePath)) {
    if (line.trim() === '') continue;
    const item = asItem(JSON.parse(line));
    for (const [key, value] of Object.entries(item)) {
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
        samples.set(key, []);
      }
      const bucket = samples.get(key);
      if (bucket.length < BATCH) bucket.push(mapValue(value));
    }
  }
  if (keys.length === 0) return { table: tableName, okCount: 0 };

  const columns = buildColumns(keys, samples);
  createTable(conn, tableName, columns);
  conn.exec('BEGIN');
  let okCount = 0;
  let batch = [];
  try {
    for await (const line of readLines(filePath)) {
      if (line.trim() === '') continue;
      batch.push(rowFor(keys, asItem(JSON.parse(line))));
      if (batch.length >= BATCH) {
        okCount += insertRows(conn, tableName, columns, batch);
        batch = [];
      }
    }
    if (batch.length > 0) okCount += insertRows(conn, tableName, columns, batch);
    conn.exec('COMMIT');
  } catch (err) {
    try {
      conn.exec('ROLLBACK');
    } catch {
      // transaction already gone
    }
    throw err;
  }
  return { table: tableName, okCount };
}

function readLines(filePath) {
  return createInterface({ input: createReadStream(filePath), crlfDelay: Infinity });
}
