#!/usr/bin/env node
/**
 * $ENV 展开的安全边界——真实运行态测试。
 *
 * HubClient 只连本脚本的假 Hub；宿主环境仅注入 canary 值，
 * 上游 HTTP(S) 请求被拦截并计数，绝不接触真实密钥或外部服务。
 */
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const http = require('node:http');
const https = require('node:https');

const dist = join(__dirname, '..', 'dist-electron', 'main', 'hub-client.js');

let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (cond || !extra ? '' : ' — ' + extra));
  if (!cond) failures++;
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function main() {
  const originalHttpRequest = http.request;
  const originalHttpsRequest = https.request;
  let upstreamRequests = 0;
  const blockedUpstreamRequest = () => {
    upstreamRequests++;
    throw new Error('UPSTREAM_REQUEST_BLOCKED');
  };
  http.request = blockedUpstreamRequest;
  https.request = blockedUpstreamRequest;

  const envNames = [
    'AGENT_HUB_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'OPENAI_API_KEY', 'UNKNOWN_TOKEN_XYZ',
    'LOOP_PROBE_KEY', 'CROSS_PROBE_KEY', 'UNSET_PROBE_KEY',
  ];
  const savedEnv = new Map(envNames.map((name) => [name, process.env[name]]));
  let fake;
  let client;
  let home;
  try {
    Object.assign(process.env, {
      AGENT_HUB_TOKEN: 'canary-hub-token',
      AWS_SECRET_ACCESS_KEY: 'canary-aws-secret',
      OPENAI_API_KEY: 'canary-openai-secret',
      UNKNOWN_TOKEN_XYZ: 'canary-unknown-secret',
      LOOP_PROBE_KEY: 'canary-loop-secret',
      CROSS_PROBE_KEY: 'canary-cross-secret',
    });
    delete process.env.UNSET_PROBE_KEY;

    const providers = [
      { id: 'hub-canary', apiKeyEnv: 'AGENT_HUB_TOKEN', baseUrl: 'https://api.example.com/v1' },
      { id: 'aws-canary', apiKeyEnv: 'AWS_SECRET_ACCESS_KEY', baseUrl: 'https://api.example.com/v1' },
      { id: 'loop', apiKeyEnv: 'LOOP_PROBE_KEY', baseUrl: 'http://127.0.0.1:1/v1' },
      { id: 'cross', apiKeyEnv: 'CROSS_PROBE_KEY', baseUrl: 'https://registered.example/v1' },
      { id: 'unset', apiKeyEnv: 'UNSET_PROBE_KEY', baseUrl: 'https://unset.example/v1' },
    ];
    fake = http.createServer((req, res) => {
      if (req.url === '/v1/quorum/models') return json(res, 200, { providers, current: {} });
      return json(res, 404, { error: "not found" });
    });
    await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
    const { HubClient } = require(dist);
    if (typeof HubClient !== 'function') throw new Error('无法加载 HubClient 构造器');
    client = new HubClient({ onEvent: () => {}, onStatus: () => {} });
    // 私有配置仅用于把白名单请求固定到假 Hub，不读取真实 home/token。
    client.cfg = { home: '', baseUrl: 'http://127.0.0.1:' + fake.address().port, token: 'fake-token', tokenSource: 'env' };

    const expectThrow = async (name, baseUrl, key, needle, allowUpstream = false) => {
      const before = upstreamRequests;
      let message = "";
      try {
        await client.fetchUpstreamModels(baseUrl, key);
      } catch (err) {
        message = String((err && err.message) || err);
      }
      check(name, needle ? message.includes(needle) : !!message, message.slice(0, 160));
      check(name + ' 上游请求计数符合预期', allowUpstream ? upstreamRequests === before + 1 : upstreamRequests === before,
        "upstreamRequests=" + upstreamRequests);
    };

    await expectThrow('未登记变量被拒', 'https://api.example.com/v1', '$UNKNOWN_TOKEN_XYZ', '未登记');
    await expectThrow('敏感变量被拒', 'https://api.example.com/v1', '$AGENT_HUB_TOKEN', '敏感');
    await expectThrow('基础设施密钥被拒', 'https://api.example.com/v1', '$AWS_SECRET_ACCESS_KEY', '敏感');
    await expectThrow('OPENAI_API_KEY 不被误判为敏感', 'https://api.openai.com/v1', '$OPENAI_API_KEY', '未登记');
    await expectThrow('环回地址带 $ENV 被拒', 'http://127.0.0.1:1/v1', '$LOOP_PROBE_KEY', '环回');
    await expectThrow('跨 baseUrl 变量被拒', 'https://other.example/v1', '$CROSS_PROBE_KEY', '不一致');
    await expectThrow('未设置变量显式报错', 'https://unset.example/v1', '$UNSET_PROBE_KEY', '未设置');
    check('安全拒绝用例未发起上游请求', upstreamRequests === 0, 'upstreamRequests=' + upstreamRequests);

    await expectThrow('明文 key 发公网不触发 $ENV 边界', 'https://8.8.8.8/v1', 'plain-key', 'UPSTREAM_REQUEST_BLOCKED', true);
    await expectThrow('明文 key 发环回被拒', 'http://127.0.0.1:1/v1', 'plain-key', '环回');

    // <home>/env 真实加载：子进程不继承宿主密钥。
    home = mkdtempSync(join(tmpdir(), 'env-guard-home-'));
    writeFileSync(join(home, 'env'), 'QUORUM_TEST_ENV_PROBE=loaded\n', { mode: 0o600 });
    const envMod = join(__dirname, '..', '..', 'dist', 'env.js');
    const out = execFileSync(process.execPath, ['--input-type=module', '-e',
      'const { loadHomeEnv } = await import(' + JSON.stringify(pathToFileURL(envMod).href) + ');\n' +
      'const r = loadHomeEnv(' + JSON.stringify(home) + ');\n' +
      'console.log(process.env.QUORUM_TEST_ENV_PROBE || (r.error ? "ERR:" + r.error : ""));',
    ], { encoding: 'utf8', env: { PATH: process.env.PATH || '', HOME: home } }).trim();
    check('<home>/env 可被加载', out === 'loaded', JSON.stringify(out));

    // 结构断言作为补充，运行态用例才是主门禁。
    const src = readFileSync(dist, 'utf8');
    check('存在敏感变量黑名单', src.includes('isSensitiveEnvName'));
    check('存在 baseUrl 绑定校验', src.includes('registeredProviderBaseUrls'));
    check('禁止跟随重定向', src.includes("redirect: 'manual'"));
  } finally {
    http.request = originalHttpRequest;
    https.request = originalHttpsRequest;
    for (const [name, value] of savedEnv) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    try { client?.stop?.(); } catch { /* ignore */ }
    if (fake?.listening) {
      await new Promise((resolve) => {
        fake.close(resolve);
        fake.closeAllConnections?.();
      });
    }
    if (home) { try { rmSync(home, { recursive: true, force: true }); } catch { /* ignore */ } }
  }

  console.log(failures === 0 ? '\n$ENV 安全边界运行态测试全部通过' : '\n有 ' + failures + ' 项失败');
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error('冒烟脚本异常：', err && err.message || err);
  process.exitCode = 1;
});
