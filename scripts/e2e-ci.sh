#!/bin/sh
# Run the browser checks in web/e2e/ as one suite against a built image,
# each on its own fresh fake instance (web/e2e/fake-instance.sh: 150 fake
# containers, no real Docker access). Used by .github/workflows/e2e.yml and
# runnable on any machine with Docker:
#   scripts/e2e-ci.sh <hobnail image> [check ...]
# With no check names it runs SUITE below. Every check runs even after a
# failure; the exit status is 1 if any failed. Output (screenshots, JSON
# evidence, each check's log and instance log) goes to $OUT (default: a new
# dir under ${TMPDIR:-/tmp}), with summary.md at the top.
# PORT (default 3395) must be in 3395-3399 or 3400-3499 (disposable test instances).
set -eu
[ $# -ge 1 ] || { echo "usage: $0 <hobnail image> [check ...]" >&2; exit 2; }
image=$1; shift
dir=$(cd "$(dirname "$0")/.." && pwd)
port=${PORT:-3395}
case $port in 339[5-9]|34[0-9][0-9]) ;; *) echo "e2e-ci: PORT must be 3395-3399 or 3400-3499" >&2; exit 2 ;; esac
case $image in hobnail|hobnail:*) echo "e2e-ci: tag a copy of $image; the checks refuse the live image name" >&2; exit 2 ;; esac

# CI runs this suite in shards (.github/workflows/e2e.yml, matrix.checks):
# a check added here must also be added to one of the shards there.
# check | fake-instance options | extra env (NAME=value, space separated) | extra arguments
SUITE='
app-check      |                |
csp-check      |                | ONBOARDING_ONLY=1
a11y-check     |                | ONBOARDING_ONLY=1
a11y-check     |                |
setup-check    | --m2-fixtures  |
slice-check    |                |                  | svc001 svc002
pages-check    | --churn 12 --services |
settings-check |                |
security-check | --security-fixtures |
logs-check     | --log-fixtures | LOG_FIXTURES=1
board-check    |                |
disk-check     | --df-forbidden |
alerts-check   | --m2-fixtures  |
chunk-check    |                |
'
if [ $# -gt 0 ]; then
  SUITE=$(for c in "$@"; do echo "$SUITE" | grep -E "^$c +\|" || echo "$c | |"; done)
fi

OUT=${OUT:-$(mktemp -d "${TMPDIR:-/tmp}/hobnail-e2e-ci.XXXXXX")}
mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd)
HB_PASSWORD=$(head -c 24 /dev/urandom | base64 | tr -d '/+=' | cut -c1-24)
HB_SETUP_CODE=${HB_SETUP_CODE:-$(head -c 24 /dev/urandom | base64 | tr -d '/+=' | cut -c1-24)}
export HB_PASSWORD HB_SETUP_CODE
summary=$OUT/summary.md
printf '| Check | Result | Seconds |\n|---|---|---:|\n' >"$summary"
n=0

# Every command in the loop reads /dev/null: `docker run -i` would otherwise
# swallow the rest of the suite list from the loop's stdin.
stop() { "$dir/web/e2e/fake-instance.sh" stop "$port" </dev/null >/dev/null 2>&1 || true; }
trap stop EXIT

echo "$SUITE" | while IFS='|' read -r check opts envs extra; do
  check=$(echo "$check" | tr -d ' '); [ -n "$check" ] || continue
  n=$((n + 1)); label=$check
  env_label=$(printf '%s' "$envs" | awk '{$1=$1; print}')
  [ -z "$env_label" ] || label="$check ($env_label)"
  tag=$(printf '%02d-%s' "$n" "$check")
  mkdir -p "$OUT/$tag"
  start=$(date +%s); result=pass
  # shellcheck disable=SC2086
  if ! "$dir/web/e2e/fake-instance.sh" start "$image" "$port" $opts </dev/null >"$OUT/$tag/instance.log" 2>&1; then
    result="FAIL (instance did not start)"
  else
    # Docker has just added interfaces and port forwards for the instance;
    # a browser on the host network that starts meanwhile sees the change
    # and drops requests in flight (net::ERR_NETWORK_CHANGED, seen on CI).
    sleep 3
    args="http://127.0.0.1:$port"
    case " $opts " in *" --m2-fixtures "*) args="$args http://$(docker port "hobnail-p0-h-fd-$port" 8081/tcp | head -1)" ;; esac
    args="$args $extra"
    names=""; for kv in $envs; do export "${kv?}"; names="$names ${kv%%=*}"; done
    # The fake Docker's files (df-calls.json): the check reads them at /fake.
    fake_dir=$(docker inspect -f '{{ index .Config.Labels "io.hobnail.e2e.dir" }}' "hobnail-p0-h-fd-$port")/fake
    # shellcheck disable=SC2086
    if ! OUT="$OUT/$tag" E2E_ENV="$names" E2E_FAKE_DIR="$fake_dir" "$dir/scripts/e2e.sh" "web/e2e/$check.mjs" $args </dev/null >"$OUT/$tag/check.log" 2>&1; then
      result=FAIL
    fi
    for kv in $envs; do unset "${kv%%=*}"; done
    docker logs "hobnail-p0-h-$port" >>"$OUT/$tag/instance.log" 2>&1 || true
  fi
  stop
  secs=$(( $(date +%s) - start ))
  printf '| %s | %s | %s |\n' "$label" "$result" "$secs" >>"$summary"
  printf '%-36s %-8s %4ss\n' "$label" "$result" "$secs"
  [ "$result" = pass ] || { tail -n 15 "$OUT/$tag/check.log" | sed 's/^/    /'; touch "$OUT/failed"; }
done

echo; cat "$summary"; echo "e2e-ci: output in $OUT"
[ ! -f "$OUT/failed" ]
