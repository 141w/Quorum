/**
 * CLI Agent 启动脚本：写入 $AGENT_HUB_HOME/launchers，路径与参数一律按 POSIX 单引号转义。
 */
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ALLOWED_DESKTOP_DEEP_LINK = /^(codex:\/\/threads\/[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}|dsh:\/\/open)$/;

export interface TerminalLaunchSpec {
  cwd: string;
  command: string;
  args: string[];
  title?: string;
}

/** 单引号包裹整串，内部的单引号按 POSIX 规则拆分转义。 */
export function posixQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function isAllowedDesktopDeepLink(url: string): boolean {
  return ALLOWED_DESKTOP_DEEP_LINK.test(url);
}

/** 返回写入的 .command 绝对路径；重复调用会覆盖并强制恢复 0700。 */
export function writeLauncherScript(home: string, id: string, spec: TerminalLaunchSpec): string {
  const dir = join(home, 'launchers');
  const safeId = id.replace(/[^A-Za-z0-9._-]/g, '_') || 'session';
  const file = join(dir, `attach-${safeId}.command`);
  const title = spec.title?.replace(/[\r\n]+/g, ' ').trim();
  const command = [spec.command, ...spec.args].map((part) => posixQuote(part)).join(' ');
  const lines = [
    '#!/bin/sh',
    ...(title ? [`# ${title}`] : []),
    `cd ${posixQuote(spec.cwd)} || exit 1`,
    `exec ${command}`,
    '',
  ];
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(file, lines.join('\n'), { mode: 0o700 });
  chmodSync(file, 0o700);
  return file;
}
