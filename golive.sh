#!/usr/bin/env bash
# SyberChat — production cutover
# -------------------------------------------------------------------
# Promotes a locally-running SyberChat to public HTTPS on uchat.syberjet.com.
#
# Prerequisites (checked at start):
#   1. install.sh has been run successfully (stack is running locally)
#   2. DNS A record uchat.syberjet.com -> this server's public IP
#   3. Ports 80 and 443 are free
#   4. You can run sudo
#
# Run from the SyberChat project root:
#   chmod +x golive.sh
#   sudo ./golive.sh
#
# Flags:
#   --domain DOMAIN    Override domain (default: uchat.syberjet.com)
#   --email EMAIL      Override Let's Encrypt contact email
#                      (default: brian@syberjet.com)
#   --staging          Use Let's Encrypt staging (untrusted cert, for testing)
#   --skip-firewall    Skip UFW config
#   --skip-fail2ban    Skip fail2ban install
#   --dry-run          Show what would happen, change nothing
#   -h | --help        Show this help
# -------------------------------------------------------------------

set -euo pipefail

# ---- pretty output -------------------------------------------------
if [[ -t 1 ]]; then
  C_RESET=$'\e[0m'; C_RED=$'\e[0;31m'; C_GREEN=$'\e[0;32m'
  C_YELLOW=$'\e[0;33m'; C_BLUE=$'\e[0;34m'; C_BOLD=$'\e[1m'
else
  C_RESET=''; C_RED=''; C_GREEN=''; C_YELLOW=''; C_BLUE=''; C_BOLD=''
fi
log()  { printf '%b\n' "${C_BLUE}[syberchat]${C_RESET} $*"; }
ok()   { printf '%b\n' "${C_GREEN}[ ok ]${C_RESET} $*"; }
warn() { printf '%b\n' "${C_YELLOW}[warn]${C_RESET} $*"; }
die()  { printf '%b\n' "${C_RED}[fail]${C_RESET} $*" >&2; exit 1; }

# ---- args ----------------------------------------------------------
DOMAIN="uchat.syberjet.com"
LE_EMAIL="brian@syberjet.com"
STAGING=0
SKIP_FIREWALL=0
SKIP_FAIL2BAN=0
DRY_RUN=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) shift; DOMAIN="$1" ;;
    --email)  shift; LE_EMAIL="$1" ;;
    --staging)       STAGING=1 ;;
    --skip-firewall) SKIP_FIREWALL=1 ;;
    --skip-fail2ban) SKIP_FAIL2BAN=1 ;;
    --dry-run)       DRY_RUN=1 ;;
    -h|--help) sed -n '2,30p' "$0"; exit 0 ;;
    *) die "Unknown argument: $1" ;;
  esac
  shift
done

# ---- preflight: must be root --------------------------------------
if [[ $EUID -ne 0 ]]; then
  die "Run as root: sudo $0 $*"
fi

# Run a command, or echo it under --dry-run
run() {
  if [[ $DRY_RUN -eq 1 ]]; then
    printf '  %b+%b %s\n' "$C_YELLOW" "$C_RESET" "$*"
  else
    "$@"
  fi
}

# ---- locate project root ------------------------------------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"
[[ -f deploy/docker/docker-compose.yml ]] || \
  die "Run this from the SyberChat project root."

# Resolve the non-root user for ownership of generated files
INVOKER="${SUDO_USER:-$USER}"
if ! id "$INVOKER" >/dev/null 2>&1; then
  warn "Couldn't resolve invoker user. Falling back to 'ubuntu'."
  INVOKER="ubuntu"
fi

log "Domain:          ${C_BOLD}$DOMAIN${C_RESET}"
log "Cert email:      $LE_EMAIL"
log "Project root:    $SCRIPT_DIR"
log "Invoker user:    $INVOKER"
[[ $STAGING -eq 1 ]] && warn "Using Let's Encrypt STAGING (cert will be untrusted)."
[[ $DRY_RUN -eq 1 ]] && warn "DRY RUN: no changes will be made."
echo

# ---- preflight: docker stack healthy ------------------------------
log "Checking SyberChat stack is running locally…"
if ! docker compose -f deploy/docker/docker-compose.yml ps --status running 2>/dev/null \
      | grep -q syberchat-backend; then
  die "Backend container is not running. Run ./install.sh first."
fi
ok "Stack is up."

# ---- preflight: DNS resolves to us --------------------------------
log "Resolving $DOMAIN…"
DOMAIN_IP=$(getent ahostsv4 "$DOMAIN" | awk '{print $1; exit}' || true)
if [[ -z "$DOMAIN_IP" ]]; then
  die "$DOMAIN does not resolve. Add the A record first, then re-run."
fi

# Try to detect this server's public IP. ip.me is dead-simple and CDN-fast.
PUBLIC_IP=$(curl -fsS -4 --max-time 5 https://api.ipify.org 2>/dev/null \
            || curl -fsS -4 --max-time 5 https://ifconfig.me 2>/dev/null \
            || echo "")
if [[ -z "$PUBLIC_IP" ]]; then
  warn "Couldn't auto-detect public IP. DNS says $DOMAIN -> $DOMAIN_IP. Trusting DNS."
else
  log "DNS says $DOMAIN -> $DOMAIN_IP ; this server's public IP -> $PUBLIC_IP"
  if [[ "$DOMAIN_IP" != "$PUBLIC_IP" ]]; then
    warn "DNS A record points to $DOMAIN_IP but this server appears to be $PUBLIC_IP."
    warn "If you're behind a NAT/load-balancer that's fine. Otherwise, certbot will fail."
    read -r -p "Continue anyway? [y/N] " yn
    [[ "$yn" =~ ^[Yy]$ ]] || die "Aborted."
  else
    ok "DNS points here."
  fi
fi

# ---- preflight: ports 80/443 free ---------------------------------
log "Checking ports 80 and 443 are free…"
for port in 80 443; do
  if ss -ltn "sport = :$port" | tail -n +2 | grep -q ":$port"; then
    # If it's nginx already (e.g. re-running), that's fine
    if ss -ltnp "sport = :$port" 2>/dev/null | grep -q nginx; then
      ok "Port $port is held by nginx already (OK)."
    else
      die "Port $port is in use by something other than nginx. Free it and re-run."
    fi
  fi
done

# ---- 1. Install nginx + certbot -----------------------------------
log "Installing nginx + certbot…"
run apt-get update -qq
run apt-get install -y -qq nginx certbot python3-certbot-nginx ufw
ok "Packages installed."

# ---- 2. Rebind docker stack to 127.0.0.1 only ---------------------
# install.sh defaults to 127.0.0.1, so usually we're already fine.
# But if anyone ran `--bind 0.0.0.0`, slam it back to localhost so nginx is
# the only path in.
OVERRIDE="deploy/docker/docker-compose.override.yml"
if [[ -f "$OVERRIDE" ]] && grep -qE '\b0\.0\.0\.0\b' "$OVERRIDE"; then
  warn "Found 0.0.0.0 binding in $OVERRIDE — rewriting to 127.0.0.1."
  run rm -f "$OVERRIDE"
fi

# ---- 3. Generate stage-1 nginx vhost (HTTP-only, for ACME) --------
# We can't write the HTTPS server block before the cert exists.
WEBROOT="/var/www/letsencrypt"
VHOST_AVAIL="/etc/nginx/sites-available/$DOMAIN"
VHOST_ENAB="/etc/nginx/sites-enabled/$DOMAIN"

log "Writing stage-1 (HTTP-only) vhost for ACME challenge…"
run mkdir -p "$WEBROOT/.well-known/acme-challenge"
run chown -R www-data:www-data "$WEBROOT"

if [[ $DRY_RUN -eq 0 ]]; then
  cat > "$VHOST_AVAIL" <<EOF
# Stage 1: HTTP-only for Let's Encrypt http-01 challenge.
# Will be replaced with the full HTTPS vhost after cert issuance.
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;

    location /.well-known/acme-challenge/ {
        root $WEBROOT;
    }

    location / {
        return 503 "SyberChat is provisioning TLS — try again in a moment.\n";
        add_header Content-Type text/plain;
    }
}
EOF
fi

# Disable the default site if present
[[ -L /etc/nginx/sites-enabled/default ]] && run rm -f /etc/nginx/sites-enabled/default
run ln -sf "$VHOST_AVAIL" "$VHOST_ENAB"

log "Validating nginx config…"
run nginx -t
run systemctl enable --now nginx
run systemctl reload nginx
ok "nginx serving on :80."

# ---- 4. Issue Let's Encrypt cert ----------------------------------
CERT_PATH="/etc/letsencrypt/live/$DOMAIN/fullchain.pem"
STAGING_FLAG=()
[[ $STAGING -eq 1 ]] && STAGING_FLAG=(--staging)

if [[ -f "$CERT_PATH" ]]; then
  ok "Cert already exists at $CERT_PATH — skipping issuance."
else
  log "Requesting Let's Encrypt cert for $DOMAIN…"
  run certbot certonly \
    --webroot -w "$WEBROOT" \
    -d "$DOMAIN" \
    --email "$LE_EMAIL" \
    --agree-tos --non-interactive --no-eff-email \
    "${STAGING_FLAG[@]}"
  [[ $DRY_RUN -eq 0 && ! -f "$CERT_PATH" ]] && die "Cert issuance reported success but $CERT_PATH is missing."
  ok "Cert issued."
fi

# certbot's systemd timer handles auto-renewal. Confirm it's enabled.
if systemctl list-unit-files | grep -q '^certbot.timer'; then
  run systemctl enable --now certbot.timer
  ok "Certbot auto-renewal timer enabled."
fi

# ---- 5. Stage-2 vhost: full HTTPS ---------------------------------
log "Writing stage-2 (HTTPS) vhost…"
if [[ $DRY_RUN -eq 0 ]]; then
  cat > "$VHOST_AVAIL" <<EOF
# SyberChat — production vhost for $DOMAIN
# Managed by golive.sh — re-run that script to regenerate.
#
# Upstreams: backend on 127.0.0.1:3001, frontend on 127.0.0.1:8080
# WebSockets: /socket.io with Upgrade header

upstream syberchat_backend  { server 127.0.0.1:3001; keepalive 64; }
upstream syberchat_frontend { server 127.0.0.1:8080; keepalive 16; }

# Rate limit zones at the edge (separate from backend's own limits)
limit_req_zone \$binary_remote_addr zone=sc_api:10m  rate=20r/s;
limit_req_zone \$binary_remote_addr zone=sc_auth:10m rate=5r/s;

# Real client IP if you ever sit behind another proxy (Cloudflare etc.)
# set_real_ip_from 173.245.48.0/20;
# real_ip_header X-Forwarded-For;

# HTTP -> HTTPS, plus keep ACME alive
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;

    location /.well-known/acme-challenge/ {
        root $WEBROOT;
    }

    location / {
        return 301 https://\$host\$request_uri;
    }
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name $DOMAIN;

    # ---- TLS ------------------------------------------------------
    ssl_certificate     /etc/letsencrypt/live/$DOMAIN/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers ECDHE+AESGCM:ECDHE+CHACHA20:DHE+AESGCM:!aNULL:!MD5:!DSS;
    ssl_prefer_server_ciphers on;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 1d;
    ssl_session_tickets off;
    ssl_stapling on;
    ssl_stapling_verify on;

    # ---- security headers ----------------------------------------
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
    add_header X-Frame-Options          "DENY" always;
    add_header X-Content-Type-Options   "nosniff" always;
    add_header Referrer-Policy          "strict-origin-when-cross-origin" always;
    add_header Permissions-Policy       "geolocation=(), microphone=(self), camera=(self)" always;
    # CSP intentionally permissive for the SPA + LiveKit. Tighten later.
    add_header Content-Security-Policy  "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self' 'unsafe-inline' 'unsafe-eval'; connect-src 'self' wss: https:; media-src 'self' blob:; frame-ancestors 'none'" always;

    # File uploads up to 50 MB
    client_max_body_size 50M;
    client_body_timeout 60s;

    # ---- proxy: auth (tight rate limit) --------------------------
    location /api/auth/ {
        limit_req zone=sc_auth burst=10 nodelay;
        proxy_pass http://syberchat_backend;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 60s;
    }

    # ---- proxy: general API --------------------------------------
    location /api/ {
        limit_req zone=sc_api burst=50 nodelay;
        proxy_pass http://syberchat_backend;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 90s;
    }

    # ---- proxy: Socket.IO ----------------------------------------
    location /socket.io/ {
        proxy_pass http://syberchat_backend;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout  86400s;
        proxy_send_timeout  86400s;
    }

    # ---- frontend SPA --------------------------------------------
    location / {
        proxy_pass http://syberchat_frontend;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF
fi

log "Validating nginx config…"
run nginx -t
run systemctl reload nginx
ok "nginx serving HTTPS on :443."

# ---- 6. Update backend .env for production ------------------------
ENV_FILE="deploy/docker/.env"
log "Updating $ENV_FILE for production…"

set_env() {
  local key="$1" val="$2"
  if [[ $DRY_RUN -eq 1 ]]; then
    printf '  %b+%b set %s=%s\n' "$C_YELLOW" "$C_RESET" "$key" "$val"
    return
  fi
  if grep -qE "^${key}=" "$ENV_FILE"; then
    sed -i "s|^${key}=.*|${key}=${val}|" "$ENV_FILE"
  else
    echo "${key}=${val}" >> "$ENV_FILE"
  fi
}

set_env PUBLIC_URL          "https://$DOMAIN"
set_env COOKIE_SECURE       "true"
set_env COOKIE_DOMAIN       "$DOMAIN"
set_env CORS_ORIGIN         "https://$DOMAIN"
set_env TRUST_PROXY         "true"
set_env NODE_ENV            "production"

ok ".env updated."

# ---- 7. Restart backend so new env is read ------------------------
log "Restarting backend container so it picks up new env…"
run docker compose -f deploy/docker/docker-compose.yml up -d --force-recreate backend
ok "Backend restarted."

# ---- 8. Firewall (UFW) --------------------------------------------
if [[ $SKIP_FIREWALL -eq 0 ]]; then
  log "Configuring UFW (allow 22, 80, 443; deny everything else inbound)…"
  run ufw --force reset >/dev/null
  run ufw default deny incoming
  run ufw default allow outgoing
  run ufw allow OpenSSH
  run ufw allow 80/tcp
  run ufw allow 443/tcp
  run ufw --force enable
  ok "UFW active. Rules: $(ufw status numbered 2>/dev/null | wc -l) lines."
else
  warn "Skipping UFW (--skip-firewall)."
fi

# ---- 9. fail2ban ---------------------------------------------------
if [[ $SKIP_FAIL2BAN -eq 0 ]]; then
  log "Installing fail2ban with nginx-auth jail…"
  run apt-get install -y -qq fail2ban
  if [[ $DRY_RUN -eq 0 ]]; then
    cat > /etc/fail2ban/jail.d/syberchat.conf <<'EOF'
# SyberChat — fail2ban jails
# Detects brute-force on /api/auth/login (returns 401) and excessive 429s.

[syberchat-auth]
enabled  = true
filter   = syberchat-auth
port     = http,https
logpath  = /var/log/nginx/access.log
maxretry = 10
findtime = 600
bantime  = 3600

[nginx-limit-req]
enabled  = true
port     = http,https
filter   = nginx-limit-req
logpath  = /var/log/nginx/error.log
maxretry = 20
findtime = 600
bantime  = 3600
EOF

    cat > /etc/fail2ban/filter.d/syberchat-auth.conf <<'EOF'
# fail2ban filter — match 401 responses to /api/auth/login
[Definition]
failregex = ^<HOST> .* "POST /api/auth/login HTTP/[0-9.]+" 401
ignoreregex =
EOF
  fi
  run systemctl enable --now fail2ban
  run systemctl reload fail2ban || run systemctl restart fail2ban
  ok "fail2ban active."
else
  warn "Skipping fail2ban (--skip-fail2ban)."
fi

# ---- 10. final smoke test -----------------------------------------
log "Smoke-testing https://$DOMAIN/ …"
sleep 2
HTTP_CODE=$(curl -fsS -o /dev/null -w "%{http_code}" "https://$DOMAIN/" \
              --max-time 10 \
              ${STAGING:+-k} 2>/dev/null || echo "000")
case "$HTTP_CODE" in
  200|301|302|304) ok "Got HTTP $HTTP_CODE from https://$DOMAIN/" ;;
  000)             warn "Couldn't reach https://$DOMAIN/. DNS/firewall propagation? Try again in 60s." ;;
  *)               warn "Got HTTP $HTTP_CODE from https://$DOMAIN/ — check 'docker compose logs frontend'." ;;
esac

# Quick backend healthz
log "Checking backend /api/healthz…"
BACK_CODE=$(curl -fsS -o /dev/null -w "%{http_code}" "https://$DOMAIN/api/healthz" \
              --max-time 10 \
              ${STAGING:+-k} 2>/dev/null || echo "000")
case "$BACK_CODE" in
  200) ok "Backend healthz: 200 OK" ;;
  404) warn "Backend healthz: 404 — /api/healthz route not present. Non-fatal." ;;
  *)   warn "Backend healthz returned $BACK_CODE." ;;
esac

# ---- done ---------------------------------------------------------
cat <<EOF

${C_BOLD}${C_GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${C_RESET}
${C_BOLD} SyberChat is LIVE.${C_RESET}

  URL:           ${C_BOLD}https://$DOMAIN${C_RESET}
  Login:         ${C_BOLD}admin@syberjet.local${C_RESET}
  Password:      ${C_BOLD}ChangeMe!2026${C_RESET}    ${C_YELLOW}← change NOW${C_RESET}

  ${C_BOLD}First-login checklist:${C_RESET}
    1. Sign in, immediately rotate the admin password (Settings → Account).
    2. Enroll TOTP on the admin account.
    3. Create a real user for yourself (don't keep using 'admin@syberjet.local').
    4. Promote the new user to admin.
    5. Disable / remove the seed admin once verified.
    6. Decide AI ceiling — leave at CONFIDENTIAL unless you've swapped to a
       self-hosted model. Edit AI_CLASSIFICATION_CEILING in $ENV_FILE.

  ${C_BOLD}Operations:${C_RESET}
    systemctl status nginx
    systemctl status certbot.timer        # auto-renewal
    ufw status
    fail2ban-client status syberchat-auth
    docker compose -f deploy/docker/docker-compose.yml ps
    tail -F /var/log/nginx/access.log     # who's hitting us
    tail -F /var/log/nginx/error.log

  ${C_BOLD}Cert auto-renewal test (safe, dry-run):${C_RESET}
    certbot renew --dry-run

  ${C_BOLD}If you ever need to roll back:${C_RESET}
    rm /etc/nginx/sites-enabled/$DOMAIN && systemctl reload nginx
    # backend stack stays up; only the front door goes away

${C_BOLD}${C_GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${C_RESET}
EOF
