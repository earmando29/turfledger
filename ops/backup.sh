#!/usr/bin/env bash
# TurfLedger 3-2-1 Nightly Backup Script (Proxmox DMZ LXC)
#
# Creates a consistent PostgreSQL custom-format dump and pushes both the DB dump
# and the Docker media_data volume to an encrypted restic repository (local NAS/PBS
# and optional offsite Cloudflare R2 / Backblaze B2 repo).
#
# Required env (source from /opt/turfledger/backup.env with chmod 600):
#   RESTIC_REPOSITORY         e.g. sftp:backup@nas.lan:/backups/turfledger
#   RESTIC_PASSWORD_FILE      e.g. /opt/turfledger/secrets/restic_password.txt
# Optional secondary offsite mirror:
#   OFFSITE_RESTIC_REPOSITORY e.g. s3:https://<account>.r2.cloudflarestorage.com/turfledger-backups
#   AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY (for R2 / S3 / B2)

set -euo pipefail

ENV_FILE="${TURFLEDGER_BACKUP_ENV:-/opt/turfledger/backup.env}"
if [[ -f "$ENV_FILE" ]]; then
  # shellcheck disable=SC1090
  source "$ENV_FILE"
fi

: "${RESTIC_REPOSITORY:?Set RESTIC_REPOSITORY in $ENV_FILE}"
: "${RESTIC_PASSWORD_FILE:?Set RESTIC_PASSWORD_FILE in $ENV_FILE}"

DB_CONTAINER="${DB_CONTAINER:-turfledger-db}"
DB_USER="${DB_USER:-turfledger}"
DB_NAME="${DB_NAME:-turfledger}"
MEDIA_VOLUME="${MEDIA_VOLUME:-turfledger_media_data}"
STAGING_DIR="${STAGING_DIR:-/var/backups/turfledger}"

mkdir -p "$STAGING_DIR"
chmod 700 "$STAGING_DIR"

DUMP_PATH="${STAGING_DIR}/turfledger.dump"
echo "[$(date -u +%FT%TZ)] Dumping PostgreSQL database '${DB_NAME}' from ${DB_CONTAINER}..."
docker exec "$DB_CONTAINER" pg_dump -U "$DB_USER" -Fc --no-owner "$DB_NAME" > "${DUMP_PATH}.tmp"
mv -f "${DUMP_PATH}.tmp" "$DUMP_PATH"

MEDIA_MOUNT="$(docker volume inspect "$MEDIA_VOLUME" --format '{{ .Mountpoint }}' 2>/dev/null || true)"
BACKUP_PATHS=("$DUMP_PATH")
if [[ -n "$MEDIA_MOUNT" && -d "$MEDIA_MOUNT" ]]; then
  BACKUP_PATHS+=("$MEDIA_MOUNT")
else
  echo "[WARN] Media volume '${MEDIA_VOLUME}' not found; backing up DB dump only."
fi

run_restic() {
  local repo="$1"
  echo "[$(date -u +%FT%TZ)] Backing up to restic repo: ${repo}"
  RESTIC_REPOSITORY="$repo" restic backup \
    --tag turfledger \
    --one-file-system \
    "${BACKUP_PATHS[@]}"

  RESTIC_REPOSITORY="$repo" restic forget \
    --tag turfledger \
    --keep-daily 14 \
    --keep-weekly 8 \
    --keep-monthly 6 \
    --prune
}

run_restic "$RESTIC_REPOSITORY"

if [[ -n "${OFFSITE_RESTIC_REPOSITORY:-}" ]]; then
  run_restic "$OFFSITE_RESTIC_REPOSITORY"
fi

echo "[$(date -u +%FT%TZ)] TurfLedger 3-2-1 backup completed successfully."
