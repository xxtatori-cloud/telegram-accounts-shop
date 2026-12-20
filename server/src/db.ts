import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type SqlParam = string | number | null | Uint8Array;

/** Небольшая синхронная обёртка над встроенным node:sqlite. */
export class Database {
  readonly raw: DatabaseSync;
  readonly path: string;

  constructor(filePath: string) {
    this.path = filePath;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.raw = new DatabaseSync(filePath);
    this.raw.exec('PRAGMA journal_mode = WAL;');
    this.raw.exec('PRAGMA synchronous = NORMAL;');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    this.raw.exec('PRAGMA busy_timeout = 5000;');
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  run(sql: string, params: SqlParam[] = []): { changes: number; lastInsertRowid: number } {
    const res = this.raw.prepare(sql).run(...params);
    return { changes: Number(res.changes), lastInsertRowid: Number(res.lastInsertRowid) };
  }

  get<T>(sql: string, params: SqlParam[] = []): T | undefined {
    return this.raw.prepare(sql).get(...params) as T | undefined;
  }

  all<T>(sql: string, params: SqlParam[] = []): T[] {
    return this.raw.prepare(sql).all(...params) as T[];
  }

  /** Синхронная транзакция BEGIN IMMEDIATE. Вложенные вызовы не поддерживаются. */
  tx<T>(fn: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.raw.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.raw.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  close(): void {
    this.raw.close();
  }
}

/** Применяет SQL-миграции по порядку и записывает их в schema_migrations. */
export function runMigrations(db: Database, migrationsDir: string): string[] {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  );`);
  const applied = new Set(db.all<{ name: string }>('SELECT name FROM schema_migrations').map((r) => r.name));
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const newlyApplied: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(sql);
      db.run('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)', [file, nowIso()]);
      db.exec('COMMIT');
      newlyApplied.push(file);
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw new Error(`Ошибка миграции ${file}: ${(err as Error).message}`);
    }
  }
  return newlyApplied;
}

export function openDatabase(filePath: string, migrationsDir: string): Database {
  const db = new Database(filePath);
  runMigrations(db, migrationsDir);
  return db;
}

export function nowIso(): string {
  return new Date().toISOString();
}
