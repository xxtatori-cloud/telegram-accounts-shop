import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { ADMIN1, BUYER1, INTERNAL_KEY, api, autoProduct, createTestEnv, userPayload, type TestEnv } from './helpers.js';

const admin = userPayload(ADMIN1, 'admin_one', 'Админ');
const buyer = userPayload(BUYER1, 'buyer_one', 'Иван');
const PHONE = '+79990000001';

let env: TestEnv;

beforeEach(async () => {
  env = await createTestEnv();
});

afterEach(async () => {
  await env.close();
});

async function createAuto(overrides: Record<string, unknown> = {}) {
  const res = await api(env, admin, 'POST', '/api/admin/products', autoProduct(overrides));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.product;
}

async function internal(method: 'GET' | 'POST', url: string, payload?: unknown) {
  return api(env, null, method, url, payload, { 'x-internal-key': INTERNAL_KEY });
}

async function claimJob() {
  const res = await internal('GET', '/internal/access/jobs/next');
  assert.equal(res.status, 200, res.raw);
  return res.body.job;
}

async function completeJob(jobId: number, result: Record<string, unknown>) {
  const res = await internal('POST', `/internal/access/jobs/${jobId}/result`, result);
  assert.equal(res.status, 200, res.raw);
  return res.body;
}

/** Полный цикл привязки входа через задания программы доступа. */
async function bindReady(productId: number, options: { cloudPassword?: string | null; session?: string; baseline?: string[] } = {}) {
  const start = await api(env, admin, 'POST', `/api/admin/products/${productId}/access/start`);
  assert.equal(start.status, 200, start.raw);
  const job1 = await claimJob();
  assert.equal(job1.type, 'bind_request');
  assert.equal(job1.productId, productId);
  assert.equal(job1.phone, PHONE);
  const r1 = await completeJob(job1.jobId, { ok: true, pendingSession: 'pending-session-string', phoneCodeHash: 'phone-hash-1' });
  assert.equal(r1.ok, true, JSON.stringify(r1));

  const confirm = await api(env, admin, 'POST', `/api/admin/products/${productId}/access/confirm`, {
    code: '12345',
    cloudPassword: options.cloudPassword ?? null,
  });
  assert.equal(confirm.status, 200, confirm.raw);
  const job2 = await claimJob();
  assert.equal(job2.type, 'bind_confirm');
  assert.equal(job2.payload.code, '12345');
  assert.equal(job2.payload.pendingSession, 'pending-session-string');
  assert.equal(job2.payload.cloudPassword, options.cloudPassword ?? null);
  assert.equal(job2.payload.phoneCodeHash, 'phone-hash-1');
  const r2 = await completeJob(job2.jobId, {
    ok: true,
    session: options.session ?? 'telethon-session-string-1',
    baselineHashes: options.baseline ?? ['own-auth-hash'],
  });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  return { start, confirm };
}

async function buyerOrder(orderId: number) {
  const res = await api(env, buyer, 'GET', `/api/orders/${orderId}`);
  assert.equal(res.status, 200, res.raw);
  return res.body.order;
}

async function adminOrder(orderId: number) {
  const res = await api(env, admin, 'GET', `/api/admin/orders/${orderId}`);
  assert.equal(res.status, 200, res.raw);
  return res.body.order;
}

async function makeConfirmedAutoOrder(options: { cloudPassword?: string | null } = {}) {
  const product = await createAuto();
  await bindReady(product.id, options);
  const intent = await api(env, buyer, 'POST', `/api/products/${product.id}/purchase-intent`, { paymentMethod: 'card' });
  assert.equal(intent.status, 200, intent.raw);
  const orderId = intent.body.orderId as number;
  const confirm = await api(env, admin, 'POST', `/api/admin/orders/${orderId}/confirm`);
  assert.equal(confirm.status, 200, confirm.raw);
  return { product, orderId };
}

function setLastCodeSentAgo(orderId: number, seconds: number) {
  env.built.ctx.db.run('UPDATE orders SET last_code_sent_at = ? WHERE id = ?', [new Date(Date.now() - seconds * 1000).toISOString(), orderId]);
}

describe('Привязка входа администратором', () => {
  test('нельзя подтвердить авто-заказ до привязки входа', async () => {
    const product = await createAuto();
    const intent = await api(env, buyer, 'POST', `/api/products/${product.id}/purchase-intent`, { paymentMethod: 'card' });
    const confirm = await api(env, admin, 'POST', `/api/admin/orders/${intent.body.orderId}/confirm`);
    assert.equal(confirm.status, 409);
    assert.equal(confirm.body.code, 'ACCESS_NOT_READY');
    assert.match(confirm.body.error, /Вход в аккаунт не привязан/);
    const order = await adminOrder(intent.body.orderId);
    assert.equal(order.status, 'pending');
    assert.equal(order.canConfirm, true);
  });

  test('запрос кода, ввод кода и сохранение сессии: полный цикл заданий', async () => {
    const product = await createAuto();
    assert.equal(product.accessState, 'empty');
    assert.equal(product.hasSession, false);

    const start = await api(env, admin, 'POST', `/api/admin/products/${product.id}/access/start`);
    assert.equal(start.status, 200, start.raw);
    assert.equal(start.body.product.accessJob.type, 'bind_request');
    assert.equal(start.body.product.accessJob.status, 'pending');

    // повторный запрос во время активного задания запрещён
    const again = await api(env, admin, 'POST', `/api/admin/products/${product.id}/access/start`);
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'ACCESS_JOB_ACTIVE');

    // внутренний API без ключа недоступен
    const noKey = await api(env, null, 'GET', '/internal/access/jobs/next');
    assert.equal(noKey.status, 401);

    const job = await claimJob();
    assert.equal(job.jobId, start.body.jobId);
    assert.equal(job.type, 'bind_request');
    assert.equal(job.phone, PHONE);
    assert.equal(await claimJob(), null, 'задание не должно выдаваться дважды');

    // пока код не подтверждён — вход не привязан
    const mid = await api(env, admin, 'GET', `/api/admin/products/${product.id}`);
    assert.equal(mid.body.product.accessState, 'empty');
    assert.equal(mid.body.product.accessJob.status, 'processing');

    const r1 = await completeJob(job.jobId, { ok: true, pendingSession: 'pending-session-string', phoneCodeHash: 'phone-hash-1' });
    assert.equal(r1.ok, true);
    const afterCode = await api(env, admin, 'GET', `/api/admin/products/${product.id}`);
    assert.equal(afterCode.body.product.accessJob.status, 'done');
    assert.equal(afterCode.body.product.accessJob.type, 'bind_request');
    assert.equal(afterCode.body.product.accessState, 'empty');

    const badCode = await api(env, admin, 'POST', `/api/admin/products/${product.id}/access/confirm`, { code: '12' });
    assert.equal(badCode.status, 422);
    assert.ok(badCode.body.fields.code);

    const confirm = await api(env, admin, 'POST', `/api/admin/products/${product.id}/access/confirm`, {
      code: '54321',
      cloudPassword: 'cloud-pass',
    });
    assert.equal(confirm.status, 200, confirm.raw);
    assert.equal(confirm.body.product.accessJob.type, 'bind_confirm');

    const job2 = await claimJob();
    assert.equal(job2.jobId, confirm.body.jobId);
    assert.equal(job2.type, 'bind_confirm');
    assert.equal(job2.payload.code, '54321');
    assert.equal(job2.payload.cloudPassword, 'cloud-pass');
    assert.equal(job2.payload.pendingSession, 'pending-session-string');
    assert.equal(job2.payload.phoneCodeHash, 'phone-hash-1');
    assert.equal(job2.phone, PHONE);

    const r2 = await completeJob(job2.jobId, { ok: true, session: 'session-abc', baselineHashes: ['own-hash'] });
    assert.equal(r2.ok, true);

    const done = await api(env, admin, 'GET', `/api/admin/products/${product.id}`);
    assert.equal(done.body.product.accessState, 'ready');
    assert.equal(done.body.product.accessJob.status, 'done');
    assert.equal(done.body.product.hasSession, true);
    // Админский DTO не раскрывает зашифрованную сессию
    assert.equal(done.body.product.session, undefined);
    assert.equal(done.body.product.cloudPassword, undefined);

    // Сессия лежит в БД зашифрованной (не открытым текстом)
    const rawSession = env.built.ctx.db.get<{ session_enc: string }>('SELECT session_enc FROM telegram_sessions WHERE product_id = ?', [product.id]);
    assert.ok(rawSession);
    assert.notEqual(rawSession!.session_enc, 'session-abc');
    assert.ok(!rawSession!.session_enc.includes('session-abc'));

    // повторный запрос кода для уже привязанного входа
    const ready = await api(env, admin, 'POST', `/api/admin/products/${product.id}/access/start`);
    assert.equal(ready.status, 409);
    assert.equal(ready.body.code, 'ACCESS_ALREADY_READY');
  });

  test('ошибка запроса кода и ошибка входа показываются админу, можно повторить', async () => {
    const product = await createAuto();
    const start1 = await api(env, admin, 'POST', `/api/admin/products/${product.id}/access/start`);
    const job1 = await claimJob();
    const fail1 = await completeJob(job1.jobId, { ok: false, error: 'FloodWait: Telegram просит подождать 60 секунд.' });
    assert.equal(fail1.ok, false);
    const detail1 = await api(env, admin, 'GET', `/api/admin/products/${product.id}`);
    assert.equal(detail1.body.product.accessState, 'empty');
    assert.equal(detail1.body.product.accessJob.status, 'error');
    assert.match(detail1.body.product.accessJob.error, /FloodWait/);
    assert.equal(detail1.body.product.accessJob.id, start1.body.jobId);

    // после ошибки можно запросить код заново
    const start2 = await api(env, admin, 'POST', `/api/admin/products/${product.id}/access/start`);
    assert.equal(start2.status, 200);
    const job2 = await claimJob();
    await completeJob(job2.jobId, { ok: true, pendingSession: 'pending-2' });

    // без запроса кода подтвердить нельзя (на новом товаре)
    const fresh = await createAuto({ title: 'Свежий авто-товар', loginPhone: '+79990000002' });
    const noRequest = await api(env, admin, 'POST', `/api/admin/products/${fresh.id}/access/confirm`, { code: '11111' });
    assert.equal(noRequest.status, 409);
    assert.equal(noRequest.body.code, 'ACCESS_CODE_NOT_REQUESTED');

    // неверный код
    const confirm = await api(env, admin, 'POST', `/api/admin/products/${product.id}/access/confirm`, { code: '00000' });
    assert.equal(confirm.status, 200);
    const job3 = await claimJob();
    const fail2 = await completeJob(job3.jobId, { ok: false, error: 'Неверный код. Запросите новый код и попробуйте снова.' });
    assert.equal(fail2.ok, false);
    const detail2 = await api(env, admin, 'GET', `/api/admin/products/${product.id}`);
    assert.equal(detail2.body.product.accessState, 'empty');
    assert.equal(detail2.body.product.accessJob.type, 'bind_confirm');
    assert.equal(detail2.body.product.accessJob.status, 'error');
    assert.match(detail2.body.product.accessJob.error, /Неверный код/);
    // можно сразу повторить ввод кода без нового запроса
    const retry = await api(env, admin, 'POST', `/api/admin/products/${product.id}/access/confirm`, { code: '12345' });
    assert.equal(retry.status, 200, retry.raw);
    const job4 = await claimJob();
    assert.equal(job4.type, 'bind_confirm');
    const ok = await completeJob(job4.jobId, { ok: true, session: 'session-ok', baselineHashes: [] });
    assert.equal(ok.ok, true);
    assert.equal((await api(env, admin, 'GET', `/api/admin/products/${product.id}`)).body.product.accessState, 'ready');
  });

  test('смена номера у привязанного товара сбрасывает вход; у проданного — запрещена', async () => {
    const product = await createAuto();
    await bindReady(product.id);
    assert.equal((await api(env, admin, 'GET', `/api/admin/products/${product.id}`)).body.product.accessState, 'ready');

    // смена не связанных с входом полей сохраняет привязку
    const title = await api(env, admin, 'PATCH', `/api/admin/products/${product.id}`, { title: 'Авто-аккаунт с новым названием' });
    assert.equal(title.status, 200);
    assert.equal(title.body.product.accessState, 'ready');

    const phoneChange = await api(env, admin, 'PATCH', `/api/admin/products/${product.id}`, { loginPhone: '+79990000009' });
    assert.equal(phoneChange.status, 200, phoneChange.raw);
    assert.equal(phoneChange.body.product.accessState, 'empty');
    assert.equal(phoneChange.body.product.hasSession, false);
    assert.equal(phoneChange.body.product.accessJob, null);
    assert.equal(phoneChange.body.product.loginPhone, '+79990000009');
    assert.equal(env.built.ctx.db.get('SELECT 1 AS x FROM telegram_sessions WHERE product_id = ?', [product.id]), undefined);
  });

  test('нельзя менять способ выдачи или номер, пока покупатель входит', async () => {
    const { product, orderId } = await makeConfirmedAutoOrder();
    assert.equal(product.accessState, 'empty');
    const reserved = await api(env, admin, 'PATCH', `/api/admin/products/${product.id}`, { loginPhone: '+79990000010' });
    assert.equal(reserved.status, 409);
    assert.equal(reserved.body.code, 'ACCESS_RESERVED');
    const manual = await api(env, admin, 'PATCH', `/api/admin/products/${product.id}`, { deliveryMode: 'manual' });
    assert.equal(manual.status, 409);
    // заказ всё ещё ждёт входа
    assert.equal((await adminOrder(orderId)).deliveryStage, 'awaiting_login');
  });
});

describe('Автоматическая выдача покупателю', () => {
  test('номер, код, облачный пароль, вход покупателя, продажа и отзыв', async () => {
    const reviews: string[] = [];
    (env.built.ctx.messenger as any).publishReviewToChannel = async (text: string) => {
      reviews.push(text);
      return { channelId: '-100123', messageId: 77 };
    };
    const product = await createAuto();
    await bindReady(product.id, { cloudPassword: 'my-cloud-password', session: 'sess-1', baseline: ['own-1'] });

    const intent = await api(env, buyer, 'POST', `/api/products/${product.id}/purchase-intent`, { paymentMethod: 'card' });
    const orderId = intent.body.orderId as number;

    // до подтверждения номер покупателю не раскрывается
    const pending = await buyerOrder(orderId);
    assert.equal(pending.loginPhone, null);
    assert.equal(pending.lastCode, null);
    assert.equal(pending.canReview, false);

    const confirm = await api(env, admin, 'POST', `/api/admin/orders/${orderId}/confirm`);
    assert.equal(confirm.status, 200, confirm.raw);
    assert.equal(confirm.body.order.status, 'confirmed');
    assert.equal(confirm.body.order.deliveryStage, 'awaiting_login');
    assert.equal(confirm.body.order.canResendNumber, true);
    assert.equal(confirm.body.order.canManualDeliver, true);

    const prod = await api(env, admin, 'GET', `/api/admin/products/${product.id}`);
    assert.equal(prod.body.product.stock, 0);
    assert.equal(prod.body.product.salesCount, 1);
    assert.equal(prod.body.product.isPublished, false);
    assert.equal(prod.body.product.accessState, 'reserved');
    assert.equal((await api(env, buyer, 'GET', '/api/products')).body.total, 0, 'проданный авто-товар скрыт из каталога');

    const afterConfirm = await buyerOrder(orderId);
    assert.equal(afterConfirm.loginPhone, PHONE);
    assert.equal(afterConfirm.deliveryStage, 'awaiting_login');
    assert.equal(afterConfirm.canRequestCode, true);
    assert.equal(afterConfirm.remainingCodeRequests, 5);
    assert.equal(afterConfirm.canReview, false, 'отзыв для авто-заказа доступен только после входа');
    assert.equal(afterConfirm.lastCode, null);

    // монитор для программы доступа
    const monitors = await internal('GET', '/internal/access/monitors');
    assert.equal(monitors.status, 200);
    assert.equal(monitors.body.monitors.length, 1);
    assert.equal(monitors.body.monitors[0].orderId, orderId);
    assert.equal(monitors.body.monitors[0].productId, product.id);
    assert.equal(monitors.body.monitors[0].phone, PHONE);
    assert.equal(monitors.body.monitors[0].session, 'sess-1');
    assert.deepEqual(monitors.body.monitors[0].baselineHashes, ['own-1']);
    assert.equal(monitors.body.monitors[0].cloudPassword, 'my-cloud-password');

    // покупатель нажимает «Я запросил код»
    const req1 = await api(env, buyer, 'POST', `/api/orders/${orderId}/code-request`);
    assert.equal(req1.status, 200, req1.raw);
    assert.equal(req1.body.order.codeRequestsCount, 1);
    assert.equal(req1.body.order.codeRequestPending, true);
    assert.equal(req1.body.order.canRequestCode, false);
    assert.equal(req1.body.order.remainingCodeRequests, 4);

    // повторное нажатие до прихода кода
    const reqDup = await api(env, buyer, 'POST', `/api/orders/${orderId}/code-request`);
    assert.equal(reqDup.status, 409);
    assert.equal(reqDup.body.code, 'CODE_REQUEST_PENDING');

    // программа доступа поймала сообщение 777000 и передала код
    const code1 = await internal('POST', `/internal/access/orders/${orderId}/code`, { productId: product.id, code: '77777' });
    assert.equal(code1.status, 200, code1.raw);
    assert.equal(code1.body.accepted, true);
    assert.equal(code1.body.delivered, true);

    const afterCode = await buyerOrder(orderId);
    assert.equal(afterCode.lastCode, '77777');
    assert.equal(afterCode.cloudPassword, 'my-cloud-password');
    assert.equal(afterCode.codeRequestPending, false);
    assert.equal(afterCode.canRequestCode, false, 'во время паузы 20 секунд кнопка недоступна');
    assert.ok(afterCode.cooldownSeconds > 0 && afterCode.cooldownSeconds <= 20);
    assert.equal(afterCode.codeRequestsCount, 1);

    // код в БД зашифрован
    const encRow = env.built.ctx.db.get<{ last_code_enc: string }>('SELECT last_code_enc FROM orders WHERE id = ?', [orderId]);
    assert.ok(encRow && encRow.last_code_enc !== '77777' && !encRow.last_code_enc.includes('77777'));

    // пауза 20 секунд: запросить код сразу нельзя
    const tooSoon = await api(env, buyer, 'POST', `/api/orders/${orderId}/code-request`);
    assert.equal(tooSoon.status, 429);
    assert.equal(tooSoon.body.code, 'CODE_COOLDOWN');

    // Сообщение с кодом пришло ДО нажатия кнопки — сохраняем и отправляем сразу после нажатия
    const early = await internal('POST', `/internal/access/orders/${orderId}/code`, { productId: product.id, code: '88888' });
    assert.equal(early.body.accepted, true);
    assert.equal(early.body.delivered, false, 'без активного запроса код не отправляется');
    setLastCodeSentAgo(orderId, 21);
    const req2 = await api(env, buyer, 'POST', `/api/orders/${orderId}/code-request`);
    assert.equal(req2.status, 200, req2.raw);
    assert.equal(req2.body.order.codeRequestsCount, 2);
    assert.equal(req2.body.order.codeRequestPending, false);
    assert.equal(req2.body.order.lastCode, '88888');

    // Лимит 5 запросов на заказ
    for (let i = 3; i <= 5; i++) {
      setLastCodeSentAgo(orderId, 21);
      const req = await api(env, buyer, 'POST', `/api/orders/${orderId}/code-request`);
      assert.equal(req.status, 200, `запрос ${i}: ${req.raw}`);
      assert.equal(req.body.order.codeRequestsCount, i);
      const code = await internal('POST', `/internal/access/orders/${orderId}/code`, { productId: product.id, code: String(10000 + i) });
      assert.equal(code.body.delivered, true);
    }
    setLastCodeSentAgo(orderId, 21);
    const limit = await api(env, buyer, 'POST', `/api/orders/${orderId}/code-request`);
    assert.equal(limit.status, 429);
    assert.equal(limit.body.code, 'CODE_LIMIT_REACHED');
    const lastAfterLimit = await buyerOrder(orderId);
    assert.equal(lastAfterLimit.lastCode, '10005');
    assert.equal(lastAfterLimit.codeRequestsCount, 5);
    assert.equal(lastAfterLimit.remainingCodeRequests, 0);

    // Чужой пользователь не может запрашивать код по заказу
    const buyer2 = userPayload(700000002, 'buyer_two');
    const foreign = await api(env, buyer2, 'POST', `/api/orders/${orderId}/code-request`);
    assert.equal(foreign.status, 404);

    // Программа доступа заметила вход покупателя
    const login = await internal('POST', `/internal/access/orders/${orderId}/logged-in`, { productId: product.id });
    assert.equal(login.status, 200, login.raw);
    assert.equal(login.body.ok, true);
    assert.equal(login.body.alreadyDelivered, false);

    const delivered = await buyerOrder(orderId);
    assert.equal(delivered.deliveryStage, 'delivered');
    assert.equal(delivered.loginPhone, PHONE);
    assert.equal(delivered.lastCode, null, 'после входа код больше не показывается');
    assert.equal(delivered.cloudPassword, null);
    assert.equal(delivered.canRequestCode, false);
    assert.equal(delivered.canReview, true);
    assert.equal(delivered.reviewLeft, false);

    const prodSold = await api(env, admin, 'GET', `/api/admin/products/${product.id}`);
    assert.equal(prodSold.body.product.accessState, 'sold');
    assert.equal(prodSold.body.product.hasSession, false);
    assert.equal(env.built.ctx.db.get('SELECT 1 AS x FROM telegram_sessions WHERE product_id = ?', [product.id]), undefined);
    assert.equal((await internal('GET', '/internal/access/monitors')).body.monitors.length, 0);
    const orderRow = env.built.ctx.db.get<{ last_code_enc: string | null; pending_code_enc: string | null }>('SELECT last_code_enc, pending_code_enc FROM orders WHERE id = ?', [orderId]);
    assert.equal(orderRow?.last_code_enc, null);
    assert.equal(orderRow?.pending_code_enc, null);

    // Повторные события от программы доступа безопасны
    const loginAgain = await internal('POST', `/internal/access/orders/${orderId}/logged-in`, { productId: product.id });
    assert.equal(loginAgain.status, 200);
    assert.equal(loginAgain.body.alreadyDelivered, true);
    const lateCode = await internal('POST', `/internal/access/orders/${orderId}/code`, { productId: product.id, code: '99999' });
    assert.equal(lateCode.body.accepted, false);
    const reqAfter = await api(env, buyer, 'POST', `/api/orders/${orderId}/code-request`);
    assert.equal(reqAfter.status, 409);
    assert.equal(reqAfter.body.code, 'CODE_REQUEST_UNAVAILABLE');

    // Проданный авто-товар нельзя переназначить
    const rebind = await api(env, admin, 'PATCH', `/api/admin/products/${product.id}`, { loginPhone: '+79990000011' });
    assert.equal(rebind.status, 409);
    assert.equal(rebind.body.code, 'ACCESS_SOLD');

    // Отзыв после входа
    const review = await api(env, buyer, 'POST', '/api/reviews', { orderId, isAnonymous: false, text: 'Аккаунт пришёл сразу, код бот прислал быстро. Спасибо!' });
    assert.equal(review.status, 200, review.raw);
    assert.equal(review.body.published, true);
    assert.equal(reviews.length, 1);
    const stats = await api(env, admin, 'GET', '/api/admin/stats');
    assert.equal(stats.body.salesCount, 1);
    assert.equal(stats.body.reviews.total, 1);
    assert.equal(stats.body.reviews.published, 1);
  });

  test('код без активного заказа игнорируется; чужой productId отклоняется', async () => {
    const { product, orderId } = await makeConfirmedAutoOrder();
    const wrongProduct = await internal('POST', `/internal/access/orders/${orderId}/code`, { productId: product.id + 1, code: '12345' });
    assert.equal(wrongProduct.body.accepted, false);
    assert.equal(wrongProduct.body.reason, 'order_not_waiting');
    const wrongProductLogin = await internal('POST', `/internal/access/orders/${orderId}/logged-in`, { productId: product.id + 1 });
    assert.equal(wrongProductLogin.status, 404);
    const badCode = await internal('POST', `/internal/access/orders/${orderId}/code`, { productId: product.id, code: 'abc' });
    assert.equal(badCode.status, 422);
    // заказ всё ещё ждёт входа
    assert.equal((await adminOrder(orderId)).deliveryStage, 'awaiting_login');
  });

  test('таймаут 30 минут, повторная отправка номера и ручная выдача', async () => {
    const { product, orderId } = await makeConfirmedAutoOrder();
    // Пока идёт ожидание, монитор активен
    assert.equal((await internal('GET', '/internal/access/monitors')).body.monitors.length, 1);

    env.built.ctx.db.run('UPDATE orders SET delivery_deadline_at = ? WHERE id = ?', [new Date(Date.now() - 1000).toISOString(), orderId]);
    const tick = await env.built.ctx.access.tick();
    assert.equal(tick.timedOut, 1);
    const failed = await adminOrder(orderId);
    assert.equal(failed.deliveryStage, 'delivery_failed');
    assert.equal(failed.canResendNumber, true);
    assert.equal(failed.canManualDeliver, true);
    assert.equal((await internal('GET', '/internal/access/monitors')).body.monitors.length, 0, 'монитор останавливается после таймаута');
    const failedBuyer = await buyerOrder(orderId);
    assert.equal(failedBuyer.deliveryStage, 'delivery_failed');
    assert.equal(failedBuyer.canRequestCode, false);
    assert.equal(failedBuyer.canReview, false);
    assert.equal(failedBuyer.loginPhone, PHONE);
    const codeAfterTimeout = await internal('POST', `/internal/access/orders/${orderId}/code`, { productId: product.id, code: '12345' });
    assert.equal(codeAfterTimeout.body.accepted, false);

    // админ отправляет номер ещё раз — ожидание возобновляется
    const resend = await api(env, admin, 'POST', `/api/admin/orders/${orderId}/resend-number`);
    assert.equal(resend.status, 200, resend.raw);
    assert.equal(resend.body.order.deliveryStage, 'awaiting_login');
    assert.equal(resend.body.order.deliveryDeadlineAt !== null, true);
    assert.equal((await internal('GET', '/internal/access/monitors')).body.monitors.length, 1);
    const resumed = await buyerOrder(orderId);
    assert.equal(resumed.canRequestCode, true);

    // ручная выдача завершает заказ, товар становится проданным, сессия удаляется
    const manual = await api(env, admin, 'POST', `/api/admin/orders/${orderId}/manual-deliver`);
    assert.equal(manual.status, 200, manual.raw);
    assert.equal(manual.body.order.deliveryStage, 'delivered');
    assert.equal(manual.body.order.canManualDeliver, false);
    assert.equal(manual.body.order.canResendNumber, false);
    const sold = await api(env, admin, 'GET', `/api/admin/products/${product.id}`);
    assert.equal(sold.body.product.accessState, 'sold');
    assert.equal(sold.body.product.hasSession, false);
    assert.equal((await internal('GET', '/internal/access/monitors')).body.monitors.length, 0);
    const afterManual = await buyerOrder(orderId);
    assert.equal(afterManual.canReview, true);
    assert.equal(afterManual.lastCode, null);

    const resendSold = await api(env, admin, 'POST', `/api/admin/orders/${orderId}/resend-number`);
    assert.equal(resendSold.status, 409);
    assert.equal(resendSold.body.code, 'ALREADY_DELIVERED');
    const manualAgain = await api(env, admin, 'POST', `/api/admin/orders/${orderId}/manual-deliver`);
    assert.equal(manualAgain.status, 409);
  });

  test('сбой монитора от программы доступа переводит заказ в «нужна помощь»', async () => {
    const { product, orderId } = await makeConfirmedAutoOrder();
    assert.equal((await internal('GET', '/internal/access/monitors')).body.monitors.length, 1);
    const fail = await internal('POST', `/internal/access/orders/${orderId}/delivery-failed`, {
      productId: product.id,
      reason: 'monitor_start_failed:AuthKeyUnregisteredError',
    });
    assert.equal(fail.status, 200, fail.raw);
    assert.equal(fail.body.ok, true);
    assert.equal(fail.body.alreadyFailed, false);
    const failed = await adminOrder(orderId);
    assert.equal(failed.deliveryStage, 'delivery_failed');
    assert.equal(failed.canResendNumber, true);
    assert.equal(failed.canManualDeliver, true);
    assert.equal((await internal('GET', '/internal/access/monitors')).body.monitors.length, 0);
    const again = await internal('POST', `/internal/access/orders/${orderId}/delivery-failed`, { productId: product.id });
    assert.equal(again.body.alreadyFailed, true);
    // после сбоя админ может отправить номер ещё раз
    const resend = await api(env, admin, 'POST', `/api/admin/orders/${orderId}/resend-number`);
    assert.equal(resend.status, 200, resend.raw);
    assert.equal(resend.body.order.deliveryStage, 'awaiting_login');
    // после ручной выдачи событие сбоя уже не принимается
    await api(env, admin, 'POST', `/api/admin/orders/${orderId}/manual-deliver`);
    const late = await internal('POST', `/internal/access/orders/${orderId}/delivery-failed`, { productId: product.id });
    assert.equal(late.status, 409);
    assert.equal(late.body.code, 'ALREADY_DELIVERED');
  });

  test('ручной товар не запускает автоматику: resend-number и manual-deliver отклоняются', async () => {
    const res = await api(env, admin, 'POST', '/api/admin/products', autoProduct({ title: 'Ручной товар', deliveryMode: 'manual', loginPhone: null }));
    const p = res.body.product;
    const intent = await api(env, buyer, 'POST', `/api/products/${p.id}/purchase-intent`, { paymentMethod: 'card' });
    const orderId = intent.body.orderId;
    const confirm = await api(env, admin, 'POST', `/api/admin/orders/${orderId}/confirm`);
    assert.equal(confirm.body.order.deliveryStage, null);
    assert.equal(confirm.body.order.canManualDeliver, false);
    assert.equal(confirm.body.order.canResendNumber, false);
    const resend = await api(env, admin, 'POST', `/api/admin/orders/${orderId}/resend-number`);
    assert.equal(resend.status, 409);
    assert.equal(resend.body.code, 'NOT_AUTO_DELIVERY');
    const start = await api(env, admin, 'POST', `/api/admin/products/${p.id}/access/start`);
    assert.equal(start.status, 409);
    assert.equal(start.body.code, 'NOT_AUTO_DELIVERY');
    const buyerDto = await buyerOrder(orderId);
    assert.equal(buyerDto.loginPhone, null);
    assert.equal(buyerDto.canReview, true);
    assert.equal(buyerDto.canRequestCode, false);
  });

  test('если программа доступа не настроена, привязка возвращает понятную ошибку 503', async () => {
    await env.close();
    env = await createTestEnv({ sessionKey: '', internalApiKey: '' });
    const product = await createAuto();
    const start = await api(env, admin, 'POST', `/api/admin/products/${product.id}/access/start`);
    assert.equal(start.status, 503);
    assert.equal(start.body.code, 'ACCESS_NOT_CONFIGURED');
    assert.match(start.body.error, /SESSION_KEY/);
  });
});
