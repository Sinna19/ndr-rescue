#!/usr/bin/env bash
# Runs on the server as root, called by azure.sh:  setup.sh <hostname>  with the secrets on stdin.
set -euo pipefail
HOST=$1; APP=/opt/ndr-rescue
umask 077; cat > /etc/ndr-rescue.env; umask 022
cat >> /etc/ndr-rescue.env <<EOF
EVAL_HOOKS=1
OUTREACH_MAX=60
PUBLIC_URL=https://$HOST
DB_PATH=/var/lib/ndr-rescue/ndr.db
EOF

export DEBIAN_FRONTEND=noninteractive
apt-get -qq update && apt-get -qq install -y caddy curl xz-utils >/dev/null

case $(uname -m) in aarch64) ARCH=arm64;; *) ARCH=x64;; esac
cd /tmp
DIST=https://nodejs.org/dist/latest-v22.x
curl -fsSLO $DIST/SHASUMS256.txt
FILE=$(grep -o "node-v22[0-9.]*-linux-$ARCH.tar.xz" SHASUMS256.txt | head -1)
curl -fsSLO "$DIST/$FILE"
grep " $FILE\$" SHASUMS256.txt | sha256sum -c --quiet
mkdir -p /opt/node && tar -xJf "$FILE" -C /opt/node --strip-components=1

cd $APP && PATH=/opt/node/bin:$PATH npm ci --omit=dev --silent
id ndr >/dev/null 2>&1 || useradd --system --no-create-home ndr

cat > /etc/systemd/system/ndr-rescue.service <<EOF
[Unit]
Description=NDR Rescue
After=network-online.target
Wants=network-online.target
[Service]
User=ndr
WorkingDirectory=$APP
EnvironmentFile=/etc/ndr-rescue.env
StateDirectory=ndr-rescue
ExecStart=/opt/node/bin/node --disable-warning=ExperimentalWarning src/server.ts
Restart=always
RestartSec=3
[Install]
WantedBy=multi-user.target
EOF
printf '%s {\n\treverse_proxy 127.0.0.1:3000\n}\n' "$HOST" > /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl enable --now ndr-rescue
systemctl restart ndr-rescue caddy
