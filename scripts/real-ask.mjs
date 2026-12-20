/**
 * 真机实测：让「真实 claude 会话」（读真实 ~/.claude.json 全局 MCP 配置，不带 --mcp-config）
 * 通过 agenthub 垫片调用 Hub 的 ask_agent，Hub 再拉起无头 claude 会诊实例作答。
 * 与 e2e.mjs 的区别：这里不写任何临时 MCP 配置，完全走安装进真实环境的那一套。
 *
 * 用法：node scripts/real-ask.mjs [--q "问题"] [--to claude-consult]
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HUB = process.env.AGENT_HUB_URL ?? "http://127.0.0.1:7676";

const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = args.indexOf("--" + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const TO = flag("to", "claude-consult");
const QUESTION = flag("q",
  "MVP 的 ask 是同步阻塞（默认 120s），而常见 MCP 客户端有 60s 调用超时。" +
  "P1 应该怎么改：(a) 把默认超时降到 55s 并强制调用方显式传 timeout_s；(b) 改成异步 pending + 轮询线程状态；" +
  "(c) MCP 工具立即返回 pending，答复就绪后经 SSE 推送。请给出选择和理由，并指出 src/router.ts 里要动哪里。");
const TIMEOUT_MS = Number(process.env.REAL_ASK_TIMEOUT_MS ?? 180000);
if (!Number.isInteger(TIMEOUT_MS) || TIMEOUT_MS <= 0) {
  console.error("REAL_ASK_TIMEOUT_MS 必须是正整数毫秒");
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function signalChild(child, signal) {
  try {
    if (child.pid && process.platform !== "win32") process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch { /* 已退出 */ }
}

async function stopChild(child) {
  if (child.exitCode !== null || child.signalCode !== null) {
    signalChild(child, "SIGKILL");
    return;
  }
  const exited = new Promise((resolve) => child.once("exit", resolve));
  signalChild(child, "SIGTERM");
  await Promise.race([exited, sleep(2000)]);
  signalChild(child, "SIGKILL");
  await Promise.race([exited, sleep(1000)]);
}

async function doctor() {
  try {
    const r = await fetch(HUB + "/v1/health", { signal: AbortSignal.timeout(5000) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

const health = await doctor();
if (!health) {
  console.error("Hub 不在线（" + HUB + "）。先启动：node dist/main.js serve");
  process.exit(1);
}
console.log("Hub 在线:", JSON.stringify(health));

const prompt = [
  "你在一个「跨厂商 AI Agent 协作总线」（Agent Hub）的真实环境里，你是求助方。",
  "请用 mcp__agenthub__list_agents 看一下有哪些 Agent，然后用 mcp__agenthub__ask_agent 向 " + TO + " 求助下面这个问题。",
  "",
  "问题：" + QUESTION,
  "",
  "要求：",
  "1. 上下文包必须结构化（task_summary / question_focus / files / tried / constraints），files 用真实路径；",
  "2. 只调用 mcp__agenthub__list_agents 和 mcp__agenthub__ask_agent，不要做别的事；",
  "3. 拿到答复后，原样转述答复要点，并明确说你采纳还是驳回、为什么。",
].join("\n");

console.log("--- 求助方提示词 ---");
console.log(prompt);
console.log("--- 启动真实 claude 会话（读真实 ~/.claude.json）---");

const started = Date.now();
let child = null;
let code = null;
let timedOut = false;
let waitError = null;
let out = "", err = "";

try {
  child = spawn("claude", [
    "-p",
    "--output-format", "json",
    // 注意：不传 --mcp-config，让它读真实全局配置里安装的 agenthub 服务器
    // 同上：异步求助必须能 check_thread / thread_wait 才拿得到结果。
    "--allowedTools", "mcp__agenthub__list_agents,mcp__agenthub__ask_agent,mcp__agenthub__check_thread,mcp__agenthub__thread_wait",
  ], { cwd: ROOT, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32" });
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { err += d; });
  child.stdin.on("error", () => {});

  const closed = new Promise((resolve, reject) => {
    child.once("close", resolve);
    child.once("error", reject);
  });
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      signalChild(child, "SIGTERM");
      setTimeout(() => signalChild(child, "SIGKILL"), 2000).unref();
      reject(new Error("claude 会话超时（" + TIMEOUT_MS + "ms）"));
    }, TIMEOUT_MS);
  });
  try {
    child.stdin.write(prompt);
    child.stdin.end();
    code = await Promise.race([closed, timeout]);
  } catch (e) {
    waitError = e instanceof Error ? e : new Error(String(e));
  } finally {
    clearTimeout(timer);
  }
} finally {
  if (child) await stopChild(child);
}

const ms = Date.now() - started;
console.log("exit=" + code + " 耗时=" + (ms / 1000).toFixed(1) + "s");
if (timedOut) console.error("real-ask: " + (waitError?.message ?? "会话超时"));
if (waitError && !timedOut) console.error("real-ask: " + waitError.message);
if (err.trim()) console.log("--- stderr ---\n" + err.trim().slice(0, 2000));
let parsed = null;
try { parsed = JSON.parse(out); } catch { /* 忽略 */ }
if (parsed) {
  console.log("cost_usd=" + (parsed.total_cost_usd ?? "?"));
  console.log("--- 求助方最终输出 ---");
  console.log(parsed.result ?? JSON.stringify(parsed).slice(0, 4000));
} else {
  console.log("--- 原始输出 ---");
  console.log(out.slice(0, 6000));
}

try {
  const headers = process.env.AGENT_HUB_TOKEN ? { Authorization: "Bearer " + process.env.AGENT_HUB_TOKEN } : {};
  const res = await fetch(HUB + "/v1/threads?limit=5", { headers, signal: AbortSignal.timeout(5000) });
  const th = res.ok ? await res.json() : null;
  console.log("--- 最近线程 ---");
  for (const t of th?.threads ?? []) {
    console.log([t.id, t.status, t.fromAgent + " -> " + t.toAgent, "hop=" + t.hop, "tokens=" + t.tokensUsed].join("  "));
  }
} catch (e) { console.error("real-ask: 最终诊断失败: " + String(e)); }

process.exitCode = timedOut || waitError || code !== 0 ? 1 : 0;