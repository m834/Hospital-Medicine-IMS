#!/usr/bin/env bash
# MIMS Desktop (counter app) update folder on the LAN server
#
#   sudo bash THIS_FILE setup    [APP_DIR]               one time: serve http://SERVER:8091/desktop-updates/ (backup + auto undo)
#   sudo bash THIS_FILE publish  BUILD_DIR [PERCENT]     give out the build in BUILD_DIR (its latest.yml + Setup exe + blockmap)
#   sudo bash THIS_FILE rollback VERSION                 give out an earlier published version again
#   sudo bash THIS_FILE status                           what is given out, and which counters checked in the last 24h
#   sudo bash THIS_FILE undo-setup STAMP [APP_DIR]       put back nginx.conf and docker-compose.yml saved by setup STAMP
#
# PERCENT (1-100) gives the update to that share of counters first; publish again with 100 for the rest.

set -euo pipefail

BACKUP_ROOT="${BACKUP_ROOT:-/root/mims-deploy-backups}"
KEEP_VERSIONS="${KEEP_VERSIONS:-3}"
NGINX_SVC=civil-nginx
MOUNT=/usr/share/nginx/desktop-updates

say()  { printf '\n\033[1m== %s\033[0m\n' "$*"; }
ok()   { printf '   ok    %s\n' "$*"; }
warn() { printf '   WARN  %s\n' "$*"; }
die()  { printf '\n\033[31mSTOP: %s\033[0m\n' "$*" >&2; exit 1; }

ACTION="${1:-status}"
[ "$(id -u)" -eq 0 ] || die "run as root (sudo)"
command -v docker >/dev/null || die "docker not found"
if docker compose version >/dev/null 2>&1; then COMPOSE="docker compose"
elif command -v docker-compose >/dev/null; then COMPOSE="docker-compose"
else die "neither 'docker compose' nor 'docker-compose' found"; fi

find_app_dir() {
  local dir="${1:-${APP_DIR:-}}"
  if [ -z "$dir" ]; then
    dir=$(docker inspect "$NGINX_SVC" --format '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}' 2>/dev/null || true)
  fi
  if [ -z "$dir" ] || [ ! -f "$dir/docker-compose.yml" ]; then
    dir=$(grep -l "$NGINX_SVC" $(find /home /root /opt /srv -maxdepth 5 -name docker-compose.yml 2>/dev/null) 2>/dev/null | head -1 | xargs -r dirname || true)
  fi
  [ -n "$dir" ] && [ -f "$dir/docker-compose.yml" ] && [ -f "$dir/nginx.conf" ] || die "cannot find the app folder (docker-compose.yml + nginx.conf); pass it as the last argument"
  echo "$dir"
}

http_port() { local p; p=$(docker port "$NGINX_SVC" 80/tcp 2>/dev/null | head -1 | sed 's/.*://'); echo "${p:-8091}"; }
code() { curl -s -o /dev/null -m 10 -w '%{http_code}' "$@" || echo 000; }
sha512b64() { openssl dgst -sha512 -binary "$1" | base64 | tr -d '\n'; }
yml_get() { sed -n "s/^$2: *//p" "$1" | head -1 | tr -d "'\""; }

feed_dir() {
  local dir
  dir=$(docker inspect "$NGINX_SVC" --format "{{ range .Mounts }}{{ if eq .Destination \"$MOUNT\" }}{{ .Source }}{{ end }}{{ end }}" 2>/dev/null || true)
  [ -n "$dir" ] && [ -d "$dir" ] || die "the update folder is not set up yet; run: sudo bash $0 setup"
  echo "$dir"
}

check_site() {
  local port; port=$(http_port)
  local home api feed
  home=$(code "http://127.0.0.1:$port/")
  api=$(code "http://127.0.0.1:$port/api/v1/auth/profile")
  feed=$(code "http://127.0.0.1:$port/desktop-updates/ping.txt")
  echo "   site / -> $home   api profile -> $api   update folder -> $feed"
  [[ "$home" =~ ^(200|302|307|308)$ ]] && [ "$api" = 401 ] && [ "$feed" = 200 ]
}

setup() {
  local app; app=$(find_app_dir "${1:-}")
  cd "$app"
  local stamp; stamp=$(date +%Y%m%d-%H%M%S)
  local bk="$BACKUP_ROOT/desktop-updates-$stamp"

  say "App folder: $app"
  if grep -q "location ^~ /desktop-updates/" nginx.conf && grep -q "$MOUNT" docker-compose.yml; then
    ok "already set up"
    mkdir -p desktop-updates; date > desktop-updates/ping.txt
    check_site && ok "update folder answers" || warn "update folder does not answer; check: docker logs $NGINX_SVC"
    return
  fi

  say "Backup to $bk"
  mkdir -p "$bk"
  cp -p nginx.conf docker-compose.yml "$bk/"
  ok "nginx.conf and docker-compose.yml saved"

  say "Configure"
  mkdir -p desktop-updates
  date > desktop-updates/ping.txt
  chmod 755 desktop-updates

  restore() { cp -p "$bk/nginx.conf" "$bk/docker-compose.yml" .; }
  if ! python3 - "$MOUNT" <<'PY'
import re, sys
mount = sys.argv[1]
conf = open('nginx.conf').read()
block = f'''    location ^~ /desktop-updates/ {{
        alias {mount}/;
        autoindex off;
        add_header Cache-Control "no-cache" always;
    }}

'''
anchor = conf.find('    # Block access to sensitive files')
if anchor < 0:
    anchor = conf.rfind('}')
conf = conf[:anchor] + block + conf[anchor:]
open('nginx.conf', 'w').write(conf)

lines = open('docker-compose.yml').read().split('\n')
out, in_svc, done = [], False, False
for i, line in enumerate(lines):
    out.append(line)
    if re.match(r'^  civil-nginx:\s*$', line):
        in_svc = True
        continue
    if in_svc and re.match(r'^  \S', line):
        in_svc = False
    if in_svc and not done and re.match(r'^\s+- \./nginx\.conf:', line):
        indent = line[:len(line) - len(line.lstrip())]
        out.append(f'{indent}- ./desktop-updates:{mount}:ro')
        done = True
if not done:
    sys.exit('could not find the nginx.conf volume line under civil-nginx in docker-compose.yml')
open('docker-compose.yml', 'w').write('\n'.join(out))
PY
  then
    restore
    die "could not edit the configuration; nothing changed"
  fi
  ok "location /desktop-updates/ added to nginx.conf"
  ok "volume ./desktop-updates added to $NGINX_SVC"

  say "Restart $NGINX_SVC"
  if $COMPOSE up -d --no-deps "$NGINX_SVC" && sleep 3 && docker exec "$NGINX_SVC" nginx -t >/dev/null 2>&1 && check_site; then
    ok "done. Counters will look at http://<this server>:$(http_port)/desktop-updates/"
    echo "   to undo later: sudo bash $0 undo-setup $stamp"
  else
    warn "check failed; putting the old configuration back"
    restore
    $COMPOSE up -d --no-deps "$NGINX_SVC" || true
    sleep 3
    die "setup undone. Old nginx.conf and docker-compose.yml are back. See: docker logs $NGINX_SVC"
  fi
}

undo_setup() {
  local stamp="${1:-}"; [ -n "$stamp" ] || die "usage: $0 undo-setup STAMP [APP_DIR]"
  local bk="$BACKUP_ROOT/desktop-updates-$stamp"
  [ -f "$bk/nginx.conf" ] || die "no backup at $bk"
  local app; app=$(find_app_dir "${2:-}")
  cd "$app"
  cp -p "$bk/nginx.conf" "$bk/docker-compose.yml" .
  $COMPOSE up -d --no-deps "$NGINX_SVC"
  ok "nginx.conf and docker-compose.yml restored from $bk (the desktop-updates folder itself is left in place)"
}

publish() {
  local build="${1:-}" percent="${2:-100}"
  [ -n "$build" ] && [ -f "$build/latest.yml" ] || die "usage: $0 publish BUILD_DIR [PERCENT]   (BUILD_DIR holds latest.yml and the Setup exe)"
  [[ "$percent" =~ ^[0-9]+$ ]] && [ "$percent" -ge 1 ] && [ "$percent" -le 100 ] || die "PERCENT must be 1-100"
  local feed; feed=$(feed_dir)
  local version exe want got
  version=$(yml_get "$build/latest.yml" version)
  exe=$(yml_get "$build/latest.yml" path)
  [ -n "$version" ] && [ -f "$build/$exe" ] || die "latest.yml names '$exe' but it is not in $build"

  say "Check $exe ($version)"
  want=$(yml_get "$build/latest.yml" sha512)
  got=$(sha512b64 "$build/$exe")
  [ "$want" = "$got" ] || die "the exe does not match latest.yml (damaged copy?). Copy the files again."
  ok "checksum matches"

  say "Publish to $feed"
  cp "$build/$exe" "$feed/.$exe.part" && mv "$feed/.$exe.part" "$feed/$exe"
  [ -f "$build/$exe.blockmap" ] && cp "$build/$exe.blockmap" "$feed/$exe.blockmap"
  grep -v '^stagingPercentage:' "$build/latest.yml" > "$feed/latest-$version.yml"
  [ "$percent" -lt 100 ] && echo "stagingPercentage: $percent" >> "$feed/latest-$version.yml"
  cp "$feed/latest-$version.yml" "$feed/.latest.yml.part" && mv "$feed/.latest.yml.part" "$feed/latest.yml"
  chmod 644 "$feed"/*
  ok "version $version given out to ${percent}% of counters"

  ls -1t "$feed"/latest-*.yml 2>/dev/null | tail -n +"$((KEEP_VERSIONS + 1))" | while read -r old; do
    local v e; v=$(yml_get "$old" version); e=$(yml_get "$old" path)
    [ "$v" = "$version" ] && continue
    rm -f "$old" "$feed/$e"
    ok "removed old version $v (its blockmap is kept for smaller downloads)"
  done
  local port; port=$(http_port)
  [ "$(code "http://127.0.0.1:$port/desktop-updates/latest.yml")" = 200 ] && ok "http://127.0.0.1:$port/desktop-updates/latest.yml answers" || warn "latest.yml does not answer over http"
}

rollback() {
  local version="${1:-}"; [ -n "$version" ] || die "usage: $0 rollback VERSION"
  local feed; feed=$(feed_dir)
  [ -f "$feed/latest-$version.yml" ] || die "version $version is not kept here. Kept: $(ls "$feed"/latest-*.yml 2>/dev/null | sed 's/.*latest-//; s/\.yml$//' | tr '\n' ' ')"
  local exe; exe=$(yml_get "$feed/latest-$version.yml" path)
  [ -f "$feed/$exe" ] || die "$exe is missing; publish that build again instead"
  grep -v '^stagingPercentage:' "$feed/latest-$version.yml" > "$feed/.latest.yml.part" && mv "$feed/.latest.yml.part" "$feed/latest.yml"
  chmod 644 "$feed/latest.yml"
  ok "counters will move back to $version at their next check (within about 3 hours) and install it when closed or at night"
}

status() {
  local feed; feed=$(feed_dir)
  say "Given out"
  if [ -f "$feed/latest.yml" ]; then
    local share; share=$(yml_get "$feed/latest.yml" stagingPercentage)
    echo "   version $(yml_get "$feed/latest.yml" version)   share of counters: ${share:-100}%"
  else
    echo "   nothing published yet"
  fi
  echo "   kept: $(ls "$feed"/latest-*.yml 2>/dev/null | sed 's/.*latest-//; s/\.yml$//' | tr '\n' ' ')"
  say "Counters that checked in the last 24 hours"
  docker logs --since 24h "$NGINX_SVC" 2>&1 | awk '/GET \/desktop-updates\/latest\.yml/ {print $1}' | sort | uniq -c | sort -k2 | sed 's/^/   /' || true
}

case "$ACTION" in
  setup) setup "${2:-}" ;;
  undo-setup) undo_setup "${2:-}" "${3:-}" ;;
  publish) publish "${2:-}" "${3:-100}" ;;
  rollback) rollback "${2:-}" ;;
  status) status ;;
  *) die "unknown action '$ACTION' (setup | publish | rollback | status | undo-setup)" ;;
esac
