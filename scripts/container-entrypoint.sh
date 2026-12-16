#!/usr/bin/env sh
set -eu

attempt=0
until npx prisma migrate deploy; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 30 ]; then
    echo "PostgreSQL is unavailable after $attempt attempts" >&2
    exit 1
  fi
  echo "PostgreSQL is not ready; retrying migration in 2 seconds ($attempt/30)" >&2
  sleep 2
done

# Seed uses upsert and is safe on every restart.
node dist/prisma/seed.js

exec node dist/src/index.js
