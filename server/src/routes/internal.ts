import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { safeEqual } from '../crypto.js';
import { AppError } from '../errors.js';
import { parseBody, parseId } from '../http.js';

const jobResultSchema = z.object({
  ok: z.boolean(),
  error: z.string().max(1000).optional(),
  pendingSession: z.string().optional(),
  phoneCodeHash: z.string().max(200).optional(),
  session: z.string().optional(),
  baselineHashes: z.array(z.string()).optional(),
});

const codeEventSchema = z.object({
  productId: z.coerce.number().int().positive(),
  code: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => /^\d{4,8}$/.test(v), 'Код должен состоять из 4–8 цифр.'),
});

const loggedInSchema = z.object({
  productId: z.coerce.number().int().positive(),
});

const deliveryFailedSchema = z.object({
  productId: z.coerce.number().int().positive(),
  reason: z.string().max(500).optional(),
});

/** Внутренние маршруты для программы доступа. Защищены ключом X-Internal-Key. */
export async function registerInternalRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const internalAuth = async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    const expected = ctx.config.internalApiKey;
    if (!expected) throw new AppError(503, 'INTERNAL_NOT_CONFIGURED', 'Внутренний API не настроен: задайте INTERNAL_API_KEY или SESSION_KEY.');
    const header = req.headers['x-internal-key'];
    const given = Array.isArray(header) ? header[0] : header;
    if (!given || typeof given !== 'string' || !safeEqual(given, expected)) {
      throw new AppError(401, 'INTERNAL_AUTH_ERROR', 'Неверный ключ внутреннего API.');
    }
  };
  const opts = { preHandler: internalAuth };

  app.get('/internal/access/health', opts, async () => ({
    ok: true,
    sessionKeyConfigured: !!ctx.config.sessionKey,
    tgApiConfigured: !!ctx.config.tgApiId && !!ctx.config.tgApiHash,
    serverTime: new Date().toISOString(),
  }));

  app.get('/internal/access/jobs/next', opts, async () => {
    return { job: ctx.access.claimNextJob() };
  });

  app.post('/internal/access/jobs/:id/result', opts, async (req) => {
    const id = parseId((req.params as { id?: string }).id, 'Задание');
    const body = parseBody(jobResultSchema, req.body);
    const result = ctx.access.completeJob(id, body);
    return result;
  });

  app.get('/internal/access/monitors', opts, async () => {
    return { monitors: ctx.access.getMonitors() };
  });

  app.post('/internal/access/orders/:orderId/code', opts, async (req) => {
    const orderId = parseId((req.params as { orderId?: string }).orderId, 'Заказ');
    const body = parseBody(codeEventSchema, req.body);
    return ctx.access.handleCodeEvent({ orderId, productId: body.productId, code: String(body.code) });
  });

  app.post('/internal/access/orders/:orderId/logged-in', opts, async (req) => {
    const orderId = parseId((req.params as { orderId?: string }).orderId, 'Заказ');
    const body = parseBody(loggedInSchema, req.body);
    return ctx.access.handleLoggedIn({ orderId, productId: body.productId });
  });

  app.post('/internal/access/orders/:orderId/delivery-failed', opts, async (req) => {
    const orderId = parseId((req.params as { orderId?: string }).orderId, 'Заказ');
    const body = parseBody(deliveryFailedSchema, req.body);
    return ctx.access.handleDeliveryFailed({ orderId, productId: body.productId, reason: body.reason });
  });
}
