// One container's logs sit under its page's header and tabs (the
// container page's look: container/container.css).
import type { ContainerDetail } from "../../api/gen/ContainerDetail.ts";
import { useRead } from "../../live/read.ts";
import { ContainerHeader } from "../container/Header.tsx";
import { useBootstrap, useContainers } from "../../live/index.ts";
import { TabNav } from "../../ui/TabNav.tsx";
import { tabs } from "../container/range.ts";
import "../../styles/sheet.css";
import "../container/container.css";

export function ContainerContext({ name, query }: { name: string; query: string }) {
  const bootstrap = useBootstrap(), live = useContainers();
  const row = live.data?.groups.flatMap((group) => group.containers).find((container) => container.name === name);
  const admin = !!bootstrap && !bootstrap.scoped && (bootstrap.role === "admin" || bootstrap.role === "owner");
  const { data: detail } = useRead<ContainerDetail>(`/api/v1/containers/${encodeURIComponent(name)}`, "containers");
  const root = `/app/containers/${encodeURIComponent(name)}`;
  return <div className="log-container-context">
    {row ? <ContainerHeader row={row} id={detail?.id} compose={detail?.compose} canEdit={admin} editHref={`${root}?edit=override`} testId="log-container-head" />
      : <header className="cd-head" data-testid="log-container-head"><h1 className="ctr-t" title={name}>{name}</h1></header>}
    <TabNav variant="segmented" layout="container" label="Container sections" items={tabs(name, query).filter((tab) => tab.id !== "processes" || admin)} current="logs" testId="ctr-tabs" />
    {live.data?.docker_error && <p className="banner warn" role="alert">Docker is unreachable. Logs cannot be read right now. {live.data.docker_error}</p>}
  </div>;
}
