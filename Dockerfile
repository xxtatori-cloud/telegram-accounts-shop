# Один образ: API + бот (Node.js 24) и программа доступа (Python + Telethon).
# База — SQLite, файлы лежат на volume. В контейнере оба процесса запускает start.sh.
FROM node:24-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-venv curl procps ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Зависимости Node ставятся по lock-файлу.
COPY package.json package-lock.json ./
COPY shared/package.json shared/package.json
COPY server/package.json server/package.json
COPY miniapp/package.json miniapp/package.json
RUN npm ci

COPY . .

# Сборка shared + server + miniapp и установка Telethon в отдельное окружение.
RUN npm run build \
    && python3 -m venv .venv \
    && .venv/bin/pip install --no-cache-dir -r access/requirements.txt \
    && chmod +x start.sh \
    && mkdir -p data uploads backups

EXPOSE 3000
CMD ["/app/start.sh"]
