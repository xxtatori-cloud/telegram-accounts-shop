-- 001_init.sql — основная схема магазина

CREATE TABLE IF NOT EXISTS users (
  telegram_id   INTEGER PRIMARY KEY,
  username      TEXT,
  first_name    TEXT,
  last_name     TEXT,
  language_code TEXT,
  photo_url     TEXT,
  created_at    TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id                       INTEGER PRIMARY KEY AUTOINCREMENT,
  title                    TEXT NOT NULL,
  description              TEXT NOT NULL DEFAULT '',
  extra_info               TEXT,
  search_text              TEXT NOT NULL DEFAULT '',
  image_path               TEXT NOT NULL,
  price_rub                INTEGER,
  price_stars              INTEGER,
  payment_methods          TEXT NOT NULL,
  card_number              TEXT,
  stock                    INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  is_available             INTEGER NOT NULL DEFAULT 1 CHECK (is_available IN (0, 1)),
  is_published             INTEGER NOT NULL DEFAULT 1 CHECK (is_published IN (0, 1)),
  is_deleted               INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
  has_premium              INTEGER NOT NULL DEFAULT 0 CHECK (has_premium IN (0, 1)),
  has_spam_block           INTEGER NOT NULL DEFAULT 0 CHECK (has_spam_block IN (0, 1)),
  account_type             TEXT NOT NULL CHECK (account_type IN ('new', 'old')),
  country                  TEXT NOT NULL,
  reg_year                 INTEGER NOT NULL,
  login_phone              TEXT,
  delivery_mode            TEXT NOT NULL DEFAULT 'manual' CHECK (delivery_mode IN ('auto', 'manual')),
  manual_attachment_path   TEXT,
  access_state             TEXT NOT NULL DEFAULT 'empty' CHECK (access_state IN ('empty', 'ready', 'reserved', 'sold')),
  cloud_password_enc       TEXT,
  views_count              INTEGER NOT NULL DEFAULT 0,
  sales_count              INTEGER NOT NULL DEFAULT 0,
  created_by               INTEGER NOT NULL,
  created_at               TEXT NOT NULL,
  updated_at               TEXT NOT NULL,
  deleted_at               TEXT
);

CREATE INDEX IF NOT EXISTS idx_products_catalog
  ON products (is_deleted, is_published, is_available, stock);

CREATE TABLE IF NOT EXISTS orders (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id               INTEGER NOT NULL REFERENCES users (telegram_id),
  product_id            INTEGER NOT NULL REFERENCES products (id),
  product_title_snapshot TEXT NOT NULL,
  price_rub_snapshot    INTEGER,
  price_stars_snapshot  INTEGER,
  payment_method        TEXT NOT NULL CHECK (payment_method IN ('stars', 'card')),
  status                TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected', 'cancelled')),
  delivery_stage        TEXT CHECK (delivery_stage IS NULL OR delivery_stage IN ('awaiting_login', 'delivered', 'delivery_failed')),
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  confirmed_at          TEXT,
  confirmed_by          INTEGER,
  rejected_at           TEXT,
  rejected_by           INTEGER,
  review_left           INTEGER NOT NULL DEFAULT 0 CHECK (review_left IN (0, 1)),
  review_id             INTEGER,
  admin_message_id      INTEGER,
  note                  TEXT,
  code_requests_count   INTEGER NOT NULL DEFAULT 0,
  code_requested_at     TEXT,
  last_code_enc         TEXT,
  last_code_sent_at     TEXT,
  pending_code_enc      TEXT,
  pending_code_at       TEXT,
  delivery_started_at   TEXT,
  delivery_deadline_at  TEXT
);

CREATE INDEX IF NOT EXISTS idx_orders_user ON orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_product ON orders (product_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_one_pending
  ON orders (user_id, product_id) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS order_admin_messages (
  order_id   INTEGER NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  admin_id   INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  PRIMARY KEY (order_id, admin_id)
);

CREATE TABLE IF NOT EXISTS reviews (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id               INTEGER NOT NULL UNIQUE REFERENCES orders (id),
  user_id                INTEGER NOT NULL,
  product_id             INTEGER NOT NULL REFERENCES products (id),
  product_title_snapshot TEXT NOT NULL,
  is_anonymous           INTEGER NOT NULL DEFAULT 0 CHECK (is_anonymous IN (0, 1)),
  username_snapshot      TEXT,
  text                   TEXT NOT NULL,
  channel_message_id     INTEGER,
  posted_to_channel      INTEGER NOT NULL DEFAULT 0 CHECK (posted_to_channel IN (0, 1)),
  status                 TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'failed')),
  error                  TEXT,
  hidden_from_admin      INTEGER NOT NULL DEFAULT 0 CHECK (hidden_from_admin IN (0, 1)),
  created_at             TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS favorites (
  user_id    INTEGER NOT NULL REFERENCES users (telegram_id),
  product_id INTEGER NOT NULL REFERENCES products (id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, product_id)
);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

-- Сохранённые сессии Telegram для автоматической выдачи (шифруются SESSION_KEY).
CREATE TABLE IF NOT EXISTS telegram_sessions (
  product_id      INTEGER PRIMARY KEY REFERENCES products (id) ON DELETE CASCADE,
  order_id        INTEGER,
  phone           TEXT NOT NULL,
  session_enc     TEXT NOT NULL,
  baseline_hashes TEXT NOT NULL DEFAULT '[]',
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

-- Временная сессия между запросом кода и входом администратора.
CREATE TABLE IF NOT EXISTS access_pending (
  product_id          INTEGER PRIMARY KEY REFERENCES products (id) ON DELETE CASCADE,
  pending_session_enc TEXT NOT NULL,
  phone_code_hash     TEXT,
  created_at          TEXT NOT NULL
);

-- Очередь заданий для программы доступа (Python + Telethon).
CREATE TABLE IF NOT EXISTS access_jobs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id   INTEGER NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  type         TEXT NOT NULL CHECK (type IN ('bind_request', 'bind_confirm')),
  payload_enc  TEXT,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'done', 'error')),
  error        TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  processed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_access_jobs_product ON access_jobs (product_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_access_jobs_status ON access_jobs (status, id);
