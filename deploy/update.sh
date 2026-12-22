#!/usr/bin/env bash
# Runs on the server as root: installs the latest main and restarts. Chats and keys are kept.
set -euo pipefail
export HOME=/root PATH=/opt/node/bin:$PATH
cd /opt/ndr-rescue
git pull -q --ff-only
npm ci --omit=dev --silent
grep -q '^OUTREACH_MAX=' /etc/ndr-rescue.env || echo 'OUTREACH_MAX=60' >> /etc/ndr-rescue.env
systemctl restart ndr-rescue
for _ in $(seq 15); do curl -fsS localhost:3000/healthz && { echo " updated to $(git log -1 --format='%h %s')"; exit 0; }; sleep 1; done
echo "The app did not come back:"; journalctl -u ndr-rescue -n 20 --no-pager; exit 1
