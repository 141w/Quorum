/**
 * macOS LaunchAgent 服务化 + 运行态检查。
 *
 * 设计边界：
 * - 只在本机组装/加载 plist，不写系统级 LaunchDaemon；
 * - plist 里不落任何 token，只指向 hub.json；
 * - 所有 launchctl 调用用 spawnSync 传参数数组，不拼 shell；
 * - dry-run / print 只生成 plist，不碰 launchctl，便于测试与交接检查。
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { connect } from 'node:net';
import { peekPort } from './config.js';

export interface ServicePaths {
  label: string;
  plistPath: string;
  outLog: string;
  errLog: string;
}

export interface LaunchAgentSpec {
  label: string;
  home: string;
  port: number;
  nodePath: string;
  mainPath: string;
  cwd: string;
  outLog: string;
  errLog: string;
  /** 安装时用户 PATH 里的额外目录（nvm/bun/volta 等），启动守护进程时也要能看见。 */
  extraPath?: string[];
}

export interface ServiceStatus {
  label: string;
  plistPath: string;
  installed: boolean;
  loaded: boolean;
  online: boolean;
  health: { ok: boolean; version: string; agents: number } | null;
  outLog: string;
  errLog: string;
}

const LABEL_PREFIX = 'com.agenthub.hub';

export function serviceLabel(home: string): string {
  const h = createHash('sha1').update(resolve(home)).digest('hex').slice(0, 10);
  return LABEL_PREFIX + '.' + h;
}

export function servicePaths(home: string, plistDir = join(homedir(), 'Library', 'LaunchAgents')): ServicePaths {
  const label = serviceLabel(home);
  return {
    label,
    plistPath: join(plistDir, label + '.plist'),
    outLog: join(resolve(home), 'logs', 'hub.out.log'),
    errLog: join(resolve(home), 'logs', 'hub.err.log'),
  };
}

/** 已安装的 Quorum.app 内自带的 Hub 入口；不存在返回 null。 */
export function appHubEntry(appPath = '/Applications/Quorum.app'): string | null {
  const entry = join(appPath, 'Contents', 'Resources', 'hub', 'main.js');
  return existsSync(entry) ? entry : null;
}

/** 从当前进程推导一份可安装的服务描述（不写盘） */
export function buildServiceSpec(home: string, opts: { port?: number; plistDir?: string; mainPath?: string; nodePath?: string; cwd?: string; launchFromApp?: boolean; appPath?: string } = {}): { spec: LaunchAgentSpec; paths: ServicePaths } {
  const resolvedHome = resolve(home);
  const paths = servicePaths(resolvedHome, opts.plistDir);
  // launchFromApp：优先指向 /Applications/Quorum.app 自带的 Hub，彻底脱离仓库。
  const appEntry = opts.launchFromApp ? appHubEntry(opts.appPath) : null;
  if (opts.launchFromApp && !appEntry) {
    throw new Error('找不到 ' + (opts.appPath ?? '/Applications/Quorum.app') + '/Contents/Resources/hub/main.js；先安装打包好的 Quorum.app');
  }
  const mainPath = resolve(appEntry ?? opts.mainPath ?? process.argv[1] ?? join(process.cwd(), 'dist', 'main.js'));
  const mainDir = dirname(mainPath);
  // app 内 Hub 的 cwd 用 app 资源目录：既不依赖仓库，也避免 WorkingDirectory 失效。
  const repoRoot = appEntry ? dirname(mainPath) : (basename(mainDir) === 'dist' ? dirname(mainDir) : resolve(opts.cwd ?? process.cwd()));
  return {
    spec: {
      label: paths.label,
      home: resolvedHome,
      port: Number(opts.port ?? peekPort(resolvedHome)),
      nodePath: resolve(opts.nodePath ?? process.execPath),
      mainPath,
      cwd: resolve(opts.cwd ?? repoRoot),
      outLog: paths.outLog,
      errLog: paths.errLog,
      // 从登录 shell 安装时把真实 PATH 带上；否则 LaunchAgent 的固定 PATH 看不到
      // nvm/bun/volta 装的 claude/codex，探测报未安装、委派报找不到可执行文件。
      extraPath: (process.env.PATH ?? '').split(':').filter(Boolean),
    },
    paths,
  };
}

const xmlEscape = (s: string): string => s
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

function plistArray(values: string[]): string {
  return '<array>\n' + values.map((v) => '    <string>' + xmlEscape(v) + '</string>').join('\n') + '\n  </array>';
}

/** 生成 LaunchAgent plist。纯函数，测试直接比对输出。 */
export function buildLaunchAgentPlist(spec: LaunchAgentSpec): string {
  const path = [
    dirname(spec.nodePath),
    join(homedir(), '.local', 'bin'),
    join(homedir(), '.hermes', 'node', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
    ...(spec.extraPath ?? []),
  ].filter((v, i, arr) => v && arr.indexOf(v) === i).join(':');
  const env: Record<string, string> = {
    AGENT_HUB_HOME: spec.home,
    AGENT_HUB_SERVICE: '1',
    HOME: homedir(),
    PATH: path,
    LANG: process.env.LANG ?? 'en_US.UTF-8',
  };
  const envXml = Object.entries(env)
    .map(([k, v]) => '    <key>' + xmlEscape(k) + '</key>\n    <string>' + xmlEscape(v) + '</string>')
    .join('\n');
  const args = [spec.nodePath, spec.mainPath, 'serve', '--home', spec.home, '--port', String(spec.port)];
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xmlEscape(spec.label)}</string>
  <key>ProgramArguments</key>
  ${plistArray(args)}
  <key>WorkingDirectory</key>
  <string>${xmlEscape(spec.cwd)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${envXml}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>ExitTimeOut</key>
  <integer>10</integer>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>${xmlEscape(spec.outLog)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(spec.errLog)}</string>
</dict>
</plist>
`;
}

function domain(): string {
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  return uid === undefined ? '' : 'gui/' + uid;
}

function launchctl(args: string[], timeout = 8000): { ok: boolean; status: number | null; stdout: string; stderr: string } {
  if (process.platform !== 'darwin') return { ok: false, status: null, stdout: '', stderr: '仅支持 macOS' };
  const r = spawnSync('launchctl', args, { encoding: 'utf8', timeout });
  return {
    ok: r.status === 0,
    status: r.status,
    stdout: String(r.stdout ?? ''),
    stderr: String(r.stderr ?? ''),
  };
}

/** 解析 launchctl print 的 environment 段；只用于存在性检查，不打印值。 */
export function parseLaunchctlEnvironment(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  let inEnvironment = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*environment\s*=\s*\{\s*$/.test(line)) { inEnvironment = true; continue; }
    if (!inEnvironment) continue;
    if (/^\s*\}\s*$/.test(line)) break;
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=>\s*(.*)$/.exec(line);
    if (match) env[match[1]] = (match[2] ?? '').trim();
  }
  return env;
}

/** 读取已加载 LaunchAgent 的实际环境；失败时返回 null，让 doctor 按缺 key 处理。 */
export function serviceEnvironment(paths: ServicePaths): Record<string, string> | null {
  const result = launchctl(['print', domain() + '/' + paths.label]);
  return result.ok ? parseLaunchctlEnvironment(result.stdout) : null;
}

export function isServiceLoaded(paths: ServicePaths): boolean {
  if (!domain()) return false;
  return launchctl(['print', domain() + '/' + paths.label]).ok;
}

export function isPortOpen(port: number, host = '127.0.0.1', timeoutMs = 500): Promise<boolean> {
  return new Promise((resolvePromise) => {
    const sock = connect({ host, port });
    let done = false;
    const finish = (v: boolean): void => {
      if (done) return;
      done = true;
      sock.destroy();
      resolvePromise(v);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
  });
}

/**
 * 等端口真正空出来。bootout 之后旧进程还在 listen，直接 bootstrap 会得到
 * EADDRINUSE，launchd 按 ThrottleInterval（这里 10s）才重试一次，于是"重启"
 * 变成"看运气"。固定 sleep 也不可靠，所以按端口状态轮询到超时为止。
 * 返回 true = 已释放。
 */
export async function waitForPortRelease(port: number, timeoutMs = 4000, host = '127.0.0.1'): Promise<boolean> {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  for (;;) {
    if (!(await isPortOpen(port, host))) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, 200));
  }
}

export async function waitForHealth(port: number, timeoutMs = 8000, host = '127.0.0.1'): Promise<ServiceStatus['health']> {
  const deadline = Date.now() + Math.max(500, timeoutMs);
  for (;;) {
    const health = await fetchHealth(port, host);
    if (health) return health;
    if (Date.now() >= deadline) return null;
    await new Promise((r) => setTimeout(r, 250));
  }
}

export async function fetchHealth(port: number, host = '127.0.0.1'): Promise<ServiceStatus['health']> {
  try {
    const res = await fetch('http://' + host + ':' + port + '/v1/health', { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return null;
    const body = await res.json() as { ok?: boolean; version?: string; agents?: number };
    // 200 不等于 Hub：任何服务都能返回 200。没有 ok:true 就不是我们的 Hub，
    // 否则假服务会让 service status / doctor 误判「在线」。
    if (body.ok !== true) return null;
    return { ok: true, version: String(body.version ?? '?'), agents: Number(body.agents ?? 0) };
  } catch {
    return null;
  }
}

export async function serviceStatus(home: string, opts: { plistDir?: string; port?: number } = {}): Promise<ServiceStatus> {
  const paths = servicePaths(home, opts.plistDir);
  const port = opts.port ?? peekPort(home);
  const health = await fetchHealth(port);
  return {
    label: paths.label,
    plistPath: paths.plistPath,
    installed: existsSync(paths.plistPath),
    loaded: isServiceLoaded(paths),
    online: health !== null,
    health,
    outLog: paths.outLog,
    errLog: paths.errLog,
  };
}

export interface InstallOptions {
  home: string;
  port?: number;
  plistDir?: string;
  dryRun?: boolean;
  print?: boolean;
  mainPath?: string;
  nodePath?: string;
  cwd?: string;
  /** 指向 /Applications/Quorum.app 自带的 Hub，不再依赖仓库 */
  launchFromApp?: boolean;
  appPath?: string;
}

export async function installService(opts: InstallOptions): Promise<{ ok: boolean; error?: string; plistPath: string; label: string; text: string }> {
  const { spec, paths } = buildServiceSpec(opts.home, opts);
  const text = buildLaunchAgentPlist(spec);
  if (opts.dryRun || opts.print) {
    return { ok: true, plistPath: paths.plistPath, label: paths.label, text };
  }
  if (process.platform !== 'darwin') {
    return { ok: false, error: '服务安装只支持 macOS；其它平台请用 npm start / systemd 自行托管', plistPath: paths.plistPath, label: paths.label, text };
  }
  if (!existsSync(spec.mainPath)) {
    return { ok: false, error: '找不到入口文件：' + spec.mainPath + '（先 npm run build）', plistPath: paths.plistPath, label: paths.label, text };
  }
  try {
    mkdirSync(dirname(paths.outLog), { recursive: true });
    mkdirSync(dirname(paths.plistPath), { recursive: true });
    accessSync(dirname(paths.plistPath), constants.W_OK);
  } catch (err) {
    return { ok: false, error: '服务目录不可写：' + String(err), plistPath: paths.plistPath, label: paths.label, text };
  }
  const hadService = isServiceLoaded(paths);
  if (!hadService && await isPortOpen(spec.port)) {
    return { ok: false, error: '端口 ' + spec.port + ' 已被一个手工进程占用；先停掉它再安装服务', plistPath: paths.plistPath, label: paths.label, text };
  }
  const previousPlist = existsSync(paths.plistPath) ? readFileSync(paths.plistPath, 'utf8') : (hadService ? text : null);
  const restorePrevious = (): string | null => {
    try {
      if (previousPlist === null) {
        if (existsSync(paths.plistPath)) unlinkSync(paths.plistPath);
        return null;
      }
      writeFileSync(paths.plistPath, previousPlist, { mode: 0o644 });
      if (!hadService) return null;
      let restored = launchctl(['bootstrap', domain(), paths.plistPath]);
      if (!restored.ok) restored = launchctl(['load', '-w', paths.plistPath]);
      return restored.ok ? null : '恢复原服务失败：' + (restored.stderr || restored.stdout || 'unknown').slice(-500);
    } catch (err) {
      return '恢复原服务失败：' + String(err);
    }
  };
  if (hadService) {
    const stopped = launchctl(['bootout', domain() + '/' + paths.label]);
    if (!stopped.ok) {
      return { ok: false, error: '停止原服务失败：' + (stopped.stderr || stopped.stdout || 'unknown').slice(-500), plistPath: paths.plistPath, label: paths.label, text };
    }
  }
  // bootout 之后旧进程可能还没释放端口，给它最多 4 秒。
  if (!(await waitForPortRelease(spec.port)) || await isPortOpen(spec.port)) {
    const restoreError = restorePrevious();
    return { ok: false, error: '端口 ' + spec.port + ' 已被一个手工进程占用；先停掉它再安装服务' + (restoreError ? '；' + restoreError : ''), plistPath: paths.plistPath, label: paths.label, text };
  }
  try {
    writeFileSync(paths.plistPath, text, { mode: 0o644 });
    let loaded = launchctl(['bootstrap', domain(), paths.plistPath]);
    if (!loaded.ok) loaded = launchctl(['load', '-w', paths.plistPath]);
    if (!loaded.ok) {
      const restoreError = restorePrevious();
      return { ok: false, error: 'launchctl 加载失败：' + (loaded.stderr || loaded.stdout || 'unknown').slice(-500) + (restoreError ? '；' + restoreError : ''), plistPath: paths.plistPath, label: paths.label, text };
    }
  } catch (err) {
    const restoreError = restorePrevious();
    return { ok: false, error: '写入服务配置失败：' + String(err) + (restoreError ? '；' + restoreError : ''), plistPath: paths.plistPath, label: paths.label, text };
  }
  return { ok: true, plistPath: paths.plistPath, label: paths.label, text };
}

export function uninstallService(home: string, plistDir?: string): { ok: boolean; error?: string; plistPath: string; label: string } {
  const paths = servicePaths(home, plistDir);
  if (process.platform !== 'darwin') {
    return { ok: false, error: '服务卸载只支持 macOS', plistPath: paths.plistPath, label: paths.label };
  }
  if (isServiceLoaded(paths)) {
    const stopped = launchctl(['bootout', domain() + '/' + paths.label]);
    if (!stopped.ok) {
      return { ok: false, error: '停止服务失败：' + (stopped.stderr || stopped.stdout || 'unknown').slice(-500), plistPath: paths.plistPath, label: paths.label };
    }
  }
  try {
    if (existsSync(paths.plistPath)) unlinkSync(paths.plistPath);
  } catch (err) {
    return { ok: false, error: '删除 plist 失败：' + String(err), plistPath: paths.plistPath, label: paths.label };
  }
  return { ok: true, plistPath: paths.plistPath, label: paths.label };
}

export function startService(home: string, plistDir?: string): { ok: boolean; error?: string; label: string } {
  const paths = servicePaths(home, plistDir);
  if (process.platform !== 'darwin') return { ok: false, error: '服务启动只支持 macOS', label: paths.label };
  if (isServiceLoaded(paths)) {
    // 不带 -k：服务已在跑时是 no-op；崩溃/未运行时把它拉起。重启用 stop + start，避免 launchd 的 ThrottleInterval 把命令拖过超时。
    const r = launchctl(['kickstart', domain() + '/' + paths.label], 15000);
    return r.ok ? { ok: true, label: paths.label } : { ok: false, error: (r.stderr || r.stdout).slice(-500), label: paths.label };
  }
  if (!existsSync(paths.plistPath)) return { ok: false, error: '服务未安装：' + paths.plistPath, label: paths.label };
  const r = launchctl(['bootstrap', domain(), paths.plistPath]);
  return r.ok ? { ok: true, label: paths.label } : { ok: false, error: (r.stderr || r.stdout).slice(-500), label: paths.label };
}

export function stopService(home: string, plistDir?: string): { ok: boolean; error?: string; label: string } {
  const paths = servicePaths(home, plistDir);
  if (process.platform !== 'darwin') return { ok: false, error: '服务停止只支持 macOS', label: paths.label };
  if (isServiceLoaded(paths)) {
    const r = launchctl(['bootout', domain() + '/' + paths.label]);
    return r.ok ? { ok: true, label: paths.label } : { ok: false, error: (r.stderr || r.stdout).slice(-500), label: paths.label };
  }
  return { ok: true, label: paths.label };
}

export interface RestartResult {
  ok: boolean;
  error?: string;
  label: string;
  online: boolean;
  /** 旧进程在超时内没让出端口（多半是手工起的 Hub 抢着） */
  portHeld?: boolean;
}

/**
 * 重启 = bootout → 等端口释放 → bootstrap → 等健康。
 * 放在 main 侧而不是 CLI 里拼 sleep，是为了让"重启"和"安装"用同一套端口等待逻辑。
 */
export async function restartService(home: string, opts: { plistDir?: string; port?: number } = {}): Promise<RestartResult> {
  const paths = servicePaths(home, opts.plistDir);
  if (process.platform !== 'darwin') return { ok: false, error: '服务重启只支持 macOS', label: paths.label, online: false };
  if (!existsSync(paths.plistPath)) return { ok: false, error: '服务未安装：' + paths.plistPath, label: paths.label, online: false };
  const port = opts.port ?? peekPort(home);
  const stopped = stopService(home, opts.plistDir);
  if (!stopped.ok) return { ok: false, error: '停止阶段失败：' + stopped.error, label: paths.label, online: await isPortOpen(port) };
  if (!(await waitForPortRelease(port))) {
    return { ok: false, error: '端口 ' + port + ' 在 4 秒内没有释放，先确认是不是有手工进程在 serve', label: paths.label, online: true, portHeld: true };
  }
  const started = startService(home, opts.plistDir);
  if (!started.ok) return { ok: false, error: '启动阶段失败：' + started.error, label: paths.label, online: false };
  const health = await waitForHealth(port, 8000);
  return { ok: health !== null, error: health ? undefined : '服务已重新加载，但 Hub 在 8 秒内没有响应 /v1/health', label: paths.label, online: health !== null };
}

export function readServicePlist(home: string, plistDir?: string): string | null {
  const paths = servicePaths(home, plistDir);
  try {
    return existsSync(paths.plistPath) ? readFileSync(paths.plistPath, 'utf8') : null;
  } catch {
    return null;
  }
}
