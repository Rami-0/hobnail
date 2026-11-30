import { appHref } from "../app/router.ts";
import { useContainers } from "../live/index.ts";

// An /app path the client does not know (the sketch's "lost" page): the
// ribbon of this host's containers, quiet, above the way back.
export function NotFound({ path }: { path: string }) {
  const { data } = useContainers();
  const cells = data?.groups.flatMap((g) => g.containers).slice(0, 60) ?? [];
  return (
    <div className="page lost">
      {cells.length > 0 && <div className="lost-ribbon" aria-hidden="true">{cells.map((c) => <span key={c.name} className={c.state === "running" ? "" : "off"} />)}</div>}
      <h1>No such page</h1>
      <p className="muted"><code>{path}</code></p>
      <div className="lost-acts">
        <a className="btn btn-default" href={appHref("/")}>Go to your home page</a>
        <a className="btn btn-ghost" href="/">Open the current UI</a>
      </div>
    </div>
  );
}
