#!/usr/bin/env node
/**
 * URL 白名单 wrapper（方案 C 第二层闸门）。
 *
 * pi 与 chrome-devtools-mcp 之间的 stdio JSON-RPC 透传代理，职责四条：
 *   1. 带 url 参数的调用（导航族）只允许白名单 host，其余不转发，直接回 isError；
 *   2. GUARD_DENY_TOOLS 里的工具无条件拒绝（evaluate_script 等，进程级已禁，这里再拦一次）；
 *   3. GUARD_ALLOW_TOOLS 非空时只放行其中的工具；
 *   4. 单进程工具调用次数上限 GUARD_MAX_CALLS（一次巡检 = 一个新进程，即每次巡检的上限）。
 * 每次放行/拒绝往 stderr 打一行审计，Hub 把 stderr 尾巴收进 quorum.review_finished。
 *
 * 环境变量（由 Hub 写进 mcp.json 的 env）：
 *   GUARD_TARGET        逗号分隔的真 server argv
 *   GUARD_ALLOWED_HOSTS 逗号分隔的域名白名单
 *   GUARD_DENY_TOOLS    逗号分隔的拒绝清单
 *   GUARD_ALLOW_TOOLS   逗号分隔的放行清单；空 = 不额外限制
 *   GUARD_MAX_CALLS     整数，0 = 不限制
 *   GUARD_AUDIT         可选，审计行同时追加到这个文件（stderr 会被上游吞掉时靠它）
 */
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const NL = String.fromCharCode(10);
const env = (k, d = '') => (process.env[k] ?? d).trim();
const splitList = (v) => v.split(',').map((s) => s.trim()).filter(Boolean);

function parseTarget(value) {
  if (!value) return [];
  if (!value.startsWith('[')) return splitList(value);
  let parsed;
  try { parsed = JSON.parse(value); }
  catch { throw new Error('GUARD_TARGET 不是合法 JSON argv'); }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.some((item) => typeof item !== 'string') || !parsed[0]) {
    throw new Error('GUARD_TARGET 必须是字符串数组且首项非空');
  }
  return parsed;
}

let targetArgv;
try { targetArgv = parseTarget(env('GUARD_TARGET')); }
catch (err) {
  process.stderr.write('[url-guard] ' + err.message + '，拒绝启动' + NL);
  process.exit(2);
}
const allowedHosts = splitList(env('GUARD_ALLOWED_HOSTS')).map((h) => h.toLowerCase());
const denyTools = new Set(splitList(env('GUARD_DENY_TOOLS')));
const allowTools = new Set(splitList(env('GUARD_ALLOW_TOOLS')));
const maxCallsRaw = env('GUARD_MAX_CALLS', '0');
const maxCalls = Number(maxCallsRaw);
if (!/^(0|[1-9]\d*)$/.test(maxCallsRaw) || !Number.isSafeInteger(maxCalls)) {
  process.stderr.write('[url-guard] GUARD_MAX_CALLS 必须是非负整数，拒绝启动' + NL);
  process.exit(2);
}
const auditFile = env('GUARD_AUDIT');

if (targetArgv.length === 0) {
  process.stderr.write('[url-guard] GUARD_TARGET 为空，拒绝启动' + NL);
  process.exit(2);
}

const [command, ...args] = targetArgv;
const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
let spawnFailed = false;
child.on('error', (err) => {
  spawnFailed = true;
  process.stderr.write('[url-guard] 启动目标失败: ' + String(err) + NL);
  process.exit(1);
});

let calls = 0;
const stamp = () => new Date().toISOString();
const audit = (tool, host, ok, why) => {
  const line = '[url-guard] ' + stamp() + ' ' + tool + ' ' + (host || '-') + ' ' + (ok ? 'allow' : 'deny') + (why ? ' ' + why : '');
  process.stderr.write(line + NL);
  if (auditFile) {
    try { appendFileSync(auditFile, line + NL); } catch {}
  }
};

/** host 是否落在白名单：本身相等，或是白名单域的子域 */
function hostAllowed(host) {
  const h = String(host || '').toLowerCase();
  if (!h) return false;
  return allowedHosts.some((a) => h === a || h.endsWith('.' + a));
}

/** 从调用参数里取 url（导航族工具的参数名都是 url） */
function pickUrl(params) {
  const a = params && typeof params === 'object' ? params.arguments : null;
  if (!a || typeof a !== 'object') return '';
  return typeof a.url === 'string' ? a.url : '';
}

function hostOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { bad: 'scheme ' + u.protocol, host: '' };
    return { bad: '', host: u.hostname };
  } catch {
    return { bad: 'not-a-url', host: '' };
  }
}

const errorResult = (text) => ({
  jsonrpc: '2.0',
  id: null,
  result: { content: [{ type: 'text', text }], isError: true },
});

/** 返回 null 放行；否则返回给客户端的错误结果 */
function judge(msg) {
  const name = String(msg.params?.name ?? '');
  const params = msg.params ?? {};
  if (denyTools.has(name)) {
    audit(name, '-', false, 'deny-tools');
    return errorResult('工具 ' + name + ' 已被 Hub 浏览器中继策略禁用');
  }
  if (allowTools.size > 0 && !allowTools.has(name)) {
    audit(name, '-', false, 'not-in-allowlist');
    return errorResult('工具 ' + name + ' 不在本次巡检的放行清单里');
  }
  // 提交只能按 Enter；不允许键盘快捷键/组合键，避免用键盘绕过点击限制。
  if (name === 'press_key') {
    const key = String(params.arguments?.key ?? '');
    if (key !== 'Enter') {
      audit(name, '-', false, 'key-not-allowed');
      return errorResult('press_key 只允许 Enter；当前为 ' + (key || '空'));
    }
  }
  const url = pickUrl(params);
  let auditHost = '-';
  let auditReason = 'call';
  if (url) {
    const v = hostOf(url);
    if (v.bad) {
      audit(name, '-', false, v.bad);
      return errorResult('URL 不被允许：' + v.bad);
    }
    if (!hostAllowed(v.host)) {
      audit(name, v.host, false, 'host-not-allowed');
      return errorResult('URL 不在 Hub 白名单（' + allowedHosts.join(', ') + '）：' + v.host);
    }
    auditHost = v.host;
    auditReason = 'navigate';
  }
  if (maxCalls > 0 && calls >= maxCalls) {
    audit(name, auditHost, false, 'max-calls');
    return errorResult('本次巡检工具调用已达上限 ' + maxCalls + ' 次，停止浏览并 escalate');
  }
  audit(name, auditHost, true, auditReason);
  calls += 1;
  return null;
}

// ---- 客户端到 server：拦截 tools/call，其余原样转发 ----
let inBuf = '';
process.stdin.on('data', (chunk) => {
  inBuf += chunk.toString('utf8');
  let i;
  while ((i = inBuf.indexOf(NL)) >= 0) {
    const line = inBuf.slice(0, i).trim();
    inBuf = inBuf.slice(i + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      child.stdin.write(line + NL);
      continue;
    }
    // 禁止 JSON-RPC batch，防止数组包裹 tools/call 绕过拦截
    if (Array.isArray(msg)) {
      audit('batch', '-', false, 'batch-denied');
      const replies = msg
        .filter((item) => item && typeof item === 'object' && item.id !== undefined)
        .map((item) => ({ ...errorResult('Hub 浏览器中继不支持 JSON-RPC 批处理请求'), id: item.id }));
      if (replies.length > 0) {
        process.stdout.write(JSON.stringify(replies) + NL);
      }
      continue;
    }
    // 所有 tools/call 都要过 judge，包括没有 id 的通知帧：
    // 只判有 id 的请求会让 {"method":"tools/call"} 直接透传到下游。
    if (msg && typeof msg === 'object' && msg.method === 'tools/call') {
      const verdict = judge(msg);
      if (verdict) {
        audit('tools/call', String(msg.params?.name ?? '-'), false, 'denied');
        if (msg.id !== undefined) {
          verdict.id = msg.id;
          process.stdout.write(JSON.stringify(verdict) + NL);
        }
        continue;
      }
    }
    if (!msg || typeof msg !== 'object') {
      audit('malformed', '-', false, 'not-an-object');
      continue;
    }
    child.stdin.write(JSON.stringify(msg) + NL);
  }
});

// ---- server 到客户端：按行透传 ----
let outBuf = '';
child.stdout.on('data', (chunk) => {
  outBuf += chunk.toString('utf8');
  let i;
  while ((i = outBuf.indexOf(NL)) >= 0) {
    process.stdout.write(outBuf.slice(0, i + 1));
    outBuf = outBuf.slice(i + 1);
  }
});

child.stderr.on('data', (d) => process.stderr.write('[chrome-devtools] ' + d.toString()));
child.on('exit', (code) => {
  if (spawnFailed) return;
  process.stderr.write('[url-guard] target exited code=' + code + ' calls=' + calls + NL);
  process.exit(code ?? 0);
});
process.on('exit', () => { try { child.kill('SIGKILL'); } catch {} });
