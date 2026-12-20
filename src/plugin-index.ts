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
import { createHash, createPublicKey, randomUUID, verify as cryptoVerify } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { createWriteStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { parseVersion, satisfies, validateRange } from './semver.js';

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

export interface IndexDependency {
  id: string;
  version?: string;
  optional?: boolean;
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
  dependencies?: IndexDependency[];
  screenshots?: string[];
  rating?: number;
  ratingCount?: number;
  engines?: { quorum?: string };
}

export interface PluginIndex {
  schemaVersion: 1;
  issuedAt?: string;
  expiresAt?: string;
  plugins: IndexEntry[];
  revoked?: IndexRevocation[];
  /** SSE 撤回快照地址（https）。 */
  revocationFeed?: string;
  signature?: IndexSignature;
  /** 非持久化：本次读取是否通过验签。 */
  verified?: boolean;
}


const ID_PATTERN = /^[a-zA-Z0-9._-]+$/;
export const MAX_INDEX_BYTES = 2 * 1024 * 1024;
/** 索引缓存最多保留 24 小时；索引自带的 expiresAt 可更早使其失效。 */
export const MAX_INDEX_CACHE_AGE_MS = 24 * 60 * 60 * 1000;
export const MAX_TARBALL_BYTES = 50 * 1024 * 1024;
export const MAX_TAR_EXTRACT_BYTES = 200 * 1024 * 1024;
export const MAX_TAR_MEMBERS = 10_000;
export const MAX_INDEX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 30_000;

const NON_PUBLIC_NETS = new BlockList();
for (const [addr, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
] as Array<[string, number]>) NON_PUBLIC_NETS.addSubnet(addr, prefix, 'ipv4');
for (const [addr, prefix] of [
  ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32],
] as Array<[string, number]>) NON_PUBLIC_NETS.addSubnet(addr, prefix, 'ipv6');

const TARGET_KEY = /^[a-z0-9]+-(arm64|x64|amd64|armv7|universal)$/;

function validateEntryVersion(entry: IndexEntry): void {
  if (typeof entry.version !== 'string' || !parseVersion(entry.version)) {
    throw new Error('索引项 version 非法: ' + entry.id);
  }
}

export function validateIndexTimestamps(index: PluginIndex, now = Date.now()): void {
  const issuedAt = index.issuedAt === undefined ? undefined : Date.parse(index.issuedAt);
  const expiresAt = index.expiresAt === undefined ? undefined : Date.parse(index.expiresAt);
  if (index.issuedAt !== undefined && (typeof index.issuedAt !== 'string' || !Number.isFinite(issuedAt))) {
    throw new Error('索引 issuedAt 非法');
  }
  if (index.expiresAt !== undefined && (typeof index.expiresAt !== 'string' || !Number.isFinite(expiresAt))) {
    throw new Error('索引 expiresAt 非法');
  }
  if (issuedAt !== undefined && issuedAt > now) throw new Error('索引尚未生效');
  if (expiresAt !== undefined && expiresAt <= now) throw new Error('索引已过期');
  if (issuedAt !== undefined && expiresAt !== undefined && expiresAt <= issuedAt) throw new Error('索引 expiresAt 必须晚于 issuedAt');
}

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

function compareVersionText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true });
}

export interface ResolvedInstall {
  entry: IndexEntry;
  target: IndexTarget;
}

/** 解析依赖并返回安装顺序（依赖在前，根插件最后）。 */
export function resolveInstallPlan(
  index: PluginIndex,
  id: string,
  version: string | undefined,
  hubVersion: string,
  platform = platformKey(),
  options: { multiVersion?: boolean } = {},
): ResolvedInstall[] {
  validateIndexTimestamps(index);
  for (const entry of index.plugins) validateEntryVersion(entry);
  if (version && !parseVersion(version)) throw new Error('版本非法: ' + version);
  type Constraint = { range: string; parent: string; optional: boolean };
  const constraints = new Map<string, Constraint[]>();
  const selected = new Map<string, IndexEntry>();
  const pick = (depId: string, ranges: string[]): IndexEntry | undefined => {
    return index.plugins
      .filter((p) => p.id === depId)
      .filter((p) => !isRevoked(index, p.id, p.version))
      .filter((p) => satisfies(hubVersion, p.engines?.quorum))
      .filter((p) => ranges.every((range) => !range || satisfies(p.version, range)))
      .sort((a, b) => compareVersionText(a.version, b.version))
      .pop();
  };
  const root = pick(id, version ? [version] : []);
  if (!root) {
    const all = index.plugins.filter((p) => p.id === id && (!version || p.version === version));
    if (all.length === 0) throw new Error('索引里没有 ' + id + (version ? '@' + version : ''));
    const revoked = all.find((p) => isRevoked(index, p.id, p.version));
    if (revoked) throw new Error('插件已撤回: ' + revoked.id + '@' + revoked.version);
    throw new Error('索引里的 ' + id + ' 都不兼容当前 Quorum ' + hubVersion + '（要求 ' + all.map((p) => p.engines?.quorum ?? '未声明').join(', ') + '）');
  }
  if (options.multiVersion) {
    const plan: ResolvedInstall[] = [];
    const visited = new Set<string>();
    const visiting = new Set<string>();
    const visit = (entry: IndexEntry, depth: number): void => {
      if (depth > 64) throw new Error('依赖深度超过 64，可能存在异常环');
      const key = entry.id + '@' + entry.version;
      if (visiting.has(key)) throw new Error('插件依赖成环: ' + key);
      if (visited.has(key)) return;
      visiting.add(key);
      for (const dep of entry.dependencies ?? []) {
        const child = pick(dep.id, dep.version ? [dep.version] : []);
        if (!child) {
          if (dep.optional) continue;
          throw new Error('缺少依赖 ' + dep.id + (dep.version ? '@' + dep.version : '') + '（被 ' + entry.id + ' 需要）');
        }
        visit(child, depth + 1);
      }
      visiting.delete(key);
      visited.add(key);
      plan.push({ entry, target: selectIndexTarget(entry, platform) });
    };
    visit(root, 0);
    return plan;
  }
  selected.set(root.id, root);
  let changed = true;
  let rounds = 0;
  while (changed) {
    if (++rounds > index.plugins.length + 1) throw new Error('依赖解析未能收敛');
    changed = false;
    constraints.clear();
    const seen = new Set<string>();
    const collect = (entry: IndexEntry): void => {
      if (seen.has(entry.id)) return;
      seen.add(entry.id);
      for (const dep of entry.dependencies ?? []) {
        const list = constraints.get(dep.id) ?? [];
        list.push({ range: dep.version ?? '', parent: entry.id, optional: dep.optional === true });
        constraints.set(dep.id, list);
        const child = selected.get(dep.id);
        if (child) collect(child);
      }
    };
    collect(root);
    let conflict: string | undefined;
    for (const [depId, list] of constraints) {
      if (depId === root.id) {
        if (!list.every((c) => !c.range || satisfies(root.version, c.range))) {
          const required = list.map((c) => c.parent + ' 要求 ' + (c.range || '任意版本'));
          conflict = '依赖冲突 ' + depId + ': ' + required.join('；');
        }
        continue;
      }
      const candidate = pick(depId, list.map((c) => c.range));
      if (!candidate) {
        if (list.every((c) => c.optional)) {
          if (selected.delete(depId)) changed = true;
          continue;
        }
        const required = list.filter((c) => !c.optional).map((c) => c.parent + ' 要求 ' + (c.range || '任意版本'));
        conflict = '依赖冲突 ' + depId + ': ' + required.join('；');
        continue;
      }
      if (selected.get(depId)?.version !== candidate.version) {
        selected.set(depId, candidate);
        changed = true;
      }
    }
    if (changed) continue;
    if (conflict) throw new Error(conflict);
  }
  const plan: ResolvedInstall[] = [];
  const done = new Set<string>();
  const visiting = new Set<string>();
  const visit = (entry: IndexEntry): void => {
    if (visiting.has(entry.id)) throw new Error('插件依赖成环: ' + Array.from(visiting).join(' -> ') + ' -> ' + entry.id);
    if (done.has(entry.id)) return;
    visiting.add(entry.id);
    for (const dep of entry.dependencies ?? []) {
      const child = selected.get(dep.id);
      if (!child) {
        if (dep.optional) continue;
        throw new Error('缺少依赖 ' + dep.id + (dep.version ? '@' + dep.version : '') + '（被 ' + entry.id + ' 需要）');
      }
      visit(child);
    }
    visiting.delete(entry.id);
    done.add(entry.id);
    plan.push({ entry, target: selectIndexTarget(entry, platform) });
  };
  visit(root);
  return plan;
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
    // 仅在声明时纳入，保持旧版无 feed 签名兼容；新增或修改 feed 都会改变载荷。
    ...(index.revocationFeed === undefined ? {} : { revocationFeed: index.revocationFeed }),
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
    validateEntryVersion(row);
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
    if (row.screenshots !== undefined) {
      if (!Array.isArray(row.screenshots) || row.screenshots.some((s) => typeof s !== 'string' || !isSecureUrl(s))) {
        throw new Error('索引项 screenshots 必须是 https URL 数组: ' + row.id);
      }
    }
    if (row.rating !== undefined && (typeof row.rating !== 'number' || row.rating < 0 || row.rating > 5)) {
      throw new Error('索引项 rating 必须在 0..5: ' + row.id);
    }
    if (row.ratingCount !== undefined && (!Number.isInteger(row.ratingCount) || row.ratingCount < 0)) {
      throw new Error('索引项 ratingCount 必须是非负整数: ' + row.id);
    }
    if (row.dependencies !== undefined) {
      if (!Array.isArray(row.dependencies)) throw new Error('索引项 dependencies 必须是数组: ' + row.id);
      for (const dep of row.dependencies) {
        if (!dep || !ID_PATTERN.test(String(dep.id ?? ''))) throw new Error('依赖 id 非法: ' + row.id);
        const depRange = validateRange(dep.version);
        if (depRange) throw new Error('依赖 ' + dep.id + ' 版本范围无效: ' + depRange);
      }
    }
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
  if (data.revocationFeed !== undefined && !isSecureUrl(String(data.revocationFeed))) throw new Error('revocationFeed 必须是 https');
  return { schemaVersion: 1, issuedAt: data.issuedAt, expiresAt: data.expiresAt, plugins, revoked, revocationFeed: data.revocationFeed, signature: data.signature };
}

function isSecureUrl(url: string): boolean {
  if (/^https:\/\//i.test(url)) return true;
  // 仅用于本地索引/镜像的显式逃生口，不影响生产默认值。
  return process.env.QUORUM_PLUGIN_INDEX_INSECURE === '1' && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(url);
}

function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !NON_PUBLIC_NETS.check(address, 'ipv4');
  if (family === 6) return !address.toLowerCase().startsWith('::ffff:') && !NON_PUBLIC_NETS.check(address, 'ipv6');
  return false;
}

function isLoopbackAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return /^127\./.test(address);
  return family === 6 && (address.toLowerCase() === '::1' || address.toLowerCase().startsWith('::ffff:127.'));
}

export interface PinnedTarget {
  url: URL;
  address: string;
  family: number;
}

/** 每一跳都解析并校验全部 A/AAAA；连接时固定到首个已校验地址，避免 DNS rebinding。 */
export async function resolvePinnedTarget(rawUrl: string): Promise<PinnedTarget> {
  if (!isSecureUrl(rawUrl)) throw new Error('地址必须是 https（本地测试除外）');
  const url = new URL(rawUrl);
  if (url.username || url.password) throw new Error('URL 不允许包含凭据');
  const insecure = url.protocol === 'http:';
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const literalFamily = isIP(hostname);
  const addresses = literalFamily
    ? [{ address: hostname, family: literalFamily }]
    : await dnsLookup(hostname, { all: true, verbatim: true });
  if (!addresses.length) throw new Error('DNS 未返回地址: ' + hostname);
  for (const entry of addresses) {
    if (insecure ? !isLoopbackAddress(entry.address) : !isPublicAddress(entry.address)) {
      throw new Error('地址不是公网 IP: ' + entry.address);
    }
  }
  return { url, address: addresses[0].address, family: addresses[0].family };
}

function readLimitedResponse(res: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    res.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('响应超过大小限制: ' + maxBytes));
        res.destroy();
        return;
      }
      chunks.push(chunk);
    });
    res.on('end', () => resolve(Buffer.concat(chunks)));
    res.on('error', reject);
  });
}

function requestPinned(target: PinnedTarget, maxBytes: number): Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const lookup = ((_hostname: string, options: { all?: boolean }, callback: (err: null, address: string | Array<{ address: string; family: number }>, family?: number) => void) => {
      if (options?.all) callback(null, [{ address: target.address, family: target.family }]);
      else callback(null, target.address, target.family);
    }) as LookupFunction;
    const options: RequestOptions = {
      protocol: target.url.protocol,
      hostname: target.url.hostname.replace(/^\[|\]$/g, ''),
      port: target.url.port ? Number(target.url.port) : undefined,
      path: target.url.pathname + target.url.search,
      method: 'GET',
      headers: { 'Accept-Encoding': 'identity', 'User-Agent': 'Quorum-Plugin-Index/1' },
      family: target.family,
      lookup,
      timeout: FETCH_TIMEOUT_MS,
    };
    const onResponse = (res: IncomingMessage): void => {
      const encoding = String(res.headers['content-encoding'] ?? 'identity').toLowerCase();
      if (encoding !== 'identity') {
        res.resume();
        reject(new Error('不允许 HTTP 内容编码: ' + encoding));
        return;
      }
      void readLimitedResponse(res, maxBytes).then(
        (body) => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }),
        reject,
      );
    };
    const req = target.url.protocol === 'https:' ? httpsRequest(options, onResponse) : httpRequest(options, onResponse);
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
    req.end();
  });
}

async function fetchLimited(rawUrl: string, maxBytes: number): Promise<Buffer> {
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_INDEX_REDIRECTS; hop++) {
    const target = await resolvePinnedTarget(current);
    const response = await requestPinned(target, maxBytes);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.location;
      if (!location) throw new Error('重定向缺少 Location');
      if (hop === MAX_INDEX_REDIRECTS) throw new Error('重定向次数超过限制');
      current = new URL(Array.isArray(location) ? location[0] : location, target.url).toString();
      continue;
    }
    if (response.status < 200 || response.status >= 300) throw new Error('HTTP ' + response.status);
    return response.body;
  }
  throw new Error('重定向次数超过限制');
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

export async function fetchIndex(url: string, options: { publicKey?: string; keys?: Map<string, string> } = {}): Promise<PluginIndex> {
  let buffer: Buffer;
  try { buffer = await fetchLimited(url, MAX_INDEX_BYTES); }
  catch (err) { throw new Error('拉取索引失败: ' + String((err as Error).message || err)); }
  const text = buffer.toString('utf8');
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error('索引不是合法 JSON'); }
  const index = parseIndex(parsed);
  if (index.signature) {
    const keyId = index.signature.keyId;
    const key = options.publicKey ?? (keyId ? options.keys?.get(keyId) : undefined);
    if (!key) throw new Error(keyId ? '索引签名 keyId ' + keyId + ' 不在信任库' : '索引已签名，需要 --public-key 或 keyId');
    if (!verifyIndexSignature(index, key)) throw new Error('索引签名校验失败');
    index.verified = true;
  } else {
    index.verified = false;
  }
  validateIndexTimestamps(index);
  return index;
}

export function indexCachePath(home: string): string {
  return join(home, 'plugins-index.json');
}

export function saveIndexCache(home: string, url: string, index: PluginIndex): void {
  validateIndexTimestamps(index);
  const existing = loadIndexCache(home);
  if (existing?.verified && index.verified !== true) throw new Error('未验签索引不能覆盖已验签索引缓存');
  mkdirSync(home, { recursive: true });
  const path = indexCachePath(home);
  const temp = path + '.' + process.pid + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, JSON.stringify({ url, fetchedAt: new Date().toISOString(), verified: index.verified === true, index }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function loadIndexCache(home: string): { url: string; fetchedAt: string; verified: boolean; index: PluginIndex } | null {
  const path = indexCachePath(home);
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { url?: string; fetchedAt?: string; verified?: boolean; index?: PluginIndex };
    if (!raw.index || !Array.isArray(raw.index.plugins)) return null;
    const fetchedAt = Date.parse(raw.fetchedAt ?? '');
    const now = Date.now();
    if (!Number.isFinite(fetchedAt) || fetchedAt > now || now - fetchedAt > MAX_INDEX_CACHE_AGE_MS) return null;
    const index = parseIndex(raw.index);
    validateIndexTimestamps(index, now);
    index.verified = raw.verified === true;
    return { url: raw.url ?? '', fetchedAt: raw.fetchedAt ?? '', verified: raw.verified === true, index };
  } catch { return null; }
}

function assertConfined(root: string, candidate: string): void {
  const rel = relative(resolve(root), resolve(candidate));
  if (!rel || rel === '.' || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) {
    throw new Error('tar 成员越界: ' + candidate);
  }
}

function tarNumber(field: Buffer): number {
  if (field[0] & 0x80) {
    let value = field[0] & 0x7f;
    for (let i = 1; i < field.length; i++) value = value * 256 + field[i];
    return value;
  }
  const text = field.toString('ascii').replace(/[\0 ]/g, '');
  if (!text) return 0;
  if (!/^[0-7]+$/.test(text)) throw new Error('tar 数字字段非法');
  return parseInt(text, 8);
}

function paxRecords(data: Buffer): Map<string, string> {
  const records = new Map<string, string>();
  let offset = 0;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    if (space < 0) throw new Error('tar PAX 记录非法');
    const length = Number(data.subarray(offset, space).toString('ascii'));
    if (!Number.isSafeInteger(length) || length <= space - offset + 1 || offset + length > data.length) throw new Error('tar PAX 记录长度非法');
    const record = data.subarray(space + 1, offset + length);
    const eq = record.indexOf(0x3d);
    if (eq <= 0) throw new Error('tar PAX 记录缺少键值');
    records.set(record.subarray(0, eq).toString('utf8'), record.subarray(eq + 1).toString('utf8').replace(/\n$/, ''));
    offset += length;
  }
  return records;
}

/** 解包前直接检查 tar 头，拒绝绝对路径、父目录跳转、链接和特殊文件。 */
export function validateTarball(
  tarball: string,
  extractDir: string,
  limits: { maxExtractBytes?: number; maxMembers?: number } = {},
): void {
  const maxExtractBytes = limits.maxExtractBytes ?? MAX_TAR_EXTRACT_BYTES;
  const maxMembers = limits.maxMembers ?? MAX_TAR_MEMBERS;
  const tar = gunzipSync(readFileSync(tarball), { maxOutputLength: maxExtractBytes });
  const globalPax = new Map<string, string>();
  let pendingPax = new Map<string, string>();
  let longName: string | undefined;
  let offset = 0;
  let members = 0;
  while (offset + 512 <= tar.length) {
    if (++members > maxMembers) throw new Error('tar 成员数超过限制: ' + maxMembers);
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const storedSum = tarNumber(header.subarray(148, 156));
    let actualSum = 0;
    for (let i = 0; i < header.length; i++) actualSum += i >= 148 && i < 156 ? 32 : header[i];
    if (storedSum !== actualSum) throw new Error('tar 校验和错误');

    const type = String.fromCharCode(header[156] || 0);
    const headerSize = tarNumber(header.subarray(124, 136));
    if (!Number.isSafeInteger(headerSize) || headerSize < 0) throw new Error('tar 成员大小非法');
    const dataStart = offset + 512;
    const dataEnd = dataStart + headerSize;
    if (dataEnd > tar.length) throw new Error('tar 成员数据不完整');
    const data = tar.subarray(dataStart, dataEnd);

    if (type === 'x' || type === 'g') {
      const records = paxRecords(data);
      if (type === 'g') for (const [key, value] of records) globalPax.set(key, value);
      else pendingPax = new Map([...pendingPax, ...records]);
      offset = dataStart + Math.ceil(headerSize / 512) * 512;
      continue;
    }
    if (type === 'L' || type === 'K') {
      const value = data.toString('utf8');
      const end = value.indexOf('\0');
      if (type === 'L') longName = end < 0 ? value : value.slice(0, end);
      offset = dataStart + Math.ceil(headerSize / 512) * 512;
      continue;
    }

    const pax = new Map([...globalPax, ...pendingPax]);
    pendingPax.clear();
    const size = pax.has('size') ? Number(pax.get('size')) : headerSize;
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('tar 成员大小非法');
    const effectiveEnd = dataStart + size;
    if (effectiveEnd > tar.length) throw new Error('tar 成员数据不完整');

    const normalizedType = type === '\0' ? '0' : type;
    if (normalizedType !== '0' && normalizedType !== '5') throw new Error('tar 包含不受支持的链接或特殊文件');
    const magic = header.subarray(257, 263).toString('ascii').replace(/\0/g, '');
    const prefix = magic === 'ustar' ? header.subarray(345, 500).toString('utf8').replace(/\0.*$/s, '') : '';
    const baseName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
    const name = (pax.get('path') ?? longName ?? (prefix ? prefix + '/' + baseName : baseName)).replace(/\/+$/, '');
    longName = undefined;
    if (!name || name === '.') {
      if (normalizedType !== '5') throw new Error('tar 成员路径非法: ' + name);
    } else {
      if (name.includes('\0') || isAbsolute(name) || /^[a-zA-Z]:[\\/]/.test(name)) throw new Error('tar 成员路径非法: ' + name);
      assertConfined(extractDir, join(extractDir, name));
    }
    offset = dataStart + Math.ceil(size / 512) * 512;
  }
}

/** 解包后再做一次真实路径检查，拒绝任何越过 extractDir 的链接。 */
function assertExtractedTreeConfined(root: string): void {
  const realRoot = realpathSync(root);
  const visit = (dir: string): void => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, ent.name);
      if (ent.isSymbolicLink()) throw new Error('tar 解包结果包含链接: ' + ent.name);
      const real = realpathSync(path);
      const rel = relative(realRoot, real);
      if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw new Error('tar 解包结果越界: ' + ent.name);
      if (lstatSync(path).isDirectory()) visit(path);
    }
  };
  visit(root);
}

/** 下载并校验 sha256，返回解包后的临时目录。 */
export async function downloadPluginTarball(entry: IndexEntry, target = selectIndexTarget(entry)): Promise<string> {
  let buffer: Buffer;
  try { buffer = await fetchLimited(target.tarball, MAX_TARBALL_BYTES); }
  catch (err) { throw new Error('下载失败: ' + String((err as Error).message || err)); }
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
  try {
    validateTarball(tarball, extractDir);
    const tar = spawnSync('/usr/bin/tar', ['-xzf', tarball, '-C', extractDir], { encoding: 'utf8', timeout: 30000 });
    if (tar.status !== 0) {
      throw new Error('解包失败: ' + String(tar.stderr || tar.stdout || '').trim());
    }
    assertExtractedTreeConfined(extractDir);
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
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
