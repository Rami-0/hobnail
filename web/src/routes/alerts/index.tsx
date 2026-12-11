import { alertMessage } from "./message.ts";
import { Badge } from "../../ui/Badge.tsx";
import { PageHeader } from "../../ui/PageHeader.tsx";
import { lazy, Suspense } from "react";
import { eventLabel, levelClass } from "../container/events.ts";
import { logsHref } from "../../app/paths.ts";
import type { AlertsView } from "../../api/gen/AlertsView.ts";
import { containerHref, useRoute } from "../../app/router.ts";
import { useBootstrap, useContainers, useNow } from "../../live/index.ts";
import { useRead } from "../../live/read.ts";
import { Button } from "../../ui/Button.tsx";
import { RelativeTime } from "../../ui/RelativeTime.tsx";
import { EmptyState, Note } from "../../ui/Note.tsx";
import { BellOffIcon, HistoryIcon, LockIcon, SendIcon } from "lucide-react";
import "../../styles/sheet.css";
import "../history/history.css";
import "./alerts.css";


const Notifications = lazy(() => import("../settings/Notifications.tsx"));

export default function Alerts() {
  const boot = useBootstrap();
  const { query, search, setSearch } = useRoute();
  const admin = boot && !boot.scoped && (boot.role === "admin" || boot.role === "owner");
  const filters = new URLSearchParams(query);
  filters.delete("add");
  filters.delete("edit");
  const now = useNow();
  const { data: containers } = useContainers();
  const { data, error } = useRead<AlertsView>(boot?.scoped === false ? `/api/v1/alerts?${filters}` : null, "alerts");
  const names = new Set(containers?.groups.flatMap((g) => g.containers.map((c) => c.name)));
  if (boot?.scoped) return <div className="page narrow"><div className="card-list"><EmptyState compact level={2} icon={<LockIcon aria-hidden="true" />} title="Alerts are unavailable with board-scoped access.">Ask the owner if you need them.</EmptyState></div></div>;
  const firing = data?.firing.length ?? 0;
  return <div className="page al" data-testid="alerts">
    <PageHeader title="Alerts" description="What is firing now, the rules and where they are sent." />
    {error && <Note kind="bad">{error}</Note>}
    {!data ? !error && <div className="card"><div className="cbody"><div className="skel"><i /><i /><i /></div></div></div> : <>
      <section className={firing ? "sec alerts bad" : "sec alerts"} aria-label="Firing now">
        <div className="alert-hero">
          <span className={firing ? "count bad" : "count"}>{firing}</span>
          <span className="t"><b>{firing === 1 ? "alert firing" : firing ? "alerts firing" : "No alerts firing"}</b>
            <span className="muted">{data.rules.length} {data.rules.length === 1 ? "rule" : "rules"}, {data.channels.length} {data.channels.length === 1 ? "channel" : "channels"}</span></span>
        </div>
        {firing ? <ul className="card-list incidents">{data.firing.map((incident) => <li key={`${incident.rule}:${incident.subject}`} data-testid="row" className="line incident">
          <span className="dot bad" aria-hidden="true" />
          <span className="t"><b><a href={incident.href} title={incident.subject}>{incident.subject}</a></b>
            <small>{incident.rule}, since <RelativeTime at={incident.since} />{!incident.notified && ". Notification pending or suppressed"}</small></span>
          <Badge variant="destructive">{incident.state}</Badge>
          {incident.container && names.has(incident.subject) && <a className="btn sm" href={logsHref(incident.subject, incident.since)}>Logs</a>}
        </li>)}</ul> : boot?.docker_error && <Note kind="warn">Container rules cannot run while Docker is unreachable.</Note>}
      </section>
      {/* The one home of rules and channels: administrators manage them here
          (add, edit, enable, reorder, delete, send a test); others read them. */}
      {admin ? <Suspense fallback={<div className="card"><div className="cbody"><div className="skel"><i /><i /></div></div></div>}><div className="al-manage" data-testid="alerts-manage"><Notifications /></div></Suspense> : <>
      <section className="sec">
        <div className="sec-h"><h2>Rules</h2></div>
        {data.rules.length ? <ul className="card-list">{data.rules.map((rule) => <li className="line" key={rule.name}>
          <span className="t"><b>{rule.name}</b><small>{rule.summary}{!!rule.channels.length && <>, sends to {rule.channels.join(", ")}</>}</small></span>
          <span className="pill">{rule.kind}</span>
        </li>)}</ul> : <div className="card-list"><EmptyState compact level={3} icon={<BellOffIcon aria-hidden="true" />} title="No alert rules configured" /></div>}
      </section>
      <section className="sec">
        <div className="sec-h"><h2>Notification channels</h2></div>
        {data.channels.length ? <ul className="card-list">{data.channels.map((channel) => <li className="line" key={channel.name}>
          <span className="t"><b>{channel.name}</b><small>{channel.kind}
            {channel.last_success !== null && <>. Last sent <RelativeTime at={channel.last_success} /></>}
            {channel.last_failure !== null && <>. Last failure <RelativeTime at={channel.last_failure} /></>}
            {channel.pending > 0 && <>. {channel.pending} pending</>}</small></span>
          <span className="pill">{channel.status}</span>
        </li>)}</ul> : <div className="card-list"><EmptyState compact level={3} icon={<SendIcon aria-hidden="true" />} title="No channels configured" /></div>}
      </section>
      </>}
      <section className="sec">
        <div className="sec-h"><h2>Alert log</h2></div>
        <div className="chips" role="group" aria-label="Alert log period">
          <Button className="chip" aria-pressed={!search.has("from")} onClick={() => setSearch({ from: null, to: null, before: null })}>All time</Button>
          {[[86400, "24 hours"], [604800, "7 days"]].map(([span, label]) => <Button key={span} className="chip"
            aria-pressed={Number(search.get("to")) - Number(search.get("from")) === span}
            onClick={() => setSearch({ from: String(Math.floor(now) - Number(span)), to: String(Math.floor(now)), before: null })}>{label}</Button>)}
        </div>
        {!data.log.length && <div className="card-list"><EmptyState compact level={3} icon={<HistoryIcon aria-hidden="true" />} title="No alert events found" /></div>}
        {data.log.length > 0 && <ul className="card-list history-events">{data.log.map((event) => <li className="line ev" key={event.id}>
          <span className={`dot ${levelClass(event.level) || "ok"}`} aria-hidden="true" />
          <span className="grow ev-t"><span className="ev-k">{eventLabel(event.kind)}</span>
            {names.has(event.subject) ? <a href={containerHref(event.subject)}>{event.subject}</a> : <span>{event.subject}</span>}
            {event.message && <span className="ev-s">{alertMessage(event.message)}</span>}</span>
          <span className="when"><RelativeTime at={event.at} /></span>
          {names.has(event.subject) ? <a className="btn sm ghost" href={logsHref(event.subject, event.at)} aria-label={`Logs of ${event.subject} at that moment`}>Logs</a> : <span className="ev-pad" aria-hidden="true" />}
        </li>)}</ul>}
        <div className="toolbar-tight">
          {data.older !== null && <Button size="sm" variant="ghost" onClick={() => setSearch({ before: String(data.older) })}>Older events</Button>}
          {search.has("before") && <Button size="sm" variant="ghost" onClick={() => setSearch({ before: null })}>Back to newest</Button>}
        </div>
      </section>
    </>}
  </div>;
}
