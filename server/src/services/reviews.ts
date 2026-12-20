import { REVIEW_CHANNEL_URL, type ReviewInput } from '@shop/shared';
import type { AppConfig } from '../config.js';
import { nowIso, type Database } from '../db.js';
import { AppError, errorMessage } from '../errors.js';
import { log } from '../logger.js';
import type { Messenger } from '../messenger.js';
import type { OrderRow, ReviewRow } from '../rows.js';
import type { SettingsService } from '../settings.js';

export interface ReviewDto {
  id: number;
  orderId: number;
  userId: number;
  productId: number;
  productTitle: string;
  isAnonymous: boolean;
  username: string | null;
  text: string;
  channelMessageId: number | null;
  postedToChannel: boolean;
  status: 'published' | 'failed';
  error: string | null;
  createdAt: string;
}

export interface AdminReviewDto extends ReviewDto {
  buyerTelegramId: number;
  buyerUsername: string | null;
  buyerFirstName: string | null;
  buyerLastName: string | null;
  orderStatus: string;
  orderCreatedAt: string | null;
}

export function reviewPostText(input: { isAnonymous: boolean; username: string | null; productTitle: string; text: string }): string {
  const buyerLine = input.isAnonymous ? 'Анонимно' : input.username ? `@${input.username}` : 'Анонимно';
  return ['Новый отзыв!', '', `Покупатель: ${buyerLine}`, `Товар: ${input.productTitle}`, `Отзыв: ${input.text}`].join('\n');
}

export class ReviewService {
  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
    private readonly settings: SettingsService,
    private readonly messenger: Messenger,
  ) {}

  toDto(row: ReviewRow): ReviewDto {
    return {
      id: row.id,
      orderId: row.order_id,
      userId: row.user_id,
      productId: row.product_id,
      productTitle: row.product_title_snapshot,
      isAnonymous: !!row.is_anonymous,
      username: row.is_anonymous ? null : row.username_snapshot,
      text: row.text,
      channelMessageId: row.channel_message_id,
      postedToChannel: !!row.posted_to_channel,
      status: row.status,
      error: row.error,
      createdAt: row.created_at,
    };
  }

  /** Создаёт отзыв по подтверждённому заказу и пытается опубликовать его в канале. Отзыв не теряется при ошибке канала. */
  async createReview(
    user: { telegramId: number; username: string | null },
    input: ReviewInput,
  ): Promise<{ review: ReviewDto; published: boolean; message: string; channelUrl: string }> {
    if (!this.settings.isReviewsEnabled()) {
      throw new AppError(403, 'REVIEWS_DISABLED', 'Отзывы сейчас отключены администратором.');
    }
    if (!input.isAnonymous && !user.username) {
      throw new AppError(422, 'VALIDATION_ERROR', 'У вас не указан username в Telegram. Выберите вариант «Анонимно».', {
        isAnonymous: 'У вас не указан username в Telegram. Выберите вариант «Анонимно».',
      });
    }

    let review: ReviewRow;
    let order: OrderRow;
    this.db.tx(() => {
      order = this.db.get<OrderRow>('SELECT * FROM orders WHERE id = ?', [input.orderId])!;
      if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Заказ не найден.');
      if (order.user_id !== user.telegramId) throw new AppError(404, 'ORDER_NOT_FOUND', 'Заказ не найден.');
      if (order.status !== 'confirmed') {
        throw new AppError(409, 'ORDER_NOT_CONFIRMED', 'Оставить отзыв можно только по подтверждённому заказу.');
      }
      const product = this.db.get<{ delivery_mode: string }>('SELECT delivery_mode FROM products WHERE id = ?', [order.product_id]);
      if (product?.delivery_mode === 'auto' && order.delivery_stage !== 'delivered') {
        throw new AppError(409, 'ORDER_NOT_DELIVERED', 'Оставить отзыв можно после завершения автоматической выдачи аккаунта.');
      }
      if (order.review_left || order.review_id) {
        throw new AppError(409, 'REVIEW_ALREADY_LEFT', 'Вы уже оставили отзыв по этому заказу.');
      }
      const existing = this.db.get<{ id: number }>('SELECT id FROM reviews WHERE order_id = ?', [order.id]);
      if (existing) throw new AppError(409, 'REVIEW_ALREADY_LEFT', 'Вы уже оставили отзыв по этому заказу.');
      const now = nowIso();
      const res = this.db.run(
        `INSERT INTO reviews (order_id, user_id, product_id, product_title_snapshot, is_anonymous, username_snapshot,
           text, channel_message_id, posted_to_channel, status, error, hidden_from_admin, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, 'failed', NULL, 0, ?)`,
        [
          order.id,
          user.telegramId,
          order.product_id,
          order.product_title_snapshot,
          input.isAnonymous ? 1 : 0,
          input.isAnonymous ? null : user.username,
          input.text,
          now,
        ],
      );
      this.db.run('UPDATE orders SET review_left = 1, review_id = ?, updated_at = ? WHERE id = ?', [res.lastInsertRowid, now, order.id]);
      review = this.db.get<ReviewRow>('SELECT * FROM reviews WHERE id = ?', [res.lastInsertRowid])!;
    });

    const postText = reviewPostText({
      isAnonymous: input.isAnonymous,
      username: user.username,
      productTitle: review!.product_title_snapshot,
      text: input.text,
    });
    const channelUrl = this.settings.getReviewChannelUrl() || REVIEW_CHANNEL_URL;
    try {
      const posted = await this.messenger.publishReviewToChannel(postText);
      const now = nowIso();
      this.db.run(
        `UPDATE reviews SET channel_message_id = ?, posted_to_channel = 1, status = 'published', error = NULL WHERE id = ?`,
        [posted.messageId, review!.id],
      );
      const updated = this.db.get<ReviewRow>('SELECT * FROM reviews WHERE id = ?', [review!.id])!;
      return { review: this.toDto(updated), published: true, message: 'Спасибо! Отзыв опубликован.', channelUrl };
    } catch (err) {
      const error = errorMessage(err).slice(0, 500);
      this.db.run(`UPDATE reviews SET status = 'failed', posted_to_channel = 0, error = ? WHERE id = ?`, [error, review!.id]);
      log.warn('Отзыв сохранён, но не опубликован', { reviewId: review!.id, error });
      const updated = this.db.get<ReviewRow>('SELECT * FROM reviews WHERE id = ?', [review!.id])!;
      return {
        review: this.toDto(updated),
        published: false,
        message: `Отзыв сохранён, но не опубликован в канале: ${error} Администратор увидит отзыв в админ-панели и поможет с публикацией.`,
        channelUrl,
      };
    }
  }

  listAdmin(): AdminReviewDto[] {
    const rows = this.db.all<ReviewRow & {
      buyer_username: string | null;
      buyer_first_name: string | null;
      buyer_last_name: string | null;
      order_status: string | null;
      order_created_at: string | null;
    }>(
      `SELECT r.*, u.username AS buyer_username, u.first_name AS buyer_first_name, u.last_name AS buyer_last_name,
              o.status AS order_status, o.created_at AS order_created_at
       FROM reviews r
       LEFT JOIN users u ON u.telegram_id = r.user_id
       LEFT JOIN orders o ON o.id = r.order_id
       WHERE r.hidden_from_admin = 0
       ORDER BY r.created_at DESC, r.id DESC LIMIT 500`,
    );
    return rows.map((r) => ({
      ...this.toDto(r),
      buyerTelegramId: r.user_id,
      buyerUsername: r.buyer_username,
      buyerFirstName: r.buyer_first_name,
      buyerLastName: r.buyer_last_name,
      orderStatus: r.order_status ?? '—',
      orderCreatedAt: r.order_created_at,
    }));
  }

  /** Скрывает отзыв из лога админки. Публикация в канале и запрет повторного отзыва сохраняются. */
  hideFromAdmin(id: number): void {
    const row = this.db.get<ReviewRow>('SELECT * FROM reviews WHERE id = ?', [id]);
    if (!row) throw new AppError(404, 'REVIEW_NOT_FOUND', 'Отзыв не найден.');
    this.db.run('UPDATE reviews SET hidden_from_admin = 1 WHERE id = ?', [id]);
  }
}
