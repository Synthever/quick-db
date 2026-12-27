import test from 'node:test';
import assert from 'node:assert/strict';
import { createToken, checkRequest } from '../../server/security.js';

const mk = (url, headers) => ({ url, headers });
const opts = { token: 'abc', port: 4310 };

test('host check rejects a foreign host', () => {
  const err = checkRequest(mk('/api/health', { host: 'evil.test:4310', 'x-token': 'abc' }), opts);
  assert.equal(err.status, 403);
  assert.equal(err.code, 'FORBIDDEN');
});

test('api path without token is rejected, with token is accepted', () => {
  assert.equal(checkRequest(mk('/api/health', { host: '127.0.0.1:4310' }), opts).code, 'FORBIDDEN');
  assert.equal(checkRequest(mk('/api/health', { host: '127.0.0.1:4310', 'x-token': 'abc' }), opts), null);
  assert.equal(checkRequest(mk('/api/health', { host: 'localhost:4310', 'x-token': 'abc' }), opts), null);
});

test('static path needs no token', () => {
  assert.equal(checkRequest(mk('/app.js', { host: '127.0.0.1:4310' }), opts), null);
});

test('createToken returns 64 hex chars and differs per call', () => {
  const a = createToken();
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, createToken());
});
