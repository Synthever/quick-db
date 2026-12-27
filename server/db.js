import { HttpError } from './errors.js';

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
