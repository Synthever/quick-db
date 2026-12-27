import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { startTestServer } from '../helpers.js';

const DUMP = `-- MySQL dump
SET NAMES utf8mb4;
CREATE TABLE \`users\` (\`id\` int(11) NOT NULL AUTO_INCREMENT, \`name\` varchar(50), PRIMARY KEY (\`id\`)) ENGINE=InnoDB;
INSERT INTO \`users\` (\`name\`) VALUES ('Rey');
INSERT INTO \`users\` (\`name\`) VALUES ('Ana');
INSERT INTO \`nope\` VALUES (1);
`;

test('sql import reports ok statements and failures, tables are queryable', async () => {
  const s = await startTestServer();
  try {
    const p = join(s.dataDir, 'dump.sql');
    writeFileSync(p, DUMP);
    const open = await s.request('POST', '/api/open', { path: p });
    assert.equal(open.status, 200);
    assert.equal(open.body.sourceKind, 'sql');
    assert.equal(open.body.import.okCount, 3);
    assert.equal(open.body.import.failed.length, 1);
    assert.match(open.body.import.failed[0].message, /no such table/);
    const rows = await s.request('GET', `/api/databases/${open.body.id}/tables/users/rows`);
    assert.equal(rows.body.total, 2);
  } finally { await s.close(); }
});

test('a dump with no working statement returns 422 and leaves no working copy', async () => {
  const s = await startTestServer();
  try {
    const p = join(s.dataDir, 'bad.sql');
    writeFileSync(p, 'NOT SQL AT ALL;\n');
    const res = await s.request('POST', '/api/open', { path: p });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'IMPORT_FAILED');
    assert.equal(res.body.error.detail.failed.length, 1);
    assert.equal((await s.request('GET', '/api/databases')).body.length, 0);
    assert.equal(existsSync(join(s.dataDir, 'working')) ? readdirSync(join(s.dataDir, 'working')).length : 0, 0);
  } finally { await s.close(); }
});
