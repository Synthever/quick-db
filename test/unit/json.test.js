import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { importJson } from '../../server/importer/json.js';

const dir = mkdtempSync(join(tmpdir(), 'quick-db-json-'));
const w = (name, data) => { const p = join(dir, name); writeFileSync(p, data); return p; };

test('json array: key union, nested values as text, booleans as 1/0', async () => {
  const p = w('a.json', JSON.stringify([
    { id: 1, name: 'Rey', tags: ['a', 'b'], meta: { x: 1 }, active: true },
    { id: 2, extra: 'yes' },
  ]));
  const db = new DatabaseSync(':memory:');
  const res = await importJson({ filePath: p, conn: db, tableName: 'a' });
  assert.equal(res.okCount, 2);
  const cols = db.prepare('SELECT * FROM pragma_table_info(?)').all('a').map((c) => c.name);
  assert.deepEqual(cols, ['id', 'name', 'tags', 'meta', 'active', 'extra']);
  const rows = db.prepare('SELECT * FROM a ORDER BY id').all();
  assert.equal(rows[0].tags, '["a","b"]');
  assert.equal(rows[0].meta, '{"x":1}');
  assert.equal(rows[0].active, 1);
  assert.equal(rows[1].name, null);
  db.close();
});

test('jsonl streams two passes and reads a root object as one row', async () => {
  const db = new DatabaseSync(':memory:');
  const jsonl = w('b.ndjson', '{"id":1,"v":"a"}\n{"id":2,"v":"b","x":2.5}\n');
  const r1 = await importJson({ filePath: jsonl, ndjson: true, conn: db, tableName: 'b' });
  assert.equal(r1.okCount, 2);
  assert.deepEqual(db.prepare('SELECT * FROM pragma_table_info(?)').all('b').map((c) => c.name), ['id', 'v', 'x']);
  const root = w('c.json', JSON.stringify({ name: 'solo' }));
  const r2 = await importJson({ filePath: root, conn: db, tableName: 'c' });
  assert.equal(r2.okCount, 1);
  db.close();
});

test('over the size limit is refused with 413', async () => {
  const p = w('big.json', '[' + '{"a":1},'.repeat(100) + '{}]');
  const db = new DatabaseSync(':memory:');
  await assert.rejects(() => importJson({ filePath: p, conn: db, tableName: 'big', maxBytes: 50 }), (e) => e.status === 413 && e.code === 'TOO_LARGE');
  db.close();
});
