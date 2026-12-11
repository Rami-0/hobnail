#!/bin/sh
# The README's "Try it in one minute" commands, run as written: each ```sh
# block in that section starts a container that must answer /healthz.
#   scripts/try-it-check.sh [image ...]
# Each block runs with the image it names (the published release, so the
# documented tag exists and starts), then once more with each image given
# (e.g. the build under test). Only two things change: the container runs
# detached under a fixed name, and the host port is PORT (default 3390;
# 3200 is refused, it is the live instance), the swap the README itself
# suggests when 3200 is taken. Exit status 1 if any run fails.
# Image arguments are opaque Docker references, including tag@sha256:digest.
set -eu
dir=$(cd "$(dirname "$0")/.." && pwd)
port=${PORT:-3390}
[ "$port" != 3200 ] || { echo "try-it-check: refusing port 3200" >&2; exit 2; }
name=hobnail-try-it-$port
tmp=$(mktemp -d "${TMPDIR:-/tmp}/hobnail-try-it.XXXXXX")
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT

# One file per block, continuation lines joined.
awk -v out="$tmp/block" '
  /^## / { on = ($0 == "## Try it in one minute") ; next }
  on && /^```sh$/ { n++; inb = 1; next }
  inb && /^```$/ { inb = 0; next }
  inb { sub(/\\$/, ""); printf "%s ", $0 > (out n) }
' "$dir/README.md"
blocks=$(ls "$tmp"/block* 2>/dev/null || true)
[ -n "$blocks" ] || { echo "try-it-check: no sh blocks under \"## Try it in one minute\" in README.md" >&2; exit 1; }

failed=0
for block in $blocks; do
  cmd=$(tr -s " " <"$block" | sed "s/ *$//")
  case $cmd in
    "docker run --rm -p 127.0.0.1:3200:3200 "*) ;;
    *) echo "try-it-check: unexpected command shape: $cmd" >&2; exit 1 ;;
  esac
  documented=${cmd##* }
  case $documented in ghcr.io/rami-0/hobnail:*) ;; *) echo "try-it-check: the command does not end in a published image: $cmd" >&2; exit 1 ;; esac
  for image in "$documented" "$@"; do
    run="docker run -d --name $name ${cmd#docker run }"
    run=$(printf '%s' "$run" | sed "s|-p 127.0.0.1:3200:3200|-p 127.0.0.1:$port:3200|")
    run="${run% *} $image"
    echo "try-it-check: $run"
    docker rm -f "$name" >/dev/null 2>&1 || true
    ok=""
    if eval "$run" >/dev/null; then
      i=0
      while [ $i -lt 100 ]; do
        if curl -fsS "http://127.0.0.1:$port/healthz" >/dev/null 2>&1; then ok=1; break; fi
        i=$((i + 1)); sleep 0.2
      done
    fi
    if [ -n "$ok" ]; then
      echo "  ok: /healthz answers"
      # Older documented images predate setup codes. When a code is logged,
      # exercise the README's code-based owner creation too.
      code=$(docker logs "$name" 2>&1 | sed -n 's/.*"setup_code":"\([A-Za-z0-9_-]*\)".*/\1/p' | tail -n 1)
      if [ -n "$code" ]; then
        body=$(printf '{"username":"tryout","password":"tryout-fixture-password","setup_code":"%s"}' "$code")
        if curl -fsS -H "Origin: http://127.0.0.1:$port" -H 'Content-Type: application/json' \
          --data "$body" "http://127.0.0.1:$port/api/v1/onboarding/owner" >/dev/null; then
          echo "  ok: startup code creates the owner"
        else
          echo "  FAIL: startup code could not create owner"; failed=1
        fi
      fi
    else echo "  FAIL: no /healthz answer"; docker logs "$name" 2>&1 | tail -n 20 | sed 's/^/    /'; failed=1
    fi
    docker rm -f "$name" >/dev/null 2>&1 || true
  done
done
exit $failed
