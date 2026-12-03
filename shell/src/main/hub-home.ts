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
