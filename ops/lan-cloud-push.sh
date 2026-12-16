#!/usr/bin/env bash
# LAN side of the LAN -> cloud copy (Phase A). At 02:00 and 14:00 Pakistan
# time a full copy of the LAN database goes to the cloud, where
# cloud-mirror.sh loads it into civil_mirror. With no internet it tries
# again every 30 minutes until the copy gets through; a missed slot is
# never skipped.
#
#   sudo bash lan-cloud-push.sh setup <cloud-host>   once: key, settings, cron; prints the key for the cloud
#   sudo bash lan-cloud-push.sh push-now             send a copy right now (first test, or after a big change)
#   sudo bash lan-cloud-push.sh status               last copy sent, next slot
#   lan-cloud-push.sh run                            what cron runs every 30 minutes

set -euo pipefail

CONF="${PUSH_CONF:-/etc/mims-cloud-push.conf}"
[ -f "$CONF" ] && . "$CONF"
DB_CONTAINER="${DB_CONTAINER:-civil-postgres}"
CLOUD_HOST="${CLOUD_HOST:-}"
CLOUD_USER="${CLOUD_USER:-mirror}"
KEY="${PUSH_KEY:-/root/.ssh/mims_cloud_mirror}"
STATE="${PUSH_STATE:-/var/lib/mims-cloud-push}"
LOG="${PUSH_LOG:-/var/log/mims-cloud-push.log}"
INSTALLED="/usr/local/sbin/mims-cloud-push"
PKT="Asia/Karachi"

log() { echo "$(date -u '+%F %T') [lan-cloud-push] $*" | tee -a "$LOG" >&2; }
die() { log "ERROR: $*"; exit 1; }
sha() { if command -v sha256sum > /dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }
pkt() { TZ="$PKT" date "$@"; }
yesterday() { TZ="$PKT" date -d yesterday +%Y%m%d 2> /dev/null || TZ="$PKT" date -v-1d +%Y%m%d; }

current_slot() {
  local hour; hour=$((10#$(pkt +%H)))
  if [ "$hour" -ge 14 ]; then echo "$(pkt +%Y%m%d)-1400"
  elif [ "$hour" -ge 2 ]; then echo "$(pkt +%Y%m%d)-0200"
  else echo "$(yesterday)-1400"; fi
}

send() {
  local file="$1" sum="$2" stamp="$3"
  if [ -n "${MIRROR_SEND:-}" ]; then
    SSH_ORIGINAL_COMMAND="upload $sum $stamp" $MIRROR_SEND < "$file"
    return
  fi
  [ -n "$CLOUD_HOST" ] || die "no cloud host set; run setup first"
  ssh -i "$KEY" -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=20 \
    -o ServerAliveInterval=15 -o ServerAliveCountMax=8 \
    "$CLOUD_USER@$CLOUD_HOST" "upload $sum $stamp" < "$file"
}

push() {
  local slot="$1"
  mkdir -p "$STATE"
  exec 9> "$STATE/.push.lock"
  if command -v flock > /dev/null; then flock -n 9 || { log "another push is running"; return 0; }; fi
  local stamp; stamp=$(pkt +%Y%m%d-%H%M)
  local part="$STATE/.copy.sql.gz.part" file="$STATE/latest.sql.gz"
  umask 077
  log "copying the LAN database for slot $slot"
  docker exec "$DB_CONTAINER" sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges' | gzip -6 > "$part" \
    || { rm -f "$part"; die "the database copy failed; will try again in 30 minutes"; }
  gzip -t "$part" || { rm -f "$part"; die "the copy is not a complete file"; }
  gunzip -c "$part" | { grep -q 'CREATE TABLE public.patients ' && cat > /dev/null; } || { rm -f "$part"; die "the copy has no patients table"; }
  mv "$part" "$file"
  local sum; sum=$(sha "$file")
  local size; size=$(du -h "$file" | cut -f1)
  log "sending $size to the cloud"
  local reply
  if ! reply=$(send "$file" "$sum" "$stamp" 2>&1); then
    log "could not send the copy (${reply:-no answer}); will try again in 30 minutes"
    return 1
  fi
  case "$reply" in
    ok\ *) ;;
    *) log "the cloud did not accept the copy: $reply"; return 1 ;;
  esac
  echo "$slot" > "$STATE/LAST_SLOT"
  echo "$stamp $size $(date -u '+%F %T')" > "$STATE/LAST_SENT"
  log "sent copy $stamp ($size) for slot $slot; the cloud loads it within 5 minutes"
}

run() {
  local slot; slot=$(current_slot)
  [ "$(cat "$STATE/LAST_SLOT" 2> /dev/null)" = "$slot" ] && return 0
  push "$slot"
}

status() {
  echo "Cloud: ${CLOUD_USER}@${CLOUD_HOST:-<not set>}   database container: $DB_CONTAINER"
  if [ -f "$STATE/LAST_SENT" ]; then
    read -r stamp size sent < "$STATE/LAST_SENT" || true
    echo "Last copy sent: $stamp PKT ($size), at $(cut -d' ' -f3- "$STATE/LAST_SENT") UTC, for slot $(cat "$STATE/LAST_SLOT" 2> /dev/null)"
  else
    echo "No copy sent yet."
  fi
  local slot; slot=$(current_slot)
  if [ "$(cat "$STATE/LAST_SLOT" 2> /dev/null)" = "$slot" ]; then echo "Current slot $slot: sent."
  else echo "Current slot $slot: NOT sent yet (cron retries every 30 minutes)."; fi
  echo "Recent log:"
  tail -n 5 "$LOG" 2> /dev/null || true
}

setup() {
  local host="${1:-}"
  [ "$(id -u)" -eq 0 ] || die "run setup as root"
  [ -n "$host" ] || die "pass the cloud server's address: sudo bash $0 setup 209.74.93.177"
  docker inspect "$DB_CONTAINER" > /dev/null 2>&1 || die "database container $DB_CONTAINER not found (set DB_CONTAINER=...)"
  mkdir -p "$STATE" "$(dirname "$KEY")"
  chmod 0700 "$STATE"
  [ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N '' -C "mims-lan-cloud-push" -f "$KEY"
  cat > "$CONF" <<CONF
CLOUD_HOST=$host
CLOUD_USER=$CLOUD_USER
DB_CONTAINER=$DB_CONTAINER
CONF
  install -m 0755 "$0" "$INSTALLED"
  touch "$LOG"
  cat > /etc/cron.d/mims-cloud-push <<CRON
*/30 * * * * root $INSTALLED run > /dev/null 2>&1
CRON
  log "set up: copies go to $CLOUD_USER@$host at 02:00 and 14:00 PKT, retried every 30 minutes"
  echo
  echo "Public key for the cloud setup (copy this whole line):"
  cat "$KEY.pub"
  echo
  echo "On the cloud server run:  sudo bash cloud-mirror.sh add-key \"$(cat "$KEY.pub")\""
  echo "Then here:                sudo bash $0 push-now"
}

case "${1:-}" in
  run) run ;;
  push-now) push "$(current_slot)" ;;
  status) status ;;
  setup) setup "${2:-}" ;;
  *) sed -n '2,12p' "$0"; exit 2 ;;
esac
