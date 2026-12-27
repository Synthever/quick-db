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

- Browse a table with paging (200 rows per page), sorting by clicking a header, and an optional `WHERE` filter.
- Double-click a cell to edit it, press Enter to save and Esc to cancel. Right-click a cell to set it to `NULL`.
- Add a row with `+ Row`, delete checked rows with `Delete`.
- Run multi-statement SQL in the Query tab (Ctrl+Enter runs it). Results are capped at 5000 rows per statement and execution stops at the first error.
- Export a table as CSV or JSON, the database as SQL, or a snapshot as a SQLite file. Export refuses the open database, any import source, the app data directory, and an existing file unless you confirm the overwrite.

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
