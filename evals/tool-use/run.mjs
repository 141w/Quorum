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
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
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

const distDir = process.env.QUORUM_EVAL_DIST || join(repoRoot, 'dist');
if (!existsSync(join(distDir, 'mcp-tools.js'))) {
  throw new Error('找不到 dist/mcp-tools.js：先运行 npm run build，或设置 QUORUM_EVAL_DIST');
}
const { MCP_TOOLS } = await import(pathToFileURL(join(distDir, 'mcp-tools.js')).href);
const toolList = live ? MCP_TOOLS.map((t) => '- ' + t.name + ': ' + t.description).join('\n') : '';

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

function valueMatchesType(def, value) {
  if (!def || typeof def !== 'object') return true;
  if (def.type === 'string') return typeof value === 'string';
  if (def.type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (def.type === 'boolean') return typeof value === 'boolean';
  if (def.type === 'array') return Array.isArray(value);
  if (def.type === 'object') return isObject(value);
  return true;
}

function validateArguments(toolName, args) {
  const tool = MCP_TOOLS.find((t) => t.name === toolName);
  if (!tool) return '未知工具 ' + toolName;
  const schema = tool.inputSchema || {};
  const props = schema.properties || {};
  const required = Array.isArray(schema.required) ? [...schema.required] : [];
  // ask_agent 续接已有线程时 thread_id 也不能顶替 to/question：callMcpTool 仍把 to
  // 交给 router.ask（resolveAgent(to) 找不到就 404），question 为空则 empty_question。
  // 所以 required 保持 schema 原样，thread_id 只作续接标记。
  if (toolName === 'pending_request' && args.action === 'respond' && !required.includes('text')) required.push('text');
  for (const key of required) {
    if (args[key] === undefined || args[key] === null || args[key] === '') return '缺少参数 ' + key;
  }
  for (const [key, value] of Object.entries(args)) {
    const def = props[key];
    if (!def) continue;
    if (!valueMatchesType(def, value)) return '参数类型错误 ' + key;
    if (Array.isArray(def.enum) && !def.enum.includes(value)) return '参数枚举错误 ' + key;
  }
  return null;
}

function matchesExpected(actual, expected) {
  if (expected === null || typeof expected !== 'object') return actual === expected;
  if (Array.isArray(expected)) return Array.isArray(actual) && JSON.stringify(actual) === JSON.stringify(expected);
  if (!isObject(actual)) return false;
  for (const [key, value] of Object.entries(expected)) {
    if (!matchesExpected(actual[key], value)) return false;
  }
  return true;
}

const MAX_MODEL_OUTPUT_BYTES = Number(process.env.QUORUM_EVAL_MAX_OUTPUT_BYTES) || 2 * 1024 * 1024;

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
    let killRequested = false;
    let graceTimer = null;
    let totalBytes = 0;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);
      if (error) reject(error);
      else resolve(value);
    };
    // killTree 是尽力而为：taskkill 失败没有回调、POSIX 的 kill 也可能抛错，
    // 所以记住「杀过」，在退出事件里再补一刀，避免残留命令或后代继续跑。
    const killTreeNow = () => {
      killRequested = true;
      killTree(child);
    };
    // 强制结算不能等 child 的 close：后代进程继承了 stdout/stderr 时管道不会关闭，
    // close 可能永不到来，整个 eval 会挂在超时之外。这里独立结算并自己兜底杀树。
    const forceFinish = (message) => {
      killTreeNow();
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.stdin?.destroy();
      finish(new Error(message));
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTreeNow();
      graceTimer = setTimeout(() => forceFinish('模型命令超时'), 2_000);
    }, 120_000);
    const append = (which, chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_MODEL_OUTPUT_BYTES) {
        killTreeNow();
        finish(new Error('模型命令输出超过 ' + MAX_MODEL_OUTPUT_BYTES + ' 字节上限'));
        return;
      }
      if (which === 'out') out += chunk;
      else err += chunk;
    };
    child.stdout.on('data', (d) => append('out', d));
    child.stderr.on('data', (d) => append('err', d));
    child.on('error', (e) => { killTreeNow(); finish(e); });
    // 结算后 error/close 不再处理，进程组清理只能放在这里：被杀过的话补一次，
    // 让 timeout / 输出超限之后残留的命令与后代也退出。
    child.on('exit', () => { if (killRequested) killTree(child); });
    child.on('close', (code) => {
      if (timedOut) finish(new Error('模型命令超时'));
      else if (code !== 0) finish(new Error('模型命令退出码 ' + code + ': ' + err.slice(-300)));
      else finish(null, out);
    });
    child.stdin.on('error', (e) => { killTreeNow(); finish(e); });
    child.stdin.end(prompt);
  });
}

let failed = 0;
for (const c of cases) {
  if (!c || typeof c.id !== 'string' || typeof c.expectedTool !== 'string' || typeof c.prompt !== 'string'
    || (!live && typeof c.recordedOutput !== 'string')) {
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
  let argError = null;
  if (isObject(parsed) && isObject(parsed.arguments)) argError = validateArguments(parsed.tool, parsed.arguments);
  const ok = isObject(parsed)
    && typeof parsed.tool === 'string'
    && isObject(parsed.arguments)
    && parsed.tool === c.expectedTool
    && !argError
    && (c.expectedArguments === undefined || matchesExpected(parsed.arguments, c.expectedArguments));
  console.log((ok ? 'PASS ' : 'FAIL ') + c.id + (ok ? '' : ' — got ' + JSON.stringify(parsed && parsed.tool) + (argError ? ' — ' + argError : '')));
  if (!ok) failed++;
}
console.log(live ? 'tool-use eval (live): ' + (cases.length - failed) + '/' + cases.length : 'tool-use eval (recorded)');
process.exit(failed ? 1 : 0);
