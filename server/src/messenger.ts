import { Bot, GrammyError, HttpError, InlineKeyboard } from 'grammy';
import {
  PAYMENT_LABELS,
  adminPriceText,
  type DeliveryStage,
  type OrderStatus,
  type PaymentMethod,
} from '@shop/shared';
import type { AppConfig } from './config.js';
import { nowIso, type Database } from './db.js';
import { errorMessage } from './errors.js';
import { log } from './logger.js';
import type { OrderRow, UserRow } from './rows.js';
import type { SettingsService } from './settings.js';

export type OrderUpdateEvent = 'confirmed' | 'rejected' | 'cancelled' | 'note' | 'delivery' | 'delivered' | 'failed';

export interface ChannelCheck {
  ok: boolean;
  channelId: string | null;
  title: string | null;
  isAdmin: boolean;
  message: string;
}

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: 'Ожидает подтверждения',
  confirmed: 'Подтверждён',
  rejected: 'Отклонён',
  cancelled: 'Отменён',
};

export const DELIVERY_STAGE_LABELS: Record<DeliveryStage, string> = {
  awaiting_login: 'Ждём вход',
  delivered: 'Выдан',
  delivery_failed: 'Нужна помощь',
};

export function orderStatusLabel(order: Pick<OrderRow, 'status' | 'delivery_stage'>): string {
  if (order.status === 'confirmed') {
    if (order.delivery_stage === 'awaiting_login') return 'Подтверждён · Ждём вход';
    if (order.delivery_stage === 'delivered') return 'Подтверждён · Выдан';
    if (order.delivery_stage === 'delivery_failed') return 'Подтверждён · Нужна помощь';
    return 'Подтверждён';
  }
  return ORDER_STATUS_LABELS[order.status];
}

export function buyerDisplay(buyer: Pick<UserRow, 'username' | 'first_name' | 'last_name'>): string {
  if (buyer.username) return `@${buyer.username}`;
  const name = [buyer.first_name, buyer.last_name].filter(Boolean).join(' ').trim() || 'Без имени';
  return `${name} (без username)`;
}

export function formatDateMsk(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Moscow',
  }).format(d) + ' МСК';
}

/** Текст уведомления администраторам (исходный и обновлённый после решения). */
export function renderAdminOrderText(order: OrderRow, buyer: Pick<UserRow, 'username' | 'first_name' | 'last_name'>): string {
  const lines = [
    'Новый запрос на покупку!',
    '',
    `Пользователь: ${buyerDisplay(buyer)}`,
    `ID: ${order.user_id}`,
    `Товар: ${order.product_title_snapshot}`,
    `Стоимость: ${adminPriceText(order.payment_method, { priceRub: order.price_rub_snapshot, priceStars: order.price_stars_snapshot })}`,
    `Способ оплаты: ${PAYMENT_LABELS[order.payment_method]}`,
    `Статус: ${orderStatusLabel(order)}`,
  ];
  if (order.status === 'confirmed') {
    lines.push(`Подтвердил: ID ${order.confirmed_by ?? '—'} · ${formatDateMsk(order.confirmed_at)}`);
    if (order.delivery_stage) lines.push(`Выдача: ${DELIVERY_STAGE_LABELS[order.delivery_stage]}`);
    if (order.review_left) lines.push('Отзыв: оставлен');
  } else if (order.status === 'rejected') {
    lines.push(`Отклонил: ID ${order.rejected_by ?? '—'} · ${formatDateMsk(order.rejected_at ?? order.updated_at)}`);
    if (order.note) lines.push(`Причина: ${order.note}`);
  } else if (order.status === 'cancelled') {
    lines.push(`Отменён покупателем · ${formatDateMsk(order.updated_at)}`);
  }
  if (order.note && order.status === 'confirmed') lines.push(`Заметка: ${order.note}`);
  lines.push('', `Заказ №${order.id}`);
  return lines.join('\n');
}

function shortUpdateText(order: OrderRow, actorAdminId: number | null, event: OrderUpdateEvent): string {
  const actor = actorAdminId ? `администратором ID ${actorAdminId}` : 'системой';
  if (event === 'confirmed') return `Заказ №${order.id}: покупка подтверждена ${actor}.`;
  if (event === 'rejected') return `Заказ №${order.id}: запрос отклонён ${actor}.`;
  if (event === 'cancelled') return `Заказ №${order.id}: покупатель отменил запрос.`;
  if (event === 'delivered') return `Заказ №${order.id}: покупатель вошёл в аккаунт, выдача завершена.`;
  if (event === 'failed') return `Заказ №${order.id}: автоматическая выдача не завершена, нужна помощь администратора.`;
  if (event === 'delivery') return `Заказ №${order.id}: статус выдачи изменён — ${order.delivery_stage ? DELIVERY_STAGE_LABELS[order.delivery_stage] : '—'}.`;
  return `Заказ №${order.id}: статус обновлён.`;
}

function safeError(err: unknown): string {
  if (err instanceof GrammyError) return `${err.error_code}: ${err.description}`;
  if (err instanceof HttpError) return `HTTP error: ${err.message}`;
  return errorMessage(err);
}

export class Messenger {
  readonly bot: Bot | null = null;
  username: string | null = null;

  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
    private readonly settings: SettingsService,
  ) {
    const looksLikeToken = /^\d+:[A-Za-z0-9_-]{20,}$/.test(config.botToken);
    if (!config.botDisabled && looksLikeToken) {
      this.bot = new Bot(config.botToken);
      this.bot.catch((err) => {
        log.error('Ошибка обработчика бота', { error: safeError(err.error) });
      });
    }
  }

  get enabled(): boolean {
    return this.bot !== null;
  }

  /** Инициализация бота: getMe, команды, кнопка меню, long polling. */
  async start(): Promise<void> {
    if (!this.bot) {
      log.warn('BOT_TOKEN не задан или BOT_DISABLED=true — бот не запущен, API работает без Telegram-уведомлений.');
      return;
    }
    await this.bot.init();
    this.username = this.bot.botInfo.username ?? null;
    log.info('Бот инициализирован', { username: this.username });

    const baseCommands = [
      { command: 'start', description: 'Запустить магазин' },
      { command: 'help', description: 'Справка и правила' },
    ];
    const adminCommands = [
      ...baseCommands,
      { command: 'admin', description: 'Админ-панель' },
      { command: 'orders', description: 'Последние заказы' },
      { command: 'stats', description: 'Статистика' },
      { command: 'access', description: 'Привязка входа в аккаунты' },
    ];
    try {
      await this.bot.api.setMyCommands(baseCommands);
      for (const adminId of this.config.adminIds) {
        await this.bot.api.setMyCommands(adminCommands, { scope: { type: 'chat', chat_id: Number(adminId) } });
      }
    } catch (err) {
      log.warn('Не удалось установить команды бота', { error: safeError(err) });
    }
    try {
      await this.setMenuButton();
    } catch (err) {
      log.warn('Не удалось установить кнопку меню', { error: safeError(err) });
    }
    // Не блокируем запуск API: long polling работает в фоне до остановки процесса.
    void this.bot
      .start({
        drop_pending_updates: true,
        onStart: (info) => log.info('Long polling запущен', { username: info.username }),
      })
      .catch((err) => log.error('Long polling остановлен', { error: safeError(err) }));
  }

  async stop(): Promise<void> {
    if (this.bot) {
      try {
        await this.bot.stop();
      } catch {
        // ignore
      }
    }
  }

  async setMenuButton(): Promise<void> {
    if (!this.bot) return;
    await this.bot.api.setChatMenuButton({
      menu_button: {
        type: 'web_app',
        text: 'Магазин',
        web_app: { url: this.config.webAppUrl },
      },
    });
  }

  /** Ссылка на Mini App с параметром startapp (deep link). */
  deepLink(payload: string): string {
    const clean = payload.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60);
    if (this.username) return `https://t.me/${this.username}?startapp=${clean}`;
    return `${this.config.webAppUrl}?startapp=${clean}`;
  }

  webAppUrlWithStart(payload: string): string {
    const clean = payload.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60);
    return `${this.config.webAppUrl}?startapp=${clean}`;
  }

  async sendMessageToUser(userId: number, text: string, button?: { text: string; startParam: string }): Promise<boolean> {
    if (!this.bot) {
      log.debug('BOT disabled: сообщение покупателю не отправлено', { userId });
      return false;
    }
    try {
      await this.bot.api.sendMessage(userId, text, {
        reply_markup: button ? new InlineKeyboard().url(button.text, this.deepLink(button.startParam)) : undefined,
      });
      return true;
    } catch (err) {
      log.warn('Не удалось отправить сообщение покупателю', { userId, error: safeError(err) });
      return false;
    }
  }

  private adminOrderKeyboard(order: OrderRow): InlineKeyboard {
    const kb = new InlineKeyboard();
    if (order.status === 'pending') {
      kb.text('Подтвердить покупку', `oc:${order.id}`).text('Отклонить', `or:${order.id}`).row();
    }
    kb.url('Открыть заказ', this.deepLink(`order_${order.id}`)).url('Написать покупателю', `tg://user?id=${order.user_id}`);
    return kb;
  }

  /** Уведомление обоим администраторам о новом запросе на покупку. */
  async notifyNewOrder(orderId: number): Promise<void> {
    if (!this.bot) return;
    const order = this.db.get<OrderRow>('SELECT * FROM orders WHERE id = ?', [orderId]);
    if (!order) return;
    const buyer = this.db.get<UserRow>('SELECT * FROM users WHERE telegram_id = ?', [order.user_id]);
    const buyerInfo = buyer ?? { username: null, first_name: null, last_name: null };
    const text = renderAdminOrderText(order, buyerInfo);
    const kb = this.adminOrderKeyboard(order);
    for (const adminId of this.config.adminIds) {
      try {
        const msg = await this.bot.api.sendMessage(Number(adminId), text, { reply_markup: kb });
        this.db.run(
          `INSERT INTO order_admin_messages (order_id, admin_id, message_id) VALUES (?, ?, ?)
           ON CONFLICT(order_id, admin_id) DO UPDATE SET message_id = excluded.message_id`,
          [orderId, Number(adminId), msg.message_id],
        );
        this.db.run('UPDATE orders SET admin_message_id = COALESCE(admin_message_id, ?) WHERE id = ?', [msg.message_id, orderId]);
      } catch (err) {
        log.warn('Не удалось отправить уведомление администратору', { adminId, orderId, error: safeError(err) });
      }
    }
  }

  /** Обновляет сообщения-уведомления у админов и шлёт короткое уведомление второму админу. */
  async notifyOrderUpdated(orderId: number, actorAdminId: number | null, event: OrderUpdateEvent): Promise<void> {
    if (!this.bot) return;
    const order = this.db.get<OrderRow>('SELECT * FROM orders WHERE id = ?', [orderId]);
    if (!order) return;
    const buyer = this.db.get<UserRow>('SELECT * FROM users WHERE telegram_id = ?', [order.user_id]);
    const buyerInfo = buyer ?? { username: null, first_name: null, last_name: null };
    const text = renderAdminOrderText(order, buyerInfo);
    const kb = this.adminOrderKeyboard(order);
    const links = this.db.all<{ admin_id: number; message_id: number }>(
      'SELECT admin_id, message_id FROM order_admin_messages WHERE order_id = ?',
      [orderId],
    );
    for (const link of links) {
      try {
        await this.bot.api.editMessageText(link.admin_id, link.message_id, text, { reply_markup: kb });
      } catch (err) {
        const msg = safeError(err);
        if (!msg.includes('message is not modified')) {
          log.warn('Не удалось обновить уведомление заказа', { orderId, adminId: link.admin_id, error: msg });
        }
      }
    }
    if (event === 'note') return;
    const shortText = shortUpdateText(order, actorAdminId, event);
    for (const adminId of this.config.adminIds) {
      if (actorAdminId !== null && Number(adminId) === actorAdminId) continue;
      try {
        await this.bot.api.sendMessage(Number(adminId), shortText, {
          reply_markup: new InlineKeyboard().url('Открыть заказ', this.deepLink(`order_${order.id}`)),
        });
      } catch (err) {
        log.warn('Не удалось отправить короткое уведомление администратору', { adminId, orderId, error: safeError(err) });
      }
    }
  }

  /** Проверяет канал отзывов: getChat + getChatMember. При успехе сохраняет числовой ID канала. */
  async checkChannel(refOverride?: string): Promise<ChannelCheck> {
    if (!this.bot) {
      return {
        ok: false,
        channelId: null,
        title: null,
        isAdmin: false,
        message: 'Бот не запущен: не задан BOT_TOKEN или установлен BOT_DISABLED=true.',
      };
    }
    const ref = (refOverride ?? this.settings.getReviewChannelRef()).trim();
    try {
      const chatId: string | number = /^-?\d+$/.test(ref) ? Number(ref) : ref;
      const chat = await this.bot.api.getChat(chatId);
      const channelId = String(chat.id);
      const title = 'title' in chat && typeof chat.title === 'string' ? chat.title : null;
      this.settings.setMany({ review_channel_id: channelId });
      let member: { status: string };
      try {
        member = await this.bot.api.getChatMember(chat.id, this.bot.botInfo.id);
      } catch (err) {
        return {
          ok: false,
          channelId,
          title,
          isAdmin: false,
          message: `Канал «${title ?? ref}» найден, но не удалось проверить права бота. Добавьте бота @${this.username} администратором канала. (${safeError(err)})`,
        };
      }
      const isAdmin = member.status === 'administrator' || member.status === 'creator';
      if (!isAdmin) {
        return {
          ok: false,
          channelId,
          title,
          isAdmin: false,
          message: `Канал «${title ?? ref}» найден, но бот @${this.username} не администратор. Добавьте бота администратором канала с правом публикации.`,
        };
      }
      return {
        ok: true,
        channelId,
        title,
        isAdmin: true,
        message: `Доступ есть: канал «${title ?? ref}» (ID ${channelId}), бот @${this.username} — администратор.`,
      };
    } catch (err) {
      return {
        ok: false,
        channelId: null,
        title: null,
        isAdmin: false,
        message: `Не удалось открыть канал ${ref}. Проверьте @username или числовой ID и добавьте бота @${this.username ?? 'бота'} администратором канала. (${safeError(err)})`,
      };
    }
  }

  /** Публикация отзыва в канал от имени бота. При ошибке бросает исключение с понятным текстом. */
  async publishReviewToChannel(text: string): Promise<{ channelId: string; messageId: number }> {
    if (!this.bot) {
      throw new Error('Бот не запущен: не задан BOT_TOKEN. Отзыв сохранён, администратор опубликует его позже.');
    }
    const ref = this.settings.getReviewChannelRef();
    const check = await this.checkChannel(ref);
    if (!check.ok || !check.channelId) {
      throw new Error(check.message || 'Не удалось получить доступ к каналу отзывов.');
    }
    try {
      const msg = await this.bot.api.sendMessage(
        /^-?\d+$/.test(check.channelId) ? Number(check.channelId) : check.channelId,
        text,
      );
      return { channelId: check.channelId, messageId: msg.message_id };
    } catch (err) {
      throw new Error(`Не удалось опубликовать отзыв в канале: ${safeError(err)}`);
    }
  }
}
