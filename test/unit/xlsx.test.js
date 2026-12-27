import { mkdtempSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import exceljs from 'exceljs';
import { importXlsx } from '../../server/importer/xlsx.js';

const { Workbook } = exceljs;

test('imports the first sheet with types, dates and booleans', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'quick-db-xlsx-'));
  const p = join(dir, 'sheet.xlsx');
  const wb = new Workbook();
  const ws = wb.addWorksheet('data');
  ws.addRow(['name', 'qty', 'when', 'ok']);
  ws.addRow(['Rey', 3, new Date('2026-01-02T00:00:00.000Z'), true]);
  ws.addRow(['Ana', 4.5, null, false]);
  await wb.xlsx.writeFile(p);
  const db = new DatabaseSync(':memory:');
  const res = await importXlsx({ filePath: p, conn: db, tableName: 'sheet' });
  assert.equal(res.okCount, 2);
  assert.deepEqual(db.prepare('SELECT * FROM pragma_table_info(?)').all('sheet').map((c) => [c.name, c.type]),
    [['name', 'TEXT'], ['qty', 'REAL'], ['when', 'TEXT'], ['ok', 'INTEGER']]);
  const rows = db.prepare('SELECT * FROM sheet ORDER BY rowid').all();
  assert.equal(rows[0].when, '2026-01-02T00:00:00.000Z');
  assert.equal(rows[0].ok, 1);
  assert.equal(rows[1].qty, 4.5);
  db.close();
});
