import { resolveDataDir, ensureDataDirs } from './paths.js';
import { createToken } from './security.js';
import { startServer } from './index.js';

const dataDir = resolveDataDir();
ensureDataDirs(dataDir);
const token = createToken();
const app = await startServer({ dataDir, token, openBrowser: process.env.QUICK_DB_NO_BROWSER !== '1' });
console.log(app.url);
