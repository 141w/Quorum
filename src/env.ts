/**
 * <AGENT_HUB_HOME>/env：给 serve / launchd 共用的环境变量文件。
 * 只做简单的 KEY=VALUE 解析（支持 export 前缀与成对引号），不做变量展开。
 * 已存在的进程环境优先，避免 service 覆盖用户显式设置。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface HomeEnvResult {
  path: string;
  loaded: string[];
  error?: string;
}

export function loadHomeEnv(home: string): HomeEnvResult {
  const path = join(home, 'env');
  if (!existsSync(path)) return { path, loaded: [] };
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    return { path, loaded: [], error: String(err) };
  }
  const loaded: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const key = m[1] as string;
    let value = m[2] ?? '';
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
      loaded.push(key);
    }
  }
  return { path, loaded };
}
