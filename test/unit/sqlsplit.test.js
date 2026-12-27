import test from 'node:test';
import assert from 'node:assert/strict';
import { splitStatements } from '../../server/sqlsplit.js';

test('two statements on one line', () => {
  const r = splitStatements('SELECT 1; SELECT 2');
  assert.deepEqual(r, [{ text: 'SELECT 1', line: 1 }, { text: 'SELECT 2', line: 1 }]);
});

test('semicolon inside strings, identifiers and comments does not split', () => {
  const sql = `INSERT INTO t VALUES ('a;b', "c;d", [e;f], \`g;h\`);\n-- comment ; here\nSELECT 2;\n/* block ; here */ SELECT 3;`;
  const r = splitStatements(sql);
  assert.equal(r.length, 3);
  assert.match(r[0].text, /'a;b'/);
  assert.equal(r[1].line, 3);
  assert.equal(r[2].text, 'SELECT 3');
});

test('trigger body keeps its inner semicolons', () => {
  const sql = `CREATE TRIGGER tr AFTER INSERT ON t BEGIN\n  UPDATE t SET a = 1;\nEND;\nSELECT 1;`;
  const r = splitStatements(sql);
  assert.equal(r.length, 2);
  assert.match(r[0].text, /END$/);
  assert.equal(r[1].text, 'SELECT 1');
});

test('unterminated last statement is kept; empty and comment-only parts are dropped', () => {
  assert.deepEqual(splitStatements('  -- only a comment\n;;\nSELECT 9'), [{ text: 'SELECT 9', line: 3 }]);
  assert.deepEqual(splitStatements(''), []);
});
