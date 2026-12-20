import {
  CODE_RESEND_COOLDOWN_SECONDS,
  DELIVERY_TIMEOUT_MINUTES,
  MAX_CODE_REQUESTS,
  MAX_PENDING_ORDERS,
  PAYMENT_LABELS,
  buildPurchaseMessage,
  type OrderStatus,
  type PaymentMethod,
} from '@shop/shared';
import type { AppConfig } from '../config.js';
import { decryptSecret } from '../crypto.js';
import { nowIso, type Database, type SqlParam } from '../db.js';
import { AppError } from '../errors.js';
import type { Messenger } from '../messenger.js';
import type { OrderRow, OrderWithBuyerRow, ProductRow, UserRow } from '../rows.js';
import type { SettingsService } from '../settings.js';
import { uploadUrl, type ProductService } from './products.js';

export interface BuyerOrderDto {
  id: number;
  productId: number;
  productTitle: string;
  productImageUrl: string | null;
  priceRub: number | null;
  priceStars: number | null;
  paymentMethod: PaymentMethod;
  status: OrderStatus;
  deliveryStage: 'awaiting_login' | 'delivered' | 'delivery_failed' | null;
  deliveryMode: 'auto' | 'manual';
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
  reviewLeft: boolean;
  reviewId: number | null;
  codeRequestsCount: number;
  remainingCodeRequests: number;
  canRequestCode: boolean;
  codeRequestPending: boolean;
  cooldownSeconds: number;
  canCancel: boolean;
  canReview: boolean;
  canWriteAdmin: boolean;
  contactUrl: string | null;
  messageText: string;
  loginPhone: string | null;
  lastCode: string | null;
  cloudPassword: string | null;
  deliveryDeadlineAt: string | null;
}

export interface AdminOrderDto {
  id: number;
  userId: number;
  buyer: {
    telegramId: number;
    username: string | null;
    firstName: string | null;
    lastName: string | null;
    photoUrl: string | null;
    createdAt: string;
  };
  productId: number;
  productTitle: string;
  productImageUrl: string | null;
  productCurrentTitle: string | null;
  productDeliveryMode: 'auto' | 'manual';
  productAccessState: 'empty' | 'ready' | 'reserved' | 'sold';
  productIsDeleted: boolean;
  deliveryMode: 'auto' | 'manual';
  priceRub: number | null;
  priceStars: number | null;
  paymentMethod: PaymentMethod;
  status: OrderStatus;
  deliveryStage: 'awaiting_login' | 'delivered' | 'delivery_failed' | null;
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
  confirmedBy: number | null;
  rejectedAt: string | null;
  rejectedBy: number | null;
  reviewLeft: boolean;
  reviewId: number | null;
  note: string | null;
  codeRequestsCount: number;
  codeRequestPending: boolean;
  deliveryDeadlineAt: string | null;
  hasSession: boolean;
  canConfirm: boolean;
  canReject: boolean;
  canResendNumber: boolean;
  canManualDeliver: boolean;
  lastCode: string | null;
  cloudPassword: string | null;
  writeBuyerUrl: string;
  messageText: string;
  contactUrl: string | null;
}

export interface AdminOrderFilters {
  status?: OrderStatus;
  paymentMethod?: PaymentMethod;
  query?: string;
  limit?: number;
}

const ORDER_JOIN_SELECT = `
  SELECT o.*,
         u.username AS buyer_username, u.first_name AS buyer_first_name, u.last_name AS buyer_last_name,
         u.photo_url AS buyer_photo_url, u.created_at AS buyer_created_at,
         p.image_path AS product_image_path, p.delivery_mode AS product_delivery_mode,
         p.access_state AS product_access_state, p.login_phone AS product_login_phone,
         p.title AS product_title_current, p.is_deleted AS product_is_deleted, p.deleted_at AS product_deleted_at,
         EXISTS(SELECT 1 FROM telegram_sessions s WHERE s.product_id = o.product_id) AS has_session
  FROM orders o
  LEFT JOIN users u ON u.telegram_id = o.user_id
  LEFT JOIN products p ON p.id = o.product_id
`;

function addMinutesIso(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

function cooldownLeft(order: OrderRow, nowMs: number): number {
  if (!order.last_code_sent_at) return 0;
  const sent = new Date(order.last_code_sent_at).getTime();
  if (Number.isNaN(sent)) return 0;
  const left = sent + CODE_RESEND_COOLDOWN_SECONDS * 1000 - nowMs;
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

export class OrderService {
  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
    private readonly settings: SettingsService,
    private readonly products: ProductService,
    private readonly messenger: Messenger,
  ) {}

  private decryptOrNull(enc: string | null): string | null {
    if (!enc || !this.config.sessionKey) return null;
    try {
      return decryptSecret(enc, this.config.sessionKey);
    } catch {
      return null;
    }
  }

  requireOrder(id: number): OrderRow {
    const order = this.db.get<OrderRow>('SELECT * FROM orders WHERE id = ?', [id]);
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Заказ не найден.');
    return order;
  }

  toBuyerDto(order: OrderRow): BuyerOrderDto {
    const product = this.products.requireRow(order.product_id);
    const isAuto = product.delivery_mode === 'auto';
    const confirmed = order.status === 'confirmed';
    const stage = order.delivery_stage;
    const reviewsEnabled = this.settings.isReviewsEnabled();
    const contactUrl = this.settings.getSellerContactUrl();
    const messageText = buildPurchaseMessage(order.product_title_snapshot, order.payment_method, {
      priceRub: order.price_rub_snapshot,
      priceStars: order.price_stars_snapshot,
    });
    const showAccess = confirmed && isAuto && (stage === 'awaiting_login' || stage === 'delivery_failed' || stage === 'delivered');
    const awaiting = confirmed && isAuto && stage === 'awaiting_login';
    const canDeliverSecrets = showAccess && stage !== 'delivered';
    const nowMs = Date.now();
    const cd = awaiting && !order.code_requested_at ? cooldownLeft(order, nowMs) : 0;
    const canRequestCode =
      awaiting &&
      product.access_state === 'reserved' &&
      order.code_requests_count < MAX_CODE_REQUESTS &&
      !order.code_requested_at &&
      cd === 0;

    return {
      id: order.id,
      productId: order.product_id,
      productTitle: order.product_title_snapshot,
      productImageUrl: uploadUrl(product.image_path),
      priceRub: order.price_rub_snapshot,
      priceStars: order.price_stars_snapshot,
      paymentMethod: order.payment_method,
      status: order.status,
      deliveryStage: stage,
      deliveryMode: product.delivery_mode,
      createdAt: order.created_at,
      updatedAt: order.updated_at,
      confirmedAt: order.confirmed_at,
      reviewLeft: !!order.review_left,
      reviewId: order.review_id,
      codeRequestsCount: order.code_requests_count,
      remainingCodeRequests: Math.max(0, MAX_CODE_REQUESTS - order.code_requests_count),
      canRequestCode,
      codeRequestPending: awaiting && !!order.code_requested_at,
      cooldownSeconds: cd,
      canCancel: order.status === 'pending',
      canReview: confirmed && !order.review_left && reviewsEnabled && (!isAuto || stage === 'delivered'),
      canWriteAdmin: order.status === 'pending',
      contactUrl,
      messageText,
      loginPhone: showAccess ? product.login_phone : null,
      lastCode: canDeliverSecrets ? this.decryptOrNull(order.last_code_enc) : null,
      cloudPassword: canDeliverSecrets ? this.decryptOrNull(product.cloud_password_enc) : null,
      deliveryDeadlineAt: awaiting ? order.delivery_deadline_at : null,
    };
  }

  toAdminDto(row: OrderWithBuyerRow): AdminOrderDto {
    const deliveryMode = row.product_delivery_mode ?? 'manual';
    const accessState = row.product_access_state ?? 'empty';
    const stage = row.delivery_stage;
    const isAuto = deliveryMode === 'auto';
    const confirmed = row.status === 'confirmed';
    const hasSession = !!row.has_session;
    const canDeliverSecrets = confirmed && isAuto && (stage === 'awaiting_login' || stage === 'delivery_failed');
    const cloudEnc = this.db.get<{ cloud_password_enc: string | null }>('SELECT cloud_password_enc FROM products WHERE id = ?', [
      row.product_id,
    ]);
    return {
      id: row.id,
      userId: row.user_id,
      buyer: {
        telegramId: row.user_id,
        username: row.buyer_username,
        firstName: row.buyer_first_name,
        lastName: row.buyer_last_name,
        photoUrl: row.buyer_photo_url,
        createdAt: row.buyer_created_at,
      },
      productId: row.product_id,
      productTitle: row.product_title_snapshot,
      productImageUrl: uploadUrl(row.product_image_path),
      productCurrentTitle: row.product_title_current,
      productDeliveryMode: deliveryMode,
      productAccessState: accessState,
      productIsDeleted: !!row.product_is_deleted,
      deliveryMode,
      priceRub: row.price_rub_snapshot,
      priceStars: row.price_stars_snapshot,
      paymentMethod: row.payment_method,
      status: row.status,
      deliveryStage: stage,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      confirmedAt: row.confirmed_at,
      confirmedBy: row.confirmed_by,
      rejectedAt: row.rejected_at,
      rejectedBy: row.rejected_by,
      reviewLeft: !!row.review_left,
      reviewId: row.review_id,
      note: row.note,
      codeRequestsCount: row.code_requests_count,
      codeRequestPending: confirmed && isAuto && stage === 'awaiting_login' && !!row.code_requested_at,
      deliveryDeadlineAt: stage === 'awaiting_login' ? row.delivery_deadline_at : null,
      hasSession,
      canConfirm: row.status === 'pending',
      canReject: row.status === 'pending',
      canResendNumber:
        confirmed && isAuto && (stage === 'awaiting_login' || stage === 'delivery_failed') && accessState === 'reserved' && hasSession,
      canManualDeliver: confirmed && isAuto && stage !== 'delivered',
      lastCode: canDeliverSecrets ? this.decryptOrNull(row.last_code_enc) : null,
      cloudPassword: canDeliverSecrets ? this.decryptOrNull(cloudEnc?.cloud_password_enc ?? null) : null,
      writeBuyerUrl: `tg://user?id=${row.user_id}`,
      messageText: buildPurchaseMessage(row.product_title_snapshot, row.payment_method, {
        priceRub: row.price_rub_snapshot,
        priceStars: row.price_stars_snapshot,
      }),
      contactUrl: this.settings.getSellerContactUrl(),
    };
  }

  getAdminOrderRow(id: number): OrderWithBuyerRow {
    const row = this.db.get<OrderWithBuyerRow>(`${ORDER_JOIN_SELECT} WHERE o.id = ?`, [id]);
    if (!row) throw new AppError(404, 'ORDER_NOT_FOUND', 'Заказ не найден.');
    return row;
  }

  /** Единственное место создания намерения покупки. */
  async purchaseIntent(userId: number, productId: number, paymentMethod: PaymentMethod): Promise<{
    orderId: number;
    contactUrl: string;
    messageText: string;
    existing: boolean;
  }> {
    const contactUrl = this.settings.getSellerContactUrl();
    if (!contactUrl) {
      throw new AppError(503, 'SELLER_CONTACT_NOT_CONFIGURED', 'Контакт продавца не настроен. Администратор должен указать его в настройках.');
    }
    const product = this.products.getRow(productId);
    if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Товар не найден.');
    const isPublic =
      !product.is_deleted && !!product.is_published && !!product.is_available && product.stock > 0;
    if (!isPublic) {
      throw new AppError(409, 'PRODUCT_UNAVAILABLE', 'Товар недоступен для покупки: нет в наличии или продажа скрыта.');
    }
    const methods = this.products.toPreview(product).paymentMethods;
    if (!methods.includes(paymentMethod)) {
      throw new AppError(400, 'PAYMENT_METHOD_UNAVAILABLE', 'Этот способ оплаты недоступен для выбранного товара.');
    }

    const existing = this.db.get<OrderRow>(
      `SELECT * FROM orders WHERE user_id = ? AND product_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1`,
      [userId, productId],
    );
    if (existing) {
      return {
        orderId: existing.id,
        contactUrl,
        messageText: buildPurchaseMessage(existing.product_title_snapshot, existing.payment_method, {
          priceRub: existing.price_rub_snapshot,
          priceStars: existing.price_stars_snapshot,
        }),
        existing: true,
      };
    }

    const pendingCount =
      this.db.get<{ c: number }>(`SELECT COUNT(*) AS c FROM orders WHERE user_id = ? AND status = 'pending'`, [userId])?.c ?? 0;
    if (pendingCount >= MAX_PENDING_ORDERS) {
      throw new AppError(
        429,
        'TOO_MANY_PENDING',
        `У вас уже ${MAX_PENDING_ORDERS} заказа ждут подтверждения. Дождитесь ответа администратора, прежде чем создавать новый запрос.`,
      );
    }

    const now = nowIso();
    let orderId: number;
    try {
      const res = this.db.run(
        `INSERT INTO orders (
          user_id, product_id, product_title_snapshot, price_rub_snapshot, price_stars_snapshot, payment_method,
          status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
        [userId, productId, product.title, product.price_rub, product.price_stars, paymentMethod, now, now],
      );
      orderId = res.lastInsertRowid;
    } catch (err) {
      // Гонка по уникальному индексу pending-заказа: возвращаем уже созданный заказ.
      const raced = this.db.get<OrderRow>(
        `SELECT * FROM orders WHERE user_id = ? AND product_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1`,
        [userId, productId],
      );
      if (raced) {
        return {
          orderId: raced.id,
          contactUrl,
          messageText: buildPurchaseMessage(raced.product_title_snapshot, raced.payment_method, {
            priceRub: raced.price_rub_snapshot,
            priceStars: raced.price_stars_snapshot,
          }),
          existing: true,
        };
      }
      throw err;
    }

    const order = this.requireOrder(orderId);
    await this.messenger.notifyNewOrder(orderId);
    return {
      orderId,
      contactUrl,
      messageText: buildPurchaseMessage(order.product_title_snapshot, order.payment_method, {
        priceRub: order.price_rub_snapshot,
        priceStars: order.price_stars_snapshot,
      }),
      existing: false,
    };
  }

  listMyOrders(userId: number): BuyerOrderDto[] {
    const rows = this.db.all<OrderRow>('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 200', [userId]);
    return rows.map((o) => this.toBuyerDto(o));
  }

  getMyOrder(userId: number, orderId: number): BuyerOrderDto {
    const order = this.requireOrder(orderId);
    if (order.user_id !== userId) throw new AppError(404, 'ORDER_NOT_FOUND', 'Заказ не найден.');
    return this.toBuyerDto(order);
  }

  buildPurchasePreview(title: string, paymentMethod: PaymentMethod, prices: { priceRub: number | null; priceStars: number | null }): string {
    return buildPurchaseMessage(title, paymentMethod, prices);
  }

  /** Подтверждение заказа. Идемпотентно для уже подтверждённого заказа. */
  async confirmOrder(orderId: number, adminId: number): Promise<{ order: OrderRow; alreadyConfirmed: boolean }> {
    let alreadyConfirmed = false;
    let wasAuto = false;

    this.db.tx(() => {
      const order = this.requireOrder(orderId);
      if (order.status === 'confirmed') {
        alreadyConfirmed = true;
        return;
      }
      if (order.status !== 'pending') {
        throw new AppError(
          409,
          'ORDER_NOT_PENDING',
          order.status === 'rejected' ? 'Заказ уже отклонён.' : 'Заказ уже отменён покупателем.',
        );
      }
      const product = this.products.requireRow(order.product_id);
      if (product.stock <= 0) {
        throw new AppError(409, 'OUT_OF_STOCK', 'Товара нет в наличии. Отклоните заказ или пополните остаток.');
      }
      if (product.delivery_mode === 'auto' && product.access_state !== 'ready') {
        const detail =
          product.access_state === 'empty'
            ? 'Вход в аккаунт не привязан. Привяжите вход в карточке товара, затем подтвердите заказ.'
            : product.access_state === 'reserved'
              ? 'По этому товару уже идёт выдача другому покупателю.'
              : 'Аккаунт уже продан. Для нового заказа создайте отдельный товар с новым номером.';
        throw new AppError(409, 'ACCESS_NOT_READY', detail);
      }
      wasAuto = product.delivery_mode === 'auto';
      const now = nowIso();
      this.db.run(
        `UPDATE orders SET
           status = 'confirmed', confirmed_at = ?, confirmed_by = ?, delivery_stage = ?,
           delivery_started_at = ?, delivery_deadline_at = ?, updated_at = ?,
           code_requests_count = 0, code_requested_at = NULL,
           last_code_enc = NULL, last_code_sent_at = NULL, pending_code_enc = NULL, pending_code_at = NULL
         WHERE id = ? AND status = 'pending'`,
        [
          now,
          adminId,
          wasAuto ? 'awaiting_login' : null,
          wasAuto ? now : null,
          wasAuto ? addMinutesIso(DELIVERY_TIMEOUT_MINUTES) : null,
          now,
          orderId,
        ],
      );
      this.db.run(
        `UPDATE products SET
           stock = stock - 1,
           sales_count = sales_count + 1,
           is_published = CASE WHEN stock - 1 <= 0 THEN 0 ELSE is_published END,
           access_state = CASE WHEN ? = 1 THEN 'reserved' ELSE access_state END,
           updated_at = ?
         WHERE id = ?`,
        [wasAuto ? 1 : 0, now, product.id],
      );
      if (wasAuto) {
        this.db.run('UPDATE telegram_sessions SET order_id = ?, updated_at = ? WHERE product_id = ?', [orderId, now, product.id]);
      }
    });

    const order = this.requireOrder(orderId);
    if (alreadyConfirmed) return { order, alreadyConfirmed: true };

    if (wasAuto) {
      await this.sendNumberMessage(orderId);
      await this.messenger.notifyOrderUpdated(orderId, adminId, 'confirmed');
    } else {
      const hasReviewButton = this.settings.isReviewsEnabled();
      await this.messenger.sendMessageToUser(
        order.user_id,
        'Покупка подтверждена. Спасибо! Если хочешь, можешь оставить отзыв о покупке и работе продавца.',
        hasReviewButton ? { text: 'Оставить отзыв', startParam: `review_${orderId}` } : undefined,
      );
      await this.messenger.notifyOrderUpdated(orderId, adminId, 'confirmed');
    }
    return { order: this.requireOrder(orderId), alreadyConfirmed: false };
  }

  /** Отправляет покупателю номер аккаунта и инструкцию (авто-выдача). */
  async sendNumberMessage(orderId: number): Promise<boolean> {
    const order = this.requireOrder(orderId);
    const product = this.products.requireRow(order.product_id);
    if (product.delivery_mode !== 'auto' || !product.login_phone) return false;
    const text = [
      'Ваш аккаунт готов ко входу.',
      '',
      `Номер аккаунта: ${product.login_phone}`,
      '',
      'Как войти:',
      '1. Откройте Telegram, нажмите на аватар и выберите «Добавить аккаунт».',
      '2. Введите номер аккаунта и нажмите «Получить код».',
      '3. Вернитесь в Mini App → «Покупки» → этот заказ и нажмите «Я запросил код».',
      '4. Код придёт сюда, в этот чат. Если у аккаунта есть облачный пароль, он придёт вместе с кодом.',
      '',
      'Никому не передавайте код входа. Если что-то не получается, откройте заказ в Mini App.',
    ].join('\n');
    return this.messenger.sendMessageToUser(order.user_id, text, { text: 'Открыть заказ', startParam: `order_${orderId}` });
  }

  async rejectOrder(orderId: number, adminId: number, reason?: string): Promise<{ order: OrderRow; alreadyRejected: boolean }> {
    let alreadyRejected = false;
    const cleanReason = (reason ?? '').trim().slice(0, 1000);
    this.db.tx(() => {
      const order = this.requireOrder(orderId);
      if (order.status === 'rejected') {
        alreadyRejected = true;
        return;
      }
      if (order.status !== 'pending') {
        throw new AppError(
          409,
          'ORDER_NOT_PENDING',
          order.status === 'confirmed' ? 'Заказ уже подтверждён, отклонить его нельзя.' : 'Заказ уже отменён покупателем.',
        );
      }
      const now = nowIso();
      const note = cleanReason ? (order.note ? `${order.note}\n${cleanReason}` : cleanReason) : order.note;
      this.db.run(
        `UPDATE orders SET status = 'rejected', rejected_at = ?, rejected_by = ?, note = ?, updated_at = ? WHERE id = ?`,
        [now, adminId, note, now, orderId],
      );
    });
    const order = this.requireOrder(orderId);
    if (alreadyRejected) return { order, alreadyRejected: true };

    await this.messenger.sendMessageToUser(
      order.user_id,
      'К сожалению, запрос отклонён. Свяжись с продавцом, если нужны подробности.',
    );
    await this.messenger.notifyOrderUpdated(orderId, adminId, 'rejected');
    return { order: this.requireOrder(orderId), alreadyRejected: false };
  }

  async cancelOrder(orderId: number, userId: number): Promise<{ order: OrderRow; alreadyCancelled: boolean }> {
    let alreadyCancelled = false;
    this.db.tx(() => {
      const order = this.requireOrder(orderId);
      if (order.user_id !== userId) throw new AppError(404, 'ORDER_NOT_FOUND', 'Заказ не найден.');
      if (order.status === 'cancelled') {
        alreadyCancelled = true;
        return;
      }
      if (order.status !== 'pending') {
        throw new AppError(
          409,
          'ORDER_NOT_PENDING',
          order.status === 'confirmed' ? 'Заказ уже подтверждён и не может быть отменён.' : 'Заказ уже отклонён администратором.',
        );
      }
      this.db.run(`UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ?`, [nowIso(), orderId]);
    });
    if (!alreadyCancelled) await this.messenger.notifyOrderUpdated(orderId, null, 'cancelled');
    return { order: this.requireOrder(orderId), alreadyCancelled };
  }

  async setNote(orderId: number, note: string | null): Promise<OrderRow> {
    this.requireOrder(orderId);
    const clean = (note ?? '').trim().slice(0, 1000) || null;
    this.db.run('UPDATE orders SET note = ?, updated_at = ? WHERE id = ?', [clean, nowIso(), orderId]);
    await this.messenger.notifyOrderUpdated(orderId, null, 'note');
    return this.requireOrder(orderId);
  }

  /** Ручная помощь: отправить номер повторно и перезапустить 30-минутный таймер ожидания. */
  async resendNumber(orderId: number, adminId: number): Promise<OrderRow> {
    this.db.tx(() => {
      const order = this.requireOrder(orderId);
      if (order.status !== 'confirmed') throw new AppError(409, 'ORDER_NOT_CONFIRMED', 'Заказ ещё не подтверждён.');
      const product = this.products.requireRow(order.product_id);
      if (product.delivery_mode !== 'auto') {
        throw new AppError(409, 'NOT_AUTO_DELIVERY', 'Этот товар выдаётся вручную, автоматическая отправка номера не используется.');
      }
      if (order.delivery_stage === 'delivered') throw new AppError(409, 'ALREADY_DELIVERED', 'Аккаунт уже выдан покупателю.');
      if (product.access_state !== 'reserved') {
        throw new AppError(409, 'ACCESS_NOT_READY', 'Сохранённый вход не активен. Выдайте аккаунт вручную или привяжите вход заново.');
      }
      const session = this.db.get('SELECT 1 AS x FROM telegram_sessions WHERE product_id = ?', [product.id]);
      if (!session) {
        throw new AppError(409, 'SESSION_MISSING', 'Сохранённый вход не найден. Выдайте аккаунт вручную или привяжите вход заново.');
      }
      const now = nowIso();
      this.db.run(
        `UPDATE orders SET delivery_stage = 'awaiting_login', delivery_started_at = ?, delivery_deadline_at = ?,
           code_requested_at = NULL, pending_code_enc = NULL, pending_code_at = NULL, updated_at = ?
         WHERE id = ?`,
        [now, addMinutesIso(DELIVERY_TIMEOUT_MINUTES), now, orderId],
      );
      this.db.run('UPDATE telegram_sessions SET order_id = ?, updated_at = ? WHERE product_id = ?', [orderId, now, product.id]);
    });
    await this.sendNumberMessage(orderId);
    await this.messenger.notifyOrderUpdated(orderId, adminId, 'delivery');
    return this.requireOrder(orderId);
  }

  /** Ручная выдача авто-заказа: этап delivered, товар продан, сохранённый вход удаляется. */
  async manualDeliverOrder(orderId: number, adminId: number): Promise<OrderRow> {
    this.db.tx(() => {
      const order = this.requireOrder(orderId);
      if (order.status !== 'confirmed') throw new AppError(409, 'ORDER_NOT_CONFIRMED', 'Заказ ещё не подтверждён.');
      const product = this.products.requireRow(order.product_id);
      if (product.delivery_mode !== 'auto') {
        throw new AppError(409, 'NOT_AUTO_DELIVERY', 'Этот товар уже выдаётся вручную, дополнительных действий не нужно.');
      }
      if (order.delivery_stage === 'delivered') throw new AppError(409, 'ALREADY_DELIVERED', 'Аккаунт уже выдан покупателю.');
      const now = nowIso();
      this.db.run(
        `UPDATE orders SET delivery_stage = 'delivered', delivery_deadline_at = NULL, code_requested_at = NULL,
           last_code_enc = NULL, last_code_sent_at = NULL, pending_code_enc = NULL, pending_code_at = NULL, updated_at = ?
         WHERE id = ?`,
        [now, orderId],
      );
      this.db.run(
        `UPDATE products SET access_state = 'sold', cloud_password_enc = NULL, updated_at = ? WHERE id = ?`,
        [now, product.id],
      );
      this.db.run('DELETE FROM telegram_sessions WHERE product_id = ?', [product.id]);
      this.db.run('DELETE FROM access_pending WHERE product_id = ?', [product.id]);
      this.db.run(`DELETE FROM access_jobs WHERE product_id = ? AND status IN ('pending', 'processing')`, [product.id]);
    });
    const order = this.requireOrder(orderId);
    const reviewEnabled = this.settings.isReviewsEnabled();
    await this.messenger.sendMessageToUser(
      order.user_id,
      'Администратор завершил выдачу аккаунта вручную. Если остались вопросы, напишите продавцу.',
      reviewEnabled ? { text: 'Оставить отзыв', startParam: `review_${orderId}` } : undefined,
    );
    await this.messenger.notifyOrderUpdated(orderId, adminId, 'delivered');
    return this.requireOrder(orderId);
  }

  listAdminOrders(filters: AdminOrderFilters = {}): AdminOrderDto[] {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (filters.status) {
      where.push('o.status = ?');
      params.push(filters.status);
    }
    if (filters.paymentMethod) {
      where.push('o.payment_method = ?');
      params.push(filters.paymentMethod);
    }
    const q = (filters.query ?? '').trim();
    if (q) {
      const escaped = q.replace(/[\\%_]/g, '\\$&');
      const like = `%${escaped}%`;
      const parts = [
        `u.username LIKE ? ESCAPE '\\'`,
        `u.first_name LIKE ? ESCAPE '\\'`,
        `u.last_name LIKE ? ESCAPE '\\'`,
        `o.product_title_snapshot LIKE ? ESCAPE '\\'`,
      ];
      params.push(like, like, like, like);
      if (/^\d+$/.test(q)) {
        parts.push('o.id = ?', 'o.user_id = ?');
        params.push(Number(q), Number(q));
      }
      where.push(`(${parts.join(' OR ')})`);
    }
    const limit = Math.min(Math.max(Number(filters.limit) || 300, 1), 1000);
    const sql = `${ORDER_JOIN_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY o.created_at DESC, o.id DESC LIMIT ?`;
    return this.db.all<OrderWithBuyerRow>(sql, [...params, limit]).map((row) => this.toAdminDto(row));
  }

  getAdminOrder(id: number): AdminOrderDto {
    return this.toAdminDto(this.getAdminOrderRow(id));
  }

  getPaymentsSummary(): {
    methods: Array<{
      method: PaymentMethod;
      label: string;
      pending: { count: number; rub: number; stars: number };
      statuses: Record<OrderStatus, { count: number; rub: number; stars: number }>;
      total: { count: number; rub: number; stars: number };
    }>;
    pendingOrders: AdminOrderDto[];
  } {
    const emptyBucket = () => ({ count: 0, rub: 0, stars: 0 });
    const rows = this.db.all<{
      payment_method: PaymentMethod;
      status: OrderStatus;
      c: number;
      rub: number;
      stars: number;
    }>(
      `SELECT payment_method, status, COUNT(*) AS c,
              COALESCE(SUM(price_rub_snapshot), 0) AS rub,
              COALESCE(SUM(price_stars_snapshot), 0) AS stars
       FROM orders GROUP BY payment_method, status`,
    );
    const methods = (['card', 'stars'] as PaymentMethod[]).map((method) => {
      const statuses: Record<OrderStatus, { count: number; rub: number; stars: number }> = {
        pending: emptyBucket(),
        confirmed: emptyBucket(),
        rejected: emptyBucket(),
        cancelled: emptyBucket(),
      };
      const total = emptyBucket();
      for (const r of rows) {
        if (r.payment_method !== method) continue;
        statuses[r.status] = { count: r.c, rub: r.rub, stars: r.stars };
        total.count += r.c;
        total.rub += r.rub;
        total.stars += r.stars;
      }
      return {
        method,
        label: PAYMENT_LABELS[method],
        pending: statuses.pending,
        statuses,
        total,
      };
    });
    const pendingRows = this.db.all<OrderWithBuyerRow>(
      `${ORDER_JOIN_SELECT} WHERE o.status = 'pending' ORDER BY o.created_at DESC, o.id DESC LIMIT 500`,
    );
    return { methods, pendingOrders: pendingRows.map((r) => this.toAdminDto(r)) };
  }
}

export function getProductForOrder(db: Database, order: OrderRow): ProductRow | undefined {
  return db.get<ProductRow>('SELECT * FROM products WHERE id = ?', [order.product_id]);
}

export function getUserForOrder(db: Database, order: OrderRow): UserRow | undefined {
  return db.get<UserRow>('SELECT * FROM users WHERE telegram_id = ?', [order.user_id]);
}
