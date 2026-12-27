import { readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { sendJson, readJson } from './http.js';
import { HttpError } from './errors.js';
import { detectKind } from './detect.js';
import { listTables, tableRows, updateRow, insertRow, deleteRows, runQuery, tableSchema } from './db.js';
import { backupBeforeWrite } from './backup.js';
import { exportData, exportToTemp, sendDownload } from './export.js';

const WRITE_SQL = /\b(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER|VACUUM|REINDEX)\b/i;

function requireString(value, name) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new HttpError(400, 'BAD_REQUEST', `${name} is required`);
  }
  return value;
}

export function registerApi(router, { registry, dataDir }) {
  router.add('GET', '/api/files', async (req, res, params, url) => {
    const raw = url.searchParams.get('dir');
    const dir = resolve(raw === null || raw === '' ? homedir() : raw);
    let stats;
    try {
      stats = statSync(dir);
    } catch {
      throw new HttpError(400, 'BAD_DIR', 'not a directory');
    }
    if (!stats.isDirectory()) throw new HttpError(400, 'BAD_DIR', 'not a directory');
    const dirents = readdirSync(dir, { withFileTypes: true }).filter((d) => !d.name.startsWith('.'));
    const entries = [];
    for (const dirent of dirents) {
      const path = join(dir, dirent.name);
      let stats;
      try {
        stats = statSync(path);
      } catch {
        continue;
      }
      if (stats.isDirectory()) {
        entries.push({ name: dirent.name, path, isDir: true, kind: 'dir' });
      } else if (stats.isFile()) {
        let kind = 'unknown';
        try {
          kind = await detectKind(path);
        } catch {
          kind = 'unknown';
        }
        entries.push({ name: dirent.name, path, isDir: false, kind });
      }
    }
    entries.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    sendJson(res, 200, { dir, parent: dirname(dir), entries });
  });

  router.add('POST', '/api/open', async (req, res) => {
    const body = await readJson(req);
    const path = requireString(body.path, 'path');
    sendJson(res, 200, await registry.open(path));
  });

  router.add('GET', '/api/databases', async (req, res) => {
    sendJson(res, 200, registry.list());
  });

  router.add('DELETE', '/api/databases/:id', async (req, res, params) => {
    registry.close(params.id);
    sendJson(res, 200, { ok: true });
  });

  router.add('GET', '/api/databases/:id/tables', async (req, res, params) => {
    const entry = registry.get(params.id);
    sendJson(res, 200, listTables(entry.conn));
  });

  router.add('GET', '/api/databases/:id/tables/:name/schema', async (req, res, params) => {
    const entry = registry.get(params.id);
    sendJson(res, 200, tableSchema(entry.conn, params.name));
  });

  router.add('GET', '/api/databases/:id/tables/:name/rows', async (req, res, params, url) => {
    const entry = registry.get(params.id);
    const q = url.searchParams;
    const num = (key, fallback) => {
      const raw = q.get(key);
      if (raw === null || raw === '') return fallback;
      const parsed = Number(raw);
      return Number.isFinite(parsed) ? parsed : fallback;
    };
    const sort = q.get('sort');
    sendJson(
      res,
      200,
      tableRows(entry.conn, params.name, {
        limit: num('limit', 200),
        offset: num('offset', 0),
        sort: sort === null || sort === '' ? null : sort,
        dir: q.get('dir') === 'desc' ? 'desc' : 'asc',
        where: q.get('where'),
      }),
    );
  });

  router.add('POST', '/api/databases/:id/tables/:name/rows/delete', async (req, res, params) => {
    const entry = registry.get(params.id);
    const body = await readJson(req);
    backupBeforeWrite(entry, { dataDir });
    const { deleted } = deleteRows(entry.conn, params.name, body.keys);
    sendJson(res, 200, { ok: true, deleted });
  });

  router.add('POST', '/api/databases/:id/tables/:name/rows', async (req, res, params) => {
    const entry = registry.get(params.id);
    const body = await readJson(req);
    backupBeforeWrite(entry, { dataDir });
    const { key } = insertRow(entry.conn, params.name, body.values);
    sendJson(res, 200, { ok: true, key });
  });

  router.add('PATCH', '/api/databases/:id/tables/:name/rows/:key', async (req, res, params) => {
    const entry = registry.get(params.id);
    const body = await readJson(req);
    backupBeforeWrite(entry, { dataDir });
    const { changes } = updateRow(entry.conn, params.name, params.key, body.changes);
    sendJson(res, 200, { ok: true, changes });
  });

  router.add('POST', '/api/databases/:id/query', async (req, res, params) => {
    const entry = registry.get(params.id);
    const body = await readJson(req);
    const sql = typeof body.sql === 'string' ? body.sql : '';
    if (WRITE_SQL.test(sql)) backupBeforeWrite(entry, { dataDir });
    sendJson(res, 200, runQuery(entry.conn, sql));
  });

  router.add('GET', '/api/databases/:id/export', async (req, res, params, url) => {
    const entry = registry.get(params.id);
    const format = url.searchParams.get('format');
    const table = url.searchParams.get('table') ?? undefined;
    const baseName = format === 'sqlite' || !table ? entry.name.replace(/\.[^.]+$/, '') : table;
    const info = await exportToTemp({ conn: entry.conn, format, table, baseName });
    await sendDownload(res, info);
  });

  router.add('POST', '/api/databases/:id/export', async (req, res, params) => {
    const entry = registry.get(params.id);
    const body = await readJson(req);
    sendJson(
      res,
      200,
      await exportData({
        conn: entry.conn,
        registry,
        dataDir,
        format: body.format,
        table: body.table,
        path: body.path,
        overwrite: body.overwrite === true,
      }),
    );
  });

  router.add('POST', '/api/databases/:id/reimport', async (req, res, params) => {
    sendJson(res, 200, await registry.reimport(params.id));
  });
}
