import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { normalizeHeaders, inferColumnType, sanitizeTableName } from '../../server/importer/common.js';
import { importCsv } from '../../server/importer/csv.js';

test('headers: blank and duplicate names become cN', () => {
  assert.deepEqual(normalizeHeaders([' name ', '', 'name', 'age']), ['name', 'c2', 'c3', 'age']);
});

test('type inference', () => {
  assert.equal(inferColumnType(['1', '2', '30']), 'INTEGER');
  assert.equal(inferColumnType(['1', '2.5']), 'REAL');
  assert.equal(inferColumnType(['1', 'abc']), 'TEXT');
  assert.equal(inferColumnType([null, '']), 'TEXT');
  assert.equal(inferColumnType([1, 2]), 'INTEGER');
});

test('table name sanitizing', () => {
  assert.equal(sanitizeTableName('my data (1)'), 'my_data__1_');
  assert.equal(sanitizeTableName('2024'), 't_2024');
  assert.equal(sanitizeTableName(''), 't_data');
});

test('importCsv streams rows, quotes, blanks and types', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'quick-db-csv-'));
  const p = join(dir, 'people.csv');
  writeFileSync(p, 'name,age,score\nRey,30,1.5\n"Lee, A",,2\nbad,abc,3\n');
  const db = new DatabaseSync(':memory:');
  const res = await importCsv({ filePath: p, conn: db, tableName: 'people' });
  assert.equal(res.table, 'people');
  assert.equal(res.okCount, 3);
  const cols = db.prepare('SELECT * FROM pragma_table_info(?)').all('people').map((c) => [c.name, c.type]);
  assert.deepEqual(cols, [['name', 'TEXT'], ['age', 'TEXT'], ['score', 'REAL']]);
  const rows = db.prepare('SELECT name, age, score FROM people ORDER BY rowid').all();
  assert.equal(rows[1].name, 'Lee, A');
  assert.equal(rows[1].age, null);
  assert.equal(rows[0].score, 1.5);
  db.close();
});
