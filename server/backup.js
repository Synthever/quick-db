import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { HttpError } from './errors.js';

const KEEP_BACKUPS = 5;

export function backupBeforeWrite(entry, { dataDir }) {
  if (entry.kind !== 'direct' || entry.backedUp) return null;
  const hash = createHash('sha1').update(entry.path.toLowerCase()).digest('hex').slice(0, 12);
  const dir = join(dataDir, 'backups', hash);
  mkdirSync(dir, { recursive: true });
  const target = join(dir, `${Date.now()}.bak.db`);
  try {
    entry.conn.prepare('VACUUM INTO ?').run(target);
  } catch (err) {
    throw new HttpError(500, 'BACKUP_FAILED', err.message);
  }
  entry.backedUp = true;
  pruneBackups(dir);
  return target;
}

function pruneBackups(dir) {
  let files;
  try {
    files = readdirSync(dir)
      .filter((name) => name.endsWith('.bak.db'))
      .sort();
  } catch {
    return;
  }
  for (const name of files.slice(0, Math.max(0, files.length - KEEP_BACKUPS))) {
    try {
      unlinkSync(join(dir, name));
    } catch {
      // a leftover backup must never block a write
    }
  }
}
