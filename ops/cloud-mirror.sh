#!/usr/bin/env bash
# Cloud side of the LAN -> cloud copy (Phase A). Receives full copies of the
# LAN database and keeps them in the separate database civil_mirror.
# civil_mims_db (SULEMAN, live) is never read or written.
#
#   sudo bash cloud-mirror.sh setup ["<LAN public key>"] once: mirror account, folders, cron jobs
#   sudo bash cloud-mirror.sh add-key "<LAN public key>" let the LAN server upload (key from lan-cloud-push.sh setup)
#   sudo bash cloud-mirror.sh status                     last copy loaded, its age, what is waiting
#   sudo bash cloud-mirror.sh apply                      load the newest received copy now (cron runs this)
#   sudo bash cloud-mirror.sh check                      alert if no fresh copy in 26 hours (cron runs this)
#   cloud-mirror.sh receive                              forced command of the mirror SSH key; not for people

set -euo pipefail

PG_CONTAINER="${PG_CONTAINER:-civil-postgres}"
MIRROR_DB="${MIRROR_DB:-civil_mirror}"
PROTECTED_DB="civil_mims_db"
ROOT="${MIRROR_ROOT:-/var/lib/mims-mirror}"
INCOMING="$ROOT/incoming"
COPIES="$ROOT/copies"
KEEP="${KEEP_COPIES:-14}"
STALE_HOURS="${STALE_HOURS:-26}"
MAX_BYTES="${MAX_BYTES:-4294967296}"
MIRROR_USER="${MIRROR_USER:-mirror}"
INSTALLED="/usr/local/sbin/mims-cloud-mirror"
LOG="${MIRROR_LOG:-/var/log/mims-mirror.log}"

log() { echo "$(date -u '+%F %T') [cloud-mirror] $*" | tee -a "$LOG" >&2; }
die() { log "ERROR: $*"; exit 1; }
sha() { if command -v sha256sum > /dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }

[ "$MIRROR_DB" != "$PROTECTED_DB" ] || die "refusing to use $PROTECTED_DB as the mirror"

pg() { docker exec -i "$PG_CONTAINER" sh -c 'PGOPTIONS="--client-min-messages=warning" psql -v ON_ERROR_STOP=1 -X -q -U "$POSTGRES_USER" -d "${1:-postgres}"' sh "$@"; }
pgv() { docker exec -i "$PG_CONTAINER" sh -c 'psql -X -At -U "$POSTGRES_USER" -d "${1:-postgres}"' sh "$@"; }

receive() {
  local cmd="${SSH_ORIGINAL_COMMAND:-}"
  set -- $cmd
  [ "${1:-}" = upload ] || { echo "only 'upload <sha256> <stamp>' is allowed" >&2; exit 2; }
  local want="${2:-}" stamp="${3:-}"
  [[ "$want" =~ ^[0-9a-f]{64}$ ]] || { echo "bad checksum" >&2; exit 2; }
  [[ "$stamp" =~ ^[0-9]{8}-[0-9]{4}$ ]] || { echo "bad stamp" >&2; exit 2; }
  umask 077
  local part="$INCOMING/.$stamp.sql.gz.part"
  head -c "$MAX_BYTES" > "$part"
  local got; got=$(sha "$part")
  if [ "$got" != "$want" ]; then
    rm -f "$part"
    echo "checksum mismatch (got $got)" >&2
    exit 3
  fi
  gzip -t "$part" 2> /dev/null || { rm -f "$part"; echo "not a complete gzip file" >&2; exit 3; }
  echo "$want" > "$INCOMING/$stamp.sha256"
  mv "$part" "$INCOMING/$stamp.sql.gz"
  echo "ok $stamp $(wc -c < "$INCOMING/$stamp.sql.gz") bytes"
}

apply() {
  mkdir -p "$INCOMING" "$COPIES"
  exec 9> "$ROOT/.apply.lock"
  if command -v flock > /dev/null; then flock -n 9 || { log "another load is running"; return 0; }; fi
  local newest
  newest=$(ls -1 "$INCOMING" 2> /dev/null | grep -E '^[0-9]{8}-[0-9]{4}\.sql\.gz$' | sort | tail -1 || true)
  [ -n "$newest" ] || return 0
  local stamp="${newest%.sql.gz}" file="$INCOMING/$newest"
  [ "$(sha "$file")" = "$(cat "$INCOMING/$stamp.sha256" 2> /dev/null)" ] || die "$newest does not match its checksum; left in $INCOMING"

  log "loading $newest into ${MIRROR_DB}_new"
  pg postgres > /dev/null <<SQL
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${MIRROR_DB}_new';
DROP DATABASE IF EXISTS ${MIRROR_DB}_new;
CREATE DATABASE ${MIRROR_DB}_new;
SQL
  if ! gunzip -c "$file" | sed -e '/^SET transaction_timeout = /d' | pg "${MIRROR_DB}_new" > /dev/null; then
    pg postgres <<< "DROP DATABASE IF EXISTS ${MIRROR_DB}_new;" || true
    die "$newest did not load; ${MIRROR_DB} still holds the previous copy"
  fi
  local patients
  patients=$(pgv "${MIRROR_DB}_new" <<< "SELECT count(*) FROM patients;" | tr -d '[:space:]')
  [[ "$patients" =~ ^[0-9]+$ ]] && [ "$patients" -gt 0 ] || {
    pg postgres <<< "DROP DATABASE IF EXISTS ${MIRROR_DB}_new;" || true
    die "$newest has no patients; ${MIRROR_DB} still holds the previous copy"
  }
  local dumped_at="${stamp:0:4}-${stamp:4:2}-${stamp:6:2} ${stamp:9:2}:${stamp:11:2}"
  pg "${MIRROR_DB}_new" <<SQL
CREATE TABLE mirror_info (lan_copied_at text NOT NULL, loaded_at timestamptz NOT NULL DEFAULT now(), patients integer NOT NULL);
INSERT INTO mirror_info (lan_copied_at, patients) VALUES ('$dumped_at PKT', $patients);
SQL

  pg postgres > /dev/null <<SQL
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('${MIRROR_DB}', '${MIRROR_DB}_new');
DROP DATABASE IF EXISTS ${MIRROR_DB}_old;
DO \$\$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_database WHERE datname = '${MIRROR_DB}') THEN
    EXECUTE 'ALTER DATABASE ${MIRROR_DB} RENAME TO ${MIRROR_DB}_old';
  END IF;
END \$\$;
ALTER DATABASE ${MIRROR_DB}_new RENAME TO ${MIRROR_DB};
DROP DATABASE IF EXISTS ${MIRROR_DB}_old;
SQL

  mv "$file" "$COPIES/$newest"
  mv "$INCOMING/$stamp.sha256" "$COPIES/$stamp.sha256"
  find "$INCOMING" -maxdepth 1 -name '*.sql.gz' ! -newer "$COPIES/$newest" -delete
  ls -1 "$COPIES" | grep -E '\.sql\.gz$' | sort -r | tail -n "+$((KEEP + 1))" | while read -r old; do rm -f "$COPIES/$old" "$COPIES/${old%.sql.gz}.sha256"; done
  echo "$stamp $patients $(date -u '+%F %T')" > "$ROOT/LAST_LOADED"
  rm -f "$ROOT/ALERT"
  log "loaded LAN copy of $dumped_at PKT: $patients patients; keeping the last $KEEP copies"
}

check() {
  local last="$ROOT/LAST_LOADED"
  local age_h=999999
  [ -f "$last" ] && age_h=$(( ( $(date +%s) - $(date -r "$last" +%s) ) / 3600 ))
  if [ "$age_h" -ge "$STALE_HOURS" ]; then
    local msg="no fresh LAN copy loaded for ${age_h} hours (limit ${STALE_HOURS})"
    echo "$(date -u '+%F %T') $msg" > "$ROOT/ALERT"
    logger -p user.err -t mims-mirror "$msg" 2> /dev/null || true
    log "ALERT: $msg"
    return 1
  fi
}

status() {
  if [ -f "$ROOT/LAST_LOADED" ]; then
    read -r stamp patients loaded < "$ROOT/LAST_LOADED" || true
    echo "Last copy loaded: LAN copy $stamp (PKT), $patients patients, loaded $(cut -d' ' -f3- "$ROOT/LAST_LOADED") UTC"
  else
    echo "No copy loaded yet."
  fi
  [ -f "$ROOT/ALERT" ] && echo "ALERT: $(cat "$ROOT/ALERT")"
  echo "Waiting to load: $(ls -1 "$INCOMING" 2> /dev/null | grep -cE '\.sql\.gz$' || true)"
  echo "Copies kept: $(ls -1 "$COPIES" 2> /dev/null | grep -cE '\.sql\.gz$' || true)"
  pgv "$MIRROR_DB" <<< "SELECT 'In $MIRROR_DB: ' || patients || ' patients, LAN copy of ' || lan_copied_at FROM mirror_info;" 2> /dev/null || echo "$MIRROR_DB does not exist yet."
}

add_key() {
  local key="${1:-}"
  [ "$(id -u)" -eq 0 ] || die "run add-key as root"
  [[ "$key" =~ ^ssh-(ed25519|rsa)\ [A-Za-z0-9+/=]+ ]] || die "pass the LAN server's public key (printed by lan-cloud-push.sh setup)"
  id "$MIRROR_USER" > /dev/null 2>&1 || die "run setup first"
  local home; home=$(getent passwd "$MIRROR_USER" | cut -d: -f6)
  echo "command=\"MIRROR_ROOT=$ROOT $INSTALLED receive\",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty $key" > "$home/.ssh/authorized_keys"
  chown "$MIRROR_USER" "$home/.ssh/authorized_keys"
  chmod 0600 "$home/.ssh/authorized_keys"
  log "the LAN key may now upload copies (and nothing else)"
}

setup() {
  local key="${1:-}"
  [ "$(id -u)" -eq 0 ] || die "run setup as root"
  docker inspect "$PG_CONTAINER" > /dev/null 2>&1 || die "database container $PG_CONTAINER not found (set PG_CONTAINER=...)"
  id "$MIRROR_USER" > /dev/null 2>&1 || useradd --create-home --shell /bin/sh "$MIRROR_USER"
  passwd -l "$MIRROR_USER" > /dev/null
  install -m 0755 "$0" "$INSTALLED"
  mkdir -p "$INCOMING" "$COPIES"
  chown "$MIRROR_USER" "$INCOMING"
  chmod 0700 "$INCOMING" "$COPIES"
  chmod 0711 "$ROOT"
  local home; home=$(getent passwd "$MIRROR_USER" | cut -d: -f6)
  install -d -m 0700 -o "$MIRROR_USER" "$home/.ssh"
  touch "$LOG"
  chmod 0666 "$LOG"
  cat > /etc/cron.d/mims-cloud-mirror <<CRON
*/5 * * * * root $INSTALLED apply > /dev/null 2>&1
17 * * * * root $INSTALLED check > /dev/null 2>&1
CRON
  log "set up: account $MIRROR_USER may only upload into $INCOMING; copies load into $MIRROR_DB every 5 minutes; $PROTECTED_DB untouched"
  if [ -n "$key" ]; then add_key "$key"; else echo "Next: sudo bash $0 add-key \"<key printed by lan-cloud-push.sh setup>\""; fi
}

case "${1:-}" in
  receive) receive ;;
  apply) apply ;;
  check) check ;;
  status) status ;;
  setup) setup "${2:-}" ;;
  add-key) add_key "${2:-}" ;;
  *) sed -n '2,12p' "$0"; exit 2 ;;
esac
