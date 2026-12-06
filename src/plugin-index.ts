/**
 * 远程插件索引：拉取索引 JSON、校验 schema 与完整性哈希，安装前仍需用户信任。
 *
 * 索引格式：
 * {
 *   "schemaVersion": 1,
 *   "plugins": [
 *     { "id": "demo", "version": "0.1.0", "runtime": "demo",
 *       "displayName": "Demo", "description": "...",
 *       "tarball": "https://.../demo-0.1.0.tgz",
 *       "sha256": "<tarball sha256>", "engines": { "quorum": ">=0.2.0" } }
 *   ]
 * }
 */
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { validateRange } from './semver.js';

export interface IndexEntry {
  id: string;
  version: string;
  runtime: string;
  displayName?: string;
  description?: string;
  tarball: string;
  sha256: string;
  engines?: { quorum?: string };
}

export interface PluginIndex {
  schemaVersion: number;
  plugins: IndexEntry[];
}

const ID_PATTERN = /^[a-zA-Z0-9._-]+$/;
const MAX_INDEX_BYTES = 2 * 1024 * 1024;

export function parseIndex(raw: unknown): PluginIndex {
  const data = raw as Partial<PluginIndex>;
  if (!data || data.schemaVersion !== 1) throw new Error('索引 schemaVersion 必须为 1');
  if (!Array.isArray(data.plugins)) throw new Error('索引缺少 plugins 数组');
  const seen = new Set<string>();
  const plugins: IndexEntry[] = [];
  for (const entry of data.plugins) {
    if (!entry || typeof entry !== 'object') throw new Error('索引项不是对象');
    const row = entry as IndexEntry;
    if (!ID_PATTERN.test(String(row.id ?? ''))) throw new Error('索引项 id 非法: ' + String(row.id));
    const key = row.id + '@' + row.version;
    if (seen.has(key)) throw new Error('索引项重复: ' + key);
    seen.add(key);
    if (typeof row.tarball !== 'string' || !isSecureUrl(row.tarball)) throw new Error('索引项 tarball 必须是 https: ' + row.id);
    if (typeof row.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(row.sha256)) throw new Error('索引项 sha256 非法: ' + row.id);
    const rangeError = validateRange(row.engines?.quorum);
    if (rangeError) throw new Error('索引项 engines.quorum ' + rangeError + ': ' + row.id);
    plugins.push(row);
  }
  return { schemaVersion: 1, plugins };
}

function isSecureUrl(url: string): boolean {
  if (/^https:\/\//i.test(url)) return true;
  // 仅用于本地索引/镜像的显式逃生口，不影响生产默认值。
  return process.env.QUORUM_PLUGIN_INDEX_INSECURE === '1' && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(url);
}

export async function fetchIndex(url: string): Promise<PluginIndex> {
  if (!isSecureUrl(url)) throw new Error('索引地址必须是 https');
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error('拉取索引失败: HTTP ' + res.status);
  const text = await res.text();
  if (text.length > MAX_INDEX_BYTES) throw new Error('索引超过 2 MiB');
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error('索引不是合法 JSON'); }
  return parseIndex(parsed);
}

export function indexCachePath(home: string): string {
  return join(home, 'plugins-index.json');
}

export function saveIndexCache(home: string, url: string, index: PluginIndex): void {
  mkdirSync(home, { recursive: true });
  writeFileSync(indexCachePath(home), JSON.stringify({ url, fetchedAt: new Date().toISOString(), index }, null, 2) + '\n', { mode: 0o600 });
}

export function loadIndexCache(home: string): { url: string; fetchedAt: string; index: PluginIndex } | null {
  const path = indexCachePath(home);
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { url?: string; fetchedAt?: string; index?: PluginIndex };
    if (!raw.index || !Array.isArray(raw.index.plugins)) return null;
    return { url: raw.url ?? '', fetchedAt: raw.fetchedAt ?? '', index: raw.index };
  } catch { return null; }
}

/** 下载并校验 sha256，返回解包后的临时目录。 */
export async function downloadPluginTarball(entry: IndexEntry): Promise<string> {
  if (!isSecureUrl(entry.tarball)) throw new Error('tarball 必须是 https');
  const res = await fetch(entry.tarball, { redirect: 'follow' });
  if (!res.ok) throw new Error('下载失败: HTTP ' + res.status);
  const buffer = Buffer.from(await res.arrayBuffer());
  const digest = createHash('sha256').update(buffer).digest('hex');
  if (digest.toLowerCase() !== entry.sha256.toLowerCase()) {
    throw new Error('tarball sha256 不匹配: 期望 ' + entry.sha256 + '，实际 ' + digest);
  }
  const dir = join(tmpdir(), 'quorum-plugin-' + entry.id + '-' + Date.now());
  mkdirSync(dir, { recursive: true });
  const tarball = join(dir, 'plugin.tgz');
  await new Promise<void>((resolve, reject) => {
    const stream = createWriteStream(tarball);
    stream.on('finish', () => resolve());
    stream.on('error', reject);
    stream.end(buffer);
  });
  const extractDir = join(dir, 'extract');
  mkdirSync(extractDir, { recursive: true });
  const tar = spawnSync('/usr/bin/tar', ['-xzf', tarball, '-C', extractDir], { encoding: 'utf8', timeout: 30000 });
  if (tar.status !== 0) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error('解包失败: ' + String(tar.stderr || tar.stdout || '').trim());
  }
  rmSync(tarball, { force: true });
  return extractDir;
}

/** npm pack 产物通常带 package/ 前缀；找到真正含 plugin.json 的目录。 */
export function findManifestDir(root: string): string {
  const candidates = [root, join(root, 'package')];
  for (const dir of candidates) {
    if (existsSync(join(dir, 'plugin.json'))) return dir;
  }
  throw new Error('解包结果里找不到 plugin.json');
}
