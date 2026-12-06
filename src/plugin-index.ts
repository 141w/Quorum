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
import { createHash, createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { validateRange } from './semver.js';

export interface IndexTarget {
  tarball: string;
  sha256: string;
}

export interface IndexRevocation {
  id: string;
  version?: string;
  reason?: string;
  at?: string;
}

export interface IndexSignature {
  algorithm: 'ed25519';
  keyId?: string;
  value: string;
}

export interface IndexEntry {
  id: string;
  version: string;
  runtime: string;
  displayName?: string;
  description?: string;
  /** 旧格式单包；与 targets 二选一。 */
  tarball?: string;
  sha256?: string;
  /** 多平台包：darwin-arm64 / darwin-x64 / linux-x64 ... */
  targets?: Record<string, IndexTarget>;
  engines?: { quorum?: string };
}

export interface PluginIndex {
  schemaVersion: 1;
  issuedAt?: string;
  expiresAt?: string;
  plugins: IndexEntry[];
  revoked?: IndexRevocation[];
  signature?: IndexSignature;
  /** 非持久化：本次读取是否通过验签。 */
  verified?: boolean;
}


const ID_PATTERN = /^[a-zA-Z0-9._-]+$/;
const MAX_INDEX_BYTES = 2 * 1024 * 1024;

const TARGET_KEY = /^[a-z0-9]+-(arm64|x64|amd64|armv7|universal)$/;

function validateTarget(target: IndexTarget, id: string, label: string): void {
  if (!target || typeof target.tarball !== 'string' || !isSecureUrl(target.tarball)) throw new Error('索引项 ' + label + ' 的 tarball 必须是 https: ' + id);
  if (typeof target.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(target.sha256)) throw new Error('索引项 ' + label + ' 的 sha256 非法: ' + id);
}

export function platformKey(): string {
  const arch = process.arch === 'x64' ? 'x64' : process.arch;
  return process.platform + '-' + arch;
}

/** 选当前平台包；没有 targets 时回退到旧 tarball/sha256。 */
export function selectIndexTarget(entry: IndexEntry, platform = platformKey()): IndexTarget {
  if (entry.targets && Object.keys(entry.targets).length > 0) {
    const target = entry.targets[platform];
    if (!target) throw new Error('插件 ' + entry.id + '@' + entry.version + ' 没有 ' + platform + ' 平台包');
    return target;
  }
  if (!entry.tarball || !entry.sha256) throw new Error('索引项缺少 tarball/sha256: ' + entry.id);
  return { tarball: entry.tarball, sha256: entry.sha256 };
}

export function isRevoked(index: PluginIndex, id: string, version?: string): IndexRevocation | undefined {
  return (index.revoked ?? []).find((r) => r.id === id && (!r.version || !version || r.version === version));
}

/** 签名覆盖的稳定载荷：固定键顺序，排除 signature 自身。 */
export function canonicalIndexPayload(index: PluginIndex): string {
  return JSON.stringify({
    schemaVersion: index.schemaVersion,
    issuedAt: index.issuedAt ?? null,
    expiresAt: index.expiresAt ?? null,
    plugins: index.plugins,
    revoked: index.revoked ?? [],
  });
}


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
    if (row.targets && typeof row.targets === 'object') {
      for (const [key, target] of Object.entries(row.targets)) {
        if (!TARGET_KEY.test(key)) throw new Error('索引项目标平台非法: ' + key);
        validateTarget(target, row.id, key);
      }
    } else {
      if (typeof row.tarball !== 'string' || !isSecureUrl(row.tarball)) throw new Error('索引项 tarball 必须是 https: ' + row.id);
      if (typeof row.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(row.sha256)) throw new Error('索引项 sha256 非法: ' + row.id);
    }
    if (!row.targets && !row.tarball) throw new Error('索引项缺少 tarball 或 targets: ' + row.id);
    const rangeError = validateRange(row.engines?.quorum);
    if (rangeError) throw new Error('索引项 engines.quorum ' + rangeError + ': ' + row.id);
    plugins.push(row);
  }
  const revoked = Array.isArray(data.revoked) ? data.revoked : [];
  for (const r of revoked) {
    if (!ID_PATTERN.test(String(r.id ?? ''))) throw new Error('撤回项 id 非法: ' + String(r.id));
  }
  if (data.signature !== undefined) {
    const sig = data.signature as IndexSignature;
    if (sig.algorithm !== 'ed25519' || typeof sig.value !== 'string' || sig.value.length < 32) throw new Error('索引 signature 非法');
  }
  return { schemaVersion: 1, issuedAt: data.issuedAt, expiresAt: data.expiresAt, plugins, revoked, signature: data.signature };
}

function isSecureUrl(url: string): boolean {
  if (/^https:\/\//i.test(url)) return true;
  // 仅用于本地索引/镜像的显式逃生口，不影响生产默认值。
  return process.env.QUORUM_PLUGIN_INDEX_INSECURE === '1' && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(url);
}

export function indexKeyFingerprint(publicKeyPem: string): string {
  try {
    const der = createPublicKey(publicKeyPem).export({ format: 'der', type: 'spki' });
    return createHash('sha256').update(der).digest('hex');
  } catch { return ''; }
}

/** Ed25519 验签；publicKey 可以是 PEM 或 base64 DER。 */
export function verifyIndexSignature(index: PluginIndex, publicKeyPem: string): boolean {
  if (!index.signature) return false;
  try {
    const key = publicKeyPem.includes('BEGIN PUBLIC KEY')
      ? createPublicKey(publicKeyPem)
      : createPublicKey({ key: Buffer.from(publicKeyPem, 'base64'), format: 'der', type: 'spki' });
    return cryptoVerify(null, Buffer.from(canonicalIndexPayload(index)), key, Buffer.from(index.signature.value, 'base64'));
  } catch { return false; }
}

export async function fetchIndex(url: string, options: { publicKey?: string } = {}): Promise<PluginIndex> {
  if (!isSecureUrl(url)) throw new Error('索引地址必须是 https');
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error('拉取索引失败: HTTP ' + res.status);
  const text = await res.text();
  if (text.length > MAX_INDEX_BYTES) throw new Error('索引超过 2 MiB');
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error('索引不是合法 JSON'); }
  const index = parseIndex(parsed);
  if (index.signature) {
    if (!options.publicKey) throw new Error('索引已签名，需要 --public-key <PEM/DER>');
    if (!verifyIndexSignature(index, options.publicKey)) throw new Error('索引签名校验失败');
    index.verified = true;
  } else {
    index.verified = false;
  }
  return index;
}

export function indexCachePath(home: string): string {
  return join(home, 'plugins-index.json');
}

export function saveIndexCache(home: string, url: string, index: PluginIndex): void {
  mkdirSync(home, { recursive: true });
  writeFileSync(indexCachePath(home), JSON.stringify({ url, fetchedAt: new Date().toISOString(), verified: index.verified === true, index }, null, 2) + '\n', { mode: 0o600 });
}

export function loadIndexCache(home: string): { url: string; fetchedAt: string; verified: boolean; index: PluginIndex } | null {
  const path = indexCachePath(home);
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { url?: string; fetchedAt?: string; verified?: boolean; index?: PluginIndex };
    if (!raw.index || !Array.isArray(raw.index.plugins)) return null;
    raw.index.verified = raw.verified === true;
    return { url: raw.url ?? '', fetchedAt: raw.fetchedAt ?? '', verified: raw.verified === true, index: raw.index };
  } catch { return null; }
}

/** 下载并校验 sha256，返回解包后的临时目录。 */
export async function downloadPluginTarball(entry: IndexEntry, target = selectIndexTarget(entry)): Promise<string> {
  if (!isSecureUrl(target.tarball)) throw new Error('tarball 必须是 https');
  const res = await fetch(target.tarball, { redirect: 'follow' });
  if (!res.ok) throw new Error('下载失败: HTTP ' + res.status);
  const buffer = Buffer.from(await res.arrayBuffer());
  const digest = createHash('sha256').update(buffer).digest('hex');
  if (digest.toLowerCase() !== target.sha256.toLowerCase()) {
    throw new Error('tarball sha256 不匹配: 期望 ' + target.sha256 + '，实际 ' + digest);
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
