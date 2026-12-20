#!/usr/bin/env node
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { buildHandoff } from "../dist/handoff.js";
import { buildFreshness, runDoctor } from "../dist/doctor.js";
import { addIndexKey, fingerprint, rotateIndexKey } from "../dist/index-keys.js";
import { pruneMemoryReplay, signConnectorBody, verifyConnectorRequest } from "../dist/connectors.js";
import { parseVersion, satisfies, validateRange } from "../dist/semver.js";
import { parseLaunchctlEnvironment } from "../dist/service.js";
import { agentMcpKey, installMcp } from "../dist/installers.js";
import { buildMcpSnippet, isMcpInstalled, mcpEntryUrlConflict } from "../dist/mcp-info.js";

const work = mkdtempSync(join(tmpdir(), "quorum-med-core-"));
let failures = 0;
let mockSerial = 0;
async function test(name, fn) {
  try { await fn(); console.log("PASS " + name); }
  catch (err) { failures++; console.error("FAIL " + name + " — " + (err instanceof Error ? err.stack : String(err))); }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) { if (predicate()) return; await sleep(20); }
  throw new Error("condition timed out");
}
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close((err) => err ? reject(err) : resolve(port));
    });
  });
}
async function withLaunchctlMock(handler, fn) {
  const original = childProcess.spawnSync;
  childProcess.spawnSync = (command, args, options) => command === "launchctl" ? handler(args, options) : original(command, args, options);
  syncBuiltinESMExports();
  try { return await fn(); }
  finally { childProcess.spawnSync = original; syncBuiltinESMExports(); }
}
async function withOfflineFetch(fn) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("offline test"); };
  try { return await fn(); } finally { globalThis.fetch = original; }
}
function message(id, type, text, createdAt) {
  return { id, threadId: "thr_test", from: type === "question" ? "a" : "b", to: [type === "question" ? "b" : "a"], type, text, context: null, hop: 1, status: "answered", createdAt };
}
function agent(id, args = []) {
  return { id, runtime: "generic", displayName: id, cwd: work, skills: [], wakeMode: "consult", wake: { command: "true", args, stdinPrompt: true, parse: "raw" }, role: "member", dispatchable: true, token: "tok-" + id, createdAt: new Date().toISOString() };
}

try {
  await test("M212/M213 semver rejects junk and malformed comparators", () => {
    assert.deepEqual(parseVersion("1.2.3"), { major: 1, minor: 2, patch: 3, prerelease: [] });
    assert.deepEqual(parseVersion("1.2"), { major: 1, minor: 2, patch: 0, prerelease: [] });
    assert.deepEqual(parseVersion("0.3.1-beta.2"), { major: 0, minor: 3, patch: 1, prerelease: ["beta", "2"] });
    for (const bad of ["1.2.3garbage", "1.2.3.4", "1.2.3-rc.01", ">=1.2.3", "1"]) assert.equal(parseVersion(bad), null, bad);
    assert.equal(validateRange(">0.1"), null);
    assert.equal(validateRange(">=<1.2.3"), "无法解析的版本约束: >=<1.2.3");
    assert.equal(validateRange("==1.2.3"), "无法解析的版本约束: ==1.2.3");
    assert.equal(satisfies("0.1.5", ">0.1"), true);
    assert.equal(satisfies("1.2.3", "1.2.3garbage"), false);
    assert.equal(satisfies("0.3.1-beta.2", ">=0.3.0"), true);
    assert.equal(satisfies("0.3.1-beta.2", ">=0.3.1"), false);
    assert.equal(satisfies("0.3.1-beta.2", "0.3.1-beta.2"), true);
    assert.equal(satisfies("0.3.1-beta.2", ">0.3.1-alpha"), true);
    assert.equal(satisfies("0.3.1-beta.2", "<0.3.1-beta.10"), true);
  });

  await test("M192 index key fingerprints accept PEM and base64 DER", () => {
    const { publicKey } = generateKeyPairSync("ed25519");
    const pem = publicKey.export({ format: "pem", type: "spki" }).toString();
    const der = publicKey.export({ format: "der", type: "spki" });
    const expected = createHash("sha256").update(der).digest("hex");
    assert.equal(fingerprint(pem), expected);
    assert.equal(fingerprint(der.toString("base64")), expected);
    const home = join(work, "keys");
    assert.equal(addIndexKey(home, "der", der.toString("base64")).fingerprint, expected);
    assert.equal(rotateIndexKey(home, "der", "pem", pem).fingerprint, expected);
  });

  await test("M031 replay cache sweeps expired unique requests", () => {
    const now = Date.now() + 600_000;
    pruneMemoryReplay(Date.now());
    for (const body of ["{\"n\":1}", "{\"n\":2}"]) {
      const headers = signConnectorBody("secret", body, now);
      assert.equal(verifyConnectorRequest({ id: "cache-test", secret: "secret" }, headers, body, now).ok, true);
    }
    assert.ok(pruneMemoryReplay(now + 600_000) >= 2);
  });

  await test("M134 handoff pairs each answer with the nearest prior question once", () => {
    const messages = [
      message("q1", "question", "first?", "2026-01-01T00:00:00.000Z"),
      message("q2", "question", "second?", "2026-01-01T00:00:01.000Z"),
      message("a1", "answer", "one answer", "2026-01-01T00:00:02.000Z"),
      message("a2", "answer", "orphan answer", "2026-01-01T00:00:03.000Z"),
    ];
    const packet = buildHandoff({ listMessages: () => messages }, "thr_test");
    assert.deepEqual(packet.exchanges, [{ q: "first?", a: "（无答复）" }, { q: "second?", a: "one answer" }]);
  });

  await test("M135 handoff final serialized estimate respects small budgets", () => {
    const messages = [message("q", "question", "requirement ".repeat(100), "2026-01-01T00:00:00.000Z"), message("a", "answer", "PASS result ".repeat(100), "2026-01-01T00:00:01.000Z")];
    for (const budget of [200, 300, 1000]) {
      const packet = buildHandoff({ listMessages: () => messages }, "thr_test", budget);
      assert.ok(packet.tokensEstimated <= budget, JSON.stringify({ budget, tokens: packet.tokensEstimated }));
    }
    assert.equal(buildHandoff({ listMessages: () => messages }, "thr_test", 200).exchanges.length, 0);
    assert.throws(() => buildHandoff({ listMessages: () => messages }, "thr_test", 1), /budget too small/);
  });

  await test("M149 build freshness checks every compiled module", () => {
    const root = join(work, "freshness");
    mkdirSync(join(root, "src"), { recursive: true });
    mkdirSync(join(root, "dist"), { recursive: true });
    writeFileSync(join(root, "src", "main.ts"), "export {};\n");
    writeFileSync(join(root, "src", "other.ts"), "export {};\n");
    writeFileSync(join(root, "dist", "main.js"), "export {};\n");
    writeFileSync(join(root, "dist", "other.js"), "export {};\n");
    const future = new Date(Date.now() + 10_000);
    const past = new Date(Date.now() - 10_000);
    utimesSync(join(root, "src", "other.ts"), future, future);
    utimesSync(join(root, "dist", "other.js"), past, past);
    assert.equal(buildFreshness(root).level, "warn");
    rmSync(join(root, "dist", "other.js"));
    assert.equal(buildFreshness(root).level, "fail");
  });

  await test("M117 launchctl environment parser keeps only environment values", () => {
    const parsed = parseLaunchctlEnvironment("state = running\nenvironment = {\n  OPENROUTER_API_KEY => real-key\n  EMPTY => \n}\npath = /tmp\n");
    assert.deepEqual(parsed, { OPENROUTER_API_KEY: "real-key", EMPTY: "" });
  });

  await test("service uninstall keeps plist when bootout fails", async () => {
    if (process.platform !== "darwin") return;
    const home = join(work, "uninstall-home");
    const plistDir = join(work, "uninstall-plists");
    mkdirSync(plistDir, { recursive: true });
    await withLaunchctlMock((args) => args[0] === "print" ? { status: 0, stdout: "", stderr: "" } : { status: 1, stdout: "", stderr: "bootout failed" }, async () => {
      const service = await import("../dist/service.js?mock=" + (++mockSerial));
      const paths = service.servicePaths(home, plistDir);
      writeFileSync(paths.plistPath, "old plist");
      const result = service.uninstallService(home, plistDir);
      assert.equal(result.ok, false);
      assert.match(result.error, /停止服务失败/);
      assert.equal(readFileSync(paths.plistPath, "utf8"), "old plist");
    });
  });

  await test("service install restores the previous plist and service after failure", async () => {
    if (process.platform !== "darwin") return;
    const home = join(work, "install-home");
    const plistDir = join(work, "install-plists");
    const mainPath = join(work, "main.js");
    mkdirSync(plistDir, { recursive: true });
    writeFileSync(mainPath, "export {};\n");
    const port = await freePort();
    let bootstrapCalls = 0;
    await withLaunchctlMock((args) => {
      if (args[0] === "print") return { status: 0, stdout: "", stderr: "" };
      if (args[0] === "bootout") return { status: 0, stdout: "", stderr: "" };
      if (args[0] === "bootstrap") { bootstrapCalls++; return bootstrapCalls === 1 ? { status: 1, stdout: "", stderr: "bootstrap failed" } : { status: 0, stdout: "", stderr: "" }; }
      if (args[0] === "load") return { status: 1, stdout: "", stderr: "load failed" };
      return { status: 1, stdout: "", stderr: "unexpected launchctl" };
    }, async () => {
      const service = await import("../dist/service.js?mock=" + (++mockSerial));
      const paths = service.servicePaths(home, plistDir);
      writeFileSync(paths.plistPath, "old plist");
      const result = await service.installService({ home, plistDir, port, mainPath, nodePath: process.execPath, cwd: work });
      assert.equal(result.ok, false);
      assert.match(result.error, /launchctl 加载失败/);
      assert.equal(readFileSync(paths.plistPath, "utf8"), "old plist");
      assert.equal(bootstrapCalls, 2);
    });
  });

  await test("M118 doctor treats a missing home as not-yet-initialized", async () => {
    const home = join(work, "missing", "nested", "home");
    const result = await withOfflineFetch(() => runDoctor(home));
    assert.equal(result.checks.find((check) => check.id === "data").level, "warn");
    assert.equal(result.checks.find((check) => check.id === "config").level, "warn");
  });

  await test("M117 doctor ignores shell keys and empty env assignments", async () => {
    const home = join(work, "doctor-env");
    mkdirSync(home, { recursive: true });
    const port = await freePort();
    writeFileSync(join(home, "hub.json"), JSON.stringify({ port, agents: [agent("worker", ["--provider", "openrouter"])] }));
    writeFileSync(join(home, "env"), "OPENROUTER_API_KEY=\n");
    const previous = process.env.OPENROUTER_API_KEY;
    process.env.OPENROUTER_API_KEY = "shell-only";
    try {
      const empty = await withOfflineFetch(() => runDoctor(home));
      assert.equal(empty.checks.find((check) => check.id === "agent-worker-key").level, "warn");
      writeFileSync(join(home, "env"), "export OPENROUTER_API_KEY=\"file-key\"\n");
      const configured = await withOfflineFetch(() => runDoctor(home));
      assert.equal(configured.checks.some((check) => check.id === "agent-worker-key"), false);
    } finally {
      if (previous === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = previous;
    }
  });

  await test("M117 doctor prefers the loaded service environment over the env file", async () => {
    const home = join(work, "doctor-service-env");
    mkdirSync(home, { recursive: true });
    const port = await freePort();
    writeFileSync(join(home, "hub.json"), JSON.stringify({ port, agents: [agent("worker", ["--provider", "openrouter"])] }));
    writeFileSync(join(home, "env"), "OPENROUTER_API_KEY=file-key\n");
    let serviceKey = "";
    await withLaunchctlMock((args) => args[0] === "print"
      ? { status: 0, stdout: "environment = {\n  OPENROUTER_API_KEY => " + serviceKey + "\n}\n", stderr: "" }
      : { status: 1, stdout: "", stderr: "unexpected launchctl" }, async () => {
      const missing = await withOfflineFetch(() => runDoctor(home));
      assert.equal(missing.checks.find((check) => check.id === "agent-worker-key").level, "warn");
      serviceKey = "service-key";
      const present = await withOfflineFetch(() => runDoctor(home));
      assert.equal(present.checks.some((check) => check.id === "agent-worker-key"), false);
    });
  });

  await test("M150 doctor does not migrate legacy models.json", async () => {
    const home = join(work, "doctor-model");
    const agentDir = join(home, "pi");
    mkdirSync(agentDir, { recursive: true });
    const port = await freePort();
    writeFileSync(join(home, "hub.json"), JSON.stringify({ port, agents: [], quorum: { enabled: true, provider: "hub", model: "m", agentDir } }));
    const modelsPath = join(agentDir, "models.json");
    const before = JSON.stringify({ providers: { hub: { baseUrl: "https://example.invalid/v1", apiKeyEnv: "MODEL_KEY", models: [{ id: "m" }] } } }, null, 2) + "\n";
    writeFileSync(modelsPath, before);
    const mtime = (await import("node:fs")).statSync(modelsPath).mtimeMs;
    const result = await withOfflineFetch(() => runDoctor(home));
    assert.equal(result.checks.find((check) => check.id === "quorum-model").level, "ok");
    assert.equal(readFileSync(modelsPath, "utf8"), before);
    assert.equal((await import("node:fs")).statSync(modelsPath).mtimeMs, mtime);
  });

  await test("M110 MCP detection requires exact JSON, DSH, and Codex keys", async () => {
    const previousHome = process.env.HOME;
    const fakeHome = join(work, "mcp-home");
    process.env.HOME = fakeHome;
    try {
      const claudePath = join(fakeHome, ".claude.json");
      const dshPath = join(fakeHome, ".dsh", "profiles", "desktop", "cordis.patch.yml");
      const codexPath = join(fakeHome, ".codex", "config.toml");
      mkdirSync(join(fakeHome, ".dsh", "profiles", "desktop"), { recursive: true });
      mkdirSync(join(fakeHome, ".codex"), { recursive: true });
      writeFileSync(claudePath, JSON.stringify({ mcpServers: { "quorum-agent-a": { headers: { Authorization: "Bearer tok-agent-a-extra" } } } }));
      writeFileSync(dshPath, "serverName: \"quorum-agent-a\"\n");
      writeFileSync(codexPath, "[mcp_servers.quorum-agent-a]\nurl = \"http://127.0.0.1:7676/mcp\"\n");
      assert.equal(isMcpInstalled("claude", "desktop", "agent", "tok-agent-a"), false);
      assert.equal(isMcpInstalled("dsh", "desktop", "agent"), false);
      assert.equal(isMcpInstalled("codex", "desktop", "agent"), false);
      assert.equal(isMcpInstalled("dsh", "desktop", "agent-a"), true);
      assert.equal(isMcpInstalled("codex", "desktop", "agent-a"), true);
      assert.equal(mcpEntryUrlConflict("dsh", "desktop", "agent", "http://127.0.0.1:9999"), null);
      const snippet = buildMcpSnippet("codex", 7676, "http", "agent-a");
      installMcp({ target: "codex", agent: agent("agent-a"), hubUrl: "http://127.0.0.1:7676" });
      const actualUrls = readFileSync(codexPath, "utf8").split("\n").filter((line) => line.startsWith("url = "));
      const snippetUrls = snippet.split("\n").filter((line) => line.startsWith("url = "));
      assert.equal(snippetUrls.length, 2);
      for (const line of snippetUrls) assert.ok(actualUrls.includes(line), line);
      assert.ok(actualUrls.some((line) => line.includes("profile=standard")));
      assert.ok(actualUrls.some((line) => line.includes("profile=direct")));
      assert.equal(agentMcpKey("agent-a"), "quorum-agent-a");
    } finally {
      if (previousHome === undefined) delete process.env.HOME; else process.env.HOME = previousHome;
    }
  });

  await test("M198 MCP shim aborts the Hub fetch when the client cancels", async () => {
    let requestSeen = false;
    let requestAborted = false;
    const server = createHttpServer((req, res) => {
      req.resume();
      req.on("end", () => { requestSeen = true; });
      res.on("close", () => { if (!res.writableEnded) requestAborted = true; });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const transport = new StdioClientTransport({ command: process.execPath, args: [join(process.cwd(), "dist", "mcp-shim.js")], env: { ...process.env, AGENT_HUB_URL: "http://127.0.0.1:" + port, AGENT_HUB_TOKEN: "tok-test" }, stderr: "pipe" });
    transport.stderr?.on("data", () => {});
    const client = new Client({ name: "med-core-test", version: "1.0.0" });
    try {
      await client.connect(transport);
      const controller = new AbortController();
      const call = client.callTool({ name: "thread_wait", arguments: { thread_id: "thr_test", wait_s: 10 } }, undefined, { signal: controller.signal });
      await waitFor(() => requestSeen);
      controller.abort();
      await assert.rejects(call);
      await waitFor(() => requestAborted);
    } finally {
      try { await client.close(); } catch {}
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });
} finally {
  rmSync(work, { recursive: true, force: true });
}

if (failures) { console.error(failures + " 项失败"); process.exit(1); }
console.log("med-core-stability-test: 全部通过");
