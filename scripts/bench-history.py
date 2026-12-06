#!/usr/bin/env python3
"""Compare two release binaries via the authenticated History API on loopback.

Requests ask for gzip, as browsers do. An identity body larger than the
server's 32 KiB send buffer waits on the loopback client's delayed ACKs, in
steps of about 40 ms that have nothing to do with the server's work.
"""

import argparse
from contextlib import contextmanager, ExitStack, closing
import gzip
import http.client
import json
import math
import os
from pathlib import Path
import secrets
import shutil
import socket
import sqlite3
import statistics
import subprocess
import tempfile
import time

DAY = 86_400
EVENTS = 84_000
COLS = ("cpu", "load1", "mem", "swap", "disk", "net_rx", "net_tx", "temp")


def seed(db_path, end):
    w60, w600 = end - 17 * 60, end - 20 * 60

    def values(ts):
        n = ts // 15 % 100
        return (n * 100, n * 3, 2**30 + n * 2**23, n * 2**19, 5000 + n,
                n * 2**14, n * 2**15, 400 + n if n < 80 else None)

    with closing(sqlite3.connect(db_path)) as db, db:
        db.executemany("INSERT INTO kv(key, value) VALUES (?, ?)",
                       [("hist.w60", str(w60)), ("hist.w600", str(w600))])
        db.executemany(
            f"INSERT INTO sys_samples(ts,{','.join(COLS)}) VALUES ({','.join('?' * 9)})",
            ((ts, *values(ts)) for ts in range(end - DAY // 4, end + 1, 15)),
        )
        roll_cols = ",".join(f"{col},{col}_x" for col in COLS)
        for step, start, stop in [(60, end - 7 * DAY, w60), (600, end - 30 * DAY, w600)]:
            rows = (
                (step, ts, step // 15, *(x for v in values(ts)
                  for x in (v, None if v is None else v + 1)))
                for ts in range(start, stop, step)
            )
            db.executemany(
                f"INSERT INTO sys_roll(res,ts,n,{roll_cols}) VALUES ({','.join('?' * 19)})",
                rows,
            )

        def events():
            for index in range(EVENTS):
                ts = end - (EVENTS - index) * 7
                # Keep starts away from moving day boundaries during the run.
                start = index % 3 == 0 and 3 * 3600 < (end - ts) % DAY < 21 * 3600
                kind = "container.start" if start else "container.health"
                level = "info" if start or index % 4 else "warn"
                yield ts, kind, level, f"service-{index % 150:03d}", "Synthetic container event"

        db.executemany(
            "INSERT INTO events(ts,kind,level,subject,detail) VALUES (?,?,?,?,?)", events()
        )


def environment(directory):
    env = {key: value for key, value in os.environ.items() if not key.startswith("RH_")}
    env.update(RH_DATA_DIR=str(directory), RH_DOCKER_SOCKET=str(directory / "no-docker.sock"))
    return env


def request(conn, path, method="GET", body=None, headers=None):
    conn.request(method, path, body, headers or {})
    response = conn.getresponse()
    data = response.read()
    if response.status != 200:
        raise RuntimeError(f"{path} returned HTTP {response.status}: {data[:200]!r}")
    return data, response.headers


@contextmanager
def server(binary, directory, password):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    address = f"127.0.0.1:{port}"
    env = environment(directory)
    env["RH_LISTEN"] = address
    with tempfile.TemporaryFile() as log, subprocess.Popen(
        [binary, "serve"], env=env, stdout=log, stderr=log
    ) as process, closing(http.client.HTTPConnection("127.0.0.1", port, timeout=5)) as conn:
        try:
            deadline = time.monotonic() + 5
            while True:
                try:
                    request(conn, "/healthz")
                    break
                except ConnectionRefusedError:
                    conn.close()
                    if process.poll() is not None or time.monotonic() >= deadline:
                        log.seek(0)
                        raise RuntimeError(log.read().decode(errors="replace")) from None
                    time.sleep(0.02)
            _, headers = request(
                conn, "/api/login", "POST",
                json.dumps({"username": "bench", "password": password}),
                {"Origin": f"http://{address}", "Content-Type": "application/json"},
            )
            cookie = headers["Set-Cookie"].split(";", 1)[0]
            yield conn, {"Cookie": cookie, "Accept-Encoding": "gzip"}
        finally:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()


def bench(before, after, root, pairs):
    fixture = root / "fixture"
    fixture.mkdir()
    (fixture / "config.toml").write_text("[history]\nenabled = false\n")
    password = secrets.token_urlsafe(24)
    subprocess.run(
        [before, "set-password", "bench"], input=password + "\n",
        text=True, check=True, env=environment(fixture), stdout=subprocess.DEVNULL,
    )
    end = int(time.time()) // 600 * 600 - 1800
    seed(fixture / "hobnail.db", end)
    workloads = [
        ("1h History", 3600, ""),
        ("24h History", DAY, ""),
        ("24h History + compare", DAY, "&cmp=1"),
        ("7d History", 7 * DAY, ""),
        ("30d History", 30 * DAY - 3600, ""),
        ("5min historical zoom", 300, ""),
        ("24h event pagination", DAY, f"&metric=none&level=all&before={EVENTS}"),
        ("1h CPU widget (control)", 3600, "&metric=cpu"),
    ]
    for name, seconds, extra in workloads:
        # Use a fresh copy per workload so maintenance from an earlier case
        # cannot alter the later case's sample or event indexes.
        with tempfile.TemporaryDirectory(dir=root) as tmp, ExitStack() as stack:
            clients = []
            for side, binary in enumerate((before, after)):
                directory = Path(tmp) / str(side)
                shutil.copytree(fixture, directory)
                clients.append(stack.enter_context(server(binary, directory, password)))
            to = end - 4 * 3600 if seconds == 300 else end
            path = f"/api/v1/history?from={to - seconds}&to={to}{extra}"
            samples = [[], []]
            for pair in range(pairs + 8):
                for side in (pair % 2, 1 - pair % 2):
                    conn, headers = clients[side]
                    start = time.perf_counter_ns()
                    data, sent = request(conn, path, headers=headers)
                    elapsed_ms = (time.perf_counter_ns() - start) / 1_000_000
                    if pair >= 8:
                        samples[side].append(elapsed_ms)
                    elif pair == 0:
                        if sent["Content-Encoding"] == "gzip":
                            data = gzip.decompress(data)
                        response = json.loads(data)
                        response.pop("now")
                        if side == 0:
                            expected = response
                        elif response != expected:
                            changed = sorted(
                                key for key in expected.keys() | response.keys()
                                if expected.get(key) != response.get(key)
                                or (key in expected) != (key in response)
                            )
                            raise RuntimeError(f"{name}: response differs in {', '.join(changed)}")
        yield name, dict(zip(("before", "after"), samples))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    parser.add_argument("--pairs", type=int, default=120)
    parser.add_argument("--samples", type=Path, help="write latency samples as JSON")
    args = parser.parse_args()
    if args.pairs < 1:
        parser.error("--pairs must be positive")
    results = {}
    with tempfile.TemporaryDirectory(prefix="hobnail-bench-history-") as tmp:
        for name, samples in bench(args.before.resolve(), args.after.resolve(), Path(tmp), args.pairs):
            results[name] = samples
            print(name, flush=True)
            for side, ms in samples.items():
                p95 = sorted(ms)[math.ceil(0.95 * len(ms)) - 1]
                print(f"  {side:6} p50 {statistics.median(ms):7.3f} ms | p95 {p95:7.3f} ms", flush=True)
    if args.samples:
        args.samples.write_text(json.dumps(results, indent=2) + "\n")


if __name__ == "__main__":
    main()
