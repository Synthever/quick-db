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
