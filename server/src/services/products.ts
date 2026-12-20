import {
  PHONE_REQUIRED_ERROR,
  buildPurchaseMessage,
  isProductPublic,
  normalizeCard,
  normalizePhone,
  productInputSchema,
  productPatchSchema,
  zodFieldErrors,
  type PaymentMethod,
  type ProductInput,
  type ProductPatch,
} from '@shop/shared';
import type { AppConfig } from '../config.js';
import { nowIso, type Database, type SqlParam } from '../db.js';
import { AppError } from '../errors.js';
import type { AccessJobRow, ProductRow } from '../rows.js';
import type { SettingsService } from '../settings.js';

export function uploadUrl(relativePath: string | null | undefined): string | null {
  if (!relativePath) return null;
  return `/uploads/${relativePath.split('/').map(encodeURIComponent).join('/')}`;
}

export interface CatalogFilters {
  query?: string;
  country?: string;
  accountType?: 'new' | 'old';
  premium?: boolean;
  spamBlock?: boolean;
  sort?: 'new' | 'price_asc' | 'price_desc' | 'sales';
  limit?: number;
  offset?: number;
}

export interface AdminProductFilters {
  includeHidden?: boolean;
  includeDeleted?: boolean;
  filter?: 'published' | 'hidden' | 'deleted' | 'all';
}

export interface ProductPreview {
  id: number;
  title: string;
  description: string;
  extraInfo: string | null;
  imageUrl: string | null;
  priceRub: number | null;
  priceStars: number | null;
  paymentMethods: PaymentMethod[];
  stock: number;
  isAvailable: boolean;
  isPublished: boolean;
  isPublic: boolean;
  isDeleted: boolean;
  hasPremium: boolean;
  hasSpamBlock: boolean;
  accountType: 'new' | 'old';
  country: string;
  regYear: number;
  deliveryMode: 'auto' | 'manual';
  viewsCount: number;
  salesCount: number;
  createdAt: string;
  purchasePreviews: Partial<Record<PaymentMethod, string>>;
}

export interface AdminProduct extends ProductPreview {
  cardNumber: string | null;
  loginPhone: string | null;
  manualAttachmentPath: string | null;
  manualAttachmentUrl: string | null;
  accessState: 'empty' | 'ready' | 'reserved' | 'sold';
  createdBy: number;
  updatedAt: string;
  deletedAt: string | null;
  hasSession: boolean;
  accessJob: {
    id: number;
    type: 'bind_request' | 'bind_confirm';
    status: 'pending' | 'processing' | 'done' | 'error';
    error: string | null;
    createdAt: string;
    updatedAt: string;
  } | null;
}

export function parsePaymentMethods(raw: string): PaymentMethod[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed.filter((m): m is PaymentMethod => m === 'card' || m === 'stars');
  } catch {
    // ignore
  }
  return [];
}

export function buildSearchText(title: string, description: string, extraInfo: string | null): string {
  return [title, description, extraInfo ?? ''].join(' ').toLocaleLowerCase('ru').replace(/\s+/g, ' ').trim();
}

const PUBLIC_CONDITION = 'is_deleted = 0 AND is_published = 1 AND is_available = 1 AND stock > 0';

export class ProductService {
  private readonly viewSeen = new Map<string, number>();

  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
    private readonly settings: SettingsService,
  ) {}

  toPreview(row: ProductRow): ProductPreview {
    const methods = parsePaymentMethods(row.payment_methods);
    const prices = { priceRub: row.price_rub, priceStars: row.price_stars };
    const purchasePreviews: Partial<Record<PaymentMethod, string>> = {};
    for (const m of methods) purchasePreviews[m] = buildPurchaseMessage(row.title, m, prices);
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      extraInfo: row.extra_info,
      imageUrl: uploadUrl(row.image_path),
      priceRub: row.price_rub,
      priceStars: row.price_stars,
      paymentMethods: methods,
      stock: row.stock,
      isAvailable: !!row.is_available,
      isPublished: !!row.is_published,
      isPublic: isProductPublic({
        isPublished: !!row.is_published,
        isAvailable: !!row.is_available,
        stock: row.stock,
        isDeleted: !!row.is_deleted,
      }),
      isDeleted: !!row.is_deleted,
      hasPremium: !!row.has_premium,
      hasSpamBlock: !!row.has_spam_block,
      accountType: row.account_type,
      country: row.country,
      regYear: row.reg_year,
      deliveryMode: row.delivery_mode,
      viewsCount: row.views_count,
      salesCount: row.sales_count,
      createdAt: row.created_at,
      purchasePreviews,
    };
  }

  latestJob(productId: number): AccessJobRow | undefined {
    return this.db.get<AccessJobRow>('SELECT * FROM access_jobs WHERE product_id = ? ORDER BY id DESC LIMIT 1', [productId]);
  }

  toAdmin(row: ProductRow): AdminProduct {
    const preview = this.toPreview(row);
    const job = this.latestJob(row.id);
    const hasSession = !!this.db.get('SELECT 1 AS x FROM telegram_sessions WHERE product_id = ?', [row.id]);
    return {
      ...preview,
      cardNumber: row.card_number,
      loginPhone: row.login_phone,
      manualAttachmentPath: row.manual_attachment_path,
      manualAttachmentUrl: uploadUrl(row.manual_attachment_path),
      accessState: row.access_state,
      createdBy: row.created_by,
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at,
      hasSession,
      accessJob: job
        ? {
            id: job.id,
            type: job.type,
            status: job.status,
            error: job.error,
            createdAt: job.created_at,
            updatedAt: job.updated_at,
          }
        : null,
    };
  }

  getRow(id: number): ProductRow | undefined {
    return this.db.get<ProductRow>('SELECT * FROM products WHERE id = ?', [id]);
  }

  requireRow(id: number): ProductRow {
    const row = this.getRow(id);
    if (!row) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Товар не найден.');
    return row;
  }

  listPublic(filters: CatalogFilters): { items: ProductPreview[]; total: number; limit: number; offset: number } {
    const where: string[] = [PUBLIC_CONDITION];
    const params: SqlParam[] = [];

    const q = (filters.query ?? '').trim().toLocaleLowerCase('ru');
    if (q) {
      const escaped = q.replace(/[\\%_]/g, '\\$&');
      where.push(`search_text LIKE ? ESCAPE '\\'`);
      params.push(`%${escaped}%`);
    }
    if (filters.country) {
      where.push('country = ? COLLATE NOCASE');
      params.push(filters.country.trim());
    }
    if (filters.accountType) {
      where.push('account_type = ?');
      params.push(filters.accountType);
    }
    if (filters.premium !== undefined) {
      where.push('has_premium = ?');
      params.push(filters.premium ? 1 : 0);
    }
    if (filters.spamBlock !== undefined) {
      where.push('has_spam_block = ?');
      params.push(filters.spamBlock ? 1 : 0);
    }

    const orderBy =
      filters.sort === 'price_asc'
        ? 'COALESCE(price_rub, price_stars, 0) ASC, id DESC'
        : filters.sort === 'price_desc'
          ? 'COALESCE(price_rub, price_stars, 0) DESC, id DESC'
          : filters.sort === 'sales'
            ? 'sales_count DESC, id DESC'
            : 'created_at DESC, id DESC';

    const limit = Math.min(Math.max(Number(filters.limit) || 24, 1), 100);
    const offset = Math.max(Number(filters.offset) || 0, 0);
    const whereSql = where.join(' AND ');

    const total = this.db.get<{ c: number }>(`SELECT COUNT(*) AS c FROM products WHERE ${whereSql}`, params)?.c ?? 0;
    const rows = this.db.all<ProductRow>(`SELECT * FROM products WHERE ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`, [
      ...params,
      limit,
      offset,
    ]);
    return { items: rows.map((r) => this.toPreview(r)), total, limit, offset };
  }

  listAdmin(filters: AdminProductFilters): AdminProduct[] {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (filters.filter === 'deleted') {
      where.push('is_deleted = 1');
    } else if (filters.filter === 'published') {
      where.push(PUBLIC_CONDITION);
    } else if (filters.filter === 'hidden') {
      where.push(`is_deleted = 0 AND NOT (${PUBLIC_CONDITION})`);
    } else {
      if (!filters.includeDeleted) where.push('is_deleted = 0');
      if (!filters.includeHidden) where.push(PUBLIC_CONDITION);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.db.all<ProductRow>(`SELECT * FROM products ${whereSql} ORDER BY created_at DESC, id DESC LIMIT 1000`, params);
    return rows.map((r) => this.toAdmin(r));
  }

  getAdminDetail(id: number): AdminProduct & {
    sales: Array<{
      id: number;
      createdAt: string;
      confirmedAt: string | null;
      confirmedBy: number | null;
      priceRub: number | null;
      priceStars: number | null;
      paymentMethod: PaymentMethod;
      buyer: { telegramId: number; username: string | null; firstName: string | null; lastName: string | null };
      status: string;
    }>;
  } {
    const row = this.requireRow(id);
    const sales = this.db
      .all<{
        id: number;
        created_at: string;
        confirmed_at: string | null;
        confirmed_by: number | null;
        price_rub_snapshot: number | null;
        price_stars_snapshot: number | null;
        payment_method: PaymentMethod;
        status: string;
        user_id: number;
        username: string | null;
        first_name: string | null;
        last_name: string | null;
      }>(
        `SELECT o.id, o.created_at, o.confirmed_at, o.confirmed_by, o.price_rub_snapshot, o.price_stars_snapshot,
                o.payment_method, o.status, o.user_id, u.username, u.first_name, u.last_name
         FROM orders o LEFT JOIN users u ON u.telegram_id = o.user_id
         WHERE o.product_id = ? AND o.status = 'confirmed'
         ORDER BY o.confirmed_at DESC, o.id DESC`,
        [id],
      )
      .map((s) => ({
        id: s.id,
        createdAt: s.created_at,
        confirmedAt: s.confirmed_at,
        confirmedBy: s.confirmed_by,
        priceRub: s.price_rub_snapshot,
        priceStars: s.price_stars_snapshot,
        paymentMethod: s.payment_method,
        status: s.status,
        buyer: {
          telegramId: s.user_id,
          username: s.username,
          firstName: s.first_name,
          lastName: s.last_name,
        },
      }));
    return { ...this.toAdmin(row), sales };
  }

  /** Карточка товара для покупателя или админа. Просмотр учитывается один раз в 30 минут и не для админа. */
  getForViewer(id: number, viewerId: number, isAdmin: boolean): { product: ProductPreview | AdminProduct; viewCounted: boolean } {
    let row = this.getRow(id);
    if (!row || (!isAdmin && !isProductPublic({
      isPublished: !!row.is_published,
      isAvailable: !!row.is_available,
      stock: row.stock,
      isDeleted: !!row.is_deleted,
    }))) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Товар не найден или уже недоступен.');
    }
    let viewCounted = false;
    if (!isAdmin && this.shouldCountView(viewerId, id)) {
      this.db.run('UPDATE products SET views_count = views_count + 1 WHERE id = ?', [id]);
      row = this.getRow(id)!;
      viewCounted = true;
    }
    return { product: isAdmin ? this.toAdmin(row) : this.toPreview(row), viewCounted };
  }

  private shouldCountView(userId: number, productId: number): boolean {
    const key = `${userId}:${productId}`;
    const now = Date.now();
    const last = this.viewSeen.get(key);
    if (last !== undefined && now - last < 30 * 60 * 1000) return false;
    this.viewSeen.set(key, now);
    if (this.viewSeen.size > 20000) {
      for (const [k, ts] of this.viewSeen) {
        if (now - ts > 30 * 60 * 1000) this.viewSeen.delete(k);
      }
    }
    return true;
  }

  create(input: ProductInput, adminId: number): ProductRow {
    const now = nowIso();
    const isAuto = input.deliveryMode === 'auto';
    const methods = [...new Set(input.paymentMethods)];
    const phone = input.loginPhone ? (isAuto ? normalizePhone(input.loginPhone) : input.loginPhone.trim()) : null;
    const card = methods.includes('card') ? normalizeCard(input.cardNumber ?? '') : null;
    const published = input.stock > 0 && input.isPublished ? 1 : 0;
    const res = this.db.run(
      `INSERT INTO products (
        title, description, extra_info, search_text, image_path, price_rub, price_stars, payment_methods, card_number,
        stock, is_available, is_published, is_deleted, has_premium, has_spam_block, account_type, country, reg_year,
        login_phone, delivery_mode, manual_attachment_path, access_state, views_count, sales_count,
        created_by, created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, 'empty', 0, 0, ?, ?, ?, NULL)`,
      [
        input.title,
        input.description,
        input.extraInfo,
        buildSearchText(input.title, input.description, input.extraInfo),
        input.imagePath,
        input.priceRub,
        input.priceStars,
        JSON.stringify(methods),
        card,
        input.stock,
        input.isAvailable ? 1 : 0,
        published,
        input.hasPremium ? 1 : 0,
        input.hasSpamBlock ? 1 : 0,
        input.accountType,
        input.country,
        input.regYear,
        phone,
        input.deliveryMode,
        isAuto ? null : input.manualAttachmentPath,
        adminId,
        now,
        now,
      ],
    );
    return this.requireRow(res.lastInsertRowid);
  }

  update(id: number, rawPatch: ProductPatch): ProductRow {
    const current = this.requireRow(id);
    const patchParsed = productPatchSchema.safeParse(rawPatch);
    if (!patchParsed.success) {
      const { fields, message } = zodFieldErrors(patchParsed.error);
      throw new AppError(422, 'VALIDATION_ERROR', message, fields);
    }
    const patch = patchParsed.data;

    const currentMethods = parsePaymentMethods(current.payment_methods);
    const nextStock = patch.stock ?? current.stock;
    const stockWasZero = current.stock === 0;
    const autoRepublish = stockWasZero && nextStock > 0 && !patch.isPublished ? true : !!current.is_published;
    const nextPublished = patch.isPublished !== undefined ? patch.isPublished : autoRepublish;

    const candidate = {
      title: patch.title ?? current.title,
      description: patch.description ?? current.description,
      extraInfo: patch.extraInfo !== undefined ? patch.extraInfo : current.extra_info,
      imagePath: patch.imagePath ?? current.image_path,
      priceRub: patch.priceRub !== undefined ? patch.priceRub : current.price_rub,
      priceStars: patch.priceStars !== undefined ? patch.priceStars : current.price_stars,
      paymentMethods: patch.paymentMethods ?? currentMethods,
      cardNumber: patch.cardNumber !== undefined ? patch.cardNumber : current.card_number,
      stock: nextStock,
      isAvailable: patch.isAvailable ?? !!current.is_available,
      isPublished: nextStock > 0 && nextPublished,
      hasPremium: patch.hasPremium ?? !!current.has_premium,
      hasSpamBlock: patch.hasSpamBlock ?? !!current.has_spam_block,
      accountType: patch.accountType ?? current.account_type,
      country: patch.country ?? current.country,
      regYear: patch.regYear ?? current.reg_year,
      deliveryMode: patch.deliveryMode ?? current.delivery_mode,
      loginPhone: patch.loginPhone !== undefined ? patch.loginPhone : current.login_phone,
      manualAttachmentPath: patch.manualAttachmentPath !== undefined ? patch.manualAttachmentPath : current.manual_attachment_path,
    };

    const parsed = productInputSchema.safeParse(candidate);
    if (!parsed.success) {
      const { fields, message } = zodFieldErrors(parsed.error);
      throw new AppError(422, 'VALIDATION_ERROR', message, fields);
    }
    const data = parsed.data;
    const newMode = data.deliveryMode;
    const newPhone = data.loginPhone ? (newMode === 'auto' ? normalizePhone(data.loginPhone) : data.loginPhone.trim()) : null;
    const identityChanged = newMode !== current.delivery_mode || (newMode === 'auto' && newPhone !== current.login_phone);
    const isReservedOrSold = current.access_state === 'reserved' || current.access_state === 'sold';

    if (identityChanged && current.access_state === 'reserved') {
      throw new AppError(409, 'ACCESS_RESERVED', 'Покупатель сейчас входит в аккаунт. Дождитесь завершения выдачи, прежде чем менять способ выдачи или номер.');
    }
    // Проданный товар нельзя переназначить на другой номер или способ выдачи.
    if (identityChanged && current.access_state === 'sold') {
      throw new AppError(409, 'ACCESS_SOLD', 'Товар уже продан. Нельзя изменить способ выдачи или номер аккаунта у проданного товара.');
    }

    const resetAccess = current.access_state === 'ready' && identityChanged;
    const methods = [...new Set(data.paymentMethods)];
    const nextCard = methods.includes('card') ? normalizeCard(data.cardNumber ?? '') : null;
    const nextManualAttachment = newMode === 'manual' ? data.manualAttachmentPath : null;
    const nextCloud = resetAccess || newMode === 'manual' ? null : current.cloud_password_enc;

    const isDeleted = patch.isDeleted !== undefined ? (patch.isDeleted ? 1 : 0) : current.is_deleted;
    const deletedAt = patch.isDeleted !== undefined ? (patch.isDeleted ? nowIso() : null) : current.deleted_at;
    const now = nowIso();

    this.db.tx(() => {
      if (resetAccess) {
        this.db.run('DELETE FROM telegram_sessions WHERE product_id = ?', [id]);
        this.db.run('DELETE FROM access_pending WHERE product_id = ?', [id]);
        this.db.run('DELETE FROM access_jobs WHERE product_id = ?', [id]);
      }
      this.db.run(
        `UPDATE products SET
          title = ?, description = ?, extra_info = ?, search_text = ?, image_path = ?, price_rub = ?, price_stars = ?,
          payment_methods = ?, card_number = ?, stock = ?, is_available = ?, is_published = ?, is_deleted = ?,
          has_premium = ?, has_spam_block = ?, account_type = ?, country = ?, reg_year = ?, login_phone = ?,
          delivery_mode = ?, manual_attachment_path = ?, access_state = ?, cloud_password_enc = ?,
          updated_at = ?, deleted_at = ?
         WHERE id = ?`,
        [
          data.title,
          data.description,
          data.extraInfo,
          buildSearchText(data.title, data.description, data.extraInfo),
          data.imagePath,
          data.priceRub,
          data.priceStars,
          JSON.stringify(methods),
          nextCard,
          data.stock,
          data.isAvailable ? 1 : 0,
          data.stock > 0 && data.isPublished ? 1 : 0,
          isDeleted,
          data.hasPremium ? 1 : 0,
          data.hasSpamBlock ? 1 : 0,
          data.accountType,
          data.country,
          data.regYear,
          newPhone,
          data.deliveryMode,
          nextManualAttachment,
          resetAccess ? 'empty' : current.access_state,
          nextCloud,
          now,
          deletedAt,
          id,
        ],
      );
    });
    return this.requireRow(id);
  }

  softDelete(id: number): ProductRow {
    this.requireRow(id);
    const now = nowIso();
    this.db.run('UPDATE products SET is_deleted = 1, deleted_at = ?, updated_at = ? WHERE id = ?', [now, now, id]);
    return this.requireRow(id);
  }

  restore(id: number): ProductRow {
    this.requireRow(id);
    const now = nowIso();
    this.db.run('UPDATE products SET is_deleted = 0, deleted_at = NULL, updated_at = ? WHERE id = ?', [now, id]);
    return this.requireRow(id);
  }

  toggleAvailability(id: number): ProductRow {
    const row = this.requireRow(id);
    this.db.run('UPDATE products SET is_available = ?, updated_at = ? WHERE id = ?', [row.is_available ? 0 : 1, nowIso(), id]);
    return this.requireRow(id);
  }

  publish(id: number): ProductRow {
    const row = this.requireRow(id);
    if (row.is_deleted) throw new AppError(409, 'PRODUCT_DELETED', 'Товар удалён. Сначала восстановите его.');
    if (row.stock <= 0) throw new AppError(409, 'OUT_OF_STOCK', 'Нельзя опубликовать товар без остатка. Укажите количество больше 0.');
    this.db.run('UPDATE products SET is_published = 1, updated_at = ? WHERE id = ?', [nowIso(), id]);
    return this.requireRow(id);
  }

  unpublish(id: number): ProductRow {
    this.requireRow(id);
    this.db.run('UPDATE products SET is_published = 0, updated_at = ? WHERE id = ?', [nowIso(), id]);
    return this.requireRow(id);
  }
}
