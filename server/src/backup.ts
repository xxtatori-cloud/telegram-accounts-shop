import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig, loadDotenv, REPO_ROOT } from './config.js';
import { log } from './logger.js';

/** Создаёт согласованную резервную копию SQLite через VACUUM INTO. Хранит 14 последних копий. */
function main(): void {
  loadDotenv();
  const config = loadConfig();
  if (!fs.existsSync(config.databasePath)) {
    throw new Error(`База данных не найдена: ${config.databasePath}`);
  }
  const backupDir = path.resolve(REPO_ROOT, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(backupDir, `shop-${stamp}.db`);
  const db = new DatabaseSync(config.databasePath);
  try {
    db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  } finally {
    db.close();
  }
  const files = fs
    .readdirSync(backupDir)
    .filter((f) => /^shop-.*\.db$/.test(f))
    .sort()
    .reverse();
  for (const old of files.slice(14)) {
    fs.unlinkSync(path.join(backupDir, old));
  }
  log.info('Резервная копия создана', { file: target });
}

try {
  main();
} catch (err) {
  log.error('Не удалось создать резервную копию', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
}
