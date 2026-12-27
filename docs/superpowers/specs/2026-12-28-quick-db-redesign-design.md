# quick-db UI redesign — design

Mockup: `docs/Quick-DB Redesign.html` (reference, committed with this doc).
Spec of the current app: `docs/superpowers/specs/2026-12-28-quick-db-design.md`.

## Intent and why

The current UI works but looks like a dev prototype: dark only, one grid, query in a tab, no schema view, no console. Rey supplied a mockup of a desktop database-IDE look (header with connection state, left sidebar, tabbed workspace, docked SQL console, schema view, export cards, add-row modal, light and dark themes, column type badges, sensitive-data masking). The redesign replaces the frontend with that layout driven by real data, and adds the two small read endpoints it needs. Rey chose the full scope: every feature in the mockup works, nothing is a dead demo button.

## Goals

- Match the mockup's layout, spacing, palette and interaction model.
- Feature scope (all working on real data): sidebar connections/tables/views/saved queries/history/settings, Browse Data with sort, live WHERE filter, paging, column visibility and masking, docked resizable SQL console with format and clear, Schema & Indexes tab with DDL and copy, Export & Import tab with CSV/JSON/SQL/SQLite downloads and file import, Add Row modal with per-column fields, toasts, light/dark themes, global search, sidebar toggle.
- Stay offline at runtime, no build step, no new npm dependencies.

## Non-goals

- No multi-tab query editor: one editor, the console pill shows the active database name.
- No schema editing: DDL is read-only plus copy; the sidebar "+" next to Tables inserts a `CREATE TABLE` template into the editor.
- No renaming of saved queries: create, load and delete only.
- No virtualized grid: paging stays server-side, page size max 500.
- No create-table form, no rename/reorder of columns, no saved-query sharing or sync.
- No UI translations: all labels and messages in English, like the current app.

## Anti-goals

- Loading anything from the network at runtime (Tailwind Play CDN, Google Fonts, unpkg/lucide CDN).
- Adding a bundler or build step.
- Changing existing API behavior or export guards; breaking the 48 existing tests.
- Masking that changes stored data, or that leaves a cell editable while masked.
- Exposing anything beyond `127.0.0.1` or weakening the token/Host guard.

## Constraints

- Node >= 26, ESM, `node:test`; dependencies stay `csv-parse` and `exceljs`.
- Frontend is plain HTML/CSS/ES modules served from `public/`.
- Every `/api/*` request needs the `X-Token` header and an allowed `Host`.
- Error body shape: `{"error": {"code", "message", "detail"?}}`.
- `NULL` and `""` stay distinct; blobs render as `[BLOB n]`; page size 1..500 server-side; query results capped at 5000 rows.
- Existing routes stay: `GET /api/files`, `POST /api/open`, `GET/DELETE /api/databases`, `GET .../tables`, `GET .../tables/:name/rows`, `POST .../rows`, `POST .../rows/delete`, `PATCH .../rows/:key`, `POST .../query`, `POST .../reimport`, `POST .../export` (path+overwrite guards).
- `server/http.js` `serveStatic` gains content types for `.woff2`, `.woff`, `.svg` (`font/woff2`, `font/woff`, `image/svg+xml`) so the vendored fonts are served with a real type.

## Approaches

A. Everything client-side on the existing endpoints: read schema through `POST /query` (`pragma_table_info`, `sqlite_master`), build CSV/JSON in the browser.
Rejected: export logic would exist twice, a SQLite snapshot cannot be made in the browser, and every grid load would need extra metadata queries.

B. Two small read endpoints (schema, download export) plus plain CSS, inline SVG icons and vendored fonts. **Picked by Rey.**
Offline, no build step, export formatting and guards stay in one place on the server.

C. Follow the mockup literally: Tailwind Play CDN, Google Fonts, Lucide CDN.
Rejected: needs internet, Tailwind Play CDN is demo-only, and it runs third-party scripts inside a local database tool.

## Backend additions

### `GET /api/databases/:id/tables/:name/schema`

200 response:

```json
{
  "name": "users",
  "type": "table",
  "editable": true,
  "editableBy": "rowid",
  "columns": [{ "name": "id", "type": "INTEGER", "notnull": false, "defaultValue": null, "pk": 1 }],
  "ddl": "CREATE TABLE users (...)",
  "indexes": [{ "name": "idx_name", "sql": "CREATE INDEX ...", "columns": ["name"] }],
  "triggers": [{ "name": "tr_log", "sql": "CREATE TRIGGER ..." }]
}
```

- Unknown table or view -> 404 `TABLE_NOT_FOUND`; unknown database id -> 404 `DB_NOT_FOUND`.
- `columns` comes from `pragma_table_info(name)`; `type` is the declared type string (`""` when none); `defaultValue` is the raw `dflt_value` text or `null`.
- `ddl` is `sqlite_master.sql` for the table or view (`null` impossible for tables/views here).
- `indexes`: `sqlite_master` rows with `type = 'index' AND tbl_name = name AND sql IS NOT NULL`, columns from `pragma_index_info(indexName)` ordered by `seqno`. Auto-indexes (no SQL) are skipped.
- `triggers`: `sqlite_master` rows with `type = 'trigger' AND tbl_name = name`.
- Views: `columns` filled, `indexes` and `triggers` empty arrays, `editable` false.
- Failure mode: any SQLite error -> 500 `INTERNAL` (same as other routes).

### `GET /api/databases/:id/export?format=&table=`

- `format` required: `csv | json | sql | sqlite`; anything else -> 400 `BAD_REQUEST` "unknown export format".
- `table` required for `csv` and `json` (400 `TABLE_REQUIRED`); when present it is validated (404 `TABLE_NOT_FOUND`); `sql` without `table` exports all user tables; `sqlite` ignores `table`.
- Writes the export to a temp file in `os.tmpdir()` with the shared writer, then responds 200 with `Content-Type`, `Content-Length`, `Content-Disposition: attachment; filename="<name>"`, `Cache-Control: no-store`, and streams the file. The temp file is deleted after the response finishes and on any failure.
- Content types: csv `text/csv; charset=utf-8`, json `application/json; charset=utf-8`, sql `application/sql; charset=utf-8`, sqlite `application/vnd.sqlite3`.
- File name: `<table>-<YYYYMMDD-HHMMSS>.<ext>` for table exports, `<db base name>-<YYYYMMDD-HHMMSS>.<ext>` for sql and sqlite; characters outside `[A-Za-z0-9_.-]` become `_`; empty base -> `export`.
- No overwrite or protected-path checks: a browser download never targets a server path, so the guards do not apply. `POST /api/databases/:id/export` keeps its checks and its `{path, bytes}` response unchanged.
- Failure mode: write error -> 500 `EXPORT_FAILED` with the SQLite message; temp file removed.

### Refactor in `server/export.js`

- New internal `writeExport({conn, format, table}, targetPath)` does the format write only (no guards, no rename).
- `exportData({...})` keeps its signature and behavior: guards, tmp + rename, returns `{path, bytes}`.
- New `exportToTemp({conn, format, table})` -> `{tmpPath, filename, contentType, bytes}` used by the GET route.

### Manifest-only working copies become usable (`server/registry.js`)

`GET /api/databases` already lists working copies recorded in `manifest.json` even when no connection is attached (for example after a server restart). Every other route calls `registry.get(id)` and throws 404 `DB_NOT_FOUND` for those ids, so a click on such a connection would fail. The redesign fixes this at the source:

- `get(id)` falls back to the manifest: when a record with that id has a `path` whose file exists, attach it (same code path as opening from the manifest: open the connection, add the entry, `tableCount` from `listTables`) and return it. Unknown id, or a record whose file is gone, still throws 404 `DB_NOT_FOUND`.
- `close(id)` on an attached manifest copy deletes it as today (file plus manifest record); nothing else changes.
- `closeAll()` closes attached connections as today; the manifest is untouched.
- Test: start a server on a data dir, open a CSV (creates a working copy and a manifest record), close the server (`closeAll` keeps the manifest), start a second server on the same data dir: `GET /api/databases` lists the working copy and `GET /api/databases/<id>/tables` returns 200 with its tables. A second test asserts an id that is in no manifest and not open still returns 404 `DB_NOT_FOUND`.

## Frontend

### Files

| File | Role |
| --- | --- |
| `public/index.html` | Static shell: icon sprite, header, sidebar, tab bar, four views, SQL console, open-file modal, add-row modal, settings modal, toast container. |
| `public/style.css` | Design tokens for dark (default) and light (`html:not(.dark)`), layout and component styles. |
| `public/api.js` | Unchanged: `initToken()`, `api(method, path, body)`. |
| `public/icons.js` | `icon(name, className)` builds an `<svg><use href="#i-name">` element from the sprite. |
| `public/mask.js` | Pure helpers, no DOM: `isSensitiveColumn(name)`, `maskValue(value)`, `typeLabel(type)`. Unit tested in Node. |
| `public/store.js` | localStorage wrapper with JSON guards: theme, page size, mask default, mask on/off, saved queries, history, console height/collapsed, sidebar collapsed. |
| `public/grid.js` | `renderGrid(container, options)`: type badges, sort indicator, column visibility, masking, selection, inline edit, context menu Set NULL. |
| `public/console.js` | SQL console controller: run, format, clear, save query, collapse, resize, status bar, result area, history push. |
| `public/schema.js` | Schema view renderer: columns table, indexes, triggers, DDL preview with light syntax highlight, copy DDL. |
| `public/app.js` | State, data loading and wiring: header, sidebar, tabs, browse view, export tab, modals, search, theme. |

The old `public/app.js` content is replaced; `grid.js` is rewritten on top of the existing API responses.

### Layout (matches the mockup)

- Header, 52px: logo tile (gradient blue, database icon) + `quick-db`; breadcrumb `<sourceKind> / <name> (<kind>)`; connection pill `Connected` (emerald, pulsing dot) or `No database` (slate, no pulse); buttons Open File, Re-import (disabled unless the open entry is a working copy), Close (disabled unless a database is open); search input `Search tables, queries...` with `⌘K` hint; theme toggle (sun/moon); sidebar toggle.
- Body: sidebar 224px (hidden when toggled off) + main column.
- Sidebar top: `Connections` list of open databases (icon + name, active highlighted) with a `+` that opens the file dialog; `Tables (n)` list with a row-count pill, active highlighted, `+` that inserts a `CREATE TABLE` template into the editor.
- Sidebar bottom (pinned): `Views (n)` list, `Saved Queries` list, `History` list, `Settings` button. Each list header has the count or an add button where it applies.
- Main: tab bar `Browse Data`, `SQL Query`, `Schema & Indexes`, `Export / Import`; on the right `Table: <name> • <n> total rows`.
- Browse Data view: toolbar row 1 (WHERE input with filter icon and clear button, Refresh, Add Row, Delete Selected (n), Export dropdown with CSV/JSON, Columns (n/m) dropdown, Mask toggle); row 2 (Add Filter button, `Showing a–b of n`, `x of y` pager with chevrons); grid card.
- SQL Query view: the same Browse Data view, console height set to 62%.
- Schema & Indexes view: header `Table Schema: <name>` + `Copy DDL`; columns table `# | Column Name | Data Type | Nullable | Default`; indexes list; triggers list; DDL preview block.
- Export / Import view: four format cards (CSV, JSON, SQL, SQLite) with a Download button each, plus an Import card with an `Import file` button that opens the file dialog.
- SQL console (always docked under the active view): resize handle, header (terminal icon + `SQL Console`, a pill showing the database name, Run, Format, Clear, Save, collapse chevron), editor textarea, status bar, result area. Collapsed = 42px, body hidden.
- Modals: open-file dialog (path input, Up, Open, Cancel, directory list with kind labels), add-row dialog (generated fields), settings dialog (theme, rows per page, mask by default). Confirmations use `window.confirm`.
- Toasts: bottom-right stack, emerald success, slate info, rose error, removed after 2.6s, at most 4 visible.

### Browse behavior

- Selecting a table loads `GET .../rows?limit=<pageSize>&offset=0`.
- Pager: `Showing <a>–<b> of <n>` with thousand separators, `x of y` pages; prev/next disabled at the ends; an empty page after a delete steps back one page (already true in `loadRows`).
- WHERE: applies on Enter and 300ms after typing stops (debounce); clear button empties and applies; an invalid WHERE shows an error toast and keeps the previous grid.
- Sort: header click sets asc, second click desc, another column resets asc; indicator arrow on the active column, dimmed up/down icon on the others.
- Column type badge in the header: `TEXT`, `INTEGER`, `REAL`, `BLOB`, `NUMERIC`, or the declared type uppercased up to 10 characters; no badge when the type is empty.
- Column visibility: dropdown lists all columns with checkboxes; exact column selection is kept per table for the session; the label shows `Columns (visible/total)`; at least one column stays visible.
- Add Filter: inserts `<first text-like column> LIKE '%%'` (first column whose declared type contains `CHAR`/`TEXT`, else the first column) into the WHERE input, focuses it and selects the text between the quotes, so typing replaces it. It does not apply by itself; Enter or the pause applies it. When the table has no columns the button is disabled.
- Masking: a column is sensitive when its lowercased name, split on runs of non-alphanumeric characters, has a token that equals `wa` or `hp`, or starts with one of `telp`, `telepon`, `phone`, `whatsapp`, `nik`, `ktp`, `email`, `passw`, `secret`, `token`, `rekening`, `norek`, `kartu`, `card`, `alamat`. (`warna` is not sensitive; `no_telp`, `nik`, `email_alt`, `hp` are.) The rule lives in `public/mask.js` (`isSensitiveColumn(name)`) and is unit tested in `test/unit/mask.test.js`. A masked value with length >= 8 renders as first 4 + `••••` + last 4, shorter values as `••••`. Numbers are masked from their string form. Masked cells are display-only: no edit input, no Set NULL menu, and `title="Masked column — turn masking off to edit"`. The toggle (eye-off/eye) flips it for the current session; `Mask sensitive columns by default` in settings sets the starting state (default off). The same rule and toggle apply to the console result grid (matched by column name; result columns have no declared type); flipping the toggle re-renders both grid areas.
- Selection: checkbox column (present when the table is editable, same rule as today), header checkbox selects all rows on the page, Delete Selected shows the count and is disabled at zero; confirm text `Delete <n> row(s)?`.
- Editing, Set NULL, insert and delete keep the existing endpoints and payloads.

### Add Row dialog

- Fields come from `GET .../schema`: one row per column, label `<name>` + `<type>` in mono; input type is text (mono font for non-text types).
- Per field a small `NULL` checkbox: checked -> send `null` and disable the input; unchecked and empty -> omit the column (SQLite applies the default); unchecked and filled -> send the string.
- If every column is omitted the body is `{values: {}}` (DEFAULT VALUES), same as today's `+ Row`.
- Submit -> `POST .../rows`; success closes the modal, reloads rows and sidebar counts, toasts `Row added`; failure keeps the modal open and toasts the server message.
- The table has no columns to fill (should not happen) -> send `{values: {}}`.

### Schema view

- Loads `GET .../schema` when the tab is opened and when the active table changes while the tab is visible.
- Columns table: index, name (mono, bold), type pill, Nullable `YES`/`NO`, Default (`NULL` muted when none, otherwise mono text).
- Indexes: name + column list; triggers: name; both hidden when empty.
- DDL preview: the raw `ddl` text with light regex-based highlighting (keywords, quoted identifiers, string literals, types); it is text, never HTML from the database (no `innerHTML` with data).
- Copy DDL uses `navigator.clipboard.writeText` and toasts `DDL copied`; when the API is missing, falls back to a hidden textarea and `document.execCommand('copy')`.

### Export / Import view

- Download buttons build the URL `/api/databases/<id>/export?format=<f>` (+ `&table=<t>` for csv/json/sql), fetch it with the `X-Token` header, read the `Content-Disposition` file name, create an object URL, click a hidden `<a download>`, then revoke the URL and toast `Downloaded <name>`.
- The whole file passes through memory; this is accepted for a local tool (import limit is 200 MB).
- Errors (400/404/500) show as an error toast with the server message.
- `Import file` opens the existing open-file dialog.

### SQL console

- Run (button or Ctrl/Cmd+Enter): requires an open database (else toast `Open a database first`); empty SQL -> amber status `Query editor is empty`; the confirmation rule stays (DROP/ALTER/TRUNCATE, or DELETE/UPDATE without WHERE).
- Status bar: success `Success • <n> statement(s) • <c> changes • <ms> ms` in emerald; error in rose with the failing statement snippet and message; results still shown for statements that ran before the error.
- Result area: result selector when more than one result has columns, grid without keys (read-only), truncated notice `Result truncated to the first 5000 rows.`
- Format: best-effort formatter (uppercase SQL keywords, newline before FROM, WHERE, GROUP BY, ORDER BY, HAVING, LIMIT, JOIN kinds, UNION). It does not parse strings; documented as best-effort.
- Clear empties the editor and focuses it.
- Save prompts for a name (`prompt('Query name')`, cancel aborts), stores `{id, name, sql}` in localStorage (random hex id), toast `Query saved`; an empty editor toasts `Editor is empty`. The `+` on the Saved Queries header runs the same flow.
- Saved entry click loads the SQL into the editor and focuses it; it does not run, because a saved query can change data. Each entry has an `x` button that asks `Delete saved query "<name>"?` and then removes it from the store and the list.
- Every run (success or error) pushes `{sql, ok, at}` to history (max 50, newest first); the sidebar History list shows the newest 20 with time and an ok/error dot, clicking loads the SQL into the editor, `Clear` empties the history.
- Collapse toggles the body; the chevron flips; the panel is 42px when collapsed. The resize handle drags the panel between 110px and 75% of the window height. Height and collapsed state persist.
- Clicking the `SQL Query` tab expands the panel to 62% and focuses the editor; `Browse Data` restores the last browsed height.

### Sidebar, header, search, settings

- Clicking a connection switches the database (load active tables, select the first table, keep the current tab). Clicking a table or view selects it and shows Browse Data for it.
- Global search filters the Tables, Views and Saved Queries lists by substring (case-insensitive); Esc or an empty input restores them. Ctrl/Cmd+K focuses the input.
- Settings dialog: theme (dark/light), rows per page (100/200/500), mask by default (checkbox). Changes apply immediately: theme class + store; page size reloads the current table at offset 0; mask default sets the current mask state.
- Theme: `html.dark` (default) shows the mockup's navy palette; removing it applies the light slate palette. Stored in `qd-theme`.
- Re-import and Close keep their current behavior (re-import confirm and reload; close confirm only for working copies) and are disabled when they do not apply.
- Toast copy is short English, e.g. `Imported 2 rows`, `Re-imported from the source file`, `Row added`, `Deleted 3 rows`, `Downloaded users-20261228-101500.csv`, `Could not run query: <message>`.

### State and persistence (localStorage)

| Key | Content |
| --- | --- |
| `qd-theme` | `dark` or `light` |
| `qd-page-size` | `100`, `200`, or `500` |
| `qd-mask-default` | `"1"` or `"0"` |
| `qd-mask` | current mask state `"1"` or `"0"` |
| `qd-saved` | `[{id, name, sql}]` |
| `qd-history` | `[{sql, ok, at}]` (max 50) |
| `qd-console` | `{height, mode}` where mode is `default`, `expanded`, or `collapsed` |
| `qd-sidebar` | `"hidden"` or `"shown"` |

Every read is wrapped: missing key, bad JSON, or wrong shape -> default value, never a throw.

### Icons and fonts

- `public/index.html` opens with an inline `<svg>` sprite: `<symbol id="i-<name>" viewBox="0 0 24 24">` holding Lucide path data (MIT) for the icons used: database, folder-open, download, upload, x, search, sun, moon, panel-left, hard-drive, plus, table-2, table, terminal, git-branch, filter, refresh-cw, trash-2, chevron-down, chevron-up, chevron-left, chevron-right, columns-3, eye, eye-off, play, align-left, trash, bookmark, history, settings, copy, check, file-spreadsheet, file-json, file-code, arrow-up-down, arrow-up, arrow-down, plus-circle, save.
- Fonts: `public/fonts/inter-latin.woff2` and `public/fonts/jetbrains-mono-latin.woff2` (Google Fonts variable woff2, latin subset, downloaded once while implementing; licenses in `public/fonts/OFL.txt`). `style.css` declares `@font-face` with `font-display: swap` and the stacks `Inter, system-ui, sans-serif` and `JetBrains Mono, ui-monospace, SFMono-Regular, monospace`. If the download is unavailable, the `@font-face` block is dropped and the system stacks are used; layout must not depend on the webfont.

## Guarantees and failure modes

- Offline: no runtime request leaves `127.0.0.1`. Missing font file -> system font fallback, no layout break. Missing icon symbol -> empty svg box, no exception.
- Auth unchanged: downloads use `fetch` with `X-Token`; the token never appears in a URL after page load.
- `NULL` vs `""`: grid shows the muted `NULL` badge only for null, an empty cell for `""`; Add Row omits a column for an empty field and sends `null` only when the NULL box is checked.
- Read-only tables and views: no checkbox column (keys are null), no edit input, no Set NULL menu, `+` add row disabled for views.
- Masking is display-only. Turning it off restores exact values. Masked cells cannot be edited; the stored data is never altered.
- Export `POST` guards and behavior are unchanged; `GET .../export` never writes inside the data directory and always deletes its temp file (success, error, or client abort via response `close`).
- Saving a row with a NOT NULL violation -> server error toast, modal stays open, no partial state.
- localStorage is best-effort: every read falls back to a default; quota or privacy-mode errors are caught and ignored.
- Query results stay capped at 5000 rows with the truncated notice; paging stays capped at 500 rows per page.

## Verification

- New API tests: schema on a table with index, default and multi-column pk; schema on a view; 404s; download headers and `Content-Disposition`; CSV body quoting; JSON body; SQL body readable by SQLite; SQLite download opens and has the rows; `format` errors and missing table errors; a manifest-only working copy listed by `GET /api/databases` is readable through `GET /api/databases/<id>/tables`; an unknown id still 404s. `npm test` stays green (48 existing + new).
- Manual browser checklist: open a SQLite file and a CSV; browse with sort, paging, live WHERE, column toggle, mask toggle; edit, Set NULL, Add Row (empty, NULL, text), delete; Schema tab shows columns/defaults/indexes/DDL, Copy DDL; Export tab downloads CSV/JSON/SQL/SQLite files with correct names and contents; console runs a multi-statement query, shows error status, format, clear, collapse, resize, save query, history; Add Filter fills the WHERE input; sidebar shows views, saved queries (load, delete), history; settings change theme, page size, mask default; global search filters lists; theme and console state survive a reload; masking hides values in both the browse grid and console results.

## What is left to the builder

- Exact CSS spacing, radii and class names (the mockup's Tailwind classes are the guide, not a contract).
- Exact icon list and path data; any Lucide icon used consistently is fine.
- Exact wording of toasts and empty states (English, short).
- Exact formatter rules (best-effort, no string parsing).
- Exact Responsive breakpoints; the app targets desktop windows from 1024px wide; below that buttons may wrap or hide as in the mockup (`hidden lg:inline-flex`).
