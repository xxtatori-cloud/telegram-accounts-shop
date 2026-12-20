import crypto from 'node:crypto';
import { safeEqual } from './crypto.js';

export interface TelegramUserPayload {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  photo_url?: string;
  is_premium?: boolean;
}

export type VerifyResult =
  | { ok: true; user: TelegramUserPayload; authDate: number; startParam: string | null; queryId: string | null }
  | { ok: false; status: number; error: string };

/** Проверка подписи Telegram WebApp initData (HMAC-SHA256) и срока auth_date. */
export function verifyInitData(initData: string, botToken: string, maxAgeSec = 86400): VerifyResult {
  if (!botToken) {
    return { ok: false, status: 503, error: 'Сервер не настроен: не задан BOT_TOKEN.' };
  }
  if (!initData || typeof initData !== 'string') {
    return { ok: false, status: 401, error: 'Нет данных авторизации Telegram. Откройте приложение через бота.' };
  }
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(initData);
  } catch {
    return { ok: false, status: 401, error: 'Некорректные данные авторизации Telegram.' };
  }
  const hash = params.get('hash') || '';
  if (!hash) return { ok: false, status: 401, error: 'В данных авторизации нет подписи.' };

  const pairs: string[] = [];
  const keys = [...params.keys()].filter((k) => k !== 'hash').sort();
  for (const key of keys) {
    for (const value of params.getAll(key)) pairs.push(`${key}=${value}`);
  }
  const dataCheckString = pairs.join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  if (!safeEqual(expected, hash.toLowerCase())) {
    return { ok: false, status: 401, error: 'Подпись Telegram не прошла проверку. Переоткройте приложение.' };
  }

  const authDate = Number(params.get('auth_date') || 0);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(authDate) || authDate <= 0) {
    return { ok: false, status: 401, error: 'В данных авторизации нет времени входа.' };
  }
  if (now - authDate > maxAgeSec) {
    return { ok: false, status: 401, error: 'Сессия устарела. Закройте и снова откройте приложение.' };
  }
  if (authDate - now > 300) {
    return { ok: false, status: 401, error: 'Некорректное время входа. Проверьте часы на устройстве.' };
  }

  let user: TelegramUserPayload;
  try {
    user = JSON.parse(params.get('user') || 'null') as TelegramUserPayload;
  } catch {
    return { ok: false, status: 401, error: 'Не удалось прочитать данные пользователя Telegram.' };
  }
  if (!user || !Number.isFinite(Number(user.id))) {
    return { ok: false, status: 401, error: 'В данных авторизации нет пользователя Telegram.' };
  }
  user.id = Number(user.id);
  return {
    ok: true,
    user,
    authDate,
    startParam: params.get('start_param') || null,
    queryId: params.get('query_id') || null,
  };
}

/** Создаёт подписанный initData. Используется в /api/dev/auth (только при ALLOW_DEV_AUTH=true) и в тестах. */
export function signInitData(
  user: TelegramUserPayload,
  botToken: string,
  options: { authDate?: number; startParam?: string; queryId?: string } = {},
): string {
  const params = new URLSearchParams();
  params.set('auth_date', String(options.authDate ?? Math.floor(Date.now() / 1000)));
  params.set('query_id', options.queryId ?? 'AAHdF6IQAAAAAN0XohDhrOrc');
  if (options.startParam) params.set('start_param', options.startParam);
  params.set('user', JSON.stringify(user));
  const keys = [...params.keys()].sort();
  const dataCheckString = keys.map((k) => `${k}=${params.get(k)}`).join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  params.set('hash', hash);
  return params.toString();
}
