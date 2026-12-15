import React, {useEffect, useState} from 'react';
import {Card} from '@astryxdesign/core/Card';
import {Text} from '@astryxdesign/core/Text';
import {Icon} from '@astryxdesign/core/Icon';
import {ArrowPathIcon, SparklesIcon} from '@heroicons/react/24/outline';

function percentOf(value, max) {
  const n = Number(value) || 0;
  const m = Number(max) || 0;
  if (m <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((n / m) * 100)));
}

function meterLevel(pct) {
  if (pct >= 100) return 4;
  if (pct >= 50) return 3;
  if (pct >= 25) return 2;
  if (pct > 0) return 1;
  return 0;
}

/**
 * Orca 风底部「信号栏」：24px 高、一行等宽数字 + 迷你用量条。
 * 数据来自 realtime statusSnapshot 与 shell.snapshot()（quorum 配额），不做虚构倒计时。
 */
export default function StatusBar({online, model, snapshot, onRefresh}) {
  const [detail, setDetail] = useState(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    try {
      Promise.resolve(window.shell?.snapshot?.()).then((s) => { if (alive) setDetail(s); }).catch(() => {});
    } catch { /* ignore */ }
    return () => { alive = false; };
  }, [tick]);

  const hub = snapshot?.hub || {};
  const q = detail?.quorum || {};
  const reviews = Number(q.reviews_last_hour) || 0;
  const maxReviews = Number(q.max_reviews_per_hour) || 0;
  const mentions = Number(q.mentions_last_hour) || 0;
  const maxMentions = Number(q.max_mentions_per_hour) || 0;
  const dispatches = Number(q.dispatches_last_hour ?? hub.dispatches_last_hour) || 0;
  const threads = Number(q.open_threads ?? hub.open_threads) || 0;
  const reviewPct = percentOf(reviews, maxReviews);
  const mentionPct = percentOf(mentions, maxMentions);
  const host = String(hub.base_url || hub.baseUrl || '').replace(/^https?:\/\//, '');
  const enabled = q.enabled ?? hub.quorum_enabled;
  const running = q.running ?? hub.quorum_running;
  const quorumState = enabled === false ? '群主已停用' : running ? '群主运行中' : '群主待命';
  const isOnline = hub.online ?? online;

  function refreshAll() {
    onRefresh?.();
    setTick((n) => n + 1);
  }

  return (
    <Card data-testid="statusbar" role="contentinfo" aria-label="状态栏" variant="statusbar">
      <Card variant="statusbar-status">
        <Card variant="statusbar-dot" />
        <Text type="statusbar-strong">{isOnline ? 'Quorum 在线' : 'Quorum 离线'}</Text>
      </Card>
      <Text type="statusbar-label">{quorumState}</Text>
      <Card variant="statusbar-divider" />

      <Card variant="statusbar-meter" aria-label={'评审额度 ' + reviewPct + '%'}>
        <Icon icon={SparklesIcon} size="xsm" color="secondary" />
        <Card variant="statusbar-track"><Card variant={'statusbar-fill-' + meterLevel(reviewPct)} /></Card>
        <Text type="statusbar-value">{reviewPct}% · {reviews}/{maxReviews}</Text>
      </Card>
      <Card variant="statusbar-meter" aria-label={'提及额度 ' + mentionPct + '%'}>
        <Card variant="statusbar-track"><Card variant={'statusbar-fill-' + meterLevel(mentionPct)} /></Card>
        <Text type="statusbar-value">{mentionPct}% · {mentions}/{maxMentions}</Text>
      </Card>
      <Text type="statusbar-label">派发 {dispatches} · 线程 {threads}</Text>

      <Card variant="statusbar-spacer" />
      <Text type="statusbar-label">模型</Text>
      <Text type="statusbar-value">{model || '未配置'}</Text>
      {host ? <Text type="statusbar-label">{host}</Text> : null}
      <Card variant="statusbar-refresh" role="button" tabIndex={0} aria-label="刷新状态" title="刷新状态" onClick={refreshAll} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); refreshAll(); } }}>
        <Icon icon={ArrowPathIcon} size="xsm" color="secondary" />
      </Card>
    </Card>
  );
}
