#!/usr/bin/env bash
set -euo pipefail

if [[ ${EUID:-$(id -u)} -ne 0 ]]; then
  echo "Run as root: sudo ./deploy/podman/install.sh" >&2
  exit 1
fi

project_dir=$(cd "$(dirname "$0")/../.." && pwd)
install_dir=/opt/max-helpdesk

command -v podman >/dev/null || { echo "podman is not installed" >&2; exit 1; }
command -v rsync >/dev/null || { echo "rsync is not installed" >&2; exit 1; }
[[ -f "$project_dir/.env" ]] || { echo "Create and fill $project_dir/.env first" >&2; exit 1; }

token=$(awk -F= '$1=="MAX_BOT_TOKEN"{sub(/^[^=]*=/,""); print; exit}' "$project_dir/.env")
superadmin=$(awk -F= '$1=="SUPERADMIN_MAX_USER_ID"{sub(/^[^=]*=/,""); print; exit}' "$project_dir/.env")
[[ -n "$token" ]] || { echo "MAX_BOT_TOKEN is empty" >&2; exit 1; }
[[ "$superadmin" =~ ^[0-9]+$ ]] || { echo "SUPERADMIN_MAX_USER_ID must be numeric" >&2; exit 1; }

install -d -m 0750 "$install_dir"
install -d -m 0770 -o 1000 -g 1000 "$install_dir/logs"
rsync -a --delete \
  --exclude .git --exclude .env --exclude node_modules --exclude dist --exclude logs/ \
  "$project_dir/" "$install_dir/"
install -m 0600 "$project_dir/.env" "$install_dir/.env"

podman network exists max-helpdesk-net || podman network create max-helpdesk-net
podman volume exists max-helpdesk-pgdata || podman volume create max-helpdesk-pgdata
podman pull docker.io/library/postgres:16-alpine
podman pull docker.io/library/node:22-bookworm-slim
podman build --pull=never --target production -t localhost/max-helpdesk:latest "$install_dir"

install -m 0644 "$install_dir/deploy/podman/max-helpdesk-db.service" /etc/systemd/system/max-helpdesk-db.service
install -m 0644 "$install_dir/deploy/podman/max-helpdesk-app.service" /etc/systemd/system/max-helpdesk-app.service

systemctl daemon-reload
systemctl enable max-helpdesk-db.service max-helpdesk-app.service
systemctl restart max-helpdesk-db.service
systemctl restart max-helpdesk-app.service

echo
echo "Deployment complete."
echo "Status:  systemctl status max-helpdesk-app.service"
echo "Logs:    journalctl -u max-helpdesk-app.service -f"
echo "Health:  curl http://127.0.0.1:3000/health"
