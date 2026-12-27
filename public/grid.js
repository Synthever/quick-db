import { icon } from './icons.js';
import { isSensitiveColumn, maskValue, typeLabel } from './mask.js';

let activeMenu = null;
let menuListener = null;

function closeContextMenu() {
  if (activeMenu) {
    activeMenu.remove();
    activeMenu = null;
  }
  if (menuListener) {
    document.removeEventListener('mousedown', menuListener);
    menuListener = null;
  }
}

function showContextMenu(event, key, column, onSetNull) {
  closeContextMenu();
  const menu = document.createElement('div');
  menu.className = 'context-menu';
  const item = document.createElement('button');
  item.type = 'button';
  item.textContent = 'Set NULL';
  item.addEventListener('click', () => {
    closeContextMenu();
    onSetNull(key, column);
  });
  menu.append(item);
  document.body.append(menu);
  menu.style.left = `${event.clientX}px`;
  menu.style.top = `${event.clientY}px`;
  activeMenu = menu;
  menuListener = (ev) => {
    if (!menu.contains(ev.target)) closeContextMenu();
  };
  document.addEventListener('mousedown', menuListener);
}

function beginEdit(td, { value, key, column, onEdit }) {
  if (td.querySelector('input')) return;
  const input = document.createElement('input');
  input.className = 'cell-input';
  input.value = value === null ? '' : String(value);
  td.textContent = '';
  td.append(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    if (!commit) {
      td.textContent = value === null ? 'NULL' : String(value);
      return;
    }
    onEdit(key, column, input.value);
  };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      finish(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finish(false);
    }
  });
  input.addEventListener('blur', () => finish(true));
}

export function renderGrid(container, options) {
  const {
    columns,
    rows,
    keys,
    editable,
    sort = null,
    selected = null,
    hidden = null,
    mask = false,
    onSort,
    onEdit,
    onSetNull,
    onToggle,
  } = options;

  container.innerHTML = '';
  if (!columns || columns.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'grid-empty';
    empty.textContent = 'No columns to show.';
    container.append(empty);
    return;
  }

  const visible = columns.filter((column) => !(hidden && hidden.has(column.name)));
  const selectable = Array.isArray(keys);

  const table = document.createElement('table');
  table.className = 'grid';

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  const boxes = [];

  if (selectable) {
    const th = document.createElement('th');
    th.className = 'sel';
    const all = document.createElement('input');
    all.type = 'checkbox';
    all.title = 'Select all rows on this page';
    all.addEventListener('change', () => {
      for (const box of boxes) {
        if (box.checked !== all.checked) {
          box.checked = all.checked;
          box.dispatchEvent(new Event('change'));
        }
      }
    });
    th.append(all);
    headRow.append(th);
  }

  for (const column of visible) {
    const th = document.createElement('th');
    const inner = document.createElement('div');
    inner.className = 'th-inner';
    const name = document.createElement('span');
    name.textContent = column.name;
    inner.append(name);
    const badge = typeLabel(column.type);
    if (badge !== '') {
      const type = document.createElement('span');
      type.className = 'type-badge';
      type.textContent = badge;
      inner.append(type);
    }
    if (onSort) {
      const sorted = Boolean(sort && sort.column === column.name);
      if (sorted) th.classList.add('sorted');
      const arrow = icon(sorted ? (sort.dir === 'desc' ? 'arrow-down' : 'arrow-up') : 'arrow-up-down', 'icon sort-icon');
      inner.append(arrow);
      th.classList.add('sortable');
      th.title = 'Sort by this column';
      th.addEventListener('click', () => onSort(column.name));
    }
    if (column.pk) th.title = `${th.title ? `${th.title} — ` : ''}primary key`;
    th.append(inner);
    headRow.append(th);
  }
  thead.append(headRow);

  const tbody = document.createElement('tbody');
  rows.forEach((row, rowIndex) => {
    const tr = document.createElement('tr');
    const key = selectable ? keys[rowIndex] : null;
    if (selectable && selected && selected.has(key)) tr.classList.add('selected');
    if (selectable) {
      const td = document.createElement('td');
      td.className = 'sel';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = selected ? selected.has(key) : false;
      box.addEventListener('change', () => {
        tr.classList.toggle('selected', box.checked);
        if (onToggle) onToggle(key, box.checked);
      });
      boxes.push(box);
      td.append(box);
      tr.append(td);
    }
    for (const column of visible) {
      const index = columns.indexOf(column);
      const value = row[index];
      const td = document.createElement('td');
      td.tabIndex = 0;
      const blob = value !== null && typeof value === 'object' && Boolean(value.$blob);
      const masked = mask && !blob && value !== null && isSensitiveColumn(column.name);
      if (value === null) {
        td.className = 'null';
        td.textContent = 'NULL';
      } else if (blob) {
        td.className = 'blob';
        td.textContent = `[BLOB ${value.$blob.bytes}]`;
      } else if (masked) {
        td.className = 'masked';
        td.textContent = maskValue(value);
        td.title = 'Masked column — turn masking off to edit';
      } else if (typeof value === 'number') {
        td.className = 'num';
        td.textContent = String(value);
      } else {
        td.textContent = String(value);
      }
      if (editable && onEdit && !blob && !masked) {
        td.classList.add('editable');
        const startEdit = () => beginEdit(td, { value, key, column: column.name, onEdit });
        td.addEventListener('dblclick', startEdit);
        td.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            startEdit();
          }
        });
        if (onSetNull) {
          td.addEventListener('contextmenu', (event) => {
            event.preventDefault();
            showContextMenu(event, key, column.name, onSetNull);
          });
        }
      }
      tr.append(td);
    }
    tbody.append(tr);
  });

  table.append(thead, tbody);
  container.append(table);
}
