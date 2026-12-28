import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function resolveDataDir(env = process.env) {
  if (env.QUICK_DB_DATA) return env.QUICK_DB_DATA;
  if (process.platform === 'win32') return join(env.LOCALAPPDATA, 'quick-db');
  return join(homedir(), '.local', 'share', 'quick-db');
}

export function ensureDataDirs(dataDir) {
  const workingDir = join(dataDir, 'working');
  const backupsDir = join(dataDir, 'backups');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(workingDir, { recursive: true });
  mkdirSync(backupsDir, { recursive: true });
  return { workingDir, backupsDir, manifestPath: join(dataDir, 'manifest.json') };
}
