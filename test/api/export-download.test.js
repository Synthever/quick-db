import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { startTestServer, makeSqliteFixture } from '../helpers.js';

const SQL = `CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, note TEXT, pic BLOB);
INSERT INTO users (name, note, pic) VALUES ('Rey', NULL, X'0102'), ('Lee, "A"', 'x"y', NULL);
CREATE TABLE "odd table" (a TEXT);
INSERT INTO "odd table" VALUES ('x');`;

async function setup(s) {
  const dir = mkdtempSync(join(tmpdir(), 'quick-db-dl-'));
  const fixture = makeSqliteFixture(dir, 'users.db', SQL);
  const { id } = (await s.request('POST', '/api/open', { path: fixture })).body;
  return { dir, id, url: `/api/databases/${id}/export` };
}

function download(s, path) {
  return new Promise((resolveDownload, rejectDownload) => {
    http
      .get({ host: '127.0.0.1', port: s.port, path, headers: { 'x-token': s.token } }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolveDownload({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      })
      .on('error', rejectDownload);
  });
}

test('csv download carries headers, filename and quoted rows', async () => {
  const s = await startTestServer();
  try {
    const { url } = await setup(s);
    const res = await download(s, `${url}?format=csv&table=users`);
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'text/csv; charset=utf-8');
    assert.match(res.headers['content-disposition'], /^attachment; filename="users-\d{8}-\d{6}\.csv"$/);
    const lines = res.body.toString('utf8').trimEnd().split(/\r?\n/);
    assert.equal(lines[0], 'id,name,note,pic');
    assert.equal(lines[1], '1,Rey,,0102');
    assert.equal(lines[2], '2,"Lee, ""A""","x""y",');
  } finally { await s.close(); }
});

test('download filename sanitizes an odd table name', async () => {
  const s = await startTestServer();
  try {
    const { url } = await setup(s);
    const res = await download(s, `${url}?format=csv&table=${encodeURIComponent('odd table')}`);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-disposition'], /^attachment; filename="odd_table-\d{8}-\d{6}\.csv"$/);
    assert.equal(res.body.toString('utf8'), 'a\nx\n');
  } finally { await s.close(); }
});

test('json and sql downloads reproduce the data', async () => {
  const s = await startTestServer();
  try {
    const { id } = await setup(s);
    const json = await download(s, `/api/databases/${id}/export?format=json&table=users`);
    assert.equal(json.status, 200);
    assert.equal(json.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(JSON.parse(json.body.toString('utf8')).length, 2);
    const sql = await download(s, `/api/databases/${id}/export?format=sql`);
    assert.equal(sql.status, 200);
    assert.equal(sql.headers['content-type'], 'application/sql; charset=utf-8');
    assert.match(sql.headers['content-disposition'], /^attachment; filename="users-\d{8}-\d{6}\.sql"$/);
    const copy = new DatabaseSync(':memory:');
    copy.exec(sql.body.toString('utf8'));
    assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM users').get().n, 2);
    copy.close();
  } finally { await s.close(); }
});

test('sqlite download opens with the rows', async () => {
  const s = await startTestServer();
  try {
    const { dir, id } = await setup(s);
    const res = await download(s, `/api/databases/${id}/export?format=sqlite`);
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'], 'application/vnd.sqlite3');
    const out = join(dir, 'download.sqlite');
    writeFileSync(out, res.body);
    const db = new DatabaseSync(out);
    assert.equal(db.prepare('SELECT name FROM users WHERE id = 1').get().name, 'Rey');
    db.close();
  } finally { await s.close(); }
});

test('download rejects unknown format, missing table and unknown database', async () => {
  const s = await startTestServer();
  try {
    const { url } = await setup(s);
    const badFormat = await s.request('GET', `${url}?format=xml&table=users`);
    assert.equal(badFormat.status, 400);
    assert.equal(badFormat.body.error.code, 'BAD_REQUEST');
    const noTable = await s.request('GET', `${url}?format=csv`);
    assert.equal(noTable.status, 400);
    assert.equal(noTable.body.error.code, 'TABLE_REQUIRED');
    const badTable = await s.request('GET', `${url}?format=csv&table=nope`);
    assert.equal(badTable.status, 404);
    assert.equal(badTable.body.error.code, 'TABLE_NOT_FOUND');
    const noDb = await s.request('GET', '/api/databases/nope/export?format=sqlite');
    assert.equal(noDb.status, 404);
    assert.equal(noDb.body.error.code, 'DB_NOT_FOUND');
  } finally { await s.close(); }
});
