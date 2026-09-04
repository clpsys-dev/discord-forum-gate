#!/usr/bin/env bash
# Pull the latest code and restart the bot.
#   sudo bash /opt/forum-gate/deploy/update.sh
set -euo pipefail

APP_DIR="/opt/forum-gate"
SERVICE_USER="forumgate"

if [[ $EUID -ne 0 ]]; then
  echo "Run this with sudo: sudo bash $APP_DIR/deploy/update.sh" >&2
  exit 1
fi

if [[ ! -d "$APP_DIR/.git" ]]; then
  echo "$APP_DIR is not a git checkout - run deploy/setup-vm.sh first." >&2
  exit 1
fi

cd "$APP_DIR"

echo "==> Pulling latest code"
sudo -u "$SERVICE_USER" git pull --ff-only

echo "==> Updating dependencies"
npm ci --omit=dev --no-audit --no-fund
chown -R "$SERVICE_USER:$SERVICE_USER" "$APP_DIR"
chmod 600 "$APP_DIR/.env"

echo "==> Restarting"
systemctl restart forum-gate
sleep 3
systemctl --no-pager --lines=10 status forum-gate || true
