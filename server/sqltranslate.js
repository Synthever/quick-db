const SKIP_PATTERNS = [
  /^CREATE\s+DATABASE\b/i,
  /^USE\b/i,
  /^SET\b/i,
  /^LOCK\s+TABLES\b/i,
  /^UNLOCK\s+TABLES\b/i,
  /^CREATE\s+SEQUENCE\b/i,
  /^ALTER\s+SEQUENCE\b/i,
  /^ALTER\s+DATABASE\b/i,
  /^ALTER\s+TABLE\b[\s\S]*\bOWNER\s+TO\b/i,
  /^ALTER\s+TABLE\s+ONLY\b/i,
  /^OWNER\s+TO\b/i,
  /^COMMENT\s+ON\b/i,
  /^GRANT\b/i,
  /^REVOKE\b/i,
  /^SELECT\s+pg_catalog\.setval\b/i,
];

const NEXT_VAL_DEFAULT =
  /DEFAULT\s+nextval\s*\((?:[^()]|\([^()]*\))*\)(?:\s*::\s*[A-Za-z_][A-Za-z0-9_.]*)?/gi;

const CAST =
  /::\s*[A-Za-z_][A-Za-z0-9_]*(?:\s+(?:varying|precision|with|without|time|zone))*(?:\s*\(\s*\d+\s*(?:,\s*\d+\s*)?\))?(?:\s*\[\])?/gi;

export function translateStatement(text) {
  const cleaned = stripComments(text).trim();
  if (cleaned === '') return { text: '', skip: true };
  if (SKIP_PATTERNS.some((re) => re.test(cleaned))) return { text: '', skip: true };

  const withoutSeqDefaults = cleaned.replace(NEXT_VAL_DEFAULT, ' ');
  const parts = tokenize(withoutSeqDefaults);
  let statement = parts.map((part) => (part.code ? rewriteCode(part.text) : part.text)).join('').trim();
  if (statement === '') return { text: '', skip: true };
  if (/^CREATE\s+TABLE\b/i.test(statement)) statement = rewriteCreateTable(statement);
  return { text: statement, skip: false };
}

function stripComments(sql) {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const end = quotedEnd(sql, i);
    if (end !== -1) {
      out += sql.slice(i, end);
      i = end;
      continue;
    }
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

// Index just past a quoted region ('..', "..", `..`, [..]) starting at i, or -1 when sql[i] is not a quote.
function quotedEnd(sql, i) {
  const ch = sql[i];
  if (ch === "'" || ch === '"' || ch === '`') {
    let j = i + 1;
    while (j < sql.length) {
      if (sql[j] === ch) {
        if (sql[j + 1] === ch) {
          j += 2;
          continue;
        }
        return j + 1;
      }
      j++;
    }
    return sql.length;
  }
  if (ch === '[') {
    const close = sql.indexOf(']', i + 1);
    return close === -1 ? sql.length : close + 1;
  }
  return -1;
}

// Splits a statement into code parts and literal parts (single-quoted strings and quoted identifiers).
// Backtick identifiers become double-quoted; PostgreSQL E'..' strings become plain '..'.
function tokenize(sql) {
  const parts = [];
  let code = '';
  const flushCode = () => {
    if (code !== '') {
      parts.push({ code: true, text: code });
      code = '';
    }
  };

  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];

    if ((ch === 'E' || ch === 'e') && sql[i + 1] === "'") {
      flushCode();
      let literal = "'";
      i += 2;
      while (i < sql.length) {
        const c = sql[i];
        if (c === '\\' && i + 1 < sql.length) {
          const escaped = sql[i + 1];
          literal += escaped === "'" ? "''" : escaped === '\\' ? '\\' : `\\${escaped}`;
          i += 2;
          continue;
        }
        literal += c;
        i++;
        if (c === "'") {
          if (sql[i] === "'") {
            literal += "'";
            i++;
          } else {
            break;
          }
        }
      }
      parts.push({ code: false, text: literal });
      continue;
    }

    if (ch === "'") {
      const end = quotedEnd(sql, i);
      flushCode();
      parts.push({ code: false, text: sql.slice(i, end) });
      i = end;
      continue;
    }

    if (ch === '"' || ch === '`') {
      const end = quotedEnd(sql, i);
      const inner = sql.slice(i + 1, Math.max(i + 1, end - 1));
      flushCode();
      parts.push({ code: false, text: `"${inner.replace(/"/g, '""')}"` });
      i = end;
      continue;
    }

    if (ch === '[') {
      const end = quotedEnd(sql, i);
      flushCode();
      parts.push({ code: false, text: sql.slice(i, end) });
      i = end;
      continue;
    }

    code += ch;
    i++;
  }
  flushCode();
  return parts;
}

function rewriteCode(text) {
  let out = text;
  out = out.replace(/\bpublic\./gi, '');
  out = out.replace(/\b(?:big|small)?serial\b/gi, 'INTEGER');
  out = out.replace(CAST, '');
  return out.replace(/\s+/g, ' ');
}

function findOpenParen(sql) {
  let i = 0;
  while (i < sql.length) {
    const end = quotedEnd(sql, i);
    if (end !== -1) {
      i = end;
      continue;
    }
    if (sql[i] === '(') return i;
    i++;
  }
  return -1;
}

function findMatchingParen(sql, open) {
  let depth = 0;
  let i = open;
  while (i < sql.length) {
    const end = quotedEnd(sql, i);
    if (end !== -1) {
      i = end;
      continue;
    }
    if (sql[i] === '(') depth++;
    if (sql[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

function splitTopLevel(sql, separator) {
  const items = [];
  let depth = 0;
  let start = 0;
  let i = 0;
  while (i < sql.length) {
    const end = quotedEnd(sql, i);
    if (end !== -1) {
      i = end;
      continue;
    }
    const ch = sql[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === separator && depth === 0) {
      items.push(sql.slice(start, i));
      start = i + 1;
    }
    i++;
  }
  items.push(sql.slice(start));
  return items;
}

function firstToken(text) {
  const match = text.trim().match(/^("[^"]*"|\[[^\]]*\]|\S+)/);
  return match ? match[1] : '';
}

function unquote(token) {
  if (token.startsWith('"') && token.endsWith('"')) return token.slice(1, -1).replace(/""/g, '"');
  if (token.startsWith('[') && token.endsWith(']')) return token.slice(1, -1);
  return token;
}

function pkColumns(item) {
  const match = item.match(/^PRIMARY\s+KEY\s*\(([^)]*)\)/i);
  if (!match) return [];
  return match[1].split(',').map((part) => unquote(part.trim()));
}

function tidy(text) {
  let out = '';
  let pendingSpace = false;
  let i = 0;
  while (i < text.length) {
    const end = quotedEnd(text, i);
    if (end !== -1) {
      if (pendingSpace && out !== '') out += ' ';
      pendingSpace = false;
      out += text.slice(i, end);
      i = end;
      continue;
    }
    const ch = text[i];
    if (/\s/.test(ch)) {
      pendingSpace = true;
    } else {
      if (pendingSpace && out !== '') out += ' ';
      pendingSpace = false;
      out += ch;
    }
    i++;
  }
  return out;
}

function rewriteColumn(item) {
  const name = firstToken(item);
  const cleanName = unquote(name);
  const isAuto = /\bAUTO_INCREMENT\b/i.test(item);
  const isIdentity = /^GENERATED\s+(?:ALWAYS\s+|BY\s+DEFAULT\s+)?AS\s+IDENTITY\b/i.test(item);
  if (isAuto) {
    const hasNotNull = /\bNOT\s+NULL\b/i.test(item.slice(name.length));
    return { text: `${name} INTEGER${hasNotNull ? ' NOT NULL' : ''} PRIMARY KEY AUTOINCREMENT`, name: cleanName, auto: true };
  }
  if (isIdentity) {
    const hasNotNull = /\bNOT\s+NULL\b/i.test(item.slice(name.length));
    return { text: `${name} INTEGER${hasNotNull ? ' NOT NULL' : ''} PRIMARY KEY AUTOINCREMENT`, name: cleanName, auto: true };
  }
  let text = item;
  text = text.replace(/\b(UNSIGNED|ZEROFILL)\b/gi, ' ');
  text = text.replace(/\bCOLLATE\s+(?:"[^"]*"|[^\s,]+)/gi, ' ');
  text = text.replace(/\bCHARACTER\s+SET\s+(?:"[^"]*"|[^\s,]+)/gi, ' ');
  text = text.replace(/\bCOMMENT\s+'(?:[^']|'')*'/gi, ' ');
  text = text.replace(/\b(TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT)\s*\(\s*\d+\s*\)/gi, '$1');
  return { text: tidy(text), name: cleanName, auto: false };
}

function rewriteCreateTable(sql) {
  const open = findOpenParen(sql);
  if (open === -1) return sql;
  const close = findMatchingParen(sql, open);
  if (close === -1) return sql;
  const head = sql.slice(0, open);
  const items = splitTopLevel(sql.slice(open + 1, close), ',')
    .map((item) => item.trim())
    .filter((item) => item !== '');

  let autoColumn = null;
  for (const item of items) {
    const upper = item.toUpperCase();
    if (/^(PRIMARY\s+KEY|UNIQUE|CONSTRAINT|FOREIGN|KEY|INDEX|FULLTEXT|SPATIAL|CHECK)\b/.test(upper)) continue;
    if (/\bAUTO_INCREMENT\b/i.test(item)) autoColumn = unquote(firstToken(item));
  }

  const out = [];
  for (const item of items) {
    const upper = item.toUpperCase();
    if (/^PRIMARY\s+KEY\b/.test(upper)) {
      const cols = pkColumns(item);
      if (autoColumn && cols.length === 1 && cols[0].toLowerCase() === autoColumn.toLowerCase()) continue;
      out.push(item);
      continue;
    }
    const unique = item.match(/^UNIQUE\s+(?:KEY|INDEX)\s+("[^"]*"|\S+)\s*(\([\s\S]*\))/i);
    if (unique) {
      out.push(`CONSTRAINT ${unique[1]} UNIQUE ${unique[2]}`);
      continue;
    }
    if (/^CONSTRAINT\s+\S+\s+FOREIGN\s+KEY\b/.test(upper)) continue;
    if (/^FOREIGN\s+KEY\b/.test(upper)) continue;
    if (/^(FULLTEXT|SPATIAL)\s+(?:KEY|INDEX)\b/.test(upper)) continue;
    if (/^(KEY|INDEX)\b/.test(upper)) continue;
    out.push(rewriteColumn(item).text);
  }

  return `${head}(${out.join(', ')})`;
}
