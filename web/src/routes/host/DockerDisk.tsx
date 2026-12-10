// The Host page's "What can I reclaim?" section: Docker's disk use as
// `docker system df` sums it, the largest unused images and the prune
// commands to copy. Read only; Hobnail never runs them. Docker is asked
// when the section first comes into view (it can take seconds on a big
// host), never on the page's first paint.
import { HardDriveIcon, RefreshCwIcon, ServerOffIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DockerDisk as DiskView } from "../../api/gen/DockerDisk.ts";
import { api } from "../../api/session.ts";
import { useRoute } from "../../app/router.ts";
import { bytes } from "../../format/index.ts";
import { serverNow, useReached } from "../../live/index.ts";
import { Button } from "../../ui/Button.tsx";
import { CopyCommand } from "../../ui/CopyCommand.tsx";
import { EmptyState, Note } from "../../ui/Note.tsx";
import { RelativeTime } from "../../ui/RelativeTime.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { DISK_ID, DISK_PATH, diskRows, headline, nextAsk, partial, pruneCommands, totalSize } from "./disk.ts";

/** `at`: when it arrived, in server time. */
type Failure = { kind: "unreachable" | "slow" | "forbidden" | "other"; message: string; at: number };

const KIND: Record<string, Failure["kind"]> = { docker_unavailable: "unreachable", docker_timeout: "slow", docker_disk_forbidden: "forbidden" };

function useDockerDisk() {
  const [data, setData] = useState<DiskView | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const life = useRef<AbortController | null>(null);
  useEffect(() => () => life.current?.abort(), []);
  const load = useCallback((refresh: boolean) => {
    life.current?.abort();
    const lifetime = new AbortController();
    life.current = lifetime;
    setBusy(true);
    void api.get<DiskView>(refresh ? `${DISK_PATH}?refresh=1` : DISK_PATH, { signal: lifetime.signal }).then((res) => {
      if (lifetime.signal.aborted) return;
      setBusy(false);
      if (res.kind === "ok") { setData(res.data); setFailure(null); return; }
      const code = "code" in res ? res.code : undefined;
      setFailure({
        kind: (code && KIND[code]) || "other",
        message: res.message,
        at: serverNow(),
      });
    });
  }, []);
  return { data, failure, busy, load };
}

export function DockerDisk() {
  const { data, failure, busy, load } = useDockerDisk();
  const { hash } = useRoute();
  const box = useRef<HTMLElement>(null);
  const [started, setStarted] = useState(false);
  // Asked once the section is near the viewport (or at once without an observer).
  useEffect(() => {
    const el = box.current;
    if (started || !el) return;
    if (typeof IntersectionObserver === "undefined") { setStarted(true); return; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setStarted(true);
    }, { rootMargin: "200px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [started]);
  useEffect(() => { if (started) load(false); }, [started, load]);
  // /app/host#docker-disk (the board tile, the palette): bring it into view.
  useEffect(() => {
    if (hash === `#${DISK_ID}`) box.current?.scrollIntoView({ block: "start" });
  }, [hash]);

  // One way to ask again: Measure again once there are figures, else Try
  // again. Each waits until the server would ask Docker (a minute after a
  // summary, ten seconds after a failure) and says so in visible text.
  const ready = useReached(nextAsk(data?.at ?? null, failure?.at ?? null)) && !busy;
  const wait = busy || ready ? null : failure ? "you can try again in a few seconds" : "you can measure again in a minute";
  // A refusing socket proxy is a setting: asking again does not help.
  const retry = failure?.kind === "forbidden" ? undefined
    : <Button size="sm" disabled={!ready} onClick={() => load(true)}>{busy ? "Trying…" : "Try again"}</Button>;
  // While Try again waits, the message says for how long (the button keeps its name).
  const waitLine = failure && !data && retry && wait ? ` ${wait.charAt(0).toUpperCase()}${wait.slice(1)}.` : "";
  return <section className="sec dd" id={DISK_ID} ref={box} aria-labelledby="dd-h" aria-busy={busy} data-testid="docker-disk">
    <div className="sec-h">
      <h2 id="dd-h">Docker disk</h2>
      <span className="grow" />
      {data && <span className="muted small">Measured <RelativeTime at={data.at} />{wait && <> · {wait}</>}</span>}
      {data && <Button size="sm" variant="ghost" icon={<RefreshCwIcon aria-hidden="true" />} disabled={!ready} onClick={() => load(true)}>{busy ? "Measuring…" : "Measure again"}</Button>}
    </div>
    {failure && (failure.kind === "unreachable" && !data
      ? <div className="card-list"><EmptyState compact level={3} icon={<ServerOffIcon aria-hidden="true" />} title="Docker is not reachable" testId="docker-disk-unreachable"
        actions={retry}>
        <p>Hobnail reads Docker’s disk use through its socket, and the socket did not answer.{waitLine}</p>
      </EmptyState></div>
      : <Note kind={failure.kind === "slow" ? "warn" : "bad"} testId="docker-disk-error"
        action={data ? undefined : retry}>
        {failure.kind === "slow" ? "Docker took too long to measure its disk use." : failure.message}
        {data && " Showing the last measurement."}
        {waitLine}
      </Note>)}
    {data ? <Summary data={data} /> : !failure && <div className="card-list dd-wait" role="status" aria-label="Measuring Docker’s disk use">
      <div className="dd-head"><Skeleton className="dd-sk-big" /><Skeleton /></div>
      <div className="sk-rows dd-sk"><Skeleton /><Skeleton /><Skeleton /><Skeleton /></div>
    </div>}
  </section>;
}

function Summary({ data }: { data: DiskView }) {
  const s = data.summary;
  const rows = diskRows(s);
  const commands = pruneCommands(s);
  const total = totalSize(s);
  if (s.images.count + s.containers.count + s.volumes.count + s.build_cache.count === 0) {
    return <div className="card-list"><EmptyState compact level={3} tone="good" icon={<HardDriveIcon aria-hidden="true" />} title="Docker has nothing on disk yet" testId="docker-disk-empty">
      <p>No images, containers, volumes or build cache.</p>
    </EmptyState></div>;
  }
  return <>
    <div className="card-list">
      <div className="dd-head">
        <p className="dd-big" data-testid="docker-disk-headline">{headline(s)}</p>
        <p className="muted small">of {bytes(total)} Docker uses on this host{partial(s) ? ". Docker did not size everything, and what it did not size is left out." : "."}</p>
      </div>
      <ul className="dd-rows" aria-label="Disk use by kind">{rows.map((row) => <li className="line" key={row.key} data-key={row.key}>
        <span className="t">{row.label}<small>{row.detail}{row.unknown ? ", some not sized" : ""}</small></span>
        <span className="dd-bar" aria-hidden="true"><i style={{ width: `${(row.share * 100).toFixed(1)}%` }} /></span>
        <span className="dd-fig"><b className="num">{bytes(row.reclaimable)}</b><small>of {bytes(row.size)}</small></span>
      </li>)}</ul>
    </div>
    {s.unused_images.length > 0 && <div className="dd-block">
      <h3>Largest unused images</h3>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div className="card-list tw" role="region" aria-label="Largest unused images" tabIndex={0}><table className="tbl dd-images"><thead><tr>
        <th scope="col">Image</th><th scope="col" className="num">Size</th><th scope="col" className="num">Created</th>
      </tr></thead><tbody>{s.unused_images.map((image) => <tr key={image.tag}>
        <td><code>{image.tag}</code></td><td className="num">{bytes(image.size)}</td>
        <td className="num">{image.created > 0 ? <RelativeTime at={image.created} /> : "—"}</td>
      </tr>)}</tbody></table></div>
      {s.unused_image_count > s.unused_images.length && <p className="hint-line small">And {s.unused_image_count - s.unused_images.length} more unused images.</p>}
    </div>}
    <div className="dd-block">
      <h3>Commands</h3>
      <Note kind="info">Hobnail never runs these. Run them on the host; each asks before it removes anything.</Note>
      {commands.length ? <ul className="dd-cmds">{commands.map((c) => <li key={c.key}>
        <span className="dd-cmd-h"><b>{c.label}</b><small>{c.note}</small></span>
        <CopyCommand command={c.command} label={c.label} testId={`prune-${c.key}`} />
      </li>)}</ul> : <p className="hint-line small">Nothing to clean up.</p>}
    </div>
  </>;
}
