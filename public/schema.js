const $ = (id) => document.getElementById(id);

const KEYWORD_RE = /\b(CREATE|TABLE|VIEW|TRIGGER|INDEX|PRIMARY|KEY|NOT|NULL|DEFAULT|UNIQUE|REFERENCES|CHECK|AUTOINCREMENT|CONSTRAINT|VIRTUAL|TEMP|TEMPORARY|INTEGER|TEXT|REAL|BLOB|NUMERIC)\b/;
const TOKEN_RE = /("(?:[^"]|"")*")|('(?:[^']|'')*')|([A-Za-z_][A-Za-z0-9_]*)/g;

function highlightDdl(ddl) {
  const fragment = document.createDocumentFragment();
  let lastIndex = 0;
  let match;
  TOKEN_RE.lastIndex = 0;
  while ((match = TOKEN_RE.exec(ddl)) !== null) {
    if (match.index > lastIndex) fragment.append(document.createTextNode(ddl.slice(lastIndex, match.index)));
    const token = match[0];
    const span = document.createElement('span');
    if (match[1]) {
      span.className = 'ident';
    } else if (match[2]) {
      span.className = 'str';
    } else if (KEYWORD_RE.test(token)) {
      span.className = 'kw';
    }
    span.textContent = token;
    fragment.append(span);
    lastIndex = match.index + token.length;
  }
  if (lastIndex < ddl.length) fragment.append(document.createTextNode(ddl.slice(lastIndex)));
  return fragment;
}

export function clearSchema() {
  $('schema-title').textContent = 'Table Schema';
  $('schema-cols-body').innerHTML = '';
  $('schema-indexes-wrap').hidden = true;
  $('schema-triggers-wrap').hidden = true;
  $('schema-ddl').textContent = 'Select a table to see its schema.';
}

export function renderSchema(schema) {
  $('schema-title').textContent = `Table Schema: ${schema.name}`;

  const body = $('schema-cols-body');
  body.innerHTML = '';
  schema.columns.forEach((column, index) => {
    const tr = document.createElement('tr');
    const cells = [];
    const indexCell = document.createElement('td');
    indexCell.className = 'dim';
    indexCell.textContent = String(index);
    cells.push(indexCell);

    const nameCell = document.createElement('td');
    nameCell.className = 'strong';
    nameCell.textContent = column.name;
    cells.push(nameCell);

    const typeCell = document.createElement('td');
    if (column.type === '') {
      typeCell.className = 'dim';
      typeCell.textContent = '—';
    } else {
      const pill = document.createElement('span');
      pill.className = 'type-pill';
      pill.textContent = column.type;
      typeCell.append(pill);
    }
    cells.push(typeCell);

    const nullCell = document.createElement('td');
    nullCell.className = 'dim';
    nullCell.textContent = column.notnull ? 'NO' : 'YES';
    cells.push(nullCell);

    const defaultCell = document.createElement('td');
    if (column.defaultValue === null) {
      defaultCell.className = 'dim';
      defaultCell.textContent = 'NULL';
    } else {
      defaultCell.textContent = column.defaultValue;
    }
    cells.push(defaultCell);

    tr.append(...cells);
    body.append(tr);
  });

  const indexesWrap = $('schema-indexes-wrap');
  const indexesList = $('schema-indexes-list');
  indexesList.innerHTML = '';
  indexesWrap.hidden = schema.indexes.length === 0;
  for (const index of schema.indexes) {
    const li = document.createElement('li');
    li.textContent = `${index.name} (${index.columns.join(', ')})`;
    indexesList.append(li);
  }

  const triggersWrap = $('schema-triggers-wrap');
  const triggersList = $('schema-triggers-list');
  triggersList.innerHTML = '';
  triggersWrap.hidden = schema.triggers.length === 0;
  for (const trigger of schema.triggers) {
    const li = document.createElement('li');
    li.textContent = trigger.name;
    triggersList.append(li);
  }

  const ddlBlock = $('schema-ddl');
  ddlBlock.innerHTML = '';
  if (schema.ddl) {
    ddlBlock.append(highlightDdl(schema.ddl));
  } else {
    ddlBlock.textContent = 'No DDL for this object.';
  }
}
