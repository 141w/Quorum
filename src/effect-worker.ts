/**
 * Effect worker：重放 effect_outbox 里「已提交但未执行」的副作用意图。
 *
 * 语义：at-least-once。执行成功才 markEffectDone；失败累计 attempts，超过上限进死信
 * （done_at 仍为 NULL，但不再自动重试），绝不删除 outbox 行——审计需要看到它。
 *
 * 当前接入的意图：
 * - wake.run：重新拉起一次委派回合（Hub 崩溃后补跑）。
 * - quorum.action：通知群主执行一次已记录的动作。
 */
import { MAX_EFFECT_ATTEMPTS, type EventSink } from './event-sink.js';

export { MAX_EFFECT_ATTEMPTS } from './event-sink.js';

export interface EffectHandlers {
  'wake.run'?: (payload: Record<string, unknown>) => Promise<void> | void;
  'quorum.action'?: (payload: Record<string, unknown>) => Promise<void> | void;
}

export interface DrainResult {
  attempted: number;
  done: number;
  failed: number;
  deadLettered: number;
}

/**
 * 排空一批待执行副作用。batch 默认 10，避免一次占满事件循环。
 * 没有对应 handler 的意图直接跳过（不算失败），便于灰度接入。
 */
export async function drainOnce(sink: EventSink, handlers: EffectHandlers, batch = 10): Promise<DrainResult> {
  const pending = sink.listRunnableEffects(batch);
  const out: DrainResult = { attempted: 0, done: 0, failed: 0, deadLettered: sink.countDeadLetteredEffects() };
  for (const eff of pending) {
    const handler = (handlers as Record<string, ((p: Record<string, unknown>) => Promise<void> | void) | undefined>)[eff.kind];
    if (!handler) continue;
    if (eff.attempts >= MAX_EFFECT_ATTEMPTS) { out.deadLettered++; continue; }
    out.attempted++;
    try {
      await handler(eff.payload);
      sink.markEffectDone(eff.id);
      out.done++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sink.markEffectFailed(eff.id, msg);
      if (eff.attempts + 1 >= MAX_EFFECT_ATTEMPTS) out.deadLettered++;
      else out.failed++;
    }
  }
  return out;
}

export interface WorkerHandle {
  stop: () => Promise<void>;
  drainNow: () => Promise<DrainResult>;
}

/** 周期性排空。intervalMs 默认 2000；返回句柄供 serve 关闭时停止。 */
export function startEffectWorker(sink: EventSink, handlers: EffectHandlers, opts: { intervalMs?: number; batch?: number } = {}): WorkerHandle {
  const intervalMs = opts.intervalMs ?? 2000;
  const batch = opts.batch ?? 10;
  let stopped = false;
  let inFlight: Promise<DrainResult> | null = null;
  const drain = (): Promise<DrainResult> => {
    if (inFlight) return inFlight;
    const wrapped = drainOnce(sink, handlers, batch).finally(() => {
      if (inFlight === wrapped) inFlight = null;
    });
    inFlight = wrapped;
    return wrapped;
  };
  const timer = setInterval(() => {
    if (stopped) return;
    void drain()
      .catch(() => { /* 单批失败不影响下一轮 */ });
  }, intervalMs);
  timer.unref?.();
  return {
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      await inFlight?.catch(() => {});
    },
    drainNow: drain,
  };
}
