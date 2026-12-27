#!/usr/bin/env node
/**
 * Agent Hub 入口。
 *   agent-hub serve   — 启动守护进程（REST + SSE）
 *   agent-hub mcp     — MCP stdio 垫片
 *   其余子命令见 cli.ts
 */
import { join } from 'node:path';
import { loadConfig, makeAgent, saveConfig, resolveAgent, HUB_VERSION } from './config.js';
import { Store } from './store.js';
import { Waker } from './waker.js';
import { SessionDaemon } from './session-daemon.js';
import { Router, type EventSink } from './router.js';
import { Quorum } from './quorum.js';
import { createHttpServer, type HubServices } from './http.js';
import { Orchestrator } from './orchestration.js';
import { runCli, parseArgs, homeFromFlags } from './cli.js';
import { loadHomeEnv } from './env.js';
import { auditSyncPeersFromEnv, startAuditSync } from './audit-sync.js';
import { EventSink as DecisionSink } from './event-sink.js';
import { decisionCommandId, threadMessageEvent } from './event-kernel.js';
import { enqueueMessageReply, flushOutbound } from './connector-outbound.js';
import { startEffectWorker } from './effect-worker.js';
import { rebuildProjections } from './projection.js';
import { TranscriptSyncer } from './transcript-sync.js';

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const { _ } = parseArgs(argv);
  const cmd = _[0] ?? 'help';

  if (cmd === 'mcp') {
    await import('./mcp-shim.js');
    return 0; // 垫片常驻，由 stdio 驱动
  }

  if (cmd === 'serve') {
    const { flags } = parseArgs(argv);
    const home = homeFromFlags(flags);
    const env = loadHomeEnv(home);
    if (env.error) console.error('[agent-hub] env 读取失败: ' + env.error);
    else if (env.loaded.length > 0) console.log('[agent-hub] env: 已加载 ' + env.loaded.join(', ') + '（' + env.path + '）');
    const cfg = loadConfig(home);
    if (flags.port) cfg.port = Number(flags.port);

    // 引导：保证有一个 human Agent（CLI 与人工回复的身份）
    if (!resolveAgent(cfg, 'human')) {
      cfg.agents.push(makeAgent({ id: 'human', runtime: 'human', displayName: '人类观察员', wakeMode: 'manual', skills: ['审批', '转发'] }));
    }
    saveConfig(cfg);

    const store = new Store(join(home, 'hub.db'));
    const sessions = new SessionDaemon(home);
    const waker = new Waker({ home });
    // 事件广播：落审计表 + 推 SSE 客户端 + 通知 Quorum
    const sseClients = new Set<import('node:http').ServerResponse>();
    let quorum: Quorum | undefined;
    const broadcast: EventSink = (kind, threadId, agentId, detail) => {
      const ev = store.insertEvent(kind, threadId, agentId, detail);
      const payload = 'data: ' + JSON.stringify(ev) + '\n\n';
      for (const res of sseClients) {
        // 已断开但 close 事件还没到的连接先摘掉，避免 Set 里累积死连接。
        if (res.writableEnded || res.destroyed) { sseClients.delete(res); continue; }
        try { res.write(payload); } catch { sseClients.delete(res); }
      }
      quorum?.onEvent(kind, agentId, detail);
    };
    const router = new Router(cfg, store, waker, broadcast);
    const decisionSink = new DecisionSink(store);
    const orchestrator = new Orchestrator({ home, getConfig: () => services.cfg, store, router, waker, emit: broadcast, decisionSink, sessions });
    const services: HubServices = { cfg, store, router, waker, orchestrator, quorum: undefined as unknown as Quorum, sessions };
    const transcriptSyncer = new TranscriptSyncer(store, () => services.cfg, () => services.cfg.port);
    services.transcriptSyncer = transcriptSyncer;
    // 消息落库后写 thread.message 事件：幂等键用消息 id，重放不会重复。
    // 必须放在 services 声明之后：hook 内引用 services，提前会命中 TDZ 并被 catch 吞掉。
    store.onMessageInserted = (m) => {
      decisionSink.commit(
        { commandId: decisionCommandId('thread.message', m.threadId, m.id), kind: 'thread.message', aggregateId: m.threadId, payload: { id: m.id } },
        [threadMessageEvent(m)],
      );
      // 连接器出站：只有绑定了 reply_ref 的线程才外发（失败只记 outbox，不影响回合）。
      try { enqueueMessageReply(store, services.cfg.connectors ?? [], m); } catch (err) { console.warn('[agent-hub] 连接器出站入队失败: ' + String(err instanceof Error ? err.message : err)); }
    };
    quorum = new Quorum({
      home,
      getConfig: () => services.cfg,
      store,
      router,
      waker,
      emit: broadcast,
      decisionSink,
    });
    services.quorum = quorum;
    // 决策事件内核：事件日志 + 回执 + outbox。与审计 events 表分开，不改变现有 SSE 行为。
    // 老库首次升级：若只有投影行没有事件，先补一份 delegate.created 基线，避免重建时丢历史。
    if (decisionSink.countDecisionEvents() === 0) {
      for (const d of store.listDelegations(500)) {
        try {
          decisionSink.commit(
            { commandId: 'baseline_' + d.id, kind: 'delegate_task', aggregateId: d.id, payload: {} },
            [{ kind: 'delegate.created', aggregateId: d.id, payload: { ...d } }],
          );
        } catch { /* 单条基线失败不阻塞启动 */ }
      }
    }
    const effectWorker = startEffectWorker(decisionSink, {
      // Hub 重启后补跑「已提交但未执行」的委派：按 taskId 重新入队一轮。
      'wake.run': (payload) => {
        const taskId = String(payload.taskId ?? '');
        if (!taskId) return;
        const d = store.getDelegation(taskId);
        if (!d || d.status === 'canceled') return;
        void orchestrator.threadSend(d.childThreadId, '（Hub 恢复后自动补跑）', 'auto', 'human').catch(() => { /* 单次补跑失败留给 outbox 重试 */ });
      },
      'quorum.action': () => { void quorum?.review('effect_outbox'); },
    });
    // 连接器出站回帖：独立周期投递（失败留在 outbox，下次继续重试）。
    const replyTimer = setInterval(() => {
      void flushOutbound(store, services.cfg.connectors ?? []).catch(() => { /* 单批失败不影响下一轮 */ });
    }, 3000);
    replyTimer.unref?.();
    // 账本轮询：只扫已经吸附过或已有同步游标的线程，避免全库扫描。
    // 找不到 ledger 的线程 30s 内不再重试（否则每 2.5s readdir 两个目录卡事件循环）。
    const unresolvedUntil = new Map<string, number>();
    let syncRunning = false;
    let syncOffset = 0;
    let seenThisCycle = new Set<string>();
    const syncTimer = setInterval(() => {
      if (syncRunning) return; // 上一轮还没跑完就跳过，避免 setImmediate 队列堆积
      syncRunning = true;
      try {
        const active = store.listSyncableThreads(200, syncOffset);
        const wrapped = active.length < 200;
        syncOffset = wrapped ? 0 : syncOffset + active.length;
        for (const t of active) seenThisCycle.add(t.id);
        // 只在完整翻完一圈后剪枝（跨页持有 alive 集合），否则别的页退避会被误删。
        if (wrapped) {
          for (const id of unresolvedUntil.keys()) if (!seenThisCycle.has(id)) unresolvedUntil.delete(id);
          seenThisCycle = new Set<string>();
        }
        const now = Date.now();
        const pending = active.filter((t) => (unresolvedUntil.get(t.id) ?? 0) <= now);
        // 逐个 setImmediate 分片：syncThreadNow 是同步 fs/decompress，一次跑完会卡住 HTTP/SSE。
        const step = (i: number): void => {
          if (i >= pending.length) { syncRunning = false; return; }
          const t = pending[i];
          try {
            const r = transcriptSyncer.syncThreadNow(t.id);
            if (r.matched === false) unresolvedUntil.set(t.id, Date.now() + 30_000); else unresolvedUntil.delete(t.id);
          } catch (err) {
            console.warn('[agent-hub] 账本同步失败 thread=' + t.id + ': ' + String(err instanceof Error ? err.message : err));
            unresolvedUntil.set(t.id, Date.now() + 30_000);
          }
          setImmediate(() => step(i + 1));
        };
        setImmediate(() => step(0));
      } catch (err) {
        syncRunning = false;
        console.warn('[agent-hub] 账本同步 tick 失败: ' + String(err instanceof Error ? err.message : err));
      }
    }, 2500);
    syncTimer.unref?.();
    const { server } = createHttpServer(services, broadcast, sseClients);

    // listen 的 error 是事件，不挂监听会变成未捕获异常直接抛 stack；
    // 转成 Promise reject 后交给 main() 的 try/catch，输出一行可读错误并返回 1。
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(cfg.port, cfg.host, () => {
          server.off('error', reject);
          resolve();
        });
      });
    } catch (err) {
      // serve 分支不在 main() 末尾的 try/catch 里，必须自己收口：
      // 否则 listen 的 error 会变成未处理拒绝，用户看到一大段 stack。
      console.error('[agent-hub] 监听 ' + cfg.host + ':' + cfg.port + ' 失败: ' + String(err instanceof Error ? err.message : err));
      try { store.close(); } catch { /* 尽力而为 */ }
      process.exit(1);
    }
    quorum.start();
    // 接管 Hub 重启前仍在跑的持久会话：等它们结束后照常收尾。
    const orphanSessions = sessions.listRunning();
    for (const rec of orphanSessions) {
      void orchestrator.resumePersisted(rec).catch((err) => {
        console.error('[agent-hub] 重连会话 ' + rec.id + ' 失败: ' + String(err instanceof Error ? err.message : err));
      });
    }
    sessions.prune(7);
    if (orphanSessions.length) console.log('[agent-hub] 已接管 ' + orphanSessions.length + ' 个未完成的持久会话');
    const stopAuditSync = startAuditSync({ home, port: cfg.port, peers: auditSyncPeersFromEnv() });
    console.log('[agent-hub] v' + HUB_VERSION + ' Hub 已启动: http://' + cfg.host + ':' + cfg.port);
    console.log('[agent-hub] home=' + home + '  agents=' + cfg.agents.length);
    console.log('[agent-hub] Quorum: ' + (cfg.quorum.enabled ? '已启用（' + cfg.quorum.agentId + ' / ' + cfg.quorum.mode + '）' : '未启用'));
    console.log('[agent-hub] 日志: agent-hub log --follow   群聊: agent-hub chat   急停: agent-hub stop');

    let shuttingDown = false;
    const shutdown = async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      let exitCode = 0;
      console.log('\n[agent-hub] 正在退出…');
      try {
        stopAuditSync();
        await effectWorker.stop();
        clearInterval(replyTimer);
        clearInterval(syncTimer);
        quorum?.stop();
        // 正常退出不杀持久会话，留给下个 Hub 接管；急停走 /v1/stop（stopAll 默认杀）。
        waker.stopAll({ keepPersistent: true });
        server.close();
        store.close();
      } catch (err) {
        exitCode = 1;
        console.error('[agent-hub] 退出清理失败: ' + String(err instanceof Error ? err.message : err));
      } finally {
        process.exit(exitCode);
      }
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    if (flags['watch-parent']) {
      // 由桌面壳自启时通过 stdin 管道感知父进程退出（含 SIGKILL 崩溃），避免遗留孤儿 Hub。
      process.stdin.resume();
      process.stdin.once('end', () => { void shutdown(); });
      process.stdin.once('close', () => { void shutdown(); });
      process.stdin.once('error', () => { void shutdown(); });
    }
    return 0;
  }

  try {
    return await runCli(argv);
  } catch (err) {
    console.error('错误: ' + String(err instanceof Error ? err.message : err));
    return 1;
  }
}

const code = await main();
const cmd0 = process.argv[2] ?? 'help';
if (cmd0 !== 'serve' && cmd0 !== 'mcp') process.exit(code);
