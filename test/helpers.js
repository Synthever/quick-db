import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from '../server/index.js';

export async function startTestServer() {
  const dataDir = mkdtempSync(join(tmpdir(), 'quick-db-test-'));
  const app = await startServer({ dataDir, port: 0, token: 'test-token', openBrowser: false });
  const request = async (method, path, body, headers = {}) => {
    const res = await fetch(`http://127.0.0.1:${app.port}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-token': 'test-token', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  return {
    port: app.port, token: app.token, dataDir, url: app.url, request,
    close: async () => { await app.close(); rmSync(dataDir, { recursive: true, force: true }); },
  };
}

export function makeSqliteFixture(dir, fileName, sql) {
  const p = join(dir, fileName);
  const db = new DatabaseSync(p);
  db.exec(sql);
  db.close();
  return p;
}
