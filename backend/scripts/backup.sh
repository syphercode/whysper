#!/usr/bin/env bash
# SyberChat backup — encrypted off-site backup.
#
# Schedule via cron: 0 2 * * * /opt/syberchat/scripts/backup.sh
#
# Requirements:
#   - gpg with the recipient key already imported
#   - rclone configured for your off-site target (S3, Backblaze, etc.)
#
# Env vars expected (place in /etc/syberchat/backup.env):
#   PGHOST, PGUSER, PGDATABASE, PGPASSWORD
#   BACKUP_DIR=/var/backups/syberchat
#   BACKUP_GPG_RECIPIENT=admin@syberjet.com
#   BACKUP_RCLONE_REMOTE=b2:syberjet-syberchat-backups
#   BACKUP_RETENTION_DAYS=30
#   FILESTORE_PATH=/var/lib/syberchat/files

set -euo pipefail
[ -f /etc/syberchat/backup.env ] && source /etc/syberchat/backup.env

: "${BACKUP_DIR:?must be set}"
: "${BACKUP_GPG_RECIPIENT:?must be set}"
: "${PGDATABASE:?must be set}"
: "${FILESTORE_PATH:=/var/lib/syberchat/files}"

TS=$(date -u +%Y%m%dT%H%M%SZ)
WORK="${BACKUP_DIR}/${TS}"
mkdir -p "$WORK"

echo "[+] pg_dump"
pg_dump --format=custom --compress=9 --no-owner \
  "$PGDATABASE" > "${WORK}/db.dump"

echo "[+] tar files"
tar -czf "${WORK}/files.tar.gz" -C "$(dirname "$FILESTORE_PATH")" "$(basename "$FILESTORE_PATH")"

echo "[+] write manifest"
cat > "${WORK}/manifest.json" <<EOF
{
  "timestamp_utc": "$TS",
  "host": "$(hostname -f)",
  "db_size_bytes": $(stat -c%s "${WORK}/db.dump"),
  "files_size_bytes": $(stat -c%s "${WORK}/files.tar.gz"),
  "schema_version": "$(psql -tA "$PGDATABASE" -c 'SELECT filename FROM schema_migrations ORDER BY filename DESC LIMIT 1' || echo unknown)"
}
EOF

echo "[+] bundle + encrypt"
tar -cf - -C "$BACKUP_DIR" "$TS" \
  | gpg --batch --yes --trust-model always \
        --encrypt --recipient "$BACKUP_GPG_RECIPIENT" \
        --output "${BACKUP_DIR}/syberchat-${TS}.tar.gpg"

echo "[+] cleanup work dir"
rm -rf "$WORK"

if [ -n "${BACKUP_RCLONE_REMOTE:-}" ]; then
  echo "[+] off-site upload"
  rclone copy "${BACKUP_DIR}/syberchat-${TS}.tar.gpg" "$BACKUP_RCLONE_REMOTE/"
fi

echo "[+] prune local backups older than ${BACKUP_RETENTION_DAYS:-30} days"
find "$BACKUP_DIR" -name 'syberchat-*.tar.gpg' -type f \
  -mtime "+${BACKUP_RETENTION_DAYS:-30}" -delete

echo "[ok] backup ${TS} complete"
