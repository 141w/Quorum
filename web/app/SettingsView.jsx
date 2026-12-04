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
import {DropdownMenu} from '@astryxdesign/core/DropdownMenu';
import {ArrowLeftIcon} from '@heroicons/react/24/outline';
import {brandSrc} from './bridge';

const SUPPORTED = [
  {id: 'claude', name: 'Claude Code', runtime: 'claude', kind: 'CLI'},
  {id: 'deepseek', name: 'DeepSeek Harness', runtime: 'dsh', kind: 'CLI'},
  {id: 'opencode', name: 'OpenCode', runtime: 'opencode', kind: 'CLI'},
  {id: 'pi', name: 'Pi Agent', runtime: 'pi', kind: 'CLI'},
  {id: 'codex', name: 'Codex', runtime: 'codex', kind: 'CLI'},
  {id: 'qwen', name: 'Qwen Code', runtime: 'qwen', kind: 'CLI'},
  {id: 'qoder', name: 'Qoder', runtime: 'qoder', kind: '桌面应用'},
];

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

function Section({title, note, children}) {
  return (
    <section className="settings-section">
      <h2>{title}</h2>
      {note ? <p className="settings-note">{note}</p> : null}
      {children}
    </section>
  );
}

export default function SettingsView({onBack, members, refresh, skin = 'auto', setSkin}) {
  const shell = window.shell;
  const [config, setConfig] = useState(null);
  const [terminals, setTerminals] = useState([]);
  const [status, setStatus] = useState('');
  const [model, setModel] = useState('');
  const [limits, setLimits] = useState(null);

  const loadSettings = useCallback(async () => {
    const [cfg, terms] = await Promise.all([
      shell?.getConfig?.().catch(() => null),
      shell?.listTerminals?.().catch(() => []),
    ]);
    setConfig(cfg);
    setTerminals(Array.isArray(terms) ? terms : []);
    setModel(cfg?.quorum?.model || '');
    setLimits(cfg?.limits || null);
  }, [shell]);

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

  const terminalName = config?.shell?.defaultTerminal || '未设置';

  async function saveModel() {
    setStatus('保存中…');
    try { await shell?.setQuorumConfig?.({model}); setStatus('已保存'); refresh?.(); }
    catch (err) { setStatus('保存失败：' + String(err?.message || err)); }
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

  async function addAgent(candidate) {
    setStatus('添加中…');
    try {
      await shell?.addAgent?.({id: candidate.id, runtime: candidate.runtime, display_name: candidate.name, wake_mode: 'consult'});
      setStatus('已添加 ' + candidate.name);
      await refresh?.();
    } catch (err) { setStatus('添加失败：' + String(err?.message || err)); }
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
          <p className="settings-head-note">{status || '终端、Agent、群主模型与运行偏好'}</p>
        </header>

        <div className="settings-sections">
          <Section title="终端与 Agents" note="CLI 类 Agent 会唤起下面选中的默认终端，并把它贴合到右侧舞台。">
            <div className="settings-row">
              <span>默认终端：{terminalName}</span>
              <DropdownMenu
                button={{label: '切换终端', variant: 'secondary', size: 'sm'}}
                items={(terminals.length ? terminals : [{id: 'warp', name: 'Warp'}]).map((t) => ({
                  label: t.name || t.id,
                  onClick: async () => {
                    try {
                      await shell?.patchConfig?.({shell: {defaultTerminal: t.id}});
                      await loadSettings();
                      setStatus('已切换终端');
                    } catch (err) { setStatus('切换失败：' + String(err?.message || err)); }
                  },
                }))}
              />
            </div>
          </Section>

          <Section title="本机已探测的 Agent" note="已加入会诊的 Agent。使用响应式 Grid 排列。">
            <Grid columns={{minWidth: 280, max: 3}} gap={2}>
              {(members || []).map((agent) => (
                <Card key={agent.id} padding={2} variant="muted">
                  <HStack gap={2} vAlign="center">
                    <Avatar src={brandSrc(agent.runtime || agent.id)} name={agent.display_name || agent.id} size="md" tooltip={false} />
                    <VStack gap={0.5}><span className="row-title">{agent.display_name || agent.id}</span><span className="row-sub">{agent.runtime}</span></VStack>
                    <StackItem size="fill" />
                    <span className="row-state st-done">已添加</span>
                  </HStack>
                </Card>
              ))}
            </Grid>
          </Section>

          <section className="settings-section">
            <Collapsible defaultIsOpen={false} trigger={<h2>支持的 Agent</h2>}>
              <p className="settings-note">本机已安装但尚未加入会诊的能力。使用响应式 Grid 排列。</p>
              <Grid columns={{minWidth: 240, max: 4}} gap={2}>
              {SUPPORTED.map((candidate) => {
                const added = addedIds.has(candidate.id) || addedIds.has(candidate.runtime);
                return (
                  <Card key={candidate.id} padding={2}>
                    <VStack gap={1.5}>
                      <HStack gap={1.5} vAlign="center">
                        <Avatar src={brandSrc(candidate.runtime)} name={candidate.name} size="sm" tooltip={false} />
                        <VStack gap={0}><span className="row-title">{candidate.name}</span><span className="row-sub">{candidate.kind}</span></VStack>
                      </HStack>
                      <Button label={added ? '已添加' : '添加'} size="sm" variant={added ? 'ghost' : 'secondary'} isDisabled={added} onClick={() => addAgent(candidate)} />
                    </VStack>
                  </Card>
                );
              })}
              </Grid>
            </Collapsible>
          </section>

          <Section title="群主 Quorum 与模型" note="群主需要一个 OpenAI 兼容模型；修改后对新线程生效。">
            <div className="settings-row">
              <TextInput label="模型" value={model} onChange={setModel} placeholder="例如 claude-sonnet-4" />
              <button className="ctl-pill" type="button" onClick={saveModel}>保存模型</button>
            </div>
          </Section>

          <Section title="运行限制" note="群主与委派的运行时上限；保存后立即生效。">
            {limits ? (
              <Grid columns={{minWidth: 180, max: 3}} gap={2}>
                <TextInput label="线程跳数上限" value={String(limits.maxHops ?? '')} onChange={(v) => updateLimit('maxHops', v)} />
                <TextInput label="会诊超时（秒）" value={String(limits.consultTimeoutS ?? '')} onChange={(v) => updateLimit('consultTimeoutS', v)} />
                <TextInput label="每分钟派发上限" value={String(limits.ratePerMin ?? '')} onChange={(v) => updateLimit('ratePerMin', v)} />
                <TextInput label="线程 token 预算" value={String(limits.budgetTokens ?? '')} onChange={(v) => updateLimit('budgetTokens', v)} />
                <TextInput label="每 Agent 并发" value={String(limits.maxConcurrentPerAgent ?? '')} onChange={(v) => updateLimit('maxConcurrentPerAgent', v)} />
                <TextInput label="回复字数上限" value={String(limits.maxReplyChars ?? '')} onChange={(v) => updateLimit('maxReplyChars', v)} />
                <button className="ctl-pill" type="button" onClick={saveLimits}>保存限制</button>
              </Grid>
            ) : null}
          </Section>

          <Section title="外观" note="默认跟随系统深浅色；也可固定 Midnight / Daylight，切换立即生效并自动记住。">
            <div className="settings-row">
              <span>皮肤：{skin === 'auto' ? '跟随系统' : skin === 'daylight' ? 'Daylight' : 'Midnight'}</span>
              <DropdownMenu
                button={{label: '切换皮肤', variant: 'secondary', size: 'sm'}}
                items={[
                  {label: '跟随系统', onClick: () => setSkin?.('auto')},
                  {label: 'Daylight（浅色）', onClick: () => setSkin?.('daylight')},
                  {label: 'Midnight（深色）', onClick: () => setSkin?.('midnight')},
                ]}
              />
            </div>
          </Section>

          <section className="settings-section settings-danger">
            <h2>恢复出厂设置</h2>
            <p className="settings-note">清空 Agent、线程与会诊记录；Hub 地址与端口保留。</p>
            <div className="settings-row">
              <button className="ctl-pill ctl-danger" type="button" onClick={reset}>恢复出厂设置</button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
