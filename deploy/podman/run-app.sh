#!/usr/bin/env bash
set -euo pipefail

exec /usr/bin/podman run \
  --name max-helpdesk-v2-app \
  --network container:max-helpdesk-v2-db \
  --env-file /opt/max-helpdesk-v2/.env.app \
  --read-only \
  --tmpfs /tmp:rw,nosuid,nodev,size=128m \
  --cap-drop ALL \
  --security-opt no-new-privileges=true \
  --volume /opt/max-helpdesk-v2/certs/Russian_Trusted_CA.pem:/etc/ssl/extra/Russian_Trusted_CA.pem:ro,Z \
  --volume /opt/max-helpdesk-v2/logs:/var/log/helpdesk:Z \
  --env NODE_EXTRA_CA_CERTS=/etc/ssl/extra/Russian_Trusted_CA.pem \
  --env LOG_DIR=/var/log/helpdesk \
  localhost/max-helpdesk-v2:latest
