#!/bin/sh
# Nightly logical backup of the gw2-tools Postgres database.
#
#   scripts/backup-db.sh [backup-dir]
#
# Runs pg_dump (custom format) inside the stack's db container, so no
# host Postgres tools are needed and the database port stays
# unpublished. Dumps land in BACKUP_DIR (default ./backups next to the
# stack), are verified with pg_restore --list, and pruned after
# RETENTION_DAYS (default 28 = 4 weeks). Keep the directory on
# host-local disk so dumps ride the host's own backup; do not give this
# host write access to the backup target itself.
#
# Cron example (02:30 nightly, from the stack directory):
#   30 2 * * * cd /path/to/gw2-tools && scripts/backup-db.sh >> backups/backup.log 2>&1
#
set -eu

BACKUP_DIR="${1:-${BACKUP_DIR:-./backups}}"
RETENTION_DAYS="${RETENTION_DAYS:-28}"
COMPOSE_FILE="${COMPOSE_FILE:-compose.yaml}"
POSTGRES_USER="${POSTGRES_USER:-gw2}"
POSTGRES_DB="${POSTGRES_DB:-gw2}"

mkdir -p "$BACKUP_DIR"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
out="$BACKUP_DIR/gw2-$stamp.dump"
tmp="$out.tmp"

# -Fc custom format: compressed, pg_restore-able into a scratch DB.
docker compose -f "$COMPOSE_FILE" exec -T db \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc >"$tmp"

if [ ! -s "$tmp" ]; then
  echo "backup failed: empty dump" >&2
  rm -f "$tmp"
  exit 1
fi
# Verify the archive is readable before calling it a backup.
docker compose -f "$COMPOSE_FILE" exec -T db pg_restore --list <"$tmp" >/dev/null
mv "$tmp" "$out"
echo "backup ok: $out ($(wc -c <"$out") bytes)"

find "$BACKUP_DIR" -name 'gw2-*.dump' -type f -mtime "+$RETENTION_DAYS" -delete
