#!/usr/bin/env bash
# Pull the latest code and restart the bot. Run from the repo: sudo bash deploy/update.sh
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Run this with sudo: sudo bash deploy/update.sh" >&2
  exit 1
fi

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_DIR"

echo "==> Pulling latest code"
sudo -u forumgate git pull --ff-only

echo "==> Updating dependencies"
npm ci --omit=dev --no-audit --no-fund
chown -R forumgate:forumgate "$REPO_DIR"

echo "==> Restarting"
systemctl restart forum-gate
sleep 2
systemctl --no-pager --lines=10 status forum-gate || true
