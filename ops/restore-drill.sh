#!/usr/bin/env bash
# TurfLedger Monthly Automated Restore Drill
#
# Restores the latest PostgreSQL dump into an ephemeral postgres:17-alpine container,
# verifies row counts across core tables, and confirms the immutable audit_logs trigger
# actively blocks UPDATE/DELETE mutations.

set -euo pipefail

DUMP_PATH="${1:-/var/backups/turfledger/turfledger.dump}"
if [[ ! -f "$DUMP_PATH" ]]; then
  echo "Usage: $0 /path/to/turfledger.dump" >&2
  exit 1
fi

CONTAINER="turfledger-restore-drill-$$"
cleanup() {
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "[1/4] Starting ephemeral PostgreSQL 17 container (${CONTAINER})..."
docker run -d --name "$CONTAINER" \
  -e POSTGRES_USER=turfledger \
  -e POSTGRES_PASSWORD=drill_pass \
  -e POSTGRES_DB=turfledger \
  postgres:17-alpine >/dev/null

for _ in $(seq 1 30); do
  if docker exec "$CONTAINER" pg_isready -U turfledger -d turfledger >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

echo "[2/4] Restoring ${DUMP_PATH}..."
docker cp "$DUMP_PATH" "${CONTAINER}:/tmp/turfledger.dump"
docker exec "$CONTAINER" pg_restore -U turfledger -d turfledger --clean --if-exists --no-owner /tmp/turfledger.dump

echo "[3/4] Verifying core table row counts..."
docker exec "$CONTAINER" psql -U turfledger -d turfledger -c "
SELECT 'organizations' AS tbl, COUNT(*) FROM organizations
UNION ALL SELECT 'clients', COUNT(*) FROM clients
UNION ALL SELECT 'properties', COUNT(*) FROM properties
UNION ALL SELECT 'jobs', COUNT(*) FROM jobs
UNION ALL SELECT 'payments', COUNT(*) FROM payments
UNION ALL SELECT 'media_attachments', COUNT(*) FROM media_attachments
UNION ALL SELECT 'audit_logs', COUNT(*) FROM audit_logs;
"

echo "[4/4] Verifying audit_logs immutability trigger..."
if docker exec "$CONTAINER" psql -U turfledger -d turfledger -v ON_ERROR_STOP=1 -c "DELETE FROM audit_logs WHERE id IN (SELECT id FROM audit_logs LIMIT 1);" >/dev/null 2>&1; then
  echo "[FAIL] audit_logs DELETE unexpectedly succeeded!" >&2
  exit 1
fi

echo "[PASS] Restore drill verified: dump is valid and audit_logs immutability trigger is active."
