import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { startTestServer, makeSqliteFixture } from '../helpers.js';

const SQL = `CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, note TEXT, pic BLOB);
INSERT INTO users (name, note, pic) VALUES ('Rey', NULL, X'0102'), ('Lee, "A"', 'x"y', NULL);`;

async function setup(s) {
  const outDir = mkdtempSync(join(tmpdir(), 'quick-db-out-'));
  const fixture = makeSqliteFixture(outDir, 'users.db', SQL);
  const opened = (await s.request('POST', '/api/open', { path: fixture })).body;
  return { fixture, outDir, id: opened.id, exp: `/api/databases/${opened.id}/export` };
}

test('csv export quotes fields and writes NULL as empty', async () => {
  const s = await startTestServer();
  try {
    const { outDir, exp } = await setup(s);
    const out = join(outDir, 'out.csv');
    const res = await s.request('POST', exp, { format: 'csv', table: 'users', path: out });
    assert.equal(res.status, 200);
    const text = readFileSync(out, 'utf8').trimEnd().split(/\r?\n/);
    assert.equal(text[0], 'id,name,note,pic');
    assert.equal(text[1], '1,Rey,,0102');
    assert.equal(text[2], '2,"Lee, ""A""","x""y",');
    assert.equal(res.body.bytes > 0, true);
  } finally { await s.close(); }
});

test('overwrite, protected paths, missing table', async () => {
  const s = await startTestServer();
  try {
    const { fixture, outDir, exp } = await setup(s);
    const out = join(outDir, 'out.json');
    writeFileSync(out, 'x');
    const exists = await s.request('POST', exp, { format: 'json', table: 'users', path: out });
    assert.equal(exists.status, 409);
    assert.equal(exists.body.error.code, 'EEXIST');
    const forced = await s.request('POST', exp, { format: 'json', table: 'users', path: out, overwrite: true });
    assert.equal(forced.status, 200);
    assert.equal(JSON.parse(readFileSync(out, 'utf8')).length, 2);
    const openDb = await s.request('POST', exp, { format: 'sqlite', path: fixture, overwrite: true });
    assert.equal(openDb.status, 403);
    assert.equal(openDb.body.error.code, 'PROTECTED_PATH');
    const inside = await s.request('POST', exp, { format: 'sqlite', path: join(s.dataDir, 'inside.sqlite') });
    assert.equal(inside.status, 403);
    const noTable = await s.request('POST', exp, { format: 'csv', path: out, overwrite: true });
    assert.equal(noTable.status, 400);
    assert.equal(noTable.body.error.code, 'TABLE_REQUIRED');
    const badTable = await s.request('POST', exp, { format: 'csv', table: 'nope', path: out, overwrite: true });
    assert.equal(badTable.status, 404);
  } finally { await s.close(); }
});

test('sql and sqlite exports reproduce the data', async () => {
  const s = await startTestServer();
  try {
    const { outDir, exp } = await setup(s);
    const sqlOut = join(outDir, 'dump-out.sql');
    assert.equal((await s.request('POST', exp, { format: 'sql', path: sqlOut })).status, 200);
    const copy = new DatabaseSync(':memory:');
    copy.exec(readFileSync(sqlOut, 'utf8'));
    assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM users').get().n, 2);
    copy.close();
    const dbOut = join(outDir, 'copy.db');
    assert.equal((await s.request('POST', exp, { format: 'sqlite', path: dbOut })).status, 200);
    const check = new DatabaseSync(dbOut);
    assert.equal(check.prepare('SELECT name FROM users WHERE id = 1').get().name, 'Rey');
    check.close();
  } finally { await s.close(); }
});

test('export refuses the import source path of a working copy', async () => {
  const s = await startTestServer();
  try {
    const outDir = mkdtempSync(join(tmpdir(), 'quick-db-out-'));
    const src = join(outDir, 'people.csv');
    writeFileSync(src, 'name,age\nRey,30\n');
    const open = (await s.request('POST', '/api/open', { path: src })).body;
    const res = await s.request('POST', `/api/databases/${open.id}/export`, {
      format: 'csv', table: 'people', path: src, overwrite: true,
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'PROTECTED_PATH');
  } finally { await s.close(); }
});
