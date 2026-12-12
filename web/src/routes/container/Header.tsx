import { ExternalLinkIcon, PencilIcon, TerminalIcon } from "lucide-react";
import type { ContainerRow } from "../../api/gen/ContainerRow.ts";
import type { ComposeRef } from "../../api/gen/ComposeRef.ts";
import { rowLink, viewerHost } from "../../format/index.ts";
import { Menu } from "../../ui/Menu.tsx";
import { copyAndTell } from "../../ui/clipboard.ts";
import { ServiceIcon, StatusDot } from "../containers/parts.tsx";
import { commandsFor } from "./commands.ts";

export function ContainerHeader({ row, id, compose, canEdit, editHref, testId }: {
  row: ContainerRow; id?: string | undefined; compose?: ComposeRef | null | undefined;
  canEdit: boolean; editHref: string; testId: string;
}) {
  const open = rowLink(row, viewerHost(location.hostname));
  const commands = commandsFor({ name: row.name, state: row.state, compose: compose ?? null });
  return <header className="cd-head" data-testid={testId}>
    <ServiceIcon name={row.icon} label={row.title} size="lg" />
    <div className="cd-title">
      <h1><StatusDot dot={row.dot} /> <span className="ctr-t" title={row.title}>{row.title}</span></h1>
      <p className="cd-sub">
        {row.title !== row.name && <>{row.name} · </>}<span className="mono">{row.image}</span>
        {row.stack !== row.name && <> · <a href={`/app/containers?stack=${encodeURIComponent(row.stack)}`}>{row.stack}</a> stack</>}
        {id && <> · <span className="mono" title={id}>{id.slice(0, 12)}</span></>}
      </p>
    </div>
    <div className="cd-acts">
      {commands.length > 0 && <Menu label="Commands to run on the host" testId="commands" triggerClassName="btn btn-ghost" wide
        trigger={<><TerminalIcon aria-hidden="true" /> Commands</>}
        header="Hobnail is read-only; run these on the host. Choose one to copy it."
        items={commands.map((c) => ({ label: <span className="menu-cmd"><span>{c.label}</span><code>{c.text}</code></span>, testId: c.testId, onSelect: () => void copyAndTell(c.text) }))} />}
      {open && <a className="btn btn-outline" href={open} target="_blank" rel="noopener noreferrer" data-testid="open"><ExternalLinkIcon aria-hidden="true" /> Open</a>}
      {canEdit && <a className="btn btn-outline" href={editHref} data-testid="edit" title="Display name, group, icon, link"><PencilIcon aria-hidden="true" /> Edit</a>}
    </div>
  </header>;
}
