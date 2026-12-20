import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import type { AppConfig } from './config.js';
import type { AppContext } from './context.js';
import { openDatabase, type Database } from './db.js';
import { AppError, errorMessage } from './errors.js';
import { log } from './logger.js';
import { Messenger } from './messenger.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerInternalRoutes } from './routes/internal.js';
import { registerPublicRoutes } from './routes/public.js';
import { AccessService } from './services/access.js';
import { OrderService } from './services/orders.js';
import { ProductService } from './services/products.js';
import { ReviewService } from './services/reviews.js';
import { StatsService } from './services/stats.js';
import { upsertUser } from './services/users.js';
import { SettingsService } from './settings.js';

export interface BuiltApp {
  app: FastifyInstance;
  ctx: AppContext;
  startBackground: () => void;
  close: () => Promise<void>;
}

export async function buildApp(config: AppConfig): Promise<BuiltApp> {
  const db: Database = openDatabase(config.databasePath, config.migrationsDir);
  fs.mkdirSync(config.uploadDir, { recursive: true });
  fs.mkdirSync(config.publicDir, { recursive: true });

  const settings = new SettingsService(db, config);
  const messenger = new Messenger(db, config, settings);
  const products = new ProductService(db, config, settings);
  const orders = new OrderService(db, config, settings, products, messenger);
  const access = new AccessService(db, config, settings, products, orders, messenger);
  const reviews = new ReviewService(db, config, settings, messenger);
  const stats = new StatsService(db);

  const ctx: AppContext = {
    config,
    db,
    settings,
    products,
    orders,
    access,
    reviews,
    stats,
    messenger,
    upsertUser: (user) => upsertUser(db, user),
  };

  const app = Fastify({ logger: false, trustProxy: true, bodyLimit: 1024 * 1024 });

  await app.register(multipart, {
    limits: { fileSize: 25 * 1024 * 1024, files: 1, fields: 10 },
  });

  await app.register(fastifyStatic, {
    root: config.publicDir,
    prefix: '/',
    index: ['index.html'],
  });

  await app.register(fastifyStatic, {
    root: config.uploadDir,
    prefix: '/uploads/',
    decorateReply: false,
    cacheControl: true,
    maxAge: '7d',
  });

  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    return payload;
  });

  await registerPublicRoutes(app, ctx);
  await registerAdminRoutes(app, ctx);
  await registerInternalRoutes(app, ctx);

  app.setNotFoundHandler((req, reply) => {
    const url = req.url.split('?')[0] ?? '';
    if (
      req.method === 'GET' &&
      url !== '/api' &&
      !url.startsWith('/api/') &&
      !url.startsWith('/uploads/') &&
      !url.startsWith('/internal/') &&
      url !== '/internal'
    ) {
      const indexPath = path.join(config.publicDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        return reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').send(fs.createReadStream(indexPath));
      }
    }
    return reply.code(404).send({ error: 'Не найдено.', code: 'NOT_FOUND' });
  });

  app.setErrorHandler((err: FastifyError | AppError, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({ error: err.message, code: err.code, ...(err.fields ? { fields: err.fields } : {}) });
    }
    const anyErr = err as FastifyError & { code?: string; statusCode?: number };
    if (anyErr.code === 'FST_REQ_FILE_TOO_LARGE') {
      return reply.code(413).send({ error: 'Файл слишком большой.', code: 'FILE_TOO_LARGE' });
    }
    if (anyErr.validation) {
      return reply.code(400).send({ error: 'Неверный формат запроса.', code: 'VALIDATION_ERROR' });
    }
    if (anyErr.statusCode && anyErr.statusCode >= 400 && anyErr.statusCode < 500) {
      return reply.code(anyErr.statusCode).send({ error: anyErr.message || 'Неверный запрос.', code: anyErr.code || 'BAD_REQUEST' });
    }
    log.error('Внутренняя ошибка API', { method: req.method, path: req.url.split('?')[0], error: errorMessage(err) });
    return reply.code(500).send({ error: 'Внутренняя ошибка сервера. Попробуйте позже.', code: 'INTERNAL_ERROR' });
  });

  let timer: NodeJS.Timeout | null = null;
  let ticking = false;

  const startBackground = (): void => {
    if (timer) return;
    const runTick = async (): Promise<void> => {
      if (ticking) return;
      ticking = true;
      try {
        const result = await access.tick();
        if (result.timedOut > 0 || result.codesDelivered > 0) {
          log.info('Фоновая задача выдачи выполнена', result);
        }
      } catch (err) {
        log.error('Ошибка фоновой задачи выдачи', { error: errorMessage(err) });
      } finally {
        ticking = false;
      }
    };
    timer = setInterval(() => void runTick(), 4000);
    setTimeout(() => void runTick(), 1500).unref();
  };

  const close = async (): Promise<void> => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    try {
      await app.close();
    } catch {
      // ignore
    }
    await messenger.stop();
    try {
      db.close();
    } catch {
      // ignore
    }
  };

  return { app, ctx, startBackground, close };
}
