import { createReadStream, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { HttpError } from './errors.js';

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
};

export function sendJson(res, status, body) {
  if (res.writableEnded) return;
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

export function sendError(res, err) {
  if (err instanceof HttpError) {
    const body = { error: { code: err.code, message: err.message } };
    if (err.detail !== undefined) body.error.detail = err.detail;
    sendJson(res, err.status, body);
    return;
  }
  sendJson(res, 500, { error: { code: 'INTERNAL', message: err?.message ?? String(err) } });
}

export function createRouter() {
  const routes = [];

  function findRoute(method, parts) {
    for (const route of routes) {
      if (route.method !== method || route.segments.length !== parts.length) continue;
      const params = {};
      let matched = true;
      for (let i = 0; i < parts.length; i++) {
        const segment = route.segments[i];
        if (segment.startsWith(':')) {
          try {
            params[segment.slice(1)] = decodeURIComponent(parts[i]);
          } catch {
            matched = false;
            break;
          }
        } else if (segment !== parts[i]) {
          matched = false;
          break;
        }
      }
      if (matched) return { route, params };
    }
    return null;
  }

  return {
    add(method, pattern, handler) {
      routes.push({ method: method.toUpperCase(), segments: pattern.split('/').filter(Boolean), handler });
    },

    async handle(req, res) {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const parts = url.pathname.split('/').filter(Boolean);
      const match = findRoute(req.method, parts);
      if (!match) {
        sendError(res, new HttpError(404, 'NOT_FOUND', 'not found'));
        return;
      }
      try {
        await match.route.handler(req, res, match.params, url);
      } catch (err) {
        if (res.headersSent) res.destroy();
        else sendError(res, err);
      }
    },
  };
}

export async function readJson(req, maxBytes = 10 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  let tooLarge = false;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      tooLarge = true;
      chunks.length = 0;
      continue;
    }
    if (!tooLarge) chunks.push(chunk);
  }
  if (tooLarge) throw new HttpError(413, 'TOO_LARGE', 'request body too large');
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (text === '') return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'BAD_JSON', 'invalid JSON body');
  }
}

export async function serveStatic(req, res, publicDir) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
  } catch {
    return false;
  }
  if (pathname === '/') pathname = '/index.html';
  const root = resolve(publicDir);
  const target = resolve(join(root, pathname));
  if (!target.startsWith(root + sep)) return false;
  let stats;
  try {
    stats = statSync(target);
  } catch {
    return false;
  }
  if (!stats.isFile()) return false;
  res.writeHead(200, {
    'content-type': CONTENT_TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream',
    'content-length': stats.size,
    'cache-control': 'no-store',
  });
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }
  await new Promise((ok, fail) => {
    const stream = createReadStream(target);
    stream.on('error', fail);
    res.on('close', ok);
    stream.pipe(res);
  });
  return true;
}
