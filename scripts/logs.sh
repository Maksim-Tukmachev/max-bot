#!/usr/bin/env bash
# Просмотр логов приложения в читаемом виде с фильтрами. Примеры:
#   scripts/logs.sh --level warn --since 2h
#   scripts/logs.sh --user 5 --since 1d
#   scripts/logs.sh --ticket 12
#   scripts/logs.sh --event access.denied --since 7d
#   scripts/logs.sh --grep timeout --tail 50
#   scripts/logs.sh --help
# Работает и при остановленном приложении: запускает одноразовый контейнер, который читает ./logs.
set -euo pipefail
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COLOR=()
[ -t 1 ] && COLOR=(--color)
exec docker compose run --rm --no-deps -T app node dist/src/tools/log-viewer.js ${COLOR[@]+"${COLOR[@]}"} "$@"
