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
#   ALERT_EMAIL    who gets a mail when the backup fails (default: BOOKING_ADMIN_EMAIL
#                  from .env.production); set to "off" to send none
#
# Failure mails go through SMTP2GO with SMTP2GO_API_KEY and
# BOOKING_CONFIRMATION_FROM from $COMPOSE_DIR/.env.production, like the
# booking mails of the website; curl must be installed.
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
ALERT_EMAIL=${ALERT_EMAIL:-}
DATA_PATH=/app/data/media
HELPER_IMAGE=alpine:3
RESERVE_KB=204800 # keep 200 MB free for the website itself

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') [backup] $*"; }
fail() { log "ERROR: $*" >&2; exit 1; }

# Reads KEY=value from .env.production without executing the file.
env_value() {
  sed -n "s/^$1=//p" "$COMPOSE_DIR/.env.production" 2>/dev/null | tail -n 1 | sed -e "s/^[\"']//" -e "s/[\"']\$//"
}

# Mails the output of a failed run. Never fails itself: a broken mail setup
# must not hide the original error in the log.
send_alert() {
  status=$1
  output=$2
  to=${ALERT_EMAIL:-$(env_value BOOKING_ADMIN_EMAIL)}
  api_key=$(env_value SMTP2GO_API_KEY)
  from=$(env_value BOOKING_CONFIRMATION_FROM)
  if [ "$to" = "off" ]; then return 0; fi
  if [ -z "$to" ] || [ -z "$api_key" ] || [ -z "$from" ]; then
    log "WARNING: no failure mail sent; set ALERT_EMAIL, SMTP2GO_API_KEY and BOOKING_CONFIRMATION_FROM."
    return 0
  fi
  if ! command -v curl > /dev/null 2>&1; then
    log "WARNING: no failure mail sent; curl is not installed."
    return 0
  fi
  host=$(hostname)
  # JSON-escape the run output: drop control characters, turn tabs into
  # spaces, escape backslashes and quotes, and join the lines with \n.
  body=$( { echo "The nightly website data backup on $host failed (exit code $status)."; echo; echo "Output of the run:"; echo; cat "$output"; echo; echo "Log: /var/log/casa-baia-backup.log"; } |
    tr -d '\000-\010\013-\037' | tr '\011' ' ' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | awk '{ printf "%s\\n", $0 }')
  response=$(mktemp)
  code=$(curl -sS -m 30 -o "$response" -w '%{http_code}' https://api.smtp2go.com/v3/email/send \
    -H 'Content-Type: application/json' -H "X-Smtp2go-Api-Key: $api_key" \
    --data-binary @- <<JSON || true
{"sender":"$from","to":["$to"],"subject":"Backup failed on $host","text_body":"$body"}
JSON
)
  if [ "$code" = "200" ] && grep -q '"succeeded": *1' "$response"; then
    log "Failure mail sent to $to."
  else
    log "WARNING: failure mail to $to was not accepted (HTTP $code): $(head -c 300 "$response")"
  fi
  rm -f "$response"
}

# Run the backup in a child process and capture all of its output, including
# errors of tar or docker that end the run early, so a failure can be mailed.
if [ -z "${BACKUP_CHILD:-}" ]; then
  run_output=$(mktemp)
  set +e
  BACKUP_CHILD=1 sh "$0" "$@" > "$run_output" 2>&1
  status=$?
  set -e
  cat "$run_output"
  if [ "$status" -ne 0 ]; then
    log "Backup FAILED with exit code $status."
    send_alert "$status" "$run_output"
  fi
  rm -f "$run_output"
  exit "$status"
fi

# Find the volume mounted at the data path of the website container (running or not).
# --env-file is needed: compose.production.yaml refuses to load without ADMIN_TOKEN.
container=$(cd "$COMPOSE_DIR" && docker compose --env-file .env.production -f "$COMPOSE_FILE" ps -a -q website | head -n 1)
[ -n "$container" ] || fail "No website container found in $COMPOSE_DIR."
volume=$(docker inspect -f "{{range .Mounts}}{{if eq .Destination \"$DATA_PATH\"}}{{.Name}}{{end}}{{end}}" "$container")
[ -n "$volume" ] || fail "No volume is mounted at $DATA_PATH in container $container."

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

# Stop early instead of filling the disk the website writes to.
need_kb=$(docker run --rm --network none -v "$volume:/data:ro" "$HELPER_IMAGE" du -sk /data | cut -f1)
free_kb=$(df -Pk "$BACKUP_DIR" | awk 'NR == 2 { print $4 }')
if [ "$free_kb" -lt $((need_kb + RESERVE_KB)) ]; then
  fail "Not enough disk space in $BACKUP_DIR: $((free_kb / 1024)) MB free, about $(((need_kb + RESERVE_KB) / 1024)) MB needed. Free space (e.g. docker image prune -a) or lower KEEP_DAYS."
fi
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
