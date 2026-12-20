/**
 * 跨 Hub 审计自动同步：定时从 peer 的 export 拉取，再导入本地 import 去重。
 *
 * 环境变量：
 *   QUORUM_AUDIT_SYNC_PEERS=https://a|tokenA,https://b|tokenB
 *   QUORUM_AUDIT_SYNC_INTERVAL_S=60
 */
import { loadConfig, resolveAgent } from './config.js';

export interface AuditSyncOptions {
  home: string;
  port: number;
  peers?: Array<{ url: string; token: string }>;
  intervalS?: number;
  log?: (message: string) => void;
}

function parsePeers(raw: string | undefined): Array<{ url: string; token: string }> {
  if (!raw) return [];
  return raw.split(',').map((item) => {
    const [url, token] = item.trim().split('|');
    return { url: (url ?? '').replace(/\/$/, ''), token: token ?? '' };
  }).filter((peer) => /^https?:\/\//.test(peer.url));
}

export function auditSyncPeersFromEnv(): Array<{ url: string; token: string }> {
  return parsePeers(process.env.QUORUM_AUDIT_SYNC_PEERS);
}

export function startAuditSync(options: AuditSyncOptions): () => void {
  const peers = options.peers ?? [];
  if (peers.length === 0) return () => {};
  const configuredInterval = options.intervalS ?? Number(process.env.QUORUM_AUDIT_SYNC_INTERVAL_S ?? 60);
  const intervalS = Number.isFinite(configuredInterval) && configuredInterval > 0 ? Math.max(5, configuredInterval) : 60;
  const log = options.log ?? ((message) => console.log('[agent-hub] audit-sync: ' + message));
  let stopped = false;
  let running = false;
  let timer: NodeJS.Timeout | null = null;
  const controller = new AbortController();
  const requestSignal = (): AbortSignal => AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
  const localUrl = 'http://127.0.0.1:' + options.port;
  const cursors = new Map<string, { pull: number; push: number }>();

  const syncPages = async (args: {
    label: 'pull' | 'push';
    exportUrl: string;
    importUrl: string;
    exportToken: string;
    importToken: string;
    source: string;
    peerUrl: string;
    cursor: 'pull' | 'push';
  }): Promise<void> => {
    let since = cursors.get(args.peerUrl)?.[args.cursor] ?? 0;
    while (!stopped) {
      const res = await fetch(args.exportUrl + '/v1/plugins/audit/export?since=' + since, {
        headers: { Authorization: 'Bearer ' + args.exportToken },
        signal: requestSignal(),
      });
      if (!res.ok) throw new Error('export HTTP ' + res.status);
      if (stopped) return;
      const body = await res.json() as { events?: unknown[]; count?: number; head?: number };
      if (!Array.isArray(body.events) || body.events.length === 0) return;

      const imported = await fetch(args.importUrl + '/v1/plugins/audit/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + args.importToken },
        body: JSON.stringify({ source: args.source, rows: body.events }),
        signal: requestSignal(),
      });
      if (!imported.ok) throw new Error('import HTTP ' + imported.status);
      if (stopped) return;
      const result = await imported.json() as { received?: number; duplicates?: number; conflicts?: number };
      log(args.label + ' ' + (args.label === 'pull' ? args.exportUrl : args.importUrl) + ' received=' + (result.received ?? 0) + ' duplicates=' + (result.duplicates ?? 0) + ' conflicts=' + (result.conflicts ?? 0));

      const lastSeq = body.events.reduce<number>((max, row) => {
        const seq = row && typeof row === 'object' ? Number((row as { seq?: unknown }).seq) : 0;
        return Number.isFinite(seq) ? Math.max(max, seq) : max;
      }, since);
      const count = Number(body.count);
      const head = Number(body.head);
      // count 大于本页条数说明 export 被截断；只能推进到本页末尾，不能跳到 head。
      const next = Number.isFinite(count) && count > body.events.length
        ? lastSeq
        : Math.max(lastSeq, Number.isFinite(head) ? head : since);
      const state = cursors.get(args.peerUrl) ?? { pull: 0, push: 0 };
      state[args.cursor] = Math.max(state[args.cursor], next);
      cursors.set(args.peerUrl, state);
      if (next <= since) return;
      since = next;
      if (!Number.isFinite(count) || count <= body.events.length) return;
    }
  };

  const tick = async (): Promise<void> => {
    if (stopped || running) return;
    running = true;
    try {
      const cfg = loadConfig(options.home);
      const human = resolveAgent(cfg, 'human');
      if (!human) return;
      for (const peer of peers) {
        if (peer.url === localUrl) continue;
        try {
          await syncPages({
            label: 'pull', exportUrl: peer.url, importUrl: localUrl,
            exportToken: peer.token, importToken: human.token, source: peer.url, peerUrl: peer.url, cursor: 'pull',
          });
          // 双向：把本地事件推回 peer；peer 按 id 去重并报告冲突。
          await syncPages({
            label: 'push', exportUrl: localUrl, importUrl: peer.url,
            exportToken: human.token, importToken: peer.token, source: localUrl, peerUrl: peer.url, cursor: 'push',
          });
        } catch (err) {
          log('peer ' + peer.url + ' 同步失败: ' + (err instanceof Error ? err.message : String(err)));
        }
      }
    } catch (err) {
      log('同步失败: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      running = false;
    }
  };

  timer = setInterval(() => { void tick(); }, intervalS * 1000);
  setTimeout(() => { void tick(); }, 2000);
  return () => {
    stopped = true;
    controller.abort();
    if (timer) clearInterval(timer);
    timer = null;
  };
}
