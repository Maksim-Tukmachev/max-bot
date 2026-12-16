# ---------- build: зависимости разработки, генерация Prisma Client, компиляция TS ----------
FROM node:22-bookworm AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY prisma ./prisma
COPY src ./src
RUN npx prisma generate && npx tsc -p tsconfig.build.json

# ---------- prod-deps: только production-зависимости ----------
FROM node:22-bookworm AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --omit=dev && npx prisma generate && npm cache clean --force

# ---------- production: минимальный образ, запуск не от root ----------
FROM node:22-bookworm AS production
ENV NODE_ENV=production
WORKDIR /app
RUN mkdir -p /var/log/helpdesk && chown node:node /var/log/helpdesk
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node prisma ./prisma
COPY --chown=node:node scripts/container-entrypoint.sh ./scripts/container-entrypoint.sh
COPY --chown=node:node package.json ./
USER node
EXPOSE 3000
ENTRYPOINT ["./scripts/container-entrypoint.sh"]
