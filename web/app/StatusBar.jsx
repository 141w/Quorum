import React, {useEffect, useState} from 'react';
import {Card} from '@astryxdesign/core/Card';
import {Text} from '@astryxdesign/core/Text';
import {Icon} from '@astryxdesign/core/Icon';
import {StackItem} from '@astryxdesign/core/Layout';
import {Popover} from '@astryxdesign/core/Popover';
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

function UsageRow({label, value, max, pct}) {
  return (
    <Card variant="usage-panel-row">
      <Text type="usage-panel-name">{label}</Text>
      <Card variant="usage-panel-track"><Card variant={'usage-fill-' + meterLevel(pct)} style={{width: pct + '%'}} /></Card>
      <StackItem size="fill" />
      <Text type="usage-panel-val">{value}/{max}</Text>
      <Text type="usage-panel-pct">{pct}%</Text>
    </Card>
  );
}

/**
 * Orca 风底部「信号栏」：24px 高、一行等宽数字 + 迷你用量条。
 * 点击用量段弹出配额明细；数据来自 realtime statusSnapshot / shell.snapshot() / getConfig()。
 */
export default function StatusBar({online, model, snapshot, onRefresh}) {
  const [detail, setDetail] = useState(null);
  const [config, setConfig] = useState(null);
  const [usageOpen, setUsageOpen] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    try {
      Promise.resolve(window.shell?.snapshot?.()).then((s) => { if (alive) setDetail(s); }).catch(() => {});
      Promise.resolve(window.shell?.getConfig?.()).then((c) => { if (alive) setConfig(c); }).catch(() => {});
    } catch { /* ignore */ }
    return () => { alive = false; };
  }, [tick]);

  const hub = snapshot?.hub || {};
  const q = detail?.quorum || {};
  const cfg = config?.quorum || {};
  const reviews = Number(q.reviews_last_hour) || 0;
  const maxReviews = Number(q.max_reviews_per_hour || cfg.maxReviewsPerHour) || 0;
  const mentions = Number(q.mentions_last_hour) || 0;
  const maxMentions = Number(q.max_mentions_per_hour || cfg.maxMentionsPerHour) || 0;
  const dispatches = Number(q.dispatches_last_hour ?? hub.dispatches_last_hour) || 0;
  const maxDispatches = Number(cfg.maxDispatchesPerHour) || 0;
  const threads = Number(q.open_threads ?? hub.open_threads) || 0;
  const maxThreads = Number(cfg.maxOpenThreads) || 0;
  const reviewPct = percentOf(reviews, maxReviews);
  const mentionPct = percentOf(mentions, maxMentions);
  const dispatchPct = percentOf(dispatches, maxDispatches);
  const threadPct = percentOf(threads, maxThreads);
  const host = String(hub.base_url || hub.baseUrl || '').replace(/^https?:\/\//, '');
  const enabled = hub.quorum_enabled ?? q.enabled;
  const running = hub.quorum_running ?? q.running;
  const quorumState = enabled === false ? '群主已停用' : running ? '群主运行中' : '群主待命';
  const isOnline = hub.online ?? online;
  const lastReview = hub.last_review_at ? new Date(hub.last_review_at).toLocaleString('zh-CN', {hour12: false}) : '—';

  function refreshAll() {
    onRefresh?.();
    setTick((n) => n + 1);
  }

  const panel = (
    <Card variant="usage-panel" aria-label="用量详情">
      <Card variant="usage-panel-head">
        <Text type="usage-panel-title">用量与信号</Text>
        <StackItem size="fill" />
        <Text type="usage-panel-sub">每小时 / 实时</Text>
      </Card>
      <UsageRow label="评审" value={reviews} max={maxReviews} pct={reviewPct} />
      <UsageRow label="提及" value={mentions} max={maxMentions} pct={mentionPct} />
      <UsageRow label="派发" value={dispatches} max={maxDispatches} pct={dispatchPct} />
      <UsageRow label="线程" value={threads} max={maxThreads} pct={threadPct} />
      <Card variant="usage-panel-row">
        <Text type="usage-panel-name">连接</Text>
        <Text type="usage-panel-val">{isOnline ? '在线' : '离线'} · {quorumState}</Text>
        <StackItem size="fill" />
        <Text type="usage-panel-val">{host || '—'}</Text>
      </Card>
      <Card variant="usage-panel-row">
        <Text type="usage-panel-name">最近复评</Text>
        <Text type="usage-panel-val">{lastReview}</Text>
        <StackItem size="fill" />
        {hub.last_error ? <Text type="usage-panel-val" color="error">{String(hub.last_error).slice(0, 40)}</Text> : null}
      </Card>
    </Card>
  );

  return (
    <Card data-testid="statusbar" role="contentinfo" aria-label="状态栏" variant="statusbar">
      <Card variant="statusbar-status">
        <Card variant={isOnline ? 'statusbar-dot' : 'statusbar-dot-offline'} />
        <Text type="statusbar-strong">{isOnline ? 'Quorum 在线' : 'Quorum 离线'}</Text>
      </Card>
      <Text type="statusbar-label">{quorumState}</Text>
      <Card variant="statusbar-divider" />

      <Popover
        label="用量详情"
        placement="above"
        alignment="start"
        width={340}
        padding={0}
        isOpen={usageOpen}
        onOpenChange={setUsageOpen}
        content={panel}
      >
        <Card variant="statusbar-usage-trigger" role="button" tabIndex={0} aria-label="用量详情" aria-expanded={usageOpen}>
          <Card variant="statusbar-meter" aria-label={'评审额度 ' + reviewPct + '%'}>
            <Icon icon={SparklesIcon} size="xsm" color="secondary" />
            <Card variant="statusbar-track"><Card variant={'statusbar-fill-' + meterLevel(reviewPct)} style={{width: reviewPct + '%'}} /></Card>
            <Text type="statusbar-value">{reviewPct}% · {reviews}/{maxReviews}</Text>
          </Card>
          <Card variant="statusbar-meter" aria-label={'提及额度 ' + mentionPct + '%'}>
            <Card variant="statusbar-track"><Card variant={'statusbar-fill-' + meterLevel(mentionPct)} style={{width: mentionPct + '%'}} /></Card>
            <Text type="statusbar-value">{mentionPct}% · {mentions}/{maxMentions}</Text>
          </Card>
        </Card>
      </Popover>
      <Text type="statusbar-label">派发 {dispatches} · 线程 {threads}</Text>

      <Card variant="statusbar-spacer" />
      <Text type="statusbar-label">模型</Text>
      <Text type="statusbar-value" data-statusbar-model>{model || '未配置'}</Text>
      {host ? <Text type="statusbar-label" data-statusbar-host>{host}</Text> : null}
      <Card variant="statusbar-refresh" role="button" tabIndex={0} aria-label="刷新状态" title="刷新状态" onClick={refreshAll} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); refreshAll(); } }}>
        <Icon icon={ArrowPathIcon} size="xsm" color="secondary" />
      </Card>
    </Card>
  );
}
