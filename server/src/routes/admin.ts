import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  PAYMENT_LABELS,
  PAYMENT_METHODS,
  ORDER_STATUSES,
  parseChannelRef,
  parseTelegramUsername,
  productInputSchema,
  zodFieldErrors,
} from '@shop/shared';
import type { AppContext } from '../context.js';
import { AppError } from '../errors.js';
import { makeAuthHooks, parseBody, parseId, parseOptionalString } from '../http.js';
import { log } from '../logger.js';

const settingsPatchSchema = z.object({
  shopName: z.string().trim().min(1, 'Укажите название магазина.').max(80, 'Название магазина слишком длинное.').optional(),
  welcomeText: z.string().trim().max(600, 'Текст приветствия слишком длинный.').optional(),
  sellerContact: z
    .string()
    .trim()
    .max(120, 'Контакт слишком длинный.')
    .refine((v) => v === '' || parseTelegramUsername(v) !== null, 'Укажите username, @username или ссылку https://t.me/username.')
    .optional(),
  sellerContactSecondary: z
    .string()
    .trim()
    .max(120, 'Контакт слишком длинный.')
    .refine((v) => v === '' || parseTelegramUsername(v) !== null, 'Укажите username, @username или ссылку https://t.me/username.')
    .optional(),
  supportContact: z
    .string()
    .trim()
    .max(120, 'Контакт слишком длинный.')
    .refine((v) => v === '' || parseTelegramUsername(v) !== null, 'Укажите username, @username или ссылку https://t.me/username.')
    .optional(),
  reviewChannel: z
    .string()
    .trim()
    .min(1, 'Укажите канал отзывов.')
    .max(150, 'Ссылка на канал слишком длинная.')
    .refine((v) => parseChannelRef(v) !== null, 'Укажите @username канала, ссылку https://t.me/username или числовой ID вида -100...')
    .optional(),
  reviewChannelId: z
    .string()
    .trim()
    .max(30, 'ID канала слишком длинный.')
    .refine((v) => v === '' || /^-?\d{5,}$/.test(v), 'Числовой ID канала должен состоять из цифр, например -1001234567890.')
    .optional(),
  reviewsEnabled: z.boolean().optional(),
});

const uploadMax = {
  photo: 5 * 1024 * 1024,
  manual: 20 * 1024 * 1024,
  multipartLimit: 25 * 1024 * 1024,
};

function detectImage(buf: Buffer): 'jpg' | 'png' | 'webp' | 'gif' | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf.length >= 6 && ['GIF87a', 'GIF89a'].includes(buf.toString('ascii', 0, 6))) return 'gif';
  return null;
}

function isZip(buf: Buffer): boolean {
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) return false;
  const a = buf[2]!;
  const b = buf[3]!;
  return (a === 0x03 && b === 0x04) || (a === 0x05 && b === 0x06) || (a === 0x07 && b === 0x08);
}

interface ReceivedFile {
  buffer: Buffer;
  filename: string;
  mimetype: string;
}

async function receiveFile(req: FastifyRequest): Promise<ReceivedFile> {
  if (!req.isMultipart()) {
    throw new AppError(400, 'MULTIPART_REQUIRED', 'Отправьте файл в формате multipart/form-data в поле file.');
  }
  let part;
  try {
    part = await req.file();
  } catch (err) {
    const code = (err as { code?: string }).code ?? '';
    if (code === 'FST_REQ_FILE_TOO_LARGE' || /too large/i.test(String((err as Error).message))) {
      throw new AppError(413, 'FILE_TOO_LARGE', 'Файл слишком большой.');
    }
    throw new AppError(400, 'UPLOAD_ERROR', 'Не удалось прочитать файл. Попробуйте ещё раз.');
  }
  if (!part || part.fieldname !== 'file') {
    throw new AppError(400, 'FILE_REQUIRED', 'Выберите файл для загрузки (поле file).');
  }
  let buffer: Buffer;
  try {
    buffer = await part.toBuffer();
  } catch (err) {
    const code = (err as { code?: string }).code ?? '';
    if (code === 'FST_REQ_FILE_TOO_LARGE' || /too large|limit/i.test(String((err as Error).message))) {
      throw new AppError(413, 'FILE_TOO_LARGE', 'Файл слишком большой.');
    }
    throw new AppError(400, 'UPLOAD_ERROR', 'Не удалось прочитать файл. Попробуйте ещё раз.');
  }
  if (part.file.truncated) throw new AppError(413, 'FILE_TOO_LARGE', 'Файл слишком большой.');
  if (buffer.length === 0) throw new AppError(400, 'FILE_EMPTY', 'Файл пустой. Выберите другой файл.');
  return { buffer, filename: part.filename || 'file', mimetype: part.mimetype || 'application/octet-stream' };
}

function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  return `"${s.replace(/"/g, '""')}"`;
}

export async function registerAdminRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { adminHooks } = makeAuthHooks(ctx);
  const admin = { preHandler: adminHooks };

  // ---------- Загрузка файлов ----------
  app.post('/api/admin/uploads', admin, async (req) => {
    const file = await receiveFile(req);
    if (file.buffer.length > uploadMax.photo) throw new AppError(413, 'FILE_TOO_LARGE', 'Фото больше 5 МБ. Сожмите изображение и попробуйте снова.');
    const ext = detectImage(file.buffer);
    if (!ext || !['jpg', 'png', 'webp'].includes(ext)) {
      throw new AppError(415, 'UNSUPPORTED_IMAGE', 'Поддерживаются только изображения JPEG, PNG и WebP.');
    }
    const dir = path.join(ctx.config.uploadDir, 'products');
    await fs.promises.mkdir(dir, { recursive: true });
    const name = `${crypto.randomUUID()}.${ext}`;
    await fs.promises.writeFile(path.join(dir, name), file.buffer);
    return { path: `products/${name}`, url: `/uploads/products/${name}` };
  });

  app.post('/api/admin/uploads/manual', admin, async (req) => {
    const file = await receiveFile(req);
    if (file.buffer.length > uploadMax.manual) {
      throw new AppError(413, 'FILE_TOO_LARGE', 'Файл для ручной выдачи больше 20 МБ.');
    }
    const imageExt = detectImage(file.buffer);
    const zip = isZip(file.buffer);
    let ext: string;
    let kind: 'image' | 'archive';
    if (imageExt) {
      ext = imageExt === 'jpg' ? 'jpg' : imageExt;
      kind = 'image';
    } else if (zip) {
      ext = 'zip';
      kind = 'archive';
    } else {
      throw new AppError(415, 'UNSUPPORTED_MANUAL_FILE', 'Приложите изображение (PNG, JPEG, WebP) или ZIP-архив TData.');
    }
    const dir = path.join(ctx.config.uploadDir, 'manual');
    await fs.promises.mkdir(dir, { recursive: true });
    const name = `${crypto.randomUUID()}.${ext}`;
    await fs.promises.writeFile(path.join(dir, name), file.buffer);
    return {
      path: `manual/${name}`,
      url: `/uploads/manual/${name}`,
      name: path.basename(file.filename).slice(0, 120),
      kind,
      size: file.buffer.length,
    };
  });

  // ---------- Товары ----------
  app.get('/api/admin/products', admin, async (req) => {
    const q = (req.query ?? {}) as Record<string, unknown>;
    const rawFilter = parseOptionalString(q.filter);
    if (rawFilter && !['published', 'hidden', 'deleted', 'all'].includes(rawFilter)) {
      throw new AppError(400, 'BAD_QUERY', 'Фильтр указан неверно.');
    }
    const includeHidden = ['1', 'true'].includes(String(q.includeHidden ?? '').toLowerCase());
    const includeDeleted = ['1', 'true'].includes(String(q.includeDeleted ?? '').toLowerCase());
    return {
      items: ctx.products.listAdmin({
        includeHidden,
        includeDeleted,
        filter: rawFilter as 'published' | 'hidden' | 'deleted' | 'all' | undefined,
      }),
    };
  });

  app.post('/api/admin/products', admin, async (req) => {
    const parsed = productInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const { fields, message } = zodFieldErrors(parsed.error);
      throw new AppError(422, 'VALIDATION_ERROR', message, fields);
    }
    const row = ctx.products.create(parsed.data, req.tgUser!.id);
    return { product: ctx.products.toAdmin(row) };
  });

  app.get('/api/admin/products/:id', admin, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Товар');
    return { product: ctx.products.getAdminDetail(id) };
  });

  app.patch('/api/admin/products/:id', admin, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Товар');
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      throw new AppError(400, 'BAD_BODY', 'Передайте объект с изменяемыми полями товара.');
    }
    const row = ctx.products.update(id, req.body);
    return { product: ctx.products.toAdmin(row) };
  });

  app.delete('/api/admin/products/:id', admin, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Товар');
    const row = ctx.products.softDelete(id);
    return { product: ctx.products.toAdmin(row) };
  });

  app.post('/api/admin/products/:id/restore', admin, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Товар');
    const row = ctx.products.restore(id);
    return { product: ctx.products.toAdmin(row) };
  });

  app.post('/api/admin/products/:id/toggle-availability', admin, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Товар');
    const row = ctx.products.toggleAvailability(id);
    return { product: ctx.products.toAdmin(row) };
  });

  app.post('/api/admin/products/:id/publish', admin, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Товар');
    const row = ctx.products.publish(id);
    return { product: ctx.products.toAdmin(row) };
  });

  app.post('/api/admin/products/:id/unpublish', admin, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Товар');
    const row = ctx.products.unpublish(id);
    return { product: ctx.products.toAdmin(row) };
  });

  // ---------- Привязка входа (программа доступа) ----------
  app.post('/api/admin/products/:id/access/start', admin, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Товар');
    const result = ctx.access.startBind(id);
    return { jobId: result.jobId, product: ctx.products.toAdmin(ctx.products.requireRow(id)) };
  });

  app.post('/api/admin/products/:id/access/confirm', admin, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Товар');
    const body = parseBody(
      z.object({
        code: z.union([z.string(), z.number()], { invalid_type_error: 'Введите код из Telegram.' }),
        cloudPassword: z.string().max(256, 'Облачный пароль слишком длинный.').nullable().optional(),
      }),
      req.body,
    );
    const result = ctx.access.confirmBind(id, { code: String(body.code), cloudPassword: body.cloudPassword ?? null });
    return { jobId: result.jobId, product: ctx.products.toAdmin(ctx.products.requireRow(id)) };
  });

  // ---------- Заказы ----------
  app.get('/api/admin/orders/export.csv', admin, async (req, reply) => {
    const q = (req.query ?? {}) as Record<string, unknown>;
    const orders = ctx.orders.listAdminOrders({
      status: parseOptionalString(q.status) as (typeof ORDER_STATUSES)[number] | undefined,
      paymentMethod: parseOptionalString(q.paymentMethod) as (typeof PAYMENT_METHODS)[number] | undefined,
      query: parseOptionalString(q.query),
      limit: 1000,
    });
    const header = [
      'ID заказа',
      'Дата создания',
      'Покупатель ID',
      'Username',
      'Имя',
      'Товар',
      'Цена RUB',
      'Цена Stars',
      'Способ оплаты',
      'Статус',
      'Этап выдачи',
      'Подтвердил ID',
      'Подтверждён',
      'Отзыв оставлен',
      'Заметка',
    ];
    const lines = [header.map(csvCell).join(';')];
    for (const o of orders) {
      const name = [o.buyer.firstName, o.buyer.lastName].filter(Boolean).join(' ');
      lines.push(
        [
          o.id,
          o.createdAt,
          o.userId,
          o.buyer.username ? `@${o.buyer.username}` : '',
          name,
          o.productTitle,
          o.priceRub ?? '',
          o.priceStars ?? '',
          PAYMENT_LABELS[o.paymentMethod],
          o.status,
          o.deliveryStage ?? '',
          o.confirmedBy ?? '',
          o.confirmedAt ?? '',
          o.reviewLeft ? 'да' : 'нет',
          o.note ?? '',
        ]
          .map(csvCell)
          .join(';'),
      );
    }
    reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="orders.csv"')
      .send('\uFEFF' + lines.join('\r\n'));
  });

  app.get('/api/admin/orders', admin, async (req) => {
    const q = (req.query ?? {}) as Record<string, unknown>;
    const status = parseOptionalString(q.status);
    if (status && !ORDER_STATUSES.includes(status as (typeof ORDER_STATUSES)[number])) {
      throw new AppError(400, 'BAD_QUERY', 'Статус заказа указан неверно.');
    }
    const paymentMethod = parseOptionalString(q.paymentMethod);
    if (paymentMethod && !PAYMENT_METHODS.includes(paymentMethod as (typeof PAYMENT_METHODS)[number])) {
      throw new AppError(400, 'BAD_QUERY', 'Способ оплаты указан неверно.');
    }
    return {
      items: ctx.orders.listAdminOrders({
        status: status as (typeof ORDER_STATUSES)[number] | undefined,
        paymentMethod: paymentMethod as (typeof PAYMENT_METHODS)[number] | undefined,
        query: parseOptionalString(q.query),
      }),
    };
  });

  app.get('/api/admin/orders/:id', admin, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Заказ');
    return { order: ctx.orders.getAdminOrder(id) };
  });

  app.post('/api/admin/orders/:id/confirm', admin, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Заказ');
    const result = await ctx.orders.confirmOrder(id, req.tgUser!.id);
    return { order: ctx.orders.getAdminOrder(id), alreadyConfirmed: result.alreadyConfirmed };
  });

  app.post('/api/admin/orders/:id/reject', admin, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Заказ');
    const body = parseBody(z.object({ reason: z.string().trim().max(1000, 'Причина слишком длинная.').optional() }), req.body);
    const result = await ctx.orders.rejectOrder(id, req.tgUser!.id, body.reason);
    return { order: ctx.orders.getAdminOrder(id), alreadyRejected: result.alreadyRejected };
  });

  app.post('/api/admin/orders/:id/note', admin, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Заказ');
    const body = parseBody(z.object({ note: z.string().max(1000, 'Заметка слишком длинная.').nullable().optional() }), req.body);
    await ctx.orders.setNote(id, body.note ?? null);
    return { order: ctx.orders.getAdminOrder(id) };
  });

  app.post('/api/admin/orders/:id/resend-number', admin, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Заказ');
    await ctx.orders.resendNumber(id, req.tgUser!.id);
    return { order: ctx.orders.getAdminOrder(id) };
  });

  app.post('/api/admin/orders/:id/manual-deliver', admin, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Заказ');
    await ctx.orders.manualDeliverOrder(id, req.tgUser!.id);
    return { order: ctx.orders.getAdminOrder(id) };
  });

  // ---------- Статистика и платежи ----------
  app.get('/api/admin/stats', admin, async () => ctx.stats.getStats());
  app.get('/api/admin/payments', admin, async () => ctx.orders.getPaymentsSummary());

  // ---------- Отзывы ----------
  app.get('/api/admin/reviews', admin, async () => ({ items: ctx.reviews.listAdmin() }));

  app.delete('/api/admin/reviews/:id', admin, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Отзыв');
    ctx.reviews.hideFromAdmin(id);
    return { ok: true };
  });

  // ---------- Настройки ----------
  app.get('/api/admin/settings', admin, async () => ({ settings: ctx.settings.getAdminSettings() }));

  app.patch('/api/admin/settings', admin, async (req) => {
    const parsed = settingsPatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const { fields, message } = zodFieldErrors(parsed.error);
      throw new AppError(422, 'VALIDATION_ERROR', message, fields);
    }
    const b = parsed.data;
    const updates: Record<string, string> = {};
    if (b.shopName !== undefined) updates.shop_name = b.shopName;
    if (b.welcomeText !== undefined) updates.welcome_text = b.welcomeText;
    if (b.sellerContact !== undefined) updates.seller_contact = b.sellerContact;
    if (b.sellerContactSecondary !== undefined) updates.seller_contact_secondary = b.sellerContactSecondary;
    if (b.supportContact !== undefined) updates.support_contact = b.supportContact;
    if (b.reviewChannel !== undefined) {
      const prev = ctx.settings.get('review_channel', '');
      updates.review_channel = b.reviewChannel;
      if (b.reviewChannel !== prev && b.reviewChannelId === undefined) updates.review_channel_id = '';
    }
    if (b.reviewChannelId !== undefined) updates.review_channel_id = b.reviewChannelId;
    if (b.reviewsEnabled !== undefined) updates.reviews_enabled = b.reviewsEnabled ? '1' : '0';
    if (Object.keys(updates).length > 0) ctx.settings.setMany(updates);
    return { settings: ctx.settings.getAdminSettings() };
  });

  app.post('/api/admin/settings/check-channel', admin, async () => {
    const check = await ctx.messenger.checkChannel();
    log.info('Проверка канала отзывов', { ok: check.ok, channelId: check.channelId });
    return { check, settings: ctx.settings.getAdminSettings() };
  });
}
