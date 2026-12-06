import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {HStack, VStack, StackItem} from '@astryxdesign/core/Layout';
import {Grid} from '@astryxdesign/core/Grid';
import {Collapsible} from '@astryxdesign/core/Collapsible';
import {Card} from '@astryxdesign/core/Card';
import {Avatar} from '@astryxdesign/core/Avatar';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Icon} from '@astryxdesign/core/Icon';
import {TextInput} from '@astryxdesign/core/TextInput';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {ArrowLeftIcon, ComputerDesktopIcon, MoonIcon, SunIcon} from '@heroicons/react/24/outline';
import {brandSrc} from './bridge';

const LIMIT_LABELS = {
  maxHops: '线程跳数上限',
  consultTimeoutS: '会诊超时',
  ratePerMin: '每分钟派发上限',
  budgetTokens: '线程 token 预算',
  maxConcurrentPerAgent: '每 Agent 并发',
  maxReplyChars: '回复字数上限',
};

function parseLimit(key, value) {
  if (String(value ?? '').trim() === '') return '';
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new Error((LIMIT_LABELS[key] || key) + ' 必须是非负数字');
  }
  return number;
}

function sanitizeLimits(source) {
  const result = {};
  for (const [key, value] of Object.entries(source || {})) {
    const parsed = parseLimit(key, value);
    if (parsed !== '') result[key] = parsed;
  }
  return result;
}

function MarketShot({src}) {
  const [data, setData] = useState('');
  useEffect(() => {
    let alive = true;
    if (String(src).startsWith('data:')) { setData(src); return () => { alive = false; }; }
    window.shell?.pluginScreenshot?.(src).then((value) => { if (alive) setData(value || ''); }).catch(() => {});
    return () => { alive = false; };
  }, [src]);
  return data ? <img className="market-shot" src={data} alt="" /> : null;
}

function Section({title, children}) {
  return (
    <section className="settings-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function candidateKind(candidate) {
  return candidate.kind === 'desktop' ? '桌面应用' : (candidate.version || '命令行');
}

export default function SettingsView({onBack, onMarket, members, refresh, skin = 'auto', setSkin}) {
  const shell = window.shell;
  const [config, setConfig] = useState(null);
  const [terminals, setTerminals] = useState([]);
  const [probes, setProbes] = useState([]);
  const [probeStatus, setProbeStatus] = useState('');
  const [terminalStatus, setTerminalStatus] = useState('');
  const [status, setStatus] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [storedBaseUrl, setStoredBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiKeyMask, setApiKeyMask] = useState('');
  const [model, setModel] = useState('');
  const [models, setModels] = useState([]);
  const [limits, setLimits] = useState(null);
  const [market, setMarket] = useState([]);
  const [installing, setInstalling] = useState('');
  const [marketStatus, setMarketStatus] = useState('');

  const applyProbes = useCallback((hosts) => {
    const list = Array.isArray(hosts?.candidates) && hosts.candidates.length
      ? hosts.candidates
      : (Array.isArray(hosts?.agents) ? hosts.agents : []).map((a) => ({id: a.id, name: a.id, kind: 'cli', installed: a.installed, version: a.version}));
    setProbes(list);
    return list;
  }, []);

  const loadSettings = useCallback(async () => {
    // 插件可能在设置页打开后新增/更新；先刷新一次图标与分组元数据。
    try { await window.__ombData?.reloadPlugins?.(); } catch { /* 插件元数据不可用 */ }
    const [cfg, terms, hosts, quorum, marketRows] = await Promise.all([
      shell?.getConfig?.().catch(() => null),
      shell?.listTerminals?.().catch(() => []),
      shell?.getHosts?.().catch(() => null),
      shell?.quorumModels?.().catch(() => null),
      shell?.pluginIndex?.().catch(() => []),
    ]);
    setMarket(Array.isArray(marketRows) ? marketRows : []);
    const terminalList = Array.isArray(terms) ? terms : [];
    const installedTerminalCount = terminalList.filter((terminal) => terminal && terminal.installed !== false).length;
    const probeList = applyProbes(hosts);
    const installedProbeCount = probeList.filter((candidate) => candidate && candidate.installed !== false).length;
    setConfig(cfg);
    setTerminals(terminalList);
    setTerminalStatus(installedTerminalCount ? '已安装 ' + installedTerminalCount + ' 个终端' : '未检测到已安装终端');
    setProbeStatus('已探测：' + installedProbeCount + ' 个已安装，' + (probeList.length - installedProbeCount) + ' 个未安装');
    const current = quorum?.current || {};
    setBaseUrl(current.baseUrl || '');
    setStoredBaseUrl(current.baseUrl || '');
    setApiKeyMask(current.apiKeyMask || '');
    setModel(current.model || '');
    setModels(Array.isArray(quorum?.options) ? quorum.options : []);
    setLimits(cfg?.limits || null);
  }, [shell, applyProbes]);

  const installMarket = useCallback(async (id) => {
    setInstalling(id);
    setMarketStatus('安装 ' + id + '…');
    try {
      const result = await shell?.installPlugin?.(id);
      setMarketStatus(result?.ok ? '已安装 ' + id : '安装失败: ' + (result?.error || result?.output || '未知错误'));
      if (result?.ok) { await loadSettings(); await refresh?.(); }
    } catch (err) {
      setMarketStatus('安装失败: ' + (err?.message || String(err)));
    } finally {
      setInstalling('');
    }
  }, [shell, loadSettings, refresh]);

  useEffect(() => { void loadSettings(); }, [loadSettings]);

  const addedIds = useMemo(() => {
    const keys = new Set();
    for (const agent of members || []) {
      keys.add(agent.id);
      keys.add(agent.runtime);
      keys.add(String(agent.id || '').split('-')[0]);
    }
    return keys;
  }, [members]);

  const installedTerminals = useMemo(
    () => (terminals || []).filter((terminal) => terminal && terminal.installed !== false),
    [terminals],
  );

  const installedAgents = useMemo(() => {
    const map = new Map();
    for (const candidate of probes || []) {
      if (candidate && candidate.installed !== false) map.set(candidate.id, candidate);
    }
    for (const member of members || []) {
      if (member && !map.has(member.id)) {
        map.set(member.id, {id: member.id, runtime: member.runtime, name: member.display_name || member.id, installed: true, kind: 'agent'});
      }
    }
    return [...map.values()];
  }, [probes, members]);

  const missingAgents = useMemo(
    () => (probes || []).filter((candidate) => candidate && candidate.installed === false),
    [probes],
  );

  const modelState = !apiKeyMask ? '未配置' : (model ? '已配置' : '已保存凭据，未选择模型');
  const terminalValue = installedTerminals.some((terminal) => terminal.id === config?.shell?.defaultTerminal)
    ? config?.shell?.defaultTerminal
    : (installedTerminals[0]?.id || '');
  async function scanHosts() {
    setProbeStatus('扫描中…');
    setTerminalStatus('扫描中…');
    try {
      await loadSettings();
      setStatus('已重新扫描');
    } catch (err) {
      const message = '扫描失败：' + String(err?.message || err);
      setProbeStatus(message);
      setTerminalStatus(message);
    }
  }

  async function addAgent(candidate) {
    setStatus('添加中…');
    try {
      const id = candidate.id;
      const spec = {
        id,
        runtime: candidate.runtime || id,
        display_name: candidate.name || candidate.display_name || id,
        wake_mode: 'consult',
      };
      if (candidate.kind === 'desktop' && (candidate.bundleId || candidate.appPath)) {
        spec.desktopPane = {appPath: candidate.appPath, bundleId: candidate.bundleId};
      }
      await shell?.addAgent?.(spec);
      setStatus('已添加 ' + (candidate.name || id));
      await loadSettings();
      await refresh?.();
    } catch (err) { setStatus('添加失败：' + String(err?.message || err)); }
  }

  async function saveModel() {
    const typedKey = apiKey.trim();
    const selected = String(model || '').trim();
    if (!selected) { setStatus('请先选择模型'); return; }
    if (!typedKey && !apiKeyMask) { setStatus('请输入 API Key'); return; }
    setStatus('保存中…');
    try {
      if (!typedKey && apiKeyMask) {
        if (baseUrl && baseUrl !== storedBaseUrl) {
          setStatus('改 BaseURL 需重新输入 API Key');
          return;
        }
        await shell?.setQuorumConfig?.({ model: selected });
        setStatus('已保存模型 ' + selected);
      } else {
        if (!typedKey) { setStatus('请输入 API Key'); return; }
        const result = await shell?.saveQuorumModel?.({ baseUrl, apiKey: typedKey, model: selected });
        if (result && result.ok === false) throw new Error(result.error || '保存失败');
        setApiKey('');
        setStatus('已保存：' + ((result && result.model) || selected || '未命名模型'));
      }
      await loadSettings();
      await refresh?.();
    } catch (err) { setStatus('保存失败：' + String(err?.message || err)); }
  }

  async function detectModels() {
    setStatus('正在检测上游模型…');
    try {
      const ids = await shell?.fetchUpstreamModels?.(baseUrl, apiKey);
      const list = Array.isArray(ids) ? ids : [];
      setModels(list.map((id) => ({ value: id, label: id })));
      if (list.length && !model) setModel(list[0]);
      setStatus(list.length ? '已检测到 ' + list.length + ' 个模型' : '未检测到模型');
    } catch (err) { setStatus('检测失败：' + String(err?.message || err)); }
  }

  function updateLimit(key, value) {
    try {
      const parsed = parseLimit(key, value);
      setLimits((previous) => ({...(previous || {}), [key]: parsed}));
      setStatus('');
    } catch (err) {
      setStatus(String(err?.message || err));
    }
  }

  async function saveLimits() {
    setStatus('保存中…');
    try {
      const payload = sanitizeLimits(limits);
      const cfg = await shell?.setLimits?.(payload);
      setLimits(cfg?.limits || payload);
      setStatus('已保存');
      refresh?.();
    } catch (err) { setStatus('保存失败：' + String(err?.message || err)); }
  }

  async function reset() {
    if (!window.confirm('恢复出厂设置会清空 Agent、线程与会诊记录，确定继续？')) return;
    setStatus('重置中…');
    try {
      await shell?.factoryReset?.({keepAgents: false});
      await loadSettings();
      setStatus('已重置');
      await refresh?.();
    } catch (err) { setStatus('重置失败：' + String(err?.message || err)); }
  }

  return (
    <div className="settings-view">
      <div className="settings-scroll">
        <header className="settings-head">
          <HStack gap={2} vAlign="center">
            <IconButton label="返回" tooltip="返回会诊" variant="ghost" icon={<Icon icon={ArrowLeftIcon} />} onClick={onBack} />
            <h1>设置</h1>
          </HStack>
          {status ? <p className="settings-head-note">{status}</p> : null}
        </header>

        <div className="settings-sections">
          <Section title="终端">
            <div className="settings-row">
              <label htmlFor="terminalSelect">默认终端</label>
              <select
                id="terminalSelect"
                className="settings-input"
                value={terminalValue}
                onChange={async (event) => {
                  const id = event.target.value;
                  if (!id) return;
                  try {
                    await shell?.patchConfig?.({shell: {defaultTerminal: id}});
                    await loadSettings();
                    setStatus('已切换终端');
                  } catch (err) { setStatus('切换失败：' + String(err?.message || err)); }
                }}>
                {installedTerminals.length === 0 ? <option value="">未检测到已安装终端</option> : null}
                {installedTerminals.map((terminal) => (
                  <option key={terminal.id} value={terminal.id}>{terminal.name || terminal.id}</option>
                ))}
              </select>
              <button className="ctl-pill" type="button" onClick={() => void scanHosts()}>重新扫描</button>
              {terminalStatus ? <span className="settings-status" role="status">{terminalStatus}</span> : null}
            </div>
          </Section>

          <Section title="本机已探测的 Agent">
            <div className="settings-row">
              <button className="ctl-pill" type="button" onClick={() => void scanHosts()}>重新扫描</button>
              {probeStatus ? <span className="settings-status" role="status">{probeStatus}</span> : null}
            </div>
            <Grid columns={{minWidth: 280, max: 3}} gap={2}>
              {installedAgents.map((candidate) => {
                const added = addedIds.has(candidate.id) || addedIds.has(candidate.runtime);
                return (
                  <Card key={candidate.id} padding={2} variant="muted">
                    <HStack gap={2} vAlign="center">
                      <Avatar src={brandSrc(candidate.runtime || candidate.id)} name={candidate.name || candidate.id} size="md" tooltip={false} />
                      <VStack gap={0.5}>
                        <span className="row-title">{candidate.name || candidate.id}</span>
                        <span className="row-sub">{candidate.version || (candidate.kind === 'desktop' ? '桌面应用' : '命令行')}</span>
                      </VStack>
                      <StackItem size="fill" />
                      {added ? <span className="row-state st-done">已添加</span> : <Button label="添加" size="sm" variant="secondary" onClick={() => void addAgent(candidate)} />}
                    </HStack>
                  </Card>
                );
              })}
            </Grid>

            <Collapsible className="settings-subcollapsible" defaultIsOpen={false} trigger={<h3>支持的 Agent <span className="settings-count">{missingAgents.length} 个未安装</span></h3>}>
              <Grid columns={{minWidth: 240, max: 4}} gap={2}>
                {missingAgents.map((candidate) => (
                  <Card key={candidate.id} padding={2}>
                    <HStack gap={1.5} vAlign="center">
                      <Avatar src={brandSrc(candidate.runtime || candidate.id)} name={candidate.name || candidate.id} size="sm" tooltip={false} />
                      <VStack gap={0}>
                        <span className="row-title">{candidate.name || candidate.id}</span>
                        <span className="row-sub">{candidateKind(candidate)}</span>
                      </VStack>
                      <StackItem size="fill" />
                      <span className="row-state st-idle">未安装</span>
                    </HStack>
                  </Card>
                ))}
              </Grid>
            </Collapsible>
          </Section>

          <Section title="群主 Quorum 与模型">
            <div className="settings-row">
              <span className="settings-status" role="status">凭据：{apiKeyMask ? '已保存 ' + apiKeyMask : '未保存'}</span>
              <span className="settings-status" role="status">模型：{model || '未选择'}（{modelState}）</span>
            </div>
            <div className="settings-row">
              <label htmlFor="quorumBaseUrl">BaseURL</label>
              <input
                id="quorumBaseUrl"
                className="settings-input"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.openai.com/v1"
              />
            </div>
            <div className="settings-row">
              <label htmlFor="quorumApiKey">API Key</label>
              <input
                id="quorumApiKey"
                className="settings-input"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={apiKeyMask ? '已保存 ' + apiKeyMask + '，留空沿用' : '输入 API Key'}
              />
            </div>
            <div className="settings-row">
              <label htmlFor="quorumModel">模型</label>
              <select
                id="quorumModel"
                className="settings-input"
                value={model}
                onChange={(e) => setModel(e.target.value)}
              >
                {model ? <option value={model}>{model}</option> : <option value="">选择模型</option>}
                {(models || []).filter((option) => option.value !== model).map((option, index) => (
                  <option key={(option.value || option.label) + index} value={option.value}>{option.label || option.value}</option>
                ))}
              </select>
              <button className="ctl-pill" type="button" onClick={() => void detectModels()}>检测模型</button>
              <button className="ctl-pill" type="button" onClick={() => void saveModel()}>保存凭据</button>
            </div>
          </Section>

          <Section title="运行限制">
            {limits ? (
              <Grid columns={{minWidth: 180, max: 3}} gap={2}>
                <TextInput label="线程跳数上限" value={String(limits.maxHops ?? '')} onChange={(v) => updateLimit('maxHops', v)} />
                <TextInput label="会诊超时（秒）" value={String(limits.consultTimeoutS ?? '')} onChange={(v) => updateLimit('consultTimeoutS', v)} />
                <TextInput label="每分钟派发上限" value={String(limits.ratePerMin ?? '')} onChange={(v) => updateLimit('ratePerMin', v)} />
                <TextInput label="线程 token 预算" value={String(limits.budgetTokens ?? '')} onChange={(v) => updateLimit('budgetTokens', v)} />
                <TextInput label="每 Agent 并发" value={String(limits.maxConcurrentPerAgent ?? '')} onChange={(v) => updateLimit('maxConcurrentPerAgent', v)} />
                <TextInput label="回复字数上限" value={String(limits.maxReplyChars ?? '')} onChange={(v) => updateLimit('maxReplyChars', v)} />
                <button className="ctl-pill" type="button" onClick={() => void saveLimits()}>保存限制</button>
              </Grid>
            ) : null}
          </Section>

          <Section title="插件市场">
            <div className="settings-row">
              <span className="settings-hint">完整市场有独立页面，支持搜索、截图、评分和安装。</span>
              <button className="ctl-pill" type="button" onClick={onMarket}>打开完整市场</button>
            </div>
            {market.length ? (
              <Grid columns={{minWidth: 220, max: 3}} gap={2}>
                {market.map((plugin) => (
                  <Card key={plugin.id + '@' + plugin.version} padding="sm">
                    <VStack gap={1}>
                      {Array.isArray(plugin.screenshots) && plugin.screenshots[0] ? (
                        <MarketShot src={plugin.screenshots[0]} />
                      ) : null}
                      <HStack gap={2} align="center">
                        <strong>{plugin.displayName || plugin.id}</strong>
                        <span className="row-state st-idle">{plugin.version}</span>
                        {plugin.__sample ? <span className="row-state st-idle">示例</span> : null}
                        {plugin.rating ? <span className="settings-hint">★ {Number(plugin.rating).toFixed(1)} ({plugin.ratingCount || 0})</span> : null}
                      </HStack>
                      <span className="settings-hint">{plugin.description || plugin.id + ' · ' + plugin.runtime}</span>
                      <HStack gap={2} align="center">
                        {plugin.__sample ? (
                          <span className="settings-hint">配置索引后可安装；当前是示例卡片</span>
                        ) : (
                          <>
                            <button className="ctl-pill" type="button" disabled={installing === plugin.id} onClick={() => void installMarket(plugin.id)}>
                              {installing === plugin.id ? '安装中…' : '安装'}
                            </button>
                            <span className="settings-hint">agent-hub plugin install {plugin.id}</span>
                          </>
                        )}
                      </HStack>
                    </VStack>
                  </Card>
                ))}
              </Grid>
            ) : (
              <span className="settings-hint">还没有索引缓存。先运行 agent-hub plugin index &lt;url&gt; 或 plugin watch &lt;url&gt;。</span>
            )}
            {marketStatus ? <span className="settings-hint">{marketStatus}</span> : null}
          </Section>

          <section className="settings-section settings-appearance">
            <div className="settings-row settings-appearance-row">
              <h2>外观</h2>
              <SegmentedControl key={skin} label="皮肤" value={skin} onChange={(value) => setSkin?.(value)} size="sm">
                <SegmentedControlItem value="daylight" label="浅色" isLabelHidden icon={<Icon icon={SunIcon} />} />
                <SegmentedControlItem value="midnight" label="深色" isLabelHidden icon={<Icon icon={MoonIcon} />} />
                <SegmentedControlItem value="auto" label="跟随系统" isLabelHidden icon={<Icon icon={ComputerDesktopIcon} />} />
              </SegmentedControl>
            </div>
          </section>

          <section className="settings-section settings-danger">
            <div className="settings-row settings-danger-row">
              <h2>恢复出厂设置</h2>
              <button className="ctl-pill ctl-danger" type="button" onClick={() => void reset()}>恢复出厂设置</button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
