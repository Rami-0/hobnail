import assert from "node:assert/strict";
import { test } from "node:test";
import { channelHealth, deliveryReason, destinationError, presetChannel, presetErrors } from "./channelPresets.ts";

const create = (type: string, extras: Record<string, string> = {}) => presetChannel({ name: "fixture", type, ...extras });
const body = (value: ReturnType<typeof presetChannel>) => JSON.parse(String(value.body));
test("presets create webhook payloads for all four services without host references", () => {
  const discord = create("discord", { url: "https://discord.com/api/webhooks/fixture/token" });
  assert.equal(discord.type, "webhook");
  assert.deepEqual(body(discord), { content: "{{message}}", allowed_mentions: { parse: [] } });
  const ntfy = create("ntfy", { topic: "fixture-alerts", preset_token: "fixture-token" });
  assert.equal(ntfy.url, "https://ntfy.sh/");
  assert.deepEqual(ntfy.headers, { Authorization: "Bearer fixture-token" });
  assert.deepEqual(body(ntfy), { topic: "fixture-alerts", title: "{{title}}", message: "{{message}}" });
  const gotify = create("gotify", { url: "https://push.example.test/base/", preset_token: "fixture-token" });
  assert.equal(gotify.url, "https://push.example.test/base/message");
  assert.deepEqual(gotify.headers, { "X-Gotify-Key": "fixture-token" });
  assert.equal(body(gotify).priority, 5);
  const pushover = create("pushover", { preset_token: "fixture-token", user_key: "fixture-user" });
  assert.equal(pushover.url, "https://api.pushover.net/1/messages.json");
  assert.deepEqual(body(pushover), { token: "fixture-token", user: "fixture-user", title: "{{title}}", message: "{{message}}" });
  assert.equal("url_env" in pushover, false);
});
test("preset validation catches missing credentials, unsafe destinations and template injection", () => {
  assert.deepEqual(presetErrors({ type: "ntfy", topic: "fixture" }), {});
  assert.deepEqual(Object.keys(presetErrors({ type: "pushover" })), ["preset_token", "user_key"]);
  assert.match(presetErrors({ type: "ntfy", topic: "{{message}}" }).topic ?? "", /topic/);
  assert.match(presetErrors({ type: "gotify", url: "https://example.test/?q=x", preset_token: "fixture" }).url ?? "", /query/);
  assert.match(presetErrors({ type: "pushover", preset_token: "{{message}}", user_key: "fixture" }).preset_token ?? "", /braces/);
  assert.ok(destinationError("https://user:pass@example.test"));
  assert.ok(destinationError("javascript:alert(1)"));
  assert.equal(destinationError("https://example.test/hook?token=fixture"), undefined);
});
test("failed tests and deliveries take precedence over a configured secret", () => {
  assert.deepEqual(channelHealth(undefined, { at: 100, ok: false, error: "dns resolver trace: fixture" }), { label: "Last test failed", at: 100, failed: true, reason: deliveryReason("dns") });
  assert.equal(channelHealth({ health: "failing", last_failure: 200, error: "HTTP 401" }, { ok: true, at: 100 }).label, "Delivery failed");
  assert.equal(channelHealth({ health: "ok", last_success: 200 }, { ok: false, at: 100 }).label, "Last delivery sent");
  assert.equal(channelHealth({ health: "idle" }).label, "Not tested");
  assert.equal(channelHealth(undefined, { ok: true, at: 100 }).label, "Last test sent");
  for (const error of ["dns lookup failed at private-host", "connection refused", "certificate invalid", "HTTP 401", "HTTP 429", "allow_hosts blocked", "unexpected failure trace"]) {
    assert.ok(!deliveryReason(error).includes("private-host"));
    assert.ok(deliveryReason(error).length > 20);
  }
});
