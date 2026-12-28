/**
 * CLI：serve / mcp / agents / ask / reply / threads / log / close / install / uninstall / rollback / stop
 * 无第三方依赖，手写参数解析。
 */
import { readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { defaultHome, defaultWakeSpec, HUB_VERSION, loadConfig, makeAgent, peekPort, saveConfig, resolveAgent, configPath } from './config.js';
import { registerAgent, unregisterAgent, type RegisterAgentResult, type UnregisterAgentResult } from './agent-lifecycle.js';
import type { Runtime, WakeSpec } from './types.js';
import { installMcp, uninstallMcp, rollback, type InstallTarget, type InstallTransport } from './installers.js';
import { buildLaunchAgentPlist, buildServiceSpec, installService, restartService, serviceStatus, startService, stopService, uninstallService, waitForHealth } from './service.js';
import { runDoctor, type DoctorLevel } from './doctor.js';
import { SessionDaemon } from './session-daemon.js';
import { scanHosts } from './host-discovery.js';
import { probeHost } from './host-router.js';
import { activatePlugin, addPlugin, listPlugins, pluginRoot, readManifest, removePlugin, trustPlugin, verifyPluginSignature } from './plugins.js';
import { downloadPluginTarball, fetchIndex, findManifestDir, isRevoked, loadIndexCache, parseIndex, platformKey, resolveInstallPlan, saveIndexCache, verifyIndexSignature } from './plugin-index.js';
import { satisfies } from './semver.js';
import { addIndexKey, keyUsable, loadIndexAudit, loadIndexKeys, removeIndexKey, revokeIndexKey, rotateIndexKey, usableKeyMap } from './index-keys.js';
import { signAuditBatch, withAuditIds } from './audit.js';
import { verifyRevocations, type RevocationPayload } from './revocations.js';
import { join as joinPath } from 'node:path';

/** doctor 输出前缀：查表而不是嵌套三元，避免新增 level 时静默落到 '[FAIL]' */
const DOCTOR_LEVEL_TAG: Record<DoctorLevel, string> = {
  ok: '[OK]  ',
  warn: '[WARN]',
  fail: '[FAIL]',
};

function formatCliError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface ParsedArgs {
  _: string[];
  flags: Record<string, string | boolean>;
}

export function parseArgs(argv: string[]): ParsedArgs {
  const _: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    } else {
      _.push(a);
    }
  }
  return { _, flags };
}

function flagStr(flags: Record<string, string | boolean>, key: string, def?: string): string | undefined {
  const v = flags[key];
  if (v === undefined || typeof v === 'boolean') return def;
  return v;
}

function flagNum(flags: Record<string, string | boolean>, key: string, def?: number): number | undefined {
  const v = flagStr(flags, key);
  if (v === undefined) return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

function flagBool(flags: Record<string, string | boolean>, key: string): boolean {
  return flags[key] === true || flags[key] === 'true';
}

function parseInstallTarget(value?: string): InstallTarget {
  const target = value ?? 'claude';
  if (target !== 'dsh' && target !== 'claude' && target !== 'codex' && target !== 'opencode') {
    throw new Error('未知 --target: ' + target + '（可用 dsh | claude | codex | opencode）');
  }
  return target;
}

function parseInstallTransport(value?: string): InstallTransport {
  const transport = value ?? 'http';
  if (transport !== 'http' && transport !== 'stdio') {
    throw new Error('未知 --transport: ' + transport + '（可用 http | stdio）');
  }
  return transport;
}

/** CLI 时间一律按本地时区显示：直接截 ISO 的 UTC 会差出时区偏移（上海差 8 小时）。 */
function localClock(iso: unknown): string {
  const d = new Date(String(iso ?? ''));
  if (Number.isNaN(d.getTime())) return String(iso ?? '').slice(11, 19);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

function maskToken(token: string): string {
  if (token.length <= 12) return '****';
  return token.slice(0, 8) + '…' + token.slice(-4);
}

export function homeFromFlags(flags: Record<string, string | boolean>): string {
  return flagStr(flags, 'home') ?? process.env.AGENT_HUB_HOME ?? defaultHome();
}

export function hubUrlFromFlags(flags: Record<string, string | boolean>, home: string): string {
  const cfg = safeLoadConfig(home);
  return flagStr(flags, 'url') ?? ('http://127.0.0.1:' + cfg.port);
}

function safeLoadConfig(home: string) {
  try { return loadConfig(home); } catch { return loadConfig(home); }
}

/** CLI 以自己的身份调用 Hub：默认用 id 为 'human' 的 Agent（没有就现场建一个） */
export function cliIdentity(home: string): { url: string; token: string } {
  const cfg = loadConfig(home);
  const url = 'http://127.0.0.1:' + cfg.port;
  let human = resolveAgent(cfg, 'human');
  if (!human) {
    human = makeAgent({ id: 'human', runtime: 'human', displayName: '人类观察员', wakeMode: 'manual', skills: ['审批', '转发'] });
    cfg.agents.push(human);
    saveConfig(cfg);
  }
  return { url, token: human.token };
}

async function hub(url: string, token: string, path: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fetch(url + path, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let body: unknown = text;
  try { body = JSON.parse(text); } catch { /* 原文 */ }
  if (!res.ok) throw new Error('Hub ' + res.status + ': ' + ((body as { error?: string })?.error ?? text));
  return body;
}

/** 尽力让运行中的守护进程重载配置（守护进程本身也会按 mtime 自动重载） */
async function pokeReload(url: string, token: string): Promise<void> {
  try {
    await fetch(url + '/v1/reload', { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
  } catch { /* 守护进程没开：忽略 */ }
}

function printIndex(url: string, fetchedAt: string, index: { plugins: Array<{ id: string; version: string; runtime: string; displayName?: string; targets?: Record<string, unknown>; engines?: { quorum?: string } }>; revoked?: Array<{ id: string; version?: string; reason?: string }>; signature?: { keyId?: string } }, verified = false): void {
  console.log('索引: ' + url);
  console.log('拉取时间: ' + fetchedAt + ' · ' + (index.signature ? (verified ? '签名已验证' : '签名未验证') : '未签名'));
  for (const p of index.plugins) {
    const revoked = (index.revoked ?? []).some((r) => r.id === p.id && (!r.version || r.version === p.version));
    console.log([p.id, p.version, p.runtime, satisfies(HUB_VERSION, p.engines?.quorum) ? 'compatible' : 'incompatible', p.targets ? Object.keys(p.targets).join(',') : 'single', revoked ? 'REVOKED' : '', p.engines?.quorum ?? '', p.displayName ?? ''].join('\t'));
  }
}

export async function runCli(argv: string[]): Promise<number> {
  const { _, flags } = parseArgs(argv);
  const cmd = _[0] ?? 'help';

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printHelp();
    return 0;
  }
  if (cmd === 'version' || cmd === '--version') {
    console.log('agent-hub ' + HUB_VERSION);
    return 0;
  }

  const home = homeFromFlags(flags);

  switch (cmd) {
    case 'serve':
    case 'mcp':
      return 0; // 由 main.ts 处理（常驻进程）

    case 'sessions': {
      const sub = _[1] ?? 'list';
      const daemon = new SessionDaemon(home);
      if (sub === 'list') {
        const rows = daemon.list(Number(flagStr(flags, 'limit') ?? 30) || 30);
        if (rows.length === 0) { console.log('（还没有持久会话）'); return 0; }
        for (const s of rows) {
          console.log(s.id + '  ' + s.runtimeStatus + '  ' + s.agentId + '  ' + s.threadId + '  ' + s.outputBytes + 'B  ' + new Date(s.startedAt).toISOString());
        }
        return 0;
      }
      if (sub === 'output') {
        const id = _[2];
        if (!id) { console.error('用法: agent-hub sessions output <session-id> [--offset N] [--limit N]'); return 2; }
        try {
          const offset = Number(flagStr(flags, 'offset') ?? 0) || 0;
          const limit = Number(flagStr(flags, 'limit') ?? 0) || undefined;
          const r = daemon.output(id, offset, limit);
          process.stdout.write(r.text);
          console.error('\n[session ' + id + ' status=' + r.status + ' nextOffset=' + r.nextOffset + ' size=' + r.size + ' eof=' + r.eof + ']');
          return 0;
        } catch (err) {
          console.error('错误: ' + String(err instanceof Error ? err.message : err));
          return 1;
        }
      }
      console.error('用法: agent-hub sessions list [--limit N] | sessions output <id> [--offset N] [--limit N]');
      return 2;
    }

    case 'events': {
      const sub = _[1] ?? '';
      if (sub === 'rebuild') {
        const dry = flagBool(flags, 'dry-run');
        const { Store } = await import('./store.js');
        const { EventSink } = await import('./event-sink.js');
        const { rebuildProjections } = await import('./projection.js');
        const store = new Store(join(home, 'hub.db'));
        try {
          const sink = new EventSink(store);
          const total = sink.countDecisionEvents();
          if (dry) {
            console.log('事件日志共 ' + total + ' 条；dry-run 不写投影。');
            console.log('执行 agent-hub events rebuild 才会重放。');
            return 0;
          }
          const r = rebuildProjections(store, sink, { reset: flagBool(flags, 'reset') });
          console.log('已重放 ' + r.replayed + ' 条事件（fromSeq=' + r.fromSeq + '）');
          console.log('委派投影: ' + r.delegations + ' 条；补建线程: ' + r.threads + ' 条；消息: ' + r.messages + ' 条；群主动作: ' + r.quorumActions + ' 条');
          if (flagBool(flags, 'reset')) console.log('（已先清空 delegations 再重建）');
          return 0;
        } finally {
          store.close();
        }
      }
      if (sub === 'archive') {
        const { Store } = await import('./store.js');
        const { EventSink } = await import('./event-sink.js');
        const { archiveDecisionEvents } = await import('./event-archive.js');
        const store = new Store(join(home, 'hub.db'));
        try {
          const sink = new EventSink(store);
          const keepDays = flagStr(flags, 'keep-days');
          const before = flagStr(flags, 'before');
          const out = flagStr(flags, 'out');
          const apply = flagBool(flags, 'apply');
          const r = archiveDecisionEvents(store, sink, {
            home, keepDays: keepDays ? Number(keepDays) : undefined, before: before || undefined,
            out: out || undefined, apply,
          });
          if (!apply) {
            console.log('将归档 ' + r.events + ' 条事件（截止 ' + r.cutoff + '）；dry-run，未写盘未删除。');
            console.log('加 --apply 才会写 JSONL 并删除主库事件。');
          } else if (r.events === 0) {
            console.log('无需归档：截止 ' + r.cutoff + ' 之前没有事件。');
          } else {
            console.log('已归档 ' + r.events + ' 条事件 → ' + r.file);
            console.log('command_receipts 与 effect_outbox 已保留（幂等与未完成副作用不丢）。');
          }
          return 0;
        } finally {
          store.close();
        }
      }
      if (sub === 'actions') {
        const { Store } = await import('./store.js');
        const { EventSink } = await import('./event-sink.js');
        const store = new Store(join(home, 'hub.db'));
        try {
          const sink = new EventSink(store);
          const limit = Number(flagStr(flags, 'limit') ?? 30) || 30;
          const rows = sink.listQuorumActions(limit);
          if (rows.length === 0) console.log('（还没有群主动作投影；先跑 agent-hub events rebuild）');
          for (const r of rows) {
            console.log('#' + r.eventSeq + '  ' + r.createdAt + '  ' + r.action + '  ' + (r.threadId ?? '-') + '  ' + r.detail);
          }
          return 0;
        } finally {
          store.close();
        }
      }
      if (sub === 'log') {
        const { Store } = await import('./store.js');
        const { EventSink } = await import('./event-sink.js');
        const store = new Store(join(home, 'hub.db'));
        try {
          const sink = new EventSink(store);
          const since = Number(flagStr(flags, 'since') ?? 0) || 0;
          const limit = Number(flagStr(flags, 'limit') ?? 50) || 50;
          const rows = sink.listDecisionEvents(since, limit);
          if (rows.length === 0) console.log('（还没有决策事件）');
          for (const r of rows) {
            console.log('#' + r.seq + '  ' + r.createdAt + '  ' + r.kind + '  ' + r.aggregateId);
          }
          return 0;
        } finally {
          store.close();
        }
      }
      console.error('用法: agent-hub events rebuild [--dry-run] [--reset] | events log [--since N] [--limit N]');
      return 2;
    }

    case 'plugin': {
      const sub = _[1] ?? 'list';
      if (sub === 'list') {
        const rows = listPlugins(home);
        if (rows.length === 0) {
          console.log('（还没有安装插件；把插件目录放进 ' + pluginRoot(home) + ' 后运行 agent-hub plugin trust <id>）');
          return 0;
        }
        const cachedIndex = loadIndexCache(home);
        for (const row of rows) {
          const revoked = cachedIndex ? isRevoked(cachedIndex.index, row.id, row.version) : undefined;
          console.log([
            String(row.id).padEnd(20),
            ('[' + row.runtime + ']').padEnd(16),
            String(row.version || '-').padEnd(10),
            revoked ? 'REVOKED  ' : (row.trusted ? (row.active ? 'active   ' : 'inactive ') : 'untrusted'),
            revoked?.reason ? ' (' + revoked.reason + ')' : (row.reason ? ' (' + row.reason + ')' : ''),
          ].join(' '));
        }
        return 0;
      }
      if (sub === 'key') {
        const action = _[2];
        if (action === 'add') {
          const keyId = _[3];
          const keyPath = flagStr(flags, 'public-key');
          if (!keyId || !keyPath) throw new Error('用法: agent-hub plugin key add <keyId> --public-key <pem>');
          const key = addIndexKey(home, keyId, readFileSync(keyPath, 'utf8'), { expiresAt: flagStr(flags, 'expires') });
          console.log('已信任索引公钥 ' + key.keyId + '（' + key.fingerprint.slice(0, 16) + '…）' + (key.expiresAt ? ' 到期 ' + key.expiresAt : ''));
          return 0;
        }
        if (action === 'remove') {
          const keyId = _[3];
          if (!keyId) throw new Error('用法: agent-hub plugin key remove <keyId>');
          console.log(removeIndexKey(home, keyId) ? '已移除 ' + keyId : '未找到 ' + keyId);
          return 0;
        }
        if (action === 'revoke') {
          const keyId = _[3];
          if (!keyId) throw new Error('用法: agent-hub plugin key revoke <keyId> [--reason <text>]');
          const key = revokeIndexKey(home, keyId, flagStr(flags, 'reason'));
          console.log('已吊销索引公钥 ' + key.keyId);
          return 0;
        }
        if (action === 'rotate') {
          const oldKeyId = _[3];
          const newKeyId = _[4];
          const keyPath = flagStr(flags, 'public-key');
          if (!oldKeyId || !newKeyId || !keyPath) throw new Error('用法: agent-hub plugin key rotate <oldKeyId> <newKeyId> --public-key <pem>');
          const key = rotateIndexKey(home, oldKeyId, newKeyId, readFileSync(keyPath, 'utf8'));
          console.log('已轮换索引公钥 ' + oldKeyId + ' → ' + key.keyId + '（' + key.fingerprint.slice(0, 16) + '…）');
          return 0;
        }
        if (action === 'audit') {
          const rows = loadIndexAudit(home);
          if (rows.length === 0) { console.log('（审计日志为空）'); return 0; }
          for (const row of rows) console.log([row.at, row.event.padEnd(7), row.keyId.padEnd(24), (row.fingerprint ?? '').slice(0, 16)].join(' '));
          return 0;
        }
        const keys = loadIndexKeys(home);
        if (keys.length === 0) { console.log('（信任库为空）'); return 0; }
        for (const key of keys) console.log([key.keyId.padEnd(24), key.fingerprint.slice(0, 16) + '…', keyUsable(key) ? 'usable  ' : 'blocked ', key.expiresAt ?? '-', key.revoked ? 'revoked' : ''].join(' '));
        return 0;
      }
      if (sub === 'index') {
        const url = _[2] ?? flagStr(flags, 'url');
        const publicKeyPath = flagStr(flags, 'public-key');
        const publicKey = publicKeyPath ? readFileSync(publicKeyPath, 'utf8') : undefined;
        const keyring = usableKeyMap(home);
        if (!url) {
          const cached = loadIndexCache(home);
          if (!cached) throw new Error('用法: agent-hub plugin index <https-url> [--public-key <pem>]');
          printIndex(cached.url, cached.fetchedAt, cached.index, cached.verified);
          return 0;
        }
        const index = await fetchIndex(url, { publicKey, keys: keyring });
        if (flagBool(flags, 'require-signature') && !index.verified) throw new Error('索引未签名，--require-signature 拒绝');
        saveIndexCache(home, url, index);
        printIndex(url, new Date().toISOString(), index, index.verified === true);
        return 0;
      }
      if (sub === 'install') {
        const target = _[2];
        if (!target) throw new Error('用法: agent-hub plugin install <id>[@<version>] [--index <url>] [--force] [--override-builtin]');
        const [id, wantedVersion] = target.split('@');
        const cached = loadIndexCache(home);
        const url = flagStr(flags, 'index');
        const publicKeyPath = flagStr(flags, 'public-key');
        const publicKey = publicKeyPath ? readFileSync(publicKeyPath, 'utf8') : undefined;
        const keyring = usableKeyMap(home);
        const index = url ? await fetchIndex(url, { publicKey, keys: keyring }) : cached?.index;
        if (!index) throw new Error('没有索引缓存，先运行 agent-hub plugin index <url>');
        if (flagBool(flags, 'require-signature') && !(url ? index.verified : cached?.verified)) throw new Error('索引未验签，--require-signature 拒绝');
        const platform = flagStr(flags, 'platform') ?? platformKey();
        const plan = resolveInstallPlan(index, id, wantedVersion, HUB_VERSION, platform, { multiVersion: flagBool(flags, 'multi-version') });
        const counts = new Map<string, number>();
        for (const item of plan) counts.set(item.entry.id, (counts.get(item.entry.id) ?? 0) + 1);
        console.log('安装计划: ' + plan.map((p) => p.entry.id + '@' + p.entry.version).join(' -> '));
        const installed = new Set(listPlugins(home).filter((r) => r.trusted).map((r) => r.id + '@' + r.version));
        for (const item of plan) {
          const entry = item.entry;
          const installId = (counts.get(entry.id) ?? 0) > 1 ? entry.id + '@' + entry.version : entry.id;
          if (installed.has(entry.id + '@' + entry.version) && !flagBool(flags, 'force')) {
            console.log('跳过已安装 ' + entry.id + '@' + entry.version);
            continue;
          }
          const revocation = isRevoked(index, entry.id, entry.version);
          if (revocation) throw new Error('插件已撤回: ' + entry.id + '@' + entry.version + (revocation.reason ? ' · ' + revocation.reason : ''));
          console.log('安装 ' + entry.id + '@' + entry.version + '…');
          const extractDir = await downloadPluginTarball(entry, item.target);
          try {
            const manifestDir = findManifestDir(extractDir);
            const added = addPlugin(home, manifestDir, {
              force: flagBool(flags, 'force'),
              overrideBuiltin: flagBool(flags, 'override-builtin'),
              hubVersion: HUB_VERSION,
              installId,
            });
            console.log('已安装并信任 ' + added.id + ' ' + added.version);
          } finally {
            rmSync(extractDir, { recursive: true, force: true });
          }
        }
        return 0;
      }
      if (sub === 'watch') {
        const url = _[2];
        if (!url) throw new Error('用法: agent-hub plugin watch <index-url> [--public-key <pem>]');
        const publicKeyPath = flagStr(flags, 'public-key');
        const publicKey = publicKeyPath ? readFileSync(publicKeyPath, 'utf8') : undefined;
        const keyring = usableKeyMap(home);
        const index = await fetchIndex(url, { publicKey, keys: keyring });
        if (!index.revocationFeed) throw new Error('索引没有 revocationFeed，无法订阅撤回推送');
        console.log('订阅撤回推送: ' + index.revocationFeed);
        const controller = new AbortController();
        process.once('SIGINT', () => controller.abort());
        process.once('SIGTERM', () => controller.abort());
        const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
        let backoff = 1000;
        while (!controller.signal.aborted) {
          try {
            const res = await fetch(index.revocationFeed, { headers: { Accept: 'text/event-stream' }, signal: controller.signal });
            if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
            console.log('撤回推送已连接');
            backoff = 1000;
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let event = 'message';
            let data = '';
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split('\n');
              buffer = lines.pop() ?? '';
              for (const rawLine of lines) {
                const line = rawLine.replace(/\r$/, '');
                if (line.startsWith('event:')) { event = line.slice(6).trim(); continue; }
                if (line.startsWith('data:')) { data += line.slice(5).trim(); continue; }
                if (line !== '') continue;
                if (!data) { event = 'message'; continue; }
                if (event === 'revocation' || event === 'index' || event === 'snapshot') {
                  try {
                    const snapshot = parseIndex(JSON.parse(data));
                    if (snapshot.signature) {
                      const key = publicKey ?? (snapshot.signature.keyId ? keyring.get(snapshot.signature.keyId) : undefined);
                      if (!key || !verifyIndexSignature(snapshot, key)) throw new Error('撤回快照签名校验失败');
                      snapshot.verified = true;
                    } else if (flagBool(flags, 'require-signature')) {
                      throw new Error('撤回快照未签名，拒绝');
                    }
                    saveIndexCache(home, url, snapshot);
                    console.log('撤回快照已更新: ' + (snapshot.revoked?.length ?? 0) + ' 条');
                  } catch (err) {
                    console.error('撤回快照处理失败: ' + (err instanceof Error ? err.message : String(err)));
                  }
                }
                event = 'message';
                data = '';
              }
            }
          } catch (err) {
            if (controller.signal.aborted) break;
            console.error('撤回推送断开: ' + (err instanceof Error ? err.message : String(err)));
          }
          if (controller.signal.aborted) break;
          console.log('撤回推送 ' + backoff + 'ms 后重连');
          await sleep(backoff);
          backoff = Math.min(backoff * 2, 30000);
        }
        return 0;
      }
      if (sub === 'revocations') {
        const hubUrl = _[2] ?? flagStr(flags, 'hub');
        const token = flagStr(flags, 'token') ?? process.env.AGENT_HUB_TOKEN;
        const keyPath = flagStr(flags, 'public-key');
        if (!hubUrl || !token || !keyPath) throw new Error('用法: agent-hub plugin revocations <hub-url> --token <token> --public-key <pem>');
        const res = await fetch(hubUrl.replace(/\/$/, '') + '/v1/plugins/revocations', { headers: { Authorization: 'Bearer ' + token } });
        if (!res.ok) throw new Error('拉取吊销列表失败: HTTP ' + res.status);
        const body = await res.json() as RevocationPayload & { signature?: { algorithm: 'ed25519'; value: string } };
        if (!body.signature) throw new Error('吊销列表未签名');
        if (!verifyRevocations(body, body.signature, readFileSync(keyPath, 'utf8'))) throw new Error('吊销列表签名校验失败');
        console.log('吊销列表验签通过: ' + body.plugins.length + ' 个插件, ' + body.keys.length + ' 个密钥');
        return 0;
      }
      if (sub === 'audit') {
        const action = _[2] ?? 'list';
        const events = loadIndexAudit(home);
        if (action === 'list') {
          if (events.length === 0) { console.log('（审计日志为空）'); return 0; }
          for (const row of events) console.log([row.at, row.event.padEnd(7), row.keyId.padEnd(24), (row.fingerprint ?? '').slice(0, 16)].join(' '));
          return 0;
        }
        if (action === 'push') {
          const hub = _[3] ?? flagStr(flags, 'hub');
          const token = flagStr(flags, 'token') ?? process.env.AGENT_HUB_TOKEN;
          if (!hub || !token) throw new Error('用法: agent-hub plugin audit push <hub-url> --token <token>');
          if (events.length === 0) { console.log('（没有可推送的审计事件）'); return 0; }
          const signedEvents = withAuditIds(events);
          const signKeyPath = flagStr(flags, 'sign-key');
          const auditPublicPath = flagStr(flags, 'audit-public-key');
          const signature = signKeyPath ? signAuditBatch(signedEvents, readFileSync(signKeyPath, 'utf8')) : undefined;
          if (signature && !auditPublicPath) throw new Error('--sign-key 需要同时提供 --audit-public-key');
          const headers: Record<string, string> = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
          const origin = flagStr(flags, 'origin');
          if (origin) headers['X-Quorum-Origin'] = origin;
          if (auditPublicPath) {
            const { createPublicKey } = await import('node:crypto');
            const der = createPublicKey(readFileSync(auditPublicPath, 'utf8')).export({ format: 'der', type: 'spki' });
            headers['X-Quorum-Audit-Key'] = Buffer.from(der).toString('base64');
          }
          const res = await fetch(hub.replace(/\/$/, '') + '/v1/plugins/audit', {
            method: 'POST',
            headers,
            body: JSON.stringify({ events: signedEvents, ...(signature ? { signature } : {}) }),
          });
          const body = await res.text();
          if (!res.ok) throw new Error('审计推送失败: HTTP ' + res.status + ' ' + body.slice(0, 200));
          console.log('已推送 ' + events.length + ' 条审计事件到 ' + hub);
          return 0;
        }
        throw new Error('未知 audit 子命令: ' + action + '（可用 list | push）');
      }
      if (sub === 'rating-edit') {
        const ratingId = _[2];
        const score = Number(_[3]);
        if (!ratingId || !Number.isInteger(score) || score < 1 || score > 5) throw new Error('用法: agent-hub plugin rating-edit <ratingId> <1..5> [--comment <text>]');
        const { url, token } = cliIdentity(home);
        await hub(url, token, '/v1/plugins/ratings/' + encodeURIComponent(ratingId), { method: 'PATCH', body: JSON.stringify({ rating: score, comment: flagStr(flags, 'comment') }) });
        console.log('评分已修改，重新进入审核');
        return 0;
      }
      if (sub === 'rating-delete') {
        const ratingId = _[2];
        if (!ratingId) throw new Error('用法: agent-hub plugin rating-delete <ratingId>');
        const { url, token } = cliIdentity(home);
        await hub(url, token, '/v1/plugins/ratings/' + encodeURIComponent(ratingId), { method: 'DELETE' });
        console.log('评分已删除');
        return 0;
      }
      if (sub === 'rate') {
        const pluginId = _[2];
        const score = Number(_[3]);
        if (!pluginId || !Number.isInteger(score) || score < 1 || score > 5) throw new Error('用法: agent-hub plugin rate <id> <1..5> [--comment <text>]');
        const { url, token } = cliIdentity(home);
        const body = await hub(url, token, '/v1/plugins/ratings', { method: 'POST', body: JSON.stringify({ pluginId, rating: score, comment: flagStr(flags, 'comment') }) });
        console.log('评分已提交，等待审核: ' + (body as { rating?: { ratingId?: string } }).rating?.ratingId);
        return 0;
      }
      if (sub === 'review') {
        const ratingId = _[2];
        const decision = _[3] === 'approve' ? 'approved' : _[3] === 'reject' ? 'rejected' : '';
        if (!ratingId || !decision) throw new Error('用法: agent-hub plugin review <ratingId> approve|reject');
        const { url, token } = cliIdentity(home);
        await hub(url, token, '/v1/plugins/ratings/review', { method: 'POST', body: JSON.stringify({ ratingId, decision }) });
        console.log('评分已' + (decision === 'approved' ? '通过' : '拒绝'));
        return 0;
      }
      if (sub === 'ratings') {
        const pluginId = _[2];
        if (!pluginId) throw new Error('用法: agent-hub plugin ratings <id>');
        const { url, token } = cliIdentity(home);
        const body = await hub(url, token, '/v1/plugins/ratings?pluginId=' + encodeURIComponent(pluginId));
        const summary = body as { average?: number; count?: number };
        console.log(pluginId + ': ' + (summary.average ?? 0) + ' / 5（' + (summary.count ?? 0) + ' 条已审核）');
        return 0;
      }
      if (sub === 'activate') {
        const installId = _[2];
        if (!installId) throw new Error('用法: agent-hub plugin activate <id>[@<version>]');
        const entry = activatePlugin(home, installId);
        console.log('已激活 ' + (entry.installId ?? entry.id) + '（' + entry.version + '）');
        return 0;
      }
      if (sub === 'add') {
        const source = _[2];
        if (!source) throw new Error('用法: agent-hub plugin add <dir> [--force] [--override-builtin]');
        const entry = addPlugin(home, source, { force: flagBool(flags, 'force'), overrideBuiltin: flagBool(flags, 'override-builtin') });
        console.log('已安装并信任插件 ' + entry.id + ' ' + entry.version);
        return 0;
      }
      if (sub === 'trust') {
        const id = _[2];
        if (!id) throw new Error('用法: agent-hub plugin trust <id> [--override-builtin]');
        const entry = trustPlugin(home, id, { overrideBuiltin: flagBool(flags, 'override-builtin') });
        console.log('已信任插件 ' + entry.id + ' ' + entry.version + '（manifest ' + entry.manifestSha256.slice(0, 12) + '…）');
        if (entry.webUrl) console.log('  已批准 web url: ' + entry.webUrl);
        const perms = Object.keys(entry.permissions ?? {});
        if (perms.length) console.log('  已批准权限: ' + perms.join(', '));
        return 0;
      }
      if (sub === 'remove') {
        const id = _[2];
        if (!id) throw new Error('用法: agent-hub plugin remove <id> [--install-id <installId>] [--keep-files]');
        // 多版本并存时用 --install-id 精确移除某一个版本；
        // 不带则移除该 id 的全部记录（旧行为）。
        const rawInstallId = flags['install-id'];
        const installId = typeof rawInstallId === 'string' && rawInstallId.trim() ? rawInstallId.trim() : undefined;
        const removed = removePlugin(home, id, { keepFiles: flagBool(flags, 'keep-files'), ...(installId ? { installId } : {}) });
        console.log(removed
          ? '已移除插件 ' + id + (installId ? '（版本 ' + installId + '）' : '')
          : '未找到插件 ' + id + (installId ? '（版本 ' + installId + '）' : ''));
        return 0;
      }
      if (sub === 'doctor') {
        const rows = listPlugins(home);
        if (rows.length === 0) { console.log('[OK]   没有插件'); return 0; }
        let bad = 0;
        for (const row of rows) {
          if (!row.trusted) {
            bad++;
            console.log('[FAIL] ' + row.id + ' — ' + (row.reason ?? '未知'));
            continue;
          }
          const cached = loadIndexCache(home);
          const revoked = cached ? isRevoked(cached.index, row.id, row.version) : undefined;
          if (revoked) {
            bad++;
            console.log('[FAIL] ' + row.id + ' ' + row.version + ' — 已被索引撤回' + (revoked.reason ? '：' + revoked.reason : ''));
            continue;
          }
          console.log('[OK]   ' + row.id + ' ' + row.version);
          // 二进制入口额外检查 macOS 签名/公证；脚本与 WASI 不适用。
          try {
            const manifest = readManifest(joinPath(pluginRoot(home), row.id));
            const entry = manifest.entry?.runtime === 'binary'
              ? (manifest.entry.targets?.[process.platform === 'darwin' ? 'darwin-' + (process.arch === 'arm64' ? 'arm64' : 'x64') : process.platform + '-' + process.arch] ?? manifest.entry.command)
              : null;
            if (entry) {
              const sig = verifyPluginSignature(joinPath(pluginRoot(home), row.id, entry));
              if (sig.applicable) {
                if (sig.signed && sig.notarized) console.log('       签名/公证: OK');
                else { console.log('       签名/公证: ' + (sig.signed ? '已签名但未通过公证/评估' : '未签名或签名无效') + (sig.detail ? ' · ' + sig.detail.slice(0, 160) : '')); }
              }
            }
          } catch { /* doctor 不因单插件异常中断 */ }
        }
        return bad === 0 ? 0 : 1;
      }
      throw new Error('未知 plugin 子命令: ' + sub + '（可用 list | trust | remove | doctor）');
    }

    case 'agents': {
      const { url, token } = cliIdentity(home);
      const r = (await hub(url, token, '/v1/agents')) as { agents: Array<Record<string, unknown>> };
      if (r.agents.length === 0) {
        console.log('（还没有注册任何 Agent；用 agent-hub agent add --id X --runtime claude 添加）');
        return 0;
      }
      for (const a of r.agents) {
        console.log([
          String(a.id).padEnd(18),
          ('[' + a.runtime + ']').padEnd(10),
          a.wake_mode === 'manual' ? 'manual ' : 'consult',
          String(a.role ?? 'member').padEnd(8),
          String(a.display_name ?? ''),
        ].join(' '));
      }
      return 0;
    }

    case 'hosts': {
      // 本机探测：纯本地扫描，不连 Hub（--json 供壳层消费）
      const cfg = loadConfig(home);
      const scan = scanHosts(cfg.shell?.defaultTerminal ?? 'warp', home);
      // 已配置的执行宿主：本地恒可达；远端跑一次 echo 探活（BatchMode，失败即报错不挂起）。
      // --no-probe 供脚本/壳层轮询 --json 时跳过可达性探测，避免被不可达主机各拖 5s。
      // --json 是脚本/壳层轮询路径：默认不探活（避免被不可达主机各拖 5s），需显式 --probe 才探活；
      // 交互式 hosts 仍默认探活，--no-probe 可关。
      const noProbe = flagBool(flags, 'no-probe') || (flagBool(flags, 'json') && !flagBool(flags, 'probe'));
      const configuredHosts = (cfg.hosts ?? []).map((h) => {
        const isLocal = h.kind === 'local';
        const probed = !noProbe && !isLocal; // 只对远端、且未跳过时真正探活
        const p = probed ? probeHost(h) : { ok: isLocal, detail: noProbe && !isLocal ? 'skipped' : 'local' };
        // reachable: null 表示「未探测」，与「探测失败(false)」明确区分，避免壳层把未探测误判为不可达。
        return { id: h.id, kind: h.kind, target: h.target ?? null, cwd: h.cwd ?? null, displayName: h.displayName ?? h.id, probed, reachable: probed || isLocal ? p.ok : null, detail: p.detail };
      });
      if (flagBool(flags, 'json')) {
        console.log(JSON.stringify({ ...scan, configuredHosts }, null, 2));
        return 0;
      }
      console.log('本机探测（' + scan.platform + '）· 默认终端: ' + scan.defaultTerminal);
      console.log('终端:');
      for (const t of scan.terminals) {
        console.log('  ' + (t.installed ? '[x] ' : '[ ] ') + t.id.padEnd(10) + t.name + (t.installed ? '  ' + t.appPath : ''));
      }
      console.log('Agent CLI:');
      for (const a of scan.agents) {
        console.log('  ' + (a.installed ? '[x] ' : '[ ] ') + a.id.padEnd(10) + a.command + (a.version ? '  ' + a.version : ''));
      }
      console.log('执行宿主:');
      for (const h of configuredHosts) {
        const mark = h.reachable === null ? '[?] ' : h.reachable ? '[x] ' : '[ ] ';
        const where = h.kind === 'local' ? '本机' : (h.target ?? '') + (h.cwd ? ':' + h.cwd : '');
        console.log('  ' + mark + h.id.padEnd(12) + where + (h.reachable === true ? '' : '  — ' + h.detail));
      }
      return 0;
    }

    case 'agent': {
      const sub = _[1];
      if (sub === 'add') {
        const id = flagStr(flags, 'id');
        if (!id) { console.error('缺少 --id'); return 2; }
        const cfg = loadConfig(home);
        const runtime = (flagStr(flags, 'runtime') ?? 'generic') as Runtime;
        const wakeMode = flagStr(flags, 'wake-mode') === 'manual' ? 'manual' : 'consult';
        let wake: WakeSpec | undefined;
        const cmdline = flagStr(flags, 'command');
        if (cmdline) {
          wake = {
            command: cmdline,
            args: flagStr(flags, 'args') ? flagStr(flags, 'args')!.split(' ') : [],
            stdinPrompt: !flagBool(flags, 'no-stdin'),
            parse: (flagStr(flags, 'parse') ?? 'raw') as WakeSpec['parse'],
            pty: flagBool(flags, 'pty') || undefined,
          };
        }
        const roleFlag = flagStr(flags, 'role');
        // --role quorum|steward|human：steward 是 quorum 的旧名，这里就归一成 quorum
        const roleArg = roleFlag === 'quorum' || roleFlag === 'steward' ? 'quorum' : roleFlag === 'human' ? 'human' : undefined;
        let result: RegisterAgentResult;
        try {
          result = registerAgent(
            cfg,
            {
              id,
              runtime,
              displayName: flagStr(flags, 'name'),
              cwd: flagStr(flags, 'cwd'),
              wakeMode,
              wake,
              role: roleArg,
              dispatchable: flags['no-dispatch'] === true ? false : undefined,
              skills: flagStr(flags, 'skills') ? flagStr(flags, 'skills')!.split(',').map((s) => s.trim()) : undefined,
            },
            { installMcp: !flagBool(flags, 'no-mcp') },
          );
        } catch (err) {
          console.error(formatCliError(err));
          return 2;
        }
        const { agent, mcp } = result;
        console.log('已注册 Agent: ' + agent.id + '（' + agent.runtime + ' / ' + agent.wakeMode + '）');
        console.log('  token: ' + (flagBool(flags, 'show-token') ? agent.token : maskToken(agent.token)));
        if (!flagBool(flags, 'show-token')) console.log('  （完整 token 见 hub.json；--show-token 可显示）');
        console.log('  配置: ' + configPath(home));
        if (mcp.error) console.error('  MCP:  失败 — ' + mcp.error);
        else if (mcp.refreshed) console.log('  MCP:  已刷新接入 → ' + (mcp.file ?? mcp.key ?? ''));
        else if (mcp.installed) console.log('  MCP:  已自动接入 → ' + (mcp.file ?? mcp.key ?? ''));
        else if (mcp.reused) console.log('  MCP:  ' + (mcp.reason ?? '复用现有接入'));
        else if (mcp.reason) console.log('  MCP:  ' + mcp.reason);
        if (mcp.warning) console.warn('  提示: ' + mcp.warning);
        const id2 = cliIdentity(home);
        await pokeReload(id2.url, id2.token);
        return 0;
      }
      if (sub === 'rm') {
        const id = flagStr(flags, 'id');
        if (!id) { console.error('缺少 --id'); return 2; }
        const cfg = loadConfig(home);
        let result: UnregisterAgentResult;
        try {
          result = unregisterAgent(cfg, id, { uninstallMcp: !flagBool(flags, 'no-mcp') });
        } catch (err) {
          console.error(formatCliError(err));
          return 2;
        }
        console.log('已删除 Agent: ' + id);
        if (result.mcp.error) console.error('  MCP 卸载失败: ' + result.mcp.error);
        else if (result.mcp.removed) console.log('  MCP: 已卸载接入（' + (result.mcp.file ?? '') + '）');
        const id2 = cliIdentity(home);
        await pokeReload(id2.url, id2.token);
        return 0;
      }
      console.error('用法: agent-hub agent add|rm ...');
      return 2;
    }

    case 'ask': {
      const { url, token } = cliIdentity(home);
      const to = flagStr(flags, 'to');
      if (!to) { console.error('缺少 --to'); return 2; }
      let question = flagStr(flags, 'q') ?? '';
      const qFile = flagStr(flags, 'q-file');
      if (qFile) question = readFileSync(qFile, 'utf8');
      if (!question.trim()) { console.error('问题为空（--q 或 --q-file）'); return 2; }
      let context: Record<string, unknown> | undefined;
      const ctxFile = flagStr(flags, 'context-json');
      if (ctxFile) context = JSON.parse(readFileSync(ctxFile, 'utf8')) as Record<string, unknown>;
      const timeoutS = flagNum(flags, 'timeout-s');
      const started = Date.now();
      const r = (await hub(url, token, '/v1/ask', {
        method: 'POST',
        body: JSON.stringify({ to, question, context, timeout_s: timeoutS }),
      })) as { threadId: string; status: string; answer: string | null; from: string; elapsedMs: number };
      console.log('线程 ' + r.threadId + ' · 状态 ' + r.status + ' · 来自 ' + r.from + ' · ' + (Date.now() - started) + 'ms');
      if (r.answer) {
        console.log('---');
        console.log(r.answer);
      } else {
        console.log('（未拿到答复；用 agent-hub log --thread ' + r.threadId + ' 跟踪）');
      }
      return r.status === 'answered' ? 0 : 1;
    }

    case 'reply': {
      const { url, token } = cliIdentity(home);
      const threadId = flagStr(flags, 'thread');
      const text = flagStr(flags, 'text');
      if (!threadId || !text) { console.error('缺少 --thread / --text'); return 2; }
      const r = await hub(url, token, '/v1/reply', { method: 'POST', body: JSON.stringify({ thread_id: threadId, text }) });
      console.log(JSON.stringify(r));
      return 0;
    }

    case 'close': {
      const { url, token } = cliIdentity(home);
      const threadId = flagStr(flags, 'thread');
      if (!threadId) { console.error('缺少 --thread'); return 2; }
      const r = await hub(url, token, '/v1/threads/' + encodeURIComponent(threadId) + '/close', {
        method: 'POST', body: JSON.stringify({ resolution: flagStr(flags, 'resolution') ?? 'closed' }),
      });
      console.log(JSON.stringify(r));
      return 0;
    }

    case 'thread': {
      const sub = _[1];
      if (sub === 'rm') {
        const { url, token } = cliIdentity(home);
        const threadId = flagStr(flags, 'id') ?? flagStr(flags, 'thread');
        if (!threadId) { console.error('缺少 --id'); return 2; }
        const r = (await hub(url, token, '/v1/threads/' + encodeURIComponent(threadId), { method: 'DELETE' })) as { ok: boolean; deleted: boolean };
        console.log(r.deleted ? '已删除线程: ' + threadId : '线程不存在: ' + threadId);
        return r.deleted ? 0 : 1;
      }
      console.error('用法: agent-hub thread rm --id THR');
      return 2;
    }

    case 'channel': {
      const sub = _[1];
      if (sub === 'clear') {
        const { url, token } = cliIdentity(home);
        const r = (await hub(url, token, '/v1/group/messages/clear', { method: 'POST' })) as { ok: boolean; cleared: number };
        console.log('已清空群聊频道：' + r.cleared + ' 条消息');
        return 0;
      }
      console.error('用法: agent-hub channel clear');
      return 2;
    }

    case 'threads': {
      const { url, token } = cliIdentity(home);
      if (_[1] === 'clear') {
        // 批量删除已结束的线程（completed / canceled / failed）；会诊中的线程 Hub 侧会拒绝
        const list = (await hub(url, token, '/v1/threads?limit=500')) as { threads: Array<Record<string, unknown>> };
        const ended = new Set(['completed', 'canceled', 'failed']);
        const targets = list.threads.filter((t) => ended.has(String(t.status)));
        if (targets.length === 0) { console.log('没有可删除的已结束线程'); return 0; }
        let ok = 0;
        for (const t of targets) {
          try {
            const res = (await hub(url, token, '/v1/threads/' + encodeURIComponent(String(t.id)), { method: 'DELETE' })) as { deleted?: boolean };
            if (res.deleted) ok++;
          } catch (err) {
            console.error('删除失败 ' + String(t.id) + ': ' + (err as Error).message);
          }
        }
        console.log('已删除 ' + ok + '/' + targets.length + ' 个已结束线程');
        return 0;
      }
      const r = (await hub(url, token, '/v1/threads?limit=' + (flagNum(flags, 'limit') ?? 20))) as { threads: Array<Record<string, unknown>> };
      for (const t of r.threads) {
        console.log([
          String(t.id).padEnd(22),
          String(t.status).padEnd(10),
          String(t.fromAgent) + ' -> ' + String(t.toAgent),
          String(t.title ?? '').slice(0, 40),
        ].join('  '));
      }
      return 0;
    }

    case 'log': {
      const { url, token } = cliIdentity(home);
      const threadId = flagStr(flags, 'thread');
      if (threadId) {
        const r = (await hub(url, token, '/v1/threads/' + encodeURIComponent(threadId))) as { thread: Record<string, unknown>; messages: Array<Record<string, unknown>> };
        console.log('线程 ' + r.thread.id + ' [' + r.thread.status + '] ' + r.thread.fromAgent + ' -> ' + r.thread.toAgent);
        for (const m of r.messages) {
          console.log('');
          console.log('[' + localClock(m.createdAt) + '] ' + m.from + ' (' + m.type + '/' + m.status + '):');
          console.log(String(m.text));
        }
        return 0;
      }
      // 事件流
      if (flagBool(flags, 'follow')) {
        const res = await fetch(url + '/v1/events', { headers: { Authorization: 'Bearer ' + token } });
        if (!res.ok || !res.body) throw new Error('无法订阅事件流');
        console.log('（Ctrl-C 退出）');
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let idx: number;
          while ((idx = buf.indexOf('\n\n')) >= 0) {
            const frame = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            const line = frame.split('\n').find((l) => l.startsWith('data: '));
            if (!line) continue;
            const ev = JSON.parse(line.slice(6)) as { ts: string; kind: string; threadId: string | null; agentId: string | null; detail: Record<string, unknown> };
            console.log(localClock(ev.ts) + '  ' + ev.kind.padEnd(18) + (ev.threadId ?? '-') + '  ' + JSON.stringify(ev.detail));
          }
        }
        return 0;
      }
      const r = (await hub(url, token, '/v1/events/history?since=' + (flagNum(flags, 'since') ?? 0))) as { events: Array<Record<string, unknown>> };
      for (const ev of r.events) {
        console.log(localClock(ev.ts) + '  ' + String(ev.kind).padEnd(18) + String(ev.threadId ?? '-') + '  ' + JSON.stringify(ev.detail));
      }
      return 0;
    }

    case 'chat': {
      const { url, token } = cliIdentity(home);
      const limit = flagNum(flags, 'limit') ?? 60;
      const r = (await hub(url, token, '/v1/group/messages?limit=' + limit)) as {
        group_messages: Array<{ from: string; text: string; createdAt: string }>;
        messages: Array<{ from: string; threadId: string; type: string; text: string; createdAt: string }>;
      };
      // 显示名优先：群主对外的名字是 Quorum，内部 id 仍是 steward
      const names: Record<string, string> = {};
      try {
        const agents = (await hub(url, token, '/v1/agents')) as { agents: Array<{ id: string; display_name: string }> };
        for (const a of agents.agents) names[a.id] = a.display_name || a.id;
      } catch { /* 拿不到显示名就退回 id */ }
      const label = (id: string): string => names[id] ?? id;
      const rows = [
        ...r.group_messages.map((m) => ({ at: m.createdAt, from: m.from, kind: '群聊', text: m.text, thread: '' })),
        ...r.messages.map((m) => ({ at: m.createdAt, from: m.from, kind: m.type, text: m.text, thread: m.threadId })),
      ].sort((a, b) => a.at.localeCompare(b.at));
      for (const row of rows) {
        const where = row.thread ? ' [' + row.thread + ']' : ' [群聊]';
        console.log('[' + localClock(row.at) + ']' + where + ' ' + label(row.from) + ' (' + row.kind + '):');
        console.log(row.text.split('\n').slice(0, 8).join('\n'));
        console.log('');
      }
      return 0;
    }

    case 'say': {
      const { url, token } = cliIdentity(home);
      const text = flagStr(flags, 'text');
      if (!text) { console.error('缺少 --text'); return 2; }
      const r = (await hub(url, token, '/v1/group/messages', { method: 'POST', body: JSON.stringify({ text }) })) as { message: { id: string } };
      console.log('已发到群聊: ' + r.message.id + '（提到 @Quorum 会触发群主巡检）');
      return 0;
    }

    case 'note': {
      const { url, token } = cliIdentity(home);
      const threadId = flagStr(flags, 'thread');
      const text = flagStr(flags, 'text');
      if (!threadId || !text) { console.error('缺少 --thread / --text'); return 2; }
      const r = await hub(url, token, '/v1/threads/' + encodeURIComponent(threadId) + '/note', {
        method: 'POST', body: JSON.stringify({ text }),
      });
      console.log(JSON.stringify(r));
      return 0;
    }

    // quorum 是正式名；steward 是旧名，作为别名继续可用
    case 'quorum':
    case 'steward': {
      const sub = _[1] ?? 'status';
      if (sub === 'init') {
        const cfg = loadConfig(home);
        const id = flagStr(flags, 'id') ?? cfg.quorum.agentId;
        let agent = resolveAgent(cfg, id);
        if (!agent) {
          agent = makeAgent({
            id, runtime: 'pi', displayName: 'Quorum', role: 'quorum', wakeMode: 'consult',
            skills: ['调度', '分诊', '汇总', '风险提示'], dispatchable: false,
            wake: defaultWakeSpec('pi'),
          });
          cfg.agents.push(agent);
          console.log('已创建群主 Agent: ' + id + '（对外名称 Quorum）');
        } else {
          const wasRuntime = agent.runtime;
          agent.role = 'quorum';
          agent.dispatchable = false;
          agent.runtime = 'pi';
          if (wasRuntime !== 'pi' || !agent.wake?.command) agent.wake = defaultWakeSpec('pi');
          console.log('已更新群主 Agent: ' + id + '（对外名称 Quorum）');
        }
        const piCli = flagStr(flags, 'pi');
        if (piCli) agent.wake = { ...agent.wake, command: piCli };
        cfg.quorum.agentId = id;
        const model = flagStr(flags, 'model');
        const provider = flagStr(flags, 'provider');
        if (model) cfg.quorum.model = model;
        if (provider) cfg.quorum.provider = provider;
        if (!flagBool(flags, 'keep-disabled')) cfg.quorum.enabled = true;
        saveConfig(cfg);
        const me = cliIdentity(home);
        await pokeReload(me.url, me.token);
        console.log('  runtime: pi（' + (flagStr(flags, 'model') ?? cfg.quorum.model ?? '使用 pi 当前模型') + '）');
        console.log('  模式:    ' + cfg.quorum.mode + '，启用: ' + (cfg.quorum.enabled ? '是' : '否'));
        console.log('  配置:    ' + configPath(home));
        console.log('  pi:      ' + (flagStr(flags, 'pi') ?? 'vendor/pi 源码构建产物'));
        return 0;
      }

      if (sub === 'enable' || sub === 'disable') {
        const cfg = loadConfig(home);
        cfg.quorum.enabled = sub === 'enable';
        saveConfig(cfg);
        const me = cliIdentity(home);
        await pokeReload(me.url, me.token);
        console.log('Quorum 已' + (sub === 'enable' ? '启用' : '停用') + '（' + cfg.quorum.agentId + ' / ' + cfg.quorum.mode + '）');
        return 0;
      }

      if (sub === 'review') {
        const { url, token } = cliIdentity(home);
        const r = (await hub(url, token, '/v1/quorum/review', {
          method: 'POST',
          body: JSON.stringify({ wait: true, reason: flagStr(flags, 'reason') ?? 'manual' }),
        })) as Record<string, unknown>;
        console.log(JSON.stringify(r, null, 2));
        return r.ok ? 0 : 1;
      }

      if (sub === 'browse') {
        const mode = _[2];
        if (mode !== 'on' && mode !== 'off') {
          console.error('用法: agent-hub quorum browse on|off');
          return 2;
        }
        const { url, token } = cliIdentity(home);
        const r = (await hub(url, token, '/v1/quorum/config', {
          method: 'POST',
          body: JSON.stringify({ browse: { enabled: mode === 'on' } }),
        })) as { quorum?: { browse?: { enabled?: boolean } }; browse_sync_error?: string };
        const confirmed = r.quorum?.browse?.enabled === (mode === 'on');
        if (!confirmed) {
          console.error('中继开关写入后回执不匹配，请 agent-hub quorum status 核对');
          return 1;
        }
        if (r.browse_sync_error) {
          console.error('配置已' + (mode === 'on' ? '开启' : '关闭') + '，但 mcp.json 未同步：' + r.browse_sync_error);
          console.error('请检查 ' + home + ' 可写后重试 agent-hub quorum browse ' + mode);
          return 1;
        }
        console.log('浏览器中继已' + (mode === 'on' ? '开启' : '关闭') + '（配置与 mcp.json 一致）');
        return 0;
      }

      if (sub === 'status') {
        const { url, token } = cliIdentity(home);
        const r = await hub(url, token, '/v1/quorum/status');
        console.log(JSON.stringify(r, null, 2));
        return 0;
      }

      console.error('用法: agent-hub quorum init|status|review|enable|disable（steward 为旧名别名）');
      return 2;
    }

    case 'install': {
      const id = flagStr(flags, 'agent') ?? 'human';
      let target: InstallTarget;
      let transport: InstallTransport;
      try {
        target = parseInstallTarget(flagStr(flags, 'target'));
        transport = parseInstallTransport(flagStr(flags, 'transport'));
      } catch (err) {
        console.error((err as Error).message);
        return 2;
      }
      const cfg = loadConfig(home);
      const agent = resolveAgent(cfg, id);
      if (!agent) { console.error('Agent 不存在: ' + id + '（先 agent add）'); return 2; }
      const url = hubUrlFromFlags(flags, home);
      const sessionKey = flagStr(flags, 'session-key');
      if (sessionKey && !/^[A-Za-z0-9._-]+$/.test(sessionKey)) {
        console.error('--session-key 只能包含字母数字 . _ -');
        return 2;
      }
      if (sessionKey && target !== 'opencode') {
        console.error('--session-key 仅用于 opencode 多会话隔离');
        return 2;
      }
      // --print 与 --dry-run 一样只预览不写：此前 print 没传 dryRun，会真的改目标文件。
      const dryRun = flagBool(flags, 'dry-run');
      const print = flagBool(flags, 'print');
      const previewOnly = dryRun || print;
      let r;
      try {
        r = installMcp({ target, agent, hubUrl: url, profile: flagStr(flags, 'profile'), transport, sessionKey, dryRun: previewOnly });
      } catch (err) {
        console.error((err as Error).message);
        return 2;
      }
      console.log('目标文件: ' + r.file);
      if (r.backup) console.log('备份:     ' + r.backup);
      if (previewOnly) {
        console.log(print && !dryRun ? '（仅预览，未写入）' : '（dry-run，未写入）');
        console.log(r.preview);
        return 0;
      }
      console.log('已写入 MCP 配置（' + (r.key ?? (r.keys && r.keys.length ? r.keys.join(', ') : (r.key || 'quorum')) ?? 'quorum') + '）。重启该 Agent 的会话后生效。');
      console.log(r.preview);
      return 0;
    }

    case 'uninstall': {
      let target: InstallTarget;
      try { target = parseInstallTarget(flagStr(flags, 'target')); } catch (err) {
        console.error((err as Error).message);
        return 2;
      }
      // F27: --agent 指定时只摘除该 Agent 的接入，保留同运行时其他 Agent 的配置。
      const r = uninstallMcp(target, flagStr(flags, 'profile'), flagStr(flags, 'session-key'), flagStr(flags, 'agent'));
      console.log(r.changed ? '已从 ' + r.file + ' 移除 agent-hub 配置（原文件已备份）' : r.file + ' 中没有 agent-hub 配置');
      return 0;
    }

    case 'rollback': {
      let target: InstallTarget;
      try { target = parseInstallTarget(flagStr(flags, 'target')); } catch (err) {
        console.error((err as Error).message);
        return 2;
      }
      const r = rollback(target, flagStr(flags, 'profile'));
      console.log('已回滚 ' + r.file + ' <- ' + r.restored);
      return 0;
    }

    case 'stop': {
      const { url, token } = cliIdentity(home);
      const r = (await hub(url, token, '/v1/stop', { method: 'POST', body: '{}' })) as { killed: number };
      console.log('急停完成：杀掉 ' + r.killed + ' 个会诊实例');
      return 0;
    }

    case 'service': {
      const sub = _[1] ?? 'status';
      const port = flagNum(flags, 'port');
      const plistDir = flagStr(flags, 'plist-dir');
      const dryRun = flagBool(flags, 'dry-run');
      const print = flagBool(flags, 'print');
      if (sub === 'install') {
        const fromApp = flagBool(flags, 'from-app') || flagBool(flags, 'launch-from-app');
        const r = await installService({ home, port, plistDir, dryRun, print, launchFromApp: fromApp });
        if (!r.ok) {
          console.error('服务安装失败：' + r.error);
          return 1;
        }
        if (dryRun || print) {
          console.log(r.text);
          return 0;
        }
        console.log('已安装 LaunchAgent：' + r.label);
        console.log('plist: ' + r.plistPath);
        const health = await waitForHealth(port ?? peekPort(home), 8000);
        console.log(health ? 'Hub 已启动：v' + health.version + ' · ' + health.agents + ' 个 Agent' : '服务已加载，但 Hub 8 秒内未就绪；用 agent-hub service logs 查看日志');
        console.log('日志: ' + home + '/logs/hub.out.log / hub.err.log');
        return health ? 0 : 1;
      }
      if (sub === 'print') {
        const { spec } = buildServiceSpec(home, { port, plistDir });
        console.log(buildLaunchAgentPlist(spec));
        return 0;
      }
      if (sub === 'uninstall') {
        const r = uninstallService(home, plistDir);
        if (!r.ok) { console.error('卸载失败：' + r.error); return 1; }
        console.log('已卸载 LaunchAgent：' + r.label + '（plist 已删除）');
        return 0;
      }
      if (sub === 'restart') {
        const r = await restartService(home, { port, plistDir });
        if (!r.ok) { console.error('重启失败：' + r.error); return 1; }
        console.log('服务已重启：' + r.label + ' · Hub 在线');
        return 0;
      }
      if (sub === 'start') {
        const r = startService(home, plistDir);
        if (!r.ok) { console.error('启动失败：' + r.error); return 1; }
        const health = await waitForHealth(port ?? peekPort(home), 8000);
        console.log('服务已启动：' + r.label + (health ? ' · Hub 在线' : ' · Hub 未就绪'));
        return health ? 0 : 1;
      }
      if (sub === 'stop') {
        const r = stopService(home, plistDir);
        if (!r.ok) { console.error('停止失败：' + r.error); return 1; }
        console.log('服务已停止：' + r.label + '（plist 保留，未启动不会被重新拉起）');
        return 0;
      }
      if (sub === 'logs') {
        const s = await serviceStatus(home, { port, plistDir });
        console.log('stdout: ' + s.outLog);
        console.log('stderr: ' + s.errLog);
        return 0;
      }
      if (sub === 'status') {
        const s = await serviceStatus(home, { port, plistDir });
        console.log('服务: ' + s.label);
        console.log('  plist: ' + (s.installed ? '已安装' : '未安装') + ' · launchd: ' + (s.loaded ? '已加载' : '未加载'));
        console.log('  Hub: ' + (s.online ? '在线' : '离线') + (s.health ? ' · v' + s.health.version + ' · ' + s.health.agents + ' 个 Agent' : ''));
        console.log('  日志: ' + s.outLog);
        return s.online ? 0 : 1;
      }
      console.error('用法: agent-hub service install|uninstall|start|stop|restart|status|logs [--dry-run|--print] [--home DIR]');
      return 2;
    }

    case 'doctor': {
      const result = await runDoctor(home, { json: flagBool(flags, 'json') });
      if (flagBool(flags, 'json')) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        for (const c of result.checks) {
          console.log(DOCTOR_LEVEL_TAG[c.level] + ' ' + c.id + ': ' + c.message);
        }
        console.log('');
        console.log(result.ok ? '自检通过（无 FAIL 项）' : '自检存在 FAIL 项，先处理上面标红的项');
        console.log('home: ' + home);
        console.log('配置: ' + configPath(home));
      }
      return result.ok ? 0 : 1;
    }

    default:
      console.error('未知命令: ' + cmd);
      printHelp();
      return 2;
  }
}

function printHelp(): void {
  console.log(`agent-hub ${HUB_VERSION} — 跨厂商 AI Agent 协作总线（P0 最小 MVP）

用法：
  agent-hub serve [--port 7676] [--home DIR]     启动 Hub 守护进程（REST + SSE）
  agent-hub mcp                                   MCP stdio 垫片（由 Agent 运行时的 MCP 配置拉起）
  agent-hub doctor [--json]                      交付前自检（Node/dist/配置/pi/中继/服务/壳）
  agent-hub sessions list [--limit N]            列出持久会话（运行中 / 已完成）
  agent-hub sessions output <id> [--offset N]    回放会话 stdout（按字节偏移续读）
  agent-hub events rebuild [--dry-run] [--reset] 重放决策事件重建投影（先备份 hub.db）
  agent-hub events log [--since N] [--limit N]   查看决策事件日志
  agent-hub events actions [--limit N]          查看群主动作投影
  agent-hub events archive [--keep-days N|--before ISO] [--out FILE] [--apply]
                                                归档窗口外决策事件（默认 dry-run）
  agent-hub service install|uninstall|start|stop|restart|status|logs [--dry-run|--print]
                                                  macOS LaunchAgent 服务化（开机/崩溃拉起）
  agent-hub agents                               列出已注册 Agent
  agent-hub agent add --id ID --runtime claude [--cwd DIR] [--wake-mode consult|manual]
                   [--command CMD --args "..."] [--pty] [--skills a,b] [--name 名字] [--no-mcp] [--show-token]
  agent-hub agent rm --id ID [--no-mcp]
  agent-hub ask --to ID --q "问题" [--context-json FILE] [--timeout-s 120]
  agent-hub reply --thread THR --text "答案"      人工回复（网页版 AI 半自动链路）
  agent-hub close --thread THR --resolution adopted
  agent-hub thread rm --id THR              删除线程（不可恢复）
  agent-hub threads clear                   批量删除已结束线程（不可恢复）
  agent-hub channel clear                   清空群聊频道消息（不可恢复）
  agent-hub threads [--limit 20]
  agent-hub log [--thread THR] [--follow]         群聊式日志
  agent-hub chat [--limit 60]                     合并群聊视图（频道 + 各线程消息）
  agent-hub say --text "…"                        在群聊频道发言（@Quorum 触发群主）
  agent-hub note --thread THR --text "…"          在线程里贴条
  agent-hub quorum init [--model M] [--provider P] [--id quorum] [--keep-disabled]
  agent-hub quorum status|review|enable|disable  群主 Quorum：状态 / 手动巡检 / 开关
  agent-hub quorum browse on|off                  开/关浏览器中继（写入 Hub 配置并热生效）
                   （steward 是旧名，以上命令写成 steward 同样有效）
  agent-hub install --agent ID --target dsh|claude|codex|opencode [--transport http|stdio]
                   [--profile desktop] [--session-key ID] [--dry-run|--print]
  agent-hub uninstall --target dsh|claude|codex|opencode [--profile desktop] [--session-key ID]
  agent-hub rollback --target dsh|claude|codex|opencode [--profile desktop]
  agent-hub stop                                  急停：杀掉所有会诊实例

环境变量：AGENT_HUB_HOME（配置目录，默认 ~/.agent-hub）
`);
}
