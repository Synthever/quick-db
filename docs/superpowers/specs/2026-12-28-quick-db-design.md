# quick-db — local database browser and editor: design

Status: draft, under builder review
Date: 2026-12-28
Owner: Rey (RKHYG)

## Intent

quick-db is a local tool to open database files, see their tables, and manage
the data inside them: view, edit, add, delete, and run SQL queries. It runs on
the user's own machine. One user, one process, no hosting.

Why: files arrive in many formats (`.sqlite`, `.db`, `.sql` dumps, `.csv`,
`.json`, `.xlsx`). Today, looking inside them needs a different program per
format. quick-db puts all of them behind one grid and one query box.

## Goals

1. Open a SQLite file from disk and edit it in place.
2. Import `.sql` dumps, `.csv`/`.tsv`, `.json`/`.jsonl`, and `.xlsx` into a
   working SQLite database, then manage and export the data.
3. Grid: browse (paginated, sortable, filterable), edit a cell, add a row,
   delete rows.
4. Query box: run any SQL statement and show the result or the change count.
5. Runs on Windows with Node 26 and no compiled dependencies. No build step.

## Non-goals (v1)

- No live MySQL/PostgreSQL connection. Dumps only.
- No multi-user support, no accounts.
- No table designer UI. Create and alter tables through the query box.
- No `.dbf`, `.parquet`, `.mdb`/`.accdb`, `.bson`.
- No general undo history. Each cell edit is one statement.

## Anti-goals

- Never modify the source file of an import (`.sql`, `.csv`, `.json`, `.xlsx`).
- Do not require a build step, native compilation, or a browser extension to run.
- Do not expose the local API to other web pages or processes on the machine.

## Constraints

- Host: Windows 11, Node v26.14.0, npm 11.21.3, no Rust toolchain.
- Use `node:sqlite` (`DatabaseSync`), built into Node 26.
- Dependencies limited to `csv-parse` (CSV/TSV parsing) and a library for
  `.xlsx` reading (builder's call: `xlsx` or `exceljs`). Everything else uses
  Node built-ins.
- Frontend: plain HTML/CSS/ES modules in `public/`, served by the same Node
  process. No framework, no bundler.
- Server binds `127.0.0.1` only.

## Guarantees and failure modes

| Guarantee | Failure mode |
|---|---|
| An opened SQLite file is edited in place. Each edit is a single SQLite statement, so it is atomic. | The file is locked by another program (Windows) or read-only: return 409 with the SQLite message. No partial write. |
| Before the first write to a directly opened SQLite file in a session, the server writes a consistent snapshot of it into the app data dir with `VACUUM INTO`, through the open connection. Last 5 backups per source file. | The snapshot fails: refuse the write with 500 and a message. Never write without a backup. |
| The server never changes the journal mode of the user's file. | SQLite creates `-wal`/`-shm` files beside a WAL-mode database on open and checkpoints on close. That is normal SQLite behavior and is allowed. If the folder is read-only, SQLite reports the error and the open or the write fails with 409. |
| Export never overwrites an existing file unless the request sets `overwrite: true`. The UI sends that flag only after a confirmation dialog. | Target exists and `overwrite` is `false`: 409 `EEXIST`. |
| Export refuses the source file of the import, the path of any open database, and any path inside the app data dir. | Refused: 403 with the reason. |
| A query result returns at most 5000 rows. A larger result sets `truncated: true`. | Result is larger than the cap: first 5000 rows, `truncated: true`, notice in the UI. |
| Re-opening an import source returns the same working copy, so edits survive a close and reopen. | The user wants the original data back: `reimport` resets the working copy from the source file after a confirmation. |
| Import of CSV and JSONL is streaming, with memory bound by the batch size. JSON arrays and XLSX are read whole. | A JSON or XLSX file is larger than 200 MB: 413 with a message. |
| Import source files are never modified. | Export refuses a target path equal to the source path. |
| Type detection for `.db` files reads the first 16 bytes for `SQLite format 3\0`. | Header does not match: 415 "not a SQLite database". |
| `.sql` import is best effort: every statement that fails is reported with its message. | Some statements fail: continue, report `{okCount, failed:[{index, line, message}]}`. Zero statements succeed: delete the working copy and return 422. |
| Working copies live in the app data dir and survive a restart. | A working copy file is missing at list time: drop it from the manifest. |
| A table without rowid and without a primary key opens read-only in the grid. | Read-only: show a notice, disable edit controls. |
| `NULL` and `""` stay distinct in the grid. | Never coerce `NULL` to `""` on display or on write. |
| The API accepts requests only from the page this process served. | Missing or wrong token, or a foreign `Host` header: 403. |

## Approaches considered

**A. Browser only (SQLite via WebAssembly, e.g. sql.js/wa-sqlite).** A static
page, no server. File chosen in a browser dialog, written back to disk with the
File System Access API (Chromium). Downside: the whole database lives in browser
memory, so large files are heavy; working copies need IndexedDB/OPFS storage;
locked to Chromium.

**B. Local Node server + web UI.** `npm start`, then open the printed
`http://127.0.0.1:<port>` URL. `node:sqlite` opens and edits real files on disk.
Import results become SQLite files in the app data dir. Downside: need Node (it
is installed) and a command to start; two parts (server + UI), but the server is
thin.

**C. Desktop app (Tauri/Electron) packaged as `.exe`.** Final artifact is a
double-clickable app. Downside: heaviest build, no Rust toolchain on this host,
slow iteration.

**Chosen: B.** Node 26 is already on the host and `node:sqlite` is built in, so
nothing needs compiling. The server is a thin layer over SQLite and the web UI
is plain static files. A packaging step (Node SEA) can be added later without
changing the design.

## Decisions made by the owner

- Local only, not hosted.
- Approach B.
- `.sqlite`/`.db` files are edited in place.
- `.sql`/`.csv`/`.json`/`.xlsx` files are never changed: the import result lives
  in a working copy; an Export button writes the data out to a chosen path.
- Base format set: SQLite family (`.sqlite`, `.sqlite3`, `.db`, `.db3`), `.sql`
  dumps, `.csv`/`.tsv`, `.json`/`.jsonl`/`.ndjson`, `.xlsx`. Others later.

## Decisions made by the designer (builder may correct these)

- Windows app data dir: `%LOCALAPPDATA%\quick-db\` (override with
  `QUICK_DB_DATA`; Linux/macOS fallback `~/.local/share/quick-db`).
  Layout: `working/<id>.sqlite`, `manifest.json`, `backups/<hash>/<stamp>.bak`.
- Port: first free port from 4310 upward (try 20, then exit with a message).
- Directly opened files are session-only; the file list after a restart holds
  only working copies. The user re-opens a SQLite file by path.
- Empty CSV cell imports as `NULL`. An empty value typed in the grid is `""`
  unless the user picks "Set NULL".
- JSONL: one JSON object per line. Nested objects and arrays are stored as JSON
  text. A JSON file that is not an array becomes a one-row table.
- XLSX: first sheet only, first row is the header row, dates become ISO 8601
  text, booleans become `1`/`0`.
- Column types are inferred from the first 1000 non-empty values:
  all-integer -> `INTEGER`, all-numeric -> `REAL`, otherwise `TEXT`. Mixed ->
  `TEXT`.
- Table name for an import: the file base name, cleaned to `[A-Za-z0-9_]`, with
  `_2`, `_3` appended on collision inside the working copy.
- Re-opening an import source path returns the existing working copy
  (`reused: true`). `POST /api/databases/:id/reimport` replaces that working
  copy's data with a fresh import from `sourcePath`, after the UI confirms.
- Query box statements run one by one in autocommit and stop at the first
  error. `BEGIN`/`COMMIT` typed in the box work as usual.
- Export guards: refuse an existing target unless `overwrite: true`; refuse the
  import source, the path of any open database, and paths inside the app data
  dir.
- CSV and JSONL imports stream. JSON arrays and XLSX files are read whole and
  refused above 200 MB.
- The browser check is a manual checklist, run once by the builder. No browser
  automation dependency.
- Destructive SQL confirm: the query box asks for confirmation before running a
  statement that starts with `DROP`, `ALTER`, `TRUNCATE`, or a `DELETE`/`UPDATE`
  with no `WHERE`. This is a UI guard only, not a security control.
- Grid page size 200 (max 500 requested). A filter bar sends a raw `WHERE`
  clause. A sort sets `ORDER BY`.

## Architecture

```
server/
  index.js        http server, port pick, static files, open browser at start
  security.js     token, Host check, JSON body limit, error shape
  registry.js     open database registry (Map), manifest, backups
  detect.js       magic bytes + extension -> kind
  db.js           tables, rows, row identity, CRUD, query execution
  sqlsplit.js     statement splitter (quotes, comments, trigger bodies)
  sqltranslate.js MySQL/PostgreSQL dump -> SQLite rewrites
  importer/
    csv.js  json.js  xlsx.js  sql.js
  export.js       csv / json / sql / sqlite writers
public/
  index.html  app.js  api.js  grid.js  style.css
test/
  unit/      node:test for sqlsplit, sqltranslate, importers, export
  api/       node:test integration against a temp data dir + fixtures
```

Registry entry: `{id, kind: 'direct' | 'working', name, path, sourcePath?,
conn, openedAt, backedUp}`. `id` is a short random hex string. One
`DatabaseSync` connection per open id. Close on `DELETE /api/databases/:id`.

## API

All under `/api`, JSON bodies, `X-Token` header required. Errors:
`{error: {code, message, detail}}` with an HTTP status.

| Method | Path | Body / Query | Result |
|---|---|---|---|
| GET | `/api/health` | — | `{ok: true}` |
| GET | `/api/files` | `?dir=<abs path>` | `{dir, parent, entries: [{name, path, isDir, kind}]}`; directories first; `kind` is `sqlite`, `sql`, `csv`, `tsv`, `json`, `jsonl`, `xlsx`, or `unknown` |
| POST | `/api/open` | `{path}` | `{id, kind, sourceKind, name, path, tableCount, reused?, import?: {okCount, failed}}` |
| POST | `/api/databases/:id/reimport` | — | `{ok: true, tableCount, import: {okCount, failed}}` |
| GET | `/api/databases` | — | `[{id, name, kind, sourceKind, path, sourcePath, sizeBytes, openedAt}]` |
| DELETE | `/api/databases/:id` | — | `{ok: true}`; working copy file is deleted too |
| GET | `/api/databases/:id/tables` | — | `[{name, type: 'table' | 'view', rows, editable, editableBy: 'rowid' | 'pk' | null}]` |
| GET | `/api/databases/:id/tables/:name/rows` | `?limit=200&offset=0&sort=<col>&dir=asc|desc&where=<expr>` | `{columns: [{name, type, pk}], rows, keys, total, editable, editableBy}` |
| PATCH | `/api/databases/:id/tables/:name/rows/:key` | `{changes: {col: value}}` | `{ok: true, changes: 1}` |
| POST | `/api/databases/:id/tables/:name/rows` | `{values: {col: value}}` | `{ok: true, key}` |
| POST | `/api/databases/:id/tables/:name/rows/delete` | `{keys: [...]}` | `{ok: true, deleted: n}`; one transaction |
| POST | `/api/databases/:id/query` | `{sql}` | `{results: [{statement, columns?, rows?, truncated?, changes, elapsedMs}], error?: {index, statement, message}}`; stops at the first error |
| POST | `/api/databases/:id/export` | `{format: 'csv' | 'json' | 'sql' | 'sqlite', table?, path, overwrite?: boolean}` | `{ok: true, path, bytes}`; 409 `EEXIST`; 403 protected path |

`kind` is `direct` for a SQLite file opened in place, or `working` for an
imported working copy. `sourceKind` is the detected file kind (`sqlite`, `sql`,
`csv`, `tsv`, `json`, `jsonl`, `xlsx`).

Cell encoding in JSON: `NULL` -> `null`; INTEGER/REAL -> number; TEXT -> string;
BLOB -> `{"$blob": {"bytes": n, "hex": "<first 64 hex chars>"}}`, read-only in the
grid.

Row key: `rowid:<integer>` for rowid tables; `pk:<url-encoded JSON array>` for
tables identified by primary key. `keys` in the rows response matches the order
of `rows` and is `null` when the table is read-only.

Table identity rules:

1. `SELECT rowid FROM t LIMIT 1` succeeds -> editable by `rowid`.
2. Else `PRAGMA table_info(t)` has `pk > 0` columns -> editable by `pk`.
3. Else, or for views and virtual tables -> read-only.

## Import pipeline

1. Detect kind (`detect.js`): read the first 16 bytes; `SQLite format 3\0` wins
   over any extension. Otherwise use the extension.
2. SQLite kind -> open direct (`registry.openDirect`).
3. Any other kind -> create a working copy `working/<id>.sqlite` and fill it:
   - CSV/TSV: `csv-parse` in stream mode; first row is the header. Missing,
     empty, or duplicate header names become `c1..cn`. Rows are typed by
     inference from the first 1000 non-empty values and inserted with a
     prepared statement in batches of 1000.
   - JSON/JSONL: JSONL is read line by line as a stream. A JSON array is parsed
     whole (200 MB limit). Keys are unioned in first-seen order.
   - XLSX: first sheet (200 MB limit).
   - SQL: `sqlsplit` -> `sqltranslate` -> execute each statement on the working
     copy; count ok and failed.
4. All rows of one table are inserted inside one transaction. On a table
   failure, roll back that table and report.
5. Reply with `{id, tableCount, import: {okCount, failed}}`. When the source
   path already has a working copy, return that copy with `reused: true` and
   do not import again.

## sqltranslate rules (best effort)

MySQL: drop backticks; drop `CREATE DATABASE`/`USE`; drop `SET ...`,
`LOCK TABLES`, `UNLOCK TABLES`; drop `/*! ... */` and `-- ` comments; drop table
options after the closing parenthesis (`ENGINE=`, `DEFAULT CHARSET=`,
`COLLATE=`, `COMMENT=`); `AUTO_INCREMENT` column attribute -> `AUTOINCREMENT`
with the column type set to `INTEGER PRIMARY KEY`; drop `UNSIGNED`; drop inline
`KEY`, `INDEX`, `CONSTRAINT ... FOREIGN KEY`; turn `CONSTRAINT name UNIQUE (cols)`, a named table constraint, so the translator
keeps returning one statement; `'0000-00-00'` date defaults pass
through as text.

PostgreSQL: `SERIAL`/`BIGSERIAL` -> `INTEGER`; drop `::type` casts; drop
`DEFAULT nextval(...)`; skip `SET`, `CREATE SEQUENCE`, `ALTER TABLE ... OWNER
TO`, `OWNER TO`, `SELECT pg_catalog.setval(...)`; `E'...'` -> `'...'`.

A statement that still fails after translation is reported and skipped. The
translator never rewrites `INSERT` values.

## Export

- `csv`: RFC 4180 quoting, header row, `NULL` -> empty field, BLOB -> hex.
- `json`: array of objects, one per row; BLOB -> `{"$blob": hex}`.
- `sql`: SQLite dialect `BEGIN; CREATE TABLE ...; INSERT INTO ...; COMMIT;`.
- `sqlite`: copy the working database file to the target path (for a direct
  open: write a `VACUUM INTO` snapshot of the source).
- Refuse when `path` equals the source file of the import, matches the path of
  any open database, or is inside the app data dir (403).
- Refuse when the target file exists and `overwrite` is not `true` (409
  `EEXIST`). The UI asks for confirmation, then sends `overwrite: true`.

## UI

> Superseded by `2026-12-28-quick-db-redesign-design.md` (UI only; the API,
> import and export sections of this document still apply).

One page, three regions:

```
+--------------------------------------------------------------+
| quick-db   [Open file]  [db list v]                [status]  |
+----------------+---------------------------------------------+
| tables         | [Browse] [Query]   <table name>             |
|  users    1.2k | sort/filter: [where ...] [refresh] [export] |
|  orders   48   | +------------------------------+----------+ |
|                | | [] | id | name       | email   |          |
|                | | [] | 1  | Rey        | r@x.id  |          |
|                | +------------------------------+----------+ |
|                | 1-200 of 1200   [<] [>]  page 1             |
+----------------+---------------------------------------------+
```

- Open file opens a modal file browser backed by `/api/files` with a path input,
  up arrow, and directory list. A path can be typed directly.
- Tables click -> Browse tab for that table.
- Grid editing: double-click or Enter on a cell opens an input; Enter or blur
  commits with PATCH; Esc cancels. A context action sets `NULL`. A `NULL` cell
  shows a muted `NULL` badge.
- Add row: `+ Row` inserts a row of defaults and reloads the page; an error
  (NOT NULL without default) shows a toast.
- Delete: row checkboxes then Delete, with a confirmation dialog.
- Query tab: textarea, Run button, Ctrl+Enter. Statements run in order in
  autocommit and stop at the first error. The result pane shows the grid of the
  last SELECT (or the selected result tab when a run returns several), a
  summary line (`3 statements · 12 changes · 4 ms`), a `truncated` notice when a
  result hit 5000 rows, and the failing statement with its message when an
  error stopped the run.
- Export: format dropdown plus a path input, prefilled with
  `<source>-export.<ext>`. An existing target asks for confirmation before the
  overwrite.
- Errors show as a toast with the server message.

## Security

- Random 32-byte hex token per start, printed in the URL. The page keeps it in
  `sessionStorage` and sends it as `X-Token`. Every `/api` request requires it.
- `Host` header must be `127.0.0.1:<port>` or `localhost:<port>`, else 403.
- No CORS headers. No `OPTIONS` handling.
- Body size limit 10 MB for JSON bodies; file content is read from disk, never
  uploaded.
- The server reads any path the user picks. That is the intent of the tool. The
  token and the `Host` check keep other pages and processes out.

## Testing

- Unit (`node:test`): `sqlsplit` (quotes, comments, trigger bodies), `sqltranslate`
  (MySQL and PostgreSQL fixture dumps), CSV/TSV/JSON/JSONL/XLSX import and type
  inference, magic-byte detection, export writers.
- API integration: start the server on port 0 with a temp `QUICK_DB_DATA`; open
  fixture files; list tables; rows; PATCH; insert; delete; query; import; export;
  assert on disk bytes and on the responses.
- Browser check: a manual checklist the builder runs once in Brave (open a
  fixture SQLite file, edit a cell, add and delete a row, run a query, import a
  CSV, export a CSV). No browser automation harness and no test dependency.

## Left to the builder

- CSS, layout details, icons, and message wording.
- The `.xlsx` library choice (`xlsx` or `exceljs`), contained in
  `server/importer/xlsx.js`.
- Whether the file browser lists drive letters at the root level on Windows.
- Whether a working copy list row shows its source path.
