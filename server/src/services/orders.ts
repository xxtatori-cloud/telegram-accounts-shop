import {
  PAYMENT_LABELS,
  buildPurchaseMessage,
  purchasePriceText,
  type OrderStatus,
  type PaymentMethod,
} from '@shop/shared';
import type { AppConfig } from '../config.js';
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
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
  reviewLeft: boolean;
  reviewId: number | null;
  canCancel: boolean;
  canReview: boolean;
  canWriteAdmin: boolean;
  contactUrl: string | null;
  messageText: string;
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
  productIsDeleted: boolean;
  priceRub: number | null;
  priceStars: number | null;
  paymentMethod: PaymentMethod;
  status: OrderStatus;
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
  confirmedBy: number | null;
  rejectedAt: string | null;
  rejectedBy: number | null;
  reviewLeft: boolean;
  reviewId: number | null;
  note: string | null;
  canConfirm: boolean;
  canReject: boolean;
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
         p.image_path AS product_image_path,
         p.title AS product_title_current, p.is_deleted AS product_is_deleted, p.deleted_at AS product_deleted_at
  FROM orders o
  LEFT JOIN users u ON u.telegram_id = o.user_id
  LEFT JOIN products p ON p.id = o.product_id
`;

export class OrderService {
  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
    private readonly settings: SettingsService,
    private readonly products: ProductService,
    private readonly messenger: Messenger,
  ) {}

  requireOrder(id: number): OrderRow {
    const order = this.db.get<OrderRow>('SELECT * FROM orders WHERE id = ?', [id]);
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Заказ не найден.');
    return order;
  }

  private messageFor(order: OrderRow): string {
    const product = this.products.requireRow(order.product_id);
    const price = purchasePriceText(order.payment_method, {
      priceRub: order.price_rub_snapshot,
      priceStars: order.price_stars_snapshot,
    });
    return buildPurchaseMessage(order.product_title_snapshot, product.id, price);
  }

  toBuyerDto(order: OrderRow): BuyerOrderDto {
    const product = this.products.requireRow(order.product_id);
    const confirmed = order.status === 'confirmed';
    const reviewsEnabled = this.settings.isReviewsEnabled();
    return {
      id: order.id,
      productId: order.product_id,
      productTitle: order.product_title_snapshot,
      productImageUrl: uploadUrl(product.image_path),
      priceRub: order.price_rub_snapshot,
      priceStars: order.price_stars_snapshot,
      paymentMethod: order.payment_method,
      status: order.status,
      createdAt: order.created_at,
      updatedAt: order.updated_at,
      confirmedAt: order.confirmed_at,
      reviewLeft: !!order.review_left,
      reviewId: order.review_id,
      canCancel: order.status === 'pending',
      canReview: confirmed && !order.review_left && reviewsEnabled,
      canWriteAdmin: order.status === 'pending',
      contactUrl: this.settings.getSellerContactUrl(),
      messageText: this.messageFor(order),
    };
  }

  toAdminDto(row: OrderWithBuyerRow): AdminOrderDto {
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
      productIsDeleted: !!row.product_is_deleted,
      priceRub: row.price_rub_snapshot,
      priceStars: row.price_stars_snapshot,
      paymentMethod: row.payment_method,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      confirmedAt: row.confirmed_at,
      confirmedBy: row.confirmed_by,
      rejectedAt: row.rejected_at,
      rejectedBy: row.rejected_by,
      reviewLeft: !!row.review_left,
      reviewId: row.review_id,
      note: row.note,
      canConfirm: row.status === 'pending',
      canReject: row.status === 'pending',
      writeBuyerUrl: `tg://user?id=${row.user_id}`,
      messageText: this.messageFor(row as unknown as OrderRow),
      contactUrl: this.settings.getSellerContactUrl(),
    };
  }

  getAdminOrderRow(id: number): OrderWithBuyerRow {
    const row = this.db.get<OrderWithBuyerRow>(`${ORDER_JOIN_SELECT} WHERE o.id = ?`, [id]);
    if (!row) throw new AppError(404, 'ORDER_NOT_FOUND', 'Заказ не найден.');
    return row;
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

  /** Подтверждение заказа. Идемпотентно для уже подтверждённого заказа. */
  async confirmOrder(orderId: number, adminId: number): Promise<{ order: OrderRow; alreadyConfirmed: boolean }> {
    let alreadyConfirmed = false;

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
      const now = nowIso();
      this.db.run(
        `UPDATE orders SET status = 'confirmed', confirmed_at = ?, confirmed_by = ?, updated_at = ?
         WHERE id = ? AND status = 'pending'`,
        [now, adminId, now, orderId],
      );
      this.db.run(
        `UPDATE products SET
           stock = stock - 1,
           sales_count = sales_count + 1,
           is_published = CASE WHEN stock - 1 <= 0 THEN 0 ELSE is_published END,
           updated_at = ?
         WHERE id = ?`,
        [now, product.id],
      );
    });

    const order = this.requireOrder(orderId);
    if (alreadyConfirmed) return { order, alreadyConfirmed: true };

    const hasReviewButton = this.settings.isReviewsEnabled();
    await this.messenger.sendMessageToUser(
      order.user_id,
      'Покупка подтверждена. Спасибо! Если хочешь, можешь оставить отзыв о покупке и работе продавца.',
      hasReviewButton ? { text: 'Оставить отзыв', startParam: `review_${orderId}` } : undefined,
    );
    await this.messenger.notifyOrderUpdated(orderId, adminId, 'confirmed');
    return { order: this.requireOrder(orderId), alreadyConfirmed: false };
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
