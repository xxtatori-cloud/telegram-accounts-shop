# Один образ: API + бот + Mini App (Node.js 24).
# База — SQLite, файлы лежат на volume. В контейнере процесс запускает start.sh.
FROM node:24-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Зависимости Node ставятся по lock-файлу.
COPY package.json package-lock.json ./
COPY shared/package.json shared/package.json
COPY server/package.json server/package.json
COPY miniapp/package.json miniapp/package.json
RUN npm ci

COPY . .

# Сборка shared + server + miniapp.
RUN npm run build \
    && chmod +x start.sh \
    && mkdir -p data uploads backups

EXPOSE 3000
CMD ["/app/start.sh"]
