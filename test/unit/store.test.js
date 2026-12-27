import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSaved, normalizeHistory } from '../../public/store.js';

test('normalizeSaved keeps only entries with a string name and sql', () => {
  assert.deepEqual(normalizeSaved(null), []);
  assert.deepEqual(normalizeSaved('x'), []);
  assert.deepEqual(
    normalizeSaved([
      null,
      5,
      'query',
      { name: 'a', sql: 'SELECT 1' },
      { id: 'i', name: 'b', sql: 'SELECT 2' },
      { name: 'c' },
      { id: 7, name: 'd', sql: 'SELECT 3' },
    ]),
    [
      { id: '', name: 'a', sql: 'SELECT 1' },
      { id: 'i', name: 'b', sql: 'SELECT 2' },
      { id: '', name: 'd', sql: 'SELECT 3' },
    ],
  );
});

test('normalizeHistory keeps only entries with a string sql', () => {
  assert.deepEqual(normalizeHistory(undefined), []);
  assert.deepEqual(normalizeHistory({}), []);
  assert.deepEqual(
    normalizeHistory([
      null,
      { sql: 'SELECT 1', ok: 1, at: '2026-01-01T00:00:00.000Z' },
      { sql: 5 },
      { ok: true },
      { sql: 'SELECT 2', ok: 0, at: 12 },
    ]),
    [
      { sql: 'SELECT 1', ok: true, at: '2026-01-01T00:00:00.000Z' },
      { sql: 'SELECT 2', ok: false, at: '' },
    ],
  );
});
