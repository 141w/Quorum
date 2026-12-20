/**
 * PortableContextHandoff（NEXT_PLAN Phase 5，借鉴 T3 Code ContextHandoffServiceV2）。
 * 跨厂商换脑时不调大模型生成摘要：在 token 预算内**确定性**提取
 * 原始需求、最近问答对、关键命令结果与改动文件名，长条活动压缩到 240 字符，
 * 并附 <quorum-thread://thr_xxx> 引用；被省略的原文随时可用 thread_read 按游标取回。
 */
import type { Store } from './store.js';
import type { Message } from './types.js';
import { estimateTokens } from './util.js';

export interface HandoffExchange {
  q: string;
  a: string;
}

export interface HandoffPacket {
  threadId: string;
  /** 引用链接：接手的 Agent 凭它调 thread_read 取被省略的原文 */
  threadRef: string;
  requirement: string;
  exchanges: HandoffExchange[];
  keyResults: string[];
  files: string[];
  /** 没能进包的消息条数 */
  omitted: number;
  tokensEstimated: number;
}

const MAX_LINE = 240;
const MAX_Q = 400;
const MAX_A = 600;
const MAX_RESULTS = 8;

/** 关键结果行特征：退出码、错误、测试结论、文件:行号。 */
const RESULT_RE = /(exit code|exit=|error|failed|失败|错误|PASS|FAIL|passed|✓|✗|[\w.-]+\/[\w.-]+\.[A-Za-z]+:\d+|npm |pnpm |git )/i;
const FILE_RE = /(?:[A-Za-z0-9_.~-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z0-9]+/g;

function clampText(s: string, max: number): string {
  const oneLine = s.replace(/\s+/g, ' ').trim();
  return oneLine.length > max ? oneLine.slice(0, max) + '…' : oneLine;
}

export function buildHandoff(store: Store, threadId: string, budgetTokens = 16000): HandoffPacket {
  const messages = store.listMessages(threadId);
  const questions = messages.filter((m) => m.type === 'question');
  const answers = messages.filter((m) => m.type === 'answer');

  const requirement = questions.length ? clampText(questions[0].text, 500) : '';

  // 问答对：按时间顺序把 answer 归到它前面最近的未答复 question，每个 answer 只用一次。
  const pairs: Array<{ q: Message; a: Message | null }> = [];
  let latest: { q: Message; a: Message | null } | null = null;
  for (const message of messages) {
    if (message.type === 'question') {
      latest = { q: message, a: null };
      pairs.push(latest);
    } else if (message.type === 'answer' && latest && !latest.a) {
      latest.a = message;
    }
  }

  const budget = Number.isFinite(budgetTokens) ? Math.max(1, Math.floor(budgetTokens)) : 16000;
  const packet: HandoffPacket = {
    threadId,
    threadRef: '<quorum-thread://' + threadId + '>',
    requirement: '',
    exchanges: [],
    keyResults: [],
    files: [],
    omitted: messages.length,
    tokensEstimated: 0,
  };
  const fits = (): boolean => {
    packet.tokensEstimated = 0;
    packet.tokensEstimated = estimateTokens(JSON.stringify(packet));
    packet.tokensEstimated = estimateTokens(JSON.stringify(packet));
    return packet.tokensEstimated <= budget;
  };

  // 固定字段本身放不下时明确报错；其余字段按预算贪心保留，问答对允许为零。
  fits();
  if (packet.tokensEstimated > budget) throw new RangeError('handoff token budget too small');

  if (requirement) {
    packet.requirement = requirement;
    if (!fits()) {
      let low = 0;
      let high = requirement.length;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        packet.requirement = clampText(requirement, mid);
        if (fits()) low = mid;
        else high = mid - 1;
      }
      packet.requirement = low > 0 ? clampText(requirement, low) : '';
      fits();
    }
  }

  const keyResults: string[] = [];
  for (const m of answers) {
    for (const line of m.text.split('\n')) {
      const t = line.trim();
      if (!t || !RESULT_RE.test(t)) continue;
      keyResults.push(clampText(t, MAX_LINE));
      if (keyResults.length >= MAX_RESULTS) break;
    }
    if (keyResults.length >= MAX_RESULTS) break;
  }

  const files = new Set<string>();
  for (const m of messages) {
    if (m.context) for (const f of m.context.files) files.add(f);
    for (const match of m.text.matchAll(FILE_RE)) files.add(match[0]);
  }

  for (let i = pairs.length - 1; i >= 0; i--) {
    const pair = pairs[i];
    const exchange = { q: clampText(pair.q.text, MAX_Q), a: pair.a ? clampText(pair.a.text, MAX_A) : '（无答复）' };
    packet.exchanges.unshift(exchange);
    packet.omitted = Math.max(0, messages.length - packet.exchanges.length * 2);
    if (!fits()) {
      packet.exchanges.shift();
      packet.omitted = Math.max(0, messages.length - packet.exchanges.length * 2);
      fits();
    }
  }

  for (const result of keyResults.slice(0, MAX_RESULTS)) {
    packet.keyResults.push(result);
    if (!fits()) { packet.keyResults.pop(); fits(); }
  }
  for (const file of [...files].slice(0, 50)) {
    packet.files.push(file);
    if (!fits()) { packet.files.pop(); fits(); }
  }

  fits();
  if (packet.tokensEstimated > budget) throw new RangeError('handoff token budget too small');
  return packet;
}
