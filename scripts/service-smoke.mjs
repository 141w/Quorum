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
import { defaultWakeSpec, makeAgent } from '../dist/config.js';
import { renderDelegatePrompt } from '../dist/prompt.js';
import { extractFencedJsonBlocks, validateJsonSchema } from '../dist/orchestration.js';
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

  test('打包脚本锁 Electron 版本、非 macOS 早停、签名/出盘失败即非零', () => {
    const s = readFileSync(join(ROOT, 'shell', 'scripts', 'package-app.cjs'), 'utf8');
    // 断言锚在具体表达式上：只匹配关键字的话，把 throw 降级成 console.error、
    // 或者只在注释里留个词，守护照样会通过。
    assert.ok(s.includes('pkg.devDependencies?.electron'), 'electronVersion 必须取自 devDependencies.electron');
    assert.ok(s.includes('electronVersion: electronVersionPin,'), 'packager 必须显式收到去壳后的版本号');
    assert.ok(s.includes("if (process.platform !== 'darwin')"), '缺少 macOS 平台守卫');
    assert.ok(/throw new Error\('codesign 失败/.test(s), 'codesign 失败必须抛错，不能只打印');
    // 出盘实现搬到了 dmg-lib.cjs（diskutil → hdiutil → makehybrid 三段兜底），
    // 断言跟着实现走：package-app 必须复用它，且 lib 里三条都失败时仍要抛错。
    const dmgLib = readFileSync(join(ROOT, 'shell', 'scripts', 'dmg-lib.cjs'), 'utf8');
    assert.ok(s.includes("require('./dmg-lib.cjs')"), 'package-app 应复用 dmg-lib 的出盘实现');
    assert.ok(/throw new Error\('dmg 生成失败/.test(dmgLib), '三条出盘路径都失败时必须抛错，不能只打印');
    // T7 剥离原生模块后不再有 unpacked 目录：产物自检只认入口二进制与 asar。
    assert.ok(s.includes("'app.asar'"), '打包后应自检 app.asar 存在');
    // 只否定代码用法，不否定注释里「已剥离 node-pty」这类说明。
    assert.ok(!/require\(['"]node-pty|dependencies\[['"]node-pty/.test(s), '打包脚本不应再依赖 node-pty');
    assert.ok(s.includes('if (!existsSync(fwPlist))'), '回读版本前先确认 Electron Framework 的 plist 在位');
    assert.ok(/fwVersion\s*!==\s*electronVersionPin/.test(s), '必须把产物里的 Electron 版本与锁定版本比对，不一致即抛错');
  });

  test('Finder 启动能从 LaunchAgent 反查自定义 home', () => {
    const homeSrc = readFileSync(join(ROOT, 'shell', 'src', 'main', 'hub-home.ts'), 'utf8');
    assert.ok(homeSrc.includes('AGENT_HUB_HOME') && homeSrc.includes("'--home'"), '应同时支持环境变量与 --home');
    assert.ok(homeSrc.includes('hub.json'), '只认真正有 hub.json 的目录');
    for (const f of ['hub-client.ts', 'status-client.ts', 'desktop-pane.ts']) {
      const s = readFileSync(join(ROOT, 'shell', 'src', 'main', f), 'utf8');
      assert.ok(s.includes('resolveHubHome') || s.includes('resolveHubEndpoint'), f + ' 必须走统一 home 发现，不能固定读 ~/.agent-hub');
    }
  });

  test('MCP 复用/刷新前校验 Hub 地址，跨 home 不再静默串线', () => {
    const info = readFileSync(join(ROOT, 'src', 'mcp-info.ts'), 'utf8');
    const http = readFileSync(join(ROOT, 'src', 'http.ts'), 'utf8');
    const lifecycle = readFileSync(join(ROOT, 'src', 'agent-lifecycle.ts'), 'utf8');
    assert.ok(info.includes('mcpEntryUrlConflict'), '必须有 URL 冲突检测');
    assert.ok(info.includes('mcpEntryMatchesToken'), '必须有 token 一致性校验，避免复用过期凭证导致 401');
    assert.ok(http.includes('registerAgent('), 'POST /v1/agents 必须委托给统一生命周期服务');
    assert.ok(lifecycle.includes('mcpEntryUrlConflict(target') && lifecycle.includes('已被另一个 Hub 占用'), '注册复用时必须拒绝跨 Hub 冲突并报错');
    assert.ok(lifecycle.includes("mcpEntryMatchesToken(target, 'desktop', agent.id, agent.token)"), '注册复用时必须调用 token 一致性校验');
    assert.ok(/registerAgent\([\s\S]{0,600}?emit:\s*broadcast/.test(http), 'POST /v1/agents 必须传 emit: broadcast');
    assert.ok(/unregisterAgent\([\s\S]{0,400}?emit:\s*broadcast/.test(http), 'DELETE /v1/agents/:id 必须传 emit: broadcast');
  });

  test('plist 合并安装时 PATH，版本管理器装的 CLI 也能被 Hub 看见', () => {
    const { spec } = buildServiceSpec(join(tmp, 'path-home'), { port: 7999, plistDir: join(tmp, 'LaunchAgents'), mainPath: join(ROOT, 'dist', 'main.js'), nodePath: process.execPath, cwd: ROOT });
    spec.extraPath = ['/custom/nvm/bin', '/custom/bun/bin'];
    const text = buildLaunchAgentPlist(spec);
    assert.ok(text.includes('/custom/nvm/bin'), 'plist 应包含安装时的 PATH 目录');
    assert.ok(text.includes('/custom/bun/bin'), 'plist 应包含安装时的 PATH 目录');
  });

  test('并发写 hub.json 用锁 + 基线三方合并，保住不同字段', () => {
    const src = readFileSync(join(ROOT, 'src', 'config.ts'), 'utf8');
    assert.ok(src.includes('withConfigLock'), '写配置必须持跨进程锁');
    assert.ok(src.includes('mergePlain') && src.includes('mergeAgentList'), '必须有基线三方合并');
    assert.ok(src.includes('__baseline'), 'load 时记录基线，save 时才能判断本进程改了什么');
    assert.ok(src.includes('renameSync'), '写入仍需临时文件 + 原子 rename');
  });

  test('同 home 并发建库有重试，不因 database is locked 直接失败', () => {
    const src = readFileSync(join(ROOT, 'src', 'store.ts'), 'utf8');
    assert.ok(src.includes('busy_timeout'), '必须先设 busy_timeout');
    assert.ok(/database is locked\|SQLITE_BUSY/.test(src), '只对锁错误重试');
    assert.ok(src.includes('Atomics.wait'), '重试之间要有退避');
  });

  test('假 Hub 的 200 响应不会被当成在线', () => {
    const src = readFileSync(join(ROOT, 'src', 'service.ts'), 'utf8');
    assert.ok(/if \(body\.ok !== true\) return null;/.test(src), 'fetchHealth 必须校验 ok:true，不能只看 HTTP 200');
  });

  test('Hub 端口占用走可读错误而不是未捕获 stack', () => {
    const src = readFileSync(join(ROOT, 'src', 'main.ts'), 'utf8');
    assert.ok(/server\.once\('error', reject\)/.test(src), 'listen 必须挂 error 监听并 reject');
    assert.ok(!/server\.listen\(cfg\.port, cfg\.host, resolve\)/.test(src), '不能把 listen error 留在未捕获事件里');
    // serve 分支不在末尾 try/catch 里，必须自己 catch 并 exit(1)，否则 reject 会变成未处理拒绝。
    assert.ok(/catch \(err\)[\s\S]{0,400}监听[\s\S]{0,200}process\.exit\(1\)/.test(src), 'listen 失败必须可读报错并 exit(1)');
  });

  test('结构化契约不要求被安全闸门禁用的工具，且禁止为找工具派生子任务', () => {
    const owner = makeAgent({ id: 'owner', runtime: 'generic' });
    const target = makeAgent({ id: 'worker', runtime: 'claude' });
    const prompt = renderDelegatePrompt({
      from: owner, target, task: 't', role: 'general', childThreadId: 'thr_x',
      outputSchema: { type: 'object', properties: { ok: { type: 'boolean' } } },
    });
    // 会诊实例 --strict-mcp-config 不挂 MCP，submit_output 必然不可用：
    // 契约必须同时给出 ```json 兜底路径，否则 Agent 会卡在「工具不存在」。
    assert.ok(prompt.includes('```json'), '契约必须说明 ```json 兜底路径');
    assert.ok(prompt.includes('submit_output'), '有工具时仍应优先用 submit_output');
    assert.ok(!/必须用 submit_output 工具提交/.test(prompt), '不能把被禁用的工具写成唯一路径');
    assert.ok(prompt.includes('不要为了寻找 submit_output'), '必须禁止为找工具而派生子任务');
  });

  test('回复含多个 json 代码块时按 schema 选合规块，不被先回显的 schema 骗到', () => {
    const text = ['说明', '```json', '{"type":"object","properties":{}}', '```', '结果', '```json', '{"verdict":"ok","score":7}', '```'].join('\n');
    const schema = { type: 'object', required: ['verdict', 'score'], properties: { verdict: { type: 'string' }, score: { type: 'number' } } };
    const blocks = extractFencedJsonBlocks(text);
    assert.equal(blocks.length, 2);
    assert.equal(validateJsonSchema(schema, blocks[0]).ok, false, '先回显的 schema 不应被当成结果');
    assert.equal(validateJsonSchema(schema, blocks[1]).ok, true, '后出现的真实结果应被采纳');
  });

  test('会诊实例结构性禁用 Task / ToolSearch（防止为找工具派生 Explore 烧穿预算）', () => {
    const blockedOf = (args) => {
      const i = args.indexOf('--disallowedTools');
      return i >= 0 ? String(args[i + 1]).split(',') : [];
    };
    assert.ok(blockedOf(defaultWakeSpec('claude').args).includes('Task'), '默认 spec 必须禁用 Task');
    assert.ok(blockedOf(defaultWakeSpec('claude').args).includes('ToolSearch'), '默认 spec 必须禁用 ToolSearch');
    // 老 hub.json 不会自己变：读时迁移必须把这两个补进已有的 --disallowedTools。
    const legacy = makeAgent({
      id: 'legacy', runtime: 'claude',
      wake: { command: 'claude', args: ['-p', '--strict-mcp-config', '--disallowedTools', 'Edit,Write'], stdinPrompt: true, parse: 'claude-json' },
    });
    assert.ok(blockedOf(legacy.wake.args).includes('Task'), '旧配置迁移后必须禁用 Task');
    assert.ok(blockedOf(legacy.wake.args).includes('ToolSearch'), '旧配置迁移后必须禁用 ToolSearch');
    // 非 --strict-mcp-config 的自定义 wake 不该被动：那是用户显式配置的实例。
    const custom = makeAgent({
      id: 'custom', runtime: 'claude',
      wake: { command: 'claude', args: ['-p', '--disallowedTools', 'Bash'], stdinPrompt: true, parse: 'claude-json' },
    });
    assert.ok(!blockedOf(custom.wake.args).includes('Task'), '自定义实例不应被强制加固');
    // 用户要求不设成本上限：默认 spec 和旧配置里的 --max-budget-usd 都要被清掉。
    assert.ok(!defaultWakeSpec('claude').args.includes('--max-budget-usd'), '默认 spec 不应设置成本上限');
    const legacyBudget = makeAgent({
      id: 'legacy-budget', runtime: 'claude',
      wake: { command: 'claude', args: ['-p', '--strict-mcp-config', '--max-budget-usd', '0.5', '--disallowedTools', 'Edit'], stdinPrompt: true, parse: 'claude-json' },
    });
    assert.ok(!legacyBudget.wake.args.includes('--max-budget-usd'), '旧配置里的成本上限应被迁移移除');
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
