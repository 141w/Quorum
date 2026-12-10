import React, {useEffect, useState} from 'react';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {Card} from '@astryxdesign/core/Card';
import {brandSrc} from './bridge';
import {statusTone, toneAria} from './status-tone.js';

const nativeControlStyle = {
  font: 'inherit', fontSize: '13px', letterSpacing: 'normal', color: 'light-dark(#1c1c1c, #f5f5f5)',
  background: 'var(--color-background-muted)', border: '0.5px solid var(--color-border)',
  borderRadius: '8px', padding: '6px 10px', minHeight: '32px', flex: '1 1 auto', minWidth: 0,
};
function NativeInput({label, ...props}) { return React.createElement('input', {...props, 'aria-label': label, style: nativeControlStyle}); }
function NativeSelect({label, children, ...props}) { return React.createElement('select', {...props, 'aria-label': label, style: nativeControlStyle}, children); }
function NativeCheckbox({label, ...props}) { return React.createElement('input', {...props, type: 'checkbox', 'aria-label': label, style: {flex: 'none'}}); }
function NativeRadio({label, ...props}) { return React.createElement('input', {...props, type: 'radio', 'aria-label': label, style: {accentColor: 'var(--color-accent)', flex: 'none'}}); }

function ClickableCard({label, role = 'button', variant, isDisabled = false, onClick, onKeyDown, children, ...props}) {
  return (
    <Card
      {...props}
      variant={variant}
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
    >
      {children}
    </Card>
  );
}

const STEPS = ['群主模型', '扫描本机 Agent', '选择终端'];

export default function Onboarding({onDone}) {
  const shell = window.shell;
  const [step, setStep] = useState(0);
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [models, setModels] = useState([]);
  const [enabled, setEnabled] = useState(true);
  const [terminals, setTerminals] = useState([]);
  const [terminal, setTerminal] = useState('');
  const [candidates, setCandidates] = useState([]);
  const [registered, setRegistered] = useState(() => new Set());
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await shell?.quorumModels?.();
        const current = res?.current || {};
        if (!alive) return;
        // 引导页 BaseURL 必须留空，不沿用可能残留的旧配置。
        setBaseUrl('');
        setModel(current.model || '');
        setModels(current.model ? [current.model] : []);
      } catch { /* 凭据可能为空 */ }
      try {
        const list = await shell?.listTerminals?.();
        const installed = (Array.isArray(list) ? list : []).filter((t) => t && t.installed !== false);
        const cfg = await shell?.getConfig?.();
        if (!alive) return;
        setTerminals(installed);
        setTerminal(cfg?.shell?.defaultTerminal || installed[0]?.id || '');
      } catch { /* 预览态可为空 */ }
    })();
    return () => { alive = false; };
  }, [shell]);

  async function scanAgents() {
    setStatus('扫描中…');
    try {
      const hosts = await shell?.getHosts?.();
      const snap = await shell?.snapshot?.();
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
      setStatus(installed.length ? '' : '没有检测到已安装的 Agent');
    } catch (err) {
      setStatus('扫描失败：' + String(err?.message || err));
    }
  }

  useEffect(() => {
    if (step === 1 && candidates.length === 0 && shell?.getHosts) void scanAgents();
  }, [step]);

  async function detectModels() {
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
      const spec = {id: candidate.id, runtime: candidate.id, wake_mode: 'consult'};
      if (candidate.kind === 'desktop' && (candidate.bundleId || candidate.appPath)) {
        spec.desktopPane = {appPath: candidate.appPath, bundleId: candidate.bundleId};
      }
      await shell?.addAgent?.(spec);
      setRegistered((previous) => new Set(previous).add(candidate.id).add(candidate.runtime || candidate.id));
      setStatus('已添加 ' + (candidate.name || candidate.id));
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
    setSaving(true);
    setStatus('保存中…');
    try {
      if (apiKey && shell?.saveQuorumModel) {
        await shell.saveQuorumModel({baseUrl, apiKey, model});
      }
      if (terminal && shell?.patchConfig) {
        await shell.patchConfig({shell: {defaultTerminal: terminal}});
      }
      if (shell?.setQuorumConfig) {
        await shell.setQuorumConfig({enabled});
      }
      setStatus('');
      close();
    } catch (err) {
      setStatus('保存失败：' + String(err?.message || err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card variant="onboard-view" aria-label="初始设置">
      <Card variant="onboard-frame">
        <Card variant="onboard-head">
          <Heading level={1} type="onboard-title" color="row-primary">配置 Quorum</Heading>
          <Text as="p" type="onboard-sub" color="disabled">首次使用需要完成三项设置；凭据只保存在本机。</Text>
          <Card variant="onboard-tabs" role="tablist">
            {STEPS.map((label, index) => (
              <ClickableCard
                key={label}
                role="tab"
                label={index + 1 + ' · ' + label}
                aria-selected={step === index}
                variant={step === index ? 'onboard-tab-active' : 'onboard-tab'}
                onClick={() => setStep(index)}
              >
                {index + 1} · {label}
              </ClickableCard>
            ))}
          </Card>
        </Card>

        <Card variant="onboard-body">
          {step === 0 ? (
            <Card variant="onboard-pane" data-pane="0">
              <Text as="p" type="onboard-note" color="disabled">群主负责分诊与派发，需要一个 OpenAI 兼容模型。没有也可以先跳过，之后在设置页补。</Text>
              <Card variant="onboard-row">
                <Text as="label" htmlFor="obBaseUrl" type="settings-label" color="primary">BaseURL</Text>
                <NativeInput id="obBaseUrl" label="BaseURL" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.openai.com/v1" />
              </Card>
              <Card variant="onboard-row">
                <Text as="label" htmlFor="obApiKey" type="settings-label" color="primary">API Key</Text>
                <NativeInput id="obApiKey" label="API Key" type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="sk-..." />
              </Card>
              <Card variant="onboard-row">
                <Text as="label" htmlFor="obModel" type="settings-label" color="primary">模型</Text>
                <NativeSelect id="obModel" label="模型" value={model} onChange={(e) => setModel(e.target.value)}>
                  {model ? <option value={model}>{model}</option> : null}
                  {models.filter((m) => m !== model).map((m) => <option key={m} value={m}>{m}</option>)}
                  {!model && models.length === 0 ? <option value="">填入 BaseURL 后检测</option> : null}
                </NativeSelect>
                <ClickableCard label="检测模型" variant="settings-ctl" onClick={() => void detectModels()}>检测模型</ClickableCard>
              </Card>
              <Text as="label" htmlFor="obQuorum" type="onboard-switch" color="primary">
                <NativeCheckbox id="obQuorum" label="启用 Quorum 群主" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                <Text type="onboard-switch-label" color="primary">启用 Quorum 群主</Text>
              </Text>
            </Card>
          ) : null}

          {step === 1 ? (
            <Card variant="onboard-pane" data-pane="1">
              <Text as="p" type="onboard-note" color="disabled">扫描本机已安装的 CLI 与桌面应用，选择要加入会诊的 Agent；也可以以后在设置页添加。</Text>
              <Card variant="onboard-row">
                <ClickableCard label="扫描本机 Agent" variant="settings-ctl" onClick={() => void scanAgents()}>扫描本机 Agent</ClickableCard>
              </Card>
              <Card variant="onboard-probe-list" role="list">
                {candidates.map((candidate) => {
                  const added = registered.has(candidate.id) || registered.has(candidate.runtime);
                  return (
                    <Card variant="onboard-probe-item" role="listitem" key={candidate.id}>
                      <Card variant="onboard-probe-icon" aria-hidden="true"><img src={brandSrc(candidate.id)} alt="" width="28" height="28" /></Card>
                      <Text type="onboard-probe-name" color="primary">{candidate.name || candidate.id}</Text>
                      <Text type="onboard-probe-version" color="disabled">{candidate.kind === 'desktop' ? '桌面应用' : (candidate.version || '命令行')}</Text>
                      {added ? <Text type="onboard-probe-badge" color="secondary">已添加</Text> : <ClickableCard label="添加" variant="onboard-probe-add" onClick={() => void addCandidate(candidate)}>添加</ClickableCard>}
                    </Card>
                  );
                })}
              </Card>
            </Card>
          ) : null}

          {step === 2 ? (
            <Card variant="onboard-pane" data-pane="2">
              <Text as="p" type="onboard-note" color="disabled">CLI 类 Agent 会被唤起到这个终端；只列出本机已安装的。</Text>
              <Card variant="onboard-terminal-list" role="radiogroup" aria-label="选择终端">
                {terminals.map((t) => (
                  <Text as="label" type="onboard-terminal-opt" color="primary" htmlFor={'obTerminal-' + t.id} key={t.id}>
                    <NativeRadio id={'obTerminal-' + t.id} label={t.name || t.id} name="obTerminal" value={t.id} checked={terminal === t.id} onChange={() => setTerminal(t.id)} />
                    <Text type="onboard-terminal-name" color="primary">{t.name || t.id}</Text>
                  </Text>
                ))}
                {terminals.length === 0 ? <Text as="p" type="settings-hint" color="secondary">没有检测到已安装终端</Text> : null}
              </Card>
            </Card>
          ) : null}
        </Card>

        <Card variant="onboard-foot">
          <Text type="onboard-status" color={statusTone(status) === 'error' ? 'error' : statusTone(status) === 'ok' ? 'success' : 'secondary'} {...toneAria(statusTone(status))}>{status}</Text>
          {step > 0 ? <ClickableCard label="上一步" variant="settings-ctl" onClick={() => setStep(step - 1)}>上一步</ClickableCard> : null}
          <ClickableCard label="跳过引导" variant="settings-ctl" onClick={skip}>跳过引导</ClickableCard>
          {step < 2 ? (
            <ClickableCard label="下一步" variant="onboard-ctl-primary" onClick={() => setStep(step + 1)}>下一步</ClickableCard>
          ) : (
            <ClickableCard label="完成并进入" variant="onboard-ctl-primary" isDisabled={saving} onClick={() => void finish()}>{saving ? '保存中…' : '完成并进入'}</ClickableCard>
          )}
        </Card>
      </Card>
    </Card>
  );
}
