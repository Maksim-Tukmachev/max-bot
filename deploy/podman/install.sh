#!/usr/bin/env bash
set -euo pipefail

if [[ ${EUID:-$(id -u)} -ne 0 ]]; then
  echo "Run as root: sudo ./deploy/podman/install.sh" >&2
  exit 1
fi

project_dir=$(cd "$(dirname "$0")/../.." && pwd)
instance=max-helpdesk-v2
install_dir=/opt/$instance
app_service=$instance-app.service
db_service=$instance-db.service
network=$instance-net
volume=$instance-pgdata
image=localhost/$instance:latest

command -v podman >/dev/null || { echo "podman is not installed" >&2; exit 1; }
command -v rsync >/dev/null || { echo "rsync is not installed" >&2; exit 1; }
[[ -f "$project_dir/.env" ]] || { echo "Create and fill $project_dir/.env first" >&2; exit 1; }

token=$(awk -F= '$1=="MAX_BOT_TOKEN"{sub(/^[^=]*=/,""); print; exit}' "$project_dir/.env")
superadmin=$(awk -F= '$1=="SUPERADMIN_MAX_USER_ID"{sub(/^[^=]*=/,""); print; exit}' "$project_dir/.env")
[[ -n "$token" ]] || { echo "MAX_BOT_TOKEN is empty" >&2; exit 1; }
[[ "$superadmin" =~ ^[0-9]+$ ]] || { echo "SUPERADMIN_MAX_USER_ID must be numeric" >&2; exit 1; }

echo "Installing isolated instance: $instance"
echo "Legacy services, containers, files and database will not be changed."
echo "If the legacy bot is still polling with the same MAX_BOT_TOKEN, stop it manually or use another token."

install -d -m 0750 "$install_dir"
install -d -m 0770 -o 1000 -g 1000 "$install_dir/logs"
rsync -a --delete \
  --exclude .git --exclude .env --exclude node_modules --exclude dist --exclude logs/ \
  "$project_dir/" "$install_dir/"
install -m 0600 "$project_dir/.env" "$install_dir/.env"

podman network exists "$network" || podman network create "$network"
podman volume exists "$volume" || podman volume create "$volume"
podman pull docker.io/library/postgres:16-alpine
podman pull docker.io/library/node:22-bookworm-slim
podman build --pull=never --target production -t "$image" "$install_dir"

install -m 0644 "$install_dir/deploy/podman/max-helpdesk-v2-db.service" "/etc/systemd/system/$db_service"
install -m 0644 "$install_dir/deploy/podman/max-helpdesk-v2-app.service" "/etc/systemd/system/$app_service"

systemctl daemon-reload
systemctl enable "$db_service" "$app_service"
systemctl restart "$db_service"
systemctl restart "$app_service"

echo
echo "Deployment of $instance complete. Existing legacy deployment was not changed."
echo "Status:  systemctl status $app_service"
echo "Logs:    journalctl -u $app_service -f"
echo "Health:  curl http://127.0.0.1:3100/health"
