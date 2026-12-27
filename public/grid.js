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
  item.textContent = `Set NULL`;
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

function cellText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object' && value.$blob) return '';
  return String(value);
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

export function renderGrid(
  container,
  { columns, rows, keys, editable, editableBy, sort = null, selected = null, onSort, onEdit, onSetNull, onToggle },
) {
  container.innerHTML = '';
  const table = document.createElement('table');
  table.className = 'grid';

  const selectable = Array.isArray(keys);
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

  for (const column of columns) {
    const th = document.createElement('th');
    const label = document.createElement('span');
    label.textContent = column.name;
    th.append(label);
    if (column.pk) th.title = 'primary key';
    if (sort && sort.column === column.name) {
      const arrow = document.createElement('span');
      arrow.className = 'arrow';
      arrow.textContent = sort.dir === 'desc' ? ' ↓' : ' ↑';
      th.append(arrow);
    }
    if (onSort) {
      th.classList.add('sortable');
      th.addEventListener('click', () => onSort(column.name));
    }
    headRow.append(th);
  }
  thead.append(headRow);

  const tbody = document.createElement('tbody');
  rows.forEach((row, rowIndex) => {
    const tr = document.createElement('tr');
    const key = selectable ? keys[rowIndex] : null;
    if (selectable) {
      const td = document.createElement('td');
      td.className = 'sel';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = selected ? selected.has(key) : false;
      box.addEventListener('change', () => {
        if (onToggle) onToggle(key, box.checked);
      });
      boxes.push(box);
      td.append(box);
      tr.append(td);
    }
    columns.forEach((column, columnIndex) => {
      const value = row[columnIndex];
      const td = document.createElement('td');
      td.tabIndex = 0;
      const isBlob = value !== null && typeof value === 'object' && Boolean(value.$blob);
      if (value === null) {
        td.className = 'null';
        td.textContent = 'NULL';
      } else if (isBlob) {
        td.className = 'blob';
        td.textContent = `[BLOB ${value.$blob.bytes}]`;
      } else if (typeof value === 'number') {
        td.className = 'num';
        td.textContent = String(value);
      } else {
        td.textContent = String(value);
      }
      if (editable && onEdit && !isBlob) {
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
    });
    tbody.append(tr);
  });

  table.append(thead, tbody);
  container.append(table);
  if (editableBy === 'pk') table.title = 'rows are keyed by primary key';
}

export { cellText };
