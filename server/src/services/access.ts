import {
  CODE_RESEND_COOLDOWN_SECONDS,
  MAX_CODE_REQUESTS,
  normalizePhone,
} from '@shop/shared';
import type { AppConfig } from '../config.js';
import { decryptSecret, encryptSecret } from '../crypto.js';
import { nowIso, type Database } from '../db.js';
import { AppError } from '../errors.js';
import { log } from '../logger.js';
import type { AccessJobRow, OrderRow, ProductRow } from '../rows.js';
import type { SettingsService } from '../settings.js';
import type { ProductService } from './products.js';
import type { OrderService } from './orders.js';
import type { Messenger } from '../messenger.js';

export interface BindConfirmInput {
  code: string;
  cloudPassword?: string | null;
}

export interface AccessJobPayload {
  phone?: string;
  code?: string;
  cloudPassword?: string | null;
  pendingSession?: string;
  phoneCodeHash?: string | null;
}

export interface AccessJobNext {
  jobId: number;
  type: 'bind_request' | 'bind_confirm';
  productId: number;
  phone: string;
  payload: AccessJobPayload;
}

export interface AccessJobResult {
  ok: boolean;
  error?: string;
  pendingSession?: string;
  phoneCodeHash?: string;
  session?: string;
  baselineHashes?: string[];
}

export interface AccessMonitor {
  orderId: number;
  productId: number;
  phone: string;
  session: string;
  cloudPassword: string | null;
  baselineHashes: string[];
}

export interface CodeEventResult {
  accepted: boolean;
  delivered: boolean;
  reason?: string;
}

export class AccessService {
  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
    private readonly settings: SettingsService,
    private readonly products: ProductService,
    private readonly orders: OrderService,
    private readonly messenger: Messenger,
  ) {}

  private assertAutomationConfigured(): void {
    if (!this.config.sessionKey) {
      throw new AppError(503, 'ACCESS_NOT_CONFIGURED', 'Программа доступа не настроена: задайте SESSION_KEY в окружении.');
    }
    if (!this.config.internalApiKey) {
      throw new AppError(503, 'ACCESS_NOT_CONFIGURED', 'Программа доступа не настроена: задайте INTERNAL_API_KEY или SESSION_KEY.');
    }
  }

  private getJob(id: number): AccessJobRow {
    const job = this.db.get<AccessJobRow>('SELECT * FROM access_jobs WHERE id = ?', [id]);
    if (!job) throw new AppError(404, 'ACCESS_JOB_NOT_FOUND', 'Задание программы доступа не найдено.');
    return job;
  }

  private activeJob(productId: number): AccessJobRow | undefined {
    return this.db.get<AccessJobRow>(
      `SELECT * FROM access_jobs WHERE product_id = ? AND status IN ('pending', 'processing') ORDER BY id DESC LIMIT 1`,
      [productId],
    );
  }

  /** Шаг 1: админ нажал «Запросить код» в карточке товара. */
  startBind(productId: number): { jobId: number } {
    this.assertAutomationConfigured();
    const product = this.products.requireRow(productId);
    if (product.is_deleted) throw new AppError(409, 'PRODUCT_DELETED', 'Товар удалён. Восстановите его перед привязкой входа.');
    if (product.delivery_mode !== 'auto') {
      throw new AppError(409, 'NOT_AUTO_DELIVERY', 'Привязка входа доступна только для автоматической выдачи.');
    }
    if (!product.login_phone) throw new AppError(409, 'PHONE_REQUIRED', 'В товаре не указан номер аккаунта.');
    if (product.access_state === 'ready') throw new AppError(409, 'ACCESS_ALREADY_READY', 'Вход в аккаунт уже привязан.');
    if (product.access_state === 'reserved') throw new AppError(409, 'ACCESS_RESERVED', 'Покупатель уже входит в этот аккаунт.');
    if (product.access_state === 'sold') throw new AppError(409, 'ACCESS_SOLD', 'Аккаунт уже продан. Привязка входа недоступна.');
    const active = this.activeJob(productId);
    if (active) {
      throw new AppError(409, 'ACCESS_JOB_ACTIVE', 'Операция с входом уже выполняется. Подождите несколько секунд.');
    }

    const now = nowIso();
    const res = this.db.run(
      `INSERT INTO access_jobs (product_id, type, payload_enc, status, error, created_at, updated_at, processed_at)
       VALUES (?, 'bind_request', ?, 'pending', NULL, ?, ?, NULL)`,
      [productId, encryptSecret(JSON.stringify({ phone: product.login_phone }), this.config.sessionKey), now, now],
    );
    return { jobId: res.lastInsertRowid };
  }

  /** Шаг 2: админ ввёл код (и, при необходимости, облачный пароль) и нажал «Войти». */
  confirmBind(productId: number, input: BindConfirmInput): { jobId: number } {
    this.assertAutomationConfigured();
    const product = this.products.requireRow(productId);
    if (product.delivery_mode !== 'auto') {
      throw new AppError(409, 'NOT_AUTO_DELIVERY', 'Привязка входа доступна только для автоматической выдачи.');
    }
    if (product.is_deleted) throw new AppError(409, 'PRODUCT_DELETED', 'Товар удалён. Восстановите его перед привязкой входа.');
    if (product.access_state === 'ready') throw new AppError(409, 'ACCESS_ALREADY_READY', 'Вход в аккаунт уже привязан.');
    if (product.access_state === 'reserved') throw new AppError(409, 'ACCESS_RESERVED', 'Покупатель уже входит в этот аккаунт.');
    if (product.access_state === 'sold') throw new AppError(409, 'ACCESS_SOLD', 'Аккаунт уже продан. Привязка входа недоступна.');
    if (!product.login_phone) throw new AppError(409, 'PHONE_REQUIRED', 'В товаре не указан номер аккаунта.');

    const code = String(input.code ?? '').trim();
    if (!/^\d{4,8}$/.test(code)) throw new AppError(422, 'VALIDATION_ERROR', 'Введите код из Telegram — только цифры, от 4 до 8 знаков.', { code: 'Введите код из Telegram (4–8 цифр).' });
    const cloudPassword = input.cloudPassword ? String(input.cloudPassword).slice(0, 256) : null;
    if (this.activeJob(productId)) {
      throw new AppError(409, 'ACCESS_JOB_ACTIVE', 'Операция с входом уже выполняется. Подождите несколько секунд.');
    }
    const pending = this.db.get<{ pending_session_enc: string; phone_code_hash: string | null }>(
      'SELECT pending_session_enc, phone_code_hash FROM access_pending WHERE product_id = ?',
      [productId],
    );
    if (!pending) {
      throw new AppError(409, 'ACCESS_CODE_NOT_REQUESTED', 'Сначала запросите код входа, затем введите код из Telegram.');
    }
    let pendingSession: string;
    try {
      pendingSession = decryptSecret(pending.pending_session_enc, this.config.sessionKey);
    } catch {
      throw new AppError(500, 'ACCESS_DECRYPT_ERROR', 'Не удалось расшифровать сохранённую сессию. Проверьте SESSION_KEY и запросите код заново.');
    }
    const payload: AccessJobPayload = {
      phone: product.login_phone,
      code,
      cloudPassword,
      pendingSession,
      phoneCodeHash: pending.phone_code_hash,
    };
    const now = nowIso();
    const res = this.db.run(
      `INSERT INTO access_jobs (product_id, type, payload_enc, status, error, created_at, updated_at, processed_at)
       VALUES (?, 'bind_confirm', ?, 'pending', NULL, ?, ?, NULL)`,
      [productId, encryptSecret(JSON.stringify(payload), this.config.sessionKey), now, now],
    );
    return { jobId: res.lastInsertRowid };
  }

  /** Вызывается программой доступа: берёт следующее задание в работу. */
  claimNextJob(): AccessJobNext | null {
    if (!this.config.sessionKey) return null;
    for (let attempt = 0; attempt < 10; attempt++) {
      const claimed = this.db.tx(() => {
        const job = this.db.get<AccessJobRow>(`SELECT * FROM access_jobs WHERE status = 'pending' ORDER BY id ASC LIMIT 1`);
        if (!job) return null;
        const now = nowIso();
        this.db.run(`UPDATE access_jobs SET status = 'processing', updated_at = ? WHERE id = ? AND status = 'pending'`, [now, job.id]);
        return job;
      });
      if (!claimed) return null;

      const product = this.products.getRow(claimed.product_id);
      const fail = (error: string): void => {
        const now = nowIso();
        this.db.run(
          `UPDATE access_jobs SET status = 'error', error = ?, updated_at = ?, processed_at = ? WHERE id = ?`,
          [error, now, now, claimed.id],
        );
      };
      if (!product) {
        fail('Товар не найден.');
        continue;
      }
      if (product.delivery_mode !== 'auto') {
        fail('Товар больше не использует автоматическую выдачу.');
        continue;
      }
      if (product.access_state !== 'empty') {
        fail('Вход уже привязан или товар продан. Новое задание не выполнено.');
        continue;
      }
      if (!product.login_phone) {
        fail('В товаре не указан номер аккаунта.');
        continue;
      }
      if (claimed.type === 'bind_request') {
        return { jobId: claimed.id, type: 'bind_request', productId: product.id, phone: product.login_phone, payload: {} };
      }
      if (!claimed.payload_enc) {
        fail('В задании нет данных для входа.');
        continue;
      }
      let payload: AccessJobPayload;
      try {
        payload = JSON.parse(decryptSecret(claimed.payload_enc, this.config.sessionKey)) as AccessJobPayload;
      } catch {
        fail('Не удалось расшифровать данные задания. Проверьте SESSION_KEY.');
        continue;
      }
      if (!payload.pendingSession || !payload.code) {
        fail('В задании не хватает кода или сессии.');
        continue;
      }
      return {
        jobId: claimed.id,
        type: 'bind_confirm',
        productId: product.id,
        phone: product.login_phone,
        payload: {
          code: payload.code,
          cloudPassword: payload.cloudPassword ?? null,
          pendingSession: payload.pendingSession,
          phoneCodeHash: payload.phoneCodeHash ?? null,
        },
      };
    }
    return null;
  }

  /** Вызывается программой доступа: результат выполнения задания. */
  completeJob(jobId: number, result: AccessJobResult): { ok: boolean; error?: string } {
    if (!this.config.sessionKey) throw new AppError(503, 'ACCESS_NOT_CONFIGURED', 'SESSION_KEY не задан.');
    const job = this.getJob(jobId);
    if (job.status === 'done') return { ok: true };
    if (job.status === 'error') return { ok: false, error: job.error ?? 'Задание завершилось с ошибкой.' };

    const fail = (error: string): { ok: false; error: string } => {
      const now = nowIso();
      this.db.run(`UPDATE access_jobs SET status = 'error', error = ?, updated_at = ?, processed_at = ? WHERE id = ?`, [
        error.slice(0, 500),
        now,
        now,
        jobId,
      ]);
      return { ok: false, error: error.slice(0, 500) };
    };

    if (!result.ok) return fail(result.error || 'Неизвестная ошибка программы доступа.');

    const product = this.products.getRow(job.product_id);
    if (!product) return fail('Товар не найден.');
    if (product.delivery_mode !== 'auto') return fail('Товар больше не использует автоматическую выдачу.');
    if (product.access_state !== 'empty') return fail('Вход уже привязан или товар продан. Результат не сохранён.');

    if (job.type === 'bind_request') {
      if (!result.pendingSession) return fail('Программа доступа не вернула промежуточную сессию.');
      try {
        const enc = encryptSecret(result.pendingSession, this.config.sessionKey);
        const phoneCodeHash = result.phoneCodeHash ? String(result.phoneCodeHash).slice(0, 200) : null;
        const now = nowIso();
        this.db.tx(() => {
          this.db.run(
            `INSERT INTO access_pending (product_id, pending_session_enc, phone_code_hash, created_at) VALUES (?, ?, ?, ?)
             ON CONFLICT(product_id) DO UPDATE SET pending_session_enc = excluded.pending_session_enc,
               phone_code_hash = excluded.phone_code_hash, created_at = excluded.created_at`,
            [product.id, enc, phoneCodeHash, now],
          );
          this.db.run(`UPDATE access_jobs SET status = 'done', error = NULL, updated_at = ?, processed_at = ? WHERE id = ?`, [
            now,
            now,
            jobId,
          ]);
        });
        return { ok: true };
      } catch {
        return fail('Не удалось сохранить промежуточную сессию. Проверьте SESSION_KEY.');
      }
    }

    // bind_confirm
    if (!result.session) return fail('Программа доступа не вернула сессию входа.');
    let cloudPassword: string | null = null;
    if (job.payload_enc) {
      try {
        const payload = JSON.parse(decryptSecret(job.payload_enc, this.config.sessionKey)) as AccessJobPayload;
        cloudPassword = payload.cloudPassword ?? null;
      } catch {
        // Пароль не критичен для сохранения входа; продолжим без него.
      }
    }
    try {
      const sessionEnc = encryptSecret(result.session, this.config.sessionKey);
      const cloudEnc = cloudPassword ? encryptSecret(cloudPassword, this.config.sessionKey) : null;
      const baseline = JSON.stringify(
        Array.isArray(result.baselineHashes) ? result.baselineHashes.map(String).slice(0, 200) : [],
      );
      const now = nowIso();
      this.db.tx(() => {
        this.db.run(
          `INSERT INTO telegram_sessions (product_id, order_id, phone, session_enc, baseline_hashes, created_at, updated_at)
           VALUES (?, NULL, ?, ?, ?, ?, ?)
           ON CONFLICT(product_id) DO UPDATE SET
             order_id = NULL, phone = excluded.phone, session_enc = excluded.session_enc,
             baseline_hashes = excluded.baseline_hashes, updated_at = excluded.updated_at`,
          [product.id, product.login_phone ?? '', sessionEnc, baseline, now, now],
        );
        this.db.run(`UPDATE products SET access_state = 'ready', cloud_password_enc = ?, updated_at = ? WHERE id = ?`, [
          cloudEnc,
          now,
          product.id,
        ]);
        this.db.run('DELETE FROM access_pending WHERE product_id = ?', [product.id]);
        this.db.run(`UPDATE access_jobs SET status = 'done', error = NULL, updated_at = ?, processed_at = ? WHERE id = ?`, [
          now,
          now,
          jobId,
        ]);
      });
      log.info('Вход в аккаунт привязан', { productId: product.id });
      return { ok: true };
    } catch {
      return fail('Не удалось сохранить сессию входа. Проверьте SESSION_KEY.');
    }
  }

  /** Список активных мониторов для программы доступа. */
  getMonitors(): AccessMonitor[] {
    if (!this.config.sessionKey) return [];
    const rows = this.db.all<{
      order_id: number;
      product_id: number;
      phone: string;
      session_enc: string;
      baseline_hashes: string;
      cloud_password_enc: string | null;
      product_phone: string | null;
    }>(
      `SELECT o.id AS order_id, p.id AS product_id, s.phone AS phone, s.session_enc AS session_enc,
              s.baseline_hashes AS baseline_hashes, p.cloud_password_enc AS cloud_password_enc, p.login_phone AS product_phone
       FROM orders o
       JOIN products p ON p.id = o.product_id
       JOIN telegram_sessions s ON s.product_id = p.id
       WHERE o.status = 'confirmed' AND o.delivery_stage = 'awaiting_login'
         AND p.delivery_mode = 'auto' AND p.access_state = 'reserved'`,
    );
    const monitors: AccessMonitor[] = [];
    for (const row of rows) {
      try {
        let baselineHashes: string[] = [];
        try {
          const parsed = JSON.parse(row.baseline_hashes) as unknown;
          if (Array.isArray(parsed)) baselineHashes = parsed.map(String);
        } catch {
          baselineHashes = [];
        }
        monitors.push({
          orderId: row.order_id,
          productId: row.product_id,
          phone: row.product_phone || row.phone,
          session: decryptSecret(row.session_enc, this.config.sessionKey),
          cloudPassword: row.cloud_password_enc ? decryptSecret(row.cloud_password_enc, this.config.sessionKey) : null,
          baselineHashes,
        });
      } catch {
        log.warn('Не удалось расшифровать данные монитора', { productId: row.product_id });
      }
    }
    return monitors;
  }

  /** Покупатель нажал «Я запросил код» в Mini App. */
  async requestCode(orderId: number, userId: number): Promise<void> {
    this.db.tx(() => {
      const order = this.orders.requireOrder(orderId);
      if (order.user_id !== userId) throw new AppError(404, 'ORDER_NOT_FOUND', 'Заказ не найден.');
      const product = this.products.requireRow(order.product_id);
      const isAuto = product.delivery_mode === 'auto';
      if (
        order.status !== 'confirmed' ||
        !isAuto ||
        order.delivery_stage !== 'awaiting_login' ||
        product.access_state !== 'reserved'
      ) {
        throw new AppError(409, 'CODE_REQUEST_UNAVAILABLE', 'Сейчас запросить код нельзя: заказ не в этапе ожидания входа или автоматическая выдача уже завершена.');
      }
      if (order.code_requests_count >= MAX_CODE_REQUESTS) {
        throw new AppError(429, 'CODE_LIMIT_REACHED', 'Лимит запросов кода исчерпан (5). Напишите администратору — он поможет выдать аккаунт вручную.');
      }
      if (order.code_requested_at) {
        throw new AppError(409, 'CODE_REQUEST_PENDING', 'Запрос кода уже отправлен. Подождите, код придёт в чат с ботом.');
      }
      const nowMs = Date.now();
      if (order.last_code_sent_at) {
        const sent = new Date(order.last_code_sent_at).getTime();
        if (Number.isFinite(sent) && sent + CODE_RESEND_COOLDOWN_SECONDS * 1000 > nowMs) {
          const left = Math.ceil((sent + CODE_RESEND_COOLDOWN_SECONDS * 1000 - nowMs) / 1000);
          throw new AppError(429, 'CODE_COOLDOWN', `Подождите ${left} сек., прежде чем запрашивать код снова.`);
        }
      }
      const now = nowIso();
      this.db.run(
        `UPDATE orders SET code_requests_count = code_requests_count + 1, code_requested_at = ?, updated_at = ? WHERE id = ?`,
        [now, now, orderId],
      );
    });
    // Если код уже пришёл от Telegram до нажатия кнопки — отправляем его сразу.
    await this.tryDeliverPending(orderId);
  }

  /** Событие от программы доступа: новое сообщение 777000 с кодом. Код в логи не пишется. */
  async handleCodeEvent(input: { orderId: number; productId: number; code: string }): Promise<CodeEventResult> {
    if (!this.config.sessionKey) return { accepted: false, delivered: false, reason: 'not_configured' };
    const code = String(input.code ?? '').trim();
    if (!/^\d{4,8}$/.test(code)) return { accepted: false, delivered: false, reason: 'bad_code' };

    const accepted = this.db.tx(() => {
      const order = this.db.get<OrderRow>('SELECT * FROM orders WHERE id = ?', [Number(input.orderId)]);
      if (!order || order.product_id !== Number(input.productId)) return false;
      const product = this.products.getRow(order.product_id);
      if (!product || product.delivery_mode !== 'auto' || product.access_state !== 'reserved') return false;
      if (order.status !== 'confirmed' || order.delivery_stage !== 'awaiting_login') return false;
      const now = nowIso();
      this.db.run(`UPDATE orders SET pending_code_enc = ?, pending_code_at = ?, updated_at = ? WHERE id = ?`, [
        encryptSecret(code, this.config.sessionKey),
        now,
        now,
        order.id,
      ]);
      return true;
    });
    if (!accepted) return { accepted: false, delivered: false, reason: 'order_not_waiting' };
    const delivered = await this.tryDeliverPending(Number(input.orderId));
    return { accepted: true, delivered };
  }

  /** Отправляет сохранённый код покупателю, если он запрошен и прошла пауза 20 секунд. */
  async tryDeliverPending(orderId: number): Promise<boolean> {
    if (!this.config.sessionKey) return false;
    const order = this.db.get<OrderRow>('SELECT * FROM orders WHERE id = ?', [orderId]);
    if (!order || order.status !== 'confirmed' || order.delivery_stage !== 'awaiting_login') return false;
    if (!order.pending_code_enc || !order.code_requested_at) return false;
    const nowMs = Date.now();
    if (order.last_code_sent_at) {
      const sent = new Date(order.last_code_sent_at).getTime();
      if (Number.isFinite(sent) && sent + CODE_RESEND_COOLDOWN_SECONDS * 1000 > nowMs) return false;
    }
    if (order.pending_code_at) {
      const received = new Date(order.pending_code_at).getTime();
      if (Number.isFinite(received) && nowMs - received > 15 * 60 * 1000) return false;
    }
    const product = this.products.getRow(order.product_id);
    if (!product || product.delivery_mode !== 'auto' || product.access_state !== 'reserved') return false;

    let code: string;
    try {
      code = decryptSecret(order.pending_code_enc, this.config.sessionKey);
    } catch {
      return false;
    }
    const now = nowIso();
    let delivered = false;
    this.db.tx(() => {
      const fresh = this.db.get<OrderRow>('SELECT * FROM orders WHERE id = ?', [orderId]);
      if (
        !fresh ||
        fresh.status !== 'confirmed' ||
        fresh.delivery_stage !== 'awaiting_login' ||
        !fresh.pending_code_enc ||
        !fresh.code_requested_at
      ) {
        return;
      }
      this.db.run(
        `UPDATE orders SET last_code_enc = pending_code_enc, last_code_sent_at = ?, code_requested_at = NULL,
           pending_code_enc = NULL, pending_code_at = NULL, updated_at = ?
         WHERE id = ?`,
        [now, now, orderId],
      );
      delivered = true;
    });
    if (!delivered) return false;

    const cloudPassword = product.cloud_password_enc
      ? (() => {
          try {
            return decryptSecret(product.cloud_password_enc, this.config.sessionKey!);
          } catch {
            return null;
          }
        })()
      : null;
    const text = cloudPassword ? `Код для входа: ${code}\nОблачный пароль: ${cloudPassword}` : `Код для входа: ${code}`;
    await this.messenger.sendMessageToUser(order.user_id, text);
    return true;
  }

  /** Событие от программы доступа: покупатель вошёл в аккаунт. */
  async handleLoggedIn(input: { orderId: number; productId: number }): Promise<{ ok: boolean; alreadyDelivered: boolean }> {
    let alreadyDelivered = false;
    let buyerId = 0;
    this.db.tx(() => {
      const order = this.db.get<OrderRow>('SELECT * FROM orders WHERE id = ?', [Number(input.orderId)]);
      if (!order || order.product_id !== Number(input.productId)) throw new AppError(404, 'ORDER_NOT_FOUND', 'Заказ не найден.');
      buyerId = order.user_id;
      const product = this.products.requireRow(order.product_id);
      if (order.status !== 'confirmed' || product.delivery_mode !== 'auto') {
        throw new AppError(409, 'NOT_AUTO_ORDER', 'Заказ не относится к автоматической выдаче.');
      }
      if (order.delivery_stage === 'delivered') {
        alreadyDelivered = true;
        return;
      }
      const now = nowIso();
      this.db.run(
        `UPDATE orders SET delivery_stage = 'delivered', delivery_deadline_at = NULL, code_requested_at = NULL,
           last_code_enc = NULL, last_code_sent_at = NULL, pending_code_enc = NULL, pending_code_at = NULL, updated_at = ?
         WHERE id = ?`,
        [now, order.id],
      );
      this.db.run(`UPDATE products SET access_state = 'sold', cloud_password_enc = NULL, updated_at = ? WHERE id = ?`, [
        now,
        product.id,
      ]);
      this.db.run('DELETE FROM telegram_sessions WHERE product_id = ?', [product.id]);
      this.db.run('DELETE FROM access_pending WHERE product_id = ?', [product.id]);
      this.db.run(`DELETE FROM access_jobs WHERE product_id = ? AND status IN ('pending', 'processing')`, [product.id]);
    });
    if (alreadyDelivered) return { ok: true, alreadyDelivered: true };

    const order = this.orders.requireOrder(Number(input.orderId));
    const reviewEnabled = this.settings.isReviewsEnabled();
    await this.messenger.sendMessageToUser(
      order.user_id,
      'Вы вошли в аккаунт, поздравляю!\n\nЕсли хочешь, оставь отзыв о покупке — это поможет другим покупателям.',
      reviewEnabled ? { text: 'Оставить отзыв', startParam: `review_${order.id}` } : undefined,
    );
    await this.messenger.notifyOrderUpdated(order.id, null, 'delivered');
    log.info('Покупатель вошёл в аккаунт, выдача завершена', { orderId: order.id, buyerId });
    return { ok: true, alreadyDelivered: false };
  }

  /** Программа доступа не смогла подключиться к аккаунту или сессия недействительна — нужна помощь админа. */
  async handleDeliveryFailed(input: { orderId: number; productId: number; reason?: string }): Promise<{ ok: boolean; alreadyFailed: boolean }> {
    let alreadyFailed = false;
    let buyerId = 0;
    this.db.tx(() => {
      const order = this.db.get<OrderRow>('SELECT * FROM orders WHERE id = ?', [Number(input.orderId)]);
      if (!order || order.product_id !== Number(input.productId)) throw new AppError(404, 'ORDER_NOT_FOUND', 'Заказ не найден.');
      buyerId = order.user_id;
      const product = this.products.requireRow(order.product_id);
      if (order.status !== 'confirmed' || product.delivery_mode !== 'auto') {
        throw new AppError(409, 'NOT_AUTO_ORDER', 'Заказ не относится к автоматической выдаче.');
      }
      if (order.delivery_stage === 'delivered') throw new AppError(409, 'ALREADY_DELIVERED', 'Аккаунт уже выдан покупателю.');
      if (order.delivery_stage === 'delivery_failed') {
        alreadyFailed = true;
        return;
      }
      const now = nowIso();
      this.db.run(
        `UPDATE orders SET delivery_stage = 'delivery_failed', code_requested_at = NULL,
           pending_code_enc = NULL, pending_code_at = NULL, updated_at = ?
         WHERE id = ?`,
        [now, order.id],
      );
    });
    if (alreadyFailed) return { ok: true, alreadyFailed: true };
    const order = this.orders.requireOrder(Number(input.orderId));
    await this.messenger.sendMessageToUser(
      order.user_id,
      'Не получилось завершить вход автоматически. Администратор уже получил уведомление и поможет выдать аккаунт вручную. Откройте заказ в Mini App, чтобы связаться с продавцом.',
      { text: 'Открыть заказ', startParam: `order_${order.id}` },
    );
    await this.messenger.notifyOrderUpdated(order.id, null, 'failed');
    log.warn('Автоматическая выдача требует помощи администратора', { orderId: order.id, productId: input.productId, buyerId });
    return { ok: true, alreadyFailed: false };
  }

  /** Периодическая задача: таймаут 30 минут и отложенная отправка кода после паузы. */
  async tick(): Promise<{ timedOut: number; codesDelivered: number }> {
    const now = nowIso();
    const expired = this.db.all<OrderRow>(
      `SELECT * FROM orders WHERE status = 'confirmed' AND delivery_stage = 'awaiting_login'
       AND delivery_deadline_at IS NOT NULL AND delivery_deadline_at <= ?`,
      [now],
    );
    let timedOut = 0;
    for (const candidate of expired) {
      try {
        const result = await this.handleDeliveryFailed({ orderId: candidate.id, productId: candidate.product_id });
        if (!result.alreadyFailed) timedOut++;
      } catch (err) {
        log.warn('Не удалось обработать таймаут выдачи', { orderId: candidate.id, error: err instanceof Error ? err.message : String(err) });
      }
    }

    const pending = this.db.all<OrderRow>(
      `SELECT * FROM orders WHERE status = 'confirmed' AND delivery_stage = 'awaiting_login'
       AND pending_code_enc IS NOT NULL AND code_requested_at IS NOT NULL`,
    );
    let codesDelivered = 0;
    for (const order of pending) {
      if (await this.tryDeliverPending(order.id)) codesDelivered++;
    }
    return { timedOut, codesDelivered };
  }
}
