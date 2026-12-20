import type { AppConfig } from './config.js';
import type { Database } from './db.js';
import type { Messenger } from './messenger.js';
import type { AccessService } from './services/access.js';
import type { OrderService } from './services/orders.js';
import type { ProductService } from './services/products.js';
import type { ReviewService } from './services/reviews.js';
import type { StatsService } from './services/stats.js';
import type { TelegramUserLike } from './services/users.js';
import type { SettingsService } from './settings.js';
import type { UserRow } from './rows.js';

export interface AppContext {
  config: AppConfig;
  db: Database;
  settings: SettingsService;
  products: ProductService;
  orders: OrderService;
  access: AccessService;
  reviews: ReviewService;
  stats: StatsService;
  messenger: Messenger;
  upsertUser: (user: TelegramUserLike) => UserRow;
}
