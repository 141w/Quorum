import React, {useEffect, useState} from 'react';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {HStack, VStack, StackItem} from '@astryxdesign/core/Layout';
import {Button} from '@astryxdesign/core/Button';
import {TextInput} from '@astryxdesign/core/TextInput';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {RadioList, RadioListItem} from '@astryxdesign/core/RadioList';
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
    <VStack gap={3} padding={4} height="100%" isScrollable aria-label="初始设置">
      <VStack gap={1}>
        <Heading level={1}>配置 Quorum</Heading>
        <Text type="supporting">首次使用需要完成三项设置；凭据只保存在本机。</Text>
        <HStack gap={2}>
          {STEPS.map((label, index) => (
            <Button key={label} label={(index + 1) + ' · ' + label} variant={step === index ? 'primary' : 'ghost'} size="sm" onClick={() => setStep(index)} />
          ))}
        </HStack>
      </VStack>

      {step === 0 ? (
        <VStack gap={2}>
          <Text type="supporting">群主负责分诊与派发，需要一个 OpenAI 兼容模型。没有也可以先跳过，之后在设置页补。</Text>
          <TextInput label="BaseURL" value={baseUrl} onChange={(v) => setBaseUrl(v)} placeholder="https://api.openai.com/v1" />
          <TextInput label="API Key" type="password" value={apiKey} onChange={(v) => setApiKey(v)} placeholder="sk-..." />
          <HStack gap={2} vAlign="end">
            <TextInput label="模型" value={model} onChange={(v) => setModel(v)} placeholder="填入 BaseURL 后检测或手动输入" />
            <Button label="检测模型" variant="secondary" onClick={() => void detectModels()} />
          </HStack>
          <CheckboxInput label="启用 Quorum 群主" value={enabled} onChange={(checked) => setEnabled(checked)} />
        </VStack>
      ) : null}

      {step === 1 ? (
        <VStack gap={2}>
          <Text type="supporting">扫描本机已安装的 CLI 与桌面应用，选择要加入会诊的 Agent；也可以以后在设置页添加。</Text>
          <Button label="扫描本机 Agent" variant="secondary" onClick={() => void scanAgents()} />
          <VStack gap={1}>
            {candidates.map((candidate) => {
              const added = registered.has(candidate.id) || registered.has(candidate.runtime);
              return (
                <HStack key={candidate.id} gap={2} vAlign="center">
                  <img src={brandSrc(candidate.id)} alt="" width="20" height="20" />
                  <Text>{candidate.name || candidate.id}</Text>
                  <Text type="supporting">{candidate.kind === 'desktop' ? '桌面应用' : (candidate.version || '命令行')}</Text>
                  <StackItem size="fill" />
                  {added ? <Text type="supporting">已添加</Text> : <Button label="添加" size="sm" variant="secondary" onClick={() => void addCandidate(candidate)} />}
                </HStack>
              );
            })}
          </VStack>
        </VStack>
      ) : null}

      {step === 2 ? (
        <VStack gap={2}>
          <Text type="supporting">CLI 类 Agent 会被唤起到这个终端；只列出本机已安装的。</Text>
          {terminals.length ? (
            <RadioList label="默认终端" value={terminal} onChange={(v) => setTerminal(v)}>
              {terminals.map((t) => (
                <RadioListItem key={t.id} value={t.id} label={t.name || t.id} />
              ))}
            </RadioList>
          ) : (
            <Text type="supporting">没有检测到已安装终端</Text>
          )}
        </VStack>
      ) : null}

      <HStack gap={2} vAlign="center">
        <Text type="supporting" {...toneAria(statusTone(status))}>{status}</Text>
        <StackItem size="fill" />
        {step > 0 ? <Button label="上一步" variant="secondary" onClick={() => setStep(step - 1)} /> : null}
        <Button label="跳过引导" variant="ghost" onClick={skip} />
        {step < 2 ? (
          <Button label="下一步" variant="primary" onClick={() => setStep(step + 1)} />
        ) : (
          <Button label={saving ? '保存中…' : '完成并进入'} variant="primary" isLoading={saving} onClick={() => void finish()} />
        )}
      </HStack>
    </VStack>
  );
}
