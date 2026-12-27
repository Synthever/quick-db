import { HttpError } from './errors.js';
import { splitStatements } from './sqlsplit.js';

const NOT_EDITABLE = Object.freeze({ editable: false, editableBy: null, pkColumns: [] });

export function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

export function tableIdentity(conn, name) {
  const row = conn
    .prepare("SELECT type, sql FROM sqlite_master WHERE name = ? AND type IN ('table', 'view')")
    .get(name);
  if (!row || row.type !== 'table') return { ...NOT_EDITABLE };
  if (/^\s*CREATE\s+VIRTUAL\b/i.test(row.sql ?? '')) return { ...NOT_EDITABLE };
  try {
    conn.prepare(`SELECT rowid FROM ${quoteIdent(name)} LIMIT 0`);
    return { editable: true, editableBy: 'rowid', pkColumns: [] };
  } catch {
    // WITHOUT ROWID table: fall through to the primary-key path
  }
  const pkColumns = conn
    .prepare('SELECT * FROM pragma_table_info(?)')
    .all(name)
    .filter((c) => c.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((c) => c.name);
  if (pkColumns.length > 0) return { editable: true, editableBy: 'pk', pkColumns };
  return { ...NOT_EDITABLE };
}

export function listTables(conn) {
  const found = conn
    .prepare(
      "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all();
  return found.map(({ name, type }) => {
    const identity = tableIdentity(conn, name);
    let rows = null;
    try {
      rows = conn.prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(name)}`).get().n;
    } catch {
      rows = null;
    }
    return { name, type, rows, editable: identity.editable, editableBy: identity.editableBy };
  });
}

export function tableColumns(conn, name) {
  return conn
    .prepare('SELECT * FROM pragma_table_info(?)')
    .all(name)
    .map((c) => ({ name: c.name, type: c.type ?? '', pk: c.pk }));
}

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

export function encodeCell(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'number' || typeof value === 'string') return value;
  if (value instanceof Uint8Array) {
    return { $blob: { bytes: value.length, hex: Buffer.from(value).subarray(0, 32).toString('hex') } };
  }
  return String(value);
}

export function encodeKey(type, value) {
  if (type === 'rowid') return `rowid:${value}`;
  return `pk:${encodeURIComponent(JSON.stringify(value))}`;
}

export function parseKey(key) {
  if (typeof key !== 'string') throw new HttpError(400, 'BAD_KEY', 'invalid row key');
  if (key.startsWith('rowid:')) {
    const raw = key.slice('rowid:'.length);
    if (!/^-?\d+$/.test(raw)) throw new HttpError(400, 'BAD_KEY', 'invalid row key');
    return { type: 'rowid', value: Number(raw) };
  }
  if (key.startsWith('pk:')) {
    let parsed;
    try {
      parsed = JSON.parse(decodeURIComponent(key.slice('pk:'.length)));
    } catch {
      throw new HttpError(400, 'BAD_KEY', 'invalid row key');
    }
    if (!Array.isArray(parsed)) throw new HttpError(400, 'BAD_KEY', 'invalid row key');
    return { type: 'pk', value: parsed };
  }
  throw new HttpError(400, 'BAD_KEY', 'invalid row key');
}

export function resolveTable(conn, name) {
  const meta = conn
    .prepare("SELECT name, type FROM sqlite_master WHERE name = ? AND type IN ('table', 'view')")
    .get(name);
  if (!meta) throw new HttpError(404, 'TABLE_NOT_FOUND', 'table not found');
  return meta;
}

function rowidAliasFor(conn, name) {
  const taken = new Set(tableColumns(conn, name).map((c) => c.name));
  let alias = '__qd_rowid__';
  while (taken.has(alias)) alias += '_';
  return alias;
}

export function tableRows(conn, name, { limit = 200, offset = 0, sort = null, dir = 'asc', where = null } = {}) {
  resolveTable(conn, name);
  const columns = tableColumns(conn, name);
  const identity = tableIdentity(conn, name);
  const columnNames = new Set(columns.map((c) => c.name));

  const filter = typeof where === 'string' && where.trim() !== '' ? ` WHERE (${where})` : '';
  let total;
  try {
    total = conn.prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(name)}${filter}`).get().n;
  } catch (err) {
    throw new HttpError(400, 'QUERY_ERROR', err.message);
  }

  if (sort !== null && !columnNames.has(sort)) {
    throw new HttpError(400, 'BAD_SORT', 'sort column does not exist');
  }
  const pageLimit = Math.min(500, Math.max(1, Number.isFinite(limit) ? Math.trunc(limit) : 200));
  const pageOffset = Number.isFinite(offset) ? Math.max(0, Math.trunc(offset)) : 0;

  const alias = identity.editableBy === 'rowid' ? rowidAliasFor(conn, name) : null;
  const selectList = alias
    ? `rowid AS ${quoteIdent(alias)}, ${columns.map((c) => quoteIdent(c.name)).join(', ')}`
    : columns.map((c) => quoteIdent(c.name)).join(', ');

  let order = '';
  if (sort !== null) order = ` ORDER BY ${quoteIdent(sort)} ${dir === 'desc' ? 'DESC' : 'ASC'}`;
  if (alias) order += order ? `, ${quoteIdent(alias)}` : ` ORDER BY ${quoteIdent(alias)}`;

  let records;
  try {
    records = conn
      .prepare(`SELECT ${selectList} FROM ${quoteIdent(name)}${filter}${order} LIMIT ? OFFSET ?`)
      .all(pageLimit, pageOffset);
  } catch (err) {
    throw new HttpError(400, 'QUERY_ERROR', err.message);
  }

  const rows = records.map((rec) => columns.map((c) => encodeCell(rec[c.name])));
  const keys = identity.editable
    ? records.map((rec) =>
        identity.editableBy === 'rowid'
          ? encodeKey('rowid', rec[alias])
          : encodeKey('pk', identity.pkColumns.map((c) => rec[c])),
      )
    : null;

  return {
    columns,
    rows,
    keys,
    total,
    editable: identity.editable,
    editableBy: identity.editableBy,
  };
}

function assertWritable(identity) {
  if (!identity.editable) throw new HttpError(400, 'TABLE_READ_ONLY', 'table is read-only');
}

function assertKnownColumns(columns, names) {
  const known = new Set(columns.map((c) => c.name));
  for (const name of names) {
    if (!known.has(name)) throw new HttpError(400, 'BAD_COLUMN', `unknown column: ${name}`);
  }
}

function validateValue(value) {
  if (value === null || typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  throw new HttpError(400, 'BAD_VALUE', 'value must be null, a string or a finite number');
}

function whereForKey(identity, parsed) {
  if (identity.editableBy === 'rowid') {
    if (parsed.type !== 'rowid') throw new HttpError(400, 'BAD_KEY', 'this table uses rowid keys');
    return { sql: 'rowid = ?', params: [parsed.value] };
  }
  if (parsed.type !== 'pk') throw new HttpError(400, 'BAD_KEY', 'this table uses primary-key keys');
  if (parsed.value.length !== identity.pkColumns.length) {
    throw new HttpError(400, 'BAD_KEY', 'wrong number of primary-key values');
  }
  return {
    sql: identity.pkColumns.map((c) => `${quoteIdent(c)} IS ?`).join(' AND '),
    params: parsed.value.map(validateValue),
  };
}

export function updateRow(conn, name, key, changes) {
  resolveTable(conn, name);
  const identity = tableIdentity(conn, name);
  assertWritable(identity);
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new HttpError(400, 'BAD_REQUEST', 'changes is required');
  }
  const entries = Object.entries(changes);
  if (entries.length === 0) throw new HttpError(400, 'BAD_REQUEST', 'changes is required');
  const columns = tableColumns(conn, name);
  assertKnownColumns(columns, entries.map(([c]) => c));
  const values = entries.map(([, v]) => validateValue(v));
  const where = whereForKey(identity, parseKey(key));
  const sql = `UPDATE ${quoteIdent(name)} SET ${entries.map(([c]) => `${quoteIdent(c)} = ?`).join(', ')} WHERE ${where.sql}`;
  const result = conn.prepare(sql).run(...values, ...where.params);
  if (result.changes === 0) throw new HttpError(404, 'ROW_NOT_FOUND', 'row not found');
  return { changes: result.changes };
}

export function insertRow(conn, name, values) {
  resolveTable(conn, name);
  const identity = tableIdentity(conn, name);
  assertWritable(identity);
  if (values === undefined || values === null) values = {};
  if (typeof values !== 'object' || Array.isArray(values)) {
    throw new HttpError(400, 'BAD_REQUEST', 'values must be an object');
  }
  const entries = Object.entries(values).filter(([, v]) => v !== undefined);
  const columns = tableColumns(conn, name);
  assertKnownColumns(columns, entries.map(([c]) => c));
  const params = entries.map(([, v]) => validateValue(v));
  if (identity.editableBy === 'pk') {
    for (const column of identity.pkColumns) {
      if (!(column in values)) throw new HttpError(400, 'BAD_KEY', `missing primary-key column: ${column}`);
    }
  }
  const sql =
    entries.length > 0
      ? `INSERT INTO ${quoteIdent(name)} (${entries.map(([c]) => quoteIdent(c)).join(', ')}) VALUES (${entries.map(() => '?').join(', ')})`
      : `INSERT INTO ${quoteIdent(name)} DEFAULT VALUES`;
  const result = conn.prepare(sql).run(...params);
  const key =
    identity.editableBy === 'rowid'
      ? encodeKey('rowid', result.lastInsertRowid)
      : encodeKey('pk', identity.pkColumns.map((c) => values[c]));
  return { key };
}

export function deleteRows(conn, name, keys) {
  resolveTable(conn, name);
  const identity = tableIdentity(conn, name);
  assertWritable(identity);
  if (!Array.isArray(keys)) throw new HttpError(400, 'BAD_REQUEST', 'keys is required');
  const wheres = keys.map((key) => whereForKey(identity, parseKey(key)));
  if (wheres.length === 0) return { deleted: 0 };
  const stmt = conn.prepare(`DELETE FROM ${quoteIdent(name)} WHERE ${wheres[0].sql}`);
  let deleted = 0;
  conn.exec('BEGIN');
  try {
    for (const where of wheres) deleted += stmt.run(...where.params).changes;
    conn.exec('COMMIT');
  } catch (err) {
    try {
      conn.exec('ROLLBACK');
    } catch {
      // transaction already gone
    }
    throw err;
  }
  return { deleted };
}

function elapsed(started) {
  return Math.round((performance.now() - started) * 10) / 10;
}

export function runQuery(conn, sql, { maxRows = 5000 } = {}) {
  const statements = splitStatements(sql);
  if (statements.length === 0) throw new HttpError(400, 'EMPTY_QUERY', 'no SQL statements');
  const results = [];
  for (let index = 0; index < statements.length; index++) {
    const text = statements[index].text;
    const started = performance.now();
    try {
      const stmt = conn.prepare(text);
      const cols = stmt.columns();
      if (cols.length > 0) {
        const rows = [];
        let truncated = false;
        for (const record of stmt.iterate()) {
          if (rows.length >= maxRows) {
            truncated = true;
            break;
          }
          const row = {};
          for (const col of cols) row[col.name] = encodeCell(record[col.name]);
          rows.push(row);
        }
        results.push({
          statement: text,
          columns: cols.map((c) => c.name),
          rows,
          truncated,
          changes: 0,
          elapsedMs: elapsed(started),
        });
      } else {
        const result = stmt.run();
        results.push({ statement: text, changes: Number(result.changes), elapsedMs: elapsed(started) });
      }
    } catch (err) {
      return { results, error: { index, statement: text.slice(0, 200), message: err.message } };
    }
  }
  return { results };
}
