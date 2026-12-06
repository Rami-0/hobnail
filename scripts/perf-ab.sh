#!/bin/sh
# Compare two builds' page loads side by side, on a busy machine too.
#   scripts/perf-ab.sh <image A> <image B> <pairs> "<route> <profile> <latency ms> <warm 0|1>" ...
# e.g.
#   scripts/perf-ab.sh hobnail-perf:main hobnail-perf:try 12 \
#     "/app/containers desktop 0 0" "/app/containers phone 40 0" "/app/host desktop 0 1"
# Starts A on fake instance 3396 and B on 3397 (web/e2e/fake-instance.sh,
# 150 fake containers), then for each scenario loads the route once on A,
# once on B, <pairs> times, alternating, with web/e2e/waterfall.mjs in the
# e2e container. Prints the median LCP, FCP and longest task of each side.
# Alternating matters: other work on the host slows both sides alike, and
# single runs here vary by up to 30 % (docs/measurements.md). Both instances
# are removed at the end. Image names must not be the live `hobnail` ones.
set -eu
[ $# -ge 4 ] || { echo "usage: $0 <image A> <image B> <pairs> \"<route> <profile> <latency> <warm>\" ..." >&2; exit 2; }
dir=$(cd "$(dirname "$0")/.." && pwd)
A=$1; B=$2; N=$3; shift 3
for img in "$A" "$B"; do case $img in hobnail|hobnail:*) echo "perf-ab: tag a copy of $img" >&2; exit 2 ;; esac; done
HB_PASSWORD=$(head -c 24 /dev/urandom | base64 | tr -d '/+=' | cut -c1-24)
export HB_PASSWORD
tmp=$(mktemp -d "${TMPDIR:-/tmp}/hobnail-perf-ab.XXXXXX")
stop() {
  "$dir/web/e2e/fake-instance.sh" stop 3396 </dev/null >/dev/null 2>&1 || true
  "$dir/web/e2e/fake-instance.sh" stop 3397 </dev/null >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap stop EXIT
"$dir/web/e2e/fake-instance.sh" start "$A" 3396 </dev/null >/dev/null
"$dir/web/e2e/fake-instance.sh" start "$B" 3397 </dev/null >/dev/null
sleep 5 # let both take their first stats samples

med() { sort -n | awk '{a[NR]=$1} END {if (NR==0) print "-"; else print a[int((NR+1)/2)]}'; }
echo "A = $A, B = $B, $N pairs per scenario, median ms"
printf '%-18s %-7s %4s %4s | %-15s | %-15s | %-15s\n' route profile lat warm "LCP A / B" "FCP A / B" "longtask A / B"
for scenario in "$@"; do
  # shellcheck disable=SC2086
  set -- $scenario
  route=$1; profile=$2; latency=$3; warm=$4
  : >"$tmp/a"; : >"$tmp/b"
  i=0
  while [ "$i" -lt "$N" ]; do
    for side in a b; do
      port=3396; [ "$side" = b ] && port=3397
      LATENCY=$latency WARM=$warm E2E_ENV="LATENCY WARM" \
        "$dir/scripts/e2e.sh" web/e2e/waterfall.mjs "http://127.0.0.1:$port" "$route" "$profile" 1 </dev/null 2>/dev/null \
        | sed -n 's/^RESULT //p' >>"$tmp/$side"
    done
    i=$((i + 1))
  done
  for k in lcp fcp long; do
    eval "${k}_a=\$(jq .$k \"\$tmp/a\" | med)"; eval "${k}_b=\$(jq .$k \"\$tmp/b\" | med)"
  done
  # shellcheck disable=SC2154
  printf '%-18s %-7s %4s %4s | %6s / %-6s | %6s / %-6s | %6s / %-6s  (n=%s/%s)\n' "$route" "$profile" "$latency" "$warm" \
    "$lcp_a" "$lcp_b" "$fcp_a" "$fcp_b" "$long_a" "$long_b" "$(wc -l <"$tmp/a" | tr -d ' ')" "$(wc -l <"$tmp/b" | tr -d ' ')"
done
