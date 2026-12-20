/**
 * 插件管理：plugin list / trust / remove / doctor。
 *
 * 信任模型：plugins-lock.json（0600）记录 manifest 与 entry 的 SHA-256、
 * 已批准权限与 web url。哈希或权限变化即失效，必须重新 trust。
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { WakeSpec } from './types.js';
import { parseVersion, satisfies } from './semver.js';

export interface PluginLockEntry {
  id: string;
  installId?: string;
  active?: boolean;
  version: string;
  manifestSha256: string;
  entrySha256: string;
  permissions: Record<string, unknown>;
  webUrl?: string;
  overrideBuiltin?: boolean;
  order?: number;
  disabled?: boolean;
}

export interface PluginLockFile {
  version: number;
  plugins: PluginLockEntry[];
}

const LOCK_NAME = 'plugins-lock.json';
// 必须以字母数字开头：原来允许 '.' 和 '..'，而 addPlugin 会
// join(pluginRoot(home), installId) 后 rmSync(recursive, force)，
// manifest.id='..' 直接把整个 Hub home（token + store）删掉。
const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const INSTALL_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._@-]*$/;

function pluginInstallDir(home: string, installId: string): string {
  if (!INSTALL_ID_PATTERN.test(installId) || installId.includes('..')) throw new Error('installId 非法: ' + installId);
  const root = resolve(pluginRoot(home));
  const dir = resolve(root, installId);
  const rel = relative(root, dir);
  if (!rel || rel === '.' || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) {
    throw new Error('插件目录越界: ' + dir);
  }
  return dir;
}

export function pluginRoot(home: string): string {
  return join(home, 'plugins');
}

export function lockPath(home: string): string {
  return join(home, LOCK_NAME);
}

export function readLock(home: string): PluginLockFile {
  const path = lockPath(home);
  if (!existsSync(path)) return { version: 1, plugins: [] };
  const raw = readFileSync(path, 'utf8');
  const parsed = JSON.parse(raw) as PluginLockFile;
  return { version: parsed.version || 1, plugins: Array.isArray(parsed.plugins) ? parsed.plugins : [] };
}

export function writeLock(home: string, lock: PluginLockFile): void {
  mkdirSync(home, { recursive: true });
  const path = lockPath(home);
  writeFileSync(path, JSON.stringify(lock, null, 2) + '\n', { mode: 0o600 });
  chmodSync(path, 0o600);
}

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export interface PluginManifestShape {
  schemaVersion: number;
  id: string;
  runtime: string;
  displayName: string;
  version: string;
  capabilities: string[];
  entry?: { runtime: string; command?: string; targets?: Record<string, string> };
  probe?: PluginProbeShape;
  engines?: { quorum?: string; protocol?: number };
  native?: {
    desktop?: { appName?: string; processName?: string; bundleId?: string };
    terminal?: { command?: string };
    web?: { url?: string };
  };
  detect?: PluginDetectSpec;
  wake?: PluginWakeSpec;
  permissions?: Record<string, unknown>;
}

export function readManifest(dir: string): PluginManifestShape {
  const raw = readFileSync(join(dir, 'plugin.json'), 'utf8');
  return JSON.parse(raw) as PluginManifestShape;
}

function entryRel(manifest: PluginManifestShape): string | null {
  if (!manifest.entry) return null;
  const targets = manifest.entry.targets;
  if (targets && Object.keys(targets).length > 0) {
    const key = process.platform === 'darwin' ? 'darwin-' + (process.arch === 'arm64' ? 'arm64' : 'x64') : process.platform + '-' + process.arch;
    return targets[key] ?? null;
  }
  return manifest.entry.command ?? null;
}

function resolveEntryPath(dir: string, manifest: PluginManifestShape): string | null {
  const rel = entryRel(manifest);
  if (!rel) return null;
  if (typeof rel !== 'string' || isAbsolute(rel)) throw new Error('entry 必须是插件目录内的相对路径: ' + String(rel));
  const root = resolve(dir);
  const candidate = resolve(root, rel);
  const relPath = relative(root, candidate);
  if (!relPath || relPath === '.' || isAbsolute(relPath) || relPath === '..' || relPath.startsWith('..' + sep)) {
    throw new Error('entry 路径越界: ' + rel);
  }
  let realRoot: string;
  let realEntry: string;
  try {
    realRoot = realpathSync(root);
    realEntry = realpathSync(candidate);
  } catch { throw new Error('entry 不存在或不可解析: ' + rel); }
  const realRel = relative(realRoot, realEntry);
  if (!realRel || realRel === '.' || isAbsolute(realRel) || realRel === '..' || realRel.startsWith('..' + sep)) {
    throw new Error('entry 链接越界: ' + rel);
  }
  return realEntry;
}

function inspectPlugin(
  dir: string,
  expectedId: string,
  options: { hubVersion?: string } = {},
): { manifest: PluginManifestShape; manifestSha256: string; entrySha256: string } {
  const manifest = readManifest(dir);
  if (!ID_PATTERN.test(String(manifest.id ?? ''))) throw new Error('插件 id 非法: ' + String(manifest.id));
  if (manifest.id !== expectedId) throw new Error('目录名与 plugin.json 的 id 不一致');
  if (typeof manifest.runtime !== 'string' || !ID_PATTERN.test(manifest.runtime)) throw new Error('插件 runtime 非法: ' + String(manifest.runtime));
  if (typeof manifest.version !== 'string' || !parseVersion(manifest.version)) throw new Error('插件 version 非法: ' + String(manifest.version));
  if (options.hubVersion && manifest.engines?.quorum && !satisfies(options.hubVersion, manifest.engines.quorum)) {
    throw new Error('插件要求 Quorum ' + manifest.engines.quorum + '，当前 ' + options.hubVersion + ' 不满足');
  }
  const entryPath = resolveEntryPath(dir, manifest);
  if (Array.isArray(manifest.capabilities) && manifest.capabilities.includes('status')) {
    const hasProbe = Boolean(manifest.probe && manifest.probe.path);
    if (!entryPath && !hasProbe) throw new Error('capabilities 含 status 时必须声明 entry 或 probe');
  }
  return {
    manifest,
    manifestSha256: sha256File(join(dir, 'plugin.json')),
    entrySha256: entryPath ? sha256File(entryPath) : '',
  };
}

function makeLockEntry(
  home: string,
  installId: string,
  inspected: { manifest: PluginManifestShape; manifestSha256: string; entrySha256: string },
  overrideBuiltin?: boolean,
): PluginLockEntry {
  const manifest = inspected.manifest;
  const entry: PluginLockEntry = {
    id: manifest.id,
    ...(installId !== manifest.id ? { installId } : {}),
    version: manifest.version,
    manifestSha256: inspected.manifestSha256,
    entrySha256: inspected.entrySha256,
    permissions: manifest.permissions ?? {},
    webUrl: manifest.native?.web?.url ?? '',
    order: readLock(home).plugins.length,
  };
  if (overrideBuiltin) entry.overrideBuiltin = true;
  return entry;
}

export interface PluginListRow {
  id: string;
  runtime: string;
  version: string;
  trusted: boolean;
  active?: boolean;
  installId?: string;
  reason?: string;
}

export function listPlugins(home: string): PluginListRow[] {
  const root = pluginRoot(home);
  if (!existsSync(root)) return [];
  const lock = readLock(home);
  const byId = new Map<string, PluginLockEntry>();
  for (const entry of lock.plugins) {
    byId.set(entry.installId ?? entry.id, entry);
    if (!entry.installId) byId.set(entry.id, entry);
  }
  const rows: PluginListRow[] = [];
  for (const name of readdirSync(root)) {
    const dir = join(root, name);
    if (!lstatSync(dir).isDirectory()) continue;
    if (!existsSync(join(dir, 'plugin.json'))) continue;
    let manifest: PluginManifestShape;
    try { manifest = readManifest(dir); } catch { rows.push({ id: name, runtime: '', version: '', trusted: false, reason: 'plugin.json 解析失败' }); continue; }
    const locked = byId.get(name) ?? byId.get(manifest.id);
    if (!locked) { rows.push({ id: manifest.id, runtime: manifest.runtime, version: manifest.version, trusted: false, reason: '未信任' }); continue; }
    const manifestHash = sha256File(join(dir, 'plugin.json'));
    if (manifestHash !== locked.manifestSha256) { rows.push({ id: manifest.id, runtime: manifest.runtime, version: manifest.version, trusted: false, reason: 'manifest 已变更' }); continue; }
    let entryPath: string | null;
    try { entryPath = resolveEntryPath(dir, manifest); }
    catch (err) { rows.push({ id: manifest.id, runtime: manifest.runtime, version: manifest.version, trusted: false, reason: String((err as Error).message || err) }); continue; }
    if (entryPath) {
      if (sha256File(entryPath) !== locked.entrySha256) { rows.push({ id: manifest.id, runtime: manifest.runtime, version: manifest.version, trusted: false, reason: 'entry 已变更' }); continue; }
    }
    rows.push({ id: manifest.id, runtime: manifest.runtime, version: manifest.version, trusted: true, active: locked.active === true, installId: locked.installId });
  }
  return rows;
}

export function trustPlugin(home: string, id: string, options: { overrideBuiltin?: boolean; hubVersion?: string; installId?: string } = {}): PluginLockEntry {
  if (!ID_PATTERN.test(id)) throw new Error('插件 id 非法: ' + id);
  const installId = options.installId ?? id;
  const dir = pluginInstallDir(home, installId);
  if (!existsSync(join(dir, 'plugin.json'))) throw new Error('找不到插件: ' + dir);
  if (!lstatSync(dir).isDirectory()) throw new Error('插件目录不是真实目录: ' + dir);
  const inspected = inspectPlugin(dir, id, options);
  const entry = makeLockEntry(home, installId, inspected, options.overrideBuiltin);
  const lock = readLock(home);
  const next = lock.plugins.filter((row) => (row.installId ?? row.id) !== (entry.installId ?? entry.id));
  next.push(entry);
  writeLock(home, { version: 1, plugins: next });
  return entry;
}

export function activatePlugin(home: string, installId: string): PluginLockEntry {
  const lock = readLock(home);
  const target = lock.plugins.find((row) => (row.installId ?? row.id) === installId);
  if (!target) throw new Error('插件不存在: ' + installId);
  for (const row of lock.plugins) {
    if (row.id === target.id) row.active = (row.installId ?? row.id) === installId;
  }
  writeLock(home, { version: 1, plugins: lock.plugins });
  return target;
}

export function removePlugin(
  home: string,
  id: string,
  options: { keepFiles?: boolean; installId?: string } = {},
): boolean {
  // id 来自 CLI 参数，必须校验：`plugin remove ..` 会算出 home 的上级目录，
  // 再被 rmSync(recursive, force) 递归强删。
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id)) {
    throw new Error('插件 id 非法：' + id);
  }
  const lock = readLock(home);
  const before = lock.plugins.length;
  // 同一个 id 可能有多条记录（多版本并存，靠 installId 区分）。
  // 传了 installId 就只删那一条；只传 id 时删该 id 的全部记录。
  const next = lock.plugins.filter((row) => {
    if (row.id !== id) return true;
    if (!options.installId) return false;
    return (row as { installId?: string }).installId !== options.installId;
  });
  // 记下被删掉的记录，按它们各自的 installId 清目录。
  // 原来只在「该 id 已无任何记录」时删 pluginRoot/id，
  // 导致按 installId 单删时那个版本的目录永远残留（listPlugins 会报未信任）。
  const removedRows = lock.plugins.filter((row) => !next.includes(row));
  const dirs = new Set<string>();
  for (const row of removedRows) dirs.add(pluginInstallDir(home, row.installId ?? row.id));
  if (!next.some((row) => row.id === id)) dirs.add(pluginInstallDir(home, id));
  if (next.length !== before) writeLock(home, { version: 1, plugins: next });
  if (!options.keepFiles) {
    for (const dir of dirs) if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
  return next.length !== before;
}
export interface PluginDetectSpec {
  cli?: string;
  apps?: string[];
  configDirs?: string[];
}

export interface PluginProbeShape {
  kind?: string;
  path?: string;
  query?: string;
  tailBytes?: number;
  fields?: { state?: string; since?: string; pid?: string };
  map?: Record<string, string[]>;
}
export interface PluginWakeSpec {
  command?: string;
  args?: string[];
  stdinPrompt?: boolean;
  parse?: string;
}

export interface TrustedPlugin {
  manifest: PluginManifestShape & {
    ui?: Record<string, unknown>;
    native?: Record<string, unknown>;
    detect?: PluginDetectSpec;
    wake?: PluginWakeSpec;
    engines?: Record<string, unknown>;
  };
  lock: PluginLockEntry;
  dir: string;
}

function permissionsSame(a: Record<string, unknown> | undefined, b: unknown): boolean {
  if (b === undefined || b === null) return true;
  const canon = (v: unknown): string => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    return '{' + Object.keys(v as Record<string, unknown>).sort().map((k) => JSON.stringify(k) + ':' + canon((v as Record<string, unknown>)[k])).join(',') + '}';
  };
  return canon(a ?? {}) === canon(b);
}

/** 读取并校验已信任插件；供 /v1/plugins、detect、wake 消费。 */
export function loadTrustedPlugins(home: string): TrustedPlugin[] {
  const root = pluginRoot(home);
  if (!existsSync(root)) return [];
  const revoked = new Set<string>();
  try {
    const cache = JSON.parse(readFileSync(join(home, 'plugins-index.json'), 'utf8')) as { verified?: boolean; index?: { revoked?: Array<{ id?: string; version?: string }> } };
    if (cache.verified !== true) throw new Error('忽略未验证索引缓存');
    for (const r of cache.index?.revoked ?? []) {
      if (typeof r.id === 'string') revoked.add(r.id + '\u0000' + (r.version ?? ''));
    }
  } catch { /* 没有索引缓存 */ }
  const lock = readLock(home);
  const byId = new Map<string, PluginLockEntry>();
  for (const entry of lock.plugins) {
    byId.set(entry.installId ?? entry.id, entry);
    if (!entry.installId) byId.set(entry.id, entry);
  }
  const out: TrustedPlugin[] = [];
  for (const name of readdirSync(root)) {
    if (!/^[a-zA-Z0-9._-]+(@[a-zA-Z0-9._-]+)?$/.test(name)) continue;
    const dir = join(root, name);
    try { if (!lstatSync(dir).isDirectory()) continue; } catch { continue; }
    const manifestPath = join(dir, 'plugin.json');
    if (!existsSync(manifestPath)) continue;
    let manifest: PluginManifestShape;
    try { manifest = readManifest(dir); } catch { continue; }
    if ((manifest.id !== name && name !== manifest.id + '@' + manifest.version) || typeof manifest.runtime !== 'string' || !ID_PATTERN.test(manifest.runtime)) continue;
    if (revoked.has(manifest.id + '\u0000' + (manifest.version ?? '')) || revoked.has(manifest.id + '\u0000')) continue;
    const locked = byId.get(name) ?? byId.get(manifest.id);
    if (!locked || locked.version !== manifest.version) continue;
    if (locked.disabled) continue;
    if (sha256File(manifestPath) !== locked.manifestSha256) continue;
    let entryPath: string | null;
    try { entryPath = resolveEntryPath(dir, manifest); }
    catch { continue; }
    if (entryPath) {
      if (sha256File(entryPath) !== locked.entrySha256) continue;
    }
    const webUrl = (manifest.native?.web as { url?: string } | undefined)?.url ?? '';
    if (webUrl !== (locked.webUrl ?? '')) continue;
    if (!permissionsSame(manifest.permissions, locked.permissions)) continue;
    out.push({ manifest: manifest as TrustedPlugin['manifest'], lock: locked, dir });
  }
  out.sort((a, b) => {
    const ao = a.lock.order ?? 0;
    const bo = b.lock.order ?? 0;
    return ao === bo ? a.manifest.id.localeCompare(b.manifest.id) : ao - bo;
  });
  // 同 id 多版本：有 active 时只返回 active；否则保留最早安装的一个。
  const chosen = new Map<string, TrustedPlugin>();
  for (const plugin of out) {
    const current = chosen.get(plugin.manifest.id);
    if (!current || (plugin.lock.active && !current.lock.active)) chosen.set(plugin.manifest.id, plugin);
  }
  return [...chosen.values()];
}
export function pluginWakeFor(home: string, runtime: string): WakeSpec | undefined {
  let plugins: TrustedPlugin[];
  try { plugins = loadTrustedPlugins(home); } catch { return undefined; }
  const plugin = plugins.find((p) => p.manifest.runtime === runtime);
  const wake = plugin?.manifest.wake;
  if (!wake || typeof wake.command !== 'string' || !wake.command.trim()) return undefined;
  const args = Array.isArray(wake.args) ? wake.args.filter((a): a is string => typeof a === 'string') : [];
  const parse = wake.parse === 'claude-json' ? 'claude-json' : 'raw';
  return {
    command: wake.command.trim(),
    args,
    stdinPrompt: wake.stdinPrompt !== false,
    parse,
  };
}
export function addPlugin(home: string, sourceDir: string, options: { force?: boolean; overrideBuiltin?: boolean; hubVersion?: string; installId?: string } = {}): PluginLockEntry {
  const manifest = readManifest(sourceDir);
  if (!ID_PATTERN.test(manifest.id)) throw new Error('插件 id 非法: ' + manifest.id);
  const installId = options.installId ?? manifest.id;
  const target = pluginInstallDir(home, installId);
  if (resolve(sourceDir) === resolve(target)) return trustPlugin(home, manifest.id, { overrideBuiltin: options.overrideBuiltin, hubVersion: options.hubVersion, installId });
  if (existsSync(target) && !options.force) throw new Error('插件已存在: ' + target + '（用 --force 覆盖）');
  mkdirSync(pluginRoot(home), { recursive: true });

  // 先复制到 staging 并完整验证，成功后才替换旧目录；无效源不能毁掉已安装插件。
  const tempRoot = mkdtempSync(join(pluginRoot(home), '.staging-'));
  const staging = join(tempRoot, 'plugin');
  const backup = join(pluginRoot(home), '.backup-' + process.pid + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8));
  let movedOld = false;
  let installed = false;
  try {
    cpSync(sourceDir, staging, { recursive: true, dereference: true });
    const inspected = inspectPlugin(staging, manifest.id, options);
    const entry = makeLockEntry(home, installId, inspected, options.overrideBuiltin);
    if (existsSync(target)) { renameSync(target, backup); movedOld = true; }
    renameSync(staging, target);
    installed = true;
    const lock = readLock(home);
    const next = lock.plugins.filter((row) => (row.installId ?? row.id) !== (entry.installId ?? entry.id));
    next.push(entry);
    writeLock(home, { version: 1, plugins: next });
    if (movedOld) { try { rmSync(backup, { recursive: true, force: true }); } catch { /* 新插件已生效，备份清理失败不回滚 */ } }
    return entry;
  } catch (err) {
    if (installed) rmSync(target, { recursive: true, force: true });
    if (movedOld && existsSync(backup)) renameSync(backup, target);
    throw err;
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}
export interface PluginSignatureCheck {
  applicable: boolean;
  signed: boolean;
  notarized: boolean;
  detail: string;
}

function isMachOFile(path: string): boolean {
  try {
    const raw = readFileSync(path);
    if (raw.length < 4) return false;
    const magic = raw.readUInt32BE(0);
    return [0xfeedface, 0xfeedfacf, 0xcafebabe, 0xbebafeca, 0xcffaedfe, 0xcefaedfe].includes(magic);
  } catch { return false; }
}

/** macOS 二进制签名/公证检查；脚本与 wasm 返回 applicable=false。 */
export function verifyPluginSignature(entryPath: string): PluginSignatureCheck {
  if (process.platform !== 'darwin' || !isMachOFile(entryPath)) {
    return { applicable: false, signed: false, notarized: false, detail: '' };
  }
  const codesign = spawnSync('/usr/bin/codesign', ['--verify', '--strict', '--deep', entryPath], { encoding: 'utf8', timeout: 5000 });
  if (codesign.status !== 0) {
    return { applicable: true, signed: false, notarized: false, detail: String(codesign.stderr || codesign.stdout || codesign.error?.message || '').trim() };
  }
  const spctl = spawnSync('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=4', entryPath], { encoding: 'utf8', timeout: 5000 });
  if (spctl.status !== 0) {
    return { applicable: true, signed: true, notarized: false, detail: String(spctl.stderr || spctl.stdout || spctl.error?.message || '').trim() };
  }
  return { applicable: true, signed: true, notarized: true, detail: '' };
}
