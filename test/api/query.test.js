import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { startTestServer, makeSqliteFixture } from '../helpers.js';

const SQL = `CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT); INSERT INTO t (v) VALUES ('a'), ('b');`;

async function setup(s) {
  const p = makeSqliteFixture(s.dataDir, 'q.db', SQL);
  const { id } = (await s.request('POST', '/api/open', { path: p })).body;
  return `/api/databases/${id}/query`;
}

test('single select returns columns and rows', async () => {
  const s = await startTestServer();
  try {
    const q = await setup(s);
    const res = await s.request('POST', q, { sql: 'SELECT 1 AS a, NULL AS b' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.results[0].columns, ['a', 'b']);
    assert.deepEqual(res.body.results[0].rows, [{ a: 1, b: null }]);
    assert.equal(res.body.error, undefined);
  } finally { await s.close(); }
});

test('multiple statements run in order with changes counted', async () => {
  const s = await startTestServer();
  try {
    const q = await setup(s);
    const res = await s.request('POST', q, { sql: 'CREATE TABLE x (a); INSERT INTO x VALUES (1); SELECT * FROM x' });
    assert.equal(res.body.results.length, 3);
    assert.equal(res.body.results[1].changes, 1);
    assert.deepEqual(res.body.results[2].rows, [{ a: 1 }]);
    assert.equal(typeof res.body.results[0].elapsedMs, 'number');
  } finally { await s.close(); }
});

test('a failure stops the run and reports the statement', async () => {
  const s = await startTestServer();
  try {
    const q = await setup(s);
    const res = await s.request('POST', q, { sql: 'SELECT * FROM nope; SELECT 1' });
    assert.equal(res.body.error.index, 0);
    assert.equal(res.body.error.statement, 'SELECT * FROM nope');
    assert.match(res.body.error.message, /no such table/);
    assert.equal(res.body.results.length, 0);
  } finally { await s.close(); }
});

test('result is capped at 5000 rows', async () => {
  const s = await startTestServer();
  try {
    const q = await setup(s);
    const res = await s.request('POST', q, {
      sql: 'WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c WHERE n < 6000) SELECT n FROM c',
    });
    assert.equal(res.body.results[0].rows.length, 5000);
    assert.equal(res.body.results[0].truncated, true);
  } finally { await s.close(); }
});

test('BEGIN and ROLLBACK work, and a write query makes a backup', async () => {
  const s = await startTestServer();
  try {
    const q = await setup(s);
    const res = await s.request('POST', q, { sql: 'BEGIN; DELETE FROM t; ROLLBACK; SELECT COUNT(*) AS n FROM t' });
    assert.deepEqual(res.body.results[3].rows, [{ n: 2 }]);
    const baks = readdirSync(join(s.dataDir, 'backups'), { recursive: true }).filter((f) => String(f).endsWith('.bak.db'));
    assert.equal(baks.length, 1);
  } finally { await s.close(); }
});

test('empty sql is rejected', async () => {
  const s = await startTestServer();
  try {
    const q = await setup(s);
    const res = await s.request('POST', q, { sql: '  -- nothing\n' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'EMPTY_QUERY');
  } finally { await s.close(); }
});
