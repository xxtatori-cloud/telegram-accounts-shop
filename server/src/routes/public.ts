import type { FastifyInstance } from 'fastify';
import {
  REVIEW_CHANNEL_URL,
  isProductPublic,
  purchaseIntentSchema,
  reviewInputSchema,
  type PaymentMethod,
} from '@shop/shared';
import type { AppContext } from '../context.js';
import { AppError } from '../errors.js';
import {
  currentUser,
  isAdmin,
  makeAuthHooks,
  parseBody,
  parseId,
  parseOptionalBool,
  parseOptionalString,
} from '../http.js';
import { signInitData } from '../telegramAuth.js';

const DEV_BUYER = { id: 700000001, first_name: 'Тест', last_name: 'Покупатель', username: 'test_buyer' };

export async function registerPublicRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { authenticate } = makeAuthHooks(ctx);

  // --- Служебные маршруты без авторизации ---
  app.get('/healthz', async () => ({
    ok: true,
    service: 'tg-account-shop',
    database: 'ok',
    botEnabled: ctx.messenger.enabled,
    accessConfigured: !!ctx.config.sessionKey && !!ctx.config.internalApiKey,
    reviewChannelId: ctx.settings.getReviewChannelId() || null,
    uptimeSec: Math.round(process.uptime()),
  }));

  app.get('/api/dev/status', async () => {
    const enabled = ctx.config.allowDevAuth && !!ctx.config.botToken;
    return {
      enabled,
      admins: enabled ? [...ctx.config.adminIds] : [],
      buyerId: DEV_BUYER.id,
    };
  });

  app.post('/api/dev/auth', async (req) => {
    if (!ctx.config.allowDevAuth || !ctx.config.botToken) {
      throw new AppError(403, 'DEV_AUTH_DISABLED', 'Локальный вход отключён.');
    }
    const body = (req.body ?? {}) as { as?: string; adminId?: string | number };
    let user;
    if (body.as === 'admin') {
      const adminIds = [...ctx.config.adminIds];
      const wanted = body.adminId !== undefined ? String(body.adminId) : adminIds[0]!;
      if (!ctx.config.adminIds.has(wanted)) throw new AppError(400, 'BAD_ADMIN_ID', 'Этот ID не входит в ADMIN_IDS.');
      user = { id: Number(wanted), first_name: 'Администратор', username: 'shop_admin' };
    } else {
      user = DEV_BUYER;
    }
    const initData = signInitData(user, ctx.config.botToken);
    return { initData, user };
  });

  // --- Публичные эндпоинты Mini App (нужен валидный initData) ---
  app.get('/api/me', { preHandler: authenticate }, async (req) => {
    const user = currentUser(req);
    const row = ctx.upsertUser(user);
    const admin = ctx.config.adminIds.has(String(user.id));
    const orderCounts = ctx.db.get<{ total: number; confirmed: number; pending: number }>(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END), 0) AS confirmed,
              COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending
       FROM orders WHERE user_id = ?`,
      [user.id],
    );
    const favorites = ctx.db.get<{ c: number }>('SELECT COUNT(*) AS c FROM favorites WHERE user_id = ?', [user.id]);
    return {
      user: {
        telegramId: row.telegram_id,
        username: row.username,
        firstName: row.first_name,
        lastName: row.last_name,
        photoUrl: row.photo_url,
        languageCode: row.language_code,
      },
      isAdmin: admin,
      stats: {
        purchases: orderCounts?.total ?? 0,
        confirmedPurchases: orderCounts?.confirmed ?? 0,
        pendingOrders: orderCounts?.pending ?? 0,
        favorites: favorites?.c ?? 0,
      },
      startParam: req.startParam ?? null,
    };
  });

  app.get('/api/shop', { preHandler: authenticate }, async () => {
    return { shop: ctx.settings.getPublicShop(), reviewChannelUrl: REVIEW_CHANNEL_URL };
  });

  app.get('/api/products', { preHandler: authenticate }, async (req) => {
    const q = (req.query ?? {}) as Record<string, unknown>;
    const accountTypeRaw = parseOptionalString(q.accountType);
    if (accountTypeRaw && accountTypeRaw !== 'new' && accountTypeRaw !== 'old') {
      throw new AppError(400, 'BAD_QUERY', 'Тип аккаунта указан неверно.');
    }
    const sortRaw = parseOptionalString(q.sort) ?? 'new';
    if (!['new', 'price_asc', 'price_desc', 'sales'].includes(sortRaw)) {
      throw new AppError(400, 'BAD_QUERY', 'Сортировка указана неверно.');
    }
    const result = ctx.products.listPublic({
      query: parseOptionalString(q.query),
      country: parseOptionalString(q.country),
      accountType: accountTypeRaw as 'new' | 'old' | undefined,
      premium: parseOptionalBool(q.premium),
      spamBlock: parseOptionalBool(q.spamBlock),
      sort: sortRaw as 'new' | 'price_asc' | 'price_desc' | 'sales',
      limit: q.limit !== undefined ? Number(q.limit) : undefined,
      offset: q.offset !== undefined ? Number(q.offset) : undefined,
    });
    return result;
  });

  app.get('/api/products/:id', { preHandler: authenticate }, async (req) => {
    const user = currentUser(req);
    const id = parseId((req.params as { id?: string }).id, 'Товар');
    return ctx.products.getForViewer(id, user.id, isAdmin(ctx, req));
  });

  app.post('/api/products/:id/purchase-intent', { preHandler: authenticate }, async (req) => {
    const user = currentUser(req);
    const id = parseId((req.params as { id?: string }).id, 'Товар');
    const body = parseBody(purchaseIntentSchema, req.body);
    ctx.upsertUser(user);
    const result = await ctx.orders.purchaseIntent(user.id, id, body.paymentMethod);
    return result;
  });

  app.get('/api/orders/my', { preHandler: authenticate }, async (req) => {
    const user = currentUser(req);
    return { items: ctx.orders.listMyOrders(user.id) };
  });

  app.get('/api/orders/:id', { preHandler: authenticate }, async (req) => {
    const user = currentUser(req);
    const id = parseId((req.params as { id?: string }).id, 'Заказ');
    return { order: ctx.orders.getMyOrder(user.id, id) };
  });

  app.post('/api/orders/:id/cancel', { preHandler: authenticate }, async (req) => {
    const user = currentUser(req);
    const id = parseId((req.params as { id?: string }).id, 'Заказ');
    const result = await ctx.orders.cancelOrder(id, user.id);
    return { order: ctx.orders.getMyOrder(user.id, id), alreadyCancelled: result.alreadyCancelled };
  });

  app.post('/api/orders/:id/code-request', { preHandler: authenticate }, async (req) => {
    const user = currentUser(req);
    const id = parseId((req.params as { id?: string }).id, 'Заказ');
    await ctx.access.requestCode(id, user.id);
    return { order: ctx.orders.getMyOrder(user.id, id) };
  });

  app.post('/api/reviews', { preHandler: authenticate }, async (req) => {
    const user = currentUser(req);
    const input = parseBody(reviewInputSchema, req.body);
    return ctx.reviews.createReview({ telegramId: user.id, username: user.username ?? null }, input);
  });

  app.get('/api/favorites', { preHandler: authenticate }, async (req) => {
    const user = currentUser(req);
    const rows = ctx.db.all<{ product_id: number }>(
      `SELECT f.product_id FROM favorites f JOIN products p ON p.id = f.product_id
       WHERE f.user_id = ? AND p.is_deleted = 0 ORDER BY f.created_at DESC`,
      [user.id],
    );
    const items = rows
      .map((r) => ctx.products.getRow(r.product_id))
      .filter((p): p is NonNullable<typeof p> => !!p)
      .map((p) => ctx.products.toPreview(p));
    return { items };
  });

  app.post('/api/favorites/:productId', { preHandler: authenticate }, async (req) => {
    const user = currentUser(req);
    const productId = parseId((req.params as { productId?: string }).productId, 'Товар');
    const product = ctx.products.getRow(productId);
    if (
      !product ||
      !isProductPublic({
        isPublished: !!product.is_published,
        isAvailable: !!product.is_available,
        stock: product.stock,
        isDeleted: !!product.is_deleted,
      })
    ) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Товар не найден или уже недоступен.');
    }
    ctx.db.run('INSERT OR IGNORE INTO favorites (user_id, product_id, created_at) VALUES (?, ?, ?)', [
      user.id,
      productId,
      new Date().toISOString(),
    ]);
    return { favorite: true };
  });

  app.delete('/api/favorites/:productId', { preHandler: authenticate }, async (req) => {
    const user = currentUser(req);
    const productId = parseId((req.params as { productId?: string }).productId, 'Товар');
    ctx.db.run('DELETE FROM favorites WHERE user_id = ? AND product_id = ?', [user.id, productId]);
    return { favorite: false };
  });

  // Используется только в тестах/разработке для проверки типов оплаты на клиенте.
  app.get('/api/payment-methods', { preHandler: authenticate }, async () => ({
    methods: [
      { id: 'card' as PaymentMethod, label: 'Банковская карта' },
      { id: 'stars' as PaymentMethod, label: 'Telegram Stars' },
    ],
  }));
}
