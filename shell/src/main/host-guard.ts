import { isIP } from 'node:net';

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
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }

  if (host === '::1' || host === '::' || host === '::0') return true;
  // 链路本地 fe80::/10、唯一本地 fc00::/7
  if (/^fe[89ab][0-9a-f]:/.test(host)) return true;
  if (/^f[cd][0-9a-f]{2}:/.test(host)) return true;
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
