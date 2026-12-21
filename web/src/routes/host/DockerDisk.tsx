// Host › Storage › Docker disk ("What can I reclaim?"): Docker's disk use
// as `docker system df` sums it, as one bar split by kind, with the
// largest unused images and the prune commands in sheets. Read only;
// Hobnail never runs them.
//
// Docker can take minutes to size everything on a big host, so the server
// never makes a request wait: before the first summary it answers
// `docker_measuring`, and later answers carry `measuring` while a newer
// one is on its way. Either way this polls every few seconds until done.
import { HardDriveIcon, RefreshCwIcon, ServerOffIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DockerDisk as DiskView } from "../../api/gen/DockerDisk.ts";
import { api } from "../../api/session.ts";
import { useRoute } from "../../app/router.ts";
import { bytes } from "../../format/index.ts";
import { serverNow, useReached } from "../../live/index.ts";
import { Button } from "../../ui/Button.tsx";
import { CopyCommand } from "../../ui/CopyCommand.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { EmptyState, Note } from "../../ui/Note.tsx";
import { RelativeTime } from "../../ui/RelativeTime.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { DISK_ID, DISK_PATH, diskRows, headline, nextAsk, partial, pruneCommands, totalSize, type DiskKey } from "./disk.ts";
import { Stack } from "./viz.tsx";

/** `at`: when it arrived, in server time. */
type Failure = { kind: "unreachable" | "slow" | "forbidden" | "other"; message: string; at: number };

const KIND: Record<string, Failure["kind"]> = { docker_unavailable: "unreachable", docker_timeout: "slow", docker_disk_forbidden: "forbidden" };
/** How often to ask while Docker measures. */
const POLL_MS = 4000;

function useDockerDisk() {
  const [data, setData] = useState<DiskView | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  /** Docker is measuring (the first summary, or a newer one). */
  const [measuring, setMeasuring] = useState(false);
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
      if (res.kind === "ok") { setData(res.data); setFailure(null); setMeasuring(res.data.measuring); return; }
      const code = "code" in res ? res.code : undefined;
      if (code === "docker_measuring") { setMeasuring(true); setFailure(null); return; }
      setMeasuring(false);
      setFailure({ kind: (code && KIND[code]) || "other", message: res.message, at: serverNow() });
    });
  }, []);
  // While Docker measures, ask again every few seconds (a plain read: it
  // never starts another measurement).
  useEffect(() => {
    if (!measuring || busy) return;
    const t = window.setTimeout(() => load(false), POLL_MS);
    return () => window.clearTimeout(t);
  }, [measuring, busy, load]);
  return { data, failure, measuring, busy, load };
}

const COLORS: Record<DiskKey, string> = { images: "--ch-cpu", containers: "--sea", volumes: "--plum", build_cache: "--copper" };

export function DockerDisk() {
  const { data, failure, measuring, busy, load } = useDockerDisk();
  const { hash } = useRoute();
  const box = useRef<HTMLElement>(null);
  useEffect(() => { load(false); }, [load]);
  // /app/host?tab=storage#docker-disk (the board tile, the palette): bring it into view.
  useEffect(() => {
    if (hash === `#${DISK_ID}`) box.current?.scrollIntoView({ block: "start" });
  }, [hash]);

  // One way to ask again: Measure again once there are figures, else Try
  // again. Each waits until the server would ask Docker (a minute after a
  // summary, ten seconds after a failure).
  const ready = useReached(nextAsk(data?.at ?? null, failure?.at ?? null)) && !busy && !measuring;
  const retry = failure?.kind === "forbidden" ? undefined
    : <Button size="sm" disabled={!ready} onClick={() => load(true)}>{busy ? "Trying…" : "Try again"}</Button>;
  return <section className="sec dd" id={DISK_ID} ref={box} aria-labelledby="dd-h" aria-busy={measuring} data-testid="docker-disk">
    <div className="sec-h">
      <h2 id="dd-h">Docker disk</h2>
      <span className="grow" />
      {data && <span className="muted small" role="status">{measuring ? "Measuring again…" : <>Measured <RelativeTime at={data.at} /></>}</span>}
      {data && <Button size="sm" variant="ghost" icon={<RefreshCwIcon aria-hidden="true" />} disabled={!ready} onClick={() => load(true)}
        title={ready || measuring ? undefined : "You can measure again a minute after the last time"}>Measure again</Button>}
    </div>
    {failure && (failure.kind === "unreachable" && !data
      ? <div className="card-list"><EmptyState compact level={3} icon={<ServerOffIcon aria-hidden="true" />} title="Docker is not reachable" testId="docker-disk-unreachable" actions={retry}>
        <p>Hobnail reads Docker’s disk use through its socket, and the socket did not answer.</p>
      </EmptyState></div>
      : <Note kind={failure.kind === "slow" ? "warn" : "bad"} testId="docker-disk-error" action={data ? undefined : retry}>
        {failure.kind === "slow" ? "Docker took too long to measure its disk use." : failure.message}
      </Note>)}
    {data?.last_error && !measuring && <Note kind="warn" testId="docker-disk-stale">The last measurement failed ({data.last_error}) Showing the one before.</Note>}
    {data ? <Summary data={data} /> : !failure && <div className="card-list dd-wait" role="status" aria-label="Measuring Docker’s disk use">
      <div className="dd-head"><Skeleton className="dd-sk-big" /><p className="muted small">Docker is sizing its images, volumes and build cache. On a host with many images this takes a minute or two; the page fills in on its own.</p></div>
      <div className="sk-rows dd-sk"><Skeleton /><Skeleton /></div>
    </div>}
  </section>;
}

function Summary({ data }: { data: DiskView }) {
  const [sheet, setSheet] = useState<"images" | "commands" | null>(null);
  const s = data.summary;
  const rows = diskRows(s);
  const commands = pruneCommands(s);
  const total = totalSize(s);
  if (s.images.count + s.containers.count + s.volumes.count + s.build_cache.count === 0) {
    return <div className="card-list"><EmptyState compact level={3} tone="good" icon={<HardDriveIcon aria-hidden="true" />} title="Docker has nothing on disk yet" testId="docker-disk-empty">
      <p>No images, containers, volumes or build cache.</p>
    </EmptyState></div>;
  }
  return <div className="card-list dd-card">
    <div className="dd-head">
      <div className="dd-head-t">
        <p className="dd-big" data-testid="docker-disk-headline">{headline(s)}</p>
        <p className="muted small">of {bytes(total)} Docker uses on this host{partial(s) ? ". Docker did not size everything; what it did not size is left out." : "."}</p>
      </div>
      <div className="dd-acts">
        {s.unused_image_count > 0 && <Button size="sm" onClick={() => setSheet("images")} aria-haspopup="dialog">Unused images ({s.unused_image_count})</Button>}
        <Button size="sm" variant={commands.length ? "primary" : "outline"} onClick={() => setSheet("commands")} aria-haspopup="dialog">How to reclaim</Button>
      </div>
    </div>
    <div className="dd-split">
      <Stack total={total} label="Docker disk use by kind" legend={false} parts={rows.map((r) => ({ key: r.key, label: r.label, value: r.size, color: COLORS[r.key], text: bytes(r.size) }))} />
    </div>
    <ul className="dd-rows" aria-label="Disk use by kind">{rows.map((row) => <li className="line" key={row.key} data-key={row.key}>
      <i className="dd-key" style={{ background: `var(${COLORS[row.key]})` }} aria-hidden="true" />
      <span className="t">{row.label}<small>{row.detail}{row.unknown ? ", some not sized" : ""}</small></span>
      <span className="dd-fig"><b className="num">{bytes(row.size)}</b><small>{row.reclaimable > 0 ? `${bytes(row.reclaimable)} reclaimable` : "nothing to reclaim"}</small></span>
    </li>)}</ul>
    <Dialog open={sheet === "images"} layout="peek" title="Largest unused images" description="No container uses these. Removing them frees the space unless another image shares their layers." onClose={() => setSheet(null)} testId="sheet-images">
      <div className="hx-sheet">
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
        <div className="card-list inset tw" role="region" aria-label="Largest unused images" tabIndex={0}><table className="tbl dd-images"><thead><tr>
          <th scope="col">Image</th><th scope="col" className="num">Size</th><th scope="col" className="num">Created</th>
        </tr></thead><tbody>{s.unused_images.map((image) => <tr key={image.tag}>
          <td><code>{image.tag}</code></td><td className="num">{bytes(image.size)}</td>
          <td className="num">{image.created > 0 ? <RelativeTime at={image.created} /> : "—"}</td>
        </tr>)}</tbody></table></div>
        {s.unused_image_count > s.unused_images.length && <p className="hint-line small">And {s.unused_image_count - s.unused_images.length} more unused images.</p>}
      </div>
    </Dialog>
    <Dialog open={sheet === "commands"} layout="peek" title="How to reclaim space" onClose={() => setSheet(null)} testId="sheet-commands">
      <div className="hx-sheet">
        <Note kind="info">Hobnail never runs these. Run them on the host; each asks before it removes anything.</Note>
        {commands.length ? <ul className="dd-cmds">{commands.map((c) => <li key={c.key}>
          <span className="dd-cmd-h"><b>{c.label}</b><small>{c.note}</small></span>
          <CopyCommand command={c.command} label={c.label} testId={`prune-${c.key}`} />
        </li>)}</ul> : <p className="hint-line small">Nothing to clean up.</p>}
      </div>
    </Dialog>
  </div>;
}
