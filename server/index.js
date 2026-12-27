import http from 'node:http';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRouter, sendError, sendJson, serveStatic } from './http.js';
import { checkRequest, createToken } from './security.js';
import { HttpError } from './errors.js';
import { ensureDataDirs } from './paths.js';
import { createRegistry } from './registry.js';
import { registerApi } from './api.js';

const defaultPublicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const MAX_PORT_TRIES = 20;

export async function startServer({
  dataDir,
  port = 4310,
  token = createToken(),
  publicDir = defaultPublicDir,
  openBrowser = false,
} = {}) {
  const router = createRouter();
  ensureDataDirs(dataDir);
  const registry = createRegistry({ dataDir });
  router.add('GET', '/api/health', async (req, res) => {
    sendJson(res, 200, { ok: true });
  });
  registerApi(router, { registry, dataDir });

  const context = { dataDir, token, publicDir, router };
  const server = await listen(port, context);
  const actualPort = server.address().port;
  const url = `http://127.0.0.1:${actualPort}/?token=${token}`;

  if (openBrowser && process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  }

  return {
    port: actualPort,
    token,
    url,
    close() {
      registry.closeAll();
      return new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      });
    },
  };
}

async function listen(port, context) {
  const tries = port === 0 ? 1 : MAX_PORT_TRIES;
  for (let i = 0; i < tries; i++) {
    try {
      return await listenOnce(port === 0 ? 0 : port + i, context);
    } catch (err) {
      if (err.code !== 'EADDRINUSE' || i === tries - 1) throw err;
    }
  }
}

function listenOnce(port, context) {
  return new Promise((resolveListen, rejectListen) => {
    const server = http.createServer((req, res) => {
      handleRequest(req, res, server, context);
    });
    const onError = (err) => {
      server.removeListener('listening', onListening);
      rejectListen(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolveListen(server);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

async function handleRequest(req, res, server, { token, publicDir, router }) {
  try {
    const port = server.address()?.port;
    const denied = checkRequest(req, { token, port });
    if (denied) {
      sendError(res, denied);
      return;
    }
    const pathname = (req.url ?? '/').split('?')[0];
    if (pathname.startsWith('/api/')) {
      await router.handle(req, res);
      return;
    }
    if (await serveStatic(req, res, publicDir)) return;
    sendError(res, new HttpError(404, 'NOT_FOUND', 'not found'));
  } catch (err) {
    if (res.headersSent) res.destroy();
    else sendError(res, err);
  }
}
