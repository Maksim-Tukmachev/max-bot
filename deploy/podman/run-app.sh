#!/usr/bin/env bash
set -euo pipefail

db_container=max-helpdesk-v2-db
db_ip=$(/usr/bin/podman inspect \
  --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' \
  "$db_container")

if [[ ! "$db_ip" =~ ^[0-9a-fA-F:.]+$ ]]; then
  echo "Cannot determine IP address of $db_container" >&2
  exit 1
fi

exec /usr/bin/podman run \
  --name max-helpdesk-v2-app \
  --network max-helpdesk-v2-net \
  --add-host "db:$db_ip" \
  --env-file /opt/max-helpdesk-v2/.env \
  --read-only \
  --tmpfs /tmp:rw,nosuid,nodev,size=128m \
  --cap-drop ALL \
  --security-opt no-new-privileges=true \
  --publish 127.0.0.1:3100:3000 \
  --volume /opt/max-helpdesk-v2/certs/Russian_Trusted_CA.pem:/etc/ssl/extra/Russian_Trusted_CA.pem:ro,Z \
  --volume /opt/max-helpdesk-v2/logs:/var/log/helpdesk:Z \
  --env NODE_EXTRA_CA_CERTS=/etc/ssl/extra/Russian_Trusted_CA.pem \
  --env LOG_DIR=/var/log/helpdesk \
  localhost/max-helpdesk-v2:latest
