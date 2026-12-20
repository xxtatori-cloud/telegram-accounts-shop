-- 002_settings.sql — начальные настройки магазина

INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('shop_name', 'Boley Store', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('welcome_text', 'Аккаунты Telegram с проверенной выдачей. Выберите товар и оформите запрос — продавец подтвердит покупку в чате.', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('seller_contact', '', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('seller_contact_secondary', '', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('support_contact', '', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('review_channel', '@otz_boley', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('review_channel_id', '', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('reviews_enabled', '1', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
