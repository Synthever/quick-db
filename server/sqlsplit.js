const TRIGGER_START = /^\s*CREATE\s+(?:TEMP\s+|TEMPORARY\s+)?TRIGGER\b/i;
const END_TAIL = /\bEND$/i;

export function splitStatements(sql) {
  const statements = [];
  let buf = '';
  let startLine = null;
  let line = 1;
  let i = 0;
  const n = sql.length;

  const flush = () => {
    const text = buf.trim();
    if (text !== '' && startLine !== null) statements.push({ text, line: startLine });
    buf = '';
    startLine = null;
  };

  const push = (ch) => {
    if (startLine === null && !/\s/.test(ch)) startLine = line;
    buf += ch;
  };

  while (i < n) {
    const ch = sql[i];

    if (ch === '-' && sql[i + 1] === '-') {
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }

    if (ch === '/' && sql[i + 1] === '*') {
      i += 2;
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) {
        if (sql[i] === '\n') line++;
        i++;
      }
      i += 2;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      push(ch);
      i++;
      while (i < n) {
        const c = sql[i];
        push(c);
        i++;
        if (c === ch) {
          if (sql[i] === ch) {
            push(sql[i]);
            i++;
          } else {
            break;
          }
        } else if (c === '\n') {
          line++;
        }
      }
      continue;
    }

    if (ch === '[') {
      push(ch);
      i++;
      while (i < n && sql[i] !== ']') {
        push(sql[i]);
        if (sql[i] === '\n') line++;
        i++;
      }
      if (i < n) {
        push(']');
        i++;
      }
      continue;
    }

    if (ch === ';') {
      const text = buf.trim();
      if (TRIGGER_START.test(text) && !END_TAIL.test(text)) push(';');
      else flush();
      i++;
      continue;
    }

    push(ch);
    if (ch === '\n') line++;
    i++;
  }

  flush();
  return statements;
}
