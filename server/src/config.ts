import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { DEFAULT_ADMIN_IDS, REVIEW_CHANNEL_DEFAULT } from '@shop/shared';

export const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = path.resolve(SERVER_ROOT, '..');

export interface AppConfig {
  nodeEnv: string;
  port: number;
  host: string;
  botToken: string;
  adminIds: Set<string>;
  webAppUrl: string;
  sellerUsername: string;
  databasePath: string;
  uploadDir: string;
  publicDir: string;
  migrationsDir: string;
  sessionSecret: string;
  sessionKey: string;
  internalApiKey: string;
  tgApiId: string;
  tgApiHash: string;
  reviewChannelId: string;
  reviewChannel: string;
  allowDevAuth: boolean;
  botDisabled: boolean;
}

/** Загружает .env из корня репозитория и из папки server (если файлы есть). */
export function loadDotenv(): void {
  for (const p of [path.join(REPO_ROOT, '.env'), path.join(SERVER_ROOT, '.env')]) {
    if (fs.existsSync(p)) dotenv.config({ path: p, override: false, quiet: true } as dotenv.DotenvConfigOptions);
  }
}

/** DATABASE_URL=./data/shop.db, sqlite:./data/shop.db или sqlite:///abs/path.db -> путь к файлу SQLite. */
export function resolveDatabasePath(raw: string): string {
  let value = (raw || '').trim();
  if (!value) value = path.join(REPO_ROOT, 'data', 'shop.db');
  if (/^postgres(ql)?:\/\//i.test(value)) {
    throw new Error('Поддерживается только SQLite. Укажите DATABASE_URL как путь к файлу, например ./data/shop.db');
  }
  value = value.replace(/^sqlite:(\/\/)?/i, '');
  if (!value) value = path.join(REPO_ROOT, 'data', 'shop.db');
  return path.isAbsolute(value) ? value : path.resolve(REPO_ROOT, value);
}

function resolveFromRepo(raw: string, fallback: string): string {
  const value = (raw || '').trim() || fallback;
  return path.isAbsolute(value) ? value : path.resolve(REPO_ROOT, value);
}

function parseBool(v: string | undefined, fallback = false): boolean {
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v.trim().toLowerCase());
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const adminIds = new Set(
    (env.ADMIN_IDS || DEFAULT_ADMIN_IDS.join(','))
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  if (adminIds.size === 0) throw new Error('ADMIN_IDS должен содержать хотя бы один Telegram ID.');

  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT указан неверно.');

  const sessionKey = (env.SESSION_KEY || '').trim();
  const internalApiKey = (env.INTERNAL_API_KEY || sessionKey).trim();

  return {
    nodeEnv: env.NODE_ENV || 'development',
    port,
    host: env.HOST || '0.0.0.0',
    botToken: (env.BOT_TOKEN || '').trim(),
    adminIds,
    webAppUrl: (env.WEBAPP_URL || 'http://localhost:3000').trim().replace(/\/+$/, ''),
    sellerUsername: (env.SELLER_USERNAME || '').trim(),
    databasePath: resolveDatabasePath(env.DATABASE_URL || ''),
    uploadDir: resolveFromRepo(env.UPLOAD_DIR || '', path.join(SERVER_ROOT, 'uploads')),
    publicDir: path.join(SERVER_ROOT, 'public'),
    migrationsDir: path.join(SERVER_ROOT, 'migrations'),
    sessionSecret: (env.SESSION_SECRET || '').trim(),
    sessionKey,
    internalApiKey,
    tgApiId: (env.TG_API_ID || '').trim(),
    tgApiHash: (env.TG_API_HASH || '').trim(),
    reviewChannelId: (env.REVIEW_CHANNEL_ID || '').trim(),
    reviewChannel: (env.REVIEW_CHANNEL || REVIEW_CHANNEL_DEFAULT).trim() || REVIEW_CHANNEL_DEFAULT,
    allowDevAuth: parseBool(env.ALLOW_DEV_AUTH, false),
    botDisabled: parseBool(env.BOT_DISABLED, false),
  };
}
