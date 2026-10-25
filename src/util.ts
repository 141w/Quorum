/**
 * 小工具：id 生成、token、估算。
 */
import { randomBytes } from 'node:crypto';

export function nowIso(): string {
  return new Date().toISOString();
}

let counter = 0;

/** 形如 thr_7f3a9c 的短 id，带单调后缀避免同毫秒冲突 */
export function shortId(prefix: string): string {
  counter = (counter + 1) % 0xffff;
  const rnd = randomBytes(4).toString('hex');
  return prefix + '_' + rnd + counter.toString(16).padStart(4, '0');
}

export function newToken(): string {
  return 'agtok_' + randomBytes(24).toString('hex');
}

/** 粗估 token 数（中英文混合按 ~2 字符 1 token 估） */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 2));
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 截断超长文本 */
export function clamp(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return text.slice(0, maxChars) + '\n…[截断，原长 ' + text.length + ' 字符]';
}
