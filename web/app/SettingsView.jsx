import React, {useEffect, useMemo, useState} from 'react';
import {VStack, HStack, StackItem} from '@astryxdesign/core/Layout';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Grid} from '@astryxdesign/core/Grid';
import {Card} from '@astryxdesign/core/Card';
import {Badge} from '@astryxdesign/core/Badge';
import {Avatar} from '@astryxdesign/core/Avatar';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Icon} from '@astryxdesign/core/Icon';
import {Divider} from '@astryxdesign/core/Divider';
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

function Section({title, description, children}) {
  return (
    <VStack gap={2}>
      <VStack gap={0.5}>
        <Heading level={2}>{title}</Heading>
        {description ? <Text type="supporting" color="secondary">{description}</Text> : null}
      </VStack>
      {children}
    </VStack>
  );
}

export default function SettingsView({onBack, members, refresh, skin = 'auto', setSkin}) {
  const shell = window.shell;
  const [config, setConfig] = useState(null);
  const [terminals, setTerminals] = useState([]);
  const [status, setStatus] = useState('');
  const [model, setModel] = useState('');
  const [limits, setLimits] = useState(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [cfg, terms] = await Promise.all([
        shell?.getConfig?.().catch(() => null),
        shell?.listTerminals?.().catch(() => []),
      ]);
      if (!alive) return;
      setConfig(cfg);
      setTerminals(Array.isArray(terms) ? terms : []);
      setModel(cfg?.quorum?.model || '');
      setLimits(cfg?.limits || null);
    })();
    return () => { alive = false; };
  }, [shell]);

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
    try {
      await shell?.setQuorumConfig?.({model});
      setStatus('已保存');
      refresh?.();
    } catch (err) { setStatus('保存失败：' + String(err?.message || err)); }
  }

  async function saveLimits() {
    setStatus('保存中…');
    try {
      await shell?.setLimits?.(limits);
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
      setStatus('已重置');
      await refresh?.();
    } catch (err) { setStatus('重置失败：' + String(err?.message || err)); }
  }

  return (
    <VStack height="100%" className="omb-settings-scroll" gap={4} padding={4}>
      <HStack gap={2} vAlign="center">
        <IconButton label="返回" tooltip="返回会诊" variant="ghost" icon={<Icon icon={ArrowLeftIcon} />} onClick={onBack} />
        <StackItem size="fill"><Heading level={1}>设置</Heading></StackItem>
        {status ? <Text type="supporting" color="secondary">{status}</Text> : null}
      </HStack>

      <Divider />

      <Section title="终端" description="CLI Agent 的默认终端；终端窗口会贴合右侧舞台。">
        <HStack gap={2} vAlign="center">
          <Text weight="medium">默认终端：{terminalName}</Text>
          <DropdownMenu
            button={{label: '切换终端', variant: 'secondary', size: 'sm'}}
            items={(terminals.length ? terminals : [{id: 'warp', name: 'Warp'}]).map((t) => ({
              label: t.name || t.id,
              onClick: async () => {
                try { await shell?.patchConfig?.({shell: {defaultTerminal: t.id}}); setStatus('已切换终端'); }
                catch (err) { setStatus('切换失败：' + String(err?.message || err)); }
              },
            }))}
          />
        </HStack>
      </Section>

      <Divider />

      <Section title="外观" description="跟随系统会随 macOS 深浅色实时切换；选择会保存在本机。">
        <HStack gap={2} vAlign="center">
          <Text weight="medium">皮肤：{skin === 'auto' ? '跟随系统' : skin === 'daylight' ? '浅色' : '深色'}</Text>
          <DropdownMenu
            button={{label: '切换皮肤', variant: 'secondary', size: 'sm'}}
            items={[
              {label: '跟随系统', onClick: () => setSkin?.('auto')},
              {label: '浅色', onClick: () => setSkin?.('daylight')},
              {label: '深色', onClick: () => setSkin?.('midnight')},
            ]}
          />
        </HStack>
      </Section>

      <Divider />

      <Section title="本机已探测的 Agent" description="已加入会诊的 Agent。使用响应式 Grid 排列。">
        <Grid columns={{minWidth: 280, max: 3}} gap={2}>
          {(members || []).map((agent) => (
            <Card key={agent.id} padding={2} variant="muted">
              <HStack gap={2} vAlign="center">
                <Avatar src={brandSrc(agent.runtime || agent.id)} name={agent.display_name || agent.id} size="md" tooltip={false} />
                <VStack gap={0.5}><Text weight="medium">{agent.display_name || agent.id}</Text><Text type="supporting" color="secondary">{agent.runtime}</Text></VStack>
                <StackItem size="fill" />
                <Badge text="已添加" tone="success" />
              </HStack>
            </Card>
          ))}
        </Grid>
      </Section>

      <Section title="支持的 Agent" description="本机已安装但尚未加入会诊的能力。使用响应式 Grid 排列。">
        <Grid columns={{minWidth: 240, max: 4}} gap={2}>
          {SUPPORTED.map((candidate) => {
            const added = addedIds.has(candidate.id) || addedIds.has(candidate.runtime);
            return (
              <Card key={candidate.id} padding={2}>
                <VStack gap={1.5}>
                  <HStack gap={1.5} vAlign="center">
                    <Avatar src={brandSrc(candidate.runtime)} name={candidate.name} size="sm" tooltip={false} />
                    <VStack gap={0}><Text weight="medium">{candidate.name}</Text><Text type="supporting" color="secondary">{candidate.kind}</Text></VStack>
                  </HStack>
                  <Button label={added ? '已添加' : '添加'} size="sm" variant={added ? 'ghost' : 'secondary'} isDisabled={added} onClick={() => addAgent(candidate)} />
                </VStack>
              </Card>
            );
          })}
        </Grid>
      </Section>

      <Divider />

      <Section title="群主与限额" description="群主需要一个 OpenAI 兼容模型；限额对全部线程生效。">
        <HStack gap={2} vAlign="end" wrap="wrap">
          <TextInput label="群主模型" value={model} onChange={setModel} placeholder="例如 claude-sonnet-4" />
          <Button label="保存模型" variant="secondary" onClick={saveModel} />
        </HStack>
        {limits ? (
          <Grid columns={{minWidth: 160, max: 3}} gap={2}>
            <TextInput label="最大跳数" value={String(limits.maxHops ?? '')} onChange={(v) => setLimits({...limits, maxHops: Number(v)})} />
            <TextInput label="Token 预算" value={String(limits.budgetTokens ?? '')} onChange={(v) => setLimits({...limits, budgetTokens: Number(v)})} />
            <TextInput label="每分钟求助上限" value={String(limits.ratePerMin ?? '')} onChange={(v) => setLimits({...limits, ratePerMin: Number(v)})} />
            <TextInput label="会诊超时（秒）" value={String(limits.consultTimeoutS ?? '')} onChange={(v) => setLimits({...limits, consultTimeoutS: Number(v)})} />
            <TextInput label="每 Agent 并发" value={String(limits.maxConcurrentPerAgent ?? '')} onChange={(v) => setLimits({...limits, maxConcurrentPerAgent: Number(v)})} />
            <TextInput label="回复字数上限" value={String(limits.maxReplyChars ?? '')} onChange={(v) => setLimits({...limits, maxReplyChars: Number(v)})} />
            <Button label="保存限额" variant="secondary" onClick={saveLimits} />
          </Grid>
        ) : null}
      </Section>

      <Divider />

      <Section title="恢复出厂设置" description="清空 Agent、线程与会诊记录；Hub 地址与端口保留。">
        <Button label="恢复出厂设置" variant="destructive" onClick={reset} />
      </Section>
    </VStack>
  );
}
