#!/usr/bin/env node
/**
 * Headless StatusClient 冒烟：不打开 Electron，验证 spawn/supervise/快照/SSE/版本校验。
 * 用法：npm --prefix shell run status-smoke
 *
 * 覆盖（设计稿 §7 步骤 4 验收）：
 *   - 二进制定位 + spawn + health ready 门闩
 *   - 快照五态矩阵 + attention 队列（数据来自 scripts/status-stub-hub.cjs）
 *   - SSE 全链路：改替身数据 → Go 防抖刷新 → status:event 到达
 *   - 版本不匹配 → warning（不阻断）
 *   - 二进制缺失 → available=false 静默降级
 *   - stop() 后 Go 子进程真的没了（不留孤儿）
 *
 * Go 二进制缺失时警告并跳过（exit 0），与 scripts/status-smoke.mjs 同口径。
 */
const { spawn } = require('node:child_process');
const { existsSync, mkdtempSync, writeFileSync, rmSync, readFileSync, copyFileSync, chmodSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createServer } = require('node:net');
const { request } = require('node:http');

const shellRoot = join(__dirname, '..');
const repoRoot = join(shellRoot, '..');
const { StatusClient } = require(join(shellRoot, 'dist-electron/main/status-client.js'));

const GOARCH = process.arch === 'arm64' ? 'arm64' : 'amd64';
const binary = join(repoRoot, 'dist', 'status', 'quorum-status-darwin-' + GOARCH);
const STUB_TOKEN = 'stubtok_shell_status_smoke';

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log('  ok  ' + name);
  else {
    failures++;
    console.log('  FAIL ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : ''));
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
    s.on('error', reject);
  });
}

function postState(port, patch) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(patch);
    const req = request({
      host: '127.0.0.1', port, path: '/__smoke/state', method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        Authorization: 'Bearer ' + STUB_TOKEN,
      },
    }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('POST 超时')));
    req.end(payload);
  });
}

async function waitFor(fn, ms, label) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const v = await fn();
    if (v) return v;
    await sleep(150);
  }
  throw new Error('等待超时：' + label);
}

async function main() {
  if (!existsSync(binary)) {
    console.log('[shell-status-smoke] 跳过：未找到 Go 二进制 ' + binary + '（先 npm run build:status）');
    return 0;
  }

  const home = mkdtempSync(join(tmpdir(), 'shell-status-smoke-'));
  const stubPort = await freePort();
  writeFileSync(join(home, 'hub.json'), JSON.stringify({
    host: '127.0.0.1',
    port: stubPort,
    agents: [{ id: 'human', token: STUB_TOKEN }],
  }, null, 2));

  const stub = spawn(process.execPath, [join(repoRoot, 'scripts/status-stub-hub.cjs')], {
    env: Object.assign({}, process.env, { STUB_PORT: String(stubPort), STUB_TOKEN }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitFor(() => new Promise((resolve) => {
    const s = createServer();
    s.once('error', () => resolve(true));
    s.listen(stubPort, '127.0.0.1', () => { s.close(() => resolve(false)); });
  }), 8000, '替身 hub 起来');

  const events = [];
  const states = [];
  const client = new StatusClient({
    onEvent: (ev) => events.push(ev),
    onState: (st) => states.push(st),
    getToken: () => STUB_TOKEN,
  });

  // 让 StatusClient 用我们的临时 home（它只透传 env，不自己解析）
  process.env.AGENT_HUB_HOME = home;
  delete process.env.AGENT_HUB_URL;
  delete process.env.AGENT_HUB_TOKEN;

  let goPid = null;
  try {
    client.start();
    const ready = await waitFor(async () => {
      const st = client.getState();
      return st.available && st.online ? st : null;
    }, 25000, '状态服务 ready');
    check('二进制定位 + spawn + ready 门闩', Boolean(ready), client.getState());
    check('available=true', ready.available === true);
    check('online=true', ready.online === true);

    const snap = await client.snapshot();
    check('快照非空', Boolean(snap), snap);
    check('schema_version=1', snap && snap.schema_version === 1, snap && snap.schema_version);

    const byId = {};
    for (const a of (snap ? snap.agents : [])) byId[a.id] = a.state;
    check('五态 · busy（working 线程）', byId['a-work'] === 'busy', byId);
    check('五态 · busy（quorum 巡检中）', byId['quorum'] === 'busy', byId);
    check('五态 · waiting（manual open）', byId['human'] === 'waiting', byId);
    check('五态 · failed（24h 内）', byId['a-fail'] === 'failed', byId);
    check('五态 · done（窗口内 completed）', byId['a-done'] === 'done', byId);
    check('五态 · idle', byId['a-idle'] === 'idle', byId);

    check('attention 队列非空', snap && snap.attention.length >= 2, snap && snap.attention);
    const kinds = (snap ? snap.attention : []).map((i) => i.kind);
    check('attention 含 pending_manual', kinds.includes('pending_manual'), kinds);
    check('attention 含 failed_thread', kinds.includes('failed_thread'), kinds);
    const ages = (snap ? snap.attention : []).map((i) => i.age_s);
    check('attention 按 age 倒序', ages.every((v, i) => i === 0 || ages[i - 1] >= v), ages);

    // 版本校验：health 的 version 应与 version.txt 一致
    const expected = readFileSync(join(repoRoot, 'dist/status/version.txt'), 'utf8')
      .split('\n')[0].trim().replace(/^quorum-status\s+/, '');
    check('版本一致 → 无 warning', client.getState().warning === null,
      { expected, actual: snap && snap.version, warning: client.getState().warning });

    // SSE 全链路：让群主报错 → Go 推导 quorum busy→failed → 推事件
    const before = events.length;
    await postState(stubPort, { quorum: { running: false, last_error: '冒烟注入的错误', last_review_at: new Date().toISOString() } });
    const got = await waitFor(() => events.length > before ? events.slice(before) : null, 12000, 'status:event 到达');
    check('SSE 事件到达 renderer 侧', got.length > 0, got);
    check('事件含 agent.state_changed', got.some((e) => e.kind === 'agent.state_changed'), got.map((e) => e.kind));
    const seqs = events.map((e) => e.seq);
    check('事件 seq 单调递增（去重）', seqs.every((v, i) => i === 0 || v > seqs[i - 1]), seqs);

    const snap2 = await client.snapshot();
    const q2 = (snap2 ? snap2.agents : []).find((a) => a.id === 'quorum');
    check('注入错误后 quorum → failed', q2 && q2.state === 'failed', q2);
    check('attention 增加 quorum_error',
      (snap2 ? snap2.attention : []).some((i) => i.kind === 'quorum_error'),
      snap2 && snap2.attention.map((i) => i.kind));

    // 找到 Go 子进程 pid（用于验证 stop 不留孤儿）
    const listenPort = Number(String(ready.listen || '').split(':')[1]);
    check('listen 端口在 7677..7687', listenPort >= 7677 && listenPort <= 7687, ready.listen);
    goPid = await findPidByPort(listenPort);
  } finally {
    // 只停状态服务；替身 hub 留着给场景二用，最后统一收尾。
    await client.stop();
    await sleep(400);
  }

  if (goPid) {
    let alive = true;
    try { process.kill(goPid, 0); } catch { alive = false; }
    check('stop() 后 Go 子进程已退出（无孤儿）', !alive, { pid: goPid });
  }

  // ── 场景二：版本不匹配 → warning，但不阻断（设计稿 §5.1）
  {
    const dir = mkdtempSync(join(tmpdir(), 'status-ver-'));
    try {
      copyFileSync(binary, join(dir, 'quorum-status'));
      chmodSync(join(dir, 'quorum-status'), 0o755);
      writeFileSync(join(dir, 'version.txt'), 'quorum-status 9.9.9\ndarwin/arm64\n');
      process.env.QUORUM_STATUS_BIN_DIR = dir;
      const c2 = new StatusClient({ onEvent: () => {}, onState: () => {}, getToken: () => STUB_TOKEN });
      // 期望值取自伪造的 version.txt（9.9.9），实际是二进制的 0.2.0 → 应出 warning。
      try {
        c2.start();
        const st2 = await waitFor(() => {
          const s = c2.getState();
          return s.warning ? s : null;
        }, 25000, '版本不匹配 warning');
        check('版本不匹配 → warning', /版本不匹配/.test(st2.warning || ''), st2);
        check('版本不匹配不阻断（仍 available）', st2.available === true, st2);
        check('warning 含期望与实际', /9\.9\.9/.test(st2.warning || ''), st2.warning);
      } finally {
        await c2.stop();
        await sleep(300);
      }
    } finally {
      delete process.env.QUORUM_STATUS_BIN_DIR;
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* 忽略 */ }
    }
  }

  // ── 场景三：二进制缺失 → available=false 静默降级，不抛错
  {
    const emptyDir = mkdtempSync(join(tmpdir(), 'status-nobin-'));
    try {
      process.env.QUORUM_STATUS_BIN_DIR = emptyDir;
      const c3 = new StatusClient({ onEvent: () => {}, onState: () => {}, getToken: () => STUB_TOKEN });
      let threw = null;
      try { c3.start(); } catch (e) { threw = String(e); }
      await sleep(300);
      check('二进制缺失不抛错', threw === null, threw);
      check('二进制缺失 → available=false', c3.getState().available === false, c3.getState());
      check('二进制缺失 → 无 error（静默）', c3.getState().error === null, c3.getState());
      const nullSnap = await c3.snapshot();
      check('二进制缺失 → snapshot 返回 null（供回落）', nullSnap === null, nullSnap);
      await c3.stop();
    } finally {
      delete process.env.QUORUM_STATUS_BIN_DIR;
      try { rmSync(emptyDir, { recursive: true, force: true }); } catch { /* 忽略 */ }
    }
  }

  stub.kill('SIGTERM');
  await sleep(300);
  try { rmSync(home, { recursive: true, force: true }); } catch { /* 忽略 */ }

  console.log(failures === 0 ? '\n[shell-status-smoke] 全部通过' : '\n[shell-status-smoke] ' + failures + ' 项失败');
  return failures === 0 ? 0 : 1;
}

/** 用 lsof 找监听某端口的 pid（macOS 自带）。 */
function findPidByPort(port) {
  return new Promise((resolve) => {
    const p = spawn('lsof', ['-ti', 'tcp:' + port, '-sTCP:LISTEN'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    p.stdout.on('data', (c) => { out += c; });
    p.on('exit', () => resolve(Number(out.trim().split('\n')[0]) || null));
    p.on('error', () => resolve(null));
  });
}

main().then((code) => process.exit(code)).catch((err) => {
  console.error('[shell-status-smoke] 异常：' + (err && err.stack || err));
  process.exit(1);
});
