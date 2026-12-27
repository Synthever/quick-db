import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, makeSqliteFixture } from '../helpers.js';

const SQL = `
CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL DEFAULT 'x', age INTEGER DEFAULT 0, note TEXT);
CREATE INDEX idx_email ON users (email, age);
CREATE UNIQUE INDEX idx_email_expr ON users (lower(email));
CREATE TRIGGER tr_users AFTER INSERT ON users BEGIN SELECT 1; END;
CREATE VIEW v_users AS SELECT email FROM users;
`;

test('schema for a table returns columns, defaults, indexes, triggers and ddl', async () => {
  const s = await startTestServer();
  try {
    const p = makeSqliteFixture(s.dataDir, 'schema.db', SQL);
    const { id } = (await s.request('POST', '/api/open', { path: p })).body;
    const res = await s.request('GET', `/api/databases/${id}/tables/users/schema`);
    assert.equal(res.status, 200);
    assert.equal(res.body.name, 'users');
    assert.equal(res.body.type, 'table');
    assert.equal(res.body.editable, true);
    assert.equal(res.body.editableBy, 'rowid');
    assert.deepEqual(res.body.columns.map((c) => c.name), ['id', 'email', 'age', 'note']);
    assert.deepEqual(res.body.columns[0], { name: 'id', type: 'INTEGER', notnull: false, defaultValue: null, pk: 1 });
    assert.deepEqual(res.body.columns[1], { name: 'email', type: 'TEXT', notnull: true, defaultValue: "'x'", pk: 0 });
    assert.equal(res.body.columns[2].defaultValue, '0');
    assert.match(res.body.ddl, /^CREATE TABLE users/);
    assert.deepEqual(res.body.indexes.map((i) => i.name), ['idx_email', 'idx_email_expr']);
    assert.deepEqual(res.body.indexes[0].columns, ['email', 'age']);
    assert.deepEqual(res.body.indexes[1].columns, ['(expression)']);
    assert.deepEqual(res.body.triggers.map((t) => t.name), ['tr_users']);
  } finally { await s.close(); }
});

test('schema for a view has columns but no indexes or triggers', async () => {
  const s = await startTestServer();
  try {
    const p = makeSqliteFixture(s.dataDir, 'schema.db', SQL);
    const { id } = (await s.request('POST', '/api/open', { path: p })).body;
    const res = await s.request('GET', `/api/databases/${id}/tables/v_users/schema`);
    assert.equal(res.status, 200);
    assert.equal(res.body.type, 'view');
    assert.equal(res.body.editable, false);
    assert.deepEqual(res.body.columns.map((c) => c.name), ['email']);
    assert.deepEqual(res.body.indexes, []);
    assert.deepEqual(res.body.triggers, []);
    assert.match(res.body.ddl, /^CREATE VIEW v_users/);
  } finally { await s.close(); }
});

test('schema 404s for an unknown table and an unknown database', async () => {
  const s = await startTestServer();
  try {
    const p = makeSqliteFixture(s.dataDir, 'schema.db', SQL);
    const { id } = (await s.request('POST', '/api/open', { path: p })).body;
    const noTable = await s.request('GET', `/api/databases/${id}/tables/nope/schema`);
    assert.equal(noTable.status, 404);
    assert.equal(noTable.body.error.code, 'TABLE_NOT_FOUND');
    const noDb = await s.request('GET', '/api/databases/nope/tables/users/schema');
    assert.equal(noDb.status, 404);
    assert.equal(noDb.body.error.code, 'DB_NOT_FOUND');
  } finally { await s.close(); }
});
