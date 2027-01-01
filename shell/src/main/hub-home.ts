/**
 * Finder / Dock 启动的壳不继承 shell 的 AGENT_HUB_HOME。
 * 这里从已安装的 LaunchAgent plist 反查当前 home，避免自定义 home 时壳去读 ~/.agent-hub。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

function xmlDecode(v: string): string {
  return v.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/** 从 plist 文本里取 AGENT_HUB_HOME 的 <string> 值。 */
function plistValue(text: string, key: string): string | null {
  const m = new RegExp('<key>' + key + '</key>\\s*<string>([^<]*)</string>').exec(text);
  return m ? xmlDecode(m[1]) : null;
}

/** 从 ProgramArguments 数组里取 --home 后面的值。 */
function plistArgAfter(text: string, flag: string): string | null {
  const m = new RegExp('<string>' + flag + '</string>\\s*<string>([^<]*)</string>').exec(text);
  return m ? xmlDecode(m[1]) : null;
}

export function discoverHubHome(launchDir = join(homedir(), 'Library', 'LaunchAgents')): string | null {
  let names: string[] = [];
  try { names = readdirSync(launchDir); } catch { return null; }
  const files = names
    .filter((n) => /\.plist$/i.test(n) && /agenthub|agent-hub/i.test(n))
    .map((n) => join(launchDir, n))
    .sort((a, b) => { try { return statSync(b).mtimeMs - statSync(a).mtimeMs; } catch { return 0; } });
  for (const file of files) {
    let text = '';
    try { text = readFileSync(file, 'utf8'); } catch { continue; }
    const home = plistValue(text, 'AGENT_HUB_HOME') ?? plistArgAfter(text, '--home');
    // 只认真正有 hub.json 的目录：避免拿到已删除的旧 home。
    if (home && existsSync(join(home, 'hub.json'))) return home;
  }
  return null;
}

let cached: string | null = null;

export function resolveHubHome(): string {
  const env = process.env.AGENT_HUB_HOME?.trim();
  if (env) return env;
  if (cached) return cached;
  cached = discoverHubHome() ?? join(homedir(), '.agent-hub');
  return cached;
}


export interface HubEndpoint {
  home: string;
  host: string;
  port: number;
  baseUrl: string;
  hasEnvUrl: boolean;
  isLoopback: boolean;
  /** 同一次读取 hub.json 得到的 human token（空串表示缺失）；供 HubClient 复用，避免二次读盘。 */
  humanToken: string;
  /** hub.json 是否成功读取并解析。 */
  configFound: boolean;
}

export function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

function urlHost(host: string): string {
  const bare = host.trim().replace(/^\[|\]$/g, '');
  return bare.includes(':') ? '[' + bare + ']' : bare;
}

/** Hub 目标解析的唯一实现：hub.json 的 host/port + AGENT_HUB_URL 覆盖，供 HubClient 与 HubSupervisor 共用。 */
export function resolveHubEndpoint(): HubEndpoint {
  const home = resolveHubHome();
  let host = '127.0.0.1';
  let port = 7676;
  let humanToken = '';
  let configFound = false;
  try {
    const parsed = JSON.parse(readFileSync(join(home, 'hub.json'), 'utf8')) as unknown;
    // null / 数组 / 标量都不算可用配置，否则会把「读不到配置」误报成已找到。
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('hub.json 结构非法');
    const raw = parsed as {
      host?: unknown; port?: unknown; agents?: Array<{ id?: unknown; token?: unknown }>;
    };
    configFound = true;
    if (typeof raw.host === 'string' && raw.host.trim()) host = raw.host.trim();
    if (typeof raw.port === 'number' && Number.isInteger(raw.port) && raw.port > 0 && raw.port <= 65535) port = raw.port;
    // human token 与 host/port 出自同一次读盘：避免 HubClient 再读一遍时拿到不同代的文件。
    const human = Array.isArray(raw.agents) ? raw.agents.find((a) => a && a.id === 'human') : undefined;
    if (human && typeof human.token === 'string') humanToken = human.token;
  } catch { /* 干净机器尚无 hub.json */ }
  const envUrl = process.env.AGENT_HUB_URL?.trim();
  if (envUrl) {
    try {
      const parsed = new URL(envUrl);
      const h = (parsed.hostname || host).replace(/^\[|\]$/g, '');
      const fallbackPort = parsed.protocol === 'https:' ? 443 : 80;
      const p = parsed.port ? Number(parsed.port) : fallbackPort;
      return { home, host: h, port: p, baseUrl: envUrl.replace(/\/+$/, ''), hasEnvUrl: true, isLoopback: isLoopbackHost(h), humanToken, configFound };
    } catch {
      // 非法 AGENT_HUB_URL：baseUrl 是原始环境值，host/port 仍来自 hub.json，调用方不得据此拼地址。
      return { home, host, port, baseUrl: envUrl.replace(/\/+$/, ''), hasEnvUrl: true, isLoopback: false, humanToken, configFound };
    }
  }
  return { home, host, port, baseUrl: 'http://' + urlHost(host) + ':' + port, hasEnvUrl: false, isLoopback: isLoopbackHost(host), humanToken, configFound };
}
