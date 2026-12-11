#!/bin/sh
# Restores the website data from an archive written by backup-data.sh.
#
#   scripts/restore-data.sh /var/backups/casa-baia/casa-baia-data-2026-12-11_030000.tar.gz --yes
#
# The current data is first saved as a "before-restore" archive in BACKUP_DIR,
# then the volume is emptied, the archive unpacked and the site restarted.
# Uses the same COMPOSE_DIR, COMPOSE_FILE and BACKUP_DIR settings as backup-data.sh.
set -eu

COMPOSE_DIR=${COMPOSE_DIR:-/opt/fuchsclan}
COMPOSE_FILE=${COMPOSE_FILE:-compose.production.yaml}
BACKUP_DIR=${BACKUP_DIR:-/var/backups/casa-baia}
DATA_PATH=/app/data/media
HELPER_IMAGE=alpine:3

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') [restore] $*"; }
fail() { log "ERROR: $*" >&2; exit 1; }

archive=${1:-}
[ -n "$archive" ] && [ -f "$archive" ] || fail "Usage: $0 <archive.tar.gz> --yes"
[ "${2:-}" = "--yes" ] || fail "This replaces all current website data. Run again with --yes to continue."
tar -tzf "$archive" | grep -q '^\./media\.json$' || fail "$archive is not a website data backup."
archive_dir=$(cd "$(dirname "$archive")" && pwd)
archive_name=$(basename "$archive")

compose() { (cd "$COMPOSE_DIR" && docker compose --env-file .env.production -f "$COMPOSE_FILE" "$@"); }

container=$(compose ps -a -q website | head -n 1)
[ -n "$container" ] || fail "No website container found in $COMPOSE_DIR."
volume=$(docker inspect -f "{{range .Mounts}}{{if eq .Destination \"$DATA_PATH\"}}{{.Name}}{{end}}{{end}}" "$container")
[ -n "$volume" ] || fail "No volume is mounted at $DATA_PATH in container $container."

mkdir -p "$BACKUP_DIR"
safety="casa-baia-before-restore-$(date '+%Y-%m-%d_%H%M%S').tar.gz"
log "Saving the current data as $BACKUP_DIR/$safety"
docker run --rm --network none -v "$volume:/data:ro" -v "$BACKUP_DIR:/backup" \
  "$HELPER_IMAGE" tar -czf "/backup/$safety" -C /data .

log "Stopping the website"
compose stop website

log "Restoring $archive_name into volume $volume"
docker run --rm --network none -v "$volume:/data" -v "$archive_dir:/backup:ro" \
  "$HELPER_IMAGE" sh -c "find /data -mindepth 1 -delete && tar -xzpf \"/backup/$archive_name\" -C /data"

log "Starting the website"
compose up -d website
log "Done. Check the site with: curl --fail http://127.0.0.1/api/health"
log "If something is wrong, restore the previous state from $BACKUP_DIR/$safety"
