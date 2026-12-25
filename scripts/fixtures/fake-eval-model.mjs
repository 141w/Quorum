#!/usr/bin/env node
// 假模型：读取 stdin 的 prompt，按关键字返回工具名。用于验证 live 通路，不产生模型费用。
let input = '';
for await (const chunk of process.stdin) input += chunk;
// 只看用户请求本身，避免命中工具描述里的关键词。
const request = input.slice(input.lastIndexOf('用户请求：') + '用户请求：'.length);
const [tool, args] = request.includes('build-box') ? ['delegate_task', { to: 'build-box', task: '在 build-box 上修 bug', host: 'build-box', isolation: 'worktree' }]
  : request.includes('代答') ? ['pending_request', { task_id: 'task_123', action: 'respond', text: 'ok' }]
  : request.includes('继续上一次线程') ? ['ask_agent', { to: 'reviewer', question: request.trim(), thread_id: 'thr_123' }]
  : ['list_agents', {}];
process.stdout.write(JSON.stringify({ tool, arguments: args }) + '\n');
