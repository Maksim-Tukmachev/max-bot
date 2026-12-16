#!/usr/bin/env bash
set -euo pipefail

if [[ ${EUID:-$(id -u)} -ne 0 ]]; then
  echo "Run as root" >&2
  exit 1
fi

systemctl disable --now max-helpdesk-v2-app.service max-helpdesk-v2-db.service 2>/dev/null || true
rm -f /etc/systemd/system/max-helpdesk-v2-app.service /etc/systemd/system/max-helpdesk-v2-db.service
systemctl daemon-reload
podman rm -f max-helpdesk-v2-app max-helpdesk-v2-db 2>/dev/null || true

echo "V2 services removed. Database volume max-helpdesk-v2-pgdata was preserved. Legacy deployment was not changed."
