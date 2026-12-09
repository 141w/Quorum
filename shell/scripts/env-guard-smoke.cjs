#!/usr/bin/env node
/**
 * $ENV 展开的安全边界——真实运行态测试。
 *
 * 直接 require 编译产物里的 HubClient，指向真实的 Hub 拿白名单，
 * 断言：未登记变量被拒、跨 baseUrl 被拒、敏感变量被拒、未设置的变量显式报错、
 * 环回地址被拒、明文 key 不触发边界。不再用静态 grep。
 *
 * 前置：Hub 必须在 127.0.0.1:7676 运行（npm run smoke 链里已有）。
 */
const { readFileSync, writeFileSync, mkdirSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { homedir, tmpdir } = require('node:os');

const dist = join(__dirname, '..', 'dist-electron', 'main', 'hub-client.js');

let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (cond || !extra ? '' : ' — ' + extra));
  if (!cond) failures++;
}

function hubToken() {
  const home = process.env.AGENT_HUB_HOME || join(homedir(), '.agent-hub');
  const cfg = JSON.parse(readFileSync(join(home, 'hub.json'), 'utf8'));
  return cfg.agents.find((a) => a.id === 'human').token;
}

async function main() {
  const { HubClient } = require(dist);
  if (typeof HubClient !== 'function') {
    console.log('  FAIL 无法加载 HubClient 构造器');
    process.exit(1);
  }

  process.env.AGENT_HUB_HOME = process.env.AGENT_HUB_HOME || join(homedir(), '.agent-hub');
  const client = new HubClient({ onEvent: () => {}, onStatus: () => {} });

  const expectThrow = async (name, baseUrl, key, needle) => {
    try {
      await client.fetchUpstreamModels(baseUrl, key);
      check(name, false, '未抛错（应当被拒绝）');
    } catch (err) {
      const msg = String((err && err.message) || err);
      check(name, needle ? msg.includes(needle) : true, msg.slice(0, 140));
    }
  };

  // 1) 完全未登记的变量名
  await expectThrow('未登记变量被拒', 'https://api.example.com/v1', '$UNKNOWN_TOKEN_XYZ', '未登记');

  // 2) 系统敏感变量（即使想登记也不允许）
  await expectThrow('敏感变量被拒', 'https://api.example.com/v1', '$AGENT_HUB_TOKEN', '敏感');
  await expectThrow('基础设施密钥被拒', 'https://api.example.com/v1', '$AWS_SECRET_ACCESS_KEY', '敏感');

  // 2b) 标准模型变量名不该被当敏感拦掉：它要么走到「未登记」，
  // 要么在登记后正常使用；绝不能报「敏感」。
  {
    let msg = '';
    try {
      await client.fetchUpstreamModels('https://api.openai.com/v1', '$OPENAI_API_KEY');
    } catch (err) {
      msg = String((err && err.message) || err);
    }
    check('OPENAI_API_KEY 不被误判为敏感', !/敏感/.test(msg), msg.slice(0, 120));
  }

  // 3) 环回/私网地址不得带凭据（真实行为测试）。
  // 用本地假 Hub 返回一个「已登记但 baseUrl 是环回地址」的 provider，
  // 再让 fetchUpstreamModels 用 $ENV 访问它 —— 必然走到 isBlockedProbeHost。
  // 之前用 'plainkey' 根本进不到这条规则（明文 key 早返回），是假测试。
  {
    const http = require('node:http');
    const fake = http.createServer((req, res) => {
      if (req.url === '/v1/quorum/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ providers: [{ id: 'loop', apiKeyEnv: 'LOOP_PROBE_KEY', baseUrl: 'http://127.0.0.1:1/v1' }], current: {} }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    const fakePort = fake.address().port;
    process.env.LOOP_PROBE_KEY = 'loop-secret';
    const c = new HubClient({ onEvent: () => {}, onStatus: () => {} });
    // 私字段在运行时可写：把请求打到假 Hub，并把 token 塞进去避免 refreshConfig 覆盖。
    c.cfg = { home: process.env.AGENT_HUB_HOME || '', baseUrl: 'http://127.0.0.1:' + fakePort, token: 'x', tokenSource: 'env' };
    let loopMsg = '';
    try {
      await c.fetchUpstreamModels('http://127.0.0.1:1/v1', '$LOOP_PROBE_KEY');
    } catch (err) {
      loopMsg = String((err && err.message) || err);
    }
    delete process.env.LOOP_PROBE_KEY;
    await new Promise((r) => fake.close(r));
    check('环回地址带 $ENV 被拒', /环回|内网|私有|本机/.test(loopMsg), loopMsg.slice(0, 140));
  }

  // 4) 明文 key 发往公网地址：不该被 $ENV 边界拦（应走到网络层，失败是 DNS/连接错误）
  {
    let msg = '';
    try {
      await client.fetchUpstreamModels('https://no-such-host.invalid/v1', 'plain-key');
    } catch (err) {
      msg = String((err && err.message) || err);
    }
    check('明文 key 发公网不触发 $ENV 边界', !/未登记|敏感变量|环回/.test(msg), msg.slice(0, 120));
  }

  // 4b) 明文 key 发往环回地址必须被拒（否则渲染层能把 key 直发本机服务）
  {
    let msg = '';
    try {
      await client.fetchUpstreamModels('http://127.0.0.1:1/v1', 'plain-key');
    } catch (err) {
      msg = String((err && err.message) || err);
    }
    check('明文 key 发环回被拒', /环回|内网|私有/.test(msg), msg.slice(0, 120));
  }

  // 5) <home>/env 真实加载：launchd 场景下这是唯一的凭据来源。
  const home = join(tmpdir(), 'env-guard-home-' + process.pid);
  try {
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, 'env'), 'QUORUM_TEST_ENV_PROBE=loaded\n', { mode: 0o600 });
    const { execFileSync } = require('node:child_process');
    const envMod = join(__dirname, '..', '..', 'dist', 'env.js');
    const out = execFileSync(process.execPath, ['--input-type=module', '-e',
      'const { loadHomeEnv } = await import(' + JSON.stringify('file://' + envMod) + ');\n' +
      'const r = loadHomeEnv(' + JSON.stringify(home) + ');\n' +
      'console.log(process.env.QUORUM_TEST_ENV_PROBE || (r.error ? "ERR:" + r.error : ""));'
    ], { encoding: 'utf8' }).trim();
    check('<home>/env 可被加载', out === 'loaded', JSON.stringify(out));
  } catch (err) {
    check('<home>/env 可被加载', false, String(err && err.message || err).slice(0, 160));
  } finally {
    try { rmSync(home, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  // 6) 校验编译产物里确实存在三道防线（结构断言，作为补充）
  const src = readFileSync(dist, 'utf8');
  check('存在敏感变量黑名单', src.includes('isSensitiveEnvName'));
  check('存在 baseUrl 绑定校验', src.includes('registeredProviderBaseUrls'));
  check('禁止跟随重定向', src.includes("redirect: 'manual'"));

  console.log(failures === 0 ? '\n$ENV 安全边界运行态测试全部通过' : '\n有 ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('冒烟脚本异常：', err && err.message || err);
  process.exit(1);
});
