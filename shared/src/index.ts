import { z } from 'zod';

/** Жёстко заданные администраторы по умолчанию. Источник правды — переменная ADMIN_IDS. */
export const DEFAULT_ADMIN_IDS = ['8666562783', '8416457688'] as const;

export const PAYMENT_METHODS = ['stars', 'card'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const DELIVERY_MODES = ['auto', 'manual'] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export const ACCESS_STATES = ['empty', 'ready', 'reserved', 'sold'] as const;
export type AccessState = (typeof ACCESS_STATES)[number];

export const ORDER_STATUSES = ['pending', 'confirmed', 'rejected', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const DELIVERY_STAGES = ['awaiting_login', 'delivered', 'delivery_failed'] as const;
export type DeliveryStage = (typeof DELIVERY_STAGES)[number];

export const REVIEW_CHANNEL_DEFAULT = '@otz_boley';
export const REVIEW_CHANNEL_URL = 'https://t.me/otz_boley';

export const MAX_PENDING_ORDERS = 3;
export const MAX_CODE_REQUESTS = 5;
export const CODE_RESEND_COOLDOWN_SECONDS = 20;
export const DELIVERY_TIMEOUT_MINUTES = 30;
export const VIEW_DEDUP_MINUTES = 30;

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  card: 'Банковская карта',
  stars: 'Telegram Stars',
};

export function currentYear(): number {
  return new Date().getFullYear();
}

/** +79991234567 или 79991234567 -> +79991234567 */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/[\s\-()]/g, '').replace(/^\+/, '');
  return `+${digits}`;
}

const phoneRegex = /^\+?7\d{10}$/;
const cardRegex = /^\d{16}$/;

export function normalizeCard(raw: string): string {
  return raw.replace(/\D/g, '');
}

export const PHONE_ERROR = 'Укажите номер в формате +79991234567 или 79991234567.';
export const PHONE_REQUIRED_ERROR = 'Для автоматической выдачи укажите номер аккаунта.';
export const CARD_REQUIRED_ERROR = 'Для оплаты банковской картой укажите номер карты из 16 цифр.';
export const IMAGE_REQUIRED_ERROR = 'Добавьте фото товара.';
export const PAYMENT_REQUIRED_ERROR = 'Выберите хотя бы один способ оплаты.';
export const AUTO_STOCK_ERROR = 'Для автоматической выдачи доступно не больше 1 шт.: один товар — один номер аккаунта.';

const emptyToNull = (v: unknown) => (v === '' || v === undefined ? null : v);

/** Схема полного товара (используется при создании и при проверке объединённого товара после PATCH). */
export const productInputSchema = z
  .object({
    title: z
      .string({ required_error: 'Укажите название аккаунта.' })
      .trim()
      .min(3, 'Название должно быть от 3 до 80 символов.')
      .max(80, 'Название должно быть от 3 до 80 символов.'),
    description: z.string().trim().max(2000, 'Описание не должно превышать 2000 символов.').optional().default(''),
    extraInfo: z.preprocess(emptyToNull, z.string().trim().max(1000, 'Дополнительная информация не должна превышать 1000 символов.').nullable()).optional().default(null),
    imagePath: z
      .string({ required_error: IMAGE_REQUIRED_ERROR })
      .trim()
      .min(1, IMAGE_REQUIRED_ERROR),
    priceRub: z.preprocess(emptyToNull, z.coerce.number().int('Цена должна быть целым числом.').positive('Цена должна быть больше 0.').nullable()).optional().default(null),
    priceStars: z.preprocess(emptyToNull, z.coerce.number().int('Цена должна быть целым числом.').positive('Цена должна быть больше 0.').nullable()).optional().default(null),
    paymentMethods: z
      .array(z.enum(PAYMENT_METHODS))
      .min(1, PAYMENT_REQUIRED_ERROR)
      .refine((arr) => new Set(arr).size === arr.length, 'Способы оплаты не должны повторяться.'),
    cardNumber: z.preprocess(emptyToNull, z.string().nullable()).optional().default(null),
    stock: z.coerce
      .number({ invalid_type_error: 'Количество должно быть числом.' })
      .int('Количество должно быть целым числом.')
      .min(0, 'Количество не может быть меньше 0.')
      .max(9999, 'Количество не может быть больше 9999.'),
    isAvailable: z.boolean().optional().default(true),
    isPublished: z.boolean().optional().default(true),
    hasPremium: z.boolean().optional().default(false),
    hasSpamBlock: z.boolean().optional().default(false),
    accountType: z.enum(['new', 'old'], { errorMap: () => ({ message: 'Выберите тип аккаунта.' }) }),
    country: z.string().trim().min(1, 'Укажите страну регистрации.').max(60, 'Название страны слишком длинное.'),
    regYear: z.coerce
      .number({ invalid_type_error: 'Укажите год регистрации.' })
      .int('Год регистрации должен быть целым числом.')
      .min(2000, 'Год регистрации должен быть от 2000 до текущего года.')
      .refine((v) => v <= currentYear(), 'Год регистрации должен быть от 2000 до текущего года.'),
    deliveryMode: z.enum(DELIVERY_MODES, { errorMap: () => ({ message: 'Выберите способ выдачи.' }) }),
    loginPhone: z.preprocess(emptyToNull, z.string().nullable()).optional().default(null),
    manualAttachmentPath: z.preprocess(emptyToNull, z.string().nullable()).optional().default(null),
  })
  .superRefine((data, ctx) => {
    const hasCard = data.paymentMethods.includes('card');
    const hasStars = data.paymentMethods.includes('stars');

    if (hasCard) {
      if (data.priceRub === null || data.priceRub === undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['priceRub'], message: 'Для оплаты картой укажите цену в рублях.' });
      }
      const card = data.cardNumber ? normalizeCard(data.cardNumber) : '';
      if (!cardRegex.test(card)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cardNumber'], message: CARD_REQUIRED_ERROR });
      }
    }
    if (hasStars && (data.priceStars === null || data.priceStars === undefined)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['priceStars'], message: 'Для оплаты Telegram Stars укажите цену в звёздах.' });
    }
    if (data.deliveryMode === 'auto') {
      if (!data.loginPhone) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['loginPhone'], message: PHONE_REQUIRED_ERROR });
      } else if (!phoneRegex.test(data.loginPhone.replace(/[\s\-()]/g, ''))) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['loginPhone'], message: PHONE_ERROR });
      }
      if (data.stock > 1) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['stock'], message: AUTO_STOCK_ERROR });
      }
    } else if (data.loginPhone && !/^\+?\d{7,15}$/.test(data.loginPhone.replace(/[\s\-()]/g, ''))) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['loginPhone'], message: 'Укажите номер в международном формате, например +79991234567.' });
    }
  });

export type ProductInput = z.infer<typeof productInputSchema>;

/** Частичное изменение товара: сервер объединяет его с текущей записью и валидирует полной схемой. */
export const productPatchSchema = z.object({
  title: z.string().trim().min(3, 'Название должно быть от 3 до 80 символов.').max(80, 'Название должно быть от 3 до 80 символов.').optional(),
  description: z.string().trim().max(2000, 'Описание не должно превышать 2000 символов.').optional(),
  extraInfo: z.preprocess(emptyToNull, z.string().trim().max(1000, 'Дополнительная информация не должна превышать 1000 символов.').nullable()).optional(),
  imagePath: z.string().trim().min(1, IMAGE_REQUIRED_ERROR).optional(),
  priceRub: z.preprocess(emptyToNull, z.coerce.number().int('Цена должна быть целым числом.').positive('Цена должна быть больше 0.').nullable()).optional(),
  priceStars: z.preprocess(emptyToNull, z.coerce.number().int('Цена должна быть целым числом.').positive('Цена должна быть больше 0.').nullable()).optional(),
  paymentMethods: z.array(z.enum(PAYMENT_METHODS)).min(1, PAYMENT_REQUIRED_ERROR).optional(),
  cardNumber: z.preprocess(emptyToNull, z.string().nullable()).optional(),
  stock: z.coerce.number().int('Количество должно быть целым числом.').min(0, 'Количество не может быть меньше 0.').max(9999, 'Количество не может быть больше 9999.').optional(),
  isAvailable: z.boolean().optional(),
  isPublished: z.boolean().optional(),
  isDeleted: z.boolean().optional(),
  hasPremium: z.boolean().optional(),
  hasSpamBlock: z.boolean().optional(),
  accountType: z.enum(['new', 'old']).optional(),
  country: z.string().trim().min(1, 'Укажите страну регистрации.').max(60, 'Название страны слишком длинное.').optional(),
  regYear: z.coerce.number().int('Год регистрации должен быть целым числом.').min(2000, 'Год регистрации должен быть от 2000 до текущего года.').max(2100, 'Год регистрации указан неверно.').optional(),
  deliveryMode: z.enum(DELIVERY_MODES).optional(),
  loginPhone: z.preprocess(emptyToNull, z.string().nullable()).optional(),
  manualAttachmentPath: z.preprocess(emptyToNull, z.string().nullable()).optional(),
});

export type ProductPatch = z.infer<typeof productPatchSchema>;

const linkRegex = /(https?:\/\/|www\.|t\.me\/|tg:\/\/|telegram\.me\/)/i;
const emojiRegex = /\p{Extended_Pictographic}/gu;

export function emojiSpamReason(text: string): string | null {
  const matches = text.match(emojiRegex) ?? [];
  if (matches.length > 10) return 'Слишком много эмодзи. Опишите покупку словами.';
  if (new RegExp('(\\p{Extended_Pictographic}\\uFE0F?\\s*){7,}', 'u').test(text)) return 'Слишком много эмодзи подряд. Опишите покупку словами.';
  return null;
}

export const reviewInputSchema = z.object({
  orderId: z.coerce.number().int('Неверный номер заказа.').positive('Неверный номер заказа.'),
  isAnonymous: z.boolean({ required_error: 'Выберите вариант публикации.' }),
  text: z
    .string({ required_error: 'Напишите текст отзыва.' })
    .trim()
    .min(10, 'Отзыв должен быть от 10 до 600 символов.')
    .max(600, 'Отзыв должен быть от 10 до 600 символов.')
    .refine((v) => !linkRegex.test(v), 'Ссылки в отзыве запрещены.')
    .superRefine((v, ctx) => {
      const reason = emojiSpamReason(v);
      if (reason) ctx.addIssue({ code: z.ZodIssueCode.custom, message: reason });
    }),
});

export type ReviewInput = z.infer<typeof reviewInputSchema>;

export const purchaseIntentSchema = z.object({
  paymentMethod: z.enum(PAYMENT_METHODS, { errorMap: () => ({ message: 'Выберите способ оплаты.' }) }),
});

export const contactSchema = z
  .string()
  .trim()
  .min(1, 'Укажите контакт продавца.')
  .max(120, 'Контакт слишком длинный.')
  .refine((v) => parseTelegramUsername(v) !== null, 'Укажите username, @username или ссылку https://t.me/username.');

/** Принимает username, @username, t.me/username, https://t.me/username. Возвращает username без @. */
export function parseTelegramUsername(raw: string): string | null {
  let v = raw.trim();
  if (!v) return null;
  v = v.replace(/^https?:\/\//i, '').replace(/^(t\.me|telegram\.me)\//i, '').replace(/^@/, '');
  v = v.split(/[/?#]/)[0] ?? '';
  if (!/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(v)) return null;
  return v;
}

export function telegramContactUrl(raw: string): string | null {
  const username = parseTelegramUsername(raw);
  return username ? `https://t.me/${username}` : null;
}

/** Принимает @channel, channel, https://t.me/channel или числовой ID -100.... */
export function parseChannelRef(raw: string): { kind: 'id'; id: string } | { kind: 'username'; username: string } | null {
  const v = raw.trim();
  if (!v) return null;
  if (/^-100\d{5,}$/.test(v) || /^-?\d{5,}$/.test(v)) return { kind: 'id', id: v };
  const username = parseTelegramUsername(v);
  return username ? { kind: 'username', username } : null;
}

const RUBLE_WORD = (n: number) => {
  const mod100 = n % 100;
  const mod10 = n % 10;
  if (mod100 >= 11 && mod100 <= 14) return 'рублей';
  if (mod10 === 1) return 'рубль';
  if (mod10 >= 2 && mod10 <= 4) return 'рубля';
  return 'рублей';
};
const STAR_WORD = (n: number) => {
  const mod100 = n % 100;
  const mod10 = n % 10;
  if (mod100 >= 11 && mod100 <= 14) return 'Telegram Stars';
  if (mod10 === 1) return 'Telegram Star';
  return 'Telegram Stars';
};

export function formatRub(n: number): string {
  return `${new Intl.NumberFormat('ru-RU').format(n)} ₽`;
}

/** Стоимость для текста покупателя: «150 рублей» или «75 Telegram Stars». */
export function purchasePriceText(
  method: PaymentMethod,
  prices: { priceRub: number | null; priceStars: number | null },
): string {
  if (method === 'stars') {
    return `${prices.priceStars ?? 0} ${STAR_WORD(prices.priceStars ?? 0)}`;
  }
  return `${prices.priceRub ?? 0} ${RUBLE_WORD(prices.priceRub ?? 0)}`;
}

/** Единый шаблон сообщения продавцу. Формируется только на сервере. */
export function buildPurchaseMessage(
  title: string,
  method: PaymentMethod,
  prices: { priceRub: number | null; priceStars: number | null },
): string {
  const methodText = method === 'card' ? 'банковская карта' : 'Telegram Stars';
  return `Привет! Я хочу приобрести аккаунт ${title} за ${purchasePriceText(method, prices)}. Способ оплаты: ${methodText}.`;
}

/** Стоимость для уведомления администратору. Для Stars — звёзды и рублёвый эквивалент, если он есть. */
export function adminPriceText(method: PaymentMethod, prices: { priceRub: number | null; priceStars: number | null }): string {
  if (method === 'stars') {
    const stars = `${prices.priceStars ?? 0} ${STAR_WORD(prices.priceStars ?? 0)}`;
    return prices.priceRub && prices.priceRub > 0 ? `${stars} (≈ ${prices.priceRub} ₽)` : stars;
  }
  return `${prices.priceRub ?? 0} ₽`;
}

export function isProductPublic(p: { isPublished: boolean; isAvailable: boolean; stock: number; isDeleted: boolean }): boolean {
  return p.isPublished === true && p.isAvailable === true && p.stock > 0 && p.isDeleted === false;
}

/** Возвращает человекочитаемые ошибки zod: { field: message } и общий текст. */
export function zodFieldErrors(error: z.ZodError): { fields: Record<string, string>; message: string } {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path[0] !== undefined ? String(issue.path[0]) : '_';
    if (!fields[key]) fields[key] = issue.message;
  }
  const message = error.issues[0]?.message ?? 'Проверьте введённые данные.';
  return { fields, message };
}
