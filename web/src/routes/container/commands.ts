// The container page's Commands menu: shell commands to copy and run on the
// host. Hobnail never runs them (Docker stays read-only); it only writes
// them out, quoted so a pasted command does what its label says.
import type { ComposeRef } from "../../api/gen/ComposeRef.ts";

export interface Command {
  /** What it does, in a word or two ("Restart"). */
  label: string;
  /** The shell text that is copied. */
  text: string;
  testId: string;
}

/** What `commandsFor` needs from the container detail. */
export interface CommandSource {
  name: string;
  /** Docker's state ("running", "exited", …): `exec` needs a running container. */
  state: string;
  /** Compose facts; `working_dir` reaches Admin and Owner only. */
  compose: ComposeRef | null;
}

const SAFE = /^[A-Za-z0-9_.-]+$/;
const SAFE_PATH = /^[A-Za-z0-9_./-]+$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** `value` as one shell word: bare when it is plain, else single-quoted.
 * Null when no quoting makes it safe (empty, a control character, or a
 * leading dash that a command would read as an option). */
export function shellWord(value: string, path = false): string | null {
  if (!value || value.startsWith("-") || CONTROL.test(value)) return null;
  if ((path ? SAFE_PATH : SAFE).test(value)) return value;
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** `docker restart <name>`, or null when the name cannot be quoted. */
export function restartCommand(name: string): string | null {
  const n = shellWord(name);
  return n && `docker restart ${n}`;
}

/** The commands for one container, in menu order. */
export function commandsFor(c: CommandSource): Command[] {
  const out: Command[] = [];
  const n = shellWord(c.name);
  if (n) {
    out.push({ label: "Restart", text: `docker restart ${n}`, testId: "cmd-restart" });
    out.push({ label: "Follow logs", text: `docker logs -f --tail 200 ${n}`, testId: "cmd-logs" });
    if (c.state === "running") out.push({ label: "Open a shell", text: `docker exec -it ${n} sh`, testId: "cmd-exec" });
  }
  const svc = c.compose?.service ? shellWord(c.compose.service) : null;
  const dir = c.compose?.working_dir ? shellWord(c.compose.working_dir, true) : null;
  const project = c.compose ? shellWord(c.compose.project) : null;
  if (svc && dir) {
    out.push({ label: "Update with Compose", text: `cd ${dir} && docker compose pull ${svc} && docker compose up -d ${svc}`, testId: "cmd-compose" });
  } else if (svc && project) {
    // Without the project folder Compose cannot read the file, so no pull or
    // up; `restart` works from the project name alone.
    out.push({ label: "Restart with Compose", text: `docker compose -p ${project} restart ${svc}`, testId: "cmd-compose" });
  }
  return out;
}
