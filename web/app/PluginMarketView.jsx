import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {HStack, StackItem, VStack} from '@astryxdesign/core/Layout';
import {Grid} from '@astryxdesign/core/Grid';
import {Card} from '@astryxdesign/core/Card';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Icon} from '@astryxdesign/core/Icon';
import {ArrowLeftIcon, MagnifyingGlassIcon, PuzzlePieceIcon} from '@heroicons/react/24/outline';
import {statusTone, toneAria} from './status-tone.js';

function MarketShot({ src }) {
  const [data, setData] = useState('');
  useEffect(() => {
    let alive = true;
    if (!src) { setData(''); return () => { alive = false; }; }
    if (String(src).startsWith('data:')) { setData(src); return () => { alive = false; }; }
    window.shell?.pluginScreenshot?.(src).then((value) => { if (alive) setData(value || ''); }).catch(() => {});
    return () => { alive = false; };
  }, [src]);
  return data
    ? <img src={data} alt="" width="100%" height="72" />
    : <HStack hAlign="center" vAlign="center" height={72}><Icon icon={PuzzlePieceIcon} size="lg" /></HStack>;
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
    <VStack gap={3} padding={3} height="100%" isScrollable>
      <HStack gap={3} vAlign="center">
        <IconButton label="返回" icon={<Icon icon={ArrowLeftIcon} />} variant="ghost" onClick={onBack} />
        <VStack gap={0}>
          <Heading level={1}>插件市场</Heading>
          <Text type="supporting">索引里的 Agent 插件、状态探针和原生入口</Text>
        </VStack>
        <StackItem size="fill" />
        <Button label="刷新" variant="secondary" onClick={() => void refresh()} />
      </HStack>

      <HStack gap={2} vAlign="end">
        <TextInput label="插件索引地址" isLabelHidden value={indexUrl} onChange={(v) => setIndexUrl(v)} placeholder="https://example.com/plugins.json" />
        <Button label={loadingIndex ? '加载中…' : '加载索引'} variant="secondary" isLoading={loadingIndex} onClick={() => void loadIndex()} />
      </HStack>

      <HStack gap={2} vAlign="center">
        <Icon icon={MagnifyingGlassIcon} size="sm" />
        <TextInput label="搜索插件" isLabelHidden value={query} onChange={(v) => setQuery(v)} placeholder="搜索插件、runtime 或描述" />
      </HStack>

      {status ? <Text type="supporting" {...toneAria(statusTone(status))}>{status}</Text> : null}

      {visible.length ? (
        <Grid columns={2} gap={2}>
          {visible.map((plugin) => {
            const isInstalled = installed.has(plugin.id);
            return (
              <Card key={plugin.id + '@' + plugin.version} padding={2}>
                <VStack gap={2}>
                  <MarketShot src={Array.isArray(plugin.screenshots) ? plugin.screenshots[0] : ''} />
                  <HStack gap={2} vAlign="center">
                    <Text weight="semibold">{plugin.displayName || plugin.id}</Text>
                    <Text type="supporting">{plugin.version}</Text>
                    {plugin.rating ? <Text type="supporting">★ {Number(plugin.rating).toFixed(1)} ({plugin.ratingCount || 0})</Text> : null}
                  </HStack>
                  <Text type="supporting">{plugin.description || plugin.id + ' · ' + plugin.runtime}</Text>
                  <HStack gap={2} vAlign="center">
                    {isInstalled ? (
                      <Text type="supporting">已安装</Text>
                    ) : (
                      <Button label={busy === plugin.id ? '安装中…' : '安装'} isLoading={busy === plugin.id} onClick={() => void install(plugin)} />
                    )}
                    <Text type="supporting">agent-hub plugin install {plugin.id}</Text>
                  </HStack>
                </VStack>
              </Card>
            );
          })}
        </Grid>
      ) : (
        <VStack gap={2} hAlign="center">
          <Icon icon={PuzzlePieceIcon} size="lg" />
          <Text weight="semibold">没有匹配的插件</Text>
          <Text type="supporting">换一个关键词，或先运行 agent-hub plugin index &lt;url&gt;。</Text>
        </VStack>
      )}
    </VStack>
  );
}
