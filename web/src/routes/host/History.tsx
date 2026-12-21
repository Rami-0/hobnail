// Host › Overview's History: the recorded host series with a range bar
// and metric groups (unchanged from the one-page Host; it moved here).
import { memo, useCallback, useMemo, useState } from "react";
import type { HostHistory } from "../../api/gen/HostHistory.ts";
import { navigate, useRoute } from "../../app/router.ts";
import { useNow } from "../../live/index.ts";
import { useRead } from "../../live/read.ts";
import { Button } from "../../ui/Button.tsx";
import { Note } from "../../ui/Note.tsx";
import { ChartPlaceholder } from "../../ui/Sparkline.tsx";
import { SegThumb } from "../../ui/SegThumb.tsx";
import { LayerChips } from "../container/LayerChips.tsx";
import { NearCharts } from "../container/NearCharts.tsx";
import { apiQuery, parseWindow } from "../container/range.ts";
import { historyHref } from "../container/events.ts";
import { RANGES, windowSteps } from "../history/window.ts";

const GROUPS = [["cpu", "CPU"], ["psi", "Pressure"], ["mem swap", "Memory"], ["disk mount", "Disks"], ["net", "Network"], ["temp", "Temperatures"]];

/**
 * The history charts. Memoised with stable chart props: the Host page
 * re-renders on every live sample, and a new `series` object or handler
 * would redraw every chart each time. While another window or group loads,
 * the last one stays on screen (dimmed) instead of unmounting the charts.
 */
export const History = memo(function History({ recording, battery }: { recording: boolean; battery: boolean }) {
  const { search, setSearch } = useRoute();
  const now = useNow();
  const window = parseWindow(search.size ? `?${search}` : "?range=1h");
  const defaulted = !search.has("range") && !search.has("from") && !search.has("to") && window.kind === "range";
  const range = defaulted ? "1h" : window.kind === "range" ? window.range : "1h";
  const group = search.get("group") ?? "cpu";
  const query = `${window.kind === "zoom" ? apiQuery(window) : `range=${range}`}&group=${encodeURIComponent(group)}`;
  const { data: fresh, error } = useRead<HostHistory>(`/api/v1/host/history?${query}`);
  const [kept, setKept] = useState<{ data: HostHistory; group: string } | null>(null);
  if (fresh && kept?.data !== fresh) setKept({ data: fresh, group });
  // The last answer for this group while the next window loads.
  const data = fresh ?? (kept?.group === group ? kept.data : null);
  const loading = !fresh && !!data;
  const metrics = useMemo(
    () => data?.metrics.filter((m) => group.split(" ").some((prefix) => m.key.startsWith(`${prefix}.`))) ?? [],
    [data, group],
  );
  const series = useMemo(() => data && ({ from: data.from, to: data.to, range, step: 0, cpu: [], mem: [], cpu_max: null, mem_max: null, markers: data.markers }), [data, range]);
  const onZoom = useCallback((from: number, to: number) => setSearch({ from: String(from), to: String(to) }), [setSearch]);
  const markers = data?.markers;
  const onMarker = useCallback((id: number, at: number) =>
    navigate(historyHref(id, at, markers?.find((e) => e.id === id)?.level ?? "warn")), [markers]);
  const steps = data ? windowSteps(data.from, data.to, Math.floor(now)) : null;
  return <section className="sec hx-hist" id="history" aria-label="Host history" aria-busy={loading}>
    <div className="sec-h"><h2>History</h2></div>
    <div className="rangebar">
      <div className="seg" role="group" aria-label="Range"><SegThumb />{RANGES.map((r) => <Button key={r} aria-pressed={r === range && window.kind !== "zoom"}
        onClick={() => setSearch({ range: r, from: null, to: null })}>{r}</Button>)}</div>
      {steps && <div className="moves">{(["earlier", "in", "out", "later"] as const).map((k, i) => <Button variant="ghost" size="sm" key={k} disabled={!steps[k]}
        onClick={() => { if (steps[k]) setSearch(steps[k]); }}>{["‹ Earlier", "Zoom in", "Zoom out", "Later ›"][i]}</Button>)}</div>}
      {window.kind === "zoom" && <Button variant="ghost" size="sm" onClick={() => setSearch({ from: null, to: null })}>Reset zoom</Button>}
      <span className="grow" />
      <LayerChips band={metrics.some((m) => m.max !== null)} />
    </div>
    <div className="chips" role="group" aria-label="Metric group">
      {(battery ? [...GROUPS, ["battery", "Battery"]] : GROUPS).map(([key, label]) => <Button key={key} className="chip" aria-pressed={key === group} onClick={() => setSearch({ group: key ?? null })}>{label}</Button>)}
    </div>
    {error && <Note kind="bad">{error}</Note>}
    {!metrics.length && (data ? <div className="card-list"><p className="line muted">No samples for this group.</p></div> : <ChartPlaceholder count={2} />)}
    {series && !!metrics.length && <div className={loading ? "hx-loading" : undefined}><NearCharts
      series={series}
      metrics={metrics}
      recording={recording}
      legend={false}
      onZoom={onZoom}
      onMarker={onMarker}
    /></div>}
  </section>;
});
