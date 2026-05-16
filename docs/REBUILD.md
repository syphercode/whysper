# Whysper — Rebuild playbook

Goal: bring Whysper back online on a fresh host within 60 minutes of total loss, with data restored from the most recent encrypted backup.

## Pre-requisites you should always have stashed somewhere off-host

1. The decrypted GPG private key file or its passphrase, on a hardware token (YubiKey) or in your password manager.
2. Read access to the off-site backup target (the rclone remote credentials).
3. The Docker compose `.env` file is **not** in backup — keep it in your password manager.
4. DNS control for `chat.syberjet.com`.

## Step 1: Provision the box

Match or exceed the original spec. Run through `docs/DEPLOY.md` sections 1–4 (base packages, firewall, app directory, secrets) — but skip the `npm run seed` step in section 5; we will restore instead.

## Step 2: Bring up Postgres only

```bash
cd /opt/syberchat/deploy/docker
docker compose up -d postgres
docker compose exec postgres pg_isready -U syberchat   # wait for ready
```

## Step 3: Pull the latest backup

```bash
mkdir -p /tmp/restore && cd /tmp/restore
rclone copy $BACKUP_RCLONE_REMOTE/ . --include "syberchat-*.tar.gpg" --max-age 24h
LATEST=$(ls -t syberchat-*.tar.gpg | head -1)
echo "Restoring from: $LATEST"

# Decrypt
gpg -d "$LATEST" | tar -xf -
RESTORE_DIR=$(ls -td 2*Z | head -1)
ls "$RESTORE_DIR"   # expect db.dump, files.tar.gz, manifest.json
cat "$RESTORE_DIR/manifest.json"
```

## Step 4: Restore the database

```bash
# Drop and recreate the database to ensure clean state
docker compose exec -T postgres psql -U syberchat postgres -c "DROP DATABASE IF EXISTS syberchat;"
docker compose exec -T postgres psql -U syberchat postgres -c "CREATE DATABASE syberchat;"

# Restore
cat "$RESTORE_DIR/db.dump" | docker compose exec -T postgres pg_restore -U syberchat -d syberchat --no-owner
```

## Step 5: Restore the file store

```bash
docker compose down
sudo tar -xzf "$RESTORE_DIR/files.tar.gz" -C /var/lib/docker/volumes/docker_filedata/_data --strip-components=1
docker compose up -d
```

## Step 6: Verify

```bash
# Backend health
curl -fs http://127.0.0.1:3001/api/health

# Audit chain — broken at startup is a red flag but expected if the restore
# was from before a partial write. If it's broken, investigate before opening
# the service to users.
curl -fs http://127.0.0.1:3001/api/admin/audit/verify \
  -H "Authorization: Bearer <admin-token>"

# Log in via the UI and send a test message
```

## Step 7: Roll forward (optional, if backup is stale)

If you have a more recent pg WAL stream or a logical replica, apply it now. The MVP does not ship continuous archiving — set up `archive_command` to push WAL to off-site for true point-in-time recovery (PITR) before you depend on this in production.

## Common gotchas

- **JWT secret rotation breaks all sessions.** That's the point. Users re-authenticate after a restore.
- **TOTP secrets are restored.** Users keep their authenticator apps; nothing to reissue.
- **Outgoing webhooks fire on first message.** If you're verifying the system before reopening to users, temporarily set `active=FALSE` in the `outgoing_webhooks` table.
- **eDiscovery exports** stored in the file volume are restored along with messages. The `output_path` rows still point at the original paths; they'll work because we restore to the same mountpoint.
- **AI ceiling**: if you previously had a self-hosted model and lost the GPU node, the backend will return 503 from `/api/ai/*` until you re-point it. The chat itself keeps working.

## Disaster scope tiers

| Scope                                    | RTO  | Action                                                |
|------------------------------------------|------|-------------------------------------------------------|
| Single Docker container crash            | <1m  | `docker compose restart <service>`                    |
| Postgres data corruption                 | 15m  | Restore last `pg_dump` (this playbook, steps 2–4)     |
| Total host loss / fire / theft           | 60m  | Full playbook on a new host                           |
| Region outage (Phoenix datacenter loss)  | 4h   | Restore to alternate region from off-site backup      |

Test this playbook end-to-end at least once per quarter. Log the test run in the audit log via a manual entry (`POST /api/admin/audit-test`).
