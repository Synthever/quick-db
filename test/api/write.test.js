import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startTestServer, makeSqliteFixture } from '../helpers.js';

const SQL = `
CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, note TEXT, age INTEGER);
INSERT INTO users (name, note, age) VALUES ('Rey', 'hi', 30), ('Ana', NULL, 25), ('Budi', '', 40);
CREATE TABLE t_wr (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID;
INSERT INTO t_wr VALUES ('a', 'one'), ('b', 'two');
CREATE VIEW v_users AS SELECT name FROM users;
CREATE TABLE t_ro (a TEXT);
INSERT INTO t_ro VALUES ('x');
`;

async function openFixture(s, name = 'users.db') {
  const p = makeSqliteFixture(s.dataDir, name, SQL);
  const res = await s.request('POST', '/api/open', { path: p });
  return { p, id: res.body.id, base: `/api/databases/${res.body.id}/tables` };
}

function backupsOf(dataDir) {
  const dir = readdirSync(join(dataDir, 'backups'), { recursive: true }).filter((f) => String(f).endsWith('.bak.db'));
  return dir;
}

test('patch cell, keep empty string and NULL apart, persist to disk', async () => {
  const s = await startTestServer();
  try {
    const { p, base } = await openFixture(s);
    let res = await s.request('PATCH', `${base}/users/rows/${encodeURIComponent('rowid:1')}`, { changes: { name: 'Rey 2' } });
    assert.equal(res.status, 200);
    res = await s.request('PATCH', `${base}/users/rows/${encodeURIComponent('rowid:2')}`, { changes: { note: '' } });
    res = await s.request('PATCH', `${base}/users/rows/${encodeURIComponent('rowid:3')}`, { changes: { note: null } });
    const rows = (await s.request('GET', `${base}/users/rows`)).body.rows;
    assert.equal(rows[0][1], 'Rey 2');
    assert.equal(rows[1][2], '');
    assert.equal(rows[2][2], null);
    const check = new DatabaseSync(p);
    assert.equal(check.prepare('SELECT name FROM users WHERE id = 1').get().name, 'Rey 2');
    check.close();
    assert.equal(backupsOf(s.dataDir).length, 1);
    await s.request('PATCH', `${base}/users/rows/${encodeURIComponent('rowid:1')}`, { changes: { age: 31 } });
    assert.equal(backupsOf(s.dataDir).length, 1);
  } finally { await s.close(); }
});

test('pk table patch, missing row, bad column, read-only view', async () => {
  const s = await startTestServer();
  try {
    const { base } = await openFixture(s);
    const pkKey = encodeURIComponent('pk:' + encodeURIComponent(JSON.stringify(['a'])));
    const ok = await s.request('PATCH', `${base}/t_wr/rows/${pkKey}`, { changes: { v: 'ONE' } });
    assert.equal(ok.status, 200);
    const rows = (await s.request('GET', `${base}/t_wr/rows`)).body.rows;
    assert.equal(rows[0][1], 'ONE');
    const gone = await s.request('PATCH', `${base}/users/rows/${encodeURIComponent('rowid:999')}`, { changes: { name: 'x' } });
    assert.equal(gone.status, 404);
    assert.equal(gone.body.error.code, 'ROW_NOT_FOUND');
    const badCol = await s.request('PATCH', `${base}/users/rows/${encodeURIComponent('rowid:1')}`, { changes: { nope: 'x' } });
    assert.equal(badCol.status, 400);
    assert.equal(badCol.body.error.code, 'BAD_COLUMN');
    const view = await s.request('PATCH', `${base}/v_users/rows/${encodeURIComponent('rowid:1')}`, { changes: { name: 'x' } });
    assert.equal(view.status, 400);
    assert.equal(view.body.error.code, 'TABLE_READ_ONLY');
  } finally { await s.close(); }
});

test('insert and delete rows', async () => {
  const s = await startTestServer();
  try {
    const { base } = await openFixture(s);
    const ins = await s.request('POST', `${base}/users/rows`, { values: { name: 'Cici', age: 22 } });
    assert.equal(ins.status, 200);
    assert.match(ins.body.key, /^rowid:\d+$/);
    const insPk = await s.request('POST', `${base}/t_wr/rows`, { values: { k: 'c', v: 'three' } });
    assert.equal(insPk.body.key, 'pk:' + encodeURIComponent(JSON.stringify(['c'])));
    const missingPk = await s.request('POST', `${base}/t_wr/rows`, { values: { v: 'three' } });
    assert.equal(missingPk.status, 400);
    assert.equal(missingPk.body.error.code, 'BAD_KEY');
    const del = await s.request('POST', `${base}/users/rows/delete`, { keys: ['rowid:1', 'rowid:2'] });
    assert.equal(del.status, 200);
    assert.equal(del.body.deleted, 2);
    const total = (await s.request('GET', `${base}/users/rows`)).body.total;
    assert.equal(total, 2);
    const ro = await s.request('POST', `${base}/t_ro/rows/delete`, { keys: ['rowid:1'] });
    assert.equal(ro.status, 200);
  } finally { await s.close(); }
});

test('backup of a WAL-mode file holds pre-edit data', async () => {
  const s = await startTestServer();
  try {
    const p = join(s.dataDir, 'wal.db');
    const db = new DatabaseSync(p);
    db.exec('PRAGMA journal_mode=WAL; CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT); INSERT INTO t (v) VALUES (\'old\');');
    db.close();
    const { id } = (await s.request('POST', '/api/open', { path: p })).body;
    const base = `/api/databases/${id}/tables`;
    await s.request('PATCH', `${base}/t/rows/${encodeURIComponent('rowid:1')}`, { changes: { v: 'new' } });
    const [rel] = backupsOf(s.dataDir);
    const bak = new DatabaseSync(join(s.dataDir, 'backups', rel));
    assert.equal(bak.prepare('SELECT v FROM t WHERE id = 1').get().v, 'old');
    bak.close();
  } finally { await s.close(); }
});
