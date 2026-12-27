import { randomBytes, timingSafeEqual } from 'node:crypto';
import { HttpError } from './errors.js';

export function createToken() {
  return randomBytes(32).toString('hex');
}

function tokensMatch(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function checkRequest(req, { token, port }) {
  const host = req.headers.host;
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
    return new HttpError(403, 'FORBIDDEN', 'host not allowed');
  }
  const pathname = (req.url ?? '/').split('?')[0];
  if (!pathname.startsWith('/api/')) return null;
  if (!tokensMatch(req.headers['x-token'], token)) {
    return new HttpError(403, 'FORBIDDEN', 'missing or invalid token');
  }
  return null;
}
