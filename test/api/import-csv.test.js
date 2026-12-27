import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { startTestServer } from '../helpers.js';

test('import csv, edit, reopen reuses the working copy, reimport resets it', async () => {
  const s = await startTestServer();
  try {
    const p = join(s.dataDir, 'people.csv');
    writeFileSync(p, 'name,age\nRey,30\nAna,25\n');
    const open = await s.request('POST', '/api/open', { path: p });
    assert.equal(open.status, 200);
    assert.equal(open.body.kind, 'working');
    assert.equal(open.body.sourceKind, 'csv');
    assert.equal(open.body.tableCount, 1);
    assert.equal(open.body.import.okCount, 2);
    const { id } = open.body;
    const rowsPath = `/api/databases/${id}/tables/people/rows`;
    await s.request('PATCH', `${rowsPath}/${encodeURIComponent('rowid:1')}`, { changes: { name: 'Edited' } });
    const again = await s.request('POST', '/api/open', { path: p });
    assert.equal(again.body.reused, true);
    assert.equal(again.body.id, id);
    assert.equal((await s.request('GET', rowsPath)).body.rows[0][0], 'Edited');
    const re = await s.request('POST', `/api/databases/${id}/reimport`);
    assert.equal(re.status, 200);
    assert.equal((await s.request('GET', rowsPath)).body.rows[0][0], 'Rey');
    const list = await s.request('GET', '/api/databases');
    assert.equal(list.body.length, 1);
    assert.equal(list.body[0].kind, 'working');
    assert.equal(list.body[0].sourceKind, 'csv');
    await s.request('DELETE', `/api/databases/${id}`);
    assert.equal((await s.request('GET', '/api/databases')).body.length, 0);
    assert.equal(existsSync(join(s.dataDir, 'working', `${id}.sqlite`)), false);
  } finally { await s.close(); }
});

test('tsv import uses a tab delimiter', async () => {
  const s = await startTestServer();
  try {
    const p = join(s.dataDir, 'scores.tsv');
    writeFileSync(p, 'player\tscore\nRey\t10\n');
    const open = await s.request('POST', '/api/open', { path: p });
    assert.equal(open.body.sourceKind, 'tsv');
    const rows = await s.request('GET', `/api/databases/${open.body.id}/tables/scores/rows`);
    assert.equal(rows.body.columns.map((c) => c.name).join(','), 'player,score');
    assert.deepEqual(rows.body.rows, [['Rey', 10]]);
  } finally { await s.close(); }
});
