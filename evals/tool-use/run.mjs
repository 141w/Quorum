#!/usr/bin/env node
/**
 * Tool-use eval：
 *   默认（recorded）：读 cases.jsonl 里记录的模型输出，只验证计分器与用例，不调模型、不花钱。
 *   --live：把同一批 prompt 送进外部模型命令（stdin 进、stdout 出 JSON），真实计分。
 *
 * live 必须显式给命令，避免误触发模型费用：
 *   node evals/tool-use/run.mjs --live --cmd "dsh headless -"
 *   或设置 QUORUM_EVAL_CMD。
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const argv = process.argv.slice(2);
const live = argv.includes('--live');
const selfTest = argv.includes('--self-test');
const cmdIdx = argv.indexOf('--cmd');
const cmd = cmdIdx >= 0 ? argv[cmdIdx + 1] : process.env.QUORUM_EVAL_CMD;

if (live && !cmd) {
  console.error('--live 需要 --cmd "<命令>" 或环境变量 QUORUM_EVAL_CMD；拒绝在未指定模型命令时发起调用。');
  process.exit(2);
}

const cases = selfTest
  ? [{ id: 'self-test', prompt: 'x', expectedTool: 'ask_agent', recordedOutput: JSON.stringify({ tool: 'delegate_task' }) }]
  : readFileSync(join(here, 'cases.jsonl'), 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line, i) => {
        try { return JSON.parse(line); }
        catch (err) { throw new Error('cases.jsonl line ' + (i + 1) + ' invalid JSON: ' + err.message); }
      });

if (cases.length === 0) throw new Error('no eval cases');

let toolList = '';
if (live) {
  const dist = pathToFileURL(join(process.cwd(), 'dist') + '/');
  const { MCP_TOOLS } = await import(new URL('mcp-tools.js', dist));
  toolList = MCP_TOOLS.map((t) => '- ' + t.name + ': ' + t.description).join('\n');
}

function buildPrompt(c) {
  return [
    '你是 Quorum 的工具选择器。根据用户请求选择最合适的一个工具。',
    '只输出一行 JSON：{"tool":"<工具名>","arguments":{}}，不要解释。',
    '',
    '可用工具：',
    toolList,
    '',
    '用户请求：' + c.prompt,
  ].join('\n');
}

function extractJson(text) {
  const trimmed = String(text || '').trim();
  try { return JSON.parse(trimmed); } catch {}
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(trimmed.slice(start, end + 1)); } catch {}
  }
  return null;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function killTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    killer.on('error', () => child.kill('SIGKILL'));
    return;
  }
  try { process.kill(-child.pid, 'SIGKILL'); }
  catch { child.kill('SIGKILL'); }
}

function runModel(prompt) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, {
      shell: true,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    let settled = false;
    let timedOut = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, 120_000);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => finish(e));
    child.on('close', (code) => {
      if (timedOut) finish(new Error('模型命令超时'));
      else if (code !== 0) finish(new Error('模型命令退出码 ' + code + ': ' + err.slice(-300)));
      else finish(null, out);
    });
    child.stdin.on('error', (e) => { killTree(child); finish(e); });
    child.stdin.end(prompt);
  });
}

let failed = 0;
for (const c of cases) {
  if (!c || typeof c.id !== 'string' || typeof c.expectedTool !== 'string') {
    console.log('FAIL invalid-case');
    failed++;
    continue;
  }
  let output;
  if (live) {
    try { output = await runModel(buildPrompt(c)); }
    catch (err) { console.log('FAIL ' + c.id + ' — ' + err.message); failed++; continue; }
  } else {
    output = c.recordedOutput;
  }
  const parsed = extractJson(output);
  const ok = isObject(parsed)
    && typeof parsed.tool === 'string'
    && isObject(parsed.arguments)
    && parsed.tool === c.expectedTool;
  console.log((ok ? 'PASS ' : 'FAIL ') + c.id + (ok ? '' : ' — got ' + JSON.stringify(parsed && parsed.tool)));
  if (!ok) failed++;
}
console.log(live ? 'tool-use eval (live): ' + (cases.length - failed) + '/' + cases.length : 'tool-use eval (recorded)');
process.exit(failed ? 1 : 0);
