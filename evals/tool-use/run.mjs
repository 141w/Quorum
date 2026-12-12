#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const selfTest = process.argv.includes('--self-test');
const raw = selfTest
  ? [{ id: 'self-test', prompt: 'x', expectedTool: 'ask_agent', recordedOutput: JSON.stringify({ tool: 'delegate_task' }) }]
  : readFileSync(join(here, 'cases.jsonl'), 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line, i) => {
        try { return JSON.parse(line); }
        catch (err) { throw new Error('cases.jsonl line ' + (i + 1) + ' invalid JSON: ' + err.message); }
      });

if (raw.length === 0) throw new Error('no eval cases');
let failed = 0;
for (const c of raw) {
  if (!c || typeof c.id !== 'string' || typeof c.expectedTool !== 'string' || typeof c.recordedOutput !== 'string') {
    console.log('FAIL invalid-case');
    failed++;
    continue;
  }
  let out;
  try { out = JSON.parse(c.recordedOutput); } catch { out = null; }
  const ok = out && out.tool === c.expectedTool;
  console.log((ok ? 'PASS ' : 'FAIL ') + c.id);
  if (!ok) failed++;
}
process.exit(failed ? 1 : 0);
