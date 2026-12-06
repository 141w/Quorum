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
  const intervalS = Math.max(5, options.intervalS ?? Number(process.env.QUORUM_AUDIT_SYNC_INTERVAL_S ?? 60));
  const log = options.log ?? ((message) => console.log('[agent-hub] audit-sync: ' + message));
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  const localUrl = 'http://127.0.0.1:' + options.port;

  const tick = async (): Promise<void> => {
    if (stopped) return;
    const cfg = loadConfig(options.home);
    const human = resolveAgent(cfg, 'human');
    if (!human) return;
    for (const peer of peers) {
      if (peer.url === localUrl) continue;
      try {
        const res = await fetch(peer.url + '/v1/plugins/audit/export?since=0', {
          headers: { Authorization: 'Bearer ' + peer.token },
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) throw new Error('export HTTP ' + res.status);
        const body = await res.json() as { events?: unknown[] };
        if (!Array.isArray(body.events) || body.events.length === 0) continue;
        const imported = await fetch(localUrl + '/v1/plugins/audit/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + human.token },
          body: JSON.stringify({ source: peer.url, rows: body.events }),
          signal: AbortSignal.timeout(15000),
        });
        if (!imported.ok) throw new Error('import HTTP ' + imported.status);
        const result = await imported.json() as { received?: number; duplicates?: number; conflicts?: number };
        log('pull ' + peer.url + ' received=' + (result.received ?? 0) + ' duplicates=' + (result.duplicates ?? 0) + ' conflicts=' + (result.conflicts ?? 0));

        // 双向：把本地事件推回 peer；peer 按 id 去重并报告冲突。
        const localExport = await fetch(localUrl + '/v1/plugins/audit/export?since=0', {
          headers: { Authorization: 'Bearer ' + human.token },
          signal: AbortSignal.timeout(15000),
        });
        if (!localExport.ok) throw new Error('local export HTTP ' + localExport.status);
        const localBody = await localExport.json() as { events?: unknown[] };
        if (Array.isArray(localBody.events) && localBody.events.length > 0) {
          const pushed = await fetch(peer.url + '/v1/plugins/audit/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + peer.token },
            body: JSON.stringify({ source: localUrl, rows: localBody.events }),
            signal: AbortSignal.timeout(15000),
          });
          if (!pushed.ok) throw new Error('push import HTTP ' + pushed.status);
          const pushedResult = await pushed.json() as { received?: number; duplicates?: number; conflicts?: number };
          log('push ' + peer.url + ' received=' + (pushedResult.received ?? 0) + ' duplicates=' + (pushedResult.duplicates ?? 0) + ' conflicts=' + (pushedResult.conflicts ?? 0));
        }
      } catch (err) {
        log('peer ' + peer.url + ' 同步失败: ' + (err instanceof Error ? err.message : String(err)));
      }
    }
  };

  timer = setInterval(() => { void tick(); }, intervalS * 1000);
  setTimeout(() => { void tick(); }, 2000);
  return () => {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = null;
  };
}
