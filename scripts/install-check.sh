#!/bin/sh
# Offline installer checks. Sources functions only and mocks Docker; no service
# or release downloads are touched. Run: sh scripts/install-check.sh
# Variables below are read by the dynamically sourced installer functions.
# shellcheck disable=SC2034
set -eu
root=$(CDPATH='' cd -- "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT INT TERM
sed '$d' "$root/scripts/install.sh" > "$work/functions"
# shellcheck disable=SC1091
. "$work/functions"
TMP=$work/staging DIR=$work/install mk='' BIND='' YES=1
mkdir -p "$TMP" "$DIR"
fail() { printf 'FAIL %s\n' "$*" >&2; exit 1; }
# Called only by compose_supported in these tests.
docker() { printf '%s\n' "$TEST_COMPOSE"; }
for TEST_COMPOSE in 2.24.0 v2.24.7 2.99.0 3.0.0 5.1.4; do compose_supported; done
for TEST_COMPOSE in 2.23.9 v1.29.2 invalid; do
  if (compose_supported) > "$work/error" 2>&1; then fail "accepted old/invalid Compose $TEST_COMPOSE"; fi
  grep -q '2.24.0' "$work/error" || fail 'missing version guidance'
done
for bind in 192.168.1.10 100.64.0.10 127.0.0.1 ::1 fd00::1 2001:db8::10 2001:db8:1:2:3:4:5:6; do
  valid_bind "$bind" || fail "valid IP refused: $bind"
done
for bind in '' 0.0.0.0 000.0.0.0 256.1.1.1 192.168.1 hostname :: ::0 :::1 1:::2 1::2::3 :1:2:3:4:5:6:7 1:2:3:4:5:6:7: 1:2:3:4:5:6:7:8:9 '192.168.1.10"' 'fd00::1%eth0'; do
  if valid_bind "$bind"; then fail "invalid IP accepted: $bind"; fi
done
# No prompt with redirected stdin, even if a controlling terminal exists.
YES=0
choose_docker_bind < /dev/null
[ ! -e "$DIR/compose.override.yaml" ] || fail 'unattended default opened network access'
BIND=192.168.1.10,fd00::1
choose_docker_bind < /dev/null
grep -q '"192.168.1.10:3200:3200"' "$DIR/compose.override.yaml" || fail 'missing IPv4 port'
grep -q '"\[fd00::1\]:3200:3200"' "$DIR/compose.override.yaml" || fail 'missing IPv6 port'
# Compose config is local validation only; it does not contact the daemon.
command docker compose -f "$root/deploy/compose.yaml" -f "$DIR/compose.override.yaml" config > "$work/compose"
for bind in 127.0.0.1 192.168.1.10 fd00::1; do
  grep -q "$bind" "$work/compose" || fail "Compose lost bind $bind"
done
printf '    environment:\n      RH_ALLOWED_HOSTS: dashboard.example.com\n' >> "$DIR/compose.override.yaml"
cp "$DIR/compose.override.yaml" "$work/custom"
BIND='' HOBNAIL_UPGRADING=1
choose_docker_bind < /dev/null
cmp "$work/custom" "$DIR/compose.override.yaml" || fail 'upgrade changed local override'
BIND=100.64.0.10
choose_docker_bind < /dev/null
cmp "$work/custom" "$DIR/compose.override.yaml" || fail 'preset bind changed an upgrade override'
HOBNAIL_UPGRADING=''
if (choose_docker_bind) > "$work/error" 2>&1; then fail 'explicit bind overwrote existing override'; fi
rm "$DIR/compose.override.yaml"
for BIND in '192.168.1.10,' ',192.168.1.10' '192.168.1.10,wrong'; do
  if (choose_docker_bind) > "$work/error" 2>&1; then fail 'accepted invalid address list'; fi
  [ ! -e "$DIR/compose.override.yaml" ] || fail 'partial override saved'
done
printf '%s\n' '{"msg":"owner setup required","setup_code":"fixture-setup-code"}' | show_setup_code > "$work/code"
grep -q 'Owner setup code: fixture-setup-code' "$work/code" || fail 'code not shown'
printf '%s\n' '{"msg":"starting"}' | show_setup_code > "$work/code"
[ ! -s "$work/code" ] || fail 'printed code without a setup log'
printf 'ok installer: Compose versions, address validation, unattended default, persistent override, setup code\n'
