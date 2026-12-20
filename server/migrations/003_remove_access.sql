-- 003_remove_access.sql — удаление программы доступа и её таблиц

DROP TABLE IF EXISTS access_jobs;
DROP TABLE IF EXISTS access_pending;
DROP TABLE IF EXISTS telegram_sessions;

UPDATE settings
SET value = 'Аккаунты Telegram. Выберите товар и напишите продавцу — покупка проходит в личном чате.'
WHERE key = 'welcome_text' AND value LIKE '%проверенной выдачей%';
