import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const FENCE = String.fromCharCode(96, 96, 96) + 'json';
const counterPath = join(process.cwd(), '.turn-counter');
let n = 0;
try { n = Number(readFileSync(counterPath, 'utf8').trim()) || 0; } catch {}
n += 1;
writeFileSync(counterPath, String(n));
let input = '';
for await (const c of process.stdin) input += c;
if (n === 1) {
  // 真实模型常会先回显 schema 再给结果：兜底解析必须跳过这块样本，选后面合规的那块。
  const sample = FENCE + '\n' + JSON.stringify({ type: 'object', properties: { findings: { type: 'array' } } }) + '\n' + String.fromCharCode(96, 96, 96);
  const result = FENCE + '\n' + JSON.stringify({ findings: [{ summary: '修好了', severity: 'high' }] }) + '\n' + String.fromCharCode(96, 96, 96);
  process.stdout.write(sample + '\n' + result);
} else {
  process.stdout.write(FENCE + '\n' + JSON.stringify({ findings: [{ severity: 'low' }], extra: 1 }) + '\n' + String.fromCharCode(96, 96, 96));
}
