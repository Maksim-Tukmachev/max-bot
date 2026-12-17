#!/usr/bin/env bash
set -euo pipefail

current_step="initialization"
trap 'rc=$?; echo >&2; echo "Deployment failed during: $current_step (line $LINENO, exit $rc)" >&2; echo "Legacy deployment was not changed." >&2; exit "$rc"' ERR

if [[ ${EUID:-$(id -u)} -ne 0 ]]; then
  echo "Run as root: sudo ./deploy/podman/install.sh" >&2
  exit 1
fi

project_dir=$(cd "$(dirname "$0")/../.." && pwd)
instance=max-helpdesk-v2
install_dir=/opt/$instance
app_service=$instance-app.service
db_service=$instance-db.service
volume=$instance-pgdata
image=localhost/$instance:latest

command -v podman >/dev/null || { echo "podman is not installed" >&2; exit 1; }
command -v rsync >/dev/null || { echo "rsync is not installed" >&2; exit 1; }
command -v curl >/dev/null || { echo "curl is not installed" >&2; exit 1; }
command -v ss >/dev/null || { echo "ss (iproute) is not installed" >&2; exit 1; }
[[ -f "$project_dir/.env" ]] || { echo "Create and fill $project_dir/.env first" >&2; exit 1; }

current_step="[1/6] validating configuration"
echo "$current_step"
token=$(awk -F= '$1=="MAX_BOT_TOKEN"{sub(/^[^=]*=/,""); print; exit}' "$project_dir/.env")
superadmin=$(awk -F= '$1=="SUPERADMIN_MAX_USER_ID"{sub(/^[^=]*=/,""); print; exit}' "$project_dir/.env")
[[ -n "$token" ]] || { echo "MAX_BOT_TOKEN is empty" >&2; exit 1; }
[[ "$superadmin" =~ ^[0-9]+$ ]] || { echo "SUPERADMIN_MAX_USER_ID must be numeric" >&2; exit 1; }

echo "Installing isolated instance: $instance"
echo "Legacy services, containers, files and database will not be changed."
echo "If the legacy bot is still polling with the same MAX_BOT_TOKEN, stop it manually or use another token."

current_step="[2/6] copying V2 application files"
echo "$current_step"
install -d -m 0750 "$install_dir"
install -d -m 0770 -o 1000 -g 1000 "$install_dir/logs"
rsync -a --delete \
  --exclude .git --exclude .env --exclude node_modules --exclude dist --exclude logs/ \
  "$project_dir/" "$install_dir/"
install -m 0600 "$project_dir/.env" "$install_dir/.env"
if ! grep -q '@db:5432' "$install_dir/.env"; then
  echo "DATABASE_URL must contain @db:5432" >&2
  exit 1
fi
if ! grep -q '^PORT=' "$install_dir/.env"; then
  echo "PORT must be configured in .env" >&2
  exit 1
fi
sed \
  -e 's/@db:5432/@127.0.0.1:5433/' \
  -e 's/^PORT=.*/PORT=3100/' \
  "$install_dir/.env" > "$install_dir/.env.app"
chmod 0600 "$install_dir/.env.app"
chmod 0755 "$install_dir/deploy/podman/run-app.sh"

current_step="[3/6] preparing isolated Podman storage"
echo "$current_step"
podman volume exists "$volume" || podman volume create "$volume"
podman pull docker.io/library/postgres:16-alpine
podman pull docker.io/library/node:22-bookworm

current_step="[4/6] building application image"
echo "$current_step"
echo "Build uses the host network so npm can use the server DNS and proxy settings."
podman build --network=host --pull=never --target production -t "$image" "$install_dir"

current_step="[5/6] installing V2 systemd services"
echo "$current_step"
install -m 0644 "$install_dir/deploy/podman/max-helpdesk-v2-db.service" "/etc/systemd/system/$db_service"
install -m 0644 "$install_dir/deploy/podman/max-helpdesk-v2-app.service" "/etc/systemd/system/$app_service"

systemctl daemon-reload
systemctl enable "$db_service" "$app_service"

current_step="[6/6] starting V2 database and bot"
echo "$current_step"
if ! curl --silent --show-error --output /dev/null --connect-timeout 15 --max-time 20 https://platform-api2.max.ru; then
  echo "The server cannot connect to MAX API at platform-api2.max.ru:443." >&2
  echo "Allow outbound TCP/443 to MAX API in the server or perimeter firewall." >&2
  false
fi
systemctl stop "$app_service" 2>/dev/null || true
systemctl stop "$db_service" 2>/dev/null || true

for port in 5433 3100; do
  if ss -H -ltn | awk '{print $4}' | grep -Eq "(^|:)$port$"; then
    echo "TCP port $port is already occupied by another process:" >&2
    ss -ltnp | grep -E "(^|:)$port([[:space:]]|$)" >&2 || true
    echo "Stop the manually started V2 process or change its port before deployment." >&2
    false
  fi
done

systemctl start "$db_service"

db_healthy=false
for ((attempt = 1; attempt <= 60; attempt++)); do
  if podman healthcheck run max-helpdesk-v2-db >/dev/null 2>&1; then
    db_healthy=true
    break
  fi
  sleep 2
done

if [[ "$db_healthy" != true ]]; then
  echo "V2 PostgreSQL did not become healthy. Recent database logs:" >&2
  journalctl -u "$db_service" -n 80 --no-pager >&2 || true
  false
fi

systemctl restart "$app_service"

healthy=false
for ((attempt = 1; attempt <= 60; attempt++)); do
  if curl --fail --silent --max-time 3 http://127.0.0.1:3100/health >/dev/null 2>&1; then
    healthy=true
    break
  fi
  sleep 2
done

if [[ "$healthy" != true ]]; then
  echo "V2 bot did not become healthy. Recent service logs:" >&2
  journalctl -u "$app_service" -n 80 --no-pager >&2 || true
  false
fi

echo
echo "Deployment of $instance complete. Existing legacy deployment was not changed."
echo "Status:  systemctl status $app_service"
echo "Logs:    journalctl -u $app_service -f"
echo "Health:  curl http://127.0.0.1:3100/health"
