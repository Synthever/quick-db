import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, makeSqliteFixture } from '../helpers.js';

const SQL = `
CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT, qty INTEGER, price REAL, note TEXT, pic BLOB);
INSERT INTO items (name, qty, price, note, pic) VALUES
  ('alpha', 1, 1.5, '42', X'0102'),
  ('bravo', 2, 2.5, NULL, NULL),
  ('charlie', 3, 3.5, '', NULL),
  ('delta', 4, 4.5, 'd', NULL),
  ('echo', 5, 5.5, 'e', NULL);
CREATE VIEW v_items AS SELECT name FROM items;
CREATE TABLE t_wr (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID;
INSERT INTO t_wr VALUES ('a', 'b'), ('c', 'd');
CREATE TABLE t_ro (a TEXT);
INSERT INTO t_ro VALUES ('x');
`;

test('paging, sorting, filtering and cell encoding', async () => {
  const s = await startTestServer();
  try {
    const p = makeSqliteFixture(s.dataDir, 'items.db', SQL);
    const { id } = (await s.request('POST', '/api/open', { path: p })).body;
    const base = `/api/databases/${id}/tables/items/rows`;
    const page = await s.request('GET', base);
    assert.equal(page.body.total, 5);
    assert.equal(page.body.rows.length, 5);
    assert.equal(page.body.columns[0].name, 'id');
    assert.equal(page.body.columns[0].pk, 1);
    assert.deepEqual(page.body.rows[0][5], { $blob: { bytes: 2, hex: '0102' } });
    assert.equal(page.body.rows[1][4], null);
    assert.equal(page.body.rows[0][4], '42');
    assert.equal(page.body.keys[0], 'rowid:1');

    const p2 = await s.request('GET', `${base}?limit=2&offset=2&sort=name&dir=desc`);
    assert.equal(p2.body.rows.length, 2);
    assert.equal(p2.body.rows[0][1], 'charlie');
    assert.equal(p2.body.rows[1][1], 'bravo');
    const p3 = await s.request('GET', `${base}?limit=2&offset=2&sort=name&dir=asc`);
    assert.equal(p3.body.rows[0][1], 'charlie');
    assert.equal(p3.body.rows[1][1], 'delta');

    const filtered = await s.request('GET', `${base}?where=${encodeURIComponent("name LIKE 'a%' OR name LIKE 'b%'")}`);
    assert.equal(filtered.body.total, 2);
    assert.equal(filtered.body.rows.length, 2);

    const badWhere = await s.request('GET', `${base}?where=${encodeURIComponent('nope =')}`);
    assert.equal(badWhere.status, 400);
    assert.equal(badWhere.body.error.code, 'QUERY_ERROR');
    const badSort = await s.request('GET', `${base}?sort=nope`);
    assert.equal(badSort.status, 400);
    assert.equal(badSort.body.error.code, 'BAD_SORT');
    const missing = await s.request('GET', `/api/databases/${id}/tables/nope/rows`);
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'TABLE_NOT_FOUND');
  } finally { await s.close(); }
});

test('pk table uses pk keys; view and no-pk tables are keyless', async () => {
  const s = await startTestServer();
  try {
    const p = makeSqliteFixture(s.dataDir, 'items.db', SQL);
    const { id } = (await s.request('POST', '/api/open', { path: p })).body;
    const wr = await s.request('GET', `/api/databases/${id}/tables/t_wr/rows`);
    assert.equal(wr.body.editableBy, 'pk');
    assert.equal(wr.body.keys[0], 'pk:' + encodeURIComponent(JSON.stringify(['a'])));
    const view = await s.request('GET', `/api/databases/${id}/tables/v_items/rows`);
    assert.equal(view.body.editable, false);
    assert.equal(view.body.keys, null);
    const ro = await s.request('GET', `/api/databases/${id}/tables/t_ro/rows`);
    assert.equal(ro.body.editableBy, 'rowid');
  } finally { await s.close(); }
});
