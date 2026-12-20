/**
 * 多运行时 provider session id 提取与无头/交互续接参数构造。
 * 所有 id 必过安全正则，避免命令注入。
 */
import type { Agent } from './types.js';
import { canonicalRuntime, isSafeProviderSessionId, resolveBundledDesktopCli } from './desktop-runtime.js';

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
    for (const c of candidates) if (typeof c === 'string' && isSafeProviderSessionId(c)) return c;
  }
  return null;
}

export function buildHeadlessResumeArgs(agent: Pick<Agent, 'runtime' | 'wake'>, sessionId: string): string[] | null {
  if (!isSafeProviderSessionId(sessionId)) return null;
  const family = canonicalRuntime(agent.runtime);
  const rawArgs = Array.isArray(agent.wake?.args) ? agent.wake.args : [];
  if (family === 'dsh') {
    const args: string[] = [];
    for (let i = 0; i < rawArgs.length; i++) { if (rawArgs[i] === '--session-id') { i++; continue; } args.push(rawArgs[i]); }
    // Headless continuation no longer uses '-' stdin marker; prompt is injected by Waker/stdinPrompt flow.
    return [...args.filter((a) => a !== '-'), '--session-id', sessionId];
  }
  if (family === 'claude') {
    const args: string[] = [];
    const raw = agent.wake.args;
    for (let i = 0; i < rawArgs.length; i++) { const a = rawArgs[i]; if (a === '--resume') { i++; continue; } if (a.startsWith('session-')) continue; args.push(a); }
    return [...args, '--resume', sessionId];
  }
  if (family === 'codex') {
    const valueOptions = new Set(['-c', '--config', '--enable', '--disable', '--image', '-i', '--model', '-m', '--sandbox', '-s', '--profile', '-p', '--cd', '--color', '--output-schema', '--output-last-message']);
    const extra: string[] = [];
    for (let i = 0; i < rawArgs.length; i++) {
      const arg = rawArgs[i];
      if (valueOptions.has(arg)) {
        extra.push(arg);
        if (i + 1 < rawArgs.length) extra.push(rawArgs[++i]);
      } else if (arg.startsWith('-') && arg !== '--json') {
        extra.push(arg);
      }
    }
    return ['exec', 'resume', '--json', ...extra, sessionId];
  }
  if (family === 'opencode') {
    const args: string[] = [];
    for (let i = 0; i < rawArgs.length; i++) { if (rawArgs[i] === '--session') { i++; continue; } args.push(rawArgs[i]); }
    return [...args, '--session', sessionId];
  }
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
  if (family === 'dsh') {
    const command = wakeCommand && wakeCommand !== 'dsh' ? wakeCommand : (resolveBundledDesktopCli('dsh') || wakeCommand || 'dsh');
    return { command, args: ['--profile', 'tui', '--session-id', sessionId, '-'], cwd };
  }
  if (family === 'codex') return { command: wakeCommand || 'codex', args: ['resume', sessionId], cwd };
  return null;
}
