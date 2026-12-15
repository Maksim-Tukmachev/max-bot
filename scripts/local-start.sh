#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ ! -f .env ]]; then
  echo "Файл .env не найден. Скопируйте .env.example в .env и заполните обязательные поля." >&2
  exit 1
fi

set -a
source .env
set +a

export DATABASE_URL="${DATABASE_URL/@db:/@127.0.0.1:}"
export PORT="${LOCAL_PORT:-3001}"
export NODE_EXTRA_CA_CERTS="$PWD/certs/Russian_Trusted_CA.pem"

docker compose -f docker-compose.yml -f docker-compose.local.yml up -d db
npx prisma migrate deploy
npx tsx prisma/seed.ts
npm run build

echo "Бот запускается локально на порту $PORT. Остановка: Ctrl+C"
exec node dist/src/index.js
