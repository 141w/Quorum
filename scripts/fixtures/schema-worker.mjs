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
  process.stdout.write(FENCE + '\n' + JSON.stringify({ findings: [{ summary: '修好了', severity: 'high' }] }) + '\n' + String.fromCharCode(96, 96, 96));
} else {
  process.stdout.write(FENCE + '\n' + JSON.stringify({ findings: [{ severity: 'low' }], extra: 1 }) + '\n' + String.fromCharCode(96, 96, 96));
}
