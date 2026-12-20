#!/usr/bin/env node
/**
 * Pi 动态 RPC 扩展无模型冒烟（不需要 dist，不需要真实模型）：
 * 1. 生成扩展可读且语法可解析；
 * 2. 用 mock /mcp 服务验证 initialize -> tools/list -> tools/call；
 * 3. tools/call 透传 AbortSignal（无 60s 硬截断）；
 * 4. 撤销 token 后 mock 端点返回 401。
 * 运行：node scripts/pi-mcp-extension-smoke.mjs
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const HOME = mkdtempSync(join(tmpdir(), 'quorum-pi-ext-smoke-'));
const TOKEN = 'qs1.smoke.token';
let failures = 0;
let markSlowCallArrived;
const slowCallArrived = new Promise((resolve) => { markSlowCallArrived = resolve; });
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) { failures++; if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).slice(0, 300)); }
}

const server = createServer(async (req, res) => {
  if ((req.headers.authorization ?? '') !== 'Bearer ' + TOKEN) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'unauthorized' }));
    return;
  }
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const msg = JSON.parse(raw);
  const reply = (body) => {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (msg.method === 'initialize') {
    reply({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', serverInfo: { name: 'mock-hub' } } });
  } else if (msg.method === 'tools/list') {
    reply({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'smoke_echo', description: 'echo', inputSchema: { type: 'object', properties: { value: { type: 'string' } } } }] } });
  } else if (msg.method === 'tools/call') {
    const value = msg.params?.arguments?.value ?? '';
    const body = { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: String(value) }], isError: false } };
    if (value === 'slow') {
      markSlowCallArrived();
      setTimeout(() => reply(body), 5000).unref();
    } else {
      reply(body);
    }
  } else {
    reply({ jsonrpc: '2.0', id: msg.id, error: { message: 'unknown method' } });
  }
});

/** 用仓库自带的 tsc 把生成物编译成 JS；不用手写正则剥类型（正则必然漏 case）。 */
function compileVersion(source) {
  mkdirSync(join(HOME, 'versions'), { recursive: true });
  const stem = 'v' + Math.random().toString(36).slice(2);
  const tsPath = join(HOME, 'versions', stem + '.ts');
  writeFileSync(tsPath, source);
  const tsc = spawnSync(process.execPath, [
    join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'),
    '--module', 'esnext', '--target', 'es2022', '--skipLibCheck',
    '--outDir', join(HOME, 'versions'), tsPath,
  ], { encoding: 'utf8' });
  const outPath = join(HOME, 'versions', stem + '.js');
  const ok = tsc.status === 0 && existsSync(outPath);
  const js = ok
    ? readFileSync(outPath, 'utf8')
      .replace(/import\s*\{\s*randomUUID\s*\}\s*from\s*['"]node:crypto['"]\s*;?/, 'const { randomUUID } = globalThis.__smokeCrypto;')
      // tsc 会为 `export default` 产出 export 语句；这里在 new Function 里执行，需去掉。
      .replace(/^export\s+default\s+/m, 'globalThis.quorumMcpExtension = ')
      .replace(/^export\s+/gm, '')
    : '';
  return { version: outPath, js, syntaxOk: ok, syntaxError: tsc.stderr || tsc.stdout };
}

async function main() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/mcp';
  let parsed;
  try {
    parsed = await import(fileURLToPath(new URL('../src/pi-mcp-extension.ts', import.meta.url)));
    console.log('  INFO TypeScript module imported directly by Node strip-types');
  } catch {
    const tsc = spawnSync(process.execPath, [join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '--outDir', join(HOME, 'compiled'), '--module', 'nodenext', '--target', 'es2022', join(ROOT, 'src', 'pi-mcp-extension.ts')], { encoding: 'utf8' });
    check('TypeScript generator compiles', tsc.status === 0, tsc.stderr);
    if (tsc.status !== 0) throw new Error('generator compile failed');
    // HOME 已是绝对路径，前面再拼 '../' 会被 URL 解析成 <repo>/tmp/...（丢掉 /tmp）；用 pathToFileURL。
    parsed = await import(pathToFileURL(join(HOME, 'compiled', 'pi-mcp-extension.js')).href);
  }
  const ensure = parsed.ensurePiMcpExtension;
  const ext = ensure(HOME);
  const source = readFileSync(ext, 'utf8');
  check('extension written to <home>/cache/quorum-pi-mcp-extension.ts', ext === join(HOME, 'cache', 'quorum-pi-mcp-extension.ts'));
  check('generator has zero Quorum imports', !/(?:from|import)\s*['"]\.\.?\//.test(source));
  check('runtime crypto import node:crypto', /from ['"]node:crypto['"]/.test(source));
  check('no hard 60s timeout', !/60_?000|timeoutMs/.test(source));
  const before = source;
  utimesSync(ext, new Date(Date.now() - 60000), new Date(Date.now() - 60000));
  const agedMtime = statSync(ext).mtimeMs;
  ensure(HOME);
  check('idempotent rewrite skipped when hash unchanged', readFileSync(ext, 'utf8') === before && statSync(ext).mtimeMs === agedMtime);

  const first = compileVersion(source);
  check('generated extension syntax parses', first.syntaxOk, first.syntaxError);
  const js = first.js;
  const registered = new Map();
  const pi = {
    registerTool(tool) { registered.set(tool.name, tool); },
    on() {},
  };
  globalThis.__smokeCrypto = await import('node:crypto');
  process.env.QUORUM_MCP_URL = url;
  process.env.QUORUM_MCP_BEARER_TOKEN = TOKEN;
  const factory = new Function('pi', js + '\nreturn quorumMcpExtension(pi);');
  await factory(pi);
  const tool = registered.get('mcp__quorum__smoke_echo');
  check('initialize + tools/list registered Hub tool as native Pi tool', !!tool && typeof tool.execute === 'function', [...registered.keys()]);

  const out = await tool.execute('call-1', { value: 'hello' }, undefined);
  check('tools/call forwarded and isError/content accurate', out.content?.[0]?.text === 'hello' && out.isError !== true, out);
  const err = await tool.execute('call-2', { value: 'x' }, AbortSignal.timeout(5000));
  check('result with normal signal is not marked error', err.isError !== true, err);

  let slowRequestSeen = false;
  slowCallArrived.then(() => { slowRequestSeen = true; });
  const ctrl = new AbortController();
  let fetchAbortName;
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    try {
      return await nativeFetch(...args);
    } catch (error) {
      if (args[1]?.signal === ctrl.signal) fetchAbortName = error?.name;
      throw error;
    }
  };
  const started = Date.now();
  let cancelled;
  try {
    const pending = tool.execute('call-3', { value: 'slow' }, ctrl.signal);
    const arrived = await Promise.race([
      slowCallArrived.then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 1000).unref()),
    ]);
    if (!arrived) slowRequestSeen = false;
    ctrl.abort();
    cancelled = await pending;
  } finally {
    globalThis.fetch = nativeFetch;
    ctrl.abort();
  }
  const elapsed = Date.now() - started;
  check('delayed tools/call reached mock before abort', slowRequestSeen);
  check('AbortSignal cancellation propagates as AbortError', fetchAbortName === 'AbortError' && cancelled?.isError === true, { fetchAbortName, cancelled });
  check('cancellation observed promptly', elapsed < 5000, elapsed);

  // token 在 connect 时读入；要验证 401 必须新建一个用错 token 的实例。
  process.env.QUORUM_MCP_BEARER_TOKEN = 'revoked-token';
  const revokedRegistry = new Map();
  let revokedStatus;
  const fetchBeforeRevoked = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    const response = await fetchBeforeRevoked(...args);
    if (args[1]?.headers?.authorization === 'Bearer revoked-token') revokedStatus = response.status;
    return response;
  };
  try {
    await new Function('pi', js + '\nreturn quorumMcpExtension(pi);')({
      registerTool(t) { revokedRegistry.set(t.name, t); },
      on() {},
    });
  } finally {
    globalThis.fetch = fetchBeforeRevoked;
  }
  // 401 时 connect 直接失败，因此不会注册任何工具——这本身就是要断言的「拒绝」行为。
  const revokedTool = revokedRegistry.get('mcp__quorum__smoke_echo');
  check('revoked token is rejected with 401 before any tool registers', revokedTool === undefined && revokedStatus === 401, { tools: [...revokedRegistry.keys()], status: revokedStatus });
  delete process.env.QUORUM_MCP_URL;
  delete process.env.QUORUM_MCP_BEARER_TOKEN;
}

main().catch((err) => { console.error(err); failures++; })
  .finally(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(HOME, { recursive: true, force: true });
    console.log(failures === 0 ? '\npi-mcp-extension-smoke: 全部通过' : '\npi-mcp-extension-smoke: ' + failures + ' 项失败');
    process.exit(failures === 0 ? 0 : 1);
  });
