import { api, initToken } from './api.js';
import { renderGrid } from './grid.js';

const $ = (id) => document.getElementById(id);

const OPENABLE = new Set(['sqlite', 'sql', 'csv', 'tsv', 'json', 'jsonl', 'xlsx']);

const state = {
  dbs: [],
  currentDbId: null,
  tables: [],
  currentTable: null,
  page: { limit: 200, offset: 0, sort: null, dir: 'asc', where: '' },
  selected: new Set(),
  rows: null,
  dir: null,
};

let toastTimer = null;

function toast(message) {
  const el = $('toast');
  el.textContent = message;
  el.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 4000);
}

function currentDb() {
  return state.dbs.find((db) => db.id === state.currentDbId) ?? null;
}

function tablesBase() {
  return `/api/databases/${state.currentDbId}/tables/${encodeURIComponent(state.currentTable)}`;
}

// ---------- database list and tables ----------

async function refreshDbs(preferredId = state.currentDbId) {
  state.dbs = await api('GET', '/api/databases');
  const select = $('db-select');
  select.innerHTML = '';
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = state.dbs.length ? '— select database —' : '— no database open —';
  select.append(placeholder);
  for (const db of state.dbs) {
    const option = document.createElement('option');
    option.value = db.id;
    option.textContent = `${db.name} (${db.kind})`;
    select.append(option);
  }
  if (preferredId && state.dbs.some((db) => db.id === preferredId)) {
    select.value = preferredId;
    if (state.currentDbId !== preferredId) {
      await selectDb(preferredId);
    } else if (state.currentTable && !state.tables.some((t) => t.name === state.currentTable)) {
      state.currentTable = null;
      renderTables();
      clearGrid();
    }
  } else {
    state.currentDbId = null;
    state.currentTable = null;
    state.tables = [];
    select.value = '';
    renderTables();
    clearGrid();
  }
}

async function selectDb(id) {
  state.currentDbId = id;
  state.currentTable = null;
  state.selected.clear();
  $('db-select').value = id;
  await loadTables();
}

async function loadTables() {
  if (!state.currentDbId) {
    state.tables = [];
    renderTables();
    return;
  }
  state.tables = await api('GET', `/api/databases/${state.currentDbId}/tables`);
  renderTables();
  if (state.tables.length > 0) {
    const name = state.tables.some((t) => t.name === state.currentTable) ? state.currentTable : state.tables[0].name;
    await selectTable(name);
  } else {
    state.currentTable = null;
    clearGrid();
  }
}

function renderTables() {
  const list = $('table-list');
  list.innerHTML = '';
  for (const table of state.tables) {
    const li = document.createElement('li');
    if (table.name === state.currentTable) li.classList.add('active');
    const name = document.createElement('span');
    name.textContent = table.name;
    const meta = document.createElement('span');
    meta.className = 'meta';
    const parts = [table.type];
    if (table.rows !== null && table.rows !== undefined) parts.push(`${table.rows} rows`);
    if (!table.editable) parts.push('read-only');
    meta.textContent = parts.join(' · ');
    li.append(name, meta);
    li.addEventListener('click', () => {
      selectTable(table.name).catch((err) => toast(err.message));
    });
    list.append(li);
  }
}

async function selectTable(name) {
  state.currentTable = name;
  state.page.offset = 0;
  state.page.sort = null;
  state.page.dir = 'asc';
  state.page.where = '';
  $('where-input').value = '';
  state.selected.clear();
  renderTables();
  await loadRows();
}

// ---------- browsing ----------

function clearGrid() {
  $('grid-wrap').innerHTML = '';
  $('page-label').textContent = '';
  $('prev-page').disabled = true;
  $('next-page').disabled = true;
  state.rows = null;
}

async function loadRows() {
  if (!state.currentDbId || !state.currentTable) {
    clearGrid();
    return;
  }
  const params = new URLSearchParams({ limit: String(state.page.limit), offset: String(state.page.offset) });
  if (state.page.sort) {
    params.set('sort', state.page.sort);
    params.set('dir', state.page.dir);
  }
  if (state.page.where.trim() !== '') params.set('where', state.page.where.trim());
  try {
    state.rows = await api('GET', `${tablesBase()}/rows?${params.toString()}`);
  } catch (err) {
    state.rows = null;
    clearGrid();
    toast(err.message);
    return;
  }
  if (state.rows.rows.length === 0 && state.page.offset > 0 && state.rows.total > 0) {
    state.page.offset = Math.max(0, state.page.offset - state.page.limit);
    await loadRows();
    return;
  }
  renderRows();
}

function renderRows() {
  const data = state.rows;
  if (!data) {
    clearGrid();
    return;
  }
  renderGrid($('grid-wrap'), {
    columns: data.columns,
    rows: data.rows,
    keys: data.keys,
    editable: data.editable,
    editableBy: data.editableBy,
    sort: state.page.sort ? { column: state.page.sort, dir: state.page.dir } : null,
    selected: state.selected,
    onSort: (column) => {
      if (state.page.sort === column) {
        state.page.dir = state.page.dir === 'asc' ? 'desc' : 'asc';
      } else {
        state.page.sort = column;
        state.page.dir = 'asc';
      }
      state.page.offset = 0;
      loadRows().catch((err) => toast(err.message));
    },
    onEdit: (key, column, value) => {
      patchCell(key, column, value).catch((err) => toast(err.message));
    },
    onSetNull: (key, column) => {
      patchCell(key, column, null).catch((err) => toast(err.message));
    },
    onToggle: (key, checked) => {
      if (checked) state.selected.add(key);
      else state.selected.delete(key);
    },
  });
  updatePager();
}

async function patchCell(key, column, value) {
  try {
    await api('PATCH', `${tablesBase()}/rows/${encodeURIComponent(key)}`, { changes: { [column]: value } });
  } catch (err) {
    toast(err.message);
  }
  await loadRows();
}

function updatePager() {
  const data = state.rows;
  const label = $('page-label');
  if (!data) {
    label.textContent = '';
    $('prev-page').disabled = true;
    $('next-page').disabled = true;
    return;
  }
  const from = data.rows.length === 0 ? 0 : state.page.offset + 1;
  const to = state.page.offset + data.rows.length;
  label.textContent = data.rows.length === 0 ? `0 of ${data.total}` : `${from}-${to} of ${data.total}`;
  $('prev-page').disabled = state.page.offset === 0;
  $('next-page').disabled = state.page.offset + state.page.limit >= data.total;
}

async function addRow() {
  if (!state.currentDbId || !state.currentTable) return;
  try {
    await api('POST', `${tablesBase()}/rows`, { values: {} });
  } catch (err) {
    toast(err.message);
  }
  await loadRows();
}

async function deleteSelected() {
  if (!state.currentDbId || !state.currentTable) return;
  const keys = [...state.selected];
  if (keys.length === 0) {
    toast('Select at least one row first');
    return;
  }
  if (!confirm(`Delete ${keys.length} row${keys.length === 1 ? '' : 's'}?`)) return;
  try {
    await api('POST', `${tablesBase()}/rows/delete`, { keys });
    state.selected.clear();
  } catch (err) {
    toast(err.message);
  }
  await loadRows();
}

// ---------- query tab ----------

function showTab(which) {
  const query = which === 'query';
  $('tab-browse').classList.toggle('active', !query);
  $('tab-query').classList.toggle('active', query);
  $('browse-panel').hidden = query;
  $('query-panel').hidden = !query;
}

function needsConfirm(sql) {
  if (/^\s*(DROP|ALTER|TRUNCATE)\b/im.test(sql)) return true;
  if (/\b(DELETE|UPDATE)\b/i.test(sql) && !/\bWHERE\b/i.test(sql)) return true;
  return false;
}

async function runQuery() {
  if (!state.currentDbId) {
    toast('Open a database first');
    return;
  }
  const sql = $('sql-input').value;
  if (!sql.trim()) return;
  if (needsConfirm(sql) && !confirm('This statement changes or removes data without a filter. Run it?')) return;
  try {
    const result = await api('POST', `/api/databases/${state.currentDbId}/query`, { sql });
    renderQueryResult(result);
  } catch (err) {
    toast(err.message);
  }
}

function renderQueryResult(response) {
  const out = $('query-result');
  out.innerHTML = '';
  const results = response.results ?? [];
  const totalChanges = results.reduce((sum, r) => sum + (r.changes ?? 0), 0);
  const totalMs = Math.round(results.reduce((sum, r) => sum + (r.elapsedMs ?? 0), 0) * 10) / 10;

  const summary = document.createElement('div');
  summary.className = 'summary';
  summary.textContent = `${results.length} statement${results.length === 1 ? '' : 's'} · ${totalChanges} changes · ${totalMs} ms`;
  out.append(summary);

  if (response.error) {
    const block = document.createElement('div');
    block.className = 'error-block';
    const stmt = document.createElement('div');
    stmt.textContent = response.error.statement;
    const message = document.createElement('div');
    message.textContent = response.error.message;
    block.append(stmt, message);
    out.append(block);
  }

  const tabular = results.filter((r) => Array.isArray(r.columns) && r.columns.length > 0);
  if (tabular.length === 0) return;

  let index = 0;
  const gridBox = document.createElement('div');
  const renderSelected = () => {
    const result = tabular[index];
    gridBox.innerHTML = '';
    if (result.truncated) {
      const notice = document.createElement('div');
      notice.className = 'notice';
      notice.textContent = 'Result truncated to the first 5000 rows.';
      gridBox.append(notice);
    }
    const wrap = document.createElement('div');
    wrap.className = 'grid-wrap';
    gridBox.append(wrap);
    renderGrid(wrap, {
      columns: result.columns.map((name) => ({ name, type: '', pk: 0 })),
      rows: result.rows.map((row) => result.columns.map((name) => row[name])),
      keys: null,
      editable: false,
      editableBy: null,
    });
  };

  if (tabular.length > 1) {
    const select = document.createElement('select');
    tabular.forEach((result, i) => {
      const option = document.createElement('option');
      option.value = String(i);
      option.textContent = `Result ${i + 1} (${result.rows.length} row${result.rows.length === 1 ? '' : 's'})`;
      select.append(option);
    });
    select.addEventListener('change', () => {
      index = Number(select.value);
      renderSelected();
    });
    out.append(select);
  }
  renderSelected();
  out.append(gridBox);
}

// ---------- open modal ----------

async function listDir(dir) {
  const query = dir ? `?dir=${encodeURIComponent(dir)}` : '';
  let res;
  try {
    res = await api('GET', `/api/files${query}`);
  } catch (err) {
    toast(err.message);
    return;
  }
  renderDir(res);
}

function renderDir(res) {
  state.dir = res;
  $('path-input').value = res.dir;
  const list = $('dir-list');
  list.innerHTML = '';
  for (const entry of res.entries) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = entry.isDir ? `${entry.name}/` : entry.name;
    const kind = document.createElement('span');
    kind.className = 'kind';
    kind.textContent = entry.isDir ? 'dir' : entry.kind;
    li.append(name, kind);
    if (entry.isDir) {
      li.addEventListener('click', () => {
        listDir(entry.path).catch((err) => toast(err.message));
      });
    } else if (OPENABLE.has(entry.kind)) {
      li.addEventListener('click', () => {
        openPath(entry.path).catch((err) => toast(err.message));
      });
    } else {
      li.classList.add('dimmed');
    }
    list.append(li);
  }
}

function showOpenModal() {
  $('open-modal').hidden = false;
  listDir(state.dir?.dir ?? null).catch((err) => toast(err.message));
}

async function openPath(path) {
  let opened;
  try {
    opened = await api('POST', '/api/open', { path });
  } catch (err) {
    if (err.code === 'FILE_NOT_FOUND') {
      let asDir = null;
      try {
        asDir = await api('GET', `/api/files?dir=${encodeURIComponent(path)}`);
      } catch {
        asDir = null;
      }
      if (asDir) {
        renderDir(asDir);
        return;
      }
    }
    toast(err.message);
    return;
  }
  $('open-modal').hidden = true;
  await refreshDbs(opened.id);
  if (opened.kind === 'working' && opened.import) {
    const failed = opened.import.failed?.length ?? 0;
    const unit = opened.sourceKind === 'sql' ? 'statement' : 'row';
    const amount = opened.import.okCount;
    toast(
      opened.reused
        ? `Using the existing working copy of ${opened.name}`
        : `Imported ${amount} ${unit}${amount === 1 ? '' : 's'}${failed ? `, ${failed} failed` : ''}`,
    );
  } else if (opened.reused) {
    toast(`Using the already-open ${opened.name}`);
  }
}

// ---------- export ----------

function dirOf(path) {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return index === -1 ? '' : path.slice(0, index);
}

function baseOf(path) {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return index === -1 ? path : path.slice(index + 1);
}

function joinPath(dir, name) {
  if (dir === '') return name;
  const separator = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  return `${dir}${dir.endsWith('/') || dir.endsWith('\\') ? '' : separator}${name}`;
}

function defaultExportPath(format) {
  const db = currentDb();
  if (!db) return `export.${format}`;
  const source = db.sourcePath || db.path;
  const dir = dirOf(source);
  const base = baseOf(source).replace(/\.[^.]+$/, '');
  return joinPath(dir, `${base}-export.${format}`);
}

function showExportModal() {
  if (!state.currentDbId) {
    toast('Open a database first');
    return;
  }
  const select = $('export-table');
  select.innerHTML = '';
  for (const table of state.tables) {
    const option = document.createElement('option');
    option.value = table.name;
    option.textContent = table.name;
    select.append(option);
  }
  if (state.currentTable) select.value = state.currentTable;
  updateExportFormat();
  $('export-modal').hidden = false;
}

function updateExportFormat() {
  const format = $('export-format').value;
  $('export-table-row').hidden = format === 'sqlite';
  $('export-path').value = defaultExportPath(format);
}

async function doExport(overwrite) {
  const format = $('export-format').value;
  const body = { format, path: $('export-path').value, overwrite };
  if (format !== 'sqlite') body.table = $('export-table').value;
  try {
    const res = await api('POST', `/api/databases/${state.currentDbId}/export`, body);
    $('export-modal').hidden = true;
    toast(`Exported ${res.path} (${res.bytes} bytes)`);
  } catch (err) {
    if (err.status === 409 && !overwrite && confirm('Overwrite existing file?')) {
      await doExport(true);
      return;
    }
    toast(err.message);
  }
}

// ---------- header actions ----------

async function reimportCurrent() {
  const db = currentDb();
  if (!db) return;
  if (db.kind !== 'working') {
    toast('Only imported working copies can be re-imported');
    return;
  }
  if (!confirm('Re-import from the source file? Local edits in this working copy are lost.')) return;
  try {
    await api('POST', `/api/databases/${state.currentDbId}/reimport`);
  } catch (err) {
    toast(err.message);
    return;
  }
  const previous = state.currentTable;
  state.tables = await api('GET', `/api/databases/${state.currentDbId}/tables`);
  if (previous && state.tables.some((t) => t.name === previous)) {
    await selectTable(previous);
  } else if (state.tables.length > 0) {
    await selectTable(state.tables[0].name);
  } else {
    renderTables();
    clearGrid();
  }
  toast('Re-imported from the source file');
}

async function closeCurrent() {
  const db = currentDb();
  if (!db) return;
  if (db.kind === 'working' && !confirm('Close this working copy? Local edits in the copy are discarded.')) return;
  try {
    await api('DELETE', `/api/databases/${db.id}`);
  } catch (err) {
    toast(err.message);
    return;
  }
  state.currentDbId = null;
  state.currentTable = null;
  state.tables = [];
  await refreshDbs(null);
}

// ---------- wiring ----------

function wire() {
  $('db-select').addEventListener('change', (event) => {
    const id = event.target.value;
    if (!id) {
      state.currentDbId = null;
      state.currentTable = null;
      state.tables = [];
      renderTables();
      clearGrid();
      return;
    }
    selectDb(id).catch((err) => toast(err.message));
  });

  $('prev-page').addEventListener('click', () => {
    state.page.offset = Math.max(0, state.page.offset - state.page.limit);
    loadRows().catch((err) => toast(err.message));
  });
  $('next-page').addEventListener('click', () => {
    state.page.offset += state.page.limit;
    loadRows().catch((err) => toast(err.message));
  });
  $('where-input').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    state.page.where = $('where-input').value;
    state.page.offset = 0;
    loadRows().catch((err) => toast(err.message));
  });
  $('refresh-btn').addEventListener('click', () => {
    loadRows().catch((err) => toast(err.message));
  });
  $('add-row-btn').addEventListener('click', () => {
    addRow().catch((err) => toast(err.message));
  });
  $('delete-rows-btn').addEventListener('click', () => {
    deleteSelected().catch((err) => toast(err.message));
  });
  $('export-btn').addEventListener('click', showExportModal);
  $('reimport-btn').addEventListener('click', () => {
    reimportCurrent().catch((err) => toast(err.message));
  });
  $('close-db-btn').addEventListener('click', () => {
    closeCurrent().catch((err) => toast(err.message));
  });

  $('open-btn').addEventListener('click', showOpenModal);
  $('open-cancel').addEventListener('click', () => {
    $('open-modal').hidden = true;
  });
  $('up-btn').addEventListener('click', () => {
    if (state.dir) listDir(state.dir.parent).catch((err) => toast(err.message));
  });
  $('open-confirm').addEventListener('click', () => {
    const path = $('path-input').value.trim();
    if (path !== '') openPath(path).catch((err) => toast(err.message));
  });
  $('path-input').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') $('open-confirm').click();
  });

  $('tab-browse').addEventListener('click', () => showTab('browse'));
  $('tab-query').addEventListener('click', () => showTab('query'));
  $('run-btn').addEventListener('click', () => {
    runQuery().catch((err) => toast(err.message));
  });
  $('sql-input').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      runQuery().catch((err) => toast(err.message));
    }
  });

  $('export-format').addEventListener('change', updateExportFormat);
  $('export-cancel').addEventListener('click', () => {
    $('export-modal').hidden = true;
  });
  $('export-confirm').addEventListener('click', () => {
    doExport(false).catch((err) => toast(err.message));
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!$('open-modal').hidden) $('open-modal').hidden = true;
    if (!$('export-modal').hidden) $('export-modal').hidden = true;
  });
}

initToken();
wire();
refreshDbs().catch((err) => toast(err.message));
