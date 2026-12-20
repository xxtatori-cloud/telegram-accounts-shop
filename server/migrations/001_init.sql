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
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  confirmed_at          TEXT,
  confirmed_by          INTEGER,
  rejected_at           TEXT,
  rejected_by           INTEGER,
  review_left           INTEGER NOT NULL DEFAULT 0 CHECK (review_left IN (0, 1)),
  review_id             INTEGER,
  admin_message_id      INTEGER,
  note                  TEXT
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
