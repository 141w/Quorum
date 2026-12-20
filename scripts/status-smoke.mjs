#!/usr/bin/env node
/**
 * status-smoke：quorum-status 端到端冒烟。
 *   替身 hub（scripts/status-stub-hub.cjs）→ Go 状态服务 → 断言快照/鉴权/SSE 全链路。
 *
 * 覆盖（设计稿 §6.1）：
 *   - 无 token 401 / 带 token 200（Bearer 口径对齐 hub）
 *   - 五态矩阵：busy（working 线程 / quorum running）、waiting（manual open）、
 *     failed（24h 内 failed）、done（窗口内 completed）、idle
 *   - attention 队列：failed_thread + pending_manual，按 age 倒序
 *   - stats 口径
 *   - 事件全链路：POST /__smoke/state 推事件 → Go 防抖刷新 → status:events
 *     收到 agent.state_changed（quorum busy→failed）+ 快照更新 + attention 增加
 *   - SSE 补放不在覆盖范围（替身 history 恒空，与 fake-hub 同口径）
 *
 * Go 二进制缺失时警告并跳过（exit 0）：未装 Go 的机器不阻断 npm run smoke。
 */
import { spawn } from 'node:child_process';
import { get, request } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const STUB_TOKEN = 'stubtok_status_smoke';
const GOARCH = process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'amd64' : process.arch;
const binary = join(root, 'dist', 'status', `quorum-status-${process.platform}-${GOARCH}${process.platform === 'win32' ? '.exe' : ''}`);

let failures = 0;
function check(name, cond, extra) {
  if (cond) {
    console.log('  ok  ' + name);
  } else {
    failures++;
    console.log('  FAIL ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : ''));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createNetServer();
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

function httpGet(url, token) {
  return new Promise((resolve, reject) => {
    const req = get(url, { headers: token ? { Authorization: 'Bearer ' + token } : {} }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(body); } catch { /* 保持 null */ }
        resolve({ status: res.statusCode, body, json });
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('GET 超时: ' + url)));
  });
}

function httpPost(url, token, obj) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(obj);
    const req = request(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
    }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(body); } catch { /* 保持 null */ }
        resolve({ status: res.statusCode, body, json });
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('POST 超时: ' + url)));
    req.end(payload);
  });
}

/** 连 SSE，onEvent 每条事件回调；返回 close()。 */
function openSSE(url, token, onEvent) {
  return new Promise((resolve, reject) => {
    const req = get(url, { headers: { Authorization: 'Bearer ' + token } }, (res) => {
      res.setEncoding('utf8');
      let buf = '';
      res.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const line = frame.split('\n').find((l) => l.startsWith('data:'));
          if (!line) continue;
          try { onEvent(JSON.parse(line.slice(5).trim())); } catch { /* 忽略坏帧 */ }
        }
      });
      resolve(() => req.destroy());
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('SSE 超时')));
  });
}

async function waitFor(fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch { /* 重试 */ }
    if (Date.now() >= deadline) throw new Error('等待超时: ' + label);
    await sleep(150);
  }
}

function agentState(snap, id) {
  const a = (snap.agents || []).find((x) => x.id === id);
  return a ? a.state : '<missing>';
}

async function main() {
  const { existsSync } = await import('node:fs');
  if (!existsSync(binary)) throw new Error('未找到当前平台的状态服务二进制 ' + binary + '，请先 npm run build:status');

  const stubPort = await freePort();
  const statusPort = await freePort();
  const home = mkdtempSync(join(tmpdir(), 'quorum-status-smoke-'));
  // token 走 hub.json 路径（不设 AGENT_HUB_TOKEN），验证 Go 自读凭证
  writeFileSync(join(home, 'hub.json'), JSON.stringify({
    host: '127.0.0.1',
    port: stubPort,
    agents: [{ id: 'human', token: STUB_TOKEN }],
  }, null, 2));

  const children = [];
  const cleanup = () => {
    for (const c of children) { try { c.kill('SIGTERM'); } catch { /* 已退出 */ } }
    try { rmSync(home, { recursive: true, force: true }); } catch { /* 忽略 */ }
  };
  process.on('exit', cleanup);

  const stub = spawn(process.execPath, [join(root, 'scripts', 'status-stub-hub.cjs')], {
    env: { ...process.env, STUB_PORT: String(stubPort), STUB_TOKEN },
    stdio: 'ignore',
  });
  children.push(stub);

  try {
    // 必须先等替身 hub 真的在听，再起 Go。
    // 否则 Go 的首帧 refresh 会打在还没 listen 的端口上，而它此后只在
    // 30s 兜底 tick 才重试（SSE 重连不发 reconnects 信号），8s 门闩必然超时。
    // 这是启动顺序竞态，不是 derive/API 的问题——冒烟不该依赖它。
    await waitFor(async () => {
      try {
        const h = await httpGet(`http://127.0.0.1:${stubPort}/v1/health`);
        return h.status === 200;
      } catch { return false; }
    }, 5000, '替身 hub 就绪');

    const go = spawn(binary, [], {
      env: { ...process.env, AGENT_HUB_HOME: home, QUORUM_STATUS_PORT: String(statusPort) },
      stdio: 'ignore',
    });
    children.push(go);

    await waitFor(async () => {
      try {
        const h = await httpGet(`http://127.0.0.1:${statusPort}/v1/status/health`);
        return h.json && h.json.ok === true && h.json.ready === true;
      } catch { return false; }
    }, 8000, 'Go 服务就绪（ready）');

    const base = `http://127.0.0.1:${statusPort}`;

    // 1) 鉴权口径
    const noAuth = await httpGet(base + '/v1/status/snapshot');
    check('无 token 得 401', noAuth.status === 401, noAuth.status);
    const badAuth = await httpGet(base + '/v1/status/snapshot', 'wrong-token');
    check('错 token 得 401', badAuth.status === 401, badAuth.status);

    // 2) 首帧快照：五态矩阵 + attention + stats
    const first = await httpGet(base + '/v1/status/snapshot', STUB_TOKEN);
    check('带 token 得 200', first.status === 200, first.status);
    const snap = first.json;
    check('schema_version=1', snap.schema_version === 1, snap.schema_version);
    check('hub.online=true', snap.hub && snap.hub.online === true, snap.hub);
    check('hub.quorum_running=true', snap.hub && snap.hub.quorum_running === true);
    check('a-work=busy（working 线程）', agentState(snap, 'a-work') === 'busy', agentState(snap, 'a-work'));
    check('a-fail=failed（24h 内）', agentState(snap, 'a-fail') === 'failed', agentState(snap, 'a-fail'));
    check('a-done=done（窗口内 completed）', agentState(snap, 'a-done') === 'done', agentState(snap, 'a-done'));
    check('a-idle=idle（无线程）', agentState(snap, 'a-idle') === 'idle', agentState(snap, 'a-idle'));
    check('human=waiting（manual open）', agentState(snap, 'human') === 'waiting', agentState(snap, 'human'));
    check('quorum=busy（status.running）', agentState(snap, 'quorum') === 'busy', agentState(snap, 'quorum'));
    const human = (snap.agents || []).find((a) => a.id === 'human');
    check('human.waiting_on_you=true', human && human.waiting_on_you === true, human);
    check('attention 倒序 [failed_thread, pending_manual]',
      JSON.stringify((snap.attention || []).map((i) => i.kind)) === JSON.stringify(['failed_thread', 'pending_manual']),
      snap.attention);
    check('stats open=2 completed=1 failed=1 pending_manual=1',
      snap.stats && snap.stats.open === 2 && snap.stats.completed === 1 &&
      snap.stats.failed === 1 && snap.stats.pending_manual === 1, snap.stats);

    // 3) 事件全链路：改 quorum 状态 → Go 防抖刷新 → SSE 收到状态迁移
    const closeSSE = await openSSE(base + '/v1/status/events', STUB_TOKEN, () => {});
    const seen = [];
    const closeSSE2 = await openSSE(base + '/v1/status/events', STUB_TOKEN, (ev) => seen.push(ev));
    const posted = await httpPost(`http://127.0.0.1:${stubPort}/__smoke/state`, STUB_TOKEN, {
      quorum: { running: false, last_error: '巡检失败：exit=1', last_review_at: new Date(Date.now() - 60 * 1000).toISOString() },
    });
    check('替身收到状态改写', posted.status === 200, posted.status);
    await waitFor(() => seen.some((e) => e.kind === 'agent.state_changed' && e.agent_id === 'quorum'), 5000, 'quorum 状态迁移事件');
    const change = seen.find((e) => e.kind === 'agent.state_changed' && e.agent_id === 'quorum');
    check('quorum busy→failed 事件', change && change.detail && change.detail.from === 'busy' && change.detail.to === 'failed', change);
    const second = await httpGet(base + '/v1/status/snapshot', STUB_TOKEN);
    check('刷新后 quorum=failed', agentState(second.json, 'quorum') === 'failed', agentState(second.json, 'quorum'));
    check('attention 增加 quorum_error',
      (second.json.attention || []).some((i) => i.kind === 'quorum_error'), second.json.attention);
    closeSSE();
    closeSSE2();
  } finally {
    cleanup();
  }

  if (failures > 0) {
    console.error(`[status-smoke] ${failures} 项失败`);
    process.exit(1);
  }
  console.log('[status-smoke] 全部通过');
}

main().catch((err) => {
  console.error('[status-smoke] 异常:', err);
  process.exit(1);
});
