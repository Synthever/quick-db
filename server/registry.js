import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { HttpError } from './errors.js';
import { detectKind, SQLITE_EXTS } from './detect.js';
import { listTables } from './db.js';
import { ensureDataDirs } from './paths.js';
import { importCsv } from './importer/csv.js';
import { importJson } from './importer/json.js';
import { importXlsx } from './importer/xlsx.js';
import { importSql } from './importer/sql.js';
import { sanitizeTableName, uniqueTableName } from './importer/common.js';

const IMPORTERS = {
  csv: (options) => importCsv({ ...options, delimiter: ',' }),
  tsv: (options) => importCsv({ ...options, delimiter: '\t' }),
  json: (options) => importJson({ ...options, ndjson: false }),
  jsonl: (options) => importJson({ ...options, ndjson: true }),
  xlsx: (options) => importXlsx(options),
};

const IMPORTABLE = new Set([...Object.keys(IMPORTERS), 'sql']);

function newId() {
  return randomBytes(4).toString('hex');
}

function removeWorkingFile(path) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try {
      unlinkSync(`${path}${suffix}`);
    } catch {
      // file already gone
    }
  }
}

export function createRegistry({ dataDir }) {
  const { workingDir, manifestPath } = ensureDataDirs(dataDir);
  const entries = new Map();
  let manifest = null;

  function loadManifest() {
    if (manifest !== null) return manifest;
    try {
      const parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
      manifest = {
        version: 1,
        working: Array.isArray(parsed.working) ? parsed.working : [],
      };
    } catch {
      manifest = { version: 1, working: [] };
    }
    return manifest;
  }

  function saveManifest() {
    writeFileSync(manifestPath, JSON.stringify(loadManifest(), null, 2));
  }

  function get(id) {
    const entry = entries.get(id);
    if (entry) return entry;
    const record = loadManifest().working.find((r) => r.id === id);
    if (record && existsSync(record.path)) return attachWorking(record);
    throw new HttpError(404, 'DB_NOT_FOUND', 'database is not open');
  }

  function fileSize(path) {
    try {
      return statSync(path).size;
    } catch {
      return 0;
    }
  }

  function openConnection(path) {
    let conn;
    try {
      conn = new DatabaseSync(path);
      conn.prepare('SELECT count(*) FROM sqlite_master').get();
    } catch (err) {
      try {
        conn?.close();
      } catch {
        // broken handle
      }
      throw new HttpError(409, 'DB_LOCKED', err.message);
    }
    return conn;
  }

  function addEntry(fields) {
    const entry = {
      kind: 'direct',
      openedAt: new Date().toISOString(),
      backedUp: false,
      tableCount: 0,
      ...fields,
    };
    entry.tableCount = listTables(entry.conn).length;
    entries.set(entry.id, entry);
    return entry;
  }

  function openResult(entry, reused, importInfo) {
    const result = {
      id: entry.id,
      kind: entry.kind,
      sourceKind: entry.sourceKind,
      name: entry.name,
      path: entry.path,
      tableCount: entry.tableCount,
      reused,
    };
    if (importInfo !== undefined) result.import = importInfo;
    return result;
  }

  function openDirect(path) {
    const existing = [...entries.values()].find((e) => e.kind === 'direct' && e.path === path);
    if (existing) return openResult(existing, true);
    const conn = openConnection(path);
    const entry = addEntry({
      id: newId(),
      kind: 'direct',
      sourceKind: 'sqlite',
      name: basename(path),
      path,
      sourcePath: path,
      conn,
    });
    return openResult(entry, false);
  }

  async function runImport(conn, sourceKind, sourcePath) {
    if (sourceKind === 'sql') {
      const result = importSql({ filePath: sourcePath, conn });
      if (result.okCount === 0) {
        throw new HttpError(422, 'IMPORT_FAILED', 'no SQL statement could be imported', { failed: result.failed });
      }
      return { okCount: result.okCount, failed: result.failed };
    }
    const importer = IMPORTERS[sourceKind];
    if (!importer) throw new HttpError(415, 'UNSUPPORTED', 'unsupported file type');
    const tableName = uniqueTableName(conn, sanitizeTableName(basename(sourcePath, extname(sourcePath))));
    const result = await importer({ filePath: sourcePath, conn, tableName });
    return { okCount: result.okCount, failed: [] };
  }

  function attachWorking(record) {
    const conn = openConnection(record.path);
    return addEntry({
      id: record.id,
      kind: 'working',
      sourceKind: record.sourceKind,
      name: record.name,
      path: record.path,
      sourcePath: record.sourcePath,
      conn,
      openedAt: record.openedAt ?? new Date().toISOString(),
      backedUp: true,
    });
  }

  async function openWorking(path, sourceKind) {
    const openEntry = [...entries.values()].find((e) => e.kind === 'working' && e.sourcePath === path);
    if (openEntry) return openResult(openEntry, true);

    const record = loadManifest().working.find((r) => r.sourcePath === path);
    if (record && existsSync(record.path)) {
      return openResult(attachWorking(record), true);
    }

    const id = newId();
    const workingPath = join(workingDir, `${id}.sqlite`);
    const conn = openConnection(workingPath);
    let importInfo;
    try {
      importInfo = await runImport(conn, sourceKind, path);
    } catch (err) {
      try {
        conn.close();
      } catch {
        // ignore
      }
      removeWorkingFile(workingPath);
      if (err instanceof HttpError) throw err;
      throw new HttpError(500, 'IMPORT_FAILED', err.message);
    }
    const entry = addEntry({
      id,
      kind: 'working',
      sourceKind,
      name: basename(path),
      path: workingPath,
      sourcePath: path,
      conn,
      backedUp: true,
    });
    const createdAt = new Date().toISOString();
    loadManifest().working.push({
      id,
      sourcePath: path,
      sourceKind,
      name: entry.name,
      path: workingPath,
      createdAt,
    });
    saveManifest();
    return openResult(entry, false, importInfo);
  }

  async function open(rawPath) {
    const path = resolve(rawPath);
    let stats;
    try {
      stats = statSync(path);
    } catch {
      throw new HttpError(404, 'FILE_NOT_FOUND', 'file not found');
    }
    if (!stats.isFile()) throw new HttpError(404, 'FILE_NOT_FOUND', 'file not found');
    const sourceKind = await detectKind(path);
    if (sourceKind === 'unknown') {
      if (SQLITE_EXTS.includes(extname(path).toLowerCase())) {
        throw new HttpError(415, 'NOT_SQLITE', 'not a SQLite database');
      }
      throw new HttpError(415, 'UNSUPPORTED', 'unsupported file type');
    }
    if (sourceKind === 'sqlite') return openDirect(path);
    if (IMPORTABLE.has(sourceKind)) return openWorking(path, sourceKind);
    throw new HttpError(415, 'UNSUPPORTED', 'unsupported file type');
  }

  function list() {
    const open = [...entries.values()].map((e) => ({
      id: e.id,
      name: e.name,
      kind: e.kind,
      sourceKind: e.sourceKind,
      path: e.path,
      sourcePath: e.sourcePath,
      sizeBytes: fileSize(e.path),
      openedAt: e.openedAt,
    }));
    const seen = new Set(open.map((e) => e.id));
    const current = loadManifest();
    const dropped = current.working.filter((r) => !existsSync(r.path));
    if (dropped.length > 0) {
      current.working = current.working.filter((r) => existsSync(r.path));
      saveManifest();
    }
    for (const record of current.working) {
      if (seen.has(record.id)) continue;
      seen.add(record.id);
      open.push({
        id: record.id,
        name: record.name,
        kind: 'working',
        sourceKind: record.sourceKind,
        path: record.path,
        sourcePath: record.sourcePath,
        sizeBytes: fileSize(record.path),
        openedAt: record.createdAt,
      });
    }
    return open;
  }

  function close(id) {
    const entry = get(id);
    try {
      entry.conn.close();
    } catch {
      // already closed
    }
    entries.delete(id);
    if (entry.kind === 'working') {
      removeWorkingFile(entry.path);
      const current = loadManifest();
      current.working = current.working.filter((r) => r.id !== id);
      saveManifest();
    }
  }

  async function reimport(id) {
    const entry = get(id);
    if (entry.kind !== 'working') throw new HttpError(400, 'NOT_WORKING', 'not a working copy');
    if (!existsSync(entry.sourcePath)) throw new HttpError(404, 'FILE_NOT_FOUND', 'source file not found');
    try {
      entry.conn.close();
    } catch {
      // already closed
    }
    removeWorkingFile(entry.path);
    const conn = openConnection(entry.path);
    let importInfo;
    try {
      importInfo = await runImport(conn, entry.sourceKind, entry.sourcePath);
    } catch (err) {
      try {
        conn.close();
      } catch {
        // ignore
      }
      removeWorkingFile(entry.path);
      entries.delete(id);
      if (err instanceof HttpError) throw err;
      throw new HttpError(500, 'IMPORT_FAILED', err.message);
    }
    entry.conn = conn;
    entry.tableCount = listTables(conn).length;
    entry.backedUp = true;
    return { ok: true, tableCount: entry.tableCount, import: importInfo };
  }

  function entries_() {
    return [...entries.values()];
  }

  function closeAll() {
    for (const entry of entries.values()) {
      try {
        entry.conn.close();
      } catch {
        // ignore
      }
    }
    entries.clear();
  }

  return { open, list, get, close, reimport, entries: entries_, closeAll };
}
