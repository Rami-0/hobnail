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
  /** Compose facts; `working_dir` and `config_files` reach Admin and Owner only. */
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
  const project = c.compose ? shellWord(c.compose.project) : null;
  const compose = c.compose && project ? composeBase(project, c.compose.working_dir, c.compose.config_files) : null;
  if (svc && compose) {
    out.push({ label: "Update with Compose", text: `${compose} pull ${svc} && ${compose} up -d ${svc}`, testId: "cmd-compose" });
  } else if (svc && project) {
    // Without the stack's folder and files Compose cannot read them, so no
    // pull or up; `restart` works from the project name alone.
    out.push({ label: "Restart with Compose", text: `docker compose -p ${project} restart ${svc}`, testId: "cmd-compose" });
  }
  return out;
}

/** `docker compose` aimed at the stack as it was started: its project name,
 * its folder (where `.env` and relative paths resolve) and each of its
 * files, so a stack started with `-f` (or from a folder with no default
 * file) is the one updated, from any directory. Null when a part is missing
 * or cannot be quoted. */
function composeBase(project: string, workingDir: string | null, files: readonly string[] | null | undefined): string | null {
  const dir = workingDir ? shellWord(workingDir, true) : null;
  if (!dir || !workingDir || !files?.length) return null;
  const quoted = files.map((f) => shellWord(f.startsWith("/") ? f : `${workingDir.replace(/\/+$/, "")}/${f}`, true));
  if (quoted.some((f) => !f)) return null;
  return `docker compose -p ${project} --project-directory ${dir} ${quoted.map((f) => `-f ${f}`).join(" ")}`;
}
