#!/usr/bin/env bash
set -euo pipefail

backup_dir=${1:-/opt/max-helpdesk-v2/backups}
install -d -m 0750 "$backup_dir"
timestamp=$(date +%Y%m%d_%H%M%S)
output="$backup_dir/max_helpdesk_v2_${timestamp}.sql.gz"

podman exec max-helpdesk-v2-db sh -lc 'pg_dump -h 127.0.0.1 -p 5433 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' | gzip -9 > "$output"
chmod 0600 "$output"
echo "$output"
