#!/usr/bin/env bash
set -euo pipefail

if [[ ${EUID:-$(id -u)} -ne 0 ]]; then
  echo "Run as root" >&2
  exit 1
fi

systemctl disable --now max-helpdesk-app.service max-helpdesk-db.service 2>/dev/null || true
rm -f /etc/systemd/system/max-helpdesk-app.service /etc/systemd/system/max-helpdesk-db.service
systemctl daemon-reload
podman rm -f max-helpdesk-app max-helpdesk-db 2>/dev/null || true

echo "Services removed. Database volume max-helpdesk-pgdata was preserved."
