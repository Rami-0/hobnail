// Settings values stay on the server across reads, edits, previews and restore.
// Run on a throwaway instance started with --security-fixtures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { input, launch, q } from "./cdp.mjs";
import { setupCode } from "./setup-code.mjs";

const base = new URL(process.argv[2]);
assert.match(base.hostname, /^(127\.0\.0\.1|localhost)$/);
assert.match(base.port, /^339[5-9]$/);
assert.ok(process.env.HB_PASSWORD && process.env.OUT);
const out = process.env.OUT;
fs.mkdirSync(out, { recursive: true });
const session = await fetch(new URL("/api/v1/session", base)).then((r) => r.json());
const login = await fetch(new URL(session.owner_exists ? "/api/login" : "/api/v1/onboarding/owner", base), {
  method: "POST", headers: { Origin: base.origin, "Content-Type": "application/json" },
  body: JSON.stringify({ setup_code: session.owner_exists ? undefined : setupCode, username: "admin", password: process.env.HB_PASSWORD }),
});
assert.ok(login.ok, `sign in: ${login.status}`);
const cookie = login.headers.get("set-cookie").split(";")[0];
const csrf = (await login.json()).csrf;
const headers = { Origin: base.origin, Cookie: cookie, "X-RH-CSRF": csrf, "Content-Type": "application/json" };
const request = async (route, body, expected = 200) => {
  const response = await fetch(new URL(route, base), { headers, method: body === undefined ? "GET" : "POST",
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  assert.equal(response.status, expected, `${route}: ${text}`);
  return JSON.parse(text);
};
const safe = (data) => assert.ok(!JSON.stringify(data).includes("fixture-hidden-"), "response withholds inline request values");
const settings = (name, body, status) => request(`/api/settings/${name}`, body, status);
let browser;
try {
  const raw = await settings("config");
  const widgets = await settings("widgets");
  const channels = await settings("notifications");
  for (const data of [raw, widgets, channels, await settings("history/export"), await settings("history")]) safe(data);
  const home = (await request("/api/v1/bootstrap")).home_board;
  safe(await request(`/api/v1/boards/${home}`));
  const widget = widgets.widgets.find((entry) => entry.id === "retained-request");
  assert.ok(widget.secrets.some((secret) => secret.field === "headers" && secret.set));
  assert.ok(widget.secrets.some((secret) => secret.field === "body" && secret.set));
  for (const [collection, id] of [["widgets", "retained-request"], ["channels", "retained-hook"]]) {
    const problem = await settings(collection, { base_hash: raw.hash, action: "edit", id,
      item: { ...(collection === "widgets" ? { id, type: "custom-api" } : { name: id, type: "webhook" }), url: "https://example.com/new" } }, 403);
    assert.equal(problem.field, "url");
    assert.match(problem.error, /re-enter or remove/i);
  }
  const preview = await settings("widgets/preview", { saved_id: "retained-request", item: widget.item });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  assert.equal(preview.values.retained, true, "preview keeps both inline values on the server");
  await settings("widgets/preview", { saved_id: "retained-request", item: { ...widget.item, url: "https://example.com/new" } }, 403);
  const moved = raw.text.replace("/fixture/retained-request", "/fixture/new-request");
  await settings("config", { base_hash: raw.hash, text: moved }, 403);
  const validation = await settings("config/validate", { text: moved });
  assert.equal(validation.locked, true);
  await settings("config", { base_hash: raw.hash, text: `${raw.text}\n[backup]\ndir = 'other-backups'\n` }, 403);
  const saved = await settings("widgets", { base_hash: raw.hash, action: "edit", id: "retained-request", item: { id: "retained-request", type: "custom-api", url: widget.item.url, title: "Retained values" } });
  assert.equal((await settings("widgets/preview", { saved_id: "retained-request", item: widget.item })).values.retained, true);
  const revisions = await settings("revisions");
  for (const revision of revisions.revisions) {
    safe(await settings(`revision/${revision.id}`));
    safe(await settings(`revision/${revision.id}/diff`));
  }
  console.log("PASS redaction, destination guards, retained edits and preview, revision and export responses");

  const inspect = await request("/api/v1/containers/hobnail/inspect");
  assert.equal(inspect.env_withheld, true);
  assert.equal(inspect.command, null);
  assert.equal(inspect.entrypoint, null);
  assert.equal(inspect.health_test, null);
  const env = await request("/api/v1/containers/hobnail/env", undefined, 403);
  assert.equal(env.error.code, "own_environment");
  const top = await request("/api/v1/containers/hobnail/top");
  assert.equal(top.args_withheld, true);
  for (const [index, title] of top.titles.entries()) if (/^(cmd|command|args)$/i.test(title)) {
    assert.ok(top.processes.every((row) => !/\s/.test(row[index])));
  }
  console.log("PASS own-container inspect, environment and process responses");

  browser = await launch();
  const tab = await browser.tab();
  const inp = input(tab);
  for (const domain of ["Page", "Runtime", "Network"]) await tab.send(`${domain}.enable`);
  const equals = cookie.indexOf("=");
  await tab.send("Network.setCookie", { name: cookie.slice(0, equals), value: cookie.slice(equals + 1), url: base.origin, path: "/", httpOnly: true, sameSite: "Strict" });
  const wait = async (expression, message) => assert.ok(await tab.until(expression, 15000), message);
  const clickText = async (caption, scope = "body") => {
    assert.ok(await tab.ev(`(() => {
      const button = [...document.querySelectorAll(${q(`${scope} button`)})].find((button) => button.textContent.trim() === ${q(caption)});
      if (!button) return false;
      button.setAttribute('data-security-action', ''); return true;
    })()`), `find ${caption}`);
    await inp.click('[data-security-action]');
    await tab.ev(`document.querySelectorAll('[data-security-action]').forEach((button) => button.removeAttribute('data-security-action'))`);
  };
  const fill = async (selector, value) => {
    await inp.clear(selector);
    await tab.send("Input.insertText", { text: value });
  };
  const go = async (route, selector) => {
    await tab.send("Page.navigate", { url: new URL(route, base).href });
    await wait(`location.pathname === ${q(route.split("?")[0])} && !!document.querySelector(${q(selector)})`, `render ${route}`);
  };
  for (const width of [1440, 390]) {
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 700 });
    for (const [route, field, label] of [
      ["/app/settings/integrations?edit=widget:retained-request", "url", "widget"],
      ["/app/alerts?edit=channel:retained-hook", "url", "channel"],
    ]) {
      await go(route, '[data-testid="settings-edit"]');
      await wait(`document.querySelector('[data-testid="settings-edit"] [name="${field}"]')?.disabled === true`, `${label} destination is fixed`);
      await wait(`document.querySelector('[data-testid="settings-edit"]').textContent.includes('Config file tab')`, `${label} tells the user where to replace hidden values`);
      if (label === "widget") {
        await clickText("Fetch now", '[data-testid="settings-edit"]');
        await wait(`document.querySelector('[data-testid="settings-edit"]').textContent.includes('"retained": true')`, "Fetch now retains hidden values without returning them to the form");
      }
      await tab.shot(path.join(out, `${width}-${label}-destination.png`));
    }
    await go("/app/containers/hobnail?tab=inspect", '[data-testid="env-withheld"]');
    assert.equal(await tab.ev('!!document.querySelector("[data-testid=reveal-env]")'), false);
    await tab.shot(path.join(out, `${width}-own-environment.png`));
  }
  await go("/app/settings/config", 'textarea');
  assert.equal(await tab.ev('document.querySelector("textarea").value.includes("fixture-hidden-")'), false);
  await tab.shot(path.join(out, "raw-values-withheld.png"));
  const rawSelector = 'textarea[name="text"]';
  const editorText = await tab.ev(`document.querySelector(${q(rawSelector)}).value`);
  await fill(rawSelector, `${editorText}\n[backup]\ndir = 'other-backups'\n`);
  await clickText("Validate", ".settings-form");
  await wait(`[...document.querySelectorAll('[role="alert"]')].some((note) => note.textContent.includes('backup dir can only be changed'))`, "raw editor explains the backup directory refusal");
  await tab.shot(path.join(out, "raw-backup-directory-guard.png"));
  await fill(rawSelector, editorText);
  console.log("PASS desktop and phone destination guidance, own environment explanation and raw editor redaction");
  await go("/app/host?tab=processes", '[data-testid="host"]');
  await wait(`!!document.querySelector('[aria-label="Top processes"] tbody tr')`, "sampled process table appears");
  assert.equal(await tab.ev(`document.querySelector('[aria-label="Top processes"] tbody').textContent.includes('--fixture-option')`), false);
  assert.ok(await tab.ev(`document.querySelector('[aria-label="Top processes"] tbody').textContent.includes('hobnail')`));
  await inp.click('[aria-label="Top processes"] tbody button');
  await wait(`!!document.querySelector('[data-testid="sheet-process"] pre code')`, "process command drawer opens");
  const command = await tab.ev(`document.querySelector('[data-testid="sheet-process"] pre code').textContent`);
  assert.ok(command.includes("hobnail") && !command.includes("--fixture-option"), "the drawer also withholds own arguments");
  await tab.shot(path.join(out, "sampled-pid-namespace.png"));
  await inp.key("Escape");
  console.log("PASS own-process arguments are withheld in a different sampled PID namespace");

  // The snapshot includes a file-only widget; removing it is allowed, restoring it is refused.
  const snapshot = await settings("backups/now", {});
  const current = await settings("config");
  const withoutCommand = current.text.replace(/\n\[\[widgets\]\]\nid = "file-only"[\s\S]*?(?=\n\[channels\.)/, "");
  assert.notEqual(withoutCommand, current.text);
  await settings("config", { base_hash: current.hash, text: withoutCommand });
  const refused = await settings("backups/restore", { name: snapshot.name, config: true }, 422);
  assert.match(refused.error, /command widgets.*host/);
  assert.equal((await settings("history")).backup.staged, false);
  await go("/app/settings/history", ".settings-list");
  await wait(`[...document.querySelectorAll('.settings-row')].some((row) => row.textContent.includes(${q(snapshot.name)}))`, "saved backup appears");
  await tab.ev(`(() => {
    const row = [...document.querySelectorAll('.settings-row')].find((row) => row.textContent.includes(${q(snapshot.name)}));
    row.querySelector('button').setAttribute('data-security-action', '');
  })()`);
  await inp.click('[data-security-action]');
  await tab.ev(`document.querySelectorAll('[data-security-action]').forEach((button) => button.removeAttribute('data-security-action'))`);
  await wait(`!!document.querySelector('#restore-phrase')`, "restore confirmation appears");
  await fill('#restore-phrase', "restore");
  await clickText("Restore and restart", '[role="dialog"][data-open]');
  await wait(`[...document.querySelectorAll('[role="dialog"][data-open] [role="alert"]')].some((note) => note.textContent.includes('command widgets can only be added'))`, "restore refusal is visible in the confirmation dialog");
  await tab.shot(path.join(out, "restore-command-guard.png"));
  console.log("PASS restore applies the command-widget guard and leaves the server running");
  assert.ok(saved.hash);
  await inp.key("Escape");
} finally {
  if (browser) browser.quit();
}
console.log("security-check: all checks passed");
