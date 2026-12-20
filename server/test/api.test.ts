import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  ADMIN1,
  ADMIN2,
  BUYER1,
  BUYER2,
  BUYER3,
  JPEG_BYTES,
  TEST_BOT_TOKEN,
  api,
  authHeader,
  createTestEnv,
  insertOrder,
  manualProduct,
  uploadFile,
  userPayload,
  type TestEnv,
} from './helpers.js';
import { signInitData } from '../src/telegramAuth.js';
import { reviewPostText } from '../src/services/reviews.js';

const admin = userPayload(ADMIN1, 'admin_one', 'Админ');
const admin2 = userPayload(ADMIN2, 'admin_two', 'Второй');
const buyer = userPayload(BUYER1, 'buyer_one', 'Иван');
const buyer2 = userPayload(BUYER2, 'buyer_two', 'Пётр');
const buyer3 = userPayload(BUYER3, null, 'Без ника');

let env: TestEnv;

beforeEach(async () => {
  env = await createTestEnv();
});

afterEach(async () => {
  await env.close();
});

async function createProduct(payload: Record<string, unknown>, who = admin) {
  const res = await api(env, who, 'POST', '/api/admin/products', payload);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.product;
}

async function stats() {
  const res = await api(env, admin, 'GET', '/api/admin/stats');
  assert.equal(res.status, 200);
  return res.body;
}

describe('Авторизация и права', () => {
  test('healthz доступен без авторизации', async () => {
    const res = await api(env, null, 'GET', '/healthz');
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
  });

  test('без initData API отвечает 401', async () => {
    const res = await api(env, null, 'GET', '/api/me');
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'AUTH_REQUIRED');
  });

  test('подделанная подпись и старый auth_date отклоняются', async () => {
    const bad = await api(env, null, 'GET', '/api/me', undefined, { authorization: 'tma user=%7B%22id%22%3A1%7D&hash=deadbeef' });
    assert.equal(bad.status, 401);
    const authDate = Math.floor(Date.now() / 1000) - 90000;
    const old = await api(env, null, 'GET', '/api/me', undefined, authHeader(buyer, { authDate }));
    assert.equal(old.status, 401);
    assert.match(old.body.error, /устарела/i);
  });

  test('обычный пользователь получает 403 на все админские эндпоинты', async () => {
    const calls: Array<['GET' | 'POST' | 'PATCH' | 'DELETE', string, unknown?]> = [
      ['GET', '/api/admin/products?includeHidden=1&includeDeleted=1'],
      ['POST', '/api/admin/products', manualProduct()],
      ['PATCH', '/api/admin/products/1', { title: 'Взлом названия' }],
      ['DELETE', '/api/admin/products/1'],
      ['GET', '/api/admin/orders'],
      ['POST', '/api/admin/orders/1/confirm'],
      ['GET', '/api/admin/stats'],
      ['GET', '/api/admin/payments'],
      ['GET', '/api/admin/reviews'],
      ['GET', '/api/admin/settings'],
      ['PATCH', '/api/admin/settings', { shopName: 'Чужое имя' }],
      ['POST', '/api/admin/uploads', {}],
    ];
    for (const [method, url, payload] of calls) {
      const res = await api(env, buyer, method, url, payload);
      assert.equal(res.status, 403, `${method} ${url}: ${res.raw}`);
      assert.equal(res.body.code, 'ADMIN_ONLY');
    }
  });

  test('/api/me: флаг администратора только по ADMIN_IDS', async () => {
    const b = await api(env, buyer, 'GET', '/api/me');
    assert.equal(b.status, 200);
    assert.equal(b.body.isAdmin, false);
    const a = await api(env, admin, 'GET', '/api/me');
    assert.equal(a.body.isAdmin, true);
    const a2 = await api(env, admin2, 'GET', '/api/me');
    assert.equal(a2.body.isAdmin, true);
    const list = await api(env, admin2, 'GET', '/api/admin/products');
    assert.equal(list.status, 200);
  });

  test('dev-вход выдаёт подписанный initData только при ALLOW_DEV_AUTH', async () => {
    const res = await api(env, null, 'POST', '/api/dev/auth', { as: 'admin' });
    assert.equal(res.status, 200);
    const me = await api(env, null, 'GET', '/api/me', undefined, { authorization: `tma ${res.body.initData}` });
    assert.equal(me.status, 200);
    assert.equal(me.body.isAdmin, true);
    assert.equal(String(me.body.user.telegramId), String(ADMIN1));
  });
});

describe('Товары и каталог', () => {
  test('админ создаёт товар, он сразу виден в каталоге, с готовым сообщением о покупке', async () => {
    const created = await createProduct(manualProduct());
    assert.equal(created.title, 'Аккаунт Россия Новорег');
    assert.equal(created.isPublic, true);
    assert.equal(created.cardNumber, '4111111111111111');
    assert.equal(created.paymentMethods.length, 2);
    assert.equal(created.deliveryMode, undefined);
    assert.equal(created.loginPhone, undefined);
    assert.equal(created.accessState, undefined);

    const list = await api(env, buyer, 'GET', '/api/products');
    assert.equal(list.status, 200);
    assert.equal(list.body.total, 1);
    assert.equal(list.body.items[0].id, created.id);
    assert.equal(list.body.items[0].cardNumber, undefined);
    assert.equal(list.body.items[0].loginPhone, undefined);
    assert.equal(list.body.items[0].deliveryMode, undefined);
    assert.equal(list.body.items[0].purchaseMessage, 'Привет! Хочу купить: Аккаунт Россия Новорег (товар №1) за 150 рублей.');
  });

  test('валидация цены, карты, способов оплаты и года', async () => {
    const noMethods = await api(env, admin, 'POST', '/api/admin/products', manualProduct({ paymentMethods: [] }));
    assert.equal(noMethods.status, 422);
    assert.ok(noMethods.body.fields.paymentMethods);

    const noCard = await api(env, admin, 'POST', '/api/admin/products', manualProduct({ cardNumber: '' }));
    assert.equal(noCard.status, 422);
    assert.ok(noCard.body.fields.cardNumber);

    const noStars = await api(env, admin, 'POST', '/api/admin/products', manualProduct({ priceStars: 0 }));
    assert.equal(noStars.status, 422);
    assert.ok(noStars.body.fields.priceStars);

    const badYear = await api(env, admin, 'POST', '/api/admin/products', manualProduct({ regYear: 1999 }));
    assert.equal(badYear.status, 422);
    assert.ok(badYear.body.fields.regYear);
  });

  test('товар с stock=0 или isAvailable=false скрыт, но остаётся в админке', async () => {
    const zero = await createProduct(manualProduct({ stock: 0, title: 'Нулевой остаток' }));
    assert.equal(zero.isPublic, false);
    assert.equal(zero.isPublished, false);
    const off = await createProduct(manualProduct({ isAvailable: false, title: 'Выключенный товар' }));
    assert.equal(off.isPublic, false);

    const pub = await api(env, buyer, 'GET', '/api/products');
    assert.equal(pub.body.total, 0);
    const secret = await api(env, buyer, 'GET', `/api/products/${zero.id}`);
    assert.equal(secret.status, 404);
    const all = await api(env, admin, 'GET', '/api/admin/products?includeHidden=1&includeDeleted=1');
    assert.equal(all.body.items.length, 2);
    const hidden = await api(env, admin, 'GET', '/api/admin/products?filter=hidden');
    assert.equal(hidden.body.items.length, 2);
  });

  test('поиск, фильтры и сортировка каталога', async () => {
    await createProduct(manualProduct({ title: 'Аккаунт Россия Новорег', description: 'Первый', priceRub: 300, priceStars: 100, hasPremium: false, hasSpamBlock: false, country: 'Россия', accountType: 'new' }));
    await createProduct(manualProduct({ title: 'Аккаунт США Старорег', description: 'Второй', priceRub: 100, priceStars: 50, hasPremium: true, hasSpamBlock: false, country: 'США', accountType: 'old', regYear: 2020 }));
    const c = await createProduct(manualProduct({ title: 'Аккаунт Казахстан', description: 'Третий', priceRub: 200, priceStars: 80, hasPremium: false, hasSpamBlock: true, country: 'Казахстан', accountType: 'new' }));

    const q = await api(env, buyer, 'GET', '/api/products?query=' + encodeURIComponent('казахстан'));
    assert.equal(q.body.total, 1);
    assert.equal(q.body.items[0].id, c.id);

    const desc = await api(env, buyer, 'GET', '/api/products?query=' + encodeURIComponent('ВТОРОЙ'));
    assert.equal(desc.body.total, 1);

    const premium = await api(env, buyer, 'GET', '/api/products?premium=1&accountType=old');
    assert.equal(premium.body.total, 1);
    assert.equal(premium.body.items[0].country, 'США');

    const spam = await api(env, buyer, 'GET', '/api/products?spamBlock=1');
    assert.equal(spam.body.total, 1);

    const cheap = await api(env, buyer, 'GET', '/api/products?sort=price_asc');
    assert.deepEqual(cheap.body.items.map((p: any) => p.priceRub), [100, 200, 300]);
    const expensive = await api(env, buyer, 'GET', '/api/products?sort=price_desc');
    assert.deepEqual(expensive.body.items.map((p: any) => p.priceRub), [300, 200, 100]);
  });

  test('просмотр увеличивает счётчик один раз за 30 минут и не создаёт заказ', async () => {
    const p = await createProduct(manualProduct());
    const v1 = await api(env, buyer, 'GET', `/api/products/${p.id}`);
    assert.equal(v1.status, 200);
    assert.equal(v1.body.viewCounted, true);
    assert.equal(v1.body.product.viewsCount, 1);
    const v2 = await api(env, buyer, 'GET', `/api/products/${p.id}`);
    assert.equal(v2.body.viewCounted, false);
    assert.equal(v2.body.product.viewsCount, 1);
    const v3 = await api(env, buyer2, 'GET', `/api/products/${p.id}`);
    assert.equal(v3.body.product.viewsCount, 2);
    const vAdmin = await api(env, admin, 'GET', `/api/products/${p.id}`);
    assert.equal(vAdmin.body.product.viewsCount, 2);
    const orders = await api(env, buyer, 'GET', '/api/orders/my');
    assert.equal(orders.body.items.length, 0);
    const adminOrders = await api(env, admin, 'GET', '/api/admin/orders');
    assert.equal(adminOrders.body.items.length, 0);
  });

  test('редактирование меняет поля и сразу отражается в каталоге; удаление мягкое', async () => {
    const p = await createProduct(manualProduct());
    const patch = await api(env, admin, 'PATCH', `/api/admin/products/${p.id}`, {
      title: 'Новое название аккаунта',
      description: 'Новое описание',
      priceRub: 250,
      priceStars: 120,
      hasPremium: true,
      hasSpamBlock: true,
      accountType: 'old',
      country: 'Казахстан',
      regYear: 2021,
      stock: 9,
      imagePath: 'products/new.jpg',
    });
    assert.equal(patch.status, 200, patch.raw);
    assert.equal(patch.body.product.title, 'Новое название аккаунта');
    assert.equal(patch.body.product.isPublic, true);
    const pub = await api(env, buyer, 'GET', `/api/products/${p.id}`);
    assert.equal(pub.body.product.priceRub, 250);
    assert.equal(pub.body.product.hasPremium, true);
    assert.equal(pub.body.product.imageUrl, '/uploads/products/new.jpg');

    const del = await api(env, admin, 'DELETE', `/api/admin/products/${p.id}`);
    assert.equal(del.status, 200);
    assert.equal(del.body.product.isDeleted, true);
    const list = await api(env, buyer, 'GET', '/api/products');
    assert.equal(list.body.total, 0);
    const deleted = await api(env, admin, 'GET', '/api/admin/products?filter=deleted');
    assert.equal(deleted.body.items.length, 1);
    const restore = await api(env, admin, 'POST', `/api/admin/products/${p.id}/restore`);
    assert.equal(restore.body.product.isDeleted, false);
    assert.equal((await api(env, buyer, 'GET', '/api/products')).body.total, 1);
  });

  test('тумблер наличия, публикация и скрытие', async () => {
    const p = await createProduct(manualProduct());
    const off = await api(env, admin, 'POST', `/api/admin/products/${p.id}/toggle-availability`);
    assert.equal(off.body.product.isAvailable, false);
    assert.equal(off.body.product.isPublic, false);
    const on = await api(env, admin, 'POST', `/api/admin/products/${p.id}/toggle-availability`);
    assert.equal(on.body.product.isPublic, true);
    const unpub = await api(env, admin, 'POST', `/api/admin/products/${p.id}/unpublish`);
    assert.equal(unpub.body.product.isPublic, false);
    const pub = await api(env, admin, 'POST', `/api/admin/products/${p.id}/publish`);
    assert.equal(pub.body.product.isPublic, true);

    const zero = await createProduct(manualProduct({ stock: 0, title: 'Без остатка' }));
    const failPub = await api(env, admin, 'POST', `/api/admin/products/${zero.id}/publish`);
    assert.equal(failPub.status, 409);
    assert.match(failPub.body.error, /без остатка/i);
  });

  test('загрузка фото: JPEG принимается, текст и слишком большой файл отклоняются; загрузки ручных файлов нет', async () => {
    const ok = await uploadFile(env, admin, '/api/admin/uploads', { buffer: JPEG_BYTES, filename: 'photo.jpg', contentType: 'image/jpeg' });
    assert.equal(ok.status, 200, ok.raw);
    assert.match(ok.body.path, /^products\/.+\.jpg$/);
    assert.equal((await api(env, buyer, 'POST', '/api/admin/uploads', {})).status, 403);

    const bad = await uploadFile(env, admin, '/api/admin/uploads', { buffer: Buffer.from('<svg></svg>'), filename: 'x.svg', contentType: 'image/svg+xml' });
    assert.equal(bad.status, 415);
    const fake = await uploadFile(env, admin, '/api/admin/uploads', { buffer: Buffer.from('not an image'), filename: 'x.jpg', contentType: 'image/jpeg' });
    assert.equal(fake.status, 415);
    const big = await uploadFile(env, admin, '/api/admin/uploads', { buffer: Buffer.concat([JPEG_BYTES, Buffer.alloc(5 * 1024 * 1024)]), filename: 'big.jpg', contentType: 'image/jpeg' });
    assert.equal(big.status, 413);

    const manual = await uploadFile(env, admin, '/api/admin/uploads/manual', { buffer: JPEG_BYTES, filename: 'qr.png', contentType: 'image/png' });
    assert.equal(manual.status, 404);
  });

  test('избранное добавляется и удаляется', async () => {
    const p = await createProduct(manualProduct());
    const add = await api(env, buyer, 'POST', `/api/favorites/${p.id}`);
    assert.equal(add.body.favorite, true);
    const list = await api(env, buyer, 'GET', '/api/favorites');
    assert.equal(list.body.items.length, 1);
    const me = await api(env, buyer, 'GET', '/api/me');
    assert.equal(me.body.stats.favorites, 1);
    const del = await api(env, buyer, 'DELETE', `/api/favorites/${p.id}`);
    assert.equal(del.body.favorite, false);
    assert.equal((await api(env, buyer, 'GET', '/api/favorites')).body.items.length, 0);
    assert.equal((await api(env, buyer, 'POST', '/api/favorites/99999')).status, 404);
  });
});

describe('Покупка через чат и заказы', () => {
  test('покупка не создаёт заказ: старые маршруты покупки и выдачи удалены', async () => {
    const p = await createProduct(manualProduct());
    const intent = await api(env, buyer, 'POST', `/api/products/${p.id}/purchase-intent`, { paymentMethod: 'card' });
    assert.equal(intent.status, 404);
    const code = await api(env, buyer, 'POST', '/api/orders/1/code-request');
    assert.equal(code.status, 404);
    const access = await api(env, admin, 'POST', `/api/admin/products/${p.id}/access/start`);
    assert.equal(access.status, 404);
    assert.equal((await api(env, buyer, 'GET', '/api/orders/my')).body.items.length, 0);
    assert.equal((await api(env, admin, 'GET', '/api/admin/orders')).body.items.length, 0);
  });

  test('сообщение о покупке содержит название, номер товара и цену', async () => {
    const card = await createProduct(manualProduct({ title: 'Товар Карта', priceRub: 150, priceStars: 75 }));
    const stars = await createProduct(manualProduct({ title: 'Товар Звёзды', paymentMethods: ['stars'], cardNumber: null, priceRub: null, priceStars: 90 }));
    const cardView = await api(env, buyer, 'GET', `/api/products/${card.id}`);
    assert.equal(cardView.body.product.purchaseMessage, `Привет! Хочу купить: Товар Карта (товар №${card.id}) за 150 рублей.`);
    const starsView = await api(env, buyer, 'GET', `/api/products/${stars.id}`);
    assert.equal(starsView.body.product.purchaseMessage, `Привет! Хочу купить: Товар Звёзды (товар №${stars.id}) за 90 Telegram Stars.`);
  });

  test('подтверждение: stock -1, sales +1, статистика растёт; повтор идемпотентен', async () => {
    const p = await createProduct(manualProduct({ stock: 3 }));
    const before = await stats();
    assert.equal(before.salesCount, 0);
    const orderId = insertOrder(env, { userId: BUYER1, productId: p.id });
    assert.equal((await stats()).salesCount, 0);

    const conf = await api(env, admin2, 'POST', `/api/admin/orders/${orderId}/confirm`);
    assert.equal(conf.status, 200, conf.raw);
    assert.equal(conf.body.order.status, 'confirmed');
    assert.equal(conf.body.order.confirmedBy, ADMIN2);
    assert.equal(conf.body.order.deliveryMode, undefined);
    assert.equal(conf.body.alreadyConfirmed, false);

    const detail = await api(env, admin, 'GET', `/api/admin/products/${p.id}`);
    assert.equal(detail.body.product.stock, 2);
    assert.equal(detail.body.product.salesCount, 1);
    assert.equal(detail.body.product.sales[0].id, orderId);
    assert.equal(detail.body.product.sales[0].buyer.telegramId, BUYER1);

    const after = await stats();
    assert.equal(after.salesCount, 1);
    assert.equal(after.uniqueBuyers, 1);
    assert.equal(after.revenueRub, 150);
    assert.equal(after.revenueStars, 0);
    assert.equal(after.pendingOrders, 0);

    const confAgain = await api(env, admin, 'POST', `/api/admin/orders/${orderId}/confirm`);
    assert.equal(confAgain.status, 200);
    assert.equal(confAgain.body.alreadyConfirmed, true);
    const detail2 = await api(env, admin, 'GET', `/api/admin/products/${p.id}`);
    assert.equal(detail2.body.product.stock, 2);
    assert.equal(detail2.body.product.salesCount, 1);
    assert.equal((await stats()).salesCount, 1);

    const my = await api(env, buyer, 'GET', '/api/orders/my');
    assert.equal(my.body.items[0].status, 'confirmed');
    assert.equal(my.body.items[0].canReview, true);
    assert.equal(my.body.items[0].canCancel, false);

    const rejectConfirmed = await api(env, admin, 'POST', `/api/admin/orders/${orderId}/reject`, { reason: 'поздно' });
    assert.equal(rejectConfirmed.status, 409);
  });

  test('Stars-заказ учитывается отдельно; при stock=0 товар скрывается, но остаётся в админке', async () => {
    const p = await createProduct(manualProduct({ stock: 1, priceRub: 150, priceStars: 75 }));
    const orderId = insertOrder(env, { userId: BUYER1, productId: p.id, paymentMethod: 'stars' });
    const conf = await api(env, admin, 'POST', `/api/admin/orders/${orderId}/confirm`);
    assert.equal(conf.status, 200, conf.raw);
    const s = await stats();
    assert.equal(s.salesCount, 1);
    assert.equal(s.revenueRub, 0);
    assert.equal(s.revenueStars, 75);
    assert.equal(s.revenueStarsRubEquivalent, 150);
    assert.equal(s.averageCheckRub, 150);

    const catalog = await api(env, buyer, 'GET', '/api/products');
    assert.equal(catalog.body.total, 0);
    const adminDetail = await api(env, admin, 'GET', `/api/admin/products/${p.id}`);
    assert.equal(adminDetail.body.product.isPublished, false);
    assert.equal(adminDetail.body.product.isPublic, false);
    assert.equal(adminDetail.body.product.sales.length, 1);
    assert.equal((await api(env, admin, 'GET', '/api/admin/products?filter=hidden')).body.items.length, 1);

    const p2 = await createProduct(manualProduct({ stock: 1, title: 'Последний экземпляр' }));
    const i1 = insertOrder(env, { userId: BUYER1, productId: p2.id });
    const i2 = insertOrder(env, { userId: BUYER2, productId: p2.id });
    assert.equal((await api(env, admin, 'POST', `/api/admin/orders/${i1}/confirm`)).status, 200);
    const second = await api(env, admin, 'POST', `/api/admin/orders/${i2}/confirm`);
    assert.equal(second.status, 409);
    assert.equal(second.body.code, 'OUT_OF_STOCK');
  });

  test('отклонение и отмена не меняют stock, продажи и статистику', async () => {
    const p = await createProduct(manualProduct({ stock: 2 }));
    const o1 = insertOrder(env, { userId: BUYER1, productId: p.id });
    const rej = await api(env, admin, 'POST', `/api/admin/orders/${o1}/reject`, { reason: 'Не подошёл способ оплаты' });
    assert.equal(rej.status, 200);
    assert.equal(rej.body.order.status, 'rejected');
    assert.equal(rej.body.order.rejectedBy, ADMIN1);
    assert.match(rej.body.order.note, /Не подошёл/);
    const o2 = insertOrder(env, { userId: BUYER1, productId: p.id });
    const cancel = await api(env, buyer, 'POST', `/api/orders/${o2}/cancel`);
    assert.equal(cancel.status, 200);
    assert.equal(cancel.body.order.status, 'cancelled');
    const o3 = insertOrder(env, { userId: BUYER1, productId: p.id });
    const foreign = await api(env, buyer2, 'POST', `/api/orders/${o3}/cancel`);
    assert.equal(foreign.status, 404);

    const detail = await api(env, admin, 'GET', `/api/admin/products/${p.id}`);
    assert.equal(detail.body.product.stock, 2);
    assert.equal(detail.body.product.salesCount, 0);
    const s = await stats();
    assert.equal(s.salesCount, 0);
    assert.equal(s.revenueRub, 0);
  });

  test('фильтры, поиск, заметка и сводка платежей', async () => {
    await api(env, buyer, 'GET', '/api/me');
    await api(env, buyer2, 'GET', '/api/me');
    const p1 = await createProduct(manualProduct({ title: 'Товар Альфа', stock: 5 }));
    const p2 = await createProduct(manualProduct({ title: 'Товар Бета', stock: 5 }));
    const a = insertOrder(env, { userId: BUYER1, productId: p1.id, paymentMethod: 'card' });
    const b = insertOrder(env, { userId: BUYER2, productId: p2.id, paymentMethod: 'stars' });
    await api(env, admin, 'POST', `/api/admin/orders/${a}/confirm`);
    await api(env, admin, 'POST', `/api/admin/orders/${b}/note`, { note: 'Ждём оплату' });

    const pending = await api(env, admin, 'GET', '/api/admin/orders?status=pending');
    assert.equal(pending.body.items.length, 1);
    assert.equal(pending.body.items[0].id, b);
    assert.equal(pending.body.items[0].note, 'Ждём оплату');
    const byStars = await api(env, admin, 'GET', '/api/admin/orders?paymentMethod=stars');
    assert.equal(byStars.body.items.length, 1);
    const byUsername = await api(env, admin, 'GET', '/api/admin/orders?query=buyer_two');
    assert.equal(byUsername.body.items.length, 1);
    const byId = await api(env, admin, 'GET', `/api/admin/orders?query=${a}`);
    assert.equal(byId.body.items.length, 1);
    const byUser = await api(env, admin, 'GET', `/api/admin/orders?query=${BUYER1}`);
    assert.equal(byUser.body.items.length, 1);

    const pay = await api(env, admin, 'GET', '/api/admin/payments');
    assert.equal(pay.status, 200);
    const card = pay.body.methods.find((m: any) => m.method === 'card');
    const stars = pay.body.methods.find((m: any) => m.method === 'stars');
    assert.equal(card.statuses.confirmed.count, 1);
    assert.equal(card.statuses.confirmed.rub, 150);
    assert.equal(stars.pending.count, 1);
    assert.equal(stars.pending.stars, 75);
    assert.equal(pay.body.pendingOrders.length, 1);

    const csv = await api(env, admin, 'GET', '/api/admin/orders/export.csv');
    assert.equal(csv.status, 200);
    assert.match(csv.raw, /ID заказа/);
    assert.match(csv.raw, /buyer_one/);
    assert.doesNotMatch(csv.raw, /Этап выдачи/);
  });

  test('статистика: график за 30 дней, топы, конверсия и отзывы', async () => {
    const p = await createProduct(manualProduct({ stock: 5 }));
    const orderId = insertOrder(env, { userId: BUYER1, productId: p.id });
    await api(env, admin, 'POST', `/api/admin/orders/${orderId}/confirm`);
    await api(env, buyer, 'GET', `/api/products/${p.id}`);
    const s = await stats();
    assert.equal(s.salesByDay.length, 30);
    assert.equal(s.salesByDay[29].count, 1);
    assert.equal(s.topBySales.length, 1);
    assert.equal(s.topBySales[0].id, p.id);
    assert.equal(s.topByViews[0].viewsCount, 1);
    assert.equal(s.ordersTotal, 1);
    assert.equal(s.conversionPercent, 100);
    assert.equal(s.reviews.total, 0);
  });

  test('данные сохраняются после перезапуска сервера', async () => {
    const p = await createProduct(manualProduct());
    const orderId = insertOrder(env, { userId: BUYER1, productId: p.id });
    await api(env, admin, 'POST', `/api/admin/orders/${orderId}/confirm`);
    const oldTmp = env.tmpDir;
    await env.close(false);

    env = await createTestEnv({ databasePath: env.config.databasePath, uploadDir: env.config.uploadDir, publicDir: env.config.publicDir } as any);
    const me = await api(env, buyer, 'GET', '/api/me');
    assert.equal(me.status, 200);
    const products = await api(env, admin, 'GET', '/api/admin/products');
    assert.equal(products.body.items.length, 1);
    assert.equal(products.body.items[0].stock, 4);
    const orders = await api(env, buyer, 'GET', '/api/orders/my');
    assert.equal(orders.body.items.length, 1);
    assert.equal(orders.body.items[0].status, 'confirmed');
    fs.rmSync(oldTmp, { recursive: true, force: true });
  });
});

describe('Отзывы', () => {
  async function confirmedOrder(who = buyer, productOverrides: Record<string, unknown> = {}) {
    const p = await createProduct(manualProduct(productOverrides));
    const orderId = insertOrder(env, { userId: who.id, productId: p.id });
    await api(env, admin, 'POST', `/api/admin/orders/${orderId}/confirm`);
    return { product: p, orderId };
  }

  test('отзыв только по подтверждённому заказу владельца и только один раз', async () => {
    const p = await createProduct(manualProduct());
    const orderId = insertOrder(env, { userId: BUYER1, productId: p.id });
    const pendingReview = await api(env, buyer, 'POST', '/api/reviews', { orderId, isAnonymous: false, text: 'Отличный продавец, всё быстро и честно!' });
    assert.equal(pendingReview.status, 409);
    assert.equal(pendingReview.body.code, 'ORDER_NOT_CONFIRMED');

    await api(env, admin, 'POST', `/api/admin/orders/${orderId}/confirm`);
    const foreign = await api(env, buyer2, 'POST', '/api/reviews', { orderId, isAnonymous: true, text: 'Пишу отзыв на чужой заказ, так нельзя.' });
    assert.equal(foreign.status, 404);

    const publishedTexts: string[] = [];
    (env.built.ctx.messenger as any).publishReviewToChannel = async (text: string) => {
      publishedTexts.push(text);
      return { channelId: '-1001234567890', messageId: 42 };
    };
    const ok = await api(env, buyer, 'POST', '/api/reviews', { orderId, isAnonymous: false, text: 'Всё отлично, продавец быстро ответил, аккаунт получил. Спасибо!' });
    assert.equal(ok.status, 200, ok.raw);
    assert.equal(ok.body.published, true);
    assert.equal(ok.body.review.status, 'published');
    assert.equal(ok.body.review.channelMessageId, 42);
    assert.equal(ok.body.channelUrl, 'https://t.me/otz_boley');
    assert.equal(publishedTexts.length, 1);
    assert.equal(
      publishedTexts[0],
      'Новый отзыв!\n\nПокупатель: @buyer_one\nТовар: Аккаунт Россия Новорег\nОтзыв: Всё отлично, продавец быстро ответил, аккаунт получил. Спасибо!',
    );

    const dup = await api(env, buyer, 'POST', '/api/reviews', { orderId, isAnonymous: true, text: 'Пробую оставить второй отзыв на тот же заказ.' });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, 'REVIEW_ALREADY_LEFT');

    const orders = await api(env, buyer, 'GET', '/api/orders/my');
    assert.equal(orders.body.items[0].reviewLeft, true);
    assert.equal(orders.body.items[0].canReview, false);

    const adminReviews = await api(env, admin2, 'GET', '/api/admin/reviews');
    assert.equal(adminReviews.body.items.length, 1);
    const hidden = await api(env, admin, 'DELETE', `/api/admin/reviews/${ok.body.review.id}`);
    assert.equal(hidden.status, 200);
    assert.equal((await api(env, admin, 'GET', '/api/admin/reviews')).body.items.length, 0);
  });

  test('анонимный отзыв скрывает username', async () => {
    const { orderId } = await confirmedOrder();
    const texts: string[] = [];
    (env.built.ctx.messenger as any).publishReviewToChannel = async (text: string) => {
      texts.push(text);
      return { channelId: '-100123', messageId: 43 };
    };
    const res = await api(env, buyer, 'POST', '/api/reviews', { orderId, isAnonymous: true, text: 'Анонимный отзыв: всё пришло быстро и без проблем.' });
    assert.equal(res.status, 200);
    assert.equal(res.body.review.username, null);
    assert.match(texts[0], /Покупатель: Анонимно/);
    assert.doesNotMatch(texts[0], /buyer_one/);
  });

  test('валидация текста: длина, ссылки; без username нельзя не анонимно', async () => {
    const { orderId } = await confirmedOrder();
    (env.built.ctx.messenger as any).publishReviewToChannel = async () => ({ channelId: '-100123', messageId: 1 });
    const short = await api(env, buyer, 'POST', '/api/reviews', { orderId, isAnonymous: true, text: 'Коротко' });
    assert.equal(short.status, 422);
    const long = await api(env, buyer, 'POST', '/api/reviews', { orderId, isAnonymous: true, text: 'а'.repeat(601) });
    assert.equal(long.status, 422);
    const link = await api(env, buyer, 'POST', '/api/reviews', { orderId, isAnonymous: true, text: 'Смотрите подробности тут https://example.com и пишите мне.' });
    assert.equal(link.status, 422);
    assert.match(link.body.error, /Ссылки/);
    const spam = await api(env, buyer, 'POST', '/api/reviews', { orderId, isAnonymous: true, text: '🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥 Всё супер, рекомендую!' });
    assert.equal(spam.status, 422);

    const { orderId: noUsernameOrder } = await confirmedOrder(buyer3);
    const notAnon = await api(env, buyer3, 'POST', '/api/reviews', { orderId: noUsernameOrder, isAnonymous: false, text: 'Хочу оставить отзыв со своим username, но его нет.' });
    assert.equal(notAnon.status, 422);
    const anon = await api(env, buyer3, 'POST', '/api/reviews', { orderId: noUsernameOrder, isAnonymous: true, text: 'Анонимно всё отлично, спасибо большое продавцу!' });
    assert.equal(anon.status, 200);
  });

  test('при ошибке публикации отзыв сохраняется как неопубликованный и виден админу', async () => {
    const { orderId } = await confirmedOrder();
    const res = await api(env, buyer, 'POST', '/api/reviews', { orderId, isAnonymous: false, text: 'Отзыв не должен потеряться при ошибке канала.' });
    assert.equal(res.status, 200, res.raw);
    assert.equal(res.body.published, false);
    assert.equal(res.body.review.status, 'failed');
    assert.equal(res.body.review.postedToChannel, false);
    assert.match(res.body.message, /сохранён, но не опубликован/i);
    assert.ok(res.body.review.error);
    const adminReviews = await api(env, admin, 'GET', '/api/admin/reviews');
    assert.equal(adminReviews.body.items.length, 1);
    assert.equal(adminReviews.body.items[0].status, 'failed');
  });

  test('формат текста отзыва', () => {
    assert.equal(
      reviewPostText({ isAnonymous: false, username: 'nick', productTitle: 'Товар', text: 'Всё хорошо, спасибо!' }),
      'Новый отзыв!\n\nПокупатель: @nick\nТовар: Товар\nОтзыв: Всё хорошо, спасибо!',
    );
    assert.match(reviewPostText({ isAnonymous: true, username: 'nick', productTitle: 'Товар', text: 'Отзыв про товар' }), /Покупатель: Анонимно/);
  });

  test('отзывы можно отключить в настройках', async () => {
    const { orderId } = await confirmedOrder();
    const patch = await api(env, admin, 'PATCH', '/api/admin/settings', { reviewsEnabled: false });
    assert.equal(patch.body.settings.reviewsEnabled, false);
    const res = await api(env, buyer, 'POST', '/api/reviews', { orderId, isAnonymous: true, text: 'Отзыв при выключенных отзывах не должен пройти.' });
    assert.equal(res.status, 403);
    const my = await api(env, buyer, 'GET', '/api/orders/my');
    assert.equal(my.body.items[0].canReview, false);
  });
});

describe('Настройки', () => {
  test('контакты и канал: валидация, сброс кеша ID, проверка без бота', async () => {
    const shop = await api(env, buyer, 'GET', '/api/shop');
    assert.equal(shop.status, 200);
    assert.equal(shop.body.shop.sellerContactUrl, 'https://t.me/seller_test');
    assert.equal(shop.body.shop.reviewChannelUrl, 'https://t.me/otz_boley');
    assert.equal(shop.body.shop.reviewsEnabled, true);

    const bad = await api(env, admin, 'PATCH', '/api/admin/settings', { sellerContact: 'not a contact!' });
    assert.equal(bad.status, 422);
    assert.ok(bad.body.fields.sellerContact);
    const badChannel = await api(env, admin, 'PATCH', '/api/admin/settings', { reviewChannel: 'bad channel link with spaces' });
    assert.equal(badChannel.status, 422);

    const ok = await api(env, admin, 'PATCH', '/api/admin/settings', {
      shopName: 'Мой магазин',
      welcomeText: 'Добро пожаловать',
      sellerContact: 'https://t.me/new_seller',
      sellerContactSecondary: '@second_seller',
      supportContact: '@support_shop',
      reviewChannel: 'https://t.me/otz_boley',
      reviewChannelId: '-1001234567890',
    });
    assert.equal(ok.status, 200, ok.raw);
    assert.equal(ok.body.settings.shopName, 'Мой магазин');
    assert.equal(ok.body.settings.sellerContactUrl, 'https://t.me/new_seller');
    assert.equal(ok.body.settings.sellerContactSecondaryUrl, 'https://t.me/second_seller');
    assert.equal(ok.body.settings.supportContactUrl, 'https://t.me/support_shop');
    assert.equal(ok.body.settings.reviewChannelId, '-1001234567890');

    const changed = await api(env, admin, 'PATCH', '/api/admin/settings', { reviewChannel: '@another_channel' });
    assert.equal(changed.body.settings.reviewChannelId, '');
    assert.equal(changed.body.settings.reviewChannelUrl, 'https://t.me/another_channel');

    const check = await api(env, admin, 'POST', '/api/admin/settings/check-channel');
    assert.equal(check.status, 200);
    assert.equal(check.body.check.ok, false);
    assert.match(check.body.check.message, /Бот не запущен/);
    assert.equal(!!check.body.settings.reviewChannelId, false);

    // новый контакт сразу виден покупателю для кнопки «Купить»
    const freshShop = await api(env, buyer, 'GET', '/api/shop');
    assert.equal(freshShop.body.shop.sellerContactUrl, 'https://t.me/new_seller');
  });

  test('внутренний API программы доступа удалён', async () => {
    const res = await api(env, null, 'GET', '/internal/access/jobs/next');
    assert.equal(res.status, 404);
  });

  test('подпись initData не принимает чужой токен', async () => {
    const foreignInit = signInitData(buyer, '999:OTHER_TOKEN_abcdefghijklmnopqrstuvwxyz');
    const res = await api(env, null, 'GET', '/api/me', undefined, { authorization: `tma ${foreignInit}` });
    assert.equal(res.status, 401);
  });
});
