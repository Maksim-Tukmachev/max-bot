# ---------- build: зависимости разработки, генерация Prisma Client, компиляция TS ----------
FROM node:22-bookworm AS build
ENV npm_config_audit=false \
    npm_config_fund=false \
    npm_config_fetch_retries=5 \
    npm_config_fetch_retry_mintimeout=2000 \
    npm_config_fetch_retry_maxtimeout=30000 \
    npm_config_fetch_timeout=120000
WORKDIR /app
COPY package.json package-lock.json ./
RUN for attempt in 1 2 3 4; do \
      echo "npm ci attempt ${attempt}/4"; \
      npm ci && exit 0; \
      rm -rf node_modules /root/.npm/_cacache; \
      sleep $((attempt * 5)); \
    done; \
    exit 1
COPY tsconfig.json tsconfig.build.json ./
COPY prisma ./prisma
COPY src ./src
RUN npx prisma generate && npx tsc -p tsconfig.build.json

# ---------- production: runtime-образ, запуск не от root ----------
FROM node:22-bookworm AS production
ENV NODE_ENV=production
WORKDIR /app
RUN mkdir -p /var/log/helpdesk && chown node:node /var/log/helpdesk
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node prisma ./prisma
COPY --chown=node:node scripts/container-entrypoint.sh ./scripts/container-entrypoint.sh
COPY --chown=node:node package.json ./
RUN chmod 0755 ./scripts/container-entrypoint.sh
USER node
EXPOSE 3000
ENTRYPOINT ["/bin/sh", "./scripts/container-entrypoint.sh"]
