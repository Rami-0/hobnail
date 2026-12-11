#!/bin/sh
# Isolated installer helper checks: no Docker or release changes.
set -eu
dir=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
sed '/^main "\$@"$/d' "$dir/scripts/install.sh" > "$tmp/helpers"
# shellcheck disable=SC1091
. "$tmp/helpers"
export MODE=docker
export run=""
export CTR=reference-check
digest=sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
for ref in "ghcr.io/rami-0/hobnail:1.2.3" "ghcr.io/rami-0/hobnail:1.2.3@$digest"; do
  # Exercise the shipped multi-service file, including its optional mock.
  sed "s|image: ghcr.io/rami-0/hobnail:.*|image: $ref|" "$dir/deploy/compose.yaml" > "$tmp/compose.yaml"
  [ "$(compose_image "$tmp/compose.yaml")" = "$ref" ]
  docker() {
    case $1 in exec) return 1 ;; inspect) printf '%s\n' "$ref" ;; *) return 1 ;; esac
  }
  [ "$(installed_version)" = v1.2.3 ]
done
printf 'services: {}\n' > "$tmp/compose.yaml"
if (compose_image "$tmp/compose.yaml") 2>/dev/null; then exit 1; fi
printf 'installer image reference checks passed\n'
