// One container's logs sit under its page's header and tabs (the
// container page's look: container/container.css).
import { ExternalLinkIcon, PencilIcon } from "lucide-react";
import { useBootstrap, useContainers } from "../../live/index.ts";
import { rowLink, viewerHost } from "../../format/index.ts";
import { TabNav } from "../../ui/TabNav.tsx";
import { ServiceIcon, StatusDot } from "../containers/parts.tsx";
import { tabs } from "../container/range.ts";
import "../../styles/sheet.css";
import "../container/container.css";

export function ContainerContext({ name, query }: { name: string; query: string }) {
  const bootstrap = useBootstrap(), live = useContainers();
  const row = live.data?.groups.flatMap((group) => group.containers).find((container) => container.name === name);
  const admin = !!bootstrap && !bootstrap.scoped && (bootstrap.role === "admin" || bootstrap.role === "owner");
  const open = row ? rowLink(row, viewerHost(location.hostname)) : null;
  const root = `/app/containers/${encodeURIComponent(name)}`;
  return <div className="log-container-context">
    <header className="cd-head log-container-head" data-testid="log-container-head">
      <ServiceIcon name={row?.icon ?? null} label={row?.title ?? name} size="lg" />
      <div className="cd-title">
        <h1><StatusDot dot={row?.dot ?? "off"} /> <span className="ctr-t">{row?.title ?? name}</span></h1>
        <p className="cd-sub">{row ? <>{row.title !== name && `${name} · `}<span className="mono">{row.image}</span>{` · ${row.label}`}</> : name}</p>
      </div>
      {/* Always there (empty until the live row says whether there is a link): nothing below moves when it fills. */}
      <div className="cd-acts">
        {open && <a className="btn btn-outline" href={open} target="_blank" rel="noopener noreferrer"><ExternalLinkIcon aria-hidden="true" /> Open</a>}
        {admin && <a className="btn btn-default" href={`${root}?edit=override`}><PencilIcon aria-hidden="true" /> Edit</a>}
      </div>
    </header>
    <TabNav variant="segmented" layout="container" label="Container sections" items={tabs(name, query).filter((tab) => tab.id !== "processes" || admin)} current="logs" testId="ctr-tabs" />
    {live.data?.docker_error && <p className="banner warn" role="alert">Docker is unreachable. Logs cannot be read right now. {live.data.docker_error}</p>}
  </div>;
}
