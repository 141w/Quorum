/**
 * 多运行时 provider session id 提取与无头/交互续接参数构造。
 * 所有 id 必过安全正则，避免命令注入。
 */
import type { Agent } from './types.js';
import { canonicalRuntime, isSafeProviderSessionId } from './desktop-runtime.js';

function parseJsonLine(line: string): Record<string, unknown> | null {
  try { const obj = JSON.parse(line) as Record<string, unknown>; return obj && typeof obj === 'object' ? obj : null; }
  catch { return null; }
}

export function extractProviderSessionId(agent: Pick<Agent, 'runtime' | 'wake'>, rawStdout: string): string | null {
  const family = canonicalRuntime(agent.runtime);
  const lines = String(rawStdout || '').split('\n').map((x) => x.trim()).filter(Boolean);
  for (const line of lines) {
    const obj = parseJsonLine(line);
    if (!obj) continue;
    const candidates: unknown[] = [];
    if (family === 'dsh') {
      if (obj.type === 'session') candidates.push(obj.id, obj.sessionId);
    } else if (family === 'codex') {
      candidates.push(obj.thread_id, obj.session_id);
      if (obj.type === 'session_meta' && obj.payload && typeof obj.payload === 'object') candidates.push((obj.payload as Record<string, unknown>).id);
    } else if (family === 'claude' || family === 'qoder' || family === 'opencode') {
      candidates.push(obj.session_id, obj.sessionId, obj.sessionID);
    } else {
      candidates.push(obj.session_id, obj.sessionId, obj.sessionID, obj.thread_id);
    }
    for (const c of candidates) if (isSafeProviderSessionId(c)) return c;
  }
  return null;
}

export function buildHeadlessResumeArgs(agent: Pick<Agent, 'runtime' | 'wake'>, sessionId: string): string[] | null {
  if (!isSafeProviderSessionId(sessionId)) return null;
  const family = canonicalRuntime(agent.runtime);
  if (family === 'dsh') {
    const args = agent.wake.args.slice();
    const dash = args.lastIndexOf('-');
    const insertAt = dash >= 0 ? dash : args.length;
    args.splice(insertAt, 0, '--session-id', sessionId);
    return args;
  }
  if (family === 'claude') {
    const args = agent.wake.args.filter((a) => a !== '--resume' && !a.startsWith('session-'));
    return [...args, '--resume', sessionId];
  }
  if (family === 'codex') return ['exec', 'resume', '--json', '--full-auto', sessionId];
  if (family === 'opencode') return [...agent.wake.args.filter((a) => a !== '--session'), '--session', sessionId];
  return null;
}

export function buildInteractiveResumeSpec(
  agent: Pick<Agent, 'runtime' | 'wake'>,
  sessionId: string,
  cwd: string,
): { command: string; args: string[]; cwd: string } | null {
  if (!isSafeProviderSessionId(sessionId)) return null;
  const family = canonicalRuntime(agent.runtime);
  const wakeCommand = typeof agent.wake?.command === 'string' && agent.wake.command.trim() ? agent.wake.command.trim() : '';
  if (family === 'claude') return { command: wakeCommand || 'claude', args: ['--resume', sessionId], cwd };
  if (family === 'dsh') return { command: wakeCommand || 'dsh', args: ['--profile', 'tui', '--resume', sessionId], cwd };
  if (family === 'codex') return { command: wakeCommand || 'codex', args: ['resume', sessionId], cwd };
  return null;
}
