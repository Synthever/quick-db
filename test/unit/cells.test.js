import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeCell, encodeKey, parseKey } from '../../server/db.js';

test('encodeCell keeps NULL, number, string, blob apart', () => {
  assert.equal(encodeCell(null), null);
  assert.equal(encodeCell(42), 42);
  assert.equal(encodeCell('42'), '42');
  const blob = encodeCell(Buffer.from([1, 2, 3]));
  assert.deepEqual(blob, { $blob: { bytes: 3, hex: '010203' } });
});

test('keys round-trip', () => {
  assert.deepEqual(parseKey('rowid:12'), { type: 'rowid', value: 12 });
  const k = encodeKey('pk', ['a', 2]);
  assert.deepEqual(parseKey(k), { type: 'pk', value: ['a', 2] });
  assert.throws(() => parseKey('bogus'), (e) => e.code === 'BAD_KEY');
});
