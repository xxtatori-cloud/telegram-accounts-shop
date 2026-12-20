import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeAny, z } from 'zod';
import { zodFieldErrors } from '@shop/shared';
import type { TelegramUserPayload } from './telegramAuth.js';
import { verifyInitData } from './telegramAuth.js';
import { AppError } from './errors.js';
import type { AppContext } from './context.js';

declare module 'fastify' {
  interface FastifyRequest {
    tgUser?: TelegramUserPayload;
    startParam?: string | null;
    authDate?: number;
  }
}

export function makeAuthHooks(ctx: AppContext) {
  const authenticate = async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    const header = req.headers.authorization || '';
    const match = /^tma\s+(.+)$/i.exec(header);
    if (!match) throw new AppError(401, 'AUTH_REQUIRED', 'Нужна авторизация Telegram. Откройте приложение через бота.');
    const verified = verifyInitData(match[1]!, ctx.config.botToken);
    if (!verified.ok) throw new AppError(verified.status, 'AUTH_ERROR', verified.error);
    req.tgUser = verified.user;
    req.startParam = verified.startParam;
    req.authDate = verified.authDate;
    ctx.upsertUser(verified.user);
  };

  const requireAdmin = async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    if (!req.tgUser) throw new AppError(401, 'AUTH_REQUIRED', 'Нужна авторизация Telegram.');
    if (!ctx.config.adminIds.has(String(req.tgUser.id))) {
      throw new AppError(403, 'ADMIN_ONLY', 'Доступ только для администраторов.');
    }
  };

  const adminHooks = [authenticate, requireAdmin];
  return { authenticate, requireAdmin, adminHooks };
}

export function currentUser(req: FastifyRequest): TelegramUserPayload {
  if (!req.tgUser) throw new AppError(401, 'AUTH_REQUIRED', 'Нужна авторизация Telegram.');
  return req.tgUser;
}

export function isAdmin(ctx: AppContext, req: FastifyRequest): boolean {
  return !!req.tgUser && ctx.config.adminIds.has(String(req.tgUser.id));
}

export function parseBody<T extends ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    const { fields, message } = zodFieldErrors(parsed.error);
    throw new AppError(422, 'VALIDATION_ERROR', message, fields);
  }
  return parsed.data;
}

export function parseId(raw: unknown, label = 'Идентификатор'): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new AppError(400, 'BAD_ID', `${label} указан неверно.`);
  return n;
}

export function parseOptionalBool(raw: unknown): boolean | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const v = String(raw).toLowerCase();
  if (['1', 'true', 'yes'].includes(v)) return true;
  if (['0', 'false', 'no'].includes(v)) return false;
  throw new AppError(400, 'BAD_QUERY', 'Неверный формат фильтра. Используйте 1 или 0.');
}

export function parseOptionalString(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const v = String(raw).trim();
  return v ? v : undefined;
}
