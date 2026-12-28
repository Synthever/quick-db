import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { finished } from 'node:stream/promises';
import { HttpError } from './errors.js';
import { quoteIdent, resolveTable, tableColumns } from './db.js';

const FORMATS = new Set(['csv', 'json', 'sql', 'sqlite']);

const CONTENT_TYPES = {
  csv: 'text/csv; charset=utf-8',
  json: 'application/json; charset=utf-8',
  sql: 'application/sql; charset=utf-8',
  sqlite: 'application/vnd.sqlite3',
};

function timestamp() {
  return new Date().toISOString().replace(/\.\d+Z$/, '').replace(/[-:]/g, '').replace('T', '-');
}

function sanitizeBase(name) {
  const cleaned = String(name ?? '').replace(/[^A-Za-z0-9_.-]/g, '_');
  return cleaned === '' ? 'export' : cleaned;
}

function normalizeForCompare(path) {
  return process.platform === 'win32' ? path.toLowerCase() : path;
}

function isProtectedPath(target, registry, dataDir) {
  const wanted = normalizeForCompare(target);
  for (const entry of registry.entries()) {
    for (const path of [entry.path, entry.sourcePath]) {
      if (path && normalizeForCompare(resolve(path)) === wanted) return true;
    }
  }
  const rel = relative(resolve(dataDir), target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function write(stream, chunk) {
  if (stream.write(chunk)) return Promise.resolve();
  return once(stream, 'drain');
}

function cellText(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Uint8Array) return Buffer.from(value).toString('hex');
  return String(value);
}

function csvField(text) {
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  if (value instanceof Uint8Array) return `X'${Buffer.from(value).toString('hex')}'`;
  if (typeof value === 'number' || typeof value === 'bigint') {
    return Number.isFinite(Number(value)) ? String(value) : 'NULL';
  }
  return `'${String(value).replace(/'/g, "''")}'`;
}

function jsonValue(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Uint8Array) return Buffer.from(value).toString('hex');
  if (typeof value === 'bigint') return Number(value);
  return value;
}

async function writeCsv(stream, conn, table) {
  const columns = tableColumns(conn, table);
  await write(stream, `${columns.map((c) => csvField(c.name)).join(',')}\n`);
  for (const row of conn.prepare(`SELECT * FROM ${quoteIdent(table)}`).iterate()) {
    const line = columns.map((c) => csvField(cellText(row[c.name]))).join(',');
    await write(stream, `${line}\n`);
  }
  stream.end();
}

async function writeJson(stream, conn, table) {
  const columns = tableColumns(conn, table);
  await write(stream, '[\n');
  let first = true;
  for (const row of conn.prepare(`SELECT * FROM ${quoteIdent(table)}`).iterate()) {
    const record = {};
    for (const column of columns) record[column.name] = jsonValue(row[column.name]);
    await write(stream, `${first ? '' : ',\n'}${JSON.stringify(record)}`);
    first = false;
  }
  await write(stream, '\n]\n');
  stream.end();
}

function sqlTables(conn, table) {
  if (typeof table === 'string' && table !== '') return [table];
  return conn
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => row.name);
}

async function writeSql(stream, conn, table) {
  const all = typeof table !== 'string' || table === '';
  await write(stream, 'BEGIN;\n');
  for (const name of sqlTables(conn, table)) {
    const ddl = conn.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)?.sql;
    if (ddl) await write(stream, `${ddl};\n`);
    for (const row of conn.prepare(`SELECT * FROM ${quoteIdent(name)}`).iterate()) {
      const values = Object.values(row).map(sqlLiteral);
      await write(stream, `INSERT INTO ${quoteIdent(name)} VALUES (${values.join(', ')});\n`);
    }
  }
  if (all) {
    const extras = conn
      .prepare("SELECT sql FROM sqlite_master WHERE type IN ('index', 'view', 'trigger') AND sql IS NOT NULL ORDER BY name")
      .all();
    for (const extra of extras) await write(stream, `${extra.sql};\n`);
  }
  await write(stream, 'COMMIT;\n');
  stream.end();
}

export async function writeExport({ conn, format, table }, targetPath) {
  if (format === 'sqlite') {
    try {
      conn.prepare('VACUUM INTO ?').run(targetPath);
    } catch (err) {
      throw new HttpError(500, 'EXPORT_FAILED', err.message);
    }
    return;
  }
  const stream = createWriteStream(targetPath);
  try {
    if (format === 'csv') await writeCsv(stream, conn, table);
    else if (format === 'json') await writeJson(stream, conn, table);
    else await writeSql(stream, conn, table);
    await finished(stream);
  } catch (err) {
    stream.destroy();
    try {
      unlinkSync(targetPath);
    } catch {
      // target already gone
    }
    if (err instanceof HttpError) throw err;
    throw new HttpError(500, 'EXPORT_FAILED', err.message);
  }
}

export async function exportToTemp({ conn, format, table, baseName }) {
  if (!FORMATS.has(format)) throw new HttpError(400, 'BAD_REQUEST', 'unknown export format');
  if ((format === 'csv' || format === 'json') && (typeof table !== 'string' || table === '')) {
    throw new HttpError(400, 'TABLE_REQUIRED', 'table is required for this format');
  }
  if (typeof table === 'string' && table !== '') resolveTable(conn, table);
  const tmpPath = join(tmpdir(), `quick-db-export-${randomBytes(6).toString('hex')}.${format}`);
  await writeExport({ conn, format, table }, tmpPath);
  const bytes = statSync(tmpPath).size;
  const filename = `${sanitizeBase(baseName)}-${timestamp()}.${format}`;
  return { tmpPath, filename, contentType: CONTENT_TYPES[format], bytes };
}

export async function sendDownload(res, { tmpPath, filename, contentType, bytes }) {
  if (res.writableEnded) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // already gone
    }
    return;
  }
  res.writeHead(200, {
    'content-type': contentType,
    'content-length': bytes,
    'content-disposition': `attachment; filename="${filename}"`,
    'cache-control': 'no-store',
  });
  const cleanup = () => {
    try {
      unlinkSync(tmpPath);
    } catch {
      // already gone
    }
  };
  res.on('close', cleanup);
  const stream = createReadStream(tmpPath);
  await new Promise((ok, fail) => {
    stream.on('error', fail);
    stream.on('end', ok);
    stream.pipe(res);
  });
}

export async function exportData({ conn, registry, dataDir, format, table, path: targetPath, overwrite = false }) {
  if (typeof targetPath !== 'string' || targetPath.trim() === '') {
    throw new HttpError(400, 'BAD_REQUEST', 'path is required');
  }
  if (!FORMATS.has(format)) throw new HttpError(400, 'BAD_REQUEST', 'unknown export format');
  const target = resolve(targetPath);
  if (isProtectedPath(target, registry, dataDir)) {
    throw new HttpError(403, 'PROTECTED_PATH', 'refusing to write to a protected path');
  }
  if ((format === 'csv' || format === 'json') && (typeof table !== 'string' || table === '')) {
    throw new HttpError(400, 'TABLE_REQUIRED', 'table is required for this format');
  }
  if (typeof table === 'string' && table !== '') resolveTable(conn, table);
  if (existsSync(target) && !overwrite) throw new HttpError(409, 'EEXIST', 'target already exists');
  const parent = dirname(target);
  let parentStats;
  try {
    parentStats = statSync(parent);
  } catch {
    throw new HttpError(404, 'ENOENT', 'target directory does not exist');
  }
  if (!parentStats.isDirectory()) throw new HttpError(404, 'ENOENT', 'target directory does not exist');

  const tmp = `${target}.qdb-tmp`;
  if (existsSync(tmp)) unlinkSync(tmp);

  await writeExport({ conn, format, table }, tmp);

  if (existsSync(target)) unlinkSync(target);
  renameSync(tmp, target);
  return { path: target, bytes: statSync(target).size };
}
