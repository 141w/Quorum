/**
 * 交付前自检：把“新机器/新同事能否跑起来”需要检查的东西一次列清楚。
 * 只读为主；loadConfig 可能在配置缺失时补一份空配置（与 serve 一致）。
 */
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configPath, HUB_VERSION, loadConfig, peekConfig, piCliPath, resolveAgent } from './config.js';
import { fetchHealth, isPortOpen, isServiceLoaded, servicePaths } from './service.js';
import { readQuorumModelSetup } from './quorum.js';

export type DoctorLevel = 'ok' | 'warn' | 'fail';

export interface DoctorCheck {
  id: string;
  level: DoctorLevel;
  message: string;
}

export interface DoctorResult {
  ok: boolean;
  home: string;
  checks: DoctorCheck[];
}

const MIN_NODE = '22.19.0';

function versionGte(actual: string, min: string): boolean {
  const a = actual.split('.').map((n) => Number(n));
  const b = min.split('.').map((n) => Number(n));
  for (let i = 0; i < 3; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}

function repoRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..');
}

function newestMtime(dir: string): number {
  let max = 0;
  if (!existsSync(dir)) return max;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) max = Math.max(max, newestMtime(p));
    else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      try { max = Math.max(max, statSync(p).mtimeMs); } catch { /* 忽略 */ }
    }
  }
  return max;
}

function safeJson(path: string): Record<string, unknown> | null {
  try { return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>; } catch { return null; }
}

export async function runDoctor(home: string, _opts: { json?: boolean } = {}): Promise<DoctorResult> {
  const root = repoRoot();
  const checks: DoctorCheck[] = [];
  const add = (id: string, level: DoctorLevel, message: string): void => { checks.push({ id, level, message }); };

  // 1. Node
  const node = process.versions.node;
  add('node', versionGte(node, MIN_NODE) ? 'ok' : 'fail', 'Node ' + node + '（要求 >= ' + MIN_NODE + '）');

  // 2. 构建产物与新鲜度
  // 打包版没有 dist/ 子目录：hub 自己就是资源根，各 js 平铺在旁边。
  const here = dirname(fileURLToPath(import.meta.url));
  const packagedMain = join(here, 'main.js');
  const distMain = existsSync(join(root, 'dist', 'main.js')) ? join(root, 'dist', 'main.js') : packagedMain;
  if (!existsSync(distMain)) add('dist', 'fail', '缺少 dist/main.js，先运行 npm run build');
  else if (distMain === packagedMain) {
    // 打包版没有 src/ 可比对，只要入口在就算正常。
    add('dist', 'ok', '已打包布局：' + packagedMain);
  } else {
    const srcNewest = newestMtime(join(root, 'src'));
    const distMtime = statSync(distMain).mtimeMs;
    if (srcNewest > distMtime + 1000) add('dist', 'warn', 'dist 比 src 旧，先 npm run build');
    else add('dist', 'ok', 'dist/main.js 存在且不旧于 src');
  }

  // 3. 配置
  // loadConfig 在文件缺失时会创建它，所以"之前是否存在"必须先记下来，
  // 否则下面的 existsSync 永远为真，未初始化 home 会被报成"权限正常"。
  let cfg: ReturnType<typeof loadConfig> | null = null;
  const hadConfigFile = existsSync(configPath(home));
  try {
    // 用只读的 peekConfig：loadConfig 在文件缺失时会创建 hub.json，
    // 诊断动作不该产生副作用（否则空 home 检查完就多出一个 0644 的文件）。
    cfg = hadConfigFile ? peekConfig(home) : null;
    if (!hadConfigFile) {
      add('config', 'warn', 'hub.json 尚未创建（serve 首次启动会自动创建）');
    } else if (!cfg) {
      // 文件在但读不出来 = 权限问题或 JSON 损坏。这是需要用户处理的故障，
      // 不能降级成「尚未创建」的 warn，否则真正的配置损坏会被当成正常。
      add('config', 'fail', 'hub.json 存在但无法解析（可能已损坏或不可读），请检查 ' + configPath(home));
    } else {
      const mode = statSync(configPath(home)).mode & 0o777;
      add('config', mode === 0o600 ? 'ok' : 'warn', 'hub.json 权限 ' + mode.toString(8) + (mode === 0o600 ? '' : '（建议 0600）'));
      const human = resolveAgent(cfg, 'human');
      if (human) add('human', 'ok', 'human Agent 已注册；CLI 与人工回复可用');
      else add('human', 'warn', '没有 human Agent（serve 首次启动会自动补）');
      add('agents', cfg.agents.length > 0 ? 'ok' : 'warn', '已注册 ' + cfg.agents.length + ' 个 Agent');
    }
  } catch (err) {
    add('config', 'fail', 'hub.json 读取失败：' + String(err instanceof Error ? err.message : err));
  }

  // 4. pi / guard
  const pi = piCliPath();
  add('pi', existsSync(pi) ? 'ok' : 'fail', existsSync(pi) ? 'vendor/pi 构建产物存在' : '找不到 pi：' + pi + '（运行 npm run build:pi）');
  // 打包版里 guard 在 hub/scripts 下（与 main.js 同级），仓库布局则在 <repo>/scripts。
  const here2 = dirname(fileURLToPath(import.meta.url));
  const guardBeside = join(here2, 'scripts', 'mcp-url-guard.mjs');
  const guard = existsSync(guardBeside) ? guardBeside : join(root, 'scripts', 'mcp-url-guard.mjs');
  add('guard', existsSync(guard) ? 'ok' : 'fail', existsSync(guard) ? '浏览器中继 wrapper 存在' : '缺少 scripts/mcp-url-guard.mjs');

  // 5. mcp.json 与 browse 开关一致性
  if (cfg) {
    const agentDir = cfg.quorum.agentDir ?? join(home, 'pi');
    const mcpPath = join(agentDir, 'mcp.json');
    const mcp = existsSync(mcpPath) ? safeJson(mcpPath) : null;
    const servers = (mcp?.mcpServers ?? {}) as Record<string, { enabled?: boolean }>;
    const entry = servers['chrome-devtools'];
    if (cfg.quorum.browse?.enabled) {
      if (!entry) add('browse-mcp', 'fail', 'browse 已开启但 mcp.json 没有 chrome-devtools 条目');
      else if (entry.enabled === false) add('browse-mcp', 'warn', 'browse 已开启但 mcp.json 条目仍是 enabled=false（下次巡检会写回）');
      else add('browse-mcp', 'ok', 'browse 开关与 mcp.json 条目一致');
    } else if (entry?.enabled === true) {
      add('browse-mcp', 'warn', 'browse 已关闭但 mcp.json 条目仍为 enabled=true（下次巡检会断开）');
    } else {
      add('browse-mcp', 'ok', 'browse 关闭，mcp.json 未开放浏览器工具');
    }
  }

  // 6. 端口 / Hub 在线
  const port = cfg?.port ?? 7676;
  const health = await fetchHealth(port);
  if (health) add('hub', health.version === HUB_VERSION ? 'ok' : 'warn', 'Hub 在线 · v' + health.version + ' · ' + health.agents + ' 个 Agent' + (health.version === HUB_VERSION ? '' : '（与代码 v' + HUB_VERSION + ' 不一致）'));
  else add('hub', 'warn', 'Hub 当前离线（启动：agent-hub serve 或 agent-hub service install）');
  if (!health && await isPortOpen(port)) add('port', 'warn', '端口 ' + port + ' 被其它进程占用');

  // 7. 服务
  const paths = servicePaths(home);
  const loaded = isServiceLoaded(paths);
  if (!existsSync(paths.plistPath)) add('service', 'warn', '未安装 LaunchAgent（agent-hub service install）');
  else if (!loaded) add('service', 'warn', 'plist 已存在但服务未加载（agent-hub service start）');
  else add('service', 'ok', 'LaunchAgent 已加载：' + paths.label);

  // 8. 数据目录
  try {
    accessSync(home, constants.W_OK);
    add('data', 'ok', 'home 可写：' + home);
  } catch {
    add('data', 'fail', 'home 不可写：' + home);
  }
  add('db', existsSync(join(home, 'hub.db')) ? 'ok' : 'warn', existsSync(join(home, 'hub.db')) ? 'hub.db 存在' : 'hub.db 尚未创建（首次启动会自动建）');

  // 9. 环境变量文件（launchd 不会继承 shell 的 provider key）
  const envFile = join(home, 'env');
  let envText = '';
  if (existsSync(envFile)) {
    const mode = statSync(envFile).mode & 0o777;
    add('env-file', mode === 0o600 ? 'ok' : 'warn', 'env 文件权限 ' + mode.toString(8) + (mode === 0o600 ? '' : '（建议 0600）'));
    try { envText = readFileSync(envFile, 'utf8'); } catch { /* 下面按缺 key 处理 */ }
  } else {
    add('env-file', 'warn', '没有 <home>/env；如使用 OPENROUTER_API_KEY 等环境变量凭据，请写到 ' + envFile + '（0600），launchd 才能读到');
  }
  // pi-consult 默认走 openrouter；launchd 不继承 shell 环境，必须显式放进 env 文件。
  if (cfg) {
    const hasEnvKey = (key: string): boolean => (typeof process.env[key] === 'string' && process.env[key] !== '') || new RegExp('^' + key + '=', 'm').test(envText);
    for (const a of cfg.agents) {
      const args = a.wake?.args ?? [];
      // indexOf 未命中时返回 -1，args[-1+1] 会误读 args[0]（通常是 -p 或子命令）。
      const idx = args.indexOf('--provider');
      const provider = idx >= 0 ? args[idx + 1] : undefined;
      if (provider === 'openrouter' && !hasEnvKey('OPENROUTER_API_KEY')) {
        add('agent-' + a.id + '-key', 'warn', 'Agent ' + a.id + ' 使用 openrouter，但 env 文件没有 OPENROUTER_API_KEY；launchd 下会失败');
      }
    }
  }

  // 9b. Quorum 启用但模型未配置：只查 openrouter 环境变量会漏掉 pi/models.json 这条路。
  if (cfg?.quorum.enabled) {
    const setup = readQuorumModelSetup(cfg);
    add('quorum-model', setup.configured ? 'ok' : 'warn',
      setup.configured
        ? 'Quorum 模型已配置：' + setup.model
        : 'Quorum 已启用但模型未配置（model=' + (setup.model || '(空)') + '，agentDir=' + setup.agentDir + '）');
  }

  // 10. shell / 平台
  const shellMain = join(root, 'shell', 'dist-electron', 'main', 'index.js');
  add('shell-build', existsSync(shellMain) ? 'ok' : 'warn', existsSync(shellMain) ? 'Electron 壳已构建' : '壳未构建（cd shell && npm run build）');
  add('shell-deps', existsSync(join(root, 'shell', 'node_modules', 'electron')) ? 'ok' : 'warn', existsSync(join(root, 'shell', 'node_modules', 'electron')) ? 'Electron 依赖已安装' : '壳依赖未安装（cd shell && npm install）');
  if (process.platform !== 'darwin') add('platform', 'warn', '桌面浮窗与 LaunchAgent 仅支持 macOS；当前平台：' + process.platform);

  // 11. 中继登录态提示
  if (cfg?.quorum.browse?.enabled) {
    const profile = cfg.quorum.browse.chromeProfileDir ?? join(home, 'chrome-profile');
    add('browse-profile', existsSync(profile) ? 'ok' : 'warn', existsSync(profile) ? 'Chrome 专用 profile 存在；登录态需实际打开确认' : 'Chrome 专用 profile 不存在（先按 README 登录）');
  }

  // 11. CLI 是否在 PATH
  const which = spawnSync('which', ['agent-hub'], { encoding: 'utf8' });
  add('cli', which.status === 0 ? 'ok' : 'warn', which.status === 0 ? 'agent-hub 在 PATH：' + String(which.stdout).trim() : 'agent-hub 不在 PATH（npm link 或使用 node dist/main.js）');

  return { ok: !checks.some((c) => c.level === 'fail'), home, checks };
}
