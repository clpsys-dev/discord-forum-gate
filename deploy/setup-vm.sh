#!/usr/bin/env bash
#
# One-shot setup for a fresh Debian GCP e2-micro VM.
# Run from inside the cloned repo:
#
#   sudo bash deploy/setup-vm.sh
#
# Safe to re-run: every step checks before acting.

set -euo pipefail

SERVICE_USER="forumgate"
NODE_MAJOR=22

if [[ $EUID -ne 0 ]]; then
  echo "Run this with sudo: sudo bash deploy/setup-vm.sh" >&2
  exit 1
fi

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
echo "==> Repo directory: $REPO_DIR"

if [[ ! -f "$REPO_DIR/src/index.js" ]]; then
  echo "That does not look like the bot repo (no src/index.js). Aborting." >&2
  exit 1
fi

if [[ ! -f "$REPO_DIR/.env" ]]; then
  echo "" >&2
  echo "No .env found at $REPO_DIR/.env" >&2
  echo "Create it first (copy .env.example and fill in your token/IDs), then re-run." >&2
  exit 1
fi

# --- Install location ------------------------------------------------------
# The service runs as a dedicated system user, which cannot traverse a mode-700
# home directory. Running straight from a clone in /home therefore fails with
# "Failed at step CHDIR ... Permission denied", so the app always gets installed
# under /opt. The clone stays where it is; it is only the source.
APP_DIR="/opt/forum-gate"
if [[ "$REPO_DIR" != "$APP_DIR" ]]; then
  echo "==> Installing app to $APP_DIR"
  mkdir -p "$APP_DIR"
  # An .env already living in APP_DIR is the live one - never clobber it.
  live_env=""
  if [[ -f "$APP_DIR/.env" ]]; then
    live_env="$(mktemp)"
    cp -a "$APP_DIR/.env" "$live_env"
  fi
  cp -a "$REPO_DIR/." "$APP_DIR/"
  if [[ -n "$live_env" ]]; then
    cp -a "$live_env" "$APP_DIR/.env"
    rm -f "$live_env"
  fi
  REPO_DIR="$APP_DIR"
  echo "    (edit $APP_DIR/.env from now on, not the clone)"
fi

echo "==> Installing base packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl ca-certificates gnupg git >/dev/null

# --- Node -------------------------------------------------------------------
current_major=0
if command -v node >/dev/null 2>&1; then
  current_major="$(node -p 'process.versions.node.split(".")[0]')"
fi

if [[ "$current_major" -lt 18 ]]; then
  echo "==> Installing Node.js $NODE_MAJOR"
  mkdir -p /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key |
    gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg --yes
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_MAJOR}.x nodistro main" \
    >/etc/apt/sources.list.d/nodesource.list
  apt-get update -qq
  apt-get install -y -qq nodejs >/dev/null
else
  echo "==> Node $(node -v) already present, keeping it"
fi

# --- Swap -------------------------------------------------------------------
# e2-micro has 1 GB of RAM. The bot idles well under that, but a little swap
# keeps an apt upgrade or an npm install from OOM-killing the service.
if ! swapon --show | grep -q '/swapfile'; then
  echo "==> Adding a 1 GB swap file"
  fallocate -l 1G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
else
  echo "==> Swap already configured"
fi

# --- Service user -----------------------------------------------------------
if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
  echo "==> Creating service user $SERVICE_USER"
  useradd --system --shell /usr/sbin/nologin --no-create-home "$SERVICE_USER"
else
  echo "==> Service user $SERVICE_USER already exists"
fi

# --- Dependencies -----------------------------------------------------------
echo "==> Installing npm dependencies"
cd "$REPO_DIR"
if [[ -f package-lock.json ]]; then
  npm ci --omit=dev --no-audit --no-fund
else
  npm install --omit=dev --no-audit --no-fund
fi

mkdir -p "$REPO_DIR/data"
chown -R "$SERVICE_USER:$SERVICE_USER" "$REPO_DIR"
# The token lives in .env - keep it readable only by the service user.
chmod 600 "$REPO_DIR/.env"

# --- systemd ----------------------------------------------------------------
echo "==> Installing systemd service"
sed -e "s|__DIR__|$REPO_DIR|g" -e "s|__USER__|$SERVICE_USER|g" \
  "$REPO_DIR/deploy/forum-gate.service" >/etc/systemd/system/forum-gate.service

systemctl daemon-reload
systemctl enable forum-gate >/dev/null
systemctl restart forum-gate

sleep 3
echo ""
systemctl --no-pager --lines=15 status forum-gate || true
echo ""
echo "Done. Useful commands:"
echo "  sudo systemctl status forum-gate     # is it running"
echo "  sudo journalctl -u forum-gate -f     # live logs"
echo "  sudo systemctl restart forum-gate    # after editing .env"
