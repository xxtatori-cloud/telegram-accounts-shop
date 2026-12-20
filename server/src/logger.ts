type Level = 'info' | 'warn' | 'error' | 'debug';

/** Простой лог без токенов, кодов и лишних персональных данных. */
function write(level: Level, message: string, meta?: Record<string, unknown>): void {
  if (level === 'debug' && process.env.LOG_LEVEL !== 'debug') return;
  const line = `${new Date().toISOString()} [${level.toUpperCase()}] ${message}`;
  const suffix = meta && Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
  if (level === 'error') console.error(line + suffix);
  else if (level === 'warn') console.warn(line + suffix);
  else console.log(line + suffix);
}

export const log = {
  info: (message: string, meta?: Record<string, unknown>) => write('info', message, meta),
  warn: (message: string, meta?: Record<string, unknown>) => write('warn', message, meta),
  error: (message: string, meta?: Record<string, unknown>) => write('error', message, meta),
  debug: (message: string, meta?: Record<string, unknown>) => write('debug', message, meta),
};
