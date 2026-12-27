import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {Card} from '@astryxdesign/core/Card';
import {Grid} from '@astryxdesign/core/Grid';
import {Icon} from '@astryxdesign/core/Icon';
import {ArrowLeftIcon, CpuChipIcon} from '@heroicons/react/24/outline';
import {brandSrc} from './bridge';
import {ageLabel, stateMeta} from './agent-state';

const avatarImgStyle = {width: '24px', height: '24px', objectFit: 'contain', display: 'block'};

function formatTokens(n) {
  const value = Number(n) || 0;
  if (value >= 1000000) return (value / 1000000).toFixed(value % 1000000 === 0 ? 0 : 1) + 'M';
  if (value >= 1000) return (value / 1000).toFixed(value % 1000 === 0 ? 0 : 1) + 'K';
  return String(value);
}

function percentOf(value, max) {
  const n = Number(value) || 0;
  const m = Number(max) || 0;
  if (m <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((n / m) * 100)));
}

function ClickableCard({label, variant, hoverVariant, onClick, children, ...props}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Card
      {...props}
      variant={hovered && hoverVariant ? hoverVariant : variant}
      role="button"
      tabIndex={0}
      aria-label={label}
      onClick={onClick}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onClick?.(event); } }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {children}
    </Card>
  );
}

function QuotaMeter({label, value, max}) {
  const pct = percentOf(value, max);
  return (
    <Card variant="quota-meter-row">
      <Text type="quota-meter-label">{label}</Text>
      <Card variant="quota-track">
        <Card variant="quota-fill" style={{width: pct + '%', minWidth: pct > 0 ? '3px' : '0px'}} />
      </Card>
      <Text type="quota-meter-val">{value} / {max || '—'}</Text>
      <Text type="quota-meter-pct">{pct}%</Text>
    </Card>
  );
}

function statePillVariant(tone) {
  if (tone === 'success') return 'quota-pill-ok';
  if (tone === 'warning') return 'quota-pill-warn';
  if (tone === 'error') return 'quota-pill-err';
  return 'quota-pill-muted';
}

export default function QuotaView({members = [], threads = [], quorum, onBack, onViewAgent, onOpenSettings}) {
  const [config, setConfig] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [threadList, setThreadList] = useState(threads);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cfg, snap, ths] = await Promise.all([
        window.shell?.getConfig?.().catch(() => null),
        window.shell?.snapshot?.().catch(() => null),
        window.shell?.threads?.().catch(() => null),
      ]);
      if (cfg) setConfig(cfg);
      if (snap) setSnapshot(snap);
      if (Array.isArray(ths)) setThreadList(ths);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const q = snapshot?.quorum || quorum?.snapshot?.quorum || {};
  const hub = snapshot?.hub || quorum?.snapshot?.hub || {};
  const qCfg = config?.quorum || {};
  const limits = config?.limits || {};

  const reviews = Number(q.reviews_last_hour) || 0;
  const maxReviews = Number(q.max_reviews_per_hour || qCfg.maxReviewsPerHour) || 0;
  const mentions = Number(q.mentions_last_hour) || 0;
  const maxMentions = Number(q.max_mentions_per_hour || qCfg.maxMentionsPerHour) || 0;
  const dispatches = Number(q.dispatches_last_hour ?? hub.dispatches_last_hour) || 0;
  const maxDispatches = Number(qCfg.maxDispatchesPerHour) || 0;
  const openThreads = Number(q.open_threads ?? hub.open_threads) || 0;
  const maxOpenThreads = Number(qCfg.maxOpenThreads) || 0;
  const lastReview = hub.last_review_at ? new Date(hub.last_review_at).toLocaleString('zh-CN', {hour12: false}) : '—';

  const addedAgents = useMemo(() => {
    const liveById = new Map((members || []).map((a) => [String(a.id), a]));
    const cfgAgents = Array.isArray(config?.agents) ? config.agents.filter((a) => a && a.role !== 'human' && a.id !== 'human') : [];
    const seen = new Set();
    const list = [];
    for (const cfgAgent of cfgAgents) {
      const id = String(cfgAgent.id);
      seen.add(id);
      list.push({id, cfg: cfgAgent, live: liveById.get(id) || null});
    }
    for (const live of members || []) {
      const id = String(live.id);
      if (seen.has(id) || id === 'human') continue;
      seen.add(id);
      list.push({id, cfg: null, live});
    }
    return list;
  }, [config?.agents, members]);

  const statsByAgent = useMemo(() => {
    const map = new Map();
    for (const t of threadList || []) {
      if (!t) continue;
      const participants = new Set([t.toAgent, t.fromAgent].filter(Boolean).map(String));
      const active = t.status === 'submitted' || t.status === 'working' || t.state === 'busy';
      const tokens = Number(t.tokensUsed) || 0;
      for (const id of participants) {
        const cur = map.get(id) || {total: 0, active: 0, tokens: 0};
        cur.total += 1;
        if (active) cur.active += 1;
        cur.tokens += tokens;
        map.set(id, cur);
      }
    }
    return map;
  }, [threadList]);

  return (
    <Card variant="quota-page" data-testid="quota-page">
      <Card variant="quota-head">
        <ClickableCard label="返回" variant="market-back" hoverVariant="market-back-hover" onClick={onBack}>
          <Icon icon={ArrowLeftIcon} size="md" />
        </ClickableCard>
        <Card variant="quota-title-group">
          <Heading level={1} type="market-title" color="row-primary">额度与用量</Heading>
          <Text type="quota-subtitle">Hub 实时配额、运行限额与已添加 Agent 的本地线程统计</Text>
        </Card>
        <Card variant="quota-spacer" />
        <Card variant="quota-actions">
          <ClickableCard label="调整配额" variant="quota-btn" hoverVariant="quota-btn-hover" onClick={() => onOpenSettings?.('model')}>调整配额</ClickableCard>
          <ClickableCard label="刷新额度" variant="quota-btn" hoverVariant="quota-btn-hover" onClick={() => void load()}>{loading ? '刷新中…' : '刷新'}</ClickableCard>
        </Card>
      </Card>

      <Card variant="quota-section">
        <Heading level={2} color="primary">全局与群主配额</Heading>
        <Card variant="quota-panel">
          <QuotaMeter label="每小时评审" value={reviews} max={maxReviews} />
          <QuotaMeter label="每小时提及" value={mentions} max={maxMentions} />
          <QuotaMeter label="每小时派发" value={dispatches} max={maxDispatches} />
          <QuotaMeter label="活跃线程" value={openThreads} max={maxOpenThreads} />
          <Card variant="quota-meta-strip">
            <Card variant="quota-meta-item">
              <Text type="quota-meta-label">单线程 Token 预算</Text>
              <Text type="quota-meta-val">{limits.budgetTokens ? formatTokens(limits.budgetTokens) : '—'}</Text>
            </Card>
            <Card variant="quota-meta-item">
              <Text type="quota-meta-label">派发限速</Text>
              <Text type="quota-meta-val">{limits.ratePerMin ? limits.ratePerMin + ' 次/分' : '—'}</Text>
            </Card>
            <Card variant="quota-meta-item">
              <Text type="quota-meta-label">人工 @提及</Text>
              <Text type="quota-meta-val">{limits.humanMentionRatePerMin ? limits.humanMentionRatePerMin + ' 次/分' : '—'}</Text>
            </Card>
            <Card variant="quota-meta-item">
              <Text type="quota-meta-label">每 Agent 并发</Text>
              <Text type="quota-meta-val">{limits.maxConcurrentPerAgent ?? '—'}</Text>
            </Card>
            <Card variant="quota-meta-item">
              <Text type="quota-meta-label">群主模型</Text>
              <Text type="quota-meta-val">{qCfg.model || '未配置'}</Text>
            </Card>
            <Card variant="quota-meta-item">
              <Text type="quota-meta-label">最近复评</Text>
              <Text type="quota-meta-val">{lastReview}</Text>
            </Card>
          </Card>
        </Card>
      </Card>

      <Card variant="quota-section">
        <Heading level={2} color="primary">已添加的 Agent（{addedAgents.length}）</Heading>
        {addedAgents.length ? (
          <Grid columns={{minWidth: 280, max: 3}} gap={3}>
            {addedAgents.map(({id, cfg, live}) => {
              const name = cfg?.displayName || live?.display_name || id;
              const runtime = cfg?.runtime || live?.runtime || id;
              const mcp = cfg?.mcp || null;
              const stat = statsByAgent.get(id) || {total: 0, active: 0, tokens: 0};
              const [stateLabel, stateTone] = stateMeta(live || {state: 'idle'});
              const lastActive = ageLabel(live?.last_event_age_s) || '—';
              return (
                <Card key={id} variant="quota-agent-card" data-testid="quota-agent-card">
                  <Card variant="quota-agent-head">
                    <Card variant="quota-agent-avatar" aria-hidden="true">
                      {React.createElement('img', {src: brandSrc(runtime), alt: '', style: avatarImgStyle})}
                    </Card>
                    <Card variant="quota-agent-info">
                      <Text type="quota-agent-name" maxLines={1}>{name}</Text>
                      <Text type="quota-agent-id" maxLines={1}>{id} · {runtime}</Text>
                    </Card>
                  </Card>

                  <Card variant="quota-badges">
                    <Card variant={statePillVariant(stateTone)}>{stateLabel}</Card>
                    {cfg?.role === 'quorum' ? <Card variant="quota-pill-muted">群主</Card> : null}
                    {mcp ? (
                      <Card variant={mcp.installed ? 'quota-pill-ok' : 'quota-pill-muted'}>
                        {mcp.installed ? 'MCP 已连接' : 'MCP 未配置'}
                      </Card>
                    ) : null}
                    {cfg?.dispatchable === false ? <Card variant="quota-pill-warn">不可派发</Card> : null}
                  </Card>

                  <Card variant="quota-stats">
                    <Card variant="quota-stat-cell">
                      <Text type="quota-stat-label">活跃线程</Text>
                      <Text type="quota-stat-val">{stat.active}</Text>
                    </Card>
                    <Card variant="quota-stat-cell">
                      <Text type="quota-stat-label">累计线程</Text>
                      <Text type="quota-stat-val">{stat.total}</Text>
                    </Card>
                    <Card variant="quota-stat-cell">
                      <Text type="quota-stat-label">已记 Token</Text>
                      <Text type="quota-stat-val">{formatTokens(stat.tokens)}</Text>
                    </Card>
                  </Card>

                  <Card variant="quota-agent-foot">
                    <Text type="quota-meta-label">最近活跃：{lastActive}</Text>
                    {live && cfg?.role !== 'quorum' && onViewAgent ? (
                      <ClickableCard label={'查看 ' + name} variant="quota-btn" hoverVariant="quota-btn-hover" onClick={() => onViewAgent(live)}>查看</ClickableCard>
                    ) : (
                      <ClickableCard label={'管理 ' + name} variant="quota-btn" hoverVariant="quota-btn-hover" onClick={() => onOpenSettings?.('agents')}>管理</ClickableCard>
                    )}
                  </Card>
                </Card>
              );
            })}
          </Grid>
        ) : (
          <Card variant="quota-empty">
            <Icon icon={CpuChipIcon} size="lg" color="secondary" />
            <Text type="market-empty-title" color="primary">尚未添加 Agent</Text>
            <Text type="quota-subtitle">前往设置页添加本机 CLI 或桌面 Agent 后，即可在这里查看状态与本地用量。</Text>
            <ClickableCard label="前往添加 Agent" variant="quota-btn" hoverVariant="quota-btn-hover" onClick={() => onOpenSettings?.('agents')}>前往设置添加</ClickableCard>
          </Card>
        )}
      </Card>

      <Text type="quota-note">说明：此处仅统计 Hub 本地记录的配额、线程数与 token 消耗；各厂商账户真实余额请在对应服务控制台查看。</Text>
    </Card>
  );
}
