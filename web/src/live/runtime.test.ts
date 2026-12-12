import assert from "node:assert/strict";
import { test } from "node:test";

// Entry preloads require a browser location; no page or timer is started here.
Object.assign(globalThis, { window: { location: { pathname: "/app/login", search: "" }, setTimeout: () => 0, clearTimeout: () => {} } });
const pending: ((r: Response) => void)[] = [];
globalThis.fetch = () => new Promise<Response>((resolve) => pending.push(resolve));
const { bootstrap, containers, fetchBootstrap, fetchContainers, stream, onReconnect, onConfigChange } = await import("./runtime.ts");

async function answer(body: unknown, status = 200) {
  const resolve = pending.shift();
  assert.ok(resolve, "request in flight");
  resolve(new Response(JSON.stringify(body), { status }));
  // Let the API wrapper read the body and update the store.
  await new Promise<void>((done) => setTimeout(done, 0));
}

// Complete the unprotected session preload before exercising the live reads.
await answer({ error: "sign in" }, 401);

test("initial bootstrap and containers remain retryable after a superseding request fails", async () => {
  for (const [load, store] of [[fetchBootstrap, bootstrap], [fetchContainers, containers]] as const) {
    const first = load();
    const second = load();
    await answer({ error: "temporarily unavailable" }, 503);
    assert.equal(await first, false, "a superseded first load must keep retrying");
    await answer({ error: "temporarily unavailable" }, 503);
    assert.equal(await second, false);
    assert.equal(store.get().data, null);
    const retry = load();
    await answer(load === fetchBootstrap ? { now: 1 } : { groups: [], now: 1, fetched_at: 1, docker_error: null });
    assert.equal(await retry, true);
    assert.equal(store.get().error, null);
    assert.ok(store.get().data);
  }
});

test("runtime refetches bootstrap and containers and notifies pages only on reopening", async () => {
  class Source {
    readyState = 0;
    handlers = new Map<string, () => void>();
    addEventListener(type: string, cb: () => void) { this.handlers.set(type, cb); }
    close() { this.readyState = 2; }
    emit(type: string) { this.handlers.get(type)?.(); }
  }
  const sources: Source[] = [];
  Object.assign(window, { EventSource: class extends Source { constructor() { super(); sources.push(this); } } });
  let reopens = 0;
  let configs = 0;
  const offReconnect = onReconnect(() => reopens++);
  const offConfig = onConfigChange(() => configs++);
  const release = stream.want("containers");
  stream.reconcile();
  const source = sources[0];
  assert.ok(source);
  source.emit("open");
  assert.equal(reopens, 0, "initial fetches handle the first open");
  source.emit("error");
  source.emit("open");
  assert.equal(reopens, 1);
  assert.equal(configs, 1, "mounted pages refetch their own data");
  assert.equal(pending.length, 2, "one bootstrap and one containers request");
  await answer({ now: 2 });
  await answer({ groups: [{ name: "restored", title: "Restored", containers: [], running: 0, stopped: 0, icon: null, collapsed: false }], now: 2, fetched_at: 2, docker_error: null });
  assert.equal(pending.length, 0);
  assert.equal(bootstrap.get().data?.now, 2);
  assert.equal(containers.get().data?.groups[0]?.name, "restored");
  offReconnect();
  offConfig();
  release();
  stream.pause();
});
