import { LockIcon, ServerOffIcon } from "lucide-react";
import { lazy, useEffect, useState } from "react";
import type { HostView } from "../../api/gen/HostView.ts";
import { DOCKER_DOCS } from "../../app/docs.ts";
import { navigate, useRoute } from "../../app/router.ts";
import { duration } from "../../format/index.ts";
import { useBootstrap, watchReadTopic } from "../../live/index.ts";
import { useRead } from "../../live/read.ts";
import { LoadBoundary } from "../../ui/LoadBoundary.tsx";
import { EmptyState, Note } from "../../ui/Note.tsx";
import { PageHeader } from "../../ui/PageHeader.tsx";
import { RelativeTime } from "../../ui/RelativeTime.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TabNav } from "../../ui/TabNav.tsx";
import { hostStatsUnavailable } from "./available.ts";
import { DISK_ID, diskAvailable } from "./disk.ts";
import { factsOf } from "./facts.ts";
import { Hardware } from "./Hardware.tsx";
import { History } from "./History.tsx";
import { Overview } from "./Overview.tsx";
import { Network, Processes, Storage } from "./Panels.tsx";
import "../../styles/sheet.css";
import "../history/history.css";
import "./host.css";

// Docker disk alone, when the host's /proc and /sys are not visible.
const LazyDockerDisk = lazy(() => import("./DockerDisk.tsx").then((m) => ({ default: m.DockerDisk })));

export default function Host() {
  const boot = useBootstrap();
  const allowed = boot?.scoped === false;
  const disk = diskAvailable(boot);
  const { search, hash } = useRoute();
  const { data: initial, error } = useRead<HostView>(allowed ? "/api/v1/host" : null);
  const [live, setLive] = useState<HostView>();
  useEffect(() => {
    if (!allowed) return;
    let release: (() => void) | undefined;
    const sync = () => {
      release?.();
      release = document.hidden ? undefined : watchReadTopic("host", (value) => setLive(value as HostView));
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => { document.removeEventListener("visibilitychange", sync); release?.(); };
  }, [allowed]);
  if (boot?.scoped) return <div className="page narrow"><div className="card-list"><EmptyState compact level={2} icon={<LockIcon aria-hidden="true" />} title="Host is unavailable with board-scoped access.">Ask the owner if you need it.</EmptyState></div></div>;
  const host = live ?? initial;
  const facts = factsOf(host);
  const viewer = boot?.role === "viewer";
  const admin = boot?.role === "admin" || boot?.role === "owner";
  if (host && hostStatsUnavailable(host)) return <div className="page hx" data-testid="host">
    <PageHeader title="Host" description={host.hostname} />
    {error && <Note kind="bad">{error}</Note>}
    <div className="card-list hx-none"><EmptyState level={2} icon={<ServerOffIcon aria-hidden="true" />} title="Host stats aren’t available here" testId="host-unavailable"
      actions={<a className="btn btn-outline" href={DOCKER_DOCS} target="_blank" rel="noreferrer">How to set it up<span className="sr"> (opens in a new tab)</span></a>}>
      <p>Hobnail reads CPU, memory, disks and sensors from the host’s /proc and /sys, and it can’t see them in this install.</p>
      <p>In Docker, mount them read-only the way the provided compose file does: <code className="wrap">-v /proc:/host/proc:ro -v /sys:/host/sys:ro</code></p>
      <p>On Docker Desktop (macOS, Windows) they describe Docker’s Linux VM rather than your computer.</p>
    </EmptyState></div>
    {disk && <LoadBoundary fallback={null}><LazyDockerDisk /></LoadBoundary>}
  </div>;
  const procs = !viewer && !!host?.processes;
  const tabs = TABS.filter(([id]) => id !== "processes" || procs);
  // Bookmarks from before Host had tabs still land on the disk section.
  const asked = search.get("tab") ?? (hash === `#${DISK_ID}` ? "storage" : null);
  const tab = tabs.find(([id]) => id === asked)?.[0] ?? "overview";
  const items = tabs.map(([id, label]) => ({ id, label, href: id === "overview" ? "/app/host" : `/app/host?tab=${id}` }));
  return <div className="page hx" data-testid="host">
    <PageHeader title="Host" description={host
      ? <>{host.hostname}, up {duration(host.uptime_secs)}, updated <RelativeTime at={host.at} /></>
      : "Live kernel metrics for this machine."} />
    {error && <Note kind="bad">{error}</Note>}
    <TabNav variant="segmented" layout="container" label="Host sections" items={items} current={tab} testId="host-tabs" />
    {host ? <>
      {tab === "overview" && <>
        <Overview host={host} facts={facts} onTab={(t) => navigate(`/app/host?tab=${t}`)} />
        <History recording={boot?.features.history ?? false} battery={host.power.batteries.length > 0} />
      </>}
      {tab === "processes" && <Processes host={host} />}
      {tab === "storage" && <Storage host={host} facts={facts} admin={admin} docker={disk} />}
      {tab === "network" && <Network host={host} facts={facts} />}
      {tab === "hardware" && <Hardware host={host} facts={facts} />}
    </> : !error && <div className="hx-tiles" role="status" aria-label="Loading host facts">
      {Array.from({ length: 5 }, (_, i) => <div key={i} className="hx-tile hx-wait"><Skeleton /><Skeleton /></div>)}
    </div>}
  </div>;
}

const TABS = [["overview", "Overview"], ["processes", "Processes"], ["storage", "Storage"], ["network", "Network"], ["hardware", "Hardware"]] as const;
