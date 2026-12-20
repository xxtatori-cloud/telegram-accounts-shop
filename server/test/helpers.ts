import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AppConfig } from '../src/config.js';
import { loadConfig } from '../src/config.js';
import { buildApp, type BuiltApp } from '../src/app.js';
import { signInitData, type TelegramUserPayload } from '../src/telegramAuth.js';

export const TEST_BOT_TOKEN = '123456:TEST_TOKEN_abcdefghijklmnopqrstuvwxyz';
export const ADMIN1 = 8666562783;
export const ADMIN2 = 8416457688;
export const BUYER1 = 700000001;
export const BUYER2 = 700000002;
export const BUYER3 = 700000003;
export const INTERNAL_KEY = 'test-internal-key-0123456789';
export const SESSION_KEY = 'test-session-key-0123456789abcdef';

export interface TestEnv {
  built: BuiltApp;
  config: AppConfig;
  tmpDir: string;
  close: (removeFiles?: boolean) => Promise<void>;
}

export async function createTestEnv(overrides: Partial<AppConfig> = {}): Promise<TestEnv> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-shop-test-'));
  const config = loadConfig({
    BOT_TOKEN: TEST_BOT_TOKEN,
    ADMIN_IDS: `${ADMIN1},${ADMIN2}`,
    DATABASE_URL: path.join(tmpDir, 'shop.db'),
    UPLOAD_DIR: path.join(tmpDir, 'uploads'),
    WEBAPP_URL: 'https://shop.example.test/app',
    SELLER_USERNAME: 'seller_test',
    SESSION_KEY,
    INTERNAL_API_KEY: INTERNAL_KEY,
    SESSION_SECRET: 'test-secret',
    BOT_DISABLED: 'true',
    ALLOW_DEV_AUTH: 'true',
    NODE_ENV: 'test',
    TG_API_ID: '12345',
    TG_API_HASH: 'test-hash',
    REVIEW_CHANNEL: '@otz_boley',
    REVIEW_CHANNEL_ID: '',
  });
  config.publicDir = path.join(tmpDir, 'public');
  Object.assign(config, overrides);
  const built = await buildApp(config);
  return {
    built,
    config,
    tmpDir,
    close: async (removeFiles = true) => {
      await built.close();
      if (removeFiles) fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

export function userPayload(id: number, username?: string | null, firstName = 'Тест'): TelegramUserPayload {
  return { id, first_name: firstName, username: username === undefined ? `user_${id}` : username ?? undefined };
}

export function authHeader(user: TelegramUserPayload, options: { authDate?: number } = {}): { authorization: string } {
  return { authorization: `tma ${signInitData(user, TEST_BOT_TOKEN, options)}` };
}

export interface ApiResult<T = any> {
  status: number;
  body: T;
  raw: string;
}

export async function api<T = any>(
  env: TestEnv,
  user: TelegramUserPayload | null,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  payload?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { ...extraHeaders };
  if (user) Object.assign(headers, authHeader(user));
  if (payload !== undefined && !(payload instanceof Buffer)) headers['content-type'] = 'application/json';
  const res = await env.built.app.inject({
    method,
    url,
    headers,
    payload: payload === undefined ? undefined : payload instanceof Buffer ? payload : JSON.stringify(payload),
  });
  let body: any = null;
  try {
    body = res.body ? JSON.parse(res.body) : null;
  } catch {
    body = null;
  }
  return { status: res.statusCode, body, raw: res.body };
}

export async function uploadFile(
  env: TestEnv,
  user: TelegramUserPayload | null,
  url: string,
  file: { buffer: Buffer; filename: string; contentType: string },
  headers: Record<string, string> = {},
): Promise<ApiResult> {
  const boundary = '----testboundary' + Math.random().toString(16).slice(2);
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const payload = Buffer.concat([head, file.buffer, tail]);
  const res = await env.built.app.inject({
    method: 'POST',
    url,
    headers: {
      ...(user ? authHeader(user) : {}),
      ...headers,
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'content-length': String(payload.length),
    },
    payload,
  });
  let body: any = null;
  try {
    body = JSON.parse(res.body);
  } catch {
    body = null;
  }
  return { status: res.statusCode, body, raw: res.body };
}

export function manualProduct(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: 'Аккаунт Россия Новорег',
    description: 'Свежий аккаунт без спам-блока.',
    extraInfo: 'Отвязан от номера.',
    imagePath: 'products/test.jpg',
    priceRub: 150,
    priceStars: 75,
    paymentMethods: ['card', 'stars'],
    cardNumber: '4111 1111 1111 1111',
    stock: 5,
    isAvailable: true,
    hasPremium: false,
    hasSpamBlock: false,
    accountType: 'new',
    country: 'Россия',
    regYear: 2025,
    deliveryMode: 'manual',
    loginPhone: null,
    ...overrides,
  };
}

export function autoProduct(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return manualProduct({
    title: 'Аккаунт Авто Новорег',
    priceRub: 990,
    priceStars: 450,
    stock: 1,
    deliveryMode: 'auto',
    loginPhone: '+79990000001',
    ...overrides,
  });
}

export const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
export const ZIP_BYTES = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00]);
