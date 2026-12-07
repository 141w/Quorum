#!/usr/bin/env node
/** 唤醒输出解析：claude-json 的成功与失败两种形态都不能把原始 JSON 当正文。 */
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

console.log(failures === 0 ? '\n唤醒解析冒烟测试全部通过' : '\n有 ' + failures + ' 项失败');
process.exit(failures === 0 ? 0 : 1);
