import { InlineKeyboard } from 'grammy';
import { PAYMENT_LABELS } from '@shop/shared';
import type { AppContext } from './context.js';
import { AppError, errorMessage } from './errors.js';
import { log } from './logger.js';
import { buyerDisplay, formatDateMsk } from './messenger.js';
import { upsertUser } from './services/users.js';

const ACCESS_STATE_LABELS: Record<string, string> = {
  empty: 'Вход не привязан',
  ready: 'Вход привязан',
  reserved: 'Ждёт покупателя',
  sold: 'Продан',
};

const JOB_LABELS: Record<string, string> = {
  pending: 'в очереди',
  processing: 'выполняется',
  done: 'готово',
  error: 'ошибка',
};

function helpText(appCtx: AppContext): string {
  const support = appCtx.settings.getSupportContactUrl();
  return [
    'Как купить аккаунт:',
    '1. Откройте Mini App кнопкой ниже и выберите товар.',
    '2. Нажмите «Перейти к покупке», выберите способ оплаты и нажмите «Перейти к администратору».',
    '3. В открывшемся чате с продавцом отправьте готовое сообщение. Оплата проходит в личной переписке.',
    '4. После подтверждения покупки статус появится в разделе «Покупки».',
    '',
    'Автоматическая выдача: бот пришлёт номер аккаунта и инструкцию. Введите номер в Telegram, запросите код, затем нажмите «Я запросил код» в заказе. Код придёт в этот чат.',
    '',
    'Отзыв можно оставить один раз по подтверждённому заказу в разделе «Покупки».',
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
      `Это магазин аккаунтов ${shopName}. Здесь можно выбрать аккаунт, оформить запрос на покупку и следить за заказами.`,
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
      if (o.status === 'confirmed' && o.deliveryStage) {
        lines.push(
          `Выдача: ${o.deliveryStage === 'awaiting_login' ? 'Ждём вход' : o.deliveryStage === 'delivered' ? 'Выдан' : 'Нужна помощь'}`,
        );
      }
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

  bot.command('access', async (ctx) => {
    if (!isAdmin(ctx.from?.id)) {
      await ctx.reply('Команда доступна только администраторам.');
      return;
    }
    pendingReject.delete(ctx.from!.id);
    const items = services.products.listAdmin({ includeHidden: true }).filter((p) => p.deliveryMode === 'auto' && p.accessState !== 'sold');
    if (items.length === 0) {
      await ctx.reply('Нет автоматических товаров, ожидающих привязки входа.');
      return;
    }
    const lines = ['Привязка входа в аккаунты:', ''];
    for (const p of items) {
      const job = p.accessJob ? ` · задание: ${JOB_LABELS[p.accessJob.status] ?? p.accessJob.status}${p.accessJob.error ? ` (${p.accessJob.error})` : ''}` : '';
      lines.push(`№${p.id} · ${p.title} · ${p.loginPhone ?? 'номер не указан'} · ${ACCESS_STATE_LABELS[p.accessState] ?? p.accessState}${job}`);
    }
    lines.push(
      '',
      'Запросить код: /access_request <номер товара>',
      'Войти с кодом: /access_confirm <номер товара> <код> [облачный пароль]',
      'Эти же действия доступны в Mini App на карточке товара.',
    );
    await ctx.reply(lines.join('\n'));
  });

  bot.command('access_request', async (ctx) => {
    if (!isAdmin(ctx.from?.id)) {
      await ctx.reply('Команда доступна только администраторам.');
      return;
    }
    const id = Number((ctx.match || '').trim().split(/\s+/)[0]);
    if (!Number.isInteger(id) || id <= 0) {
      await ctx.reply('Укажите номер товара: /access_request 12');
      return;
    }
    try {
      services.access.startBind(id);
      const product = services.products.requireRow(id);
      await ctx.reply(
        `Запрос кода отправлен на номер ${product.login_phone}. Код придёт на телефон аккаунта или в его Telegram.\n\nКогда получите код, отправьте:\n/access_confirm ${id} <код> [облачный пароль]`,
      );
    } catch (err) {
      await ctx.reply(err instanceof AppError ? err.message : 'Не удалось запросить код. Попробуйте позже.');
    }
  });

  bot.command('access_confirm', async (ctx) => {
    if (!isAdmin(ctx.from?.id)) {
      await ctx.reply('Команда доступна только администраторам.');
      return;
    }
    const parts = (ctx.match || '').trim().split(/\s+/).filter(Boolean);
    const id = Number(parts[0]);
    const code = parts[1] ?? '';
    const password = parts.slice(2).join(' ') || null;
    if (!Number.isInteger(id) || id <= 0 || !code) {
      await ctx.reply('Формат: /access_confirm <номер товара> <код> [облачный пароль]');
      return;
    }
    try {
      services.access.confirmBind(id, { code, cloudPassword: password });
      await ctx.reply('Код принят. Программа доступа выполняет вход. Проверьте статус командой /access через несколько секунд.');
    } catch (err) {
      await ctx.reply(err instanceof AppError ? err.message : 'Не удалось выполнить вход. Попробуйте позже.');
    }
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
    const match = /^o(c|rn|r|m):(\d+)$/.exec(ctx.callbackQuery.data);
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
      } else if (action === 'm') {
        await services.orders.manualDeliverOrder(orderId, adminId);
        await ctx.answerCallbackQuery({ text: 'Аккаунт выдан вручную.' });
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
