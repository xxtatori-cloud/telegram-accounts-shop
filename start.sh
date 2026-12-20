#!/usr/bin/env bash
# Запуск магазина одной командой: API + бот (Node.js) и программа доступа (Python).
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
if [ -x "$ROOT/.venv/bin/python" ]; then
  PY="$ROOT/.venv/bin/python"
else
  PY="python3"
fi

SERVER_PID=""
WORKER_PID=""

cleanup() {
  trap - INT TERM EXIT
  if [ -n "$WORKER_PID" ]; then
    pkill -P "$WORKER_PID" 2>/dev/null || true
    kill "$WORKER_PID" 2>/dev/null || true
  fi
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

# Программа доступа нужна только при заданных TG_API_ID и TG_API_HASH.
if [ -n "${TG_API_ID:-}" ] && [ -n "${TG_API_HASH:-}" ]; then
  (
    while kill -0 "$SERVER_PID" 2>/dev/null; do
      echo "[start] Запуск программы доступа..."
      "$PY" "$ROOT/access/worker.py" || echo "[start] Программа доступа завершилась. Повторный запуск через 5 секунд..."
      sleep 5
    done
  ) &
  WORKER_PID=$!
else
  echo "[start] TG_API_ID / TG_API_HASH не заданы — программа доступа не запущена. Автовыдача недоступна."
fi

wait "$SERVER_PID"
