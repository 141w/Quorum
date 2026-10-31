/**
 * mcp-url-guard 负例冒烟：用假 MCP server，不碰真浏览器/模型。
 * 覆盖：域名白名单、click 拒绝、press_key 只允许 Enter、单次调用上限、审计落盘。
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(join(tmpdir(), 'agent-hub-guard-smoke-'));
const fake = join(tmp, 'fake-mcp.mjs');
const audit = join(tmp, 'audit.log');
let failed = 0;
const check = (name, cond, extra = '') => {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || !extra ? '' : ' — ' + extra));
  if (!cond) failed++;
};

writeFileSync(fake, `
import { createInterface } from 'node:readline';
const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined) return;
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'ok:' + (m.params?.name || '') }] } }) + '\\n');
});
`);

const guard = spawn(process.execPath, [join(ROOT, 'scripts', 'mcp-url-guard.mjs')], {
  env: {
    ...process.env,
    GUARD_TARGET: [process.execPath, fake].join(','),
    GUARD_ALLOWED_HOSTS: 'example.com',
    GUARD_DENY_TOOLS: 'click,evaluate_script',
    GUARD_ALLOW_TOOLS: 'list_pages,navigate_page,press_key',
    GUARD_MAX_CALLS: '3',
    GUARD_AUDIT: audit,
  },
  stdio: ['pipe', 'pipe', 'pipe'],
});

const responses = new Map();
let outBuf = '';
guard.stdout.on('data', (chunk) => {
  outBuf += chunk.toString('utf8');
  let i;
  while ((i = outBuf.indexOf('\n')) >= 0) {
    const line = outBuf.slice(0, i).trim();
    outBuf = outBuf.slice(i + 1);
    if (!line) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id !== undefined) responses.set(msg.id, msg);
    } catch { /* ignore */ }
  }
});

const send = (id, name, args) => guard.stdin.write(JSON.stringify({
  jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args },
}) + '\n');

send(1, 'list_pages', {});
send(2, 'navigate_page', { url: 'https://evil.example.net/x' });
send(3, 'navigate_page', { url: 'https://example.com/a' });
send(4, 'click', { uid: 'x' });
send(5, 'press_key', { key: 'Control+A' });
send(6, 'press_key', { key: 'Enter' });
send(7, 'list_pages', {});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(1200);
const text = (id) => String(responses.get(id)?.result?.content?.[0]?.text || '');
const isErr = (id) => responses.get(id)?.result?.isError === true;

check('list_pages 放行', responses.has(1) && !isErr(1) && text(1).includes('ok:list_pages'), JSON.stringify(responses.get(1)));
check('非白名单 URL 拒绝', responses.has(2) && isErr(2) && text(2).includes('不在 Hub 白名单'), JSON.stringify(responses.get(2)));
check('白名单 URL 放行', responses.has(3) && !isErr(3) && text(3).includes('ok:navigate_page'), JSON.stringify(responses.get(3)));
check('click 被拒绝', responses.has(4) && isErr(4) && text(4).includes('禁用'), JSON.stringify(responses.get(4)));
check('press_key 非 Enter 被拒绝', responses.has(5) && isErr(5) && text(5).includes('只允许 Enter'), JSON.stringify(responses.get(5)));
check('press_key Enter 放行', responses.has(6) && !isErr(6) && text(6).includes('ok:press_key'), JSON.stringify(responses.get(6)));
check('超过单次调用上限拒绝', responses.has(7) && isErr(7) && text(7).includes('上限'), JSON.stringify(responses.get(7)));

let auditText = '';
try { auditText = readFileSync(audit, 'utf8'); } catch { /* ignore */ }
check('审计文件记录了放行与拒绝', auditText.includes('navigate_page') && auditText.includes('deny') && auditText.includes('key-not-allowed'), auditText.slice(-300));

guard.kill('SIGTERM');
rmSync(tmp, { recursive: true, force: true });
console.log(failed === 0 ? 'guard smoke: 全部通过' : `guard smoke: ${failed} 项失败`);
process.exit(failed === 0 ? 0 : 1);
