import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startTestServer } from '../helpers.js';

function rawGet(port, path, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers }, (res) => {
      let b = '';
      res.on('data', (c) => { b += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: b }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('health needs a token; static index does not', async () => {
  const s = await startTestServer();
  try {
    assert.equal((await s.request('GET', '/api/health')).status, 200);
    const noToken = await s.request('GET', '/api/health', undefined, { 'x-token': '' });
    assert.equal(noToken.status, 403);
    assert.equal(noToken.body.error.code, 'FORBIDDEN');
    const page = await rawGet(s.port, '/', { host: `127.0.0.1:${s.port}` });
    assert.equal(page.status, 200);
    assert.match(page.body, /<html/i);
    const badHost = await rawGet(s.port, '/api/health', { host: 'evil.test', 'x-token': s.token });
    assert.equal(badHost.status, 403);
    const missing = await s.request('GET', '/api/nope');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'NOT_FOUND');
  } finally { await s.close(); }
});
