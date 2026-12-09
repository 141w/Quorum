import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import { HStack, StackItem, VStack } from '@astryxdesign/core/Layout';
import { Card } from '@astryxdesign/core/Card';
import { Icon } from '@astryxdesign/core/Icon';
import { ArrowLeftIcon, MagnifyingGlassIcon, PuzzlePieceIcon } from '@heroicons/react/24/outline';
import { statusTone, toneAria } from './status-tone.js';

function MarketShot({ src }) {
  const [data, setData] = useState('');
  useEffect(() => {
    let alive = true;
    if (!src) { setData(''); return () => { alive = false; }; }
    if (String(src).startsWith('data:')) { setData(src); return () => { alive = false; }; }
    window.shell?.pluginScreenshot?.(src).then((value) => { if (alive) setData(value || ''); }).catch(() => {});
    return () => { alive = false; };
  }, [src]);
  return data ? <img className="market-shot" src={data} alt="" /> : <Text as="div" type="inherit" color="inherit" className="market-shot market-shot-empty"><Icon icon={PuzzlePieceIcon} size="lg" /></Text>;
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
    setInstalled(new Set((Array.isArray(local) ? local : []).map((plugin) => plugin.id)));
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
    <VStack className="market-page" gap={0}>
      <HStack className="market-head" gap={3} align="center">
        <button className="icon-back" type="button" onClick={onBack} aria-label="返回">
          <Icon icon={ArrowLeftIcon} size="md" />
        </button>
        <VStack gap={0}>
          <Heading level={1}>插件市场</Heading>
          <Text className="settings-hint">索引里的 Agent 插件、状态探针和原生入口</Text>
        </VStack>
        <StackItem size="fill" />
        <button className="ctl-pill" type="button" onClick={() => void refresh()}>刷新</button>
      </HStack>

      <HStack className="market-source" gap={2} align="center">
        <input
          className="settings-input"
          value={indexUrl}
          onChange={(e) => setIndexUrl(e.target.value)}
          placeholder="https://example.com/plugins.json"
          aria-label="插件索引地址"
        />
        <button className="ctl-pill" type="button" disabled={loadingIndex} onClick={() => void loadIndex()}>
          {loadingIndex ? '加载中…' : '加载索引'}
        </button>
      </HStack>

      <HStack className="market-search" gap={2} align="center">
        <Icon icon={MagnifyingGlassIcon} size="sm" />
        <input className="settings-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索插件、runtime 或描述" />
      </HStack>

      {status ? <Text as="div" type="inherit" color="inherit" className="inline-status" data-tone={statusTone(status)} {...toneAria(statusTone(status))}>{status}</Text> : null}

      {visible.length ? (
        <Text as="div" type="inherit" color="inherit" className="market-grid">
          {visible.map((plugin) => {
            const isInstalled = installed.has(plugin.id);
            return (
              <Card key={plugin.id + '@' + plugin.version} className="market-card" padding="sm">
                <VStack gap={2}>
                  <MarketShot src={Array.isArray(plugin.screenshots) ? plugin.screenshots[0] : ''} />
                  <HStack gap={2} align="center">
                    <strong>{plugin.displayName || plugin.id}</strong>
                    <Text className="row-state st-idle">{plugin.version}</Text>
                    {plugin.rating ? <Text className="settings-hint">★ {Number(plugin.rating).toFixed(1)} ({plugin.ratingCount || 0})</Text> : null}
                  </HStack>
                  <Text className="settings-hint">{plugin.description || plugin.id + ' · ' + plugin.runtime}</Text>
                  <HStack gap={2} align="center">
                    {isInstalled ? (
                      <Text className="row-state st-done">已安装</Text>
                    ) : (
                      <button className="ctl-pill" type="button" disabled={busy === plugin.id} onClick={() => void install(plugin)}>
                        {busy === plugin.id ? '安装中…' : '安装'}
                      </button>
                    )}
                    <Text className="settings-hint">agent-hub plugin install {plugin.id}</Text>
                  </HStack>
                </VStack>
              </Card>
            );
          })}
        </Text>
      ) : (
        <Text as="div" type="inherit" color="inherit" className="market-empty">
          <Icon icon={PuzzlePieceIcon} size="lg" />
          <strong>没有匹配的插件</strong>
          <Text className="settings-hint">换一个关键词，或先运行 agent-hub plugin index &lt;url&gt;。</Text>
        </Text>
      )}
    </VStack>
  );
}
