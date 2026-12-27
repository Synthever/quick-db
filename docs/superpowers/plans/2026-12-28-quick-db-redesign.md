# quick-db Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the quick-db frontend with the database-IDE layout from `docs/Quick-DB Redesign.html` (working on real data, offline, no build step) and add the two small read endpoints it needs.

**Architecture:** Node 26 ESM server in `server/` (adds `GET .../tables/:name/schema`, `GET .../export` download, lazy manifest attach in the registry) plus a plain HTML/CSS/ES-module frontend in `public/` (shell, tokens, sprite icons, `mask.js`/`store.js`/`icons.js` helpers, `grid.js`, `console.js`, `schema.js`, `app.js`).

**Tech Stack:** Node 26 (`node:sqlite`, `node:http`, `node:test`), `csv-parse`, `exceljs`. Frontend: vanilla JS, CSS custom properties, inline SVG sprite, vendored woff2 fonts.

**Spec:** `docs/superpowers/specs/2026-12-28-quick-db-redesign-design.md`

## Global Constraints

- Node >= 26, ESM; dependencies stay `csv-parse` and `exceljs`; tests use `node:test` and `node:assert/strict`.
- Frontend is plain HTML/CSS/ES modules in `public/`; no bundler, no npm packages, no runtime request to anything but `127.0.0.1` (no CDN, no Google Fonts URL at runtime).
- Every `/api/*` request needs `X-Token`; `Host` must be `127.0.0.1:<port>` or `localhost:<port>`.
- Error shape: `{"error": {"code", "message", "detail"?}}`.
- `NULL` and `""` stay distinct everywhere; blobs render `[BLOB n]`; page size clamped 1..500; query results capped at 5000 rows.
- Existing routes and their tests keep passing unchanged (48 tests at start): `GET /api/files`, `POST /api/open`, `GET/DELETE /api/databases`, `GET .../tables`, `GET .../tables/:name/rows`, `POST .../rows`, `POST .../rows/delete`, `PATCH .../rows/:key`, `POST .../query`, `POST .../reimport`, `POST .../export`.
- localStorage keys: `qd-theme`, `qd-page-size`, `qd-mask-default`, `qd-mask`, `qd-saved`, `qd-history`, `qd-console`, `qd-sidebar`; every read falls back to a default.
- All UI labels and toasts are English.
- Commit after every task.

## Review Focus

1. **Masking column detection:** a column like `warna` or `watcher` must stay visible, while `no_telp`, `hp`, `email_alt`, `NIK_warga`, `api_token` mask; values shorter than 8 characters mask fully; turning masking off restores exact values. -> `test/unit/mask.test.js` in Task 4, browser checks in Task 4 and Task 6.
2. **Add Row `NULL` vs empty:** an empty field omits the column (SQLite default), the NULL checkbox sends `null`; a NOT NULL violation keeps the modal open with an error toast. -> `test/api/write.test.js` already pins server behavior; browser check in Task 4.
3. **Download filename sanitizing:** a table named `odd table` must produce `odd_table-<stamp>.csv` inside valid `Content-Disposition` quotes. -> test in Task 2.
4. **Live WHERE debounce race:** typing then clicking a pager button must not let an older response overwrite a newer one (request sequence guard in `loadRows`), and an invalid WHERE keeps the previous grid. -> browser check in Task 4.
5. **Corrupt or blocked localStorage:** the app must boot with defaults when a stored value is garbage or storage throws. -> browser check in Task 4.

---

### Task 1: Schema endpoint

**Files:**
- Modify: `server/db.js` (add `tableSchema` after `tableColumns`), `server/api.js` (route)
- Test: `test/api/schema.test.js`
- Docs commit: `docs/Quick-DB Redesign.html`, `docs/superpowers/specs/2026-12-28-quick-db-redesign-design.md`, `docs/superpowers/plans/2026-12-28-quick-db-redesign.md`

**Interfaces:**
- Consumes: `resolveTable(conn, name)`, `tableIdentity(conn, name)`, `sendJson(res, status, body)` (all exist).
- Produces: `export function tableSchema(conn, name) -> {name, type, editable, editableBy, columns: [{name, type, notnull: boolean, defaultValue: string|null, pk: number}], ddl: string|null, indexes: [{name, sql, columns: string[]}], triggers: [{name, sql}]}`; route `GET /api/databases/:id/tables/:name/schema`.

Verified runtime facts (Node 26.14.0, `node:sqlite`): `SELECT * FROM pragma_table_info(?)` accepts a bound name and returns `{cid, name, type, notnull (0|1), dflt_value (raw text like `'x'` or `'0'`, or null), pk}`; `pragma_index_info(?)` accepts a bound index name and returns `{seqno, cid, name}` where an expression index has `name: null`; `sqlite_master` rows for views have `type: 'view'`.

- [ ] **Step 0: Commit the docs**

```bash
git add docs
git commit -m "docs: redesign spec, plan and mockup"
```

- [ ] **Step 1: Write the failing tests** — `test/api/schema.test.js`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, makeSqliteFixture } from '../helpers.js';

const SQL = `
CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL DEFAULT 'x', age INTEGER DEFAULT 0, note TEXT);
CREATE INDEX idx_email ON users (email, age);
CREATE UNIQUE INDEX idx_email_expr ON users (lower(email));
CREATE TRIGGER tr_users AFTER INSERT ON users BEGIN SELECT 1; END;
CREATE VIEW v_users AS SELECT email FROM users;
`;

test('schema for a table returns columns, defaults, indexes, triggers and ddl', async () => {
  const s = await startTestServer();
  try {
    const p = makeSqliteFixture(s.dataDir, 'schema.db', SQL);
    const { id } = (await s.request('POST', '/api/open', { path: p })).body;
    const res = await s.request('GET', `/api/databases/${id}/tables/users/schema`);
    assert.equal(res.status, 200);
    assert.equal(res.body.name, 'users');
    assert.equal(res.body.type, 'table');
    assert.equal(res.body.editable, true);
    assert.equal(res.body.editableBy, 'rowid');
    assert.deepEqual(res.body.columns.map((c) => c.name), ['id', 'email', 'age', 'note']);
    assert.deepEqual(res.body.columns[0], { name: 'id', type: 'INTEGER', notnull: false, defaultValue: null, pk: 1 });
    assert.deepEqual(res.body.columns[1], { name: 'email', type: 'TEXT', notnull: true, defaultValue: "'x'", pk: 0 });
    assert.equal(res.body.columns[2].defaultValue, '0');
    assert.match(res.body.ddl, /^CREATE TABLE users/);
    assert.deepEqual(res.body.indexes.map((i) => i.name), ['idx_email', 'idx_email_expr']);
    assert.deepEqual(res.body.indexes[0].columns, ['email', 'age']);
    assert.deepEqual(res.body.indexes[1].columns, ['(expression)']);
    assert.deepEqual(res.body.triggers.map((t) => t.name), ['tr_users']);
  } finally { await s.close(); }
});

test('schema for a view has columns but no indexes or triggers', async () => {
  const s = await startTestServer();
  try {
    const p = makeSqliteFixture(s.dataDir, 'schema.db', SQL);
    const { id } = (await s.request('POST', '/api/open', { path: p })).body;
    const res = await s.request('GET', `/api/databases/${id}/tables/v_users/schema`);
    assert.equal(res.status, 200);
    assert.equal(res.body.type, 'view');
    assert.equal(res.body.editable, false);
    assert.deepEqual(res.body.columns.map((c) => c.name), ['email']);
    assert.deepEqual(res.body.indexes, []);
    assert.deepEqual(res.body.triggers, []);
    assert.match(res.body.ddl, /^CREATE VIEW v_users/);
  } finally { await s.close(); }
});

test('schema 404s for an unknown table and an unknown database', async () => {
  const s = await startTestServer();
  try {
    const p = makeSqliteFixture(s.dataDir, 'schema.db', SQL);
    const { id } = (await s.request('POST', '/api/open', { path: p })).body;
    const noTable = await s.request('GET', `/api/databases/${id}/tables/nope/schema`);
    assert.equal(noTable.status, 404);
    assert.equal(noTable.body.error.code, 'TABLE_NOT_FOUND');
    const noDb = await s.request('GET', '/api/databases/nope/tables/users/schema');
    assert.equal(noDb.status, 404);
    assert.equal(noDb.body.error.code, 'DB_NOT_FOUND');
  } finally { await s.close(); }
});
```

- [ ] **Step 2: Run and see them fail** — `node --test test/api/schema.test.js` — Expected: FAIL, 404 `NOT_FOUND` on the schema route.

- [ ] **Step 3: Implement**

`server/db.js` — add after `tableColumns`:

```js
export function tableSchema(conn, name) {
  const meta = resolveTable(conn, name);
  const identity = tableIdentity(conn, name);
  const columns = conn
    .prepare('SELECT * FROM pragma_table_info(?)')
    .all(name)
    .map((c) => ({
      name: c.name,
      type: c.type ?? '',
      notnull: c.notnull === 1,
      defaultValue: c.dflt_value ?? null,
      pk: c.pk,
    }));
  const ddl = conn.prepare('SELECT sql FROM sqlite_master WHERE name = ? AND type = ?').get(name, meta.type)?.sql ?? null;
  const indexes =
    meta.type === 'table'
      ? conn
          .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL ORDER BY name")
          .all(name)
          .map((row) => ({
            name: row.name,
            sql: row.sql,
            columns: conn
              .prepare('SELECT name FROM pragma_index_info(?) ORDER BY seqno')
              .all(row.name)
              .map((c) => c.name ?? '(expression)'),
          }))
      : [];
  const triggers = conn
    .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? ORDER BY name")
    .all(name)
    .map((row) => ({ name: row.name, sql: row.sql }));
  return {
    name,
    type: meta.type,
    editable: identity.editable,
    editableBy: identity.editableBy,
    columns,
    ddl,
    indexes,
    triggers,
  };
}
```

`server/api.js` — import `tableSchema` from `./db.js` and add after the `GET /api/databases/:id/tables` route:

```js
router.add('GET', '/api/databases/:id/tables/:name/schema', async (req, res, params) => {
  const entry = registry.get(params.id);
  sendJson(res, 200, tableSchema(entry.conn, params.name));
});
```

- [ ] **Step 4: Run tests** — `node --test test/api/schema.test.js` (PASS), then `npm test` (PASS, 51).

- [ ] **Step 5: Commit**

```bash
git add server/db.js server/api.js test/api/schema.test.js
git commit -m "feat: table schema endpoint with columns, indexes, triggers and ddl"
```

---

### Task 2: Export download endpoint and export writer refactor

**Files:**
- Modify: `server/export.js`, `server/api.js`
- Test: `test/api/export-download.test.js`

**Interfaces:**
- Consumes: current `writeCsv/writeJson/writeSql(stream, conn, table)`, `isProtectedPath`, `FORMATS`, `sqlTables`, `resolveTable`, `sendJson`, `sentError` -> use existing `HttpError`.
- Produces (all exported from `server/export.js`):
  - `export async function writeExport({conn, format, table}, targetPath) -> Promise<void>` (no guards; writes to the exact path; wraps failures in `HttpError(500, 'EXPORT_FAILED', message)`).
  - `export async function exportToTemp({conn, format, table, baseName}) -> Promise<{tmpPath, filename, contentType, bytes}>`.
  - `export async function sendDownload(res, {tmpPath, filename, contentType, bytes}) -> Promise<void>` (writes 200 headers, pipes the file, unlinks `tmpPath` when the response closes).
  - `exportData({...})` keeps its signature and behavior; `POST /api/databases/:id/export` response is unchanged.
  - Route: `GET /api/databases/:id/export?format=&table=`.

- [ ] **Step 1: Write the failing tests** — `test/api/export-download.test.js`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { startTestServer, makeSqliteFixture } from '../helpers.js';

const SQL = `CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, note TEXT, pic BLOB);
INSERT INTO users (name, note, pic) VALUES ('Rey', NULL, X'0102'), ('Lee, "A"', 'x"y', NULL);
CREATE TABLE "odd table" (a TEXT);
INSERT INTO "odd table" VALUES ('x');`;

async function setup(s) {
  const dir = mkdtempSync(join(tmpdir(), 'quick-db-dl-'));
  const fixture = makeSqliteFixture(dir, 'users.db', SQL);
  const { id } = (await s.request('POST', '/api/open', { path: fixture })).body;
  return { dir, id, url: `/api/databases/${id}/export` };
}

function download(s, path) {
  return new Promise((resolveDownload, rejectDownload) => {
    http
      .get({ host: '127.0.0.1', port: s.port, path, headers: { 'x-token': s.token } }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolveDownload({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      })
      .on('error', rejectDownload);
  });
}

test('csv download carries headers, filename and quoted rows', async () => {
  const s = await startTestServer();
  try {
    const { url } = await setup(s);
    const res = await download(s, `${url}?format=csv&table=users`);
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'text/csv; charset=utf-8');
    assert.match(res.headers['content-disposition'], /^attachment; filename="users-\d{8}-\d{6}\.csv"$/);
    const lines = res.body.toString('utf8').trimEnd().split(/\r?\n/);
    assert.equal(lines[0], 'id,name,note,pic');
    assert.equal(lines[1], '1,Rey,,0102');
    assert.equal(lines[2], '2,"Lee, ""A""","x""y",');
  } finally { await s.close(); }
});

test('download filename sanitizes an odd table name', async () => {
  const s = await startTestServer();
  try {
    const { url } = await setup(s);
    const res = await download(s, `${url}?format=csv&table=${encodeURIComponent('odd table')}`);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-disposition'], /^attachment; filename="odd_table-\d{8}-\d{6}\.csv"$/);
    assert.equal(res.body.toString('utf8'), 'a\nx\n');
  } finally { await s.close(); }
});

test('json and sql downloads reproduce the data', async () => {
  const s = await startTestServer();
  try {
    const { id } = await setup(s);
    const json = await download(s, `/api/databases/${id}/export?format=json&table=users`);
    assert.equal(json.status, 200);
    assert.equal(json.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(JSON.parse(json.body.toString('utf8')).length, 2);
    const sql = await download(s, `/api/databases/${id}/export?format=sql`);
    assert.equal(sql.status, 200);
    assert.equal(sql.headers['content-type'], 'application/sql; charset=utf-8');
    assert.match(sql.headers['content-disposition'], /^attachment; filename="users-\d{8}-\d{6}\.sql"$/);
    const copy = new DatabaseSync(':memory:');
    copy.exec(sql.body.toString('utf8'));
    assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM users').get().n, 2);
    copy.close();
  } finally { await s.close(); }
});

test('sqlite download opens with the rows', async () => {
  const s = await startTestServer();
  try {
    const { dir, id } = await setup(s);
    const res = await download(s, `/api/databases/${id}/export?format=sqlite`);
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'application/vnd.sqlite3');
    const out = join(dir, 'download.sqlite');
    writeFileSync(out, res.body);
    const db = new DatabaseSync(out);
    assert.equal(db.prepare('SELECT name FROM users WHERE id = 1').get().name, 'Rey');
    db.close();
  } finally { await s.close(); }
});

test('download rejects unknown format, missing table and unknown database', async () => {
  const s = await startTestServer();
  try {
    const { url } = await setup(s);
    const badFormat = await s.request('GET', `${url}?format=xml&table=users`);
    assert.equal(badFormat.status, 400);
    assert.equal(badFormat.body.error.code, 'BAD_REQUEST');
    const noTable = await s.request('GET', `${url}?format=csv`);
    assert.equal(noTable.status, 400);
    assert.equal(noTable.body.error.code, 'TABLE_REQUIRED');
    const badTable = await s.request('GET', `${url}?format=csv&table=nope`);
    assert.equal(badTable.status, 404);
    assert.equal(badTable.body.error.code, 'TABLE_NOT_FOUND');
    const noDb = await s.request('GET', '/api/databases/nope/export?format=sqlite');
    assert.equal(noDb.status, 404);
    assert.equal(noDb.body.error.code, 'DB_NOT_FOUND');
  } finally { await s.close(); }
});
```

- [ ] **Step 2: Run and see them fail** — `node --test test/api/export-download.test.js` — Expected: FAIL, 404 `NOT_FOUND`.

- [ ] **Step 3: Implement `server/export.js` changes**

- Add imports: `createReadStream` (from `node:fs`), `tmpdir` (from `node:os`), `randomBytes` (from `node:crypto`).
- Extract the format-writing body of `exportData` (the `if (format === 'sqlite') ... else { stream ... }` block, including its error wrapping) into `writeExport({conn, format, table}, targetPath)`; `exportData` keeps guards, then `writeExport(..., tmp)` then `renameSync(tmp, target)`.
- Content types map: `csv: 'text/csv; charset=utf-8'`, `json: 'application/json; charset=utf-8'`, `sql: 'application/sql; charset=utf-8'`, `sqlite: 'application/vnd.sqlite3'`.
- `exportToTemp({conn, format, table, baseName})`: validate format (400 `BAD_REQUEST` "unknown export format"), the csv/json table requirement (400 `TABLE_REQUIRED`), validate `table` with `resolveTable` when present; `tmpPath = join(tmpdir(), 'quick-db-export-' + randomBytes(6).toString('hex') + '.' + format)`; `await writeExport(...)`; return `{tmpPath, filename, contentType, bytes: statSync(tmpPath).size}` where `filename = sanitize(baseName) + '-' + stamp + '.' + format`, `sanitize` replaces `[^A-Za-z0-9_.-]` with `_` and falls back to `export`, `stamp` is `new Date().toISOString().replace(/\.\d+Z$/, '').replace(/[-:]/g, '').replace('T', '-')` (verified: `2026-12-28T03:11:05.123Z` -> `20261228-031105`).
- `sendDownload(res, info)`: headers `content-type`, `content-length`, `content-disposition: attachment; filename="${filename}"`, `cache-control: no-store`; pipe `createReadStream(tmpPath)`; unlink `tmpPath` on `res` `close`. Do not use `sendJson`.
- Route in `server/api.js`:

```js
router.add('GET', '/api/databases/:id/export', async (req, res, params, url) => {
  const entry = registry.get(params.id);
  const format = url.searchParams.get('format');
  const table = url.searchParams.get('table') ?? undefined;
  const baseName = format === 'sqlite' || !table ? entry.name.replace(/\.[^.]+$/, '') : table;
  const info = await exportToTemp({ conn: entry.conn, format, table, baseName });
  await sendDownload(res, info);
});
```

- [ ] **Step 4: Run tests** — `node --test test/api/export-download.test.js` (PASS), `npm test` (PASS, 56).

- [ ] **Step 5: Commit**

```bash
git add server/export.js server/api.js test/api/export-download.test.js
git commit -m "feat: streaming export download endpoint"
```

---

### Task 3: Re-attach manifest working copies on demand

**Files:**
- Modify: `server/registry.js` (`get(id)`), `test/helpers.js` (`startTestServer` options)
- Test: `test/api/restart.test.js`

**Interfaces:**
- Consumes: `loadManifest()`, `attachWorking(record)`, `existsSync` in `server/registry.js`.
- Produces: `registry.get(id)` returns an attached entry for a manifest record whose `path` exists, else throws 404 `DB_NOT_FOUND`. `startTestServer({dataDir?, keepData?})` in `test/helpers.js` (existing calls with no arguments keep working).

- [ ] **Step 1: Write the failing test** — `test/api/restart.test.js`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { startTestServer } from '../helpers.js';

test('a working copy in the manifest is reopened after a server restart', async () => {
  const first = await startTestServer({ keepData: true });
  const csv = join(first.dataDir, 'people.csv');
  writeFileSync(csv, 'name,age\nRey,30\n');
  const open = await first.request('POST', '/api/open', { path: csv });
  const id = open.body.id;
  await first.close();
  const second = await startTestServer({ dataDir: first.dataDir });
  try {
    const list = await second.request('GET', '/api/databases');
    assert.equal(list.body.some((db) => db.id === id), true);
    const tables = await second.request('GET', `/api/databases/${id}/tables`);
    assert.equal(tables.status, 200);
    assert.equal(tables.body[0].name, 'people');
    const rows = await second.request('GET', `/api/databases/${id}/tables/people/rows`);
    assert.equal(rows.body.total, 2);
  } finally {
    await second.close();
    rmSync(first.dataDir, { recursive: true, force: true });
  }
});

test('an id that is neither open nor in the manifest is still 404', async () => {
  const s = await startTestServer();
  try {
    const res = await s.request('GET', '/api/databases/nope/tables');
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'DB_NOT_FOUND');
  } finally { await s.close(); }
});
```

- [ ] **Step 2: Run and see it fail** — `node --test test/api/restart.test.js` — Expected: FAIL (first test: 404 `DB_NOT_FOUND` on `/tables`; helper does not accept options yet so it throws or ignores them).

- [ ] **Step 3: Implement**

`test/helpers.js` — replace `startTestServer` with:

```js
export async function startTestServer({ dataDir, keepData = false } = {}) {
  const ownDir = dataDir === undefined;
  const dir = ownDir ? mkdtempSync(join(tmpdir(), 'quick-db-test-')) : dataDir;
  const app = await startServer({ dataDir: dir, port: 0, token: 'test-token', openBrowser: false });
  const request = async (method, path, body, headers = {}) => {
    const res = await fetch(`http://127.0.0.1:${app.port}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-token': 'test-token', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  return {
    port: app.port, token: app.token, dataDir: dir, url: app.url, request,
    close: async () => {
      await app.close();
      if (ownDir && !keepData) rmSync(dir, { recursive: true, force: true });
    },
  };
}
```

`server/registry.js` — `get(id)`:

```js
function get(id) {
  const entry = entries.get(id);
  if (entry) return entry;
  const record = loadManifest().working.find((r) => r.id === id);
  if (record && existsSync(record.path)) return attachWorking(record);
  throw new HttpError(404, 'DB_NOT_FOUND', 'database is not open');
}
```

- [ ] **Step 4: Run tests** — `node --test test/api/restart.test.js` (PASS), `npm test` (PASS, 58).

- [ ] **Step 5: Commit**

```bash
git add server/registry.js test/helpers.js test/api/restart.test.js
git commit -m "fix: reopen manifest working copies on demand instead of 404"
```

---

### Task 4: Frontend core — tokens, shell, sidebar, browse grid, add-row dialog

**Files:**
- Create: `public/fonts/inter-latin.woff2`, `public/fonts/jetbrains-mono-latin.woff2`, `public/fonts/OFL.txt`
- Create: `public/icons.js`, `public/mask.js`, `public/store.js`
- Rewrite: `public/index.html`, `public/style.css`, `public/grid.js`, `public/app.js`
- Modify: `server/http.js` (static content types)
- Test: `test/unit/mask.test.js`

**Interfaces:**
- Consumes: `api(method, path, body)` and `initToken()` from `public/api.js` (unchanged); all existing API routes; `GET .../schema` (Task 1).
- Produces (used by Tasks 5 and 6):
  - `public/mask.js`: `isSensitiveColumn(name) -> boolean`, `maskValue(value) -> string`, `typeLabel(type) -> string`.
  - `public/icons.js`: `icon(name, className = 'icon') -> SVGElement`.
  - `public/store.js`: `KEYS` (object, names in Global Constraints), `getStored(key, fallback)`, `setStored(key, value)`.
  - `public/grid.js`: `renderGrid(container, {columns, rows, keys, editable, editableBy, sort, selected, hidden, mask, onSort, onEdit, onSetNull, onToggle})` — `sort` `{column, dir}|null`, `selected` `Set|null`, `hidden` `Set|null`, `mask` boolean; renders and nothing else.
  - `public/app.js`: `state` plus functions `selectTable(name)`, `loadRows()`, `renderRows()`, `refreshDbs(preferredId?)`, `openPath(path)`, `setPageSize(n)`, `toast(message, variant?)` (`variant`: `'success' | 'info' | 'error'`, default `'info'`), `renderSidebar()`, `showTab(tab)` (`'browse' | 'sql' | 'schema' | 'export'`). `toast` and `renderSidebar` are imported by Tasks 5/6 via `app.js`? No: `console.js` and `schema.js` never import `app.js`; `console.js` gets injected callbacks, `schema.js` only touches the DOM.
  - **Element id contract** (markup in `index.html`; `app.js` and later modules address these):

| Area | Ids |
| --- | --- |
| Header | `open-btn`, `reimport-btn`, `close-db-btn`, `global-search`, `theme-toggle`, `sidebar-toggle`, `breadcrumb-kind`, `breadcrumb-name`, `conn-pill`, `conn-pill-dot`, `conn-pill-label` |
| Sidebar | `sidebar`, `connections-list`, `connections-add`, `tables-count`, `tables-list`, `tables-add`, `views-count`, `views-list`, `saved-count`, `saved-list`, `saved-add`, `history-list`, `history-clear`, `settings-btn` |
| Tabs | `tab-browse`, `tab-sql`, `tab-schema`, `tab-export`, `tab-table-name`, `tab-total-rows`, `view-browse`, `view-schema`, `view-export` |
| Browse | `where-input`, `where-clear`, `refresh-btn`, `add-row-btn`, `delete-selected-btn`, `export-menu-btn`, `export-menu`, `columns-menu-btn`, `columns-label`, `columns-menu`, `mask-toggle`, `mask-icon`, `mask-label`, `add-filter-btn`, `pagination-info`, `page-prev`, `page-next`, `page-indicator`, `grid-wrap` |
| Console | `sql-console`, `console-resize`, `console-pill`, `console-run`, `console-format`, `console-clear`, `console-save`, `console-collapse`, `console-body`, `sql-editor`, `sql-status`, `sql-status-text`, `sql-result` |
| Schema | `schema-title`, `schema-copy-btn`, `schema-cols-body`, `schema-indexes-wrap`, `schema-indexes-list`, `schema-triggers-wrap`, `schema-triggers-list`, `schema-ddl` |
| Export | `export-csv`, `export-json`, `export-sql`, `export-sqlite`, `export-import-btn` |
| Modals | `open-modal`, `path-input`, `up-btn`, `open-confirm`, `open-cancel`, `dir-list`, `add-row-modal`, `add-row-title`, `add-row-form`, `add-row-fields`, `add-row-cancel`, `add-row-submit`, `settings-modal`, `settings-theme`, `settings-page-size`, `settings-mask-default`, `settings-close`, `toast-container` |

- [ ] **Step 1: Write the failing mask tests** — `test/unit/mask.test.js`

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { isSensitiveColumn, maskValue, typeLabel } from '../../public/mask.js';

test('sensitive column names match whole or prefixed tokens', () => {
  for (const name of ['no_telp', 'telp', 'nik', 'NIK_warga', 'email', 'email_alt', 'hp', 'no_wa', 'wa', 'phone_number', 'alamat', 'kartu_kredit', 'password', 'api_token', 'no_hp']) {
    assert.equal(isSensitiveColumn(name), true, name);
  }
  for (const name of ['warna', 'nama', 'jumlah', 'note', 'watcher', 'harga', 'highest', 'total']) {
    assert.equal(isSensitiveColumn(name), false, name);
  }
});

test('maskValue keeps the outer characters and hides the middle', () => {
  assert.equal(maskValue('081244550901'), '0812••••0901');
  assert.equal(maskValue('1101021208850001'), '1101••••0001');
  assert.equal(maskValue('1234567'), '••••');
  assert.equal(maskValue(12345678), '1234••••5678');
  assert.equal(maskValue(null), '');
});

test('typeLabel maps declared types to badge text', () => {
  assert.equal(typeLabel('text'), 'TEXT');
  assert.equal(typeLabel(''), '');
  assert.equal(typeLabel(null), '');
  assert.equal(typeLabel('integer'), 'INTEGER');
  assert.equal(typeLabel('int(11)'), 'INTEGER');
  assert.equal(typeLabel('REAL'), 'REAL');
  assert.equal(typeLabel('varchar(255)'), 'VARCHAR');
  assert.equal(typeLabel('character varying(100)'), 'CHARACTER');
  assert.equal(typeLabel('   '), '');
});
```

- [ ] **Step 2: Run and see it fail** — `node --test test/unit/mask.test.js` — Expected: FAIL, module not found.

- [ ] **Step 3: Implement the pure modules**

- `public/mask.js`:

```js
const SENSITIVE = ['telp', 'telepon', 'phone', 'whatsapp', 'nik', 'ktp', 'email', 'passw', 'secret', 'token', 'rekening', 'norek', 'kartu', 'card', 'alamat'];
const SENSITIVE_EXACT = ['wa', 'hp'];
const KNOWN_TYPES = ['TEXT', 'INTEGER', 'REAL', 'BLOB', 'NUMERIC'];

export function isSensitiveColumn(name) {
  return String(name ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .some((token) => SENSITIVE_EXACT.includes(token) || SENSITIVE.some((word) => token.startsWith(word)));
}

export function maskValue(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (text.length < 8) return '••••';
  return `${text.slice(0, 4)}••••${text.slice(-4)}`;
}

export function typeLabel(type) {
  const text = String(type ?? '').trim().toUpperCase();
  if (text === '') return '';
  const head = text.split('(')[0].trim();
  if (KNOWN_TYPES.includes(head)) return head;
  if (['INT', 'BIGINT', 'SMALLINT', 'TINYINT', 'MEDIUMINT'].includes(head)) return 'INTEGER';
  return head.slice(0, 10).trim();
}
```

- `public/store.js`: `KEYS` frozen object with the eight keys; `getStored(key, fallback)` = `try { raw = localStorage.getItem(key); return raw === null ? fallback : JSON.parse(raw); } catch { return fallback; }`; `setStored(key, value)` = `try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }`.
- `public/icons.js`: `icon(name, className = 'icon')` creates an `svg` (namespace `http://www.w3.org/2000/svg`, class, `aria-hidden="true"`) with a `use` element whose `href` attribute is `#i-${name}`.

- [ ] **Step 4: Run the mask tests** — `node --test test/unit/mask.test.js` — PASS.

- [ ] **Step 5: Fonts and static content types**

- `server/http.js`: extend `CONTENT_TYPES` with `.woff2: 'font/woff2'`, `.woff: 'font/woff'`, `.svg: 'image/svg+xml'`.
- Download the latin variable font files (skip the `@font-face` block and keep the system stacks if the network fails):

```bash
UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"
mkdir -p public/fonts
INTER=$(curl -s -A "$UA" "https://fonts.googleapis.com/css2?family=Inter:wght@400..700&display=swap" | awk '/\/\* latin \*\//{f=1} f && /src:/{match($0, /https:[^)]+/); print substr($0, RSTART, RLENGTH); exit}')
curl -s -o public/fonts/inter-latin.woff2 "$INTER"
MONO=$(curl -s -A "$UA" "https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400..600&display=swap" | awk '/\/\* latin \*\//{f=1} f && /src:/{match($0, /https:[^)]+/); print substr($0, RSTART, RLENGTH); exit}')
curl -s -o public/fonts/jetbrains-mono-latin.woff2 "$MONO"
curl -s -o public/fonts/OFL.txt "https://raw.githubusercontent.com/google/fonts/main/ofl/inter/OFL.txt"
curl -s -o public/fonts/JetBrainsMono-OFL.txt "https://raw.githubusercontent.com/google/fonts/main/ofl/jetbrainsmono/OFL.txt"
ls -l public/fonts
```

- Verify each woff2 starts with `wOF2` (`head -c 4 public/fonts/inter-latin.woff2`); a downloaded error page instead means the URL extraction failed -> delete the file and skip `@font-face`.
- `@font-face` in `style.css` (only when both files exist): `Inter` `font-weight 400 700`, `JetBrains Mono` `font-weight 400 600`, `src: url('fonts/inter-latin.woff2') format('woff2')`, `font-display: swap`, `unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD`.

- [ ] **Step 6: Write the shell and styles**

- `public/index.html`: follow the mockup structure section for section (`docs/Quick-DB Redesign.html`): header, sidebar, tab bar, the three views, the console section, the three modals, the toast container; use the id contract above; convert Tailwind classes into semantic classes you define in `style.css` (e.g. `.btn`, `.btn-primary`, `.btn-ghost`, `.pill`, `.badge`, `.card`, `.icon`); put the inline `<svg class="sprite" aria-hidden="true" style="display:none">` with `<symbol id="i-<name>" viewBox="0 0 24 24">` Lucide paths (MIT) for: `database, folder-open, download, upload, x, search, sun, moon, panel-left, hard-drive, plus, table-2, table, terminal, git-branch, filter, refresh-cw, trash-2, chevron-down, chevron-up, chevron-left, chevron-right, columns-3, eye, eye-off, play, align-left, trash, bookmark, history, settings, copy, check, file-spreadsheet, file-json, file-code, arrow-up-down, arrow-up, arrow-down, plus-circle, save, circle` (fetch each path from `https://unpkg.com/lucide-static@latest/icons/<name>.svg` while implementing, or hand-copy from the mockup's usage; runtime must not call unpkg). Static markup uses `<svg class="icon"><use href="#i-name"></use></svg>` directly. The script tag is `<script type="module" src="app.js"></script>`. `<html lang="en" class="dark">`; add a tiny inline `<script>` in `<head>` before `style.css` that removes `dark` when `localStorage.getItem('qd-theme')` parses to `"light"` (wrapped in try/catch), so the first paint already has the right theme.
- `public/style.css`: define the tokens and use them everywhere (no raw hex outside `:root`):
  - Dark (default, `html.dark`): `--bg: #0b1120; --bg-panel: #080d18; --bg-raised: #131c2e; --bg-hover: #182338; --border: #1e293b; --text: #e2e8f0; --text-muted: #94a3b8; --text-dim: #64748b; --accent: #3b82f6; --accent-soft: rgba(59,130,246,.12); --ok: #10b981; --warn: #f59e0b; --danger: #f43f5e; --badge-bg: #0f172a;`
  - Light (`html:not(.dark)`): `--bg: #f8fafc; --bg-panel: #ffffff; --bg-raised: #f1f5f9; --bg-hover: #e2e8f0; --border: #e2e8f0; --text: #0f172a; --text-muted: #475569; --text-dim: #94a3b8; --accent: #2563eb; --accent-soft: rgba(37,99,235,.10); --ok: #059669; --warn: #d97706; --danger: #e11d48; --badge-bg: #ffffff;`
  - Components: 52px header; 224px sidebar; `.grid` table with sticky `thead`; `td.null` muted italic; `td.blob`, `td.masked` muted; `td.num` right-aligned; `th .type-badge` mono 10px; `.modal` overlay with `[hidden]{display:none}`; `.toast` stack bottom-right; `.menu` dropdown; `.context-menu`; `.pulse` keyframes for the connected dot; thin scrollbars (7px).
- `public/grid.js` (rewrite):

```js
import { icon } from './icons.js';
import { isSensitiveColumn, maskValue, typeLabel } from './mask.js';

export function renderGrid(container, options) { /* see rules below */ }
```

Rules (from the spec's Browse behavior): checkbox column only when `keys` is an array; header per visible column (skip `hidden`): name, `typeLabel(column.type)` badge when non-empty, sort arrow when `sort.column === column.name` else dimmed `arrow-up-down` icon when `onSort` given; header click calls `onSort(column.name)`. Body row: checkbox when selectable (checked from `selected`), cells in column order; `null` -> muted `NULL` text; `$blob` -> `[BLOB n]` muted; number -> right aligned; masked column (when `mask && isSensitiveColumn(column.name)` and value non-null) -> `maskValue(value)` with class `masked` and `title="Masked column — turn masking off to edit"` and no edit handlers; otherwise plain text. Editable cells (`editable && onEdit && !isBlob && !masked`) get `tabindex=0`, `dblclick` and Enter -> inline `<input class="cell-input">` (value `''` for null, `String(value)` otherwise), Enter/blur commits `onEdit(key, columnName, input.value)`, Esc cancels and restores the text; `contextmenu` opens the `.context-menu` with one `Set NULL` button calling `onSetNull(key, columnName)`. Keep the context-menu close-on-outside-mousedown logic from the current `grid.js`.

- [ ] **Step 7: Write `public/app.js` (core)**

Structure (state in one object, no framework):

```js
const state = {
  dbs: [], currentDbId: null, tables: [], currentTable: null,
  page: { limit: 200, offset: 0, sort: null, dir: 'asc', where: '' },
  selected: new Set(), rows: null, hidden: new Map(),  // key `${dbId}:${table}` -> Set of hidden column names
  mask: false, schema: null, saved: [], history: [], dir: null,
  loadSeq: 0,          // request sequence guard
  whereTimer: null,    // debounce timer
};
```

Behavior to implement (all from the spec, exact wording from the spec):
- Boot: `initToken()`; restore `state.mask` from `KEYS.mask` (fallback `KEYS.maskDefault` fallback `false`); `state.page.limit` from `KEYS.pageSize` (100/200/500, else 200); `state.saved`/`state.history` from store (arrays, else `[]`); theme is read by a tiny inline `<script>` in `<head>` that adds/removes `dark` on `<html>` from `KEYS.theme` before first paint (default dark); `wire(); refreshDbs();`.
- `refreshDbs(preferredId)`: same flow as today plus sidebar connections list, breadcrumb (`breadcrumb-kind` = `sourceKind`, `breadcrumb-name` = `<name> (<kind>)`), connected pill (`Connected` with pulsing dot when a db is selected, else `No database`), `reimport-btn.disabled = !(db && db.kind === 'working')`, `close-db-btn.disabled = !db`, `console-pill` = db name (Task 5 wires the console; in Task 4 set textContent if the element exists).
- Sidebar: `connections-list` (one button per db, active class on current, click -> `selectDb`), `tables-count` = `Tables (n)`, `tables-list` (buttons; row-count pill `formatNumber(table.rows)`; views excluded), `views-count` = `Views (n)`, `views-list`; clicking a table or view selects it and shows the browse tab. `connections-add` and sidebar `+` buttons: `connections-add` opens the file dialog; `tables-add` inserts `CREATE TABLE new_table (\n  id INTEGER PRIMARY KEY,\n  name TEXT\n);` into `#sql-editor` and focuses it; `saved-add`/`history-clear` wired in Task 5.
- `selectDb(id)`: set current, clear table/selection, `loadTables()`.
- `loadTables()`: fetch tables; render sidebar; auto-select first table (or the remembered one) via `selectTable`.
- `selectTable(name)`: reset page (offset 0, sort null, dir asc, where ''), clear `#where-input`, clear selection, `renderSidebar()`, `showTab('browse')`, `loadRows()`; toggle `tab-sql`/tabs state unchanged.
- `loadRows()`: sequence guard — `const seq = ++state.loadSeq;` ... after await, `if (seq !== state.loadSeq) return;`; query params `limit/offset`, `sort/dir`, `where` (trimmed, non-empty); on error: toast message, keep the previous rows and grid; on success, step back a page if the page is empty and offset > 0 and total > 0 (existing rule); `renderRows()`.
- WHERE: `input` event sets a 300ms timer that applies (`state.page.where = value; offset = 0; loadRows()`); Enter applies immediately and cancels the timer; `where-clear` empties, applies, hides itself while the input is empty.
- `add-filter-btn`: builds `<first text-like column> LIKE '%%'` (first column whose declared type contains `CHAR` or `TEXT`, else the first column), sets `#where-input`, focuses it and selects from index of first `'` + 1 to the last `'`; disabled when the table has no columns.
- Page size changes from settings reload at offset 0 (Task 6 wires the dialog; expose `setPageSize(n)`).
- Pager: `pagination-info` = `Showing <a>–<b> of <n>` (`formatNumber` = `toLocaleString('en-US')`), `page-indicator` = `<x> of <y>` with `y = Math.max(1, Math.ceil(total / limit))`, prev/next disabled at the ends, empty table -> `Showing 0–0 of 0` and `0 of 0`.
- Columns menu: build a checkbox per column from `state.rows.columns` (checked unless in the hidden set); change toggles the set (block hiding the last visible column with an info toast `At least one column stays visible`); `columns-label` = `Columns (<visible>/<total>)`; menu closes on outside click and Esc.
- Export dropdown (`#export-menu`): two items `data-format="csv"` / `data-format="json"` -> Task 6 wires downloads; in Task 4 make the button toggle the menu and items call `toast('Export is wired in the Export tab')`? No — Task 6 changes it; Task 4 keeps the menu markup and close behavior only, items wired in Task 6.
- Mask toggle: `#mask-toggle` flips `state.mask`, persists `KEYS.mask`, swaps `#mask-icon` (`use` href `#i-eye-off`/`#i-eye`), `#mask-label` (`Masked`/`Visible`), re-renders rows.
- Editing: `onEdit`/`onSetNull` -> `PATCH .../rows/<encoded key>`; errors toast, then reload rows; success reloads rows.
- Selection: `onToggle` updates `state.selected`; `#delete-selected-btn` label `Delete Selected (n)` and disabled at 0; click confirms `Delete <n> row(s)?` then `POST .../rows/delete`, clears selection, reloads; rows surviving a pager step keep selection keys (keys are row keys, no change).
- Add Row: `#add-row-btn` opens `#add-row-modal` after `GET .../schema`; sets `#add-row-title` = `Add New Row to <table>`; builds one field per column in `#add-row-fields` (label `<name>` + mono `<type>`, text input `data-col`, a `NULL` checkbox `data-null` that disables the input); submit -> collect: checkbox checked -> `null`; input empty -> omit; else string; `POST .../rows {values}`; success closes modal, reloads rows, `toast('Row added', 'success')`; error toasts the message and leaves the modal open. `#add-row-btn` disabled when the current table is a view or not editable.
- Re-import (`#reimport-btn`) and Close (`#close-db-btn`) keep today's behavior: re-import confirms `Re-import from the source file? Local edits in this working copy are lost.`, calls `POST .../reimport`, reloads tables and the current table, toasts `Re-imported from the source file`; errors toast. Close asks `Close this working copy? Local edits in the copy are discarded.` only for working copies, calls `DELETE /api/databases/<id>`, then refreshes the list (no db selected).
- Open-file dialog: same behavior as today (`listDir`, `renderDir`, `openPath`, directory path in the input browses into it, `Up`, `Cancel`, Enter in the input confirms), restyled with the mockup's markup; `#open-modal` and `#settings-modal` and `#add-row-modal` close on Esc and backdrop click.
- `toast(message, variant = 'info')`: bottom-right stack in `#toast-container`, class `toast toast-<variant>`, auto-remove after 2.6s, at most 4 (drop the oldest).
- Drag state: keep `renderTabs` label `tab-table-name` = current table name (or `—`) and `tab-total-rows` = `<n> total rows` from `state.rows.total` (or `0 total rows`).
- Placeholders for Task 5/6: `#view-schema` shows `Select a table to see its schema.`; `#view-export` cards render but buttons toast `Not wired yet` (Task 6 replaces); console buttons are inert (Task 5).

- [ ] **Step 8: Browser verification (core)**

Prepare fixtures (write to the scratch dir, then run once):

```js
// C:/Users/Administrator/AppData/Local/hermes/cache/scratch/qd-fixture.mjs
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const base = 'C:/Users/Administrator/AppData/Local/hermes/cache/scratch/qd-redesign';
rmSync(base, { recursive: true, force: true });
mkdirSync(`${base}/data`, { recursive: true });
mkdirSync(`${base}/files`, { recursive: true });
const db = new DatabaseSync(`${base}/files/users.db`);
db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, no_telp TEXT, nik TEXT, warna TEXT);
INSERT INTO users (name, no_telp, nik, warna) VALUES ('Rey','081244550901','1101021208850001','merah'),('Ana','081366775123','1101040504900093','biru');
CREATE TABLE logs (id INTEGER PRIMARY KEY, msg TEXT NOT NULL);
INSERT INTO logs (msg) VALUES ('a'),('b');
CREATE INDEX idx_logs_msg ON logs (msg);
CREATE VIEW v_users AS SELECT name FROM users;`);
db.close();
writeFileSync(`${base}/files/people.csv`, 'name,age\nRey,30\nAna,25\n');
```

Start the server: `QUICK_DB_DATA=C:/Users/Administrator/AppData/Local/hermes/cache/scratch/qd-redesign/data QUICK_DB_NO_BROWSER=1 node server/main.js` (background). Open the printed `http://127.0.0.1:<port>/?token=...` with the browser tool.

Check (each line is an assertion):
1. Page loads with no console error; `<html class="dark">`; header shows `quick-db`, `No database`, the search box and the two icon buttons; sidebar shows `Tables (0)`, `Views (0)`, `Saved Queries`, `History`, `Settings`; `#sql-console` is visible under the browse view.
2. Open File -> dialog lists the home directory (entries have `dir` / kind labels); typing `.../qd-redesign/files/users.db` in `#path-input` and Open loads the connection: sidebar shows `users`, `logs`, `views: v_users`; breadcrumb `sqlite / users.db (direct)`; pill `Connected`; `Re-import` disabled, `Close` enabled.
3. Grid shows 2 rows, headers `(-, id, name, no_telp, nik, warna)` with type badges (`INTEGER`, `TEXT`, …); pager `Showing 1–2 of 2`, `1 of 1`.
4. Mask toggle on: `no_telp` shows `0812••••0901`, `nik` shows `1101••••0001`, `name` and `warna` stay visible; toggle off restores the full values. Double-click while masked does nothing; after toggling off, double-click edits and Enter persists (`name` -> `Edited`, grid reloads).
5. Column toggle: hide `warna` -> header disappears, label `Columns (4/5)`; try to hide the last remaining column -> info toast, column stays.
6. Sort: click `name` header -> asc (Ana, Rey) with an up arrow; click again -> desc.
7. WHERE: type `name LIKE 'R%'` -> after ~300ms grid shows 1 row; clear -> 2 rows; type `nope =` -> error toast and the previous grid remains. Add Filter -> input becomes `name LIKE '%%'` with the inner text selected.
8. Add Row -> modal lists `id`, `name`, `no_telp`, `nik`, `warna`; leave all empty and submit -> row with NULLs appears, pager `Showing 1–3 of 3`; reopen, type `X` in `name`, submit -> row added; reopen, open `logs`, Add Row with `msg` empty -> error toast stays visible and modal stays open.
9. Select 2 rows -> button `Delete Selected (2)` -> confirm -> rows removed, selection cleared.
10. Corrupt storage: in the console run `localStorage.setItem('qd-page-size', '{oops'); localStorage.setItem('qd-saved', 'x'); localStorage.setItem('qd-mask', 'oops')` then reload -> app boots (defaults, no crash), no console error.
11. `npm test` — PASS.

- [ ] **Step 9: Commit**

```bash
git add public server/http.js test/unit/mask.test.js
git commit -m "feat: redesign shell, sidebar, browse grid and add-row dialog"
```

---

### Task 5: SQL console, saved queries and history

**Files:**
- Create: `public/console.js`
- Modify: `public/app.js` (wire console + sidebar saved/history lists + SQL Query tab)
- Test: browser checks only (pure display logic is covered by Task 4 unit tests).

**Interfaces:**
- Consumes: `api`, `renderGrid` (`columns: [{name, type: '', pk: 0}]`, `keys: null`, `editable: false`), `KEYS`/`getStored`/`setStored`, `icon`, `toast(message, variant)`, `state.mask`.
- Produces: `public/console.js`:

```js
export function initConsole({ getDbId, getMask, toast, onStoreChange }) -> {
  focus(), setSql(text), getSql(), expand(), collapse(), toggle(), isCollapsed(), rerender(), refresh(),
}
```
- `getDbId()` returns the current db id or null; `getMask()` returns `state.mask`; `toast` is app's toast; `onStoreChange()` re-renders the sidebar History and Saved Queries lists; `rerender()` re-renders the last result grid with the current mask; `refresh()` updates `#console-pill` (db name or `No database`) and restores the persisted height/mode.

- [ ] **Step 1: Implement `public/console.js`**

- Restore from `KEYS.console` (`{height: number, mode: 'default'|'expanded'|'collapsed'}`; defaults `{height: 245, mode: 'default'}`); apply height to `#sql-console` (`style.height = `${height}px``), collapsed -> body hidden and height `42px`, icon `#i-chevron-up`, else `#i-chevron-down`; persist on every change.
- `#console-resize` drag: mousedown sets a flag, window mousemove sets `style.height` clamped to `[110, window.innerHeight * 0.75]`, mouseup persists `{height, mode: 'default'}`.
- `#sql-editor`: Ctrl/Cmd+Enter runs.
- Run: no db -> `toast('Open a database first', 'info')`; empty -> status amber `Query editor is empty`; confirm rule (`needsConfirm(sql)` — keep the current regexes) -> `window.confirm('This statement changes or removes data without a filter. Run it?')`; `POST /api/databases/<id>/query {sql}`; on throw -> error status with the message; push `{sql, ok, at}` to `KEYS.history` (newest first, max 50) and call `onStoreChange()`; render results.
- Status bar (`#sql-status`, `#sql-status-text`): success class emerald: `Success • <n> statement(s) • <c> changes • <ms> ms` (c = sum of `changes`, ms = sum of `elapsedMs` rounded to 1 decimal); error class rose: `<message>` (the HTTP error) or, when `response.error` is present, `<statement> — <message>`.
- Result area (`#sql-result`): summary line; result selector when more than one result has columns (`Result 1 (N rows)` ...); grid via `renderGrid(box, {columns: result.columns.map(name => ({name, type: '', pk: 0})), rows: result.rows.map(r => result.columns.map(n => r[n])), keys: null, editable: false, editableBy: null, mask: getMask()})`; truncated notice `Result truncated to the first 5000 rows.`; no tabular result -> `Query ran. <c> changes.` line only. Keep the last tabular list + selected index in module state so `rerender()` can redraw with the current mask.
- Format button: best-effort formatter — trim, collapse whitespace outside single quotes? Keep simple: uppercase a keyword list (`select, from, where, order by, group by, having, limit, offset, join, left join, inner join, on, as, and, or, not, null, insert into, values, update, set, delete, create, table, index, view, trigger, drop, alter, primary key, foreign key, references, default, unique, check, distinct, case, when, then, else, end`), then put a newline before `FROM|WHERE|GROUP BY|ORDER BY|HAVING|LIMIT|OFFSET|JOIN|LEFT JOIN|INNER JOIN|UNION` occurrences (regex, case-insensitive). Toast `SQL formatted`.
- Clear button: empties `#sql-editor`, focuses it.
- Save button and `#saved-add`: read `#sql-editor` value; empty -> `toast('Editor is empty')`; `prompt('Query name')`; cancel/null -> nothing; store `{id: randomHex, name, sql}` appended to `KEYS.saved`; `toast('Query saved', 'success')`; `onStoreChange()`.
- `expand()`: set height `window.innerHeight * 0.62` px, mode `'expanded'`, body visible, focus editor. `collapse()`/`toggle()` per spec. `refresh()` re-applies the persisted mode when the db changes.

- [ ] **Step 2: Wire in `public/app.js`**

- `const consoleApi = initConsole({ getDbId: () => state.currentDbId, getMask: () => state.mask, toast, onStoreChange: () => { renderSidebar(); } });` — call `consoleApi.refresh()` after `selectDb`, and `consoleApi.rerender()` inside the mask toggle handler.
- `showTab('sql')`: `showTab('browse')` visuals + `consoleApi.expand()` (the SQL Query tab shows the browse view with the console expanded, per the mockup); `showTab('browse')` keeps the console at its persisted height. `selectTable` no longer forces `showTab('browse')` when the user is on the SQL tab (only switch when the active tab is schema/export).
- Sidebar `saved-list`: one row per saved entry — name (title = sql first line), click -> `setSql(sql)` + `consoleApi.focus()`, `x` button -> `confirm('Delete saved query "<name>"?')` then remove from `KEYS.saved` and re-render; `saved-count` = `Saved Queries (n)`? Use plain `Saved Queries (n)` text in the header with the existing `#saved-count` element.
- Sidebar `history-list`: newest 20 entries; each row shows `HH:MM` local time and a colored dot (`ok` emerald, error rose), title = first line of sql; click -> `setSql(sql)` + focus; `#history-clear` asks `Clear the query history?` then stores `[]`.
- Global search (Task 6) filters these lists too — leave the hooks in `renderSidebar` (`state.filter`).

- [ ] **Step 3: Browser verification**

With the Task 4 fixture server running (restart it to pick up the new files):
1. Console visible with header `SQL Console`, the db pill, Run/Format/Clear/Save, collapse chevron; type `SELECT name, no_telp FROM users; SELECT COUNT(*) AS n FROM logs` and press Run -> status `Success • 2 statement(s) • 0 changes • <ms> ms`; result selector shows `Result 1 (2 rows)` and `Result 2 (1 row)`; switching works; with mask on, `no_telp` is masked in the result grid and unmasks when the toolbar mask toggle flips.
2. Run `SELECT * FROM missing` -> rose status with the failing statement and `no such table: missing`.
3. Run empty editor -> amber `Query editor is empty`.
4. Format on `select name from users where id=1 order by name` -> keywords uppercase, `FROM`/`WHERE`/`ORDER BY` on their own lines.
5. Clear empties the editor.
6. Save with name `top users` -> sidebar `Saved Queries` shows it; clicking reloads it into the editor (does not run); `x` deletes after confirm.
7. History: sidebar `History` lists the runs newest first with dots; clicking loads the SQL; Clear empties it after confirm.
8. Collapse hides the body (panel ~42px), chevron flips; reload -> still collapsed; expand, drag the handle up -> height changes; reload -> height kept.
9. Click `SQL Query` tab -> console grows (~62% of window) and the editor is focused; `Browse Data` restores the folded height.
10. `npm test` — PASS.

- [ ] **Step 4: Commit**

```bash
git add public/console.js public/app.js
git commit -m "feat: docked SQL console with results, format, saved queries and history"
```

---

### Task 6: Schema tab, Export tab, settings, global search, theme and sidebar toggles

**Files:**
- Create: `public/schema.js`
- Modify: `public/app.js`, `public/style.css` (any missing view styles), `public/index.html` (only if a needed id is missing)
- Test: browser checks only; server side is covered by Tasks 1 and 2.

**Interfaces:**
- Consumes: `GET .../schema` (Task 1), `GET .../export?format=&table=` (Task 2), `icon`, `toast`, `state`, `setPageSize(n)` from Task 4.
- Produces: `public/schema.js`:

```js
export function renderSchema(schema)   // fills the schema view from a `tableSchema` response
export function clearSchema()          // resets to the placeholder text
```

- [ ] **Step 1: Implement `public/schema.js`**

- `renderSchema(schema)`: `#schema-title` = `Table Schema: <name>`; `#schema-cols-body` rows: index, name (mono bold), type pill (or `—` when empty), `YES`/`NO` from `notnull`, default (`NULL` muted when null, else mono text) — all via `textContent`; `#schema-indexes-wrap` hidden when `indexes` empty, else `#schema-indexes-list` rows `name (col1, col2)`; `#schema-triggers-wrap` hidden when `triggers` empty, else names; `#schema-ddl` gets the DDL with light highlighting: build nodes by wrapping keywords (`CREATE|TABLE|VIEW|TRIGGER|INDEX|PRIMARY|KEY|NOT|NULL|DEFAULT|UNIQUE|REFERENCES|CHECK`) in `<span class="kw">`, double-quoted identifiers in `<span class="ident">`, single-quoted strings in `<span class="str">`; always use `textContent` on the leaf spans (never `innerHTML` with data).
- `#schema-copy-btn`: `navigator.clipboard.writeText(schema.ddl)`; on success `toast('DDL copied', 'success')`; on failure or missing API use a hidden textarea + `document.execCommand('copy')`; missing `schema.ddl` -> `toast('Nothing to copy')`.

- [ ] **Step 2: Wire views in `public/app.js`**

- `showTab('schema')`: fetch `GET /api/databases/<id>/tables/<encoded table>/schema` for the active table (if any) and `renderSchema`, else `clearSchema()`; also refresh it when `selectTable` runs while the schema tab is visible. Tab buttons get the active class; `#view-schema` shown only for the schema tab, `#view-export` only for export, `#view-browse` for browse and sql.
- `showTab('export')`: if a table is active, nothing to load; download buttons work as below.
- Download (`downloadExport(format)`): build `/api/databases/<id>/export?format=<f>` (+ `&table=<encoded table>` for csv/json/sql); `fetch` with `x-token` header; if `!res.ok` parse the JSON error and `toast(message, 'error')`; read `content-disposition` (`filename="..."`), else fall back to `<table or db>-export.<ext>`; `const blob = await res.blob()`; object URL; hidden `<a download=filename>` click; `URL.revokeObjectURL`; `toast('Downloaded <filename>', 'success')`. Wire `#export-csv`, `#export-json`, `#export-sql`, `#export-sqlite` and the browse-tab `#export-menu` items (`data-format`). Guard: no csv/json/sql download without an active table (toast `Select a table first`); no download without an open db.
- `#export-import-btn` -> opens the file dialog (`#open-modal`).
- Settings (`#settings-btn` opens `#settings-modal`): `#settings-theme` (`dark`/`light`) -> toggles `html.dark`, stores `KEYS.theme`; `#settings-page-size` (100/200/500) -> `setPageSize(n)` (stores `KEYS.pageSize`, sets `state.page.limit`, reloads current table at offset 0, re-renders pager); `#settings-mask-default` checkbox -> stores `KEYS.maskDefault` and sets `state.mask` to it immediately (re-render rows + `consoleApi.rerender()`); close via `#settings-close`, Esc, backdrop.
- Global search (`#global-search`): `input` sets `state.filter = value.trim().toLowerCase()` and re-renders sidebar lists (tables, views, saved queries filtered by substring on name; history filtered by sql text); empty restores everything; Esc clears and blurs; Ctrl/Cmd+K focuses it (keydown listener; prevent default).
- Theme toggle (`#theme-toggle`): flips `html.dark`, stores `KEYS.theme`, swaps the sun/moon `<use>` (the button contains both icons with `dark:`-like CSS or swap `use` href; keep it simple: one svg whose `use` href changes).
- Sidebar toggle (`#sidebar-toggle`): toggles a `sidebar-hidden` class on `#sidebar` (or `hidden`), stores `KEYS.sidebar` `'hidden'|'shown'`, restores at boot.
- Keyboard: Esc closes open modals, menus and the context menu.

- [ ] **Step 3: Browser verification**

Restart the server, open the fixture db again:
1. Schema tab: `Table Schema: users`; columns table shows `id` (`INTEGER`, `YES`? no: `id` notnull false -> `NO`? rule: Nullable = `YES` when `notnull` is false, `NO` when true; `id INTEGER PRIMARY KEY` reports notnull 0 -> `YES`) — check `no_telp TEXT YES NULL`; DDL block shows `CREATE TABLE users (...)` with colored keywords; Copy DDL -> toast `DDL copied`; switch to `logs` -> `CREATE INDEX idx_logs_msg` appears under Indexes; switch to `v_users` -> type `View`?, columns `name`, no indexes, DDL `CREATE VIEW ...`; a table without indexes hides the Indexes section.
2. Export tab: CSV download -> file name `users-<yyyyMMdd-HHmmss>.csv` in the browser's Downloads, content header `id,name,no_telp,nik,warna`; JSON download parses; SQL download contains `BEGIN;` and `INSERT INTO "users"`; SQLite download opens in a fresh `DatabaseSync` with 2 rows. Restart server data dir: files land in the browser Downloads folder, nothing inside `qd-redesign/data`.
3. Browse-tab Export dropdown downloads the same CSV for the active table.
4. Settings: theme -> light palette applies to header/sidebar/grid/console, reload keeps light; page size 100 -> pager shows `Showing 1–2 of 2`, reload keeps 100; mask default on + reload -> `state.mask` starts masked.
5. Global search `log` -> sidebar shows only `logs` (tables) and no views; clear -> all back; Ctrl+K focuses the input.
6. Sidebar toggle hides the sidebar; reload keeps it hidden.
7. Add Row on a table opened in a working copy (people.csv): fields `name TEXT`, `age INTEGER`.
8. `npm test` — PASS.

- [ ] **Step 4: Commit**

```bash
git add public/schema.js public/app.js public/style.css public/index.html
git commit -m "feat: schema view, export downloads, settings, search and theme toggles"
```

---

### Task 7: README, docs sync and final pass

**Files:**
- Modify: `README.md`, `docs/superpowers/specs/2026-12-28-quick-db-design.md` (only if the UI section contradicts the new UI)

**Interfaces:**
- Consumes: nothing. Produces: nothing (docs only).

- [ ] **Step 1: README** — update "What you can do" to describe the new UI: sidebar with connections/tables/views/saved queries/history, tabs Browse Data / SQL Query / Schema & Indexes / Export & Import, docked SQL console, mask toggle, column visibility, add-row dialog with NULL boxes, downloads via Export tab, light/dark theme, settings (rows per page, mask default). Add the two endpoints to the API notes if the README lists them; note fonts are vendored in `public/fonts` (OFL) and nothing loads from the network.

- [ ] **Step 2: Check the old spec** — `docs/superpowers/specs/2026-12-28-quick-db-design.md` describes the original UI (frontend section). Add one line at the top of the Frontend section: `Superseded by 2026-12-28-quick-db-redesign-design.md (UI only; API sections still apply).`

- [ ] **Step 3: Full verification** — `npm test` PASS; run the complete manual checklist from the redesign spec (open SQLite + CSV, browse sort/paging/live WHERE/column toggle/mask, edit/Set NULL/Add Row/delete, schema + copy DDL, all four downloads with correct names and contents, console multi-statement + error + format + clear + collapse + resize + save + history, Add Filter, sidebar lists, settings, global search, reload persistence, masking in both grids).

- [ ] **Step 4: Commit**

```bash
git add README.md docs
git commit -m "docs: describe the redesigned UI"
```

---

## Self-review notes (checked before handoff)

- Spec sections mapped: backend additions -> Tasks 1-3; frontend files -> Tasks 4-6; browse/sidebar/console/schema/export/settings/theme/search behaviors -> Tasks 4-6; guarantees -> Tasks 1-4 (tests + browser checks); verification -> Tasks 4-7.
- Type consistency: `tableSchema` field names (`defaultValue`, `notnull`, `pk`, `indexes[].columns`) match the schema tests and `schema.js`; `exportToTemp`/`sendDownload` names match the route snippet; `renderGrid` option names (`hidden`, `mask`, `selected`, `sort`) are the same in Tasks 4, 5, 6.
- Known builder calls kept with the implementer: CSS class vocabulary, icon path data, exact toast wording, formatter keyword list.
