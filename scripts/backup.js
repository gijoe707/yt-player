// Copies the database safely while the server runs, and deletes copies older than BACKUP_DAYS.
import Database from 'better-sqlite3';
import { chmodSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { readConfig } from '../server/config.js';

const dir = process.env.BACKUP_DIR;
const days = Number(process.env.BACKUP_DAYS) || 14;
if (!dir) {
  console.error('Set BACKUP_DIR to a folder on another disk or a mounted remote.');
  process.exit(1);
}
mkdirSync(dir, { recursive: true, mode: 0o700 });

const db = new Database(readConfig().dbFile, { readonly: true, fileMustExist: true });
const file = path.join(dir, `learning-room-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.db`);
await db.backup(file);
db.close();
chmodSync(file, 0o600);

const copy = new Database(file);
// Out of WAL mode the copy is one self-contained file.
copy.pragma('journal_mode = DELETE');
const result = copy.pragma('integrity_check', { simple: true });
copy.close();
if (result !== 'ok') {
  console.error(`Backup ${file} is damaged: ${result}`);
  process.exit(1);
}

for (const name of readdirSync(dir)) {
  const old = path.join(dir, name);
  if (/^learning-room-.*\.db$/.test(name) && statSync(old).mtimeMs < Date.now() - days * 86_400_000) rmSync(old);
}
console.log(`Saved ${file}`);
