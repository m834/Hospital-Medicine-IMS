#!/bin/sh
set -u

DEST="${BACKUP_DEST:-/root/civil-backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
CONTAINER="${PG_CONTAINER:-civil-postgres}"
RCLONE_REMOTE="${RCLONE_REMOTE:-}"

STAMP=$(date -u +%Y%m%d-%H%M)
DIR="$DEST/$STAMP"
log() { echo "$(date -u '+%F %T') [civil-backup] $*"; }

umask 077
mkdir -p "$DIR" || { log "cannot create $DIR"; exit 1; }

PGUSER=$(docker exec "$CONTAINER" printenv POSTGRES_USER) || { log "container $CONTAINER not reachable"; exit 1; }
DBS=$(docker exec "$CONTAINER" psql -U "$PGUSER" -d postgres -Atc \
  "select datname from pg_database where not datistemplate and datname <> 'postgres' order by 1") \
  || { log "cannot list databases"; exit 1; }

fail=0

if docker exec "$CONTAINER" pg_dumpall -U "$PGUSER" --globals-only > "$DIR/globals.sql"; then
  log "globals ok"
else
  log "globals FAILED"; fail=1
fi

for db in $DBS; do
  out="$DIR/$db.dump"
  if docker exec "$CONTAINER" pg_dump -U "$PGUSER" -d "$db" -Fc > "$out.part" \
     && docker exec -i "$CONTAINER" pg_restore -l < "$out.part" > /dev/null; then
    mv "$out.part" "$out"
    log "$db ok ($(du -h "$out" | cut -f1))"
  else
    rm -f "$out.part"
    log "$db FAILED"; fail=1
  fi
done

(cd "$DIR" && sha256sum ./* > SHA256SUMS)

find "$DEST" -mindepth 1 -maxdepth 1 -type d -mtime +"$((KEEP_DAYS - 1))" -exec rm -rf {} +

if [ -n "$RCLONE_REMOTE" ]; then
  if rclone copy "$DIR" "$RCLONE_REMOTE/$STAMP"; then
    rclone delete --min-age "${KEEP_DAYS}d" "$RCLONE_REMOTE" && rclone rmdirs --leave-root "$RCLONE_REMOTE"
    log "off-site copy ok -> $RCLONE_REMOTE/$STAMP"
  else
    log "off-site copy FAILED"; fail=1
  fi
fi

if [ "$fail" -eq 0 ]; then
  echo "$STAMP ok" > "$DEST/LAST_STATUS"
  log "done $STAMP"
else
  echo "$STAMP FAILED" > "$DEST/LAST_STATUS"
  log "finished with errors $STAMP"
fi
exit "$fail"
