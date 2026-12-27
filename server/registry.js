import { randomBytes } from 'node:crypto';
import { statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { HttpError } from './errors.js';
import { detectKind, SQLITE_EXTS } from './detect.js';
import { listTables } from './db.js';

const OPENABLE = new Set(['sqlite', 'sql', 'csv', 'tsv', 'json', 'jsonl', 'xlsx']);

function newId() {
  return randomBytes(4).toString('hex');
}

export function createRegistry({ dataDir }) {
  const entries = new Map();

  function get(id) {
    const entry = entries.get(id);
    if (!entry) throw new HttpError(404, 'DB_NOT_FOUND', 'database is not open');
    return entry;
  }

  function fileSize(path) {
    try {
      return statSync(path).size;
    } catch {
      return 0;
    }
  }

  function openDirect(path) {
    const sourceKind = 'sqlite';
    const reusedEntry = [...entries.values()].find((e) => e.path === path);
    if (reusedEntry) return reusedEntry;
    let conn;
    try {
      conn = new DatabaseSync(path);
      conn.prepare('SELECT count(*) FROM sqlite_master').get();
    } catch (err) {
      try {
        conn?.close();
      } catch {
        // ignore close failure on a broken handle
      }
      throw new HttpError(409, 'DB_LOCKED', err.message);
    }
    const entry = {
      id: newId(),
      kind: 'direct',
      sourceKind,
      name: basename(path),
      path,
      sourcePath: path,
      conn,
      openedAt: new Date().toISOString(),
      backedUp: false,
      tableCount: 0,
    };
    entry.tableCount = listTables(conn).length;
    entries.set(entry.id, entry);
    return entry;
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
    if (!OPENABLE.has(sourceKind)) throw new HttpError(415, 'UNSUPPORTED', 'unsupported file type');

    const reused = [...entries.values()].some((e) => e.path === path || e.sourcePath === path);
    const entry = openDirect(path);
    return {
      id: entry.id,
      kind: entry.kind,
      sourceKind: entry.sourceKind,
      name: entry.name,
      path: entry.path,
      tableCount: entry.tableCount,
      reused,
    };
  }

  function list() {
    return [...entries.values()].map((e) => ({
      id: e.id,
      name: e.name,
      kind: e.kind,
      sourceKind: e.sourceKind,
      path: e.path,
      sourcePath: e.sourcePath,
      sizeBytes: fileSize(e.path),
      openedAt: e.openedAt,
    }));
  }

  function close(id) {
    const entry = get(id);
    try {
      entry.conn.close();
    } catch {
      // already closed
    }
    entries.delete(id);
  }

  function reimport(id) {
    const entry = get(id);
    if (entry.kind !== 'working') throw new HttpError(400, 'NOT_WORKING', 'not a working copy');
    throw new HttpError(500, 'INTERNAL', 'reimport not implemented');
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
