/**
 * 插件元数据：shell/main 侧的只读视图。
 *
 * 单一事实源是 $AGENT_HUB_HOME/plugins/<id>/plugin.json + plugins-lock.json。
 * 这里只读、只信任锁文件校验通过的插件，并且只暴露壳需要的字段：
 *   - native.desktop / native.terminal / native.web
 *   - ui（displayName / aliases / color / mark / icon / defaultTerminal）
 *
 * 哈希校验与 Go 侧保持一致（manifest + entry），篡改即视为不可信。
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface PluginDesktopSpec {
  appName: string;
  processName: string;
  bundleId: string;
  supportsOpenCwd?: boolean;
}

export interface PluginWebSpec {
  url: string;
}

export interface PluginUiSpec {
  displayName: string;
  aliases: string[];
  color: string;
  mark: string;
  iconDataUrl: string | null;
  iconDarkDataUrl: string | null;
  defaultTerminal: string;
}

export interface PluginMeta {
  id: string;
  runtime: string;
  version: string;
  capabilities: string[];
  desktop: PluginDesktopSpec | null;
  terminal: string | null;
  web: PluginWebSpec | null;
  ui: PluginUiSpec;
}

interface LockEntry {
  id: string;
  version: string;
  manifestSha256: string;
  entrySha256: string;
  webUrl?: string;
  overrideBuiltin?: boolean;
  order?: number;
}

interface ManifestShape {
  schemaVersion?: number;
  id?: string;
  runtime?: string;
  displayName?: string;
  version?: string;
  capabilities?: string[];
  entry?: { runtime?: string; command?: string; targets?: Record<string, string> };
  ui?: {
    aliases?: string[];
    color?: string;
    mark?: string;
    icon?: string;
    iconDark?: string;
    defaultTerminal?: string;
  };
  native?: {
    desktop?: { appName?: string; processName?: string; bundleId?: string; supportsOpenCwd?: boolean };
    terminal?: { command?: string };
    web?: { url?: string };
  };
}

const ID_PATTERN = /^[a-zA-Z0-9._-]+$/;
const MAX_ICON_BYTES = 128 * 1024;

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function revokedSet(home: string): Set<string> {
  const out = new Set<string>();
  try {
    const raw = JSON.parse(readFileSync(join(home, 'plugins-index.json'), 'utf8')) as { index?: { revoked?: Array<{ id?: string; version?: string }> } };
    for (const r of raw.index?.revoked ?? []) {
      if (typeof r.id === 'string') out.add(r.id + '\u0000' + (r.version ?? ''));
    }
  } catch { /* 没有索引缓存 */ }
  return out;
}

function readLock(home: string): Map<string, LockEntry> {
  const path = join(home, 'plugins-lock.json');
  const map = new Map<string, LockEntry>();
  if (!existsSync(path)) return map;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { plugins?: LockEntry[] };
    for (const entry of parsed.plugins ?? []) {
      if (entry && typeof entry.id === 'string') map.set(entry.id, entry);
    }
  } catch { /* 锁文件损坏 = 全部不可信 */ }
  return map;
}

function entryRelPath(manifest: ManifestShape): string | null {
  const entry = manifest.entry;
  if (!entry) return null;
  if (entry.targets && Object.keys(entry.targets).length > 0) {
    const key = process.platform === 'darwin'
      ? 'darwin-' + (process.arch === 'arm64' ? 'arm64' : 'x64')
      : process.platform + '-' + process.arch;
    return entry.targets[key] ?? null;
  }
  return entry.command ?? null;
}

/** 只接受 PNG / WebP 位图，校验魔数并限制 128 KiB；返回 data URL。 */
export function readIconDataUrl(pluginDir: string, rel: string | undefined): string | null {
  if (!rel) return null;
  if (rel.includes('..')) return null;
  const path = join(pluginDir, rel);
  if (!existsSync(path)) return null;
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > MAX_ICON_BYTES) return null;
  const bytes = readFileSync(path);
  const isPng = bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isWebp = bytes.length > 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (!isPng && !isWebp) return null;
  const mime = isPng ? 'image/png' : 'image/webp';
  return 'data:' + mime + ';base64,' + bytes.toString('base64');
}

/** 读取已信任插件；顺序与 Go PluginHost 一致（lock.order 升序）。 */
export function loadTrustedPlugins(home: string): PluginMeta[] {
  const root = join(home, 'plugins');
  if (!existsSync(root)) return [];
  const lock = readLock(home);
  const revoked = revokedSet(home);
  const out: PluginMeta[] = [];
  for (const name of readdirSync(root)) {
    // 目录名允许 `<id>` 或 `<id>@<version>`：先用剥离 @ 后缀的 dirId 过 ID_PATTERN，
    // 否则下一行的 @ 版本目录会被这里直接跳过，多版本支持形同虚设。
    const dirIdForCheck = name.includes('@') ? name.slice(0, name.indexOf('@')) : name;
    if (!ID_PATTERN.test(dirIdForCheck)) continue;
    const dir = join(root, name);
    try { if (!statSync(dir).isDirectory()) continue; } catch { continue; }
    const manifestPath = join(dir, 'plugin.json');
    if (!existsSync(manifestPath)) continue;
    let manifest: ManifestShape;
    try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ManifestShape; } catch { continue; }
    if (!manifest.id || !manifest.runtime) continue;
    if (manifest.id !== dirIdForCheck) continue;
    if (!ID_PATTERN.test(manifest.id) || !ID_PATTERN.test(manifest.runtime)) continue;
    const locked = lock.get(manifest.id);
    if (!locked) continue;
    // 锁文件里被禁用或标记为非 active 的插件不加载。
    if ((locked as { disabled?: boolean }).disabled === true) continue;
    if ((locked as { active?: boolean }).active === false) continue;
    if (revoked.has(manifest.id + '\u0000' + (manifest.version ?? '')) || revoked.has(manifest.id + '\u0000')) continue;
    if (locked.version !== manifest.version) continue;
    if (sha256File(manifestPath) !== locked.manifestSha256) continue;
    const rel = entryRelPath(manifest);
    if (rel) {
      const entryPath = join(dir, rel);
      if (!existsSync(entryPath) || sha256File(entryPath) !== locked.entrySha256) continue;
    }
    const webUrl = manifest.native?.web?.url ?? '';
    if (webUrl !== (locked.webUrl ?? '')) continue;
    const capabilities = Array.isArray(manifest.capabilities) ? manifest.capabilities.filter((c): c is string => typeof c === 'string') : [];
    out.push({
      id: manifest.id,
      runtime: manifest.runtime,
      version: manifest.version ?? '',
      capabilities,
      desktop: manifest.native?.desktop?.appName && manifest.native.desktop.processName && manifest.native.desktop.bundleId
        ? {
            appName: manifest.native.desktop.appName,
            processName: manifest.native.desktop.processName,
            bundleId: manifest.native.desktop.bundleId,
            ...(manifest.native.desktop.supportsOpenCwd === true ? {supportsOpenCwd: true} : {}),
          }
        : null,
      terminal: manifest.native?.terminal?.command ?? null,
      web: webUrl ? { url: webUrl } : null,
      ui: {
        displayName: manifest.displayName ?? manifest.id,
        aliases: Array.isArray(manifest.ui?.aliases) ? manifest.ui.aliases.filter((a): a is string => typeof a === 'string') : [],
        color: manifest.ui?.color ?? '',
        mark: manifest.ui?.mark ?? '',
        iconDataUrl: readIconDataUrl(dir, manifest.ui?.icon),
        iconDarkDataUrl: readIconDataUrl(dir, manifest.ui?.iconDark),
        defaultTerminal: manifest.ui?.defaultTerminal ?? '',
      },
    });
  }
  out.sort((a, b) => {
    const ao = lock.get(a.id)?.order ?? 0;
    const bo = lock.get(b.id)?.order ?? 0;
    return ao === bo ? a.id.localeCompare(b.id) : ao - bo;
  });
  return out;
}

/** 允许打开的网页域名：内置白名单 + 已锁存插件 native.web.url 的 host。 */
export function pluginWebHosts(plugins: PluginMeta[]): Set<string> {
  const hosts = new Set<string>();
  for (const plugin of plugins) {
    if (!plugin.web?.url) continue;
    try {
      const url = new URL(plugin.web.url);
      if (url.protocol !== 'https:') continue;
      if (url.hostname) hosts.add(url.hostname.toLowerCase());
    } catch { /* 忽略非法 URL */ }
  }
  return hosts;
}

/** 桌面应用映射：插件 native.desktop 按 runtime 索引。 */
export function pluginDesktopApps(plugins: PluginMeta[]): Record<string, PluginDesktopSpec> {
  const out: Record<string, PluginDesktopSpec> = {};
  for (const plugin of plugins) {
    if (plugin.desktop) out[plugin.runtime] = plugin.desktop;
  }
  return out;
}
