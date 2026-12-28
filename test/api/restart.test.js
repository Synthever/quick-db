import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { startTestServer } from '../helpers.js';

test('a working copy in the manifest is reopened after a server restart', async () => {
  const first = await startTestServer({ keepData: true });
  const csv = join(first.dataDir, 'people.csv');
  writeFileSync(csv, 'name,age\nRey,30\n');
  const open = await first.request('POST', '/api/open', { path: csv });
  const id = open.body.id;
  await first.close();
  const second = await startTestServer({ dataDir: first.dataDir });
  try {
    const list = await second.request('GET', '/api/databases');
    assert.equal(list.body.some((db) => db.id === id), true);
    const tables = await second.request('GET', `/api/databases/${id}/tables`);
    assert.equal(tables.status, 200);
    assert.equal(tables.body[0].name, 'people');
    const rows = await second.request('GET', `/api/databases/${id}/tables/people/rows`);
    assert.equal(rows.body.total, 1);
  } finally {
    await second.close();
    rmSync(first.dataDir, { recursive: true, force: true });
  }
});

test('an id that is neither open nor in the manifest is still 404', async () => {
  const s = await startTestServer();
  try {
    const res = await s.request('GET', '/api/databases/nope/tables');
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'DB_NOT_FOUND');
  } finally { await s.close(); }
});
