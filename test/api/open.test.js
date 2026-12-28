import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startTestServer, makeSqliteFixture } from '../helpers.js';

const SQL = `
CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT);
INSERT INTO users (name) VALUES ('Rey'), ('Ana'), ('Budi');
CREATE VIEW v_users AS SELECT name FROM users;
CREATE TABLE t_nopk (a TEXT, b INTEGER);
INSERT INTO t_nopk VALUES ('x', 1);
CREATE TABLE t_wr (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID;
INSERT INTO t_wr VALUES ('a', 'b');
`;

test('open a sqlite file, list tables and identities', async () => {
  const s = await startTestServer();
  try {
    const p = makeSqliteFixture(s.dataDir, 'users.db', SQL);
    const open = await s.request('POST', '/api/open', { path: p });
    assert.equal(open.status, 200);
    assert.equal(open.body.kind, 'direct');
    assert.equal(open.body.sourceKind, 'sqlite');
    assert.equal(open.body.tableCount, 4);
    const tables = await s.request('GET', `/api/databases/${open.body.id}/tables`);
    const by = Object.fromEntries(tables.body.map((t) => [t.name, t]));
    assert.equal(by.users.rows, 3);
    assert.equal(by.users.editableBy, 'rowid');
    assert.equal(by.v_users.editable, false);
    assert.equal(by.t_nopk.editableBy, 'rowid');
    assert.equal(by.t_wr.editableBy, 'pk');
    const list = await s.request('GET', '/api/databases');
    assert.equal(list.body.length, 1);
    assert.equal(list.body[0].kind, 'direct');
    assert.equal((await s.request('DELETE', `/api/databases/${open.body.id}`)).status, 200);
    assert.equal((await s.request('GET', '/api/databases')).body.length, 0);
  } finally { await s.close(); }
});

test('reject unsupported, non-sqlite .db, and missing files', async () => {
  const s = await startTestServer();
  try {
    const txt = join(s.dataDir, 'note.txt');
    writeFileSync(txt, 'hello');
    const unsupported = await s.request('POST', '/api/open', { path: txt });
    assert.equal(unsupported.status, 415);
    assert.equal(unsupported.body.error.code, 'UNSUPPORTED');
    const dbTxt = join(s.dataDir, 'notes.db');
    writeFileSync(dbTxt, 'hello');
    const notSqlite = await s.request('POST', '/api/open', { path: dbTxt });
    assert.equal(notSqlite.status, 415);
    assert.equal(notSqlite.body.error.code, 'NOT_SQLITE');
    assert.equal(notSqlite.body.error.message, 'not a SQLite database');
    const missing = await s.request('POST', '/api/open', { path: join(s.dataDir, 'nope.sqlite') });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'FILE_NOT_FOUND');
  } finally { await s.close(); }
});

test('files listing shows directories first with kinds', async () => {
  const s = await startTestServer();
  try {
    makeSqliteFixture(s.dataDir, 'users.db', SQL);
    writeFileSync(join(s.dataDir, 'data.csv'), 'a\n1\n');
    mkdirSync(join(s.dataDir, 'zzz_dir'));
    const res = await s.request('GET', `/api/files?dir=${encodeURIComponent(s.dataDir)}`);
    assert.equal(res.status, 200);
    const entries = res.body.entries;
    assert.equal(entries.find((e) => e.name === 'users.db').kind, 'sqlite');
    assert.equal(entries.find((e) => e.name === 'data.csv').kind, 'csv');
    assert.equal(entries.find((e) => e.name === 'zzz_dir').kind, 'dir');
    const firstFile = entries.findIndex((e) => !e.isDir);
    const lastDir = entries.map((e) => e.isDir).lastIndexOf(true);
    assert.ok(lastDir < firstFile, 'directories come before files');
  } finally { await s.close(); }
});
