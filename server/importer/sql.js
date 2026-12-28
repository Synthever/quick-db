import { readFileSync } from 'node:fs';
import { splitStatements } from '../sqlsplit.js';
import { translateStatement } from '../sqltranslate.js';

export function importSql({ filePath, conn }) {
  const statements = splitStatements(readFileSync(filePath, 'utf8'));
  const failed = [];
  let okCount = 0;
  conn.exec('BEGIN');
  for (let i = 0; i < statements.length; i++) {
    const translated = translateStatement(statements[i].text);
    if (translated.skip) continue;
    try {
      conn.exec(translated.text);
      okCount++;
    } catch (err) {
      failed.push({ index: i + 1, statement: translated.text.slice(0, 120), message: err.message });
    }
  }
  conn.exec(okCount === 0 ? 'ROLLBACK' : 'COMMIT');
  return { okCount, failed };
}
