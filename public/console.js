import { api } from './api.js';
import { renderGrid } from './grid.js';
import { KEYS, getStored, setStored } from './store.js';

const $ = (id) => document.getElementById(id);

const MIN_HEIGHT = 110;
const DEFAULT_HEIGHT = 245;
const COLLAPSED_HEIGHT = 42;
const HISTORY_LIMIT = 50;

const KEYWORDS = [
  'select', 'from', 'where', 'order by', 'group by', 'having', 'limit', 'offset', 'join', 'left join',
  'inner join', 'right join', 'outer join', 'on', 'as', 'and', 'or', 'not', 'null', 'insert into',
  'values', 'update', 'set', 'delete', 'create', 'table', 'index', 'view', 'trigger', 'drop', 'alter',
  'primary key', 'foreign key', 'references', 'default', 'unique', 'check', 'distinct', 'case', 'when',
  'then', 'else', 'end', 'union', 'union all', 'into', 'pragma', 'replace', 'begin', 'commit', 'rollback',
];

const BREAK_BEFORE = ['FROM', 'WHERE', 'GROUP BY', 'ORDER BY', 'HAVING', 'LIMIT', 'OFFSET', 'JOIN', 'LEFT JOIN', 'INNER JOIN', 'UNION'];

function needsConfirm(sql) {
  if (/^\s*(DROP|ALTER|TRUNCATE)\b/im.test(sql)) return true;
  if (/\b(DELETE|UPDATE)\b/i.test(sql) && !/\bWHERE\b/i.test(sql)) return true;
  return false;
}

function randomId() {
  return Math.random().toString(16).slice(2, 10);
}

function formatSql(sql) {
  let out = sql.trim().replace(/\s+/g, ' ');
  for (const keyword of KEYWORDS) {
    out = out.replace(new RegExp(`\\b${keyword}\\b`, 'gi'), keyword.toUpperCase());
  }
  for (const keyword of BREAK_BEFORE) {
    out = out.replace(new RegExp(`\\s+${keyword}\\b`, 'g'), `\n${keyword}`);
  }
  return out;
}

export function initConsole({ getDbId, getMask, toast, onStoreChange }) {
  const panel = $('sql-console');
  const body = $('console-body');
  const editor = $('sql-editor');
  const status = $('sql-status');
  const statusText = $('sql-status-text');
  const resultArea = $('sql-result');
  const collapseIcon = $('console-collapse-icon');

  const stored = getStored(KEYS.console, null);
  const consoleState = {
    height: stored && Number.isFinite(stored.height) ? stored.height : DEFAULT_HEIGHT,
    mode: stored && ['default', 'expanded', 'collapsed'].includes(stored.mode) ? stored.mode : 'default',
  };
  let last = null;

  function persist() {
    setStored(KEYS.console, { height: consoleState.height, mode: consoleState.mode });
  }

  function applyMode() {
    const expanded = consoleState.mode === 'expanded';
    const collapsed = consoleState.mode === 'collapsed';
    body.hidden = collapsed;
    let height;
    if (collapsed) height = COLLAPSED_HEIGHT;
    else if (expanded) height = Math.max(MIN_HEIGHT, Math.round(window.innerHeight * 0.62));
    else height = Math.max(MIN_HEIGHT, consoleState.height);
    panel.style.height = `${height}px`;
    collapseIcon.setAttribute('href', collapsed ? '#i-chevron-up' : '#i-chevron-down');
  }

  function setStatus(kind, text) {
    status.className = `status status-${kind}`;
    statusText.textContent = text;
  }

  function recordHistory(sql, ok) {
    const history = getStored(KEYS.history, []);
    const list = Array.isArray(history) ? history : [];
    list.unshift({ sql, ok: Boolean(ok), at: new Date().toISOString() });
    setStored(KEYS.history, list.slice(0, HISTORY_LIMIT));
    onStoreChange();
  }

  function drawResults() {
    resultArea.innerHTML = '';
    if (!last) return;
    const { response, tabular, index } = last;
    const results = response.results ?? [];
    const changes = results.reduce((sum, r) => sum + (r.changes ?? 0), 0);
    const ms = Math.round(results.reduce((sum, r) => sum + (r.elapsedMs ?? 0), 0) * 10) / 10;

    const summary = document.createElement('div');
    summary.className = 'summary';
    if (tabular.length === 0) {
      summary.textContent = `Query ran. ${changes} change${changes === 1 ? '' : 's'}.`;
    } else {
      summary.textContent = `${results.length} statement${results.length === 1 ? '' : 's'} · ${changes} changes · ${ms} ms`;
    }
    resultArea.append(summary);

    if (response.error) {
      const block = document.createElement('div');
      block.className = 'error-block';
      const stmt = document.createElement('div');
      stmt.textContent = response.error.statement;
      const message = document.createElement('div');
      message.textContent = response.error.message;
      block.append(stmt, message);
      resultArea.append(block);
    }
    if (tabular.length === 0) return;

    const result = tabular[index] ?? tabular[0];
    if (tabular.length > 1) {
      const select = document.createElement('select');
      tabular.forEach((item, i) => {
        const option = document.createElement('option');
        option.value = String(i);
        option.textContent = `Result ${i + 1} (${item.rows.length} row${item.rows.length === 1 ? '' : 's'})`;
        option.selected = i === index;
        select.append(option);
      });
      select.addEventListener('change', () => {
        last.index = Number(select.value);
        drawResults();
      });
      resultArea.append(select);
    }
    if (result.truncated) {
      const notice = document.createElement('div');
      notice.className = 'notice';
      notice.textContent = 'Result truncated to the first 5000 rows.';
      resultArea.append(notice);
    }
    const box = document.createElement('div');
    box.className = 'result-grid';
    resultArea.append(box);
    renderGrid(box, {
      columns: result.columns.map((name) => ({ name, type: '', pk: 0 })),
      rows: result.rows.map((row) => result.columns.map((name) => row[name])),
      keys: null,
      editable: false,
      editableBy: null,
      mask: getMask(),
    });
  }

  async function run() {
    const dbId = getDbId();
    if (!dbId) {
      toast('Open a database first', 'info');
      return;
    }
    const sql = editor.value;
    if (sql.trim() === '') {
      setStatus('warn', 'Query editor is empty');
      return;
    }
    if (needsConfirm(sql) && !confirm('This statement changes or removes data without a filter. Run it?')) return;
    let response;
    try {
      response = await api('POST', `/api/databases/${dbId}/query`, { sql });
    } catch (err) {
      recordHistory(sql, false);
      setStatus('err', err.message);
      return;
    }
    recordHistory(sql, !response.error);
    const results = response.results ?? [];
    const changes = results.reduce((sum, r) => sum + (r.changes ?? 0), 0);
    const ms = Math.round(results.reduce((sum, r) => sum + (r.elapsedMs ?? 0), 0) * 10) / 10;
    if (response.error) {
      setStatus('err', `${response.error.statement} — ${response.error.message}`);
    } else {
      setStatus('ok', `Success • ${results.length} statement${results.length === 1 ? '' : 's'} • ${changes} changes • ${ms} ms`);
    }
    const tabular = results.filter((r) => Array.isArray(r.columns) && r.columns.length > 0);
    last = { response, tabular, index: 0 };
    drawResults();
  }

  function saveQuery() {
    const sql = editor.value;
    if (sql.trim() === '') {
      toast('Editor is empty', 'info');
      return;
    }
    const name = prompt('Query name');
    if (name === null || name.trim() === '') return;
    const saved = getStored(KEYS.saved, []);
    const list = Array.isArray(saved) ? saved : [];
    list.push({ id: randomId(), name: name.trim(), sql });
    setStored(KEYS.saved, list);
    toast('Query saved', 'success');
    onStoreChange();
  }

  function toggleCollapse() {
    consoleState.mode = consoleState.mode === 'collapsed' ? 'default' : 'collapsed';
    persist();
    applyMode();
  }

  function expand() {
    consoleState.mode = 'expanded';
    applyMode();
    editor.focus();
  }

  function restore() {
    if (consoleState.mode !== 'expanded') return;
    consoleState.mode = 'default';
    applyMode();
  }

  function refresh() {
    applyMode();
  }

  function rerender() {
    if (last) drawResults();
  }

  // wiring
  $('console-run').addEventListener('click', () => {
    run().catch((err) => toast(err.message, 'error'));
  });
  editor.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      run().catch((err) => toast(err.message, 'error'));
    }
  });
  $('console-format').addEventListener('click', () => {
    editor.value = formatSql(editor.value);
    toast('SQL formatted', 'info');
  });
  $('console-clear').addEventListener('click', () => {
    editor.value = '';
    editor.focus();
  });
  $('console-save').addEventListener('click', saveQuery);
  $('console-collapse').addEventListener('click', toggleCollapse);

  // drag to resize
  let resizing = false;
  let dragHeight = consoleState.height;
  $('console-resize').addEventListener('mousedown', (event) => {
    event.preventDefault();
    resizing = true;
    document.body.style.cursor = 'row-resize';
  });
  window.addEventListener('mousemove', (event) => {
    if (!resizing) return;
    const max = Math.round(window.innerHeight * 0.75);
    dragHeight = Math.min(max, Math.max(MIN_HEIGHT, window.innerHeight - event.clientY));
    consoleState.mode = 'default';
    panel.style.height = `${dragHeight}px`;
    body.hidden = false;
  });
  window.addEventListener('mouseup', () => {
    if (!resizing) return;
    resizing = false;
    document.body.style.cursor = '';
    consoleState.height = dragHeight;
    persist();
    applyMode();
  });

  applyMode();

  return {
    focus: () => editor.focus(),
    getSql: () => editor.value,
    setSql: (text) => {
      editor.value = text;
    },
    expand,
    collapse: () => {
      consoleState.mode = 'collapsed';
      persist();
      applyMode();
    },
    toggle: toggleCollapse,
    isCollapsed: () => consoleState.mode === 'collapsed',
    restore,
    refresh,
    rerender,
    save: saveQuery,
  };
}
