#!/usr/bin/env bash
# Запуск магазина одной командой: API + бот (Node.js).
# Используется в Docker (CMD) и на обычном сервере / хостинге с systemd.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

# Загружаем переменные из .env, если файл есть.
if [ -f "$ROOT/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$ROOT/.env"
  set +a
fi

# Если проект ещё не собран — собираем.
if [ ! -f "$ROOT/server/dist/index.js" ] || [ ! -f "$ROOT/server/public/index.html" ]; then
  echo "[start] Сборка проекта (npm run build)..."
  npm run build
fi

mkdir -p "$ROOT/data" "$ROOT/backups" "${UPLOAD_DIR:-$ROOT/server/uploads}"

PORT="${PORT:-3000}"

SERVER_PID=""

cleanup() {
  trap - INT TERM EXIT
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
  fi
  wait 2>/dev/null || true
}
trap cleanup INT TERM EXIT

node "$ROOT/server/dist/index.js" &
SERVER_PID=$!

# Ждём, пока API ответит на /healthz (до 60 секунд).
READY=0
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:${PORT}/healthz" >/dev/null 2>&1; then
    READY=1
    break
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "[start] Сервер остановился при запуске." >&2
    wait "$SERVER_PID" || true
    exit 1
  fi
  sleep 1
done
if [ "$READY" != "1" ]; then
  echo "[start] Сервер не ответил на /healthz за 60 секунд." >&2
fi
echo "[start] Сервер API и Mini App запущен на порту ${PORT}."

wait "$SERVER_PID"
