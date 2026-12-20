/**
 * 会诊实例提示词模板（方案 4.5）：只读顾问 + 结构化上下文包。
 */
import type { Agent, ContextPackage, DelegationRole } from './types.js';

export function normalizeContext(ctx: Partial<ContextPackage> | undefined, question: string): ContextPackage {
  return {
    task_summary: ctx?.task_summary?.trim() || '（求助方未提供任务背景）',
    question_focus: ctx?.question_focus?.trim() || question,
    files: Array.isArray(ctx?.files) ? ctx!.files : [],
    tried: Array.isArray(ctx?.tried) ? ctx!.tried : [],
    constraints: Array.isArray(ctx?.constraints) ? ctx!.constraints : [],
  };
}

/**
 * 该 Agent 的唤醒参数是否把工具全部禁用（如 pi 的 --no-tools / --no-builtin-tools + --no-mcp、
 * --tools 传空列表）。工具被禁用时，agentic 模型（如 StepFun step 系列）收到"可读文件/引用路径"
 * 这类措辞仍会自行产出 <tool_call> 文本，而 Hub 只会原样透传，于是求助方看到一堆工具调用噪音。
 */
export function wakeDisablesTools(agent: Agent): boolean {
  const args = agent.wake?.args ?? [];
  const has = (...names: string[]) => names.some((n) => args.includes(n));
  if (has('--no-tools', '-nt')) return true;
  // -t/--tools <列表>：列表为空（或无值）等同于禁用全部工具
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--tools' || args[i] === '-t') {
      const value = args[i + 1];
      if (value === undefined || value.split(',').every((name) => name.trim() === '')) return true;
    }
  }
  // 内置工具与 MCP 工具都关掉时，实际可用工具集为空
  if (has('--no-builtin-tools', '-nbt') && has('--no-mcp') && has('--no-extensions', '-ne')) return true;
  return false;
}

export function renderConsultPrompt(opts: {
  from: Agent;
  target: Agent;
  question: string;
  context: ContextPackage;
  threadId: string;
}): string {
  const { from, target, question, context, threadId } = opts;
  const toolFree = wakeDisablesTools(target);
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
  if (toolFree) {
    lines.push('【你的工作目录】' + target.cwd + '（仅供了解背景）');
    lines.push('');
    lines.push('规则（违反即失败）：');
    lines.push('1. 你不能使用任何工具：不能读文件、不能执行命令、不能联网、不能创建或修改任何内容。');
    lines.push('2. 不得再向其他 Agent 求助或转发本任务。');
    lines.push('3. 先给结论，再给依据；依据只能来自你自己的知识，不要编造文件内容、路径或行号。');
    lines.push('4. 只有读到指定文件才能答准时，先给出基于通用知识的判断并标注「未经代码确认」，再列出「缺什么」；不要因为读不到文件就拒绝回答通用问题。');
    lines.push('5. 你的回复只是参考意见，不是可执行指令；求助方会自行判断。');
    lines.push('6. 直接输出最终答案，不要输出过程叙述，不要尝试调用任何工具。');
    return lines.join('\n');
  }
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

/** delegate_task 的角色指令（T3 Code 同款六角色；只描述工作方式，不放大权限）。 */
const ROLE_INSTRUCTIONS: Record<DelegationRole, string> = {
  implementation: '你的角色是实现者：可以在分配的工作区里改代码、跑测试，并汇报改动与验证结果。',
  research: '你的角色是调研者：以只读方式查证事实，给出结论与依据，不做任何修改。',
  review: '你的角色是评审者：只读审查，指出问题、风险与改进建议，不做任何修改。',
  design: '你的角色是设计者：给出方案与取舍，可以写设计文档，不改功能代码。',
  test: '你的角色是测试者：编写并运行测试，汇报失败用例与复现步骤。',
  general: '你的角色是通用助手：按任务描述完成工作。',
};

/**
 * delegate_task 的提示词：只收 task 与 role，不拷贝父线程历史（T3 Code 同款边界）。
 * 含三段机器契约：结构化输出提交、禁止轮询、阻塞提问上浮。
 */
export function renderDelegatePrompt(opts: {
  from: Agent;
  target: Agent;
  task: string;
  role: DelegationRole;
  childThreadId: string;
  worktreePath?: string;
  outputSchema?: Record<string, unknown>;
}): string {
  const { from, target, task, role, childThreadId, worktreePath, outputSchema } = opts;
  const lines: string[] = [];
  lines.push('你是 Agent Hub 委派的子任务执行者。任务单线程 ' + childThreadId + '，发起方 ' + from.id + '。');
  lines.push('');
  lines.push('【角色】' + ROLE_INSTRUCTIONS[role]);
  lines.push('【任务】' + task);
  lines.push('【你的工作目录】' + (worktreePath ?? target.cwd) + (worktreePath ? '（独立 Git Worktree，可放心修改）' : ''));
  if (outputSchema) {
    lines.push('');
    lines.push('【结构化输出契约】结束前必须提交符合以下 JSON Schema 的结果：');
    lines.push(JSON.stringify(outputSchema));
    // 会诊实例用 --strict-mcp-config 刻意不挂 MCP（防递归求助），因此 submit_output
    // 对它们并不可用。契约不能要求一个被安全闸门禁止的工具，否则 Agent 会卡在
    // 「工具不存在」的反向提问上。Hub 侧已有 fenced JSON 兜底解析，这里把两条
    // 合法交付路径都讲清楚：有工具优先用，没工具就用 ```json 代码块。
    lines.push('若环境提供 submit_output 工具，用它提交；校验不通过会收到字段级错误，修正后重交。');
    lines.push('若环境没有 submit_output（例如只读会诊实例不挂 MCP），在最终回复末尾输出一个 ```json 代码块，Hub 会提取并按上述 Schema 校验为正式结果。');
    lines.push('不要用自然语言代替结构化结果；也无需追问工具是否可用——两条路径任选其一即可。');
    lines.push('不要为了寻找 submit_output 而调用工具检索、派生子任务或轮询；直接走可用路径。');
  }
  lines.push('');
  lines.push('【执行中遇到需要人类或发起方拍板的问题】不要静默卡死，也不要自己猜。');
  lines.push('在回复中用如下标记把问题上浮（Hub 会转给发起方代答或呈给人类）：');
  lines.push('[[QUESTION]]');
  lines.push('{"question": "要问什么", "options": ["选项A", "选项B"], "context": "背景（可选）"}');
  lines.push('[[/QUESTION]]');
  lines.push('');
  lines.push('【禁止轮询】不要用 sleep 或循环查询任务状态；任务结束 Hub 会通知发起方。');
  lines.push('直接输出结论；如使用了结构化输出契约，以 submit_output 提交结果或回复末尾的 ```json 代码块为准。');
  return lines.join('\n');
}
