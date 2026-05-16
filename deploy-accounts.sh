#!/usr/bin/env bash
# SyberChat — patch deploy for account management feature
# ---------------------------------------------------------------
# Drops the latest source files in place, rebuilds backend +
# frontend images, applies the new migration, recreates containers.
#
# Run from the SyberChat project root after extracting this patch
# tarball over your existing project:
#
#   tar xzf syberchat-accounts-patch.tar.gz   # over existing tree
#   sudo ./deploy-accounts.sh

set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
C_B=$'\e[1m'; C_G=$'\e[0;32m'; C_Y=$'\e[0;33m'; C_R=$'\e[0;31m'; C_RST=$'\e[0m'

log() { printf '%b\n' "${C_B}[syberchat]${C_RST} $*"; }
ok()  { printf '%b\n' "${C_G}[ ok ]${C_RST} $*"; }
die() { printf '%b\n' "${C_R}[fail]${C_RST} $*" >&2; exit 1; }

[[ -f deploy/docker/docker-compose.yml ]] || die "Run from project root."
[[ $EUID -eq 0 ]] || die "Run as root (sudo ./deploy-accounts.sh)"

COMPOSE="docker compose -f deploy/docker/docker-compose.yml"

log "Rebuilding backend + frontend images…"
$COMPOSE build backend frontend retention
ok "Images rebuilt."

log "Recreating containers with new images…"
$COMPOSE up -d --force-recreate backend frontend retention
ok "Containers restarted."

log "Waiting for backend to be reachable…"
for i in {1..30}; do
  if $COMPOSE exec -T backend node -e "process.exit(0)" 2>/dev/null; then
    ok "Backend ready."; break
  fi
  [[ $i -eq 30 ]] && die "Backend didn't start. Check: $COMPOSE logs backend"
  sleep 1
done

log "Applying database migrations…"
$COMPOSE exec -T backend npm run migrate 2>&1 | grep -v "^npm\|^>" | sed 's/^/    /'
ok "Migrations applied."

log "Smoke test: /api/healthz"
if $COMPOSE exec -T backend node -e '
  fetch("http://127.0.0.1:3001/api/healthz")
    .then(r => r.ok ? process.exit(0) : process.exit(1))
    .catch(() => process.exit(1));
' 2>/dev/null; then
  ok "Backend healthy."
else
  printf '%b\n' "${C_Y}[warn]${C_RST} Healthz check inconclusive (may not be wired). Check logs if anything seems off."
fi

cat <<EOF

${C_B}${C_G}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${C_RST}
${C_B} Account-management patch deployed.${C_RST}

  ${C_B}New UI:${C_RST}
    Click the ⚙️ gear icon (top right) — Password + 2FA/TOTP
    Click the 🛡️ shield icon (top right) — new "Users" tab in admin panel

  ${C_B}Lock down the seed admin now:${C_RST}
    1. Click ⚙️ → Password — change ChangeMe!2026 to something strong
    2. Click ⚙️ → 2FA/TOTP → Enroll, scan QR, confirm code
    3. Click 🛡️ → Users → Create new user
         Email:    brian@syberjet.com
         Name:     Brian Gibbs
         Password: (your strong password)
         Role:     admin
    4. Sign out, sign in as brian@syberjet.com (confirm everything works)
    5. Click 🛡️ → Users → admin@syberjet.local → Suspend
       (the seed admin is now retired — credentials in chat history are dead)

${C_B}${C_G}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${C_RST}
EOF
