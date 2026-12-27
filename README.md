# quick-db

A local web tool that opens SQLite files in place and imports `.sql` / `.csv` / `.tsv` / `.json` / `.jsonl` / `.xlsx` files into working SQLite copies, then lets you browse, edit, query and export the data.

Nothing leaves your machine: the server listens on `127.0.0.1` only and every API call needs a per-run token that is printed in the URL it opens.

## Run

Requires Node 26 or newer.

```bash
npm install
npm start
```

`npm start` prints a URL such as `http://127.0.0.1:4310/?token=<hex>` and opens it in the default browser. If the port is busy, the next free port up to 4310..4329 is used.

Set `QUICK_DB_NO_BROWSER=1` to skip opening the browser, and `QUICK_DB_DATA=<dir>` to override the data directory.

## Supported files

| File | Behaviour |
| --- | --- |
| `.sqlite` `.sqlite3` `.db` `.db3` (with the SQLite header) | Opened in place. A `VACUUM INTO` backup runs before the first write of a session; the last 5 backups per file are kept. |
| `.csv` `.tsv` | Imported into a working copy with type inference (INTEGER / REAL / TEXT). |
| `.json` `.jsonl` `.ndjson` | Imported into a working copy; the key union becomes the columns, nested values are stored as JSON text. |
| `.xlsx` | First sheet is imported into a working copy; dates become ISO text, booleans become 1/0. |
| `.sql` | Best-effort import of MySQL and PostgreSQL dumps; failing statements are listed, the rest still load. |

Import source files are never modified. A working copy can be re-imported from its source, which discards local edits in the copy.

`NULL` and the empty string stay distinct everywhere: in the grid, in the query result and in exports.

## What you can do

The UI is a single page with a header, a sidebar and a docked SQL console:

- Header: breadcrumb of the open connection, a `Connected` pill, Open File, Re-import (working copies only), Close, a global search that filters the sidebar lists, a light/dark theme toggle and a sidebar toggle.
- Sidebar: open connections, the tables with row counts, views, saved queries, recent query history and Settings.
- Tabs: Browse Data, SQL Query (the same grid with the console expanded), Schema & Indexes and Export / Import.
- Browse Data: click a column header to sort; type in the WHERE box and it applies after a pause or on Enter; Add Filter fills the box with `<column> LIKE '%%'`; hide columns from the Columns menu; the mask toggle hides values of sensitive columns (phone, NIK, email, address, and similar) in both grids; tick rows and click Delete Selected to remove them.
- Edit a cell by double-clicking it (Enter saves, Esc cancels); right-click a cell to set it to `NULL`. Add Row opens a dialog with one field per column and a `NULL` checkbox; an empty field leaves the column to its SQLite default.
- SQL console: Run (Ctrl+Enter) executes the statements in order and stops at the first error; results are capped at 5000 rows per statement; Format, Clear, Save query, collapse and drag-to-resize are in the console header. DROP, ALTER, TRUNCATE and unfiltered UPDATE/DELETE ask for confirmation.
- Schema & Indexes: columns with type, nullability and default, the indexes and triggers, the DDL statement and Copy DDL.
- Export / Import: download CSV, JSON, SQL or a SQLite snapshot of the open database; Import file opens the file picker.
- Settings: theme, rows per page (100/200/500) and whether sensitive columns start masked. Saved queries, history, theme, page size and console size stay in the browser's localStorage.

Export refuses the open database, any import source and the app data directory, and asks before overwriting an existing file. `POST /api/databases/:id/export` writes to a path; `GET /api/databases/:id/export?format=&table=` streams the same export as a browser download.

Fonts (Inter, JetBrains Mono, SIL OFL) are vendored in `public/fonts`; nothing loads from the network at runtime.

## Data directory

Default data directory:

- Windows: `%LOCALAPPDATA%\quick-db`
- Elsewhere: `~/.local/share/quick-db`

Layout: `working/<id>.sqlite` (imported copies), `backups/<hash>/<timestamp>.bak.db`, `manifest.json` (open working copies).

## Tests

```bash
npm test
```

Tests use `node:test` against real SQLite databases and a real HTTP server on an ephemeral port. No test dependencies.

## Scope

quick-db is a single-user, local-only tool. There is no login, no multi-user support and no network exposure beyond `127.0.0.1`.
