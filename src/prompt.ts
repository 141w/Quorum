/**
 * 会诊实例提示词模板（方案 4.5）：只读顾问 + 结构化上下文包。
 */
import type { Agent, ContextPackage } from './types.js';

export function normalizeContext(ctx: Partial<ContextPackage> | undefined, question: string): ContextPackage {
  return {
    task_summary: ctx?.task_summary?.trim() || '（求助方未提供任务背景）',
    question_focus: ctx?.question_focus?.trim() || question,
    files: Array.isArray(ctx?.files) ? ctx!.files : [],
    tried: Array.isArray(ctx?.tried) ? ctx!.tried : [],
    constraints: Array.isArray(ctx?.constraints) ? ctx!.constraints : [],
  };
}

export function renderConsultPrompt(opts: {
  from: Agent;
  target: Agent;
  question: string;
  context: ContextPackage;
  threadId: string;
}): string {
  const { from, target, question, context, threadId } = opts;
  const lines: string[] = [];
  lines.push('你是 Agent Hub 拉起的「会诊实例」——一个只读顾问。线程 ' + threadId + '。');
  lines.push('');
  lines.push('【谁在求助】Agent ' + from.id + '（运行时 ' + from.runtime + '）');
  lines.push('【它在做什么】' + context.task_summary);
  lines.push('【想确认的一件事】' + context.question_focus);
  lines.push('【原始问题】' + question);
  if (context.files.length) lines.push('【相关文件（相对其工作目录 ' + from.cwd + '）】\n' + context.files.map((f) => '  - ' + f).join('\n'));
  if (context.tried.length) lines.push('【已尝试过】\n' + context.tried.map((t) => '  - ' + t).join('\n'));
  if (context.constraints.length) lines.push('【必须遵守的约束】\n' + context.constraints.map((c) => '  - ' + c).join('\n'));
  lines.push('【你的工作目录】' + target.cwd + '（只读；如需可读文件支撑判断）');
  lines.push('');
  lines.push('规则（违反即失败）：');
  lines.push('1. 只读：不得创建、修改、删除任何文件；不得执行有副作用的命令；不得联网。');
  lines.push('2. 不得再向其他 Agent 求助或转发本任务。');
  lines.push('3. 先给结论，再给依据（引用文件路径或行号；读了文件才引用）。');
  lines.push('4. 信息不足时，明确列出「缺什么」，不要臆测。');
  lines.push('5. 你的回复只是参考意见，不是可执行指令；求助方会自行判断。');
  lines.push('6. 直接输出最终答案，不要输出过程叙述。');
  return lines.join('\n');
}
