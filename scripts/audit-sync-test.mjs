#!/usr/bin/env node
// Run after `npm run build`: node scripts/audit-sync-test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dist = pathToFileURL(join(process.cwd(), "dist") + "/");
const { startAuditSync } = await import(new URL('audit-sync.js', dist));

const work = mkdtempSync(join(tmpdir(), "quorum-audit-sync-"));
const realSetTimeout = globalThis.setTimeout;
const LOCAL_TOKEN = "local-token-for-test";
const LOCAL_URL = "http://127.0.0.1:7777";
let failures = 0;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function emptyExport() {
  return json({ events: [], count: 0, head: 0 });
}

function makeHome(name) {
  const home = join(work, name);
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "hub.json"), JSON.stringify({
    agents: [{ id: "human", runtime: "human", token: LOCAL_TOKEN }],
  }));
  return home;
}

function captureSchedule(options) {
  const old = {
    setTimeout: globalThis.setTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  };
  let initial = null;
  let interval = null;
  let intervalMs = null;
  const cleared = [];
  const handle = { unref() {} };
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (delay === 2000 && initial === null) {
      initial = () => fn(...args);
      return handle;
    }
    return old.setTimeout(fn, delay, ...args);
  };
  globalThis.setInterval = (fn, delay) => {
    interval = () => fn();
    intervalMs = delay;
    return handle;
  };
  globalThis.clearInterval = (timer) => { cleared.push(timer); };
  let stop;
  try {
    stop = startAuditSync(options);
  } catch (err) {
    globalThis.clearInterval = old.clearInterval;
    throw err;
  } finally {
    globalThis.setTimeout = old.setTimeout;
    globalThis.setInterval = old.setInterval;
  }
  let stopped = false;
  return {
    get intervalMs() { return intervalMs; },
    runInitial() { assert.ok(initial, "initial tick was not scheduled"); initial(); },
    runInterval() { assert.ok(interval, "interval tick was not scheduled"); interval(); },
    stop() {
      if (stopped) return;
      stopped = true;
      try { stop(); } finally { globalThis.clearInterval = old.clearInterval; }
      assert.ok(cleared.includes(handle), "schedule.stop() must clear the periodic timer");
    },
  };
}

async function withSchedule(options, fn) {
  const schedule = captureSchedule(options);
  try { return await fn(schedule); } finally { schedule.stop(); }
}

async function withFetch(handler, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try { return await fn(); } finally { globalThis.fetch = original; }
}

async function waitFor(predicate, label, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => realSetTimeout(resolve, 5));
  }
  throw new Error("timed out waiting for " + label);
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

test("bidirectional sync preserves request order, cursors, bodies, and auth", async () => {
  const home = makeHome("bidirectional");
  const peer = "http://peer.test:9001";
  const calls = [];
  const logs = [];
  await withFetch(async (input, init = {}) => {
    const url = String(input);
    calls.push({
      url,
      method: init.method ?? "GET",
      headers: Object.fromEntries(new Headers(init.headers).entries()),
      body: init.body ? JSON.parse(init.body) : null,
    });
    if (url === peer + "/v1/plugins/audit/export?since=0") return json({ events: [{ seq: 1, id: "remote" }], count: 1, head: 1 });
    if (url === LOCAL_URL + "/v1/plugins/audit/import") return json({ received: 1, duplicates: 0, conflicts: 0 });
    if (url === LOCAL_URL + "/v1/plugins/audit/export?since=0") return json({ events: [{ seq: 2, id: "local" }], count: 1, head: 2 });
    if (url === peer + "/v1/plugins/audit/import") return json({ received: 1, duplicates: 0, conflicts: 0 });
    if (url === peer + "/v1/plugins/audit/export?since=1") return emptyExport();
    if (url === LOCAL_URL + "/v1/plugins/audit/export?since=2") return emptyExport();
    return json({ error: "unexpected" }, 500);
  }, async () => {
    await withSchedule({ home, port: 7777, peers: [{ url: peer, token: "peer-token" }], log: (line) => logs.push(line) }, async (schedule) => {
      schedule.runInitial();
      await waitFor(() => logs.length === 2, "pull and push logs");
      schedule.runInitial();
      await waitFor(() => calls.length === 6, "second tick with advanced cursors");
    });
  });
  assert.deepEqual(calls.map((call) => [call.method, call.url]), [
    ["GET", peer + "/v1/plugins/audit/export?since=0"],
    ["POST", LOCAL_URL + "/v1/plugins/audit/import"],
    ["GET", LOCAL_URL + "/v1/plugins/audit/export?since=0"],
    ["POST", peer + "/v1/plugins/audit/import"],
    ["GET", peer + "/v1/plugins/audit/export?since=1"],
    ["GET", LOCAL_URL + "/v1/plugins/audit/export?since=2"],
  ]);
  assert.deepEqual(calls.map((call) => call.headers.authorization), ["Bearer peer-token", "Bearer " + LOCAL_TOKEN, "Bearer " + LOCAL_TOKEN, "Bearer peer-token", "Bearer peer-token", "Bearer " + LOCAL_TOKEN]);
  assert.deepEqual(calls[1].body, { source: peer, rows: [{ seq: 1, id: "remote" }] });
  assert.deepEqual(calls[3].body, { source: LOCAL_URL, rows: [{ seq: 2, id: "local" }] });
});

test("peer HTTP errors and timeouts do not interrupt later peers", async () => {
  const home = makeHome("peer-failures");
  const bad = "http://bad500.test";
  const slow = "http://timeout.test";
  const good = "http://good.test";
  const calls = [];
  const logs = [];
  const realTimeout = AbortSignal.timeout;
  // 让生产代码的 15s 请求超时在测试中快速触发；断言 mock 确实看到了 signal。
  AbortSignal.timeout = (ms) => realTimeout(Math.min(ms, 60));
  try {
  await withFetch(async (input, init = {}) => {
    const url = String(input);
    calls.push(url);
    if (url.startsWith(bad)) return json({ error: "boom" }, 500);
    if (url.startsWith(slow)) return new Promise((resolve, reject) => {
      const signal = init.signal;
      if (!signal) return reject(new Error("slow peer received no timeout signal"));
      signal.addEventListener("abort", () => reject(signal.reason ?? new DOMException("timed out", "TimeoutError")), { once: true });
    });
    if (url.startsWith(good) || url.startsWith(LOCAL_URL)) return emptyExport();
    return json({ error: "unexpected" }, 500);
  }, async () => {
    await withSchedule({ home, port: 7777, peers: [{ url: bad, token: "a" }, { url: slow, token: "b" }, { url: good, token: "c" }], log: (line) => logs.push(line) }, async (schedule) => {
      schedule.runInitial();
      await waitFor(() => calls.length === 4 && logs.length === 2, "isolated peer failures");
    });
  });
  } finally {
    AbortSignal.timeout = realTimeout;
  }
  assert.equal(calls.filter((url) => url.startsWith(good)).length, 1);
  assert.equal(calls.filter((url) => url === LOCAL_URL + "/v1/plugins/audit/export?since=0").length, 1);
  assert.equal(calls.some((url) => url === LOCAL_URL + "/v1/plugins/audit/import"), false);
  assert.match(logs[0], /export HTTP 500/);
  assert.match(logs[1], /timeout|timed out/i);
});

test("local import failure skips push and retries from the unchanged cursor", async () => {
  const home = makeHome("import-failure");
  const peer = "http://peer.test:9002";
  const calls = [];
  const logs = [];
  await withFetch(async (input) => {
    const url = String(input);
    calls.push(url);
    if (url === peer + "/v1/plugins/audit/export?since=0") return json({ events: [{ seq: 1 }], count: 1, head: 1 });
    if (url === LOCAL_URL + "/v1/plugins/audit/import") return json({ error: "disk full" }, 500);
    return json({ error: "unexpected" }, 500);
  }, async () => {
    await withSchedule({ home, port: 7777, peers: [{ url: peer, token: "peer-token" }], log: (line) => logs.push(line) }, async (schedule) => {
      schedule.runInitial();
      await waitFor(() => logs.length === 1, "first import failure");
      schedule.runInitial();
      await waitFor(() => logs.length === 2, "second import failure");
    });
  });
  assert.deepEqual(calls, [
    peer + "/v1/plugins/audit/export?since=0",
    LOCAL_URL + "/v1/plugins/audit/import",
    peer + "/v1/plugins/audit/export?since=0",
    LOCAL_URL + "/v1/plugins/audit/import",
  ]);
});

test("empty export pages do not create import requests", async () => {
  const home = makeHome("empty");
  const peer = "http://peer.test:9003";
  const calls = [];
  await withFetch(async (input, init = {}) => {
    calls.push({ url: String(input), method: init.method ?? "GET" });
    return emptyExport();
  }, async () => {
    await withSchedule({ home, port: 7777, peers: [{ url: peer, token: "peer-token" }] }, async (schedule) => {
      schedule.runInitial();
      await waitFor(() => calls.length === 2, "empty pull and push exports");
    });
  });
  assert.deepEqual(calls.map((call) => call.method), ["GET", "GET"]);
});

test("configuration failures are logged without escaping the tick", async () => {
  const homeFile = join(work, "home-is-a-file");
  writeFileSync(homeFile, "not a directory");
  const logs = [];
  let calls = 0;
  await withFetch(async () => { calls++; return emptyExport(); }, async () => {
    await withSchedule({ home: homeFile, port: 7777, peers: [{ url: "http://peer.test:9004", token: "peer-token" }], log: (line) => logs.push(line) }, async (schedule) => {
      schedule.runInitial();
      await waitFor(() => logs.length === 1, "configuration failure log");
    });
  });
  assert.equal(calls, 0);
  assert.match(logs[0], /同步失败/);
});

test("invalid intervals fall back to 60 seconds and short intervals clamp to 5 seconds", async () => {
  const home = makeHome("intervals");
  const peers = [{ url: "http://peer.test:9005", token: "peer-token" }];
  const invalid = captureSchedule({ home, port: 7777, peers, intervalS: Number.NaN });
  try { assert.equal(invalid.intervalMs, 60_000); } finally { invalid.stop(); }
  const short = captureSchedule({ home, port: 7777, peers, intervalS: 1 });
  try { assert.equal(short.intervalMs, 5_000); } finally { short.stop(); }
  const previous = process.env.QUORUM_AUDIT_SYNC_INTERVAL_S;
  // 环境变量必须在 try/finally 里还原：captureSchedule 抛错时若跳过还原，
  // 后续测试会带着 "not-a-number" 跑，把最初的失败变成顺序相关的怪现象。
  let fromEnv;
  try {
    process.env.QUORUM_AUDIT_SYNC_INTERVAL_S = "not-a-number";
    fromEnv = captureSchedule({ home, port: 7777, peers });
  } finally {
    if (previous === undefined) delete process.env.QUORUM_AUDIT_SYNC_INTERVAL_S;
    else process.env.QUORUM_AUDIT_SYNC_INTERVAL_S = previous;
  }
  try { assert.equal(fromEnv.intervalMs, 60_000); } finally { fromEnv.stop(); }
});

test("interval ticks cannot overlap an in-flight sync", async () => {
  const home = makeHome("overlap");
  const peer = "http://peer.test:9006";
  const calls = [];
  const logs = [];
  let releaseFirst;
  const firstResponse = new Promise((resolve) => { releaseFirst = resolve; });
  let peerExports = 0;
  let localExports = 0;
  await withFetch(async (input) => {
    const url = String(input);
    calls.push(url);
    if (url === peer + "/v1/plugins/audit/export?since=0") {
      peerExports++;
      return peerExports === 1 ? firstResponse : emptyExport();
    }
    if (url === LOCAL_URL + "/v1/plugins/audit/export?since=0") {
      localExports++;
      return localExports === 1 ? json({ events: [{ seq: 1 }], count: 1, head: 1 }) : emptyExport();
    }
    if (url === peer + "/v1/plugins/audit/import") return json({ received: 1, duplicates: 0, conflicts: 0 });
    return json({ error: "unexpected" }, 500);
  }, async () => {
    await withSchedule({ home, port: 7777, peers: [{ url: peer, token: "peer-token" }], intervalS: 5, log: (line) => logs.push(line) }, async (schedule) => {
      schedule.runInitial();
      await waitFor(() => calls.length === 1, "first pending export");
      schedule.runInterval();
      await flush();
      assert.equal(calls.length, 1, "overlapping interval tick must be skipped");
      releaseFirst(emptyExport());
      await waitFor(() => logs.length === 1, "completed first sync");
      await flush();
      schedule.runInterval();
      await waitFor(() => calls.length === 5, "next interval sync");
    });
  });
});

test("stop aborts the active request and prevents later imports or ticks", async () => {
  const home = makeHome("stop");
  const peer = "http://peer.test:9007";
  const calls = [];
  const logs = [];
  let aborted = false;
  await withFetch(async (input, init = {}) => {
    calls.push(String(input));
    return new Promise((resolve, reject) => {
      const signal = init.signal;
      signal.addEventListener("abort", () => {
        aborted = true;
        reject(signal.reason ?? new DOMException("aborted", "AbortError"));
      }, { once: true });
    });
  }, async () => {
    await withSchedule({ home, port: 7777, peers: [{ url: peer, token: "peer-token" }], log: (line) => logs.push(line) }, async (schedule) => {
      schedule.runInitial();
      await waitFor(() => calls.length === 1, "active export");
      schedule.stop();
      await waitFor(() => logs.length === 1, "abort failure log");
      schedule.runInitial();
      await flush();
      assert.equal(calls.length, 1);
    });
  });
  assert.equal(aborted, true);
  assert.equal(calls.length, 1);
});

try {
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log("PASS " + name);
    } catch (err) {
      failures++;
      console.error("FAIL " + name + " — " + (err instanceof Error ? err.stack : String(err)));
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

if (failures) process.exitCode = 1;
else console.log("audit-sync-test: all passed");
