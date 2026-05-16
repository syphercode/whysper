# Whysper — Phoenix server deployment

Tailored to your bare-metal target: Intel Xeon E-2388G · 64 GB RAM · 1 TB NVMe · Ubuntu 24.04 LTS · Phoenix, AZ.

This guide assumes you control DNS for the host (e.g. `chat.syberjet.com`).

## 0. Topology

```
            ┌────────── chat.syberjet.com ──────────┐
            │                                        │
            ▼                                        │
       Internet ── nginx (host) ── 127.0.0.1:3001  Backend (Docker)
                                  └ 127.0.0.1:8080 Frontend (Docker)
                                                    │
                                                    ▼
                                            postgres (Docker, internal)
                                            retention worker (Docker)
```

Docker handles app+DB; nginx on the host handles TLS and routing. Total RAM use at idle ≈ 1 GB. Headroom is enormous on your 64 GB box.

## 1. Base packages

```bash
sudo apt update && sudo apt -y upgrade
sudo apt install -y docker.io docker-compose-plugin nginx certbot \
    python3-certbot-nginx ufw fail2ban postgresql-client unattended-upgrades

sudo systemctl enable --now docker
sudo usermod -aG docker $USER   # log out / back in
```

## 2. Firewall

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw --force enable
```

If you stand up LiveKit later, also allow `7881/tcp` and `7882/udp` (only from where you need).

## 3. App directory

```bash
sudo mkdir -p /opt/syberchat /etc/syberchat
sudo chown $USER:$USER /opt/syberchat
cd /opt/syberchat
git clone <your fork or scp the project> .
```

## 4. Secrets

```bash
cd deploy/docker
cp .env.example .env

# Fill secrets in .env:
sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -base64 24 | tr -d '\n')|" .env
sed -i "s|^JWT_SECRET=.*|JWT_SECRET=$(openssl rand -base64 48 | tr -d '\n')|" .env
sed -i "s|^PASSWORD_PEPPER=.*|PASSWORD_PEPPER=$(openssl rand -base64 32 | tr -d '\n')|" .env

chmod 600 .env   # this file is sensitive
```

If you have an Anthropic API key:
```bash
echo "ANTHROPIC_API_KEY=sk-ant-..." >> .env
```

## 5. Bring up the stack

```bash
cd /opt/syberchat/deploy/docker
docker compose up -d --build
docker compose ps               # all 4 services healthy
docker compose exec backend npm run migrate
docker compose exec backend \
  SEED_ADMIN_EMAIL=brian@syberjet.com \
  SEED_ADMIN_PASSWORD="$(openssl rand -base64 18)" \
  npm run seed
```

The seed prints the admin password (or honors the env you set) — save it in your password manager.

Verify backend:
```bash
curl -s http://127.0.0.1:3001/api/health
```

## 6. nginx + Let's Encrypt

```bash
sudo cp /opt/syberchat/deploy/nginx/syberchat.conf /etc/nginx/sites-available/syberchat
sudo ln -s /etc/nginx/sites-available/syberchat /etc/nginx/sites-enabled/syberchat
sudo nginx -t

# Issue cert (nginx must already be running with the http-only stanza serving ACME)
sudo systemctl reload nginx
sudo certbot --nginx -d chat.syberjet.com --non-interactive --agree-tos -m brian@syberjet.com

# Auto-renewal is installed by certbot's systemd timer; verify:
systemctl list-timers | grep certbot
```

## 7. Backups

```bash
sudo mkdir -p /var/backups/syberchat /etc/syberchat
sudo cp /opt/syberchat/backend/scripts/backup.sh /usr/local/bin/syberchat-backup.sh

# Configure the backup env
sudo tee /etc/syberchat/backup.env <<EOF
PGHOST=127.0.0.1
PGUSER=syberchat
PGDATABASE=syberchat
PGPASSWORD=$(grep POSTGRES_PASSWORD /opt/syberchat/deploy/docker/.env | cut -d= -f2)
BACKUP_DIR=/var/backups/syberchat
BACKUP_GPG_RECIPIENT=brian@syberjet.com
BACKUP_RCLONE_REMOTE=b2:syberjet-syberchat
BACKUP_RETENTION_DAYS=30
FILESTORE_PATH=/var/lib/docker/volumes/docker_filedata/_data
EOF

# Import your public key for encryption recipient
gpg --recv-keys YOUR_KEY_ID    # or import from file

# Schedule:
echo "0 2 * * * root /usr/local/bin/syberchat-backup.sh >> /var/log/syberchat-backup.log 2>&1" \
  | sudo tee /etc/cron.d/syberchat-backup
```

## 8. Hardware monitoring (your stated MVP requirement)

Install Prometheus node_exporter and a Postgres exporter, then point any Grafana you already run at it. Quick path:

```bash
# node_exporter
sudo apt install -y prometheus-node-exporter
sudo systemctl enable --now prometheus-node-exporter
# Expose to your monitoring host only:
sudo ufw allow from <monitoring-ip> to any port 9100

# postgres_exporter via docker
docker run -d --name pg_exporter --restart unless-stopped \
  --network docker_default \
  -e DATA_SOURCE_NAME="postgresql://syberchat:PWD@postgres:5432/syberchat?sslmode=disable" \
  -p 127.0.0.1:9187:9187 \
  quay.io/prometheuscommunity/postgres-exporter
```

Alert thresholds to set in your existing Grafana/Alertmanager:
- Disk free on `/` and Docker volume < 20%
- CPU steal > 10% sustained
- Postgres connections > 80% of pool
- Failed backup (cron job exit code != 0)
- Audit chain verify failures (call `/api/admin/audit/verify` on a daily timer)

## 9. AI sovereignty (post-MVP)

Today the backend calls Anthropic's API. To process ITAR/SECRET channels you need a self-hosted model. Replace the `client.messages.create(...)` calls in `backend/src/services/ai.ts` with calls to your local inference endpoint (e.g. vLLM serving Llama-3 70B on a GPU node). The data model and routes don't change.

## 10. Smoke test

1. Visit `https://chat.syberjet.com`, log in as `brian@syberjet.com`.
2. Send a message in `#general`.
3. From an incognito window, log in as a second user (create one via `/api/admin/users` POST or via SSO) and confirm presence and real-time delivery.
4. Try the `#it-security` channel — the CONFIDENTIAL banner should appear and AI summarize should work.
5. From the IT Security channel post a message containing a fake SSN like `123-45-6789` — it should be DLP-flagged but allowed.
6. Open the Admin panel → click "Verify audit chain integrity" → should report intact.
