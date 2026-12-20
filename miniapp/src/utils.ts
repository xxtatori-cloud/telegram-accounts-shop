import type { AccountType, AdminSettings, BuyerOrder, OrderStatus, PaymentMethod, Product } from './types';

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  card: 'Банковская карта',
  stars: 'Telegram Stars',
};

export const STATUS_LABELS: Record<OrderStatus, string> = {
  pending: 'Ожидает подтверждения',
  confirmed: 'Подтверждён',
  rejected: 'Отклонён',
  cancelled: 'Отменён',
};

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  new: 'Новорег',
  old: 'Старорег',
};

export const COUNTRY_OPTIONS = ['Россия', 'Украина', 'Казахстан', 'Беларусь', 'Армения', 'Киргизия', 'Узбекистан', 'США'];

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'muted' | 'accent';

export function formatNumber(value: number): string {
  return new Intl.NumberFormat('ru-RU').format(value);
}

export function formatRub(value: number | null | undefined): string {
  return `${formatNumber(value ?? 0)} ₽`;
}

export function formatStars(value: number | null | undefined): string {
  return `${formatNumber(value ?? 0)} ★`;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatDateOnly(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
}

export function plural(n: number, one: string, few: string, many: string): string {
  const mod100 = Math.abs(n) % 100;
  const mod10 = mod100 % 10;
  if (mod100 >= 11 && mod100 <= 14) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

export function formatCardNumber(value: string | null | undefined): string {
  const digits = (value ?? '').replace(/\D/g, '').slice(0, 16);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function digitsOnly(value: string, max = 8): string {
  return value.replace(/\D/g, '').slice(0, max);
}

export function productPriceSummary(p: { priceRub: number | null; priceStars: number | null; paymentMethods: PaymentMethod[] }): string {
  const parts: string[] = [];
  if (p.paymentMethods.includes('card') && p.priceRub) parts.push(formatRub(p.priceRub));
  if (p.paymentMethods.includes('stars') && p.priceStars) parts.push(`${formatNumber(p.priceStars)} Stars`);
  if (parts.length === 0) {
    if (p.priceRub) parts.push(formatRub(p.priceRub));
    if (p.priceStars) parts.push(`${formatNumber(p.priceStars)} Stars`);
  }
  return parts.join(' · ');
}

export function orderPriceLabel(order: Pick<BuyerOrder, 'paymentMethod' | 'priceRub' | 'priceStars'>): string {
  if (order.paymentMethod === 'stars') return `${formatNumber(order.priceStars ?? 0)} Telegram Stars`;
  return formatRub(order.priceRub);
}

export function orderPriceShort(order: Pick<BuyerOrder, 'paymentMethod' | 'priceRub' | 'priceStars'>): string {
  if (order.paymentMethod === 'stars') return `${formatNumber(order.priceStars ?? 0)} Stars`;
  return formatRub(order.priceRub);
}

/** Готовый текст сообщения администратору о покупке этого товара. */
export function purchaseMessage(product: Pick<Product, 'id' | 'title' | 'priceRub' | 'priceStars' | 'paymentMethods'>): string {
  let price: string;
  if (product.priceRub !== null) price = formatRub(product.priceRub);
  else if (product.priceStars !== null) price = `${formatNumber(product.priceStars)} Telegram Stars`;
  else price = 'цену у администратора';
  return `Привет! Хочу купить: ${product.title} (товар №${product.id}) за ${price}.`;
}

/** Бейдж статуса покупательского заказа. */
export function buyerStatusBadge(order: Pick<BuyerOrder, 'status'>): { label: string; tone: Tone } {
  if (order.status === 'pending') return { label: 'Ожидает подтверждения', tone: 'warning' };
  if (order.status === 'rejected') return { label: 'Отклонён', tone: 'danger' };
  if (order.status === 'cancelled') return { label: 'Отменён', tone: 'muted' };
  return { label: 'Подтверждён', tone: 'success' };
}

export function buyerOrderDescription(order: Pick<BuyerOrder, 'status'>): string {
  if (order.status === 'pending') return 'Запрос отправлен администратору. Дождитесь подтверждения — статус обновится здесь.';
  if (order.status === 'rejected') return 'Администратор отклонил запрос. Свяжитесь с продавцом, если нужны подробности.';
  if (order.status === 'cancelled') return 'Вы отменили запрос.';
  return 'Покупка подтверждена. Оплата и передача аккаунта — в личном чате с администратором.';
}

export function adminStatusBadge(order: { status: OrderStatus }): { label: string; tone: Tone } {
  if (order.status === 'pending') return { label: 'Ожидает подтверждения', tone: 'warning' };
  if (order.status === 'rejected') return { label: 'Отклонён', tone: 'danger' };
  if (order.status === 'cancelled') return { label: 'Отменён', tone: 'muted' };
  return { label: 'Подтверждён', tone: 'success' };
}

export function initials(firstName: string | null, lastName: string | null, fallback = 'П'): string {
  const parts = [firstName, lastName].filter(Boolean) as string[];
  if (parts.length === 0) return fallback;
  return parts
    .slice(0, 2)
    .map((p) => p.trim().charAt(0).toUpperCase())
    .join('');
}

export function buyerName(buyer: { username?: string | null; firstName?: string | null; lastName?: string | null }): string {
  const name = [buyer.firstName, buyer.lastName].filter(Boolean).join(' ').trim();
  return name || (buyer.username ? `@${buyer.username}` : 'Покупатель');
}

/** Сжимает изображение на клиенте до 1600px по длинной стороне и кодирует в JPEG. */
export async function prepareImage(file: File, maxSide = 1600, quality = 0.86): Promise<{ blob: Blob; previewUrl: string }> {
  if (!file.type.startsWith('image/')) throw new Error('Выберите изображение (JPEG, PNG или WebP).');
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Не удалось прочитать изображение. Выберите другой файл.'));
      image.src = objectUrl;
    });
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Браузер не смог обработать изображение.');
    ctx.fillStyle = '#17191C';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Не удалось сжать изображение.'))), 'image/jpeg', quality);
    });
    return { blob, previewUrl: URL.createObjectURL(blob) };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function statusMoneyLabel(method: PaymentMethod, money: { count: number; rub: number; stars: number }): string {
  if (method === 'stars') return `${formatNumber(money.count)} · ${formatNumber(money.stars)} Stars`;
  return `${formatNumber(money.count)} · ${formatRub(money.rub)}`;
}

export function settingsToForm(settings: AdminSettings): SettingsFormState {
  return {
    shopName: settings.shopName,
    welcomeText: settings.welcomeText,
    sellerContact: settings.sellerContact,
    sellerContactSecondary: settings.sellerContactSecondary,
    supportContact: settings.supportContact,
    reviewChannel: settings.reviewChannel,
    reviewChannelId: settings.reviewChannelId,
    reviewsEnabled: settings.reviewsEnabled,
  };
}

export interface SettingsFormState {
  shopName: string;
  welcomeText: string;
  sellerContact: string;
  sellerContactSecondary: string;
  supportContact: string;
  reviewChannel: string;
  reviewChannelId: string;
  reviewsEnabled: boolean;
}
