#!/usr/bin/env node
/** 唤醒输出解析：claude-json 与默认 jsonl 都不能把原始 JSON 当正文。 */
import { parseOutput } from '../dist/waker.js';

let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (cond || !extra ? '' : ' — ' + extra));
  if (!cond) failures++;
}

const spec = { command: 'x', args: [], stdinPrompt: true, parse: 'claude-json' };

const ok = parseOutput(spec, JSON.stringify({ result: '收到。', is_error: false }));
check('成功输出取 result', ok === '收到。', ok);

const budget = parseOutput(spec, JSON.stringify({
  is_error: true,
  subtype: 'error_max_budget_usd',
  errors: ['Reached maximum budget ($0.5)'],
  total_cost_usd: 0.558599,
  num_turns: 18,
}));
check('预算耗尽给出可读原因', budget.startsWith('执行失败：') && budget.includes('Reached maximum budget'), budget);
check('失败输出不含原始 JSON 字段', !budget.includes('"is_error"') && !budget.includes('cache_read_input_tokens'), budget);

const noResult = parseOutput(spec, JSON.stringify({ is_error: true, subtype: 'error_during_execution' }));
check('无 result 的错误仍有可读文本', noResult.startsWith('执行失败：'), noResult);

const raw = parseOutput({ ...spec, parse: 'raw' }, 'plain text');
check('raw 模式原样返回', raw === 'plain text', raw);

const jsonl = { ...spec, parse: 'jsonl' };
const assistant = parseOutput(jsonl, [
  JSON.stringify({ type: 'thread.started', thread_id: 'thr_1' }),
  JSON.stringify({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '第一段' }, { type: 'text', text: '第二段' }] } } }),
].join('\n'));
check('jsonl 提取 DSH assistant 文本', assistant === '第一段\n第二段', assistant);

const responseItem = parseOutput(jsonl, JSON.stringify({ type: 'response_item', payload: { role: 'assistant', content: [{ type: 'output_text', text: '响应完成' }] } }));
check('jsonl 提取 response_item assistant 文本', responseItem === '响应完成', responseItem);

const final = parseOutput(jsonl, JSON.stringify({ type: 'result', result: '最终结论' }));
check('jsonl 保留显式 final/result 记录', final === '最终结论', final);

const unrecognized = parseOutput(jsonl, JSON.stringify({ type: 'mystery', value: 1 }));
check('jsonl 未识别记录报告失败', unrecognized.startsWith('执行失败：') && unrecognized.includes('mystery'), unrecognized);
const error = parseOutput(jsonl, JSON.stringify({ type: 'error', error: { message: 'provider exploded' } }));
check('jsonl 错误记录带出诊断', error.startsWith('执行失败：') && error.includes('provider exploded'), error);

console.log(failures === 0 ? '\n唤醒解析冒烟测试全部通过' : '\n有 ' + failures + ' 项失败');
process.exit(failures === 0 ? 0 : 1);
