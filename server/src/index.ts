import { registerBotHandlers } from './bot.js';
import { buildApp } from './app.js';
import { loadConfig, loadDotenv } from './config.js';
import { errorMessage } from './errors.js';
import { log } from './logger.js';

async function main(): Promise<void> {
  loadDotenv();
  const config = loadConfig();
  const built = await buildApp(config);
  registerBotHandlers(built.ctx);

  await built.app.listen({ port: config.port, host: config.host });
  log.info('Сервер API и Mini App запущен', { port: config.port, database: config.databasePath });
  log.info('Проверка здоровья: /healthz');

  built.startBackground();

  try {
    await built.ctx.messenger.start();
  } catch (err) {
    log.error('Не удалось запустить Telegram-бота. API продолжает работу.', { error: errorMessage(err) });
  }

  let closing = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (closing) return;
    closing = true;
    log.info('Остановка сервера', { signal });
    try {
      await built.close();
    } catch (err) {
      log.error('Ошибка при остановке', { error: errorMessage(err) });
    }
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  log.error('Критическая ошибка запуска', { error: errorMessage(err) });
  process.exit(1);
});
