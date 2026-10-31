/**
 * 服务化 / doctor / env 文件的无副作用冒烟测试。
 * 不调用真实 launchctl，不碰 ~/.agent-hub。
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLaunchAgentPlist, buildServiceSpec, serviceLabel, servicePaths } from '../dist/service.js';
import { loadHomeEnv } from '../dist/env.js';
import { runDoctor } from '../dist/doctor.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(join(tmpdir(), 'agent-hub-service-smoke-'));
let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log('PASS ' + name);
    passed++;
  } catch (err) {
    console.error('FAIL ' + name + ' — ' + (err instanceof Error ? err.message : String(err)));
    failed++;
  }
}

function plistFor(home) {
  const { spec } = buildServiceSpec(home, { port: 7999, plistDir: join(tmp, 'LaunchAgents'), mainPath: join(ROOT, 'dist', 'main.js'), nodePath: process.execPath, cwd: ROOT });
  return { spec, text: buildLaunchAgentPlist(spec) };
}

try {
  mkdirSync(join(tmp, 'home'), { recursive: true });
  const home = join(tmp, 'home');

  test('label 稳定且按 home 区分', () => {
    assert.equal(serviceLabel(home), serviceLabel(home));
    assert.notEqual(serviceLabel(home), serviceLabel(join(tmp, 'other')));
    assert.match(serviceLabel(home), /^com\.agenthub\.hub\.[0-9a-f]{10}$/);
  });

  test('plist 含运行参数 / KeepAlive / 日志路径，且不含 token', () => {
    const { text } = plistFor(home);
    for (const s of ['<string>serve</string>', '<string>--home</string>', '<string>' + home + '</string>', '<string>--port</string>', '<string>7999</string>', '<key>KeepAlive</key>', '<true/>', 'hub.out.log', 'hub.err.log', 'AGENT_HUB_HOME']) {
      assert.ok(text.includes(s), '缺少 ' + s);
    }
    assert.ok(!/agtok_|Bearer\s|sk-[A-Za-z0-9]{8,}/.test(text), 'plist 不应包含凭据');
  });

  test('plist 对 XML 特殊字符转义', () => {
    const { text } = plistFor(join(tmp, 'a&b<c'));
    assert.ok(text.includes('a&amp;b&lt;c'));
  });

  test('servicePaths 的日志路径在 home/logs 下', () => {
    const p = servicePaths(home, join(tmp, 'LaunchAgents'));
    assert.equal(p.outLog, join(home, 'logs', 'hub.out.log'));
    assert.equal(p.errLog, join(home, 'logs', 'hub.err.log'));
    assert.ok(p.plistPath.startsWith(join(tmp, 'LaunchAgents')));
  });

  test('env 文件解析：引号、注释、不覆盖已有值', () => {
    const envHome = join(tmp, 'env-home');
    mkdirSync(envHome, { recursive: true });
    writeFileSync(join(envHome, 'env'), '# comment\nAGENT_HUB_SMOKE_ENV="hello world"\nexport AGENT_HUB_SMOKE_ENV_2=plain\n');
    delete process.env.AGENT_HUB_SMOKE_ENV;
    delete process.env.AGENT_HUB_SMOKE_ENV_2;
    process.env.AGENT_HUB_SMOKE_ENV_2 = 'existing';
    const r = loadHomeEnv(envHome);
    assert.equal(process.env.AGENT_HUB_SMOKE_ENV, 'hello world');
    assert.equal(process.env.AGENT_HUB_SMOKE_ENV_2, 'existing');
    assert.deepEqual(r.loaded, ['AGENT_HUB_SMOKE_ENV']);
    delete process.env.AGENT_HUB_SMOKE_ENV;
    delete process.env.AGENT_HUB_SMOKE_ENV_2;
  });

  test('浏览器预览有 MOCK 提示，MCP 弹窗不再硬编码旧路径', () => {
    const html = readFileSync(join(ROOT, 'web', 'index.html'), 'utf8');
    const js = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
    assert.ok(html.includes('browserPreviewBanner'), '缺少浏览器预览横幅');
    assert.ok(html.includes('MOCK'), '缺少 MOCK 标识');
    assert.ok(js.includes('浏览器预览模式'), '缺少浏览器预览提示文案');
    assert.ok(js.includes('mcpConfigNote'), '缺少 MCP 配置备注位');
    assert.ok(!js.includes('/Users/wweiqi/Desktop/update plan/Agent-Hub'), '仍存在旧项目硬编码路径');
    assert.ok(!js.includes("'agtok_xxxxxxxx'"), '仍存在占位 token');
  });

  test('CLI service install --dry-run 输出 plist 且不写 plist', () => {
    mkdirSync(join(tmp, 'dry-home'), { recursive: true });
    const dryHome = join(tmp, 'dry-home');
    const plistDir = join(tmp, 'dry-plists');
    const r = spawnSync(process.execPath, [join(ROOT, 'dist', 'main.js'), 'service', 'install', '--home', dryHome, '--plist-dir', plistDir, '--dry-run'], { encoding: 'utf8', cwd: ROOT });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes('com.agenthub.hub.'), '缺少 Label');
    assert.ok(r.stdout.includes('<key>KeepAlive</key>'), '缺少 KeepAlive');
    assert.ok(!r.stdout.includes('agtok_'), '不应出现 token');
  });

  console.log('service smoke: ' + passed + ' passed, ' + failed + ' failed');
  if (failed > 0) process.exitCode = 1;

  // doctor 在临时 home 上应能产出 JSON；这里用未占用端口，避免误依赖真实 Hub。
  const doctorHome = join(tmp, 'doctor-home');
  mkdirSync(doctorHome, { recursive: true });
  writeFileSync(join(doctorHome, 'hub.json'), JSON.stringify({ port: 7999, agents: [] }, null, 2));
  const result = await runDoctor(doctorHome, { json: true });
  if (result.ok && Array.isArray(result.checks) && result.checks.length >= 8) {
    console.log('PASS doctor 在临时 home 上输出结构化检查（' + result.checks.length + ' 项）');
    passed++;
  } else {
    console.error('FAIL doctor 输出不符合预期: ' + JSON.stringify(result).slice(0, 300));
    failed++;
    process.exitCode = 1;
  }
  console.log('service smoke total: ' + passed + ' passed, ' + failed + ' failed');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
