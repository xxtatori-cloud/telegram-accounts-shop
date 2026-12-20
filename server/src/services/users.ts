import { nowIso, type Database } from '../db.js';
import type { UserRow } from '../rows.js';

export interface TelegramUserLike {
  id: number;
  username?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  language_code?: string | null;
  photo_url?: string | null;
}

/** Создаёт или обновляет пользователя по данным Telegram. is_admin в БД не хранится. */
export function upsertUser(db: Database, user: TelegramUserLike): UserRow {
  const now = nowIso();
  db.run(
    `INSERT INTO users (telegram_id, username, first_name, last_name, language_code, photo_url, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(telegram_id) DO UPDATE SET
       username = excluded.username,
       first_name = COALESCE(excluded.first_name, users.first_name),
       last_name = COALESCE(excluded.last_name, users.last_name),
       language_code = COALESCE(excluded.language_code, users.language_code),
       photo_url = COALESCE(excluded.photo_url, users.photo_url),
       last_seen_at = excluded.last_seen_at`,
    [
      Number(user.id),
      user.username ?? null,
      user.first_name ?? null,
      user.last_name ?? null,
      user.language_code ?? null,
      user.photo_url ?? null,
      now,
      now,
    ],
  );
  return getUser(db, Number(user.id))!;
}

export function getUser(db: Database, telegramId: number): UserRow | undefined {
  return db.get<UserRow>('SELECT * FROM users WHERE telegram_id = ?', [telegramId]);
}

export function touchLastSeen(db: Database, telegramId: number): void {
  db.run('UPDATE users SET last_seen_at = ? WHERE telegram_id = ?', [nowIso(), telegramId]);
}
