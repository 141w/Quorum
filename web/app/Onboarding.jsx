import React, {useEffect, useState} from 'react';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {HStack, VStack} from '@astryxdesign/core/Layout';
import {Button} from '@astryxdesign/core/Button';
import {brandSrc} from './bridge';
import {statusTone, toneAria} from './status-tone.js';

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
    <Text as="div" type="inherit" color="inherit" className="onboard-view" aria-label="初始设置">
      <Text as="div" type="inherit" color="inherit" className="onboard-frame">
        <header className="onboard-head">
          <Heading level={1}>配置 Quorum</Heading>
          <Text as="p">首次使用需要完成三项设置；凭据只保存在本机。</Text>
          <Text as="div" type="inherit" color="inherit" className="onboard-tabs" role="tablist">
            {STEPS.map((label, index) => (
              <button
                key={label}
                type="button"
                role="tab"
                className={'onboard-tab' + (step === index ? ' active' : '')}
                aria-selected={step === index}
                onClick={() => setStep(index)}>
                {index + 1} · {label}
              </button>
            ))}
          </Text>
        </header>

        <Text as="div" type="inherit" color="inherit" className="onboard-body">
          {step === 0 ? (
            <section className="onboard-pane" data-pane="0">
              <Text as="p" className="settings-note">群主负责分诊与派发，需要一个 OpenAI 兼容模型。没有也可以先跳过，之后在设置页补。</Text>
              <Text as="div" type="inherit" color="inherit" className="settings-row"><label htmlFor="obBaseUrl">BaseURL</label><input id="obBaseUrl" className="settings-input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.openai.com/v1" /></Text>
              <Text as="div" type="inherit" color="inherit" className="settings-row"><label htmlFor="obApiKey">API Key</label><input id="obApiKey" className="settings-input" type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="sk-..." /></Text>
              <Text as="div" type="inherit" color="inherit" className="settings-row">
                <label htmlFor="obModel">模型</label>
                <select id="obModel" className="settings-input" value={model} onChange={(e) => setModel(e.target.value)}>
                  {model ? <option value={model}>{model}</option> : null}
                  {models.filter((m) => m !== model).map((m) => <option key={m} value={m}>{m}</option>)}
                  {!model && models.length === 0 ? <option value="">填入 BaseURL 后检测</option> : null}
                </select>
                <button type="button" className="ctl-pill" onClick={() => void detectModels()}>检测模型</button>
              </Text>
              <label className="switch-row" htmlFor="obQuorum"><input id="obQuorum" type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /><Text>启用 Quorum 群主</Text></label>
            </section>
          ) : null}

          {step === 1 ? (
            <section className="onboard-pane" data-pane="1">
              <Text as="p" className="settings-note">扫描本机已安装的 CLI 与桌面应用，选择要加入会诊的 Agent；也可以以后在设置页添加。</Text>
              <Text as="div" type="inherit" color="inherit" className="settings-row">
                <button type="button" className="ctl-pill" onClick={() => void scanAgents()}>扫描本机 Agent</button>
              </Text>
              <ul className="probe-list onboard-candidates">
                {candidates.map((candidate) => {
                  const added = registered.has(candidate.id) || registered.has(candidate.runtime);
                  return (
                    <li key={candidate.id}>
                      <Text className="p-icon" aria-hidden="true"><img src={brandSrc(candidate.id)} alt="" /></Text>
                      <Text className="p-name">{candidate.name || candidate.id}</Text>
                      <Text className="p-version">{candidate.kind === 'desktop' ? '桌面应用' : (candidate.version || '命令行')}</Text>
                      {added ? <Text className="p-badge">已添加</Text> : <button type="button" className="p-add" onClick={() => void addCandidate(candidate)}>添加</button>}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {step === 2 ? (
            <section className="onboard-pane" data-pane="2">
              <Text as="p" className="settings-note">CLI 类 Agent 会被唤起到这个终端；只列出本机已安装的。</Text>
              <Text as="div" type="inherit" color="inherit" className="terminal-list">
                {terminals.map((t) => (
                  <label className="terminal-opt" key={t.id}>
                    <input type="radio" name="obTerminal" value={t.id} checked={terminal === t.id} onChange={() => setTerminal(t.id)} />
                    <Text className="t-name">{t.name || t.id}</Text>
                  </label>
                ))}
                {terminals.length === 0 ? <Text as="p" className="settings-hint">没有检测到已安装终端</Text> : null}
              </Text>
            </section>
          ) : null}
        </Text>

        <footer className="onboard-foot">
          <Text className="inline-status" data-tone={statusTone(status)} {...toneAria(statusTone(status))}>{status}</Text>
          {step > 0 ? <button type="button" className="ctl-pill" onClick={() => setStep(step - 1)}>上一步</button> : null}
          <button type="button" className="ctl-pill" onClick={skip}>跳过引导</button>
          {step < 2 ? (
            <button type="button" className="ctl-pill primary" onClick={() => setStep(step + 1)}>下一步</button>
          ) : (
            <button type="button" className="ctl-pill primary" disabled={saving} onClick={() => void finish()}>{saving ? '保存中…' : '完成并进入'}</button>
          )}
        </footer>
      </Text>
    </Text>
  );
}
