import { api, initToken } from './api.js';
import { icon } from './icons.js';
import { renderGrid } from './grid.js';
import { initConsole } from './console.js';
import { renderSchema, clearSchema } from './schema.js';
import { KEYS, getStored, setStored } from './store.js';

const $ = (id) => document.getElementById(id);
const OPENABLE = new Set(['sqlite', 'sql', 'csv', 'tsv', 'json', 'jsonl', 'xlsx']);
const PAGE_SIZES = [100, 200, 500];

const token = initToken();

const state = {
  dbs: [],
  currentDbId: null,
  tables: [],
  currentTable: null,
  tab: 'browse',
  page: { limit: 200, offset: 0, sort: null, dir: 'asc', where: '' },
  selected: new Set(),
  rows: null,
  hidden: new Map(),
  mask: false,
  saved: [],
  history: [],
  schema: null,
  dir: null,
  filter: '',
  loadSeq: 0,
  whereTimer: null,
};

let consoleApi = null;

function formatNumber(value) {
  return Number(value ?? 0).toLocaleString('en-US');
}

function toast(message, variant = 'info') {
  const container = $('toast-container');
  while (container.children.length >= 4) container.firstElementChild.remove();
  const el = document.createElement('div');
  el.className = `toast toast-${variant}`;
  el.textContent = message;
  container.append(el);
  setTimeout(() => el.remove(), 2600);
}

function currentDb() {
  return state.dbs.find((db) => db.id === state.currentDbId) ?? null;
}

function matchesFilter(text) {
  return state.filter === '' || String(text).toLowerCase().includes(state.filter);
}

function hiddenSet(create = false) {
  const key = `${state.currentDbId}:${state.currentTable}`;
  let set = state.hidden.get(key);
  if (!set) {
    set = new Set();
    if (create) state.hidden.set(key, set);
  }
  return set;
}

// ---------- header ----------

function updateHeader() {
  const db = currentDb();
  $('breadcrumb-kind').textContent = db ? db.sourceKind : '—';
  $('breadcrumb-name').textContent = db ? `${db.name} (${db.kind})` : 'no database';
  const pill = $('conn-pill');
  pill.classList.toggle('pill-ok', Boolean(db));
  pill.classList.toggle('pill-muted', !db);
  $('conn-pill-label').textContent = db ? 'Connected' : 'No database';
  $('reimport-btn').disabled = !(db && db.kind === 'working');
  $('close-db-btn').disabled = !db;
  const pillConsole = $('console-pill');
  if (pillConsole) pillConsole.textContent = db ? db.name : 'No database';
}

// ---------- sidebar ----------

function sideRow({ iconName, label, meta, active = false, title, onClick, onDelete, dot = null, time = null }) {
  const li = document.createElement('li');
  const row = document.createElement('div');
  row.className = `side-item${active ? ' active' : ''}`;
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'row-open';
  if (title) open.title = title;
  if (iconName) open.append(icon(iconName));
  if (time) {
    const t = document.createElement('span');
    t.className = 'hist-time';
    t.textContent = time;
    open.append(t);
  }
  if (dot) {
    const d = document.createElement('span');
    d.className = `hist-dot${dot === 'bad' ? ' bad' : ''}`;
    open.append(d);
  }
  const text = document.createElement('span');
  text.className = 'text';
  text.textContent = label;
  open.append(text);
  if (meta !== undefined && meta !== null) {
    const m = document.createElement('span');
    m.className = 'meta';
    m.textContent = meta;
    open.append(m);
  }
  open.addEventListener('click', onClick);
  row.append(open);
  if (onDelete) {
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'side-delete';
    del.title = 'Delete';
    del.append(icon('x'));
    del.addEventListener('click', (event) => {
      event.stopPropagation();
      onDelete();
    });
    row.append(del);
  }
  li.append(row);
  return li;
}

function emptyItem(text) {
  const li = document.createElement('li');
  li.className = 'side-empty';
  li.textContent = text;
  return li;
}

function renderSidebar() {
  const connList = $('connections-list');
  connList.innerHTML = '';
  const conns = state.dbs.filter((db) => matchesFilter(db.name));
  if (conns.length === 0) connList.append(emptyItem(state.dbs.length === 0 ? 'No database open' : 'No matches'));
  for (const db of conns) {
    connList.append(
      sideRow({
        iconName: 'hard-drive',
        label: db.name,
        meta: db.kind,
        active: db.id === state.currentDbId,
        title: `${db.name} (${db.kind})`,
        onClick: () => {
          selectDb(db.id).catch((err) => toast(err.message, 'error'));
        },
      }),
    );
  }

  const tables = state.tables.filter((t) => t.type === 'table');
  const views = state.tables.filter((t) => t.type === 'view');
  $('tables-count').textContent = `Tables (${tables.length})`;
  $('views-count').textContent = `Views (${views.length})`;

  const tableList = $('tables-list');
  tableList.innerHTML = '';
  const shownTables = tables.filter((t) => matchesFilter(t.name));
  if (shownTables.length === 0) tableList.append(emptyItem(state.currentDbId ? 'No tables' : 'Open a file'));
  for (const table of shownTables) {
    tableList.append(
      sideRow({
        iconName: 'table-2',
        label: table.name,
        meta: table.rows === null ? '' : formatNumber(table.rows),
        active: table.name === state.currentTable,
        title: `${table.name}${table.editable ? '' : ' (read-only)'}`,
        onClick: () => {
          selectTable(table.name).catch((err) => toast(err.message, 'error'));
        },
      }),
    );
  }

  const viewList = $('views-list');
  viewList.innerHTML = '';
  const shownViews = views.filter((t) => matchesFilter(t.name));
  if (shownViews.length === 0) viewList.append(emptyItem(state.currentDbId ? 'No views' : ''));
  for (const view of shownViews) {
    viewList.append(
      sideRow({
        iconName: 'eye',
        label: view.name,
        meta: 'view',
        active: view.name === state.currentTable,
        onClick: () => {
          selectTable(view.name).catch((err) => toast(err.message, 'error'));
        },
      }),
    );
  }

  $('saved-count').textContent = `Saved Queries (${state.saved.length})`;
  const savedList = $('saved-list');
  savedList.innerHTML = '';
  const shownSaved = state.saved.filter((entry) => matchesFilter(entry.name));
  if (shownSaved.length === 0) savedList.append(emptyItem(state.saved.length === 0 ? 'None saved' : 'No matches'));
  for (const entry of shownSaved) {
    savedList.append(
      sideRow({
        iconName: 'bookmark',
        label: entry.name,
        title: entry.sql,
        onClick: () => {
          if (consoleApi) {
            consoleApi.setSql(entry.sql);
            consoleApi.focus();
          }
        },
        onDelete: () => {
          if (!confirm(`Delete saved query "${entry.name}"?`)) return;
          state.saved = state.saved.filter((item) => item.id !== entry.id);
          setStored(KEYS.saved, state.saved);
          renderSidebar();
        },
      }),
    );
  }

  const historyList = $('history-list');
  historyList.innerHTML = '';
  const shownHistory = state.history.filter((entry) => matchesFilter(entry.sql)).slice(0, 20);
  if (shownHistory.length === 0) historyList.append(emptyItem(state.history.length === 0 ? 'No runs yet' : 'No matches'));
  for (const entry of shownHistory) {
    historyList.append(
      sideRow({
        time: formatHistoryTime(entry.at),
        dot: entry.ok ? 'ok' : 'bad',
        label: firstLine(entry.sql),
        title: entry.sql,
        onClick: () => {
          if (consoleApi) {
            consoleApi.setSql(entry.sql);
            consoleApi.focus();
          }
        },
      }),
    );
  }
}

function firstLine(text) {
  return String(text ?? '').split(/\r?\n/)[0].slice(0, 60);
}

function formatHistoryTime(at) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '--:--';
  return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

// ---------- databases and tables ----------

async function refreshDbs(preferredId = state.currentDbId) {
  try {
    state.dbs = await api('GET', '/api/databases');
  } catch (err) {
    toast(err.message, 'error');
    return;
  }
  if (preferredId && state.dbs.some((db) => db.id === preferredId)) {
    if (state.currentDbId !== preferredId) {
      await selectDb(preferredId);
      return;
    }
    updateHeader();
    renderSidebar();
    return;
  }
  state.currentDbId = null;
  state.currentTable = null;
  state.tables = [];
  state.rows = null;
  updateHeader();
  renderSidebar();
  clearGrid();
}

function syncStoredLists() {
  const saved = getStored(KEYS.saved, []);
  state.saved = Array.isArray(saved) ? saved : [];
  const history = getStored(KEYS.history, []);
  state.history = Array.isArray(history) ? history : [];
  renderSidebar();
}

async function selectDb(id) {
  state.currentDbId = id;
  state.currentTable = null;
  state.selected.clear();
  state.rows = null;
  updateHeader();
  if (consoleApi) consoleApi.refresh();
  await loadTables();
}

async function loadTables() {
  if (!state.currentDbId) {
    state.tables = [];
    renderSidebar();
    clearGrid();
    return;
  }
  try {
    state.tables = await api('GET', `/api/databases/${state.currentDbId}/tables`);
  } catch (err) {
    toast(err.message, 'error');
    state.tables = [];
    renderSidebar();
    clearGrid();
    return;
  }
  renderSidebar();
  const names = state.tables.map((t) => t.name);
  if (state.currentTable && names.includes(state.currentTable)) {
    await selectTable(state.currentTable);
  } else if (names.length > 0) {
    await selectTable(names[0]);
  } else {
    state.currentTable = null;
    clearGrid();
  }
}

async function reloadTablesAndRows() {
  if (!state.currentDbId) return;
  try {
    state.tables = await api('GET', `/api/databases/${state.currentDbId}/tables`);
  } catch (err) {
    toast(err.message, 'error');
    return;
  }
  renderSidebar();
  await loadRows();
}

async function selectTable(name) {
  const changed = state.currentTable !== name;
  state.currentTable = name;
  if (changed) {
    state.page.offset = 0;
    state.page.sort = null;
    state.page.dir = 'asc';
    state.page.where = '';
    $('where-input').value = '';
    $('where-clear').hidden = true;
  }
  state.selected.clear();
  if (state.tab === 'schema' || state.tab === 'export') showTab('browse');
  renderSidebar();
  await loadRows();
}

// ---------- rows ----------

function clearGrid() {
  state.rows = null;
  const wrap = $('grid-wrap');
  wrap.innerHTML = '';
  const empty = document.createElement('div');
  empty.className = 'grid-empty';
  empty.textContent = state.currentDbId ? 'Select a table to browse its rows.' : 'Open a file to get started.';
  wrap.append(empty);
  $('pagination-info').textContent = 'Showing 0–0 of 0';
  $('page-indicator').textContent = '0 of 0';
  $('page-prev').disabled = true;
  $('page-next').disabled = true;
  $('tab-table-name').textContent = '—';
  $('tab-total-rows').textContent = '0 total rows';
  $('add-row-btn').disabled = true;
  $('add-filter-btn').disabled = true;
  updateDeleteButton();
  updateColumnsMenu();
}

async function loadRows() {
  if (!state.currentDbId || !state.currentTable) {
    clearGrid();
    return;
  }
  const seq = ++state.loadSeq;
  const params = new URLSearchParams({ limit: String(state.page.limit), offset: String(state.page.offset) });
  if (state.page.sort) {
    params.set('sort', state.page.sort);
    params.set('dir', state.page.dir);
  }
  if (state.page.where.trim() !== '') params.set('where', state.page.where.trim());
  let data;
  try {
    data = await api(
      'GET',
      `/api/databases/${state.currentDbId}/tables/${encodeURIComponent(state.currentTable)}/rows?${params.toString()}`,
    );
  } catch (err) {
    if (seq !== state.loadSeq) return;
    toast(err.message, 'error');
    return;
  }
  if (seq !== state.loadSeq) return;
  state.rows = data;
  if (data.rows.length === 0 && state.page.offset > 0 && data.total > 0) {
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
  const table = state.tables.find((t) => t.name === state.currentTable);
  const editable = Boolean(data.editable) && !(table && table.type === 'view');
  const hidden = hiddenSet();
  const known = new Set(data.columns.map((c) => c.name));
  for (const name of [...hidden]) {
    if (!known.has(name)) hidden.delete(name);
  }

  renderGrid($('grid-wrap'), {
    columns: data.columns,
    rows: data.rows,
    keys: data.keys,
    editable: data.editable,
    editableBy: data.editableBy,
    sort: state.page.sort ? { column: state.page.sort, dir: state.page.dir } : null,
    selected: state.selected,
    hidden,
    mask: state.mask,
    onSort: (column) => {
      if (state.page.sort === column) {
        state.page.dir = state.page.dir === 'asc' ? 'desc' : 'asc';
      } else {
        state.page.sort = column;
        state.page.dir = 'asc';
      }
      state.page.offset = 0;
      loadRows().catch((err) => toast(err.message, 'error'));
    },
    onEdit: (key, column, value) => {
      patchCell(key, column, value).catch((err) => toast(err.message, 'error'));
    },
    onSetNull: (key, column) => {
      patchCell(key, column, null).catch((err) => toast(err.message, 'error'));
    },
    onToggle: (key, checked) => {
      if (checked) state.selected.add(key);
      else state.selected.delete(key);
      updateDeleteButton();
    },
  });

  $('add-row-btn').disabled = !editable;
  $('add-filter-btn').disabled = data.columns.length === 0;
  $('where-clear').hidden = $('where-input').value === '';
  updatePager();
  updateTabMeta();
  updateDeleteButton();
  updateMaskUi();
  updateColumnsMenu();
}

function updatePager() {
  const data = state.rows;
  if (!data) return;
  const from = data.rows.length === 0 ? 0 : state.page.offset + 1;
  const to = state.page.offset + data.rows.length;
  $('pagination-info').textContent = `Showing ${formatNumber(from)}–${formatNumber(to)} of ${formatNumber(data.total)}`;
  const pages = data.total === 0 ? 0 : Math.ceil(data.total / state.page.limit);
  $('page-indicator').textContent = `${formatNumber(pages === 0 ? 0 : Math.floor(state.page.offset / state.page.limit) + 1)} of ${formatNumber(pages)}`;
  $('page-prev').disabled = state.page.offset === 0;
  $('page-next').disabled = state.page.offset + state.page.limit >= data.total;
}

function updateTabMeta() {
  const data = state.rows;
  $('tab-table-name').textContent = state.currentTable ?? '—';
  $('tab-total-rows').textContent = `${formatNumber(data ? data.total : 0)} total rows`;
}

function updateDeleteButton() {
  const count = state.selected.size;
  const button = $('delete-selected-btn');
  button.disabled = count === 0;
  button.classList.toggle('btn-danger', count > 0);
  $('delete-selected-label').textContent = count > 0 ? `Delete Selected (${count})` : 'Delete Selected';
}

function updateMaskUi() {
  const toggle = $('mask-toggle');
  toggle.classList.toggle('off', !state.mask);
  $('mask-icon-use').setAttribute('href', state.mask ? '#i-eye-off' : '#i-eye');
  $('mask-label').textContent = state.mask ? 'Masked' : 'Visible';
}

function updateColumnsMenu() {
  const menu = $('columns-menu');
  const label = $('columns-label');
  menu.innerHTML = '';
  const data = state.rows;
  if (!data || data.columns.length === 0) {
    label.textContent = 'Columns';
    return;
  }
  const hidden = hiddenSet();
  const visible = data.columns.filter((c) => !hidden.has(c.name)).length;
  label.textContent = `Columns (${visible}/${data.columns.length})`;
  const title = document.createElement('div');
  title.className = 'menu-title';
  title.textContent = 'Visible Columns';
  menu.append(title);
  for (const column of data.columns) {
    const row = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = !hidden.has(column.name);
    box.addEventListener('change', () => {
      const set = hiddenSet(true);
      if (box.checked) {
        set.delete(column.name);
      } else {
        const remaining = data.columns.filter((c) => c.name !== column.name && !set.has(c.name)).length;
        if (remaining === 0) {
          box.checked = true;
          toast('At least one column stays visible');
          return;
        }
        set.add(column.name);
      }
      renderRows();
    });
    const name = document.createElement('span');
    name.textContent = column.name;
    row.append(box, name);
    menu.append(row);
  }
}

async function patchCell(key, column, value) {
  try {
    await api(
      'PATCH',
      `/api/databases/${state.currentDbId}/tables/${encodeURIComponent(state.currentTable)}/rows/${encodeURIComponent(key)}`,
      { changes: { [column]: value } },
    );
  } catch (err) {
    toast(err.message, 'error');
  }
  await loadRows();
}

function setMask(on) {
  state.mask = Boolean(on);
  setStored(KEYS.mask, state.mask);
  updateMaskUi();
  if (state.rows) renderRows();
  if (consoleApi) consoleApi.rerender();
}

async function deleteSelected() {
  if (!state.currentDbId || !state.currentTable) return;
  const keys = [...state.selected];
  if (keys.length === 0) return;
  if (!confirm(`Delete ${keys.length} row(s)?`)) return;
  try {
    await api(
      'POST',
      `/api/databases/${state.currentDbId}/tables/${encodeURIComponent(state.currentTable)}/rows/delete`,
      { keys },
    );
  } catch (err) {
    toast(err.message, 'error');
    return;
  }
  state.selected.clear();
  toast(`Deleted ${keys.length} row${keys.length === 1 ? '' : 's'}`, 'success');
  await reloadTablesAndRows();
}

// ---------- add row ----------

async function openAddRow() {
  if (!state.currentDbId || !state.currentTable) return;
  let schema;
  try {
    schema = await api('GET', `/api/databases/${state.currentDbId}/tables/${encodeURIComponent(state.currentTable)}/schema`);
  } catch (err) {
    toast(err.message, 'error');
    return;
  }
  $('add-row-title').textContent = `Add New Row to ${state.currentTable}`;
  const fields = $('add-row-fields');
  fields.innerHTML = '';
  for (const column of schema.columns) {
    const field = document.createElement('div');
    field.className = 'field';
    const label = document.createElement('label');
    const name = document.createElement('span');
    name.className = 'label-name';
    name.textContent = column.name;
    const type = document.createElement('span');
    type.className = 'label-type';
    type.textContent = column.type || 'ANY';
    const nullToggle = document.createElement('span');
    nullToggle.className = 'null-toggle';
    const nullBox = document.createElement('input');
    nullBox.type = 'checkbox';
    nullBox.dataset.null = '1';
    const nullText = document.createElement('span');
    nullText.textContent = 'NULL';
    nullToggle.append(nullBox, nullText);
    label.append(name, type, nullToggle);
    const input = document.createElement('input');
    input.type = 'text';
    input.dataset.col = column.name;
    input.spellcheck = false;
    input.autocomplete = 'off';
    nullBox.addEventListener('change', () => {
      input.disabled = nullBox.checked;
      if (nullBox.checked) input.value = '';
    });
    field.append(label, input);
    fields.append(field);
  }
  $('add-row-modal').hidden = false;
  const first = fields.querySelector('input[type="text"]');
  if (first) first.focus();
}

async function submitAddRow(event) {
  event.preventDefault();
  const values = {};
  for (const field of $('add-row-fields').querySelectorAll('.field')) {
    const input = field.querySelector('input[data-col]');
    const box = field.querySelector('input[data-null]');
    if (!input) continue;
    if (box && box.checked) {
      values[input.dataset.col] = null;
    } else if (input.value !== '') {
      values[input.dataset.col] = input.value;
    }
  }
  try {
    await api(
      'POST',
      `/api/databases/${state.currentDbId}/tables/${encodeURIComponent(state.currentTable)}/rows`,
      { values },
    );
  } catch (err) {
    toast(err.message, 'error');
    return;
  }
  $('add-row-modal').hidden = true;
  toast('Row added', 'success');
  await reloadTablesAndRows();
}

// ---------- export downloads ----------

async function downloadExport(format) {
  if (!state.currentDbId) {
    toast('Open a database first');
    return;
  }
  if (format !== 'sqlite' && !state.currentTable) {
    toast('Select a table first');
    return;
  }
  const params = new URLSearchParams({ format });
  if (format !== 'sqlite') params.set('table', state.currentTable);
  let res;
  try {
    res = await fetch(`/api/databases/${state.currentDbId}/export?${params.toString()}`, {
      headers: { 'x-token': token },
    });
  } catch (err) {
    toast(err.message, 'error');
    return;
  }
  if (!res.ok) {
    let message = `download failed (${res.status})`;
    try {
      const body = await res.json();
      message = body?.error?.message ?? message;
    } catch {
      // keep the fallback message
    }
    toast(message, 'error');
    return;
  }
  const disposition = res.headers.get('content-disposition') ?? '';
  const match = disposition.match(/filename="([^"]+)"/);
  const db = currentDb();
  const base = format === 'sqlite' ? (db ? db.name.replace(/\.[^.]+$/, '') : 'export') : state.currentTable;
  const filename = match ? match[1] : `${base}-export.${format}`;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  toast(`Downloaded ${filename}`, 'success');
}

// ---------- tabs ----------

function showTab(tab) {
  state.tab = tab;
  const browseLike = tab === 'browse' || tab === 'sql';
  $('view-browse').hidden = !browseLike;
  $('view-schema').hidden = tab !== 'schema';
  $('view-export').hidden = tab !== 'export';
  for (const name of ['browse', 'sql', 'schema', 'export']) {
    $(`tab-${name}`).classList.toggle('active', name === tab);
  }
  if (consoleApi) {
    if (tab === 'sql') consoleApi.expand();
    else if (tab === 'browse') consoleApi.restore();
  }
  if (tab === 'schema') {
    loadSchemaView().catch((err) => toast(err.message, 'error'));
  }
}

async function loadSchemaView() {
  if (!state.currentDbId || !state.currentTable) {
    state.schema = null;
    clearSchema();
    return;
  }
  let schema;
  try {
    schema = await api('GET', `/api/databases/${state.currentDbId}/tables/${encodeURIComponent(state.currentTable)}/schema`);
  } catch (err) {
    state.schema = null;
    clearSchema();
    toast(err.message, 'error');
    return;
  }
  state.schema = schema;
  renderSchema(schema);
}

async function copyDdl() {
  const ddl = state.schema?.ddl;
  if (!ddl) {
    toast('Nothing to copy');
    return;
  }
  try {
    await navigator.clipboard.writeText(ddl);
    toast('DDL copied', 'success');
    return;
  } catch {
    // clipboard API unavailable: fall back to a hidden textarea
  }
  const area = document.createElement('textarea');
  area.value = ddl;
  document.body.append(area);
  area.select();
  try {
    document.execCommand('copy');
    toast('DDL copied', 'success');
  } catch {
    toast('Could not copy the DDL', 'error');
  }
  area.remove();
}

// ---------- open file dialog ----------

async function listDir(dir) {
  const query = dir ? `?dir=${encodeURIComponent(dir)}` : '';
  let res;
  try {
    res = await api('GET', `/api/files${query}`);
  } catch (err) {
    toast(err.message, 'error');
    return;
  }
  renderDir(res);
}

function renderDir(res) {
  state.dir = res;
  $('path-input').value = res.dir;
  const list = $('dir-list');
  list.innerHTML = '';
  if (res.entries.length === 0) {
    list.append(emptyItem('Empty directory'));
  }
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
        listDir(entry.path).catch((err) => toast(err.message, 'error'));
      });
    } else if (OPENABLE.has(entry.kind)) {
      li.addEventListener('click', () => {
        openPath(entry.path).catch((err) => toast(err.message, 'error'));
      });
    } else {
      li.classList.add('dimmed');
    }
    list.append(li);
  }
}

function showOpenModal() {
  $('open-modal').hidden = false;
  listDir(state.dir?.dir ?? null).catch((err) => toast(err.message, 'error'));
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
    toast(err.message, 'error');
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

// ---------- reimport / close ----------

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
    toast(err.message, 'error');
    return;
  }
  const previous = state.currentTable;
  await loadTablesWith(previous);
  toast('Re-imported from the source file', 'success');
}

async function closeCurrent() {
  const db = currentDb();
  if (!db) return;
  if (db.kind === 'working' && !confirm('Close this working copy? Local edits in the copy are discarded.')) return;
  try {
    await api('DELETE', `/api/databases/${db.id}`);
  } catch (err) {
    toast(err.message, 'error');
    return;
  }
  await refreshDbs(null);
}

async function loadTablesWith(previous) {
  state.tables = await api('GET', `/api/databases/${state.currentDbId}/tables`);
  const names = state.tables.map((t) => t.name);
  if (previous && names.includes(previous)) {
    state.currentTable = previous;
    renderSidebar();
    await loadRows();
  } else if (names.length > 0) {
    await selectTable(names[0]);
  } else {
    state.currentTable = null;
    renderSidebar();
    clearGrid();
  }
}

// ---------- settings, theme, sidebar, search ----------

function applyTheme(theme) {
  const dark = theme !== 'light';
  document.documentElement.classList.toggle('dark', dark);
  $('theme-icon').setAttribute('href', dark ? '#i-sun' : '#i-moon');
  $('settings-theme').value = dark ? 'dark' : 'light';
  setStored(KEYS.theme, dark ? 'dark' : 'light');
}

function applySidebar(shown) {
  $('sidebar').classList.toggle('hidden', !shown);
  setStored(KEYS.sidebar, shown ? 'shown' : 'hidden');
}

function setPageSize(size) {
  const value = PAGE_SIZES.includes(Number(size)) ? Number(size) : 200;
  state.page.limit = value;
  state.page.offset = 0;
  setStored(KEYS.pageSize, value);
  $('settings-page-size').value = String(value);
  loadRows().catch((err) => toast(err.message, 'error'));
}

function openSettings() {
  $('settings-theme').value = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  $('settings-page-size').value = String(state.page.limit);
  $('settings-mask-default').checked = Boolean(getStored(KEYS.maskDefault, false));
  $('settings-modal').hidden = false;
}

// ---------- wiring ----------

function closeAllMenus() {
  $('export-menu').hidden = true;
  $('columns-menu').hidden = true;
}

function wire() {
  $('open-btn').addEventListener('click', showOpenModal);
  $('connections-add').addEventListener('click', showOpenModal);
  $('export-import-btn').addEventListener('click', showOpenModal);
  $('open-cancel').addEventListener('click', () => {
    $('open-modal').hidden = true;
  });
  $('up-btn').addEventListener('click', () => {
    if (state.dir) listDir(state.dir.parent).catch((err) => toast(err.message, 'error'));
  });
  $('open-confirm').addEventListener('click', () => {
    const path = $('path-input').value.trim();
    if (path !== '') openPath(path).catch((err) => toast(err.message, 'error'));
  });
  $('path-input').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      $('open-confirm').click();
    }
  });

  $('reimport-btn').addEventListener('click', () => {
    reimportCurrent().catch((err) => toast(err.message, 'error'));
  });
  $('close-db-btn').addEventListener('click', () => {
    closeCurrent().catch((err) => toast(err.message, 'error'));
  });

  $('tables-add').addEventListener('click', () => {
    if (!consoleApi) return;
    consoleApi.setSql('CREATE TABLE new_table (\n  id INTEGER PRIMARY KEY,\n  name TEXT\n);\n');
    consoleApi.focus();
  });

  $('saved-add').addEventListener('click', () => {
    if (consoleApi) consoleApi.save();
  });
  $('history-clear').addEventListener('click', () => {
    if (state.history.length === 0) return;
    if (!confirm('Clear the query history?')) return;
    setStored(KEYS.history, []);
    syncStoredLists();
  });

  for (const name of ['browse', 'sql', 'schema', 'export']) {
    $(`tab-${name}`).addEventListener('click', () => showTab(name));
  }

  $('where-input').addEventListener('input', () => {
    $('where-clear').hidden = $('where-input').value === '';
    clearTimeout(state.whereTimer);
    state.whereTimer = setTimeout(() => applyWhere($('where-input').value), 300);
  });
  $('where-input').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    clearTimeout(state.whereTimer);
    applyWhere($('where-input').value);
  });
  $('where-clear').addEventListener('click', () => {
    $('where-input').value = '';
    $('where-clear').hidden = true;
    clearTimeout(state.whereTimer);
    applyWhere('');
    $('where-input').focus();
  });

  $('add-filter-btn').addEventListener('click', addFilterTemplate);

  $('refresh-btn').addEventListener('click', () => {
    reloadTablesAndRows().catch((err) => toast(err.message, 'error'));
  });
  $('add-row-btn').addEventListener('click', () => {
    openAddRow().catch((err) => toast(err.message, 'error'));
  });
  $('delete-selected-btn').addEventListener('click', () => {
    deleteSelected().catch((err) => toast(err.message, 'error'));
  });

  $('page-prev').addEventListener('click', () => {
    state.page.offset = Math.max(0, state.page.offset - state.page.limit);
    loadRows().catch((err) => toast(err.message, 'error'));
  });
  $('page-next').addEventListener('click', () => {
    state.page.offset += state.page.limit;
    loadRows().catch((err) => toast(err.message, 'error'));
  });

  $('mask-toggle').addEventListener('click', () => setMask(!state.mask));

  $('export-menu-btn').addEventListener('click', (event) => {
    event.stopPropagation();
    const menu = $('export-menu');
    const wasHidden = menu.hidden;
    closeAllMenus();
    menu.hidden = !wasHidden;
  });
  $('columns-menu-btn').addEventListener('click', (event) => {
    event.stopPropagation();
    const menu = $('columns-menu');
    const wasHidden = menu.hidden;
    closeAllMenus();
    menu.hidden = !wasHidden;
  });
  for (const item of $('export-menu').querySelectorAll('button[data-format]')) {
    item.addEventListener('click', () => {
      closeAllMenus();
      downloadExport(item.dataset.format).catch((err) => toast(err.message, 'error'));
    });
  }
  for (const id of ['export-csv', 'export-json', 'export-sql', 'export-sqlite']) {
    $(id).addEventListener('click', () => {
      downloadExport(id.replace('export-', '')).catch((err) => toast(err.message, 'error'));
    });
  }

  document.addEventListener('click', (event) => {
    if (!event.target.closest('.menu-wrap')) closeAllMenus();
  });

  $('add-row-form').addEventListener('submit', (event) => {
    submitAddRow(event).catch((err) => toast(err.message, 'error'));
  });
  for (const id of ['add-row-cancel', 'add-row-close']) {
    $(id).addEventListener('click', () => {
      $('add-row-modal').hidden = true;
    });
  }

  $('settings-btn').addEventListener('click', openSettings);
  $('schema-copy-btn').addEventListener('click', () => {
    copyDdl().catch((err) => toast(err.message, 'error'));
  });
  $('settings-close').addEventListener('click', () => {
    $('settings-modal').hidden = true;
  });
  $('settings-theme').addEventListener('change', () => applyTheme($('settings-theme').value));
  $('settings-page-size').addEventListener('change', () => setPageSize($('settings-page-size').value));
  $('settings-mask-default').addEventListener('change', () => {
    const checked = $('settings-mask-default').checked;
    setStored(KEYS.maskDefault, checked);
    setMask(checked);
  });

  $('theme-toggle').addEventListener('click', () => {
    applyTheme(document.documentElement.classList.contains('dark') ? 'light' : 'dark');
  });
  $('sidebar-toggle').addEventListener('click', () => {
    applySidebar($('sidebar').classList.contains('hidden'));
  });

  $('global-search').addEventListener('input', () => {
    state.filter = $('global-search').value.trim().toLowerCase();
    renderSidebar();
  });
  $('global-search').addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    $('global-search').value = '';
    state.filter = '';
    renderSidebar();
    $('global-search').blur();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeAllMenus();
      for (const id of ['open-modal', 'add-row-modal', 'settings-modal']) $(id).hidden = true;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      $('global-search').focus();
    }
  });

  for (const id of ['open-modal', 'add-row-modal', 'settings-modal']) {
    $(id).addEventListener('mousedown', (event) => {
      if (event.target === $(id)) $(id).hidden = true;
    });
  }
}

function applyWhere(value) {
  state.page.where = value;
  state.page.offset = 0;
  loadRows().catch((err) => toast(err.message, 'error'));
}

function addFilterTemplate() {
  const data = state.rows;
  if (!data || data.columns.length === 0) return;
  const column = data.columns.find((c) => /char|text/i.test(c.type || '')) ?? data.columns[0];
  const input = $('where-input');
  input.value = `${column.name} LIKE '%%'`;
  const quote = input.value.indexOf("'");
  $('where-clear').hidden = false;
  clearTimeout(state.whereTimer);
  input.focus();
  input.setSelectionRange(quote + 1, input.value.length - 1);
}

function boot() {
  state.mask = Boolean(getStored(KEYS.mask, getStored(KEYS.maskDefault, false)));
  const storedSize = Number(getStored(KEYS.pageSize, 200));
  state.page.limit = PAGE_SIZES.includes(storedSize) ? storedSize : 200;
  const saved = getStored(KEYS.saved, []);
  state.saved = Array.isArray(saved) ? saved : [];
  const history = getStored(KEYS.history, []);
  state.history = Array.isArray(history) ? history : [];
  consoleApi = initConsole({
    getDbId: () => state.currentDbId,
    getMask: () => state.mask,
    toast,
    onStoreChange: syncStoredLists,
  });
  wire();
  applyTheme(getStored(KEYS.theme, 'dark'));
  if (getStored(KEYS.sidebar, 'shown') === 'hidden') $('sidebar').classList.add('hidden');
  updateMaskUi();
  updateHeader();
  renderSidebar();
  clearGrid();
  refreshDbs().catch((err) => toast(err.message, 'error'));
}

boot();
