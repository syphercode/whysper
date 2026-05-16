#!/usr/bin/env bash
# SyberChat — local install for Ubuntu
# -------------------------------------------------------------------
# Run from the SyberChat project root (the directory containing
# this script). Idempotent: safe to re-run after a failure.
#
#   chmod +x install.sh
#   ./install.sh
#
# Flags:
#   --no-docker-install   Skip Docker install (assume already present)
#   --no-build            Skip docker compose build (use cached images)
#   --reset               Tear down volumes + containers, then reinstall
#   --bind 0.0.0.0        Bind published ports to all interfaces
#                         (default 127.0.0.1 — local-only)
#   -h | --help           Show this help
#
# Tested on Ubuntu 22.04 / 24.04.
# -------------------------------------------------------------------

set -euo pipefail

# ---- pretty output -------------------------------------------------
if [[ -t 1 ]]; then
  C_RESET='\033[0m'; C_RED='\033[0;31m'; C_GREEN='\033[0;32m'
  C_YELLOW='\033[0;33m'; C_BLUE='\033[0;34m'; C_BOLD='\033[1m'
else
  C_RESET=''; C_RED=''; C_GREEN=''; C_YELLOW=''; C_BLUE=''; C_BOLD=''
fi

log()  { echo -e "${C_BLUE}[syberchat]${C_RESET} $*"; }
ok()   { echo -e "${C_GREEN}[ ok ]${C_RESET} $*"; }
warn() { echo -e "${C_YELLOW}[warn]${C_RESET} $*"; }
die()  { echo -e "${C_RED}[fail]${C_RESET} $*" >&2; exit 1; }

# ---- args ----------------------------------------------------------
SKIP_DOCKER_INSTALL=0
SKIP_BUILD=0
RESET=0
BIND_HOST="127.0.0.1"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-docker-install) SKIP_DOCKER_INSTALL=1 ;;
    --no-build)          SKIP_BUILD=1 ;;
    --reset)             RESET=1 ;;
    --bind)              shift; BIND_HOST="$1" ;;
    -h|--help)
      sed -n '2,20p' "$0"; exit 0 ;;
    *) die "Unknown argument: $1" ;;
  esac
  shift
done

# ---- locate project root ------------------------------------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

[[ -f deploy/docker/docker-compose.yml ]] || \
  die "Run this from the SyberChat project root (deploy/docker/docker-compose.yml not found)."

log "Project root: ${C_BOLD}$SCRIPT_DIR${C_RESET}"

# ---- preflight: OS check ------------------------------------------
if ! grep -qi ubuntu /etc/os-release 2>/dev/null; then
  warn "This installer targets Ubuntu. Detected something else — continuing, but YMMV."
fi

# ---- preflight: not root, but has sudo ----------------------------
if [[ $EUID -eq 0 ]]; then
  warn "Running as root. The docker group step will be skipped."
  SUDO=""
else
  command -v sudo >/dev/null || die "sudo not found and you're not root. Install sudo or re-run as root."
  SUDO="sudo"
fi

# ---- 1. Docker ----------------------------------------------------
install_docker() {
  if command -v docker >/dev/null && docker compose version >/dev/null 2>&1; then
    ok "Docker + compose already installed: $(docker --version)"
    return 0
  fi

  log "Installing Docker Engine + compose plugin via apt…"
  $SUDO apt-get update -qq
  $SUDO apt-get install -y -qq \
    ca-certificates curl gnupg lsb-release

  # Docker's official apt repo
  $SUDO install -m 0755 -d /etc/apt/keyrings
  if [[ ! -f /etc/apt/keyrings/docker.gpg ]]; then
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg \
      | $SUDO gpg --dearmor -o /etc/apt/keyrings/docker.gpg
    $SUDO chmod a+r /etc/apt/keyrings/docker.gpg
  fi

  local codename
  # shellcheck source=/dev/null
  codename="$(. /etc/os-release && echo "${VERSION_CODENAME:-jammy}")"
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] \
    https://download.docker.com/linux/ubuntu $codename stable" \
    | $SUDO tee /etc/apt/sources.list.d/docker.list >/dev/null

  $SUDO apt-get update -qq
  $SUDO apt-get install -y -qq \
    docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

  $SUDO systemctl enable --now docker

  if [[ $EUID -ne 0 ]]; then
    if ! groups "$USER" | grep -q '\bdocker\b'; then
      $SUDO usermod -aG docker "$USER"
      warn "Added $USER to the 'docker' group. You'll need to LOG OUT and BACK IN"
      warn "before docker works without sudo. For this run, we'll use 'sudo docker'."
      DOCKER_PREFIX="$SUDO "
    fi
  fi
  ok "Docker installed: $(docker --version 2>/dev/null || $SUDO docker --version)"
}

# Pick the right docker invocation
DOCKER_PREFIX=""
if command -v docker >/dev/null; then
  if ! docker info >/dev/null 2>&1; then
    if $SUDO docker info >/dev/null 2>&1; then
      DOCKER_PREFIX="$SUDO "
      warn "Docker is installed but requires sudo for this user. Using 'sudo docker'."
    fi
  fi
fi

if [[ $SKIP_DOCKER_INSTALL -eq 0 ]]; then
  install_docker
else
  log "Skipping Docker install (--no-docker-install)"
fi

# shellcheck disable=SC2034  # DOCKER kept for diagnostics / future use
DOCKER="${DOCKER_PREFIX}docker"
COMPOSE="${DOCKER_PREFIX}docker compose"

# ---- 2. tools we'll need ------------------------------------------
for cmd in openssl curl; do
  if ! command -v "$cmd" >/dev/null; then
    log "Installing $cmd…"
    $SUDO apt-get install -y -qq "$cmd"
  fi
done

# ---- 3. reset if requested ----------------------------------------
if [[ $RESET -eq 1 ]]; then
  warn "Reset requested. Tearing down containers + volumes…"
  pushd deploy/docker >/dev/null
  $COMPOSE down -v 2>/dev/null || true
  popd >/dev/null
  ok "Reset complete."
fi

# ---- 4. generate .env if missing ----------------------------------
cd deploy/docker

if [[ ! -f .env ]]; then
  # Safety rail: if the postgres data volume already exists, .env regeneration
  # would create a password mismatch with the on-disk DB. Refuse loudly.
  if $DOCKER volume inspect docker_pgdata >/dev/null 2>&1; then
    die "No .env present but postgres volume 'docker_pgdata' already exists.
       Regenerating .env would create a password mismatch with the existing DB.
       Either:
         - Restore .env from backup, or
         - Run './install.sh --reset' to wipe everything and start over."
  fi

  log "Generating deploy/docker/.env with fresh secrets…"
  cp .env.example .env
  # POSTGRES_PASSWORD must be URL-safe (used inside DATABASE_URL).
  # hex is always URL-safe; 24 bytes = 48 hex chars = ~192 bits entropy.
  POSTGRES_PASSWORD="$(openssl rand -hex 24)"
  # JWT_SECRET and PASSWORD_PEPPER are passed as env, not URL — but use
  # base64url (-A removes newlines, then translate +/ to -_) to avoid any
  # downstream parser surprises.
  JWT_SECRET="$(openssl rand -base64 48 | tr -d '\n' | tr '+/' '-_' | tr -d '=')"
  PASSWORD_PEPPER="$(openssl rand -base64 32 | tr -d '\n' | tr '+/' '-_' | tr -d '=')"

  # portable in-place sed (GNU sed on Ubuntu)
  sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${POSTGRES_PASSWORD}|" .env
  sed -i "s|^JWT_SECRET=.*|JWT_SECRET=${JWT_SECRET}|" .env
  sed -i "s|^PASSWORD_PEPPER=.*|PASSWORD_PEPPER=${PASSWORD_PEPPER}|" .env
  sed -i "s|^PUBLIC_URL=.*|PUBLIC_URL=http://localhost:8080|" .env

  chmod 600 .env
  ok "Wrote .env (mode 600)."
else
  ok ".env already exists — leaving it alone."
fi

# ---- 5. bind override ---------------------------------------------
# By default compose binds to 127.0.0.1. If --bind 0.0.0.0 was passed,
# write an override file so the ports are reachable on the LAN.
OVERRIDE_FILE="docker-compose.override.yml"
if [[ "$BIND_HOST" != "127.0.0.1" ]]; then
  log "Binding published ports to $BIND_HOST (LAN-reachable)."
  cat > "$OVERRIDE_FILE" <<EOF
# Auto-generated by install.sh --bind ${BIND_HOST}
services:
  backend:
    ports: !override
      - "${BIND_HOST}:3001:3001"
  frontend:
    ports: !override
      - "${BIND_HOST}:8080:80"
EOF
  ok "Wrote $OVERRIDE_FILE"
else
  # Remove any old override if present
  [[ -f "$OVERRIDE_FILE" ]] && rm -f "$OVERRIDE_FILE"
fi

# ---- 6. build images ----------------------------------------------
if [[ $SKIP_BUILD -eq 0 ]]; then
  log "Building images (first time ≈ 3–5 min)…"
  $COMPOSE build
  ok "Build complete."
else
  log "Skipping build (--no-build)."
fi

# ---- 7. bring up the stack ----------------------------------------
log "Starting containers…"
$COMPOSE up -d

# ---- 8. wait for postgres healthy ---------------------------------
log "Waiting for postgres to be healthy…"
for i in {1..60}; do
  status=$($COMPOSE ps --format json postgres 2>/dev/null \
            | grep -oE '"Health":"[^"]+"' | head -n1 | cut -d'"' -f4 || true)
  if [[ "$status" == "healthy" ]]; then
    ok "Postgres healthy."
    break
  fi
  if [[ $i -eq 60 ]]; then
    $COMPOSE logs postgres | tail -30
    die "Postgres failed to become healthy in 60s."
  fi
  sleep 1
done

# ---- 9. wait for backend to be reachable --------------------------
log "Waiting for backend to start…"
for i in {1..30}; do
  if $COMPOSE exec -T backend node -e "process.exit(0)" 2>/dev/null; then
    ok "Backend container running."
    break
  fi
  [[ $i -eq 30 ]] && die "Backend container didn't start. Check: $COMPOSE logs backend"
  sleep 1
done

# ---- 10. migrate + seed -------------------------------------------
log "Running database migrations…"
if $COMPOSE exec -T backend npm run migrate 2>&1 | tee /tmp/syberchat-migrate.log; then
  ok "Migrations applied."
else
  warn "Migrations command exited non-zero. Check /tmp/syberchat-migrate.log"
fi

log "Seeding initial data (workspace, admin user, channels)…"
SEED_OUT=$($COMPOSE exec -T backend npm run seed 2>&1 || true)
echo "$SEED_OUT" | grep -v "^npm" | sed 's/^/    /'

if echo "$SEED_OUT" | grep -qi "already seeded\|duplicate\|already exists"; then
  warn "Workspace already seeded — skipping (this is fine on re-runs)."
elif echo "$SEED_OUT" | grep -qi "seed complete\|admin user created\|workspace created"; then
  ok "Seed complete."
else
  warn "Seed output was unexpected. Login may still work — check /tmp/syberchat-seed.log"
  echo "$SEED_OUT" > /tmp/syberchat-seed.log
fi

# ---- 11. final reachability check ---------------------------------
log "Checking frontend is reachable…"
sleep 2
if curl -sf -o /dev/null "http://127.0.0.1:8080/"; then
  ok "Frontend reachable on http://127.0.0.1:8080"
else
  warn "Frontend not yet responding on 8080. Give it 10–20s and retry, or check:"
  warn "  $COMPOSE logs frontend"
fi

# ---- done ---------------------------------------------------------
cat <<EOF

${C_BOLD}${C_GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${C_RESET}
${C_BOLD} SyberChat is running.${C_RESET}

  URL:      ${C_BOLD}http://localhost:8080${C_RESET}
  Login:    ${C_BOLD}brian@syberjet.com${C_RESET}
  Password: ${C_BOLD}ChangeMe!2026${C_RESET}    ${C_YELLOW}← change after first login${C_RESET}

  Useful:
    $COMPOSE ps                       # service status
    $COMPOSE logs -f backend          # tail backend logs
    $COMPOSE logs -f frontend         # tail frontend logs
    $COMPOSE down                     # stop (keeps data)
    $COMPOSE down -v                  # stop + WIPE data
    ./install.sh --reset              # full reset + reinstall

  Things to click first:
    1. Send a message in #general
    2. Open #it-security — see the CONFIDENTIAL banner
    3. Post "My SSN is 123-45-6789" — DLP should flag it
    4. Press Cmd-K (or Ctrl-K) for search
    5. Admin panel → Verify audit chain integrity

${C_BOLD}${C_GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${C_RESET}
EOF
