import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {Card} from '@astryxdesign/core/Card';
import {Icon} from '@astryxdesign/core/Icon';
import {ArrowLeftIcon, MagnifyingGlassIcon, PuzzlePieceIcon} from '@heroicons/react/24/outline';
import {statusTone, toneAria} from './status-tone.js';

const nativeInputStyle = {
  font: 'inherit', fontSize: '13px', letterSpacing: 'normal', color: 'light-dark(#1c1c1c, #f5f5f5)',
  background: 'var(--color-background-muted)', border: '0.5px solid var(--color-border)',
  borderRadius: '8px', padding: '6px 10px', minHeight: '32px', flex: '1 1 auto', minWidth: 0,
};
const searchInputStyle = {...nativeInputStyle, border: '0', background: 'transparent', paddingLeft: '0'};
const marketShotStyle = {width: '100%', height: '72px', objectFit: 'cover', borderRadius: '8px', border: '1px solid var(--color-border)', display: 'block'};
function NativeInput({label, search = false, ...props}) { return React.createElement('input', {...props, 'aria-label': label, style: search ? searchInputStyle : nativeInputStyle}); }

function ClickableCard({label, role = 'button', variant, hoverVariant, isDisabled = false, onClick, onKeyDown, children, ...props}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Card
      {...props}
      variant={hovered && hoverVariant ? hoverVariant : variant}
      role={role}
      tabIndex={0}
      aria-label={label || props['aria-label']}
      aria-disabled={isDisabled || undefined}
      onClick={(event) => { if (!isDisabled) onClick?.(event); }}
      onKeyDown={(event) => {
        if (onKeyDown) { onKeyDown(event); return; }
        if (isDisabled) return;
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onClick?.(event); }
      }}
      onMouseEnter={() => { if (!isDisabled) setHovered(true); }}
      onMouseLeave={() => setHovered(false)}
    >
      {children}
    </Card>
  );
}

const marketCtlStyle = {
  height: '34px', borderRadius: '9999px', background: 'var(--quorum-composer)',
  border: '0.5px solid var(--color-border)', color: 'var(--color-text-secondary)',
  fontSize: '13px', fontWeight: 415, lineHeight: '19px', letterSpacing: 'normal',
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
  padding: '0 14px', cursor: 'pointer', fontFamily: 'inherit', boxSizing: 'border-box',
  whiteSpace: 'nowrap', flexShrink: 0,
};
const marketCtlHoverStyle = {...marketCtlStyle, background: 'var(--quorum-raised)', color: 'var(--color-text-primary)'};
function NativeMarketButton({label, isDisabled = false, onClick, children}) {
  const [hovered, setHovered] = useState(false);
  return React.createElement('button', {
    type: 'button', 'aria-label': label, disabled: isDisabled, onClick,
    onMouseEnter: () => { if (!isDisabled) setHovered(true); },
    onMouseLeave: () => setHovered(false),
    style: hovered ? marketCtlHoverStyle : marketCtlStyle,
  }, children);
}

function MarketShot({ src }) {
  const [data, setData] = useState('');
  useEffect(() => {
    let alive = true;
    setData('');
    if (!src) return () => { alive = false; };
    if (String(src).startsWith('data:')) { setData(src); return () => { alive = false; }; }
    window.shell?.pluginScreenshot?.(src).then((value) => { if (alive) setData(value || ''); }).catch(() => { if (alive) setData(''); });
    return () => { alive = false; };
  }, [src]);
  return data
    ? React.createElement('img', {src: data, alt: '', style: marketShotStyle})
    : <Card variant="market-shot-empty"><Icon icon={PuzzlePieceIcon} size="lg" /></Card>;
}

export default function PluginMarketView({ onBack }) {
  const [plugins, setPlugins] = useState([]);
  const [installed, setInstalled] = useState(new Set());
  const [query, setQuery] = useState('');
  const [indexUrl, setIndexUrl] = useState('');
  const [loadingIndex, setLoadingIndex] = useState(false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState('');

  const refresh = useCallback(async () => {
    const [rows, local] = await Promise.all([
      window.shell?.pluginIndex?.().catch(() => []),
      window.shell?.plugins?.().catch(() => []),
    ]);
    setPlugins(Array.isArray(rows) ? rows : []);
    setInstalled(new Set((Array.isArray(local) ? local : []).map((plugin) => plugin?.id || plugin?.manifest?.id || plugin?.lock?.id).filter(Boolean)));
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function loadIndex() {
    const url = indexUrl.trim();
    if (!/^https:\/\//i.test(url)) { setStatus('索引地址必须是 https'); return; }
    setLoadingIndex(true);
    setStatus('正在加载索引…');
    try {
      const result = await window.shell?.loadPluginIndex?.(url);
      if (result?.ok) {
        setStatus('索引已加载');
        await refresh();
      } else {
        setStatus('索引加载失败：' + (result?.error || result?.output || '未知错误'));
      }
    } catch (err) {
      setStatus('索引加载失败：' + (err?.message || String(err)));
    } finally {
      setLoadingIndex(false);
    }
  }

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return plugins;
    return plugins.filter((plugin) => [plugin.id, plugin.displayName, plugin.description, plugin.runtime].filter(Boolean).some((value) => String(value).toLowerCase().includes(q)));
  }, [plugins, query]);

  async function install(plugin) {
    if (busy) return;
    setBusy(plugin.id);
    setStatus('正在安装 ' + plugin.id + '…');
    try {
      const result = await window.shell?.installPlugin?.(plugin.id);
      if (result?.ok) {
        setStatus('已安装 ' + plugin.id);
        await refresh();
      } else {
        setStatus('安装失败：' + (result?.error || result?.output || '未知错误'));
      }
    } catch (err) {
      setStatus('安装失败：' + (err?.message || String(err)));
    } finally {
      setBusy('');
    }
  }

  return (
    <Card variant="market-page">
      <Card variant="market-head">
        <ClickableCard label="返回" variant="market-back" hoverVariant="market-back-hover" onClick={onBack}><Icon icon={ArrowLeftIcon} size="md" /></ClickableCard>
        <Card variant="market-title-group">
          <Heading level={1} type="market-title" color="row-primary">插件市场</Heading>
          <Text type="market-subtitle" color="disabled">索引里的 Agent 插件、状态探针和原生入口</Text>
        </Card>
        <Card variant="market-spacer" />
        <NativeMarketButton label="刷新" onClick={() => void refresh()}>刷新</NativeMarketButton>
      </Card>

      <Card variant="market-source">
        <NativeInput label="插件索引地址" value={indexUrl} onChange={(e) => setIndexUrl(e.target.value)} placeholder="https://example.com/plugins.json" />
        <NativeMarketButton label="加载索引" isDisabled={loadingIndex} onClick={() => void loadIndex()}>{loadingIndex ? '加载中…' : '加载索引'}</NativeMarketButton>
      </Card>

      <Card variant="market-search">
        <Icon icon={MagnifyingGlassIcon} size="sm" />
        <NativeInput label="搜索插件" search value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索插件、runtime 或描述" />
      </Card>

      {status ? <Text type="settings-inline-status" color={statusTone(status) === 'error' ? 'error' : statusTone(status) === 'ok' ? 'success' : 'secondary'} {...toneAria(statusTone(status))}>{status}</Text> : null}

      {visible.length ? (
        <Card variant="market-grid">
          {visible.map((plugin) => {
            const isInstalled = installed.has(plugin.id);
            return (
              <Card key={plugin.id + '@' + plugin.version} variant="market-card">
                <Card variant="market-card-body">
                  <MarketShot src={Array.isArray(plugin.screenshots) ? plugin.screenshots[0] : ''} />
                  <Card variant="market-card-row">
                    <Text type="market-card-title" color="primary">{plugin.displayName || plugin.id}</Text>
                    <Text type="market-version" color="disabled">{plugin.version}</Text>
                    {plugin.rating ? <Text type="market-rating" color="secondary">★ {Number(plugin.rating).toFixed(1)} ({plugin.ratingCount || 0})</Text> : null}
                  </Card>
                  <Text type="market-card-desc" color="secondary">{plugin.description || plugin.id + ' · ' + plugin.runtime}</Text>
                  <Card variant="market-card-row">
                    {isInstalled ? (
                      <Text type="market-installed" color="success">已安装</Text>
                    ) : (
                      <NativeMarketButton label={'安装 ' + plugin.id} isDisabled={Boolean(busy)} onClick={() => void install(plugin)}>{busy === plugin.id ? '安装中…' : '安装'}</NativeMarketButton>
                    )}
                  </Card>
                  <Text type="market-card-cmd" color="disabled">agent-hub plugin install {plugin.id}</Text>
                </Card>
              </Card>
            );
          })}
        </Card>
      ) : (
        <Card variant="market-empty">
          <Icon icon={PuzzlePieceIcon} size="lg" />
          <Text type="market-empty-title" color="primary">{plugins.length === 0 ? '尚未加载插件索引' : '没有匹配的插件'}</Text>
          <Text type="market-card-desc" color="secondary">{plugins.length === 0 ? '在上方填入插件索引地址并点击「加载索引」，或运行 agent-hub plugin index <url>。' : '换一个关键词，或清空搜索框查看全部插件。'}</Text>
        </Card>
      )}
    </Card>
  );
}
