#!/bin/sh
# Upgrade path check: data made by an older release must keep working in a
# newer build, with no manual step.
#   scripts/upgrade-check.sh <old image> <new image> [port]
# e.g.
#   scripts/upgrade-check.sh ghcr.io/rami-0/hobnail:0.1.0 hobnail:candidate
# Starts <old image> on a fresh temp data dir (127.0.0.1:<port>, default
# 3398), creates the owner, a board and a bookmark-like board rename through
# the API, then stops it and starts <new image> on the same data dir.
# Checks after the upgrade: /healthz answers, the old session cookie is
# still signed in, the password still signs in, the board is still there
# with its name, the schema version did not go down, and the new server
# logged no error. Never touches port 3200 or the container "hobnail".
# Needs docker, curl and jq. Exit 0 on success; the data dir and both
# servers' logs are kept on failure.
# Image arguments are opaque Docker references, including tag@sha256:digest.
set -eu
[ $# -ge 2 ] || { echo "usage: $0 <old image> <new image> [port]" >&2; exit 2; }
old=$1; new=$2; port=${3:-3398}
case $port in ''|*[!0-9]*|3200) echo "upgrade-check: bad port $port" >&2; exit 2 ;; esac
name=hobnail-upgrade-$port
base=http://127.0.0.1:$port
tmp=$(mktemp -d "${TMPDIR:-/tmp}/hobnail-upgrade.XXXXXX")
mkdir -p "$tmp/data"
jar=$tmp/cookies
pw=$(head -c 24 /dev/urandom | base64 | tr -d '/+=' | cut -c1-20)
failed=1

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  if [ "$failed" = 0 ]; then rm -rf "$tmp"; else echo "upgrade-check: kept $tmp (data/, old.log, new.log)" >&2; fi
}
trap cleanup EXIT
fail() { echo "FAIL $*" >&2; exit 1; }
ok() { echo "ok   $*"; }

start() { # image
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker run -d --name "$name" -u "$(id -u):$(id -g)" --read-only --tmpfs /tmp:size=8m \
    -v "$tmp/data":/data -e RH_SETUP_CODE="$pw" -e RH_LISTEN=0.0.0.0:3200 -p "127.0.0.1:$port:3200" "$1" >/dev/null
  i=0
  until curl -fsS "$base/healthz" >/dev/null 2>&1; do
    i=$((i + 1)); [ $i -lt 100 ] || { docker logs "$name" >&2; fail "$1 did not answer /healthz in 20 s"; }
    sleep 0.2
  done
}
# api METHOD PATH [JSON] -> body on stdout, status in $tmp/status
api() {
  csrf=$(cat "$tmp/csrf" 2>/dev/null || true)
  curl -sS -o "$tmp/body" -w '%{http_code}' -b "$jar" -c "$jar" -X "$1" \
    -H "Origin: $base" -H 'Content-Type: application/json' ${csrf:+-H "X-RH-CSRF: $csrf"} \
    ${3:+--data "$3"} "$base$2" >"$tmp/status"
  cat "$tmp/body"
}
status() { cat "$tmp/status"; }
schema() { # user_version of the data dir's database, read in a throwaway container
  # A copy, so the check never writes to the data dir (SQLite would recover
  # the WAL into it).
  docker run --rm -v "$tmp/data":/data:ro alpine:3.20 \
    sh -c 'apk add -q --no-cache sqlite >/dev/null && cp -r /data /copy && sqlite3 /copy/hobnail.db "PRAGMA user_version"'
}

echo "== $old on a fresh data dir ($base)"
start "$old"
old_version=$(docker exec "$name" /hobnail version | head -1); ok "$old_version"
api GET /api/v1/session | jq -e '.owner_exists == false' >/dev/null || fail "fresh instance already has an owner"
creds=$(jq -n --arg p "$pw" '{username: "upgrade", password: $p, setup_code: $p}')
api POST /api/v1/onboarding/owner "$creds" | jq -r '.csrf' >"$tmp/csrf"
[ "$(status)" -lt 300 ] || fail "create owner on $old: HTTP $(status)"
ok "owner created"
api POST /api/v1/boards '{"name":"Upgrade check"}' >"$tmp/board.json"
board=$(jq -r '.id // empty' "$tmp/board.json")
[ "$(status)" -lt 300 ] && [ -n "$board" ] || fail "create board on $old: HTTP $(status) $(cat "$tmp/body")"
ok "board $board created"
rename=$(jq -c '{version, position, name: "Upgrade check, renamed"}' "$tmp/board.json")
api PATCH "/api/v1/boards/$board" "$rename" >/dev/null
[ "$(status)" -lt 300 ] || fail "rename board on $old: HTTP $(status) $(cat "$tmp/body")"
ok "board renamed"
docker stop -t 10 "$name" >/dev/null
docker logs "$name" >"$tmp/old.log" 2>&1
before=$(schema); ok "schema version $before written by $old"

echo "== $new on the same data dir"
start "$new"
new_version=$(docker exec "$name" /hobnail version | head -1); ok "$new_version"
api GET /api/v1/session | jq -e '.user != null' >/dev/null || fail "the session from $old is not signed in after the upgrade: $(cat "$tmp/body")"
ok "old session still signed in"
api GET /api/v1/boards | jq -e --arg id "$board" '[.. | objects | select(.id? == $id and .name? == "Upgrade check, renamed")] | length > 0' >/dev/null \
  || fail "board $board missing or renamed after the upgrade: $(cat "$tmp/body")"
ok "board kept its name"
rm -f "$jar" "$tmp/csrf"
api POST /api/login "$creds" | jq -r '.csrf' >"$tmp/csrf"
[ "$(status)" -lt 300 ] || fail "sign in with the password after the upgrade: HTTP $(status)"
ok "password signs in"
api GET "/api/v1/boards/$board" >/dev/null
[ "$(status)" = 200 ] || fail "read board after the upgrade: HTTP $(status)"
ok "board readable"
docker logs "$name" >"$tmp/new.log" 2>&1
if grep -E '"level":"(error|panic)"' "$tmp/new.log" >&2; then fail "the upgraded server logged errors"; fi
ok "no errors in the new server's log"
docker stop -t 10 "$name" >/dev/null
after=$(schema)
[ "$after" -ge "$before" ] || fail "schema version went down: $before -> $after"
ok "schema version $before -> $after"
failed=0
echo "upgrade-check: pass ($old -> $new)"
