import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {Card} from '@astryxdesign/core/Card';
import {Icon} from '@astryxdesign/core/Icon';
import {CheckIcon} from '@heroicons/react/24/outline';
import {brandSrc} from './bridge';
import {formatAddAgentStatus, statusTone, toneAria} from './status-tone.js';

const nativeControlStyle = {
  font: 'inherit', fontSize: '13px', letterSpacing: 'normal', color: 'light-dark(#1c1c1c, #f5f5f5)',
  background: 'var(--color-background-muted)', border: '0.5px solid var(--color-border)',
  borderRadius: '8px', padding: '6px 10px', minHeight: '34px', flex: '1 1 auto', minWidth: 0,
};
const logoStyle = {width: '28px', height: '28px', objectFit: 'contain', display: 'block'};
function NativeInput({label, ...props}) { return React.createElement('input', {...props, 'aria-label': label, style: nativeControlStyle}); }
function NativeSelect({label, children, ...props}) { return React.createElement('select', {...props, 'aria-label': label, style: nativeControlStyle}, children); }
function NativeCheckbox({label, ...props}) { return React.createElement('input', {...props, type: 'checkbox', 'aria-label': label, style: {flex: 'none'}}); }

function ClickableCard({label, role = 'button', variant, isDisabled = false, onClick, onKeyDown, children, ...props}) {
  return (
    <Card
      {...props}
      variant={variant}
      role={role}
      tabIndex={isDisabled ? -1 : 0}
      aria-label={label || props['aria-label']}
      aria-disabled={isDisabled || undefined}
      onClick={(event) => { if (!isDisabled) onClick?.(event); }}
      onKeyDown={(event) => {
        if (onKeyDown) { onKeyDown(event); return; }
        if (isDisabled) return;
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onClick?.(event); }
      }}
    >
      {children}
    </Card>
  );
}

const STEPS = [
  { label: '连接环境' },
  { label: '群主模型' },
];

function stepDotVariant(index, step) {
  if (index < step) return 'onboard-step-dot-done';
  if (index === step) return 'onboard-step-dot-active';
  return 'onboard-step-dot';
}

const MODEL_PRESETS = [
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
  { id: 'stepfun', label: 'StepFun', baseUrl: 'https://api.stepfun.com/v1', model: 'step-3.5-flash' },
  { id: 'custom', label: '自定义', baseUrl: '', model: '' },
];

export default function Onboarding({onDone}) {
  const shell = window.shell;
  const [step, setStep] = useState(0);
  const [hubReady, setHubReady] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [models, setModels] = useState([]);
  const [preset, setPreset] = useState('custom');
  const [alreadyConfigured, setAlreadyConfigured] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const userToggledEnabledRef = useRef(false);
  const [terminals, setTerminals] = useState([]);
  const [terminal, setTerminal] = useState('');
  const [candidates, setCandidates] = useState([]);
  const [registered, setRegistered] = useState(() => new Set());
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);

  const scanAgents = useCallback(async (quiet = false) => {
    if (!quiet) setStatus('正在扫描本机 Agent…');
    setScanning(true);
    try {
      const [hosts, snap] = await Promise.all([
        shell?.getHosts?.(),
        shell?.snapshot?.().catch(() => null),
      ]);
      if (!hosts) return false;
      const ids = new Set();
      (Array.isArray(snap?.agents) ? snap.agents : []).forEach((a) => {
        if (!a) return;
        if (a.id) ids.add(a.id);
        if (a.runtime) ids.add(a.runtime);
      });
      const raw = Array.isArray(hosts?.candidates) && hosts.candidates.length
        ? hosts.candidates
        : (Array.isArray(hosts?.agents) ? hosts.agents : []).map((a) => ({id: a.id, name: a.id, kind: 'cli', installed: a.installed}));
      const installed = raw.filter((c) => c && (c.installed !== false || c.kind === 'desktop'));
      setRegistered(ids);
      setCandidates(installed);
      if (!quiet) setStatus(installed.length ? '已探测到 ' + installed.length + ' 个可用 Agent' : '未检测到已安装 Agent');
      return true;
    } catch (err) {
      if (!quiet) setStatus('扫描失败：' + String(err?.message || err));
      return false;
    } finally {
      setScanning(false);
    }
  }, [shell]);

  useEffect(() => {
    let alive = true;
    let timer = 0;
    const loadInitial = async (attempt) => {
      let ok = false;
      try {
        const res = await shell?.quorumModels?.();
        const current = res?.current || {};
        if (!alive) return;
        // 引导页 BaseURL 必须留空，不沿用可能残留的旧配置。
        setBaseUrl('');
        setModel(current.model || '');
        setModels(current.model ? [current.model] : []);
        const configured = Boolean(current.configured);
        setAlreadyConfigured(configured);
        if (configured && !userToggledEnabledRef.current) setEnabled(true);
        if (res) ok = true;
      } catch { /* Hub 可能仍在自启中，下面按需重试 */ }
      try {
        const [list, cfg] = await Promise.all([
          shell?.listTerminals?.(),
          shell?.getConfig?.().catch(() => null),
        ]);
        if (!alive) return;
        const installed = (Array.isArray(list) ? list : []).filter((t) => t && t.installed !== false);
        setTerminals(installed);
        setTerminal((prev) => prev || cfg?.shell?.defaultTerminal || installed[0]?.id || '');
        if (installed.length) ok = true;
      } catch { /* 同上 */ }
      const scanned = await scanAgents(true);
      if (!alive) return;
      if (ok || scanned) {
        setHubReady(true);
        setStatus((prev) => prev === '正在连接本地 Hub…' ? '' : prev);
        return;
      }
      if (attempt < 5 && shell) {
        setStatus('正在连接本地 Hub…');
        timer = window.setTimeout(() => { void loadInitial(attempt + 1); }, 1000);
      } else {
        setStatus('');
      }
    };
    void loadInitial(0);
    return () => { alive = false; if (timer) window.clearTimeout(timer); };
  }, [shell, scanAgents]);

  function applyPreset(item) {
    setPreset(item.id);
    setBaseUrl(item.baseUrl);
    if (item.model) {
      setModel(item.model);
      setModels((prev) => prev.includes(item.model) ? prev : [item.model, ...prev]);
    }
    setStatus('');
  }

  async function detectModels() {
    if (!baseUrl.trim()) { setStatus('请先填写 BaseURL'); return; }
    if (!/^https?:\/\/.+/i.test(baseUrl.trim())) { setStatus('BaseURL 须以 http:// 或 https:// 开头'); return; }
    setStatus('正在检测上游模型…');
    try {
      const ids = await shell?.fetchUpstreamModels?.(baseUrl, apiKey);
      const list = Array.isArray(ids) ? ids : [];
      setModels(list);
      if (list.length && !model) setModel(list[0]);
      setStatus(list.length ? '已检测到 ' + list.length + ' 个模型' : '未检测到模型，可手动输入');
    } catch (err) {
      setStatus('检测失败：' + String(err?.message || err));
    }
  }

  async function addCandidate(candidate) {
    try {
      const spec = {
        id: candidate.id,
        runtime: candidate.runtime || candidate.id,
        display_name: candidate.name || candidate.display_name || candidate.id,
        wake_mode: 'consult',
      };
      const result = await shell?.addAgent?.(spec);
      setRegistered((previous) => new Set(previous).add(candidate.id).add(candidate.runtime || candidate.id));
      setStatus(formatAddAgentStatus(candidate.name || candidate.id, result));
    } catch (err) {
      setStatus('添加失败：' + String(err?.message || err));
    }
  }

  function close() {
    try { window.localStorage.setItem('quorum.omb.onboarded', '1'); } catch { /* ignore */ }
    onDone?.();
  }

  function skip() {
    try { window.localStorage.setItem('quorum.omb.setupSkipped', '1'); } catch { /* ignore */ }
    close();
  }

  async function finish() {
    const trimmedUrl = baseUrl.trim();
    const trimmedKey = apiKey.trim();
    const trimmedModel = model.trim();
    if (trimmedKey && trimmedUrl && !/^https?:\/\/.+/i.test(trimmedUrl)) {
      setStatus('BaseURL 须以 http:// 或 https:// 开头');
      return;
    }
    if (trimmedKey && (!trimmedUrl || !trimmedModel)) {
      setStatus('已填写 API Key，请补全 BaseURL 与模型后再保存，或先清空 API Key');
      return;
    }
    setSaving(true);
    setStatus('保存中…');
    try {
      if (trimmedKey && trimmedUrl && trimmedModel && shell?.saveQuorumModel) {
        await shell.saveQuorumModel({baseUrl: trimmedUrl, apiKey: trimmedKey, model: trimmedModel});
      }
      if (terminal && shell?.patchConfig) {
        await shell.patchConfig({shell: {defaultTerminal: terminal}});
      }
      if (shell?.setQuorumConfig) {
        const canEnable = Boolean(alreadyConfigured || (trimmedKey && trimmedUrl && trimmedModel));
        await shell.setQuorumConfig({enabled: enabled && canEnable});
      }
      setStatus('');
      close();
    } catch (err) {
      setStatus('保存失败：' + String(err?.message || err));
    } finally {
      setSaving(false);
    }
  }

  const baseUrlInvalid = Boolean(baseUrl.trim()) && !/^https?:\/\/.+/i.test(baseUrl.trim());
  const hasModelCreds = alreadyConfigured || Boolean(apiKey.trim() && baseUrl.trim() && model.trim());

  return (
    <Card variant="onboard-view" aria-label="初始设置">
      <Card variant="onboard-frame">
        <Card variant="onboard-head">
          <Card variant="onboard-brand">
            <Card variant="onboard-logo" aria-hidden="true">
              {React.createElement('img', {src: './assets/quorum-logo-256.png', alt: '', style: logoStyle})}
            </Card>
            <Card variant="onboard-title-group">
              <Heading level={1} type="onboard-title" color="row-primary">欢迎使用 Quorum</Heading>
              <Text as="p" type="onboard-sub" color="secondary">只需两步即可开始协作，所有凭据仅保存在本机。</Text>
            </Card>
          </Card>
          <Card variant="onboard-tabs" role="tablist">
            {STEPS.map((item, index) => (
              <ClickableCard
                key={item.label}
                role="tab"
                label={index + 1 + ' · ' + item.label}
                aria-selected={step === index}
                variant={step === index ? 'onboard-tab-active' : 'onboard-tab'}
                onClick={() => setStep(index)}
              >
                <Card variant={stepDotVariant(index, step)}>
                  {index < step ? <Icon icon={CheckIcon} size="xsm" /> : <Text type="inherit">{index + 1}</Text>}
                </Card>
                <Text type="inherit">{item.label}</Text>
              </ClickableCard>
            ))}
          </Card>
        </Card>

        <Card variant="onboard-body">
          {step === 0 ? (
            <Card variant="onboard-pane" data-pane="0">
              <Card variant="onboard-section-head">
                <Text type="onboard-section-title" color="primary">已探测的本机 Agent</Text>
                <ClickableCard label="扫描本机 Agent" variant="settings-ctl" isDisabled={scanning} onClick={() => void scanAgents(false)}>
                  {scanning ? '扫描中…' : '重新扫描'}
                </ClickableCard>
              </Card>
              <Card variant="onboard-probe-list" role="list">
                {candidates.length ? candidates.map((candidate) => {
                  const added = registered.has(candidate.id) || registered.has(candidate.runtime);
                  return (
                    <Card variant="onboard-probe-item" role="listitem" key={candidate.id}>
                      <Card variant="onboard-probe-icon" aria-hidden="true"><img src={brandSrc(candidate.runtime || candidate.id)} alt="" width="28" height="28" /></Card>
                      <Card variant="onboard-probe-info">
                        <Text type="onboard-probe-name" color="primary" maxLines={1}>{candidate.name || candidate.id}</Text>
                        <Text type="onboard-probe-version" color="disabled" maxLines={1}>{candidate.kind === 'desktop' ? '桌面应用' : (candidate.version || '命令行')}</Text>
                      </Card>
                      {added ? <Text type="onboard-probe-badge" color="success">已添加</Text> : <ClickableCard label={'添加 ' + (candidate.name || candidate.id)} variant="onboard-probe-add" onClick={() => void addCandidate(candidate)}>添加</ClickableCard>}
                    </Card>
                  );
                }) : (
                  <Card variant="onboard-empty">
                    <Text type="onboard-note" color="secondary">{scanning || !hubReady ? '正在探测本机已安装的 CLI 与桌面应用…' : '暂未检测到已安装的 Agent，你也可以先跳过并在设置页添加。'}</Text>
                  </Card>
                )}
              </Card>

              <Card variant="onboard-terminal-row">
                <Text as="label" htmlFor="obTerminalSelect" type="settings-label" color="primary">默认终端</Text>
                <NativeSelect id="obTerminalSelect" label="默认终端" value={terminal} onChange={(e) => setTerminal(e.target.value)}>
                  {terminals.length ? terminals.map((t) => <option key={t.id} value={t.id}>{t.name || t.id}</option>) : <option value="">未检测到已安装终端</option>}
                </NativeSelect>
              </Card>
            </Card>
          ) : null}

          {step === 1 ? (
            <Card variant="onboard-pane" data-pane="1">
              <Text as="p" type="onboard-note" color="secondary">群主负责分诊与派发任务，需要一个 OpenAI 兼容模型；暂时没有 Key 也可以直接跳过，之后在 设置 → 模型 中补配。</Text>
              <Card variant="onboard-presets" role="group" aria-label="常用提供商预设">
                {MODEL_PRESETS.map((item) => (
                  <ClickableCard
                    key={item.id}
                    label={item.label}
                    aria-pressed={preset === item.id}
                    variant={preset === item.id ? 'onboard-preset-active' : 'onboard-preset'}
                    onClick={() => applyPreset(item)}
                  >
                    <Text type="inherit">{item.label}</Text>
                  </ClickableCard>
                ))}
              </Card>
              <Card variant="onboard-row">
                <Text as="label" htmlFor="obBaseUrl" type="settings-label" color="primary">BaseURL</Text>
                <NativeInput id="obBaseUrl" label="BaseURL" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.openai.com/v1" />
              </Card>
              {baseUrlInvalid ? <Text as="p" type="onboard-error" color="error">BaseURL 须以 http:// 或 https:// 开头</Text> : null}
              <Card variant="onboard-row">
                <Text as="label" htmlFor="obApiKey" type="settings-label" color="primary">API Key</Text>
                <NativeInput
                  id="obApiKey"
                  label="API Key"
                  type="password"
                  value={apiKey}
                  onChange={(e) => {
                    const v = e.target.value;
                    setApiKey(v);
                    if (v.trim() && !userToggledEnabledRef.current) setEnabled(true);
                  }}
                  placeholder={alreadyConfigured ? '已存在本地凭据，留空保留' : 'sk-...'}
                />
              </Card>
              <Card variant="onboard-row">
                <Text as="label" htmlFor="obModel" type="settings-label" color="primary">模型</Text>
                <NativeInput id="obModel" label="模型" list="obModelOptions" value={model} onChange={(e) => setModel(e.target.value)} placeholder="填入 BaseURL 后检测，或手动输入模型名" />
                <datalist id="obModelOptions">
                  {models.map((m) => <option key={m} value={m} />)}
                </datalist>
                <ClickableCard label="检测模型" variant="settings-ctl" isDisabled={!baseUrl.trim() || baseUrlInvalid} onClick={() => void detectModels()}>检测模型</ClickableCard>
              </Card>
              <Text as="label" htmlFor="obQuorum" type="onboard-switch" color="primary">
                <NativeCheckbox
                  id="obQuorum"
                  label="启用 Quorum 群主"
                  checked={enabled && hasModelCreds}
                  disabled={!hasModelCreds}
                  onChange={(e) => { userToggledEnabledRef.current = true; setEnabled(e.target.checked); }}
                />
                <Text type="onboard-switch-label" color={hasModelCreds ? 'primary' : 'disabled'}>
                  {hasModelCreds ? '启用 Quorum 群主（自动分诊与派发）' : '填写完整模型配置后可启用群主'}
                </Text>
              </Text>
            </Card>
          ) : null}
        </Card>

        <Card variant="onboard-foot">
          <Text type="onboard-status" color={statusTone(status) === 'error' ? 'error' : statusTone(status) === 'ok' ? 'success' : 'secondary'} {...toneAria(statusTone(status))}>{status}</Text>
          {step > 0 ? <ClickableCard label="上一步" variant="settings-ctl" onClick={() => setStep(step - 1)}>上一步</ClickableCard> : null}
          <ClickableCard label="跳过引导" variant="settings-ctl" onClick={skip}>跳过引导</ClickableCard>
          {step < 1 ? (
            <ClickableCard label="下一步" variant="onboard-ctl-primary" onClick={() => setStep(step + 1)}>下一步</ClickableCard>
          ) : (
            <ClickableCard label="完成并进入" variant="onboard-ctl-primary" isDisabled={saving} onClick={() => void finish()}>{saving ? '保存中…' : '完成并进入'}</ClickableCard>
          )}
        </Card>
      </Card>
    </Card>
  );
}
