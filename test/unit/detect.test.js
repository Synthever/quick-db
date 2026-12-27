import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { detectKind } from '../../server/detect.js';

const dir = mkdtempSync(join(tmpdir(), 'quick-db-detect-'));
const bin = Buffer.concat([Buffer.from('SQLite format 3\0', 'latin1'), Buffer.alloc(16)]);
const w = (name, data) => { const p = join(dir, name); writeFileSync(p, data); return p; };

test('magic wins over extension', async () => {
  assert.equal(await detectKind(w('a.bin', bin)), 'sqlite');
  assert.equal(await detectKind(w('fake.sql', bin)), 'sqlite');
});

test('extension maps when there is no magic', async () => {
  assert.equal(await detectKind(w('a.csv', 'a,b\n1,2\n')), 'csv');
  assert.equal(await detectKind(w('a.ndjson', '{}\n')), 'jsonl');
  assert.equal(await detectKind(w('a.xlsx', 'x')), 'xlsx');
  assert.equal(await detectKind(w('a.txt', 'x')), 'unknown');
});

test('a .db file without the magic is unknown', async () => {
  assert.equal(await detectKind(w('notes.db', 'hello world')), 'unknown');
});
