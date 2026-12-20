/**
 * Наполняет базу демо-товарами для локальной проверки витрины и админ-панели.
 * Запуск: npm run seed:demo (из корня репозитория).
 * Скрипт идемпотентен: если товары уже есть, новые не создаются.
 */
import fs from 'node:fs';
import path from 'node:path';
import { productInputSchema } from '@shop/shared';
import { loadConfig, loadDotenv, SERVER_ROOT } from './config.js';
import { openDatabase } from './db.js';
import { errorMessage } from './errors.js';
import { log } from './logger.js';
import { ProductService } from './services/products.js';
import { SettingsService } from './settings.js';

interface DemoSeed {
  file: string;
  slug: string;
  yearsAgo: number;
  input: Record<string, unknown>;
}

const DEMO_CARD = '2202200000000000';

function demoSeeds(currentYear: number): DemoSeed[] {
  return [
    {
      file: 'demo-ru-new.png',
      slug: 'ru-new',
      yearsAgo: 0,
      input: {
        title: 'Аккаунт Россия · Новорег',
        description:
          'Свежий аккаунт Telegram, зарегистрирован на российский номер.\nПодходит для личного использования и работы.\nВыдача автоматическая: после подтверждения покупки бот пришлёт номер, вы запросите код в Telegram и получите его в чате с ботом.',
        extraInfo: 'Первый вход выполняется по коду из Telegram. Если у аккаунта есть облачный пароль, он придёт вместе с кодом.',
        priceRub: 149,
        priceStars: 75,
        paymentMethods: ['card', 'stars'],
        cardNumber: DEMO_CARD,
        stock: 1,
        isAvailable: true,
        isPublished: true,
        hasPremium: false,
        hasSpamBlock: false,
        accountType: 'new',
        country: 'Россия',
        regYear: currentYear,
        deliveryMode: 'auto',
        loginPhone: '+79990000001',
      },
    },
    {
      file: 'demo-premium.png',
      slug: 'premium',
      yearsAgo: 3,
      input: {
        title: 'Аккаунт Россия · Premium',
        description:
          'Аккаунт с активной подпиской Telegram Premium и чистой историей.\nЗарегистрирован более 3 лет назад, без спам-блока.\nВыдача вручную: продавец передаст данные для входа или QR-код в личном чате после подтверждения оплаты.',
        extraInfo: 'Ручная выдача — QR-код или архив TData по договорённости в чате с продавцом.',
        priceRub: 349,
        priceStars: 175,
        paymentMethods: ['card', 'stars'],
        cardNumber: DEMO_CARD,
        stock: 5,
        isAvailable: true,
        isPublished: true,
        hasPremium: true,
        hasSpamBlock: false,
        accountType: 'old',
        country: 'Россия',
        regYear: currentYear - 3,
        deliveryMode: 'manual',
        loginPhone: null,
      },
    },
    {
      file: 'demo-old.png',
      slug: 'old',
      yearsAgo: 4,
      input: {
        title: 'Аккаунт Украина · Старорег',
        description:
          'Проверенный аккаунт 2022 года без спам-блока.\nРучная выдача: QR-код для быстрого входа или архив TData.\nПосле подтверждения заказа продавец напишет в личном чате и передаст данные.',
        extraInfo: 'Оплата банковской картой. Реквизиты и инструкцию продавец пришлёт в чат.',
        priceRub: 249,
        priceStars: null,
        paymentMethods: ['card'],
        cardNumber: DEMO_CARD,
        stock: 2,
        isAvailable: true,
        isPublished: true,
        hasPremium: false,
        hasSpamBlock: false,
        accountType: 'old',
        country: 'Украина',
        regYear: currentYear - 4,
        deliveryMode: 'manual',
        loginPhone: null,
      },
    },
    {
      file: 'demo-world.png',
      slug: 'world',
      yearsAgo: 0,
      input: {
        title: 'Аккаунт Казахстан · Новорег',
        description:
          'Новый аккаунт Telegram, зарегистрирован на казахстанский номер (+7).\nАвтоматическая выдача: номер и код входа приходят прямо в бота.\nПосле входа сохранённый доступ удаляется, аккаунт остаётся только у вас.',
        extraInfo: 'Требуется доступ к чату с ботом и возможность запросить код в Telegram. До 5 запросов кода на заказ.',
        priceRub: 199,
        priceStars: 99,
        paymentMethods: ['card', 'stars'],
        cardNumber: DEMO_CARD,
        stock: 1,
        isAvailable: true,
        isPublished: true,
        hasPremium: false,
        hasSpamBlock: false,
        accountType: 'new',
        country: 'Казахстан',
        regYear: currentYear,
        deliveryMode: 'auto',
        loginPhone: '+77010000002',
      },
    },
  ];
}

async function main(): Promise<void> {
  loadDotenv();
  const config = loadConfig();
  const db = openDatabase(config.databasePath, config.migrationsDir);
  try {
    const settings = new SettingsService(db, config);
    const products = new ProductService(db, config, settings);

    // Контакт продавца для кнопки «Перейти к администратору»: из SELLER_USERNAME или демо-значение.
    const updates: Record<string, string> = {};
    if (!settings.get('seller_contact', '').trim()) {
      updates.seller_contact = config.sellerUsername || 'seller_test';
    }
    if (!settings.get('support_contact', '').trim()) {
      updates.support_contact = settings.get('seller_contact', '').trim() || updates.seller_contact || 'seller_test';
    }
    if (Object.keys(updates).length > 0) settings.setMany(updates);

    const existing = db.get<{ c: number }>('SELECT COUNT(*) AS c FROM products')?.c ?? 0;
    if (existing > 0) {
      log.info('Демо-товары не добавлены: в базе уже есть товары', { count: existing, database: config.databasePath });
      return;
    }

    const adminId = Number([...config.adminIds][0]);
    if (!Number.isFinite(adminId)) throw new Error('В ADMIN_IDS нет корректного числового ID администратора.');
    const currentYear = new Date().getFullYear();
    const demos = demoSeeds(currentYear);
    const uploadsDir = path.join(config.uploadDir, 'products');
    await fs.promises.mkdir(uploadsDir, { recursive: true });

    let created = 0;
    for (const demo of demos) {
      const source = path.join(SERVER_ROOT, 'seed-assets', demo.file);
      if (!fs.existsSync(source)) {
        throw new Error(`Не найден файл обложки ${source}. Запустите: python3 scripts/make_demo_covers.py`);
      }
      const fileName = `demo-${demo.slug}.png`;
      await fs.promises.copyFile(source, path.join(uploadsDir, fileName));

      const parsed = productInputSchema.safeParse({
        ...demo.input,
        regYear: currentYear - demo.yearsAgo,
        imagePath: `products/${fileName}`,
      });
      if (!parsed.success) {
        log.error('Демо-товар не прошёл проверку схемы', {
          title: demo.input.title,
          issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
        });
        continue;
      }
      const row = products.create(parsed.data, adminId);
      log.info('Демо-товар создан', { id: row.id, title: row.title, mode: row.delivery_mode });
      created++;
    }

    log.info('Демо-данные готовы', {
      created,
      database: config.databasePath,
      uploadDir: config.uploadDir,
      sellerContact: settings.getSellerContact(),
    });
  } finally {
    db.close();
  }
}

main().catch((err) => {
  log.error('Не удалось подготовить демо-данные', { error: errorMessage(err) });
  process.exit(1);
});
