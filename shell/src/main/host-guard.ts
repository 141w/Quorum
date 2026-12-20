import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';

const PUBLIC_HOST_TTL_MS = 1000;
const PUBLIC_HOST_CACHE_MAX = 128;
const publicHostCache = new Map<string, { expiresAt: number; addresses: LookupAddress[] }>();

/**
 * 主机黑白名单判定 —— 不依赖 Electron，纯 Node 可加载。
 *
 * 单独成模块的原因：ipc.ts（截图 SSRF 校验）也需要它，而 web-pane.ts
 * 顶层引用了 process.versions.chrome 等 Electron 专有信息；
 * 让 ipc.ts 值导入 web-pane 会让纯 Node 下的 smoke 直接崩。
 */

/** 去掉 URL hostname 上的 IPv6 方括号并小写：URL.hostname 会返回 [fe80::1]。 */
export function stripIpv6Brackets(host: string): string {
  // 尾随点要一并去掉：WHATWG URL 会保留 `localhost.` / `127.0.0.1.`，
  // 而这两个名字在解析时仍指向本机 —— 不去点就是 SSRF 绕过。
  return String(host || '').replace(/^\[|\]$/g, '').toLowerCase().replace(/\.+$/, '');
}

/** 环回 / 私网 / 链路本地 / 云元数据地址：一律禁止带凭据访问。 */
export function isBlockedHost(rawHost: string): boolean {
  let host = stripIpv6Brackets(rawHost);
  if (!host) return true;
  // URL/DNS 接受 127.1、整数 2130706433、八进制/十六进制 IPv4 等非标准表示。
  // 先让 WHATWG URL 规范化，再对 canonical hostname 做精确 IP 分类。
  try { host = new URL('http://' + (host.includes(':') ? '[' + host + ']' : host)).hostname; } catch { return true; }
  host = stripIpv6Brackets(host);
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  // 0.0.0.0 连的是本机（macOS/Linux），0 是它的简写。
  if (host === '0.0.0.0' || host === '0') return true;
  // 云厂商元数据
  if (host === 'metadata.google.internal') return true;

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    const c = Number(ipv4[3]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 192 && b === 88 && c === 99) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    if (a >= 224) return true;
    return false;
  }

  if (host === '::1' || host === '::' || host === '::0') return true;
  // 链路本地 fe80::/10、唯一本地 fc00::/7
  if (/^fe[89ab][0-9a-f]:/.test(host)) return true;
  if (/^f[cd][0-9a-f]{2}:/.test(host)) return true;
  if (/^ff[0-9a-f]{2}:/.test(host) || host.startsWith('2001:db8:')) return true;
  // IPv4-mapped IPv6：点分（::ffff:127.0.0.1）与 hex（::ffff:7f00:1）两种形态。
  if (host.startsWith('::ffff:')) {
    const mapped = host.slice('::ffff:'.length);
    if (/^\d{1,3}\./.test(mapped)) return isBlockedHost(mapped);
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (hex) {
      const hi = parseInt(hex[1]!, 16);
      const lo = parseInt(hex[2]!, 16);
      const toIpv4 = (n: number): string => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
      // hi/lo 各 16 位，拼成 32 位地址
      const v4 = (hi << 16 >>> 0) + lo;
      return isBlockedHost(toIpv4(v4 >>> 0));
    }
    return true;
  }
  return false;
}

/** 解析主机并校验全部 A/AAAA；任一私网/保留地址都拒绝整个主机。 */
export async function resolvePublicHost(rawHost: string): Promise<LookupAddress[]> {
  const host = stripIpv6Brackets(rawHost);
  if (isBlockedHost(host)) throw new Error('禁止访问内网或保留地址: ' + rawHost);

  const literalFamily = isIP(host);
  if (literalFamily) return [{ address: host, family: literalFamily }];

  const cached = publicHostCache.get(host);
  if (cached && cached.expiresAt > Date.now()) return cached.addresses.map((entry) => ({ ...entry }));
  if (cached) publicHostCache.delete(host);

  const addresses = await lookup(host, { all: true, verbatim: true });
  if (addresses.length === 0) throw new Error('DNS 未解析出地址: ' + rawHost);
  for (const entry of addresses) {
    if (!isIP(entry.address) || isBlockedHost(entry.address)) {
      throw new Error('DNS 解析到内网或保留地址: ' + rawHost + ' -> ' + entry.address);
    }
  }
  if (publicHostCache.size >= PUBLIC_HOST_CACHE_MAX) {
    const oldest = publicHostCache.keys().next().value;
    if (oldest) publicHostCache.delete(oldest);
  }
  publicHostCache.set(host, { expiresAt: Date.now() + PUBLIC_HOST_TTL_MS, addresses: addresses.map((entry) => ({ ...entry })) });
  return addresses;
}

/** 把已校验地址固定给连接层，避免校验后再次 DNS 解析造成 rebinding。 */
export function pinnedLookup(addresses: readonly LookupAddress[]): LookupFunction {
  const pinned = addresses.map((entry) => ({ address: entry.address, family: entry.family }));
  return (_hostname, options, callback) => {
    const family = typeof options.family === 'number' ? options.family : 0;
    const matches = family === 0 ? pinned : pinned.filter((entry) => entry.family === family);
    if (matches.length === 0) {
      callback(Object.assign(new Error('没有匹配的已校验地址'), { code: 'ENOTFOUND' }), '');
      return;
    }
    if (options.all) callback(null, matches);
    else callback(null, matches[0]!.address, matches[0]!.family);
  };
}
