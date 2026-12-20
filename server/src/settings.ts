import {
  REVIEW_CHANNEL_DEFAULT,
  REVIEW_CHANNEL_URL,
  parseTelegramUsername,
  telegramContactUrl,
} from '@shop/shared';
import type { AppConfig } from './config.js';
import { nowIso, type Database } from './db.js';

export interface PublicShop {
  shopName: string;
  welcomeText: string;
  reviewsEnabled: boolean;
  reviewChannel: string;
  reviewChannelUrl: string;
  sellerContactUrl: string | null;
  sellerContactSecondaryUrl: string | null;
  supportContactUrl: string | null;
}

export interface AdminSettings extends PublicShop {
  sellerContact: string;
  sellerContactSecondary: string;
  supportContact: string;
  reviewChannelId: string;
}

export const PUBLIC_SETTING_KEYS = [
  'shop_name',
  'welcome_text',
  'reviews_enabled',
  'review_channel',
  'review_channel_id',
  'seller_contact',
  'seller_contact_secondary',
  'support_contact',
] as const;

export class SettingsService {
  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
  ) {}

  get(key: string, fallback = ''): string {
    const row = this.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]);
    return row ? row.value : fallback;
  }

  getAll(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const row of this.db.all<{ key: string; value: string }>('SELECT key, value FROM settings')) {
      out[row.key] = row.value;
    }
    return out;
  }

  setMany(values: Record<string, string>): void {
    const now = nowIso();
    this.db.tx(() => {
      for (const [key, value] of Object.entries(values)) {
        this.db.run(
          `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          [key, value, now],
        );
      }
    });
  }

  isReviewsEnabled(): boolean {
    return this.get('reviews_enabled', '1') !== '0';
  }

  getSellerContact(): string {
    const fromSetting = this.get('seller_contact', '').trim();
    const raw = fromSetting || this.config.sellerUsername;
    return raw ? raw : '';
  }

  getSecondaryContact(): string {
    return this.get('seller_contact_secondary', '').trim();
  }

  getSupportContact(): string {
    return this.get('support_contact', '').trim() || this.getSellerContact();
  }

  getSellerContactUrl(): string | null {
    const raw = this.getSellerContact();
    return raw ? telegramContactUrl(raw) : null;
  }

  getSupportContactUrl(): string | null {
    const raw = this.getSupportContact();
    return raw ? telegramContactUrl(raw) : null;
  }

  getReviewChannelRef(): string {
    return this.get('review_channel', '').trim() || this.config.reviewChannel || REVIEW_CHANNEL_DEFAULT;
  }

  getReviewChannelId(): string {
    return this.get('review_channel_id', '').trim() || this.config.reviewChannelId || '';
  }

  getPublicShop(): PublicShop {
    const secondary = this.getSecondaryContact();
    return {
      shopName: this.get('shop_name', 'Boley Store') || 'Boley Store',
      welcomeText: this.get('welcome_text', ''),
      reviewsEnabled: this.isReviewsEnabled(),
      reviewChannel: this.getReviewChannelRef(),
      reviewChannelUrl: this.getReviewChannelUrl(),
      sellerContactUrl: this.getSellerContactUrl(),
      sellerContactSecondaryUrl: secondary ? telegramContactUrl(secondary) : null,
      supportContactUrl: this.getSupportContactUrl(),
    };
  }

  getAdminSettings(): AdminSettings {
    const secondary = this.getSecondaryContact();
    return {
      ...this.getPublicShop(),
      sellerContact: this.getSellerContact(),
      sellerContactSecondary: secondary,
      supportContact: this.getSupportContact(),
      reviewChannelId: this.getReviewChannelId(),
    };
  }

  getReviewChannelUrl(): string {
    const ref = this.getReviewChannelRef();
    const username = parseTelegramUsername(ref);
    if (username) return `https://t.me/${username}`;
    if (/^-?\d+$/.test(ref)) return REVIEW_CHANNEL_URL;
    return REVIEW_CHANNEL_URL;
  }
}
