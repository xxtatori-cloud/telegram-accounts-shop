import { InlineKeyboard } from 'grammy';
import { PAYMENT_LABELS } from '@shop/shared';
import type { AppContext } from './context.js';
import { AppError, errorMessage } from './errors.js';
import { log } from './logger.js';
import { formatDateMsk } from './messenger.js';
import { upsertUser } from './services/users.js';

function helpText(appCtx: AppContext): string {
  const support = appCtx.settings.getSupportContactUrl();
  return [
    'Как купить аккаунт:',
    '1. Откройте Mini App кнопкой ниже и выберите товар.',
    '2. Нажмите «Купить» — откроется личный чат с продавцом с готовым сообщением о товаре.',
    '3. Отправьте сообщение и оплатите покупку так, как договоритесь с продавцом в личном чате.',
    '',
    'Оплата не списывается автоматически. Вывод средств недоступен.',
    support ? `\nПоддержка: ${support}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Обработчики команд и кнопок Telegram-бота. Регистрируются до запуска long polling. */
export function registerBotHandlers(ctx: AppContext): void {
  const services = ctx;
  const bot = services.messenger.bot;
  if (!bot) return;

  const isAdmin = (id: number | undefined): boolean => id !== undefined && ctx.config.adminIds.has(String(id));
  const pendingReject = new Map<number, number>();

  const startKeyboard = (admin: boolean): InlineKeyboard => {
    const kb = new InlineKeyboard().webApp('Открыть магазин', ctx.config.webAppUrl);
    if (admin) kb.row().webApp('Админ-панель', services.messenger.webAppUrlWithStart('admin'));
    return kb;
  };

  bot.command('start', async (ctx) => {
    const from = ctx.from;
    if (!from) return;
    const user = upsertUser(services.db, {
      id: from.id,
      username: from.username ?? null,
      first_name: from.first_name ?? null,
      last_name: from.last_name ?? null,
      language_code: from.language_code ?? null,
    });
    const admin = isAdmin(from.id);
    const shopName = services.settings.get('shop_name', 'Boley Store') || 'Boley Store';
    const lines = [
      `Здравствуйте, ${user.first_name || 'покупатель'}!`,
      '',
      `Это магазин аккаунтов ${shopName}. Выберите товар в Mini App и напишите продавцу — покупка проходит в личном чате.`,
    ];
    if (admin) {
      lines.push('', `Вы администратор. Ваш Telegram ID: ${from.id}.`, 'Кнопка «Админ-панель» открывает управление товарами и заказами.');
    }
    await ctx.reply(lines.join('\n'), { reply_markup: startKeyboard(admin) });
  });

  bot.command('help', async (ctx) => {
    await ctx.reply(helpText(services));
  });

  bot.command('admin', async (ctx) => {
    if (!isAdmin(ctx.from?.id)) {
      await ctx.reply('Команда доступна только администраторам.');
      return;
    }
    pendingReject.delete(ctx.from!.id);
    await ctx.reply('Админ-панель находится в том же Mini App. Нажмите кнопку ниже.', {
      reply_markup: new InlineKeyboard().webApp('Открыть админ-панель', services.messenger.webAppUrlWithStart('admin')),
    });
  });

  bot.command('orders', async (ctx) => {
    if (!isAdmin(ctx.from?.id)) {
      await ctx.reply('Команда доступна только администраторам.');
      return;
    }
    pendingReject.delete(ctx.from!.id);
    const orders = services.orders.listAdminOrders({ limit: 10 });
    if (orders.length === 0) {
      await ctx.reply('Заказов пока нет.');
      return;
    }
    for (const o of orders) {
      const buyer = o.buyer.username
        ? `@${o.buyer.username}`
        : `${[o.buyer.firstName, o.buyer.lastName].filter(Boolean).join(' ') || 'Без имени'} (без username)`;
      const price = o.paymentMethod === 'stars' ? `${o.priceStars ?? 0} Telegram Stars` : `${o.priceRub ?? 0} ₽`;
      const lines = [
        `Заказ №${o.id} · ${o.status === 'pending' ? 'Ожидает подтверждения' : o.status === 'confirmed' ? 'Подтверждён' : o.status === 'rejected' ? 'Отклонён' : 'Отменён'}`,
        `Покупатель: ${buyer}`,
        `ID: ${o.userId}`,
        `Товар: ${o.productTitle}`,
        `Стоимость: ${price}`,
        `Способ оплаты: ${PAYMENT_LABELS[o.paymentMethod]}`,
        `Создан: ${formatDateMsk(o.createdAt)}`,
      ];
      const kb = new InlineKeyboard();
      if (o.canConfirm) kb.text('Подтвердить покупку', `oc:${o.id}`).text('Отклонить', `or:${o.id}`).row();
      kb.url('Открыть заказ', services.messenger.deepLink(`order_${o.id}`));
      await ctx.reply(lines.join('\n'), { reply_markup: kb });
    }
  });

  bot.command('stats', async (ctx) => {
    if (!isAdmin(ctx.from?.id)) {
      await ctx.reply('Команда доступна только администраторам.');
      return;
    }
    const s = services.stats.getStats();
    await ctx.reply(
      [
        'Статистика магазина',
        '',
        `Выручка по картам (справочно): ${s.revenueRub} ₽`,
        `Выручка в Telegram Stars: ${s.revenueStars} Stars${s.revenueStarsRubEquivalent > 0 ? ` (≈ ${s.revenueStarsRubEquivalent} ₽)` : ''}`,
        `Продаж: ${s.salesCount}`,
        `Уникальных покупателей: ${s.uniqueBuyers}`,
        `Ожидают подтверждения: ${s.pendingOrders}`,
        `Доступных товаров: ${s.availableProducts}`,
        `Конверсия просмотров в заказы: ${s.conversionPercent}%`,
        `Средний чек: ${s.averageCheckRub} ₽${s.averageCheckBase > 0 ? ` (по ${s.averageCheckBase} заказам с ценой в рублях)` : ''}`,
      ].join('\n'),
    );
  });

  bot.command('cancel', async (ctx) => {
    if (ctx.from) pendingReject.delete(ctx.from.id);
    await ctx.reply('Действие отменено.');
  });

  bot.on('callback_query:data', async (ctx) => {
    const adminId = ctx.from.id;
    if (!isAdmin(adminId)) {
      await ctx.answerCallbackQuery({ text: 'Недостаточно прав.', show_alert: true });
      return;
    }
    const match = /^o(c|rn|r):(\d+)$/.exec(ctx.callbackQuery.data);
    if (!match) {
      await ctx.answerCallbackQuery();
      return;
    }
    const action = match[1]!;
    const orderId = Number(match[2]);
    try {
      if (action === 'c') {
        const result = await services.orders.confirmOrder(orderId, adminId);
        await ctx.answerCallbackQuery({ text: result.alreadyConfirmed ? 'Заказ уже подтверждён.' : 'Покупка подтверждена.' });
      } else if (action === 'r') {
        pendingReject.set(adminId, orderId);
        await ctx.answerCallbackQuery();
        await ctx.reply(
          `Заказ №${orderId}. Отправьте причину отклонения одним сообщением (необязательно) или нажмите «Без причины». Для отмены введите /cancel.`,
          { reply_markup: new InlineKeyboard().text('Без причины', `orn:${orderId}`) },
        );
      } else if (action === 'rn') {
        pendingReject.delete(adminId);
        const result = await services.orders.rejectOrder(orderId, adminId);
        await ctx.answerCallbackQuery({ text: result.alreadyRejected ? 'Заказ уже отклонён.' : 'Запрос отклонён.' });
      }
    } catch (err) {
      const message = err instanceof AppError ? err.message : 'Не удалось выполнить действие. Попробуйте ещё раз.';
      if (!(err instanceof AppError)) log.error('Ошибка действия администратора в боте', { action, orderId, error: errorMessage(err) });
      await ctx.answerCallbackQuery({ text: message.slice(0, 190), show_alert: true });
    }
  });

  // Причина отклонения: следующее текстовое сообщение администратора после нажатия «Отклонить».
  bot.on('message:text', async (ctx) => {
    const adminId = ctx.from?.id;
    if (adminId === undefined) return;
    const orderId = pendingReject.get(adminId);
    if (orderId === undefined) return;
    const text = ctx.message.text.trim();
    if (text.startsWith('/')) return;
    pendingReject.delete(adminId);
    try {
      await services.orders.rejectOrder(orderId, adminId, text.slice(0, 1000));
      await ctx.reply(`Заказ №${orderId} отклонён. Причина сохранена в заметке.`);
    } catch (err) {
      await ctx.reply(err instanceof AppError ? err.message : 'Не удалось отклонить заказ. Попробуйте позже.');
    }
  });
}
