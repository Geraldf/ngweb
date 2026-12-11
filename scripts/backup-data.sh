#!/bin/sh
# Backs up the website data (bookings, prices, gallery, original photos) from
# the production media volume into a dated archive, keeps the last KEEP_DAYS
# days of archives, and optionally copies each archive off the server.
#
# Meant for a nightly cron job on the production VM; see
# docs/production-deployment.md. Settings come from the environment:
#
#   COMPOSE_DIR    directory with compose.production.yaml   (default /opt/fuchsclan)
#   BACKUP_DIR     where archives are written                (default /var/backups/casa-baia)
#   KEEP_DAYS      delete archives older than this           (default 14)
#   OFFSITE_DIR    optional mounted directory, e.g. a NAS share, to copy each archive to
#   RCLONE_REMOTE  optional rclone target, e.g. "nas:casa-baia-backup", to copy each archive to
#
# The JSON files are written atomically by the API, so the backup runs while
# the site stays online.
set -eu

COMPOSE_DIR=${COMPOSE_DIR:-/opt/fuchsclan}
COMPOSE_FILE=${COMPOSE_FILE:-compose.production.yaml}
BACKUP_DIR=${BACKUP_DIR:-/var/backups/casa-baia}
KEEP_DAYS=${KEEP_DAYS:-14}
OFFSITE_DIR=${OFFSITE_DIR:-}
RCLONE_REMOTE=${RCLONE_REMOTE:-}
DATA_PATH=/app/data/media
HELPER_IMAGE=alpine:3

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') [backup] $*"; }
fail() { log "ERROR: $*" >&2; exit 1; }

# Find the volume mounted at the data path of the website container (running or not).
# --env-file is needed: compose.production.yaml refuses to load without ADMIN_TOKEN.
container=$(cd "$COMPOSE_DIR" && docker compose --env-file .env.production -f "$COMPOSE_FILE" ps -a -q website | head -n 1)
[ -n "$container" ] || fail "No website container found in $COMPOSE_DIR."
volume=$(docker inspect -f "{{range .Mounts}}{{if eq .Destination \"$DATA_PATH\"}}{{.Name}}{{end}}{{end}}" "$container")
[ -n "$volume" ] || fail "No volume is mounted at $DATA_PATH in container $container."

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
name="casa-baia-data-$(date '+%Y-%m-%d_%H%M%S').tar.gz"
partial="$BACKUP_DIR/.$name.partial"
trap 'rm -f "$partial"' EXIT

log "Backing up volume $volume to $BACKUP_DIR/$name"
docker run --rm --network none \
  -v "$volume:/data:ro" \
  -v "$BACKUP_DIR:/backup" \
  "$HELPER_IMAGE" tar -czf "/backup/.$name.partial" -C /data .

# Check that the archive is readable and holds the gallery index.
tar -tzf "$partial" > /dev/null || fail "The archive is damaged."
tar -tzf "$partial" | grep -q '^\./media\.json$' || fail "The archive has no media.json; is the volume empty?"
chmod 600 "$partial"
mv "$partial" "$BACKUP_DIR/$name"
trap - EXIT
log "Archive written: $(du -h "$BACKUP_DIR/$name" | cut -f1)"

find "$BACKUP_DIR" -maxdepth 1 -name 'casa-baia-data-*.tar.gz' -mtime +"$KEEP_DAYS" -print -delete |
  while read -r old; do log "Deleted old archive $old"; done

if [ -n "$OFFSITE_DIR" ]; then
  [ -d "$OFFSITE_DIR" ] || fail "OFFSITE_DIR $OFFSITE_DIR is not mounted."
  cp "$BACKUP_DIR/$name" "$OFFSITE_DIR/"
  find "$OFFSITE_DIR" -maxdepth 1 -name 'casa-baia-data-*.tar.gz' -mtime +"$KEEP_DAYS" -delete
  log "Copied to $OFFSITE_DIR"
fi

if [ -n "$RCLONE_REMOTE" ]; then
  rclone copy "$BACKUP_DIR/$name" "$RCLONE_REMOTE"
  rclone delete --min-age "${KEEP_DAYS}d" --include 'casa-baia-data-*.tar.gz' "$RCLONE_REMOTE"
  log "Copied to $RCLONE_REMOTE"
fi

if [ -z "$OFFSITE_DIR" ] && [ -z "$RCLONE_REMOTE" ]; then
  log "WARNING: no OFFSITE_DIR or RCLONE_REMOTE set; the backup exists only on this server."
fi
log "Done."
