import { open } from 'node:fs/promises';
import { extname } from 'node:path';

export const SQLITE_EXTS = ['.sqlite', '.sqlite3', '.db', '.db3'];

const MAGIC = Buffer.from('SQLite format 3\0', 'latin1');

const EXT_KINDS = {
  '.sql': 'sql',
  '.csv': 'csv',
  '.tsv': 'tsv',
  '.json': 'json',
  '.jsonl': 'jsonl',
  '.ndjson': 'jsonl',
  '.xlsx': 'xlsx',
};

export async function detectKind(filePath) {
  const handle = await open(filePath, 'r');
  try {
    const head = Buffer.alloc(16);
    const { bytesRead } = await handle.read(head, 0, 16, 0);
    if (bytesRead === 16 && head.equals(MAGIC)) return 'sqlite';
  } finally {
    await handle.close();
  }
  const ext = extname(filePath).toLowerCase();
  if (SQLITE_EXTS.includes(ext)) return 'unknown';
  return EXT_KINDS[ext] ?? 'unknown';
}
