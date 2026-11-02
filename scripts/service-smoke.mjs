/**
 * 服务化 / doctor / env 文件的无副作用冒烟测试，外加几条前端布局与打包脚本的静态守护。
 * 不调用真实 launchctl，不碰 ~/.agent-hub。
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLaunchAgentPlist, buildServiceSpec, serviceLabel, servicePaths, waitForPortRelease } from '../dist/service.js';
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

  test('CLI 面板槽绝对定位铺满 viewport（不再靠 flex 撑高）', () => {
    const css = readFileSync(join(ROOT, 'web', 'style.css'), 'utf8');
    const rule = css.split('.cli-pane-slot {')[1]?.split('}')[0] ?? '';
    const host = css.split('.cli-term-host {')[1]?.split('}')[0] ?? '';
    assert.ok(rule.length > 0, '找不到 .cli-pane-slot 规则');
    assert.ok(/position:\s*absolute/.test(rule), 'cli-pane-slot 需要 position:absolute（viewport 是块级容器，flex 拿不到高度）');
    assert.ok(/inset:\s*0/.test(rule), 'cli-pane-slot 需要 inset:0');
    // FitAddon 量的是 term 元素父容器的 clientHeight（含 padding）：留白只能在 host 的 inset 上
    assert.ok(!/padding/.test(rule), 'cli-pane-slot 不能有 padding（会让 fit 多算行数、裁掉最后一行）');
    assert.ok(/inset:\s*8px/.test(host), '.cli-term-host 用 inset 提供留白');
    const js = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
    assert.ok(/term\.open\(host\)/.test(js), 'xterm 必须挂在 .cli-term-host 里，不能直接挂在带留白的槽上');
  });

  test('打包脚本锁 Electron 版本、非 macOS 早停、签名/出盘失败即非零', () => {
    const s = readFileSync(join(ROOT, 'shell', 'scripts', 'package-app.cjs'), 'utf8');
    // 断言锚在具体表达式上：只匹配关键字的话，把 throw 降级成 console.error、
    // 或者只在注释里留个词，守护照样会通过。
    assert.ok(s.includes('pkg.devDependencies?.electron'), 'electronVersion 必须取自 devDependencies.electron');
    assert.ok(s.includes('electronVersion: electronVersionPin,'), 'packager 必须显式收到去壳后的版本号');
    assert.ok(s.includes("if (process.platform !== 'darwin')"), '缺少 macOS 平台守卫');
    assert.ok(/throw new Error\('codesign 失败/.test(s), 'codesign 失败必须抛错，不能只打印');
    assert.ok(/throw new Error\('dmg 生成失败/.test(s), 'hdiutil 失败必须抛错，不能只打印');
    assert.ok(s.includes("'app.asar.unpacked'"), '打包后应断言 node-pty 解包目录存在');
    assert.ok(s.includes('if (!existsSync(fwPlist))'), '回读版本前先确认 Electron Framework 的 plist 在位');
    assert.ok(/fwVersion\s*!==\s*electronVersionPin/.test(s), '必须把产物里的 Electron 版本与锁定版本比对，不一致即抛错');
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
    // 名字里承诺的两件事必须真断言：dry-run 不许落 plist，也不许顺手创建 home 配置
    assert.ok(!existsSync(plistDir), 'dry-run 创建了 plist 目录：' + plistDir);
    assert.ok(!existsSync(join(plistDir, serviceLabel(dryHome) + '.plist')), 'dry-run 写了 plist');
    assert.ok(!existsSync(join(dryHome, 'hub.json')), 'dry-run 不应在 home 里创建 hub.json');
  });

  if (failed > 0) process.exitCode = 1;

  // doctor 在临时 home 上应能产出 JSON；这里用未占用端口，避免误依赖真实 Hub。
  const doctorHome = join(tmp, 'doctor-home');
  mkdirSync(doctorHome, { recursive: true });
  writeFileSync(join(doctorHome, 'hub.json'), JSON.stringify({ port: 7999, agents: [] }, null, 2));
  const result = await runDoctor(doctorHome, { json: true });
  const count = result.checks?.length ?? 0;
  if (Array.isArray(result.checks) && count >= 8) {
    console.log('PASS doctor 在临时 home 上输出结构化检查（' + count + ' 项）');
    passed++;
  } else {
    console.error('FAIL doctor 输出不符合预期: ' + JSON.stringify(result).slice(0, 300));
    failed++;
    process.exitCode = 1;
  }

  // 未初始化的 home 必须报"尚未创建"：这条曾经被 loadConfig 的副作用做成死分支，
  // 结果是新机器上 doctor 把"没有配置"报成"配置正常"。
  const freshHome = join(tmp, 'fresh-doctor-home');
  mkdirSync(freshHome, { recursive: true });
  const fresh = await runDoctor(freshHome, { json: true });
  const freshCfg = (fresh.checks ?? []).find((c) => c.id === 'config');
  if (freshCfg && freshCfg.level === 'warn' && freshCfg.message.includes('尚未创建')) {
    console.log('PASS doctor 对未初始化 home 报 hub.json 尚未创建');
    passed++;
  } else {
    console.error('FAIL doctor 未识别未初始化 home: ' + JSON.stringify(freshCfg));
    failed++;
    process.exitCode = 1;
  }

  // 端口释放等待：restart/install 靠它决定能不能立刻 bootstrap（固定 sleep 会撞上 launchd 重试）
  try {
    const srv = createServer();
    const port = await new Promise((resolvePort, rejectPort) => {
      srv.once('error', rejectPort);
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        if (addr === null || typeof addr === 'string') rejectPort(new Error('监听地址不可用'));
        else resolvePort(addr.port);
      });
    });
    const held = await waitForPortRelease(port, 400);
    await new Promise((resolveClose, rejectClose) => {
      srv.close((err) => (err ? rejectClose(err) : resolveClose()));
    });
    const freed = await waitForPortRelease(port, 1000);
    if (held === false && freed === true) {
      console.log('PASS waitForPortRelease：占用时不返回成功，释放后返回成功');
      passed++;
    } else {
      console.error('FAIL waitForPortRelease 行为异常: ' + JSON.stringify({ held, freed }));
      failed++;
      process.exitCode = 1;
    }
  } catch (err) {
    // listen 失败/close 报错都要落成 FAIL，而不是让冒烟挂到 CI 超时
    console.error('FAIL waitForPortRelease 冒烟自身出错: ' + (err instanceof Error ? err.message : String(err)));
    failed++;
    process.exitCode = 1;
  }

  console.log('service smoke total: ' + passed + ' passed, ' + failed + ' failed');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
