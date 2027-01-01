import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Card} from '@astryxdesign/core/Card';
import {Text} from '@astryxdesign/core/Text';
import {Icon} from '@astryxdesign/core/Icon';
import {StackItem} from '@astryxdesign/core/Layout';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {Button} from '@astryxdesign/core/Button';
import {FolderOpenIcon, CheckIcon} from '@heroicons/react/24/outline';

/** 兼容 POSIX 与 Windows 路径尾部目录名。 */
function dirTail(path) {
  const raw = String(path || '').replace(/[\\/]+$/, '');
  if (!raw) return '';
  const parts = raw.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || '';
}

/**
 * 目录归一化（仅用于「重复工作区」提示）：去首尾空白、分隔符统一、去尾分隔符。
 * 不做大小写折叠：Linux 与区分大小写的 macOS 卷上 /repo/App 与 /repo/app 是两个目录。
 * 保留根路径（'/' 与 'C:\\'），避免所有根目录被折叠成同一个值而误报重复。
 */
function normalizeDir(path) {
  const unified = String(path || '').trim().replace(/[\\/]+/g, '/');
  if (/^[A-Za-z]:\/?$/.test(unified)) return unified.slice(0, 2);
  return unified.replace(/\/+$/, '') || '/';
}

/**
 * 新建工作区表单：参考 Orca 的 New Workspace 对话框——
 * 名称、目录（可浏览选择）、参与 Agent 多选。替代原来的 window.prompt。
 */
export default function NewWorkspaceDialog({isOpen, onOpenChange, agents = [], workspaces = [], defaultCwd = '', mode = 'workspace', onSubmit}) {
  const [name, setName] = useState('');
  const [nameEdited, setNameEdited] = useState(false);
  const [cwd, setCwd] = useState('');
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const seenAgentsRef = useRef(new Set());
  const isProject = mode === 'project';

  // 只在打开时初始化：omb.members 每 5s 轮询都会是新数组，不能放进依赖，
  // 否则会每 5 秒清掉用户正在填写的名称/目录/Agent 选择。
  useEffect(() => {
    if (!isOpen) return;
    setName('');
    setNameEdited(false);
    setCwd(defaultCwd || '');
    setSelected(agents.map((a) => String(a.id)));
    seenAgentsRef.current = new Set(agents.map((a) => String(a.id)));
    setError('');
    setBusy(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, defaultCwd]);

  useEffect(() => {
    if (!isOpen) return;
    const fresh = agents.map((a) => String(a.id)).filter((id) => !seenAgentsRef.current.has(id));
    if (!fresh.length) return;
    for (const id of fresh) seenAgentsRef.current.add(id);
    setSelected((prev) => Array.from(new Set([...prev, ...fresh])));
  }, [agents, isOpen]);

  // 目录名作为默认工作区名（Orca 同样用目录/仓库名预填）。
  const suggestedName = useMemo(() => {
    return dirTail(cwd);
  }, [cwd]);

  async function browse() {
    try {
      const picked = await window.shell?.pickDirectory?.({ defaultPath: cwd || undefined, title: '选择工作区目录' });
      if (picked) {
        setCwd(String(picked));
        if (!nameEdited) setName(dirTail(picked));
      }
    } catch (err) {
      setError('选择目录失败：' + String(err?.message || err));
    }
  }

  function toggleAgent(id) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function submit() {
    const finalName = (name.trim() || suggestedName).trim();
    if (!finalName) { setError('请填写工作区名称'); return; }
    if (!cwd.trim()) { setError('请选择工作目录'); return; }
    setBusy(true);
    setError('');
    try {
      const created = await onSubmit?.({ name: finalName, cwd: cwd.trim(), agentIds: selected });
      if (created) onOpenChange?.(false);
      else setError('创建失败，请重试');
    } catch (err) {
      setError('创建失败：' + String(err?.message || err));
    } finally {
      setBusy(false);
    }
  }

  const duplicate = Boolean(cwd.trim()) && workspaces.some((w) => normalizeDir(w.cwd) === normalizeDir(cwd));

  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} purpose="form" width={480} padding={0}>
      <DialogHeader
        onOpenChange={onOpenChange}
        title={isProject ? '新建项目' : '新建工作区'}
        subtitle={isProject ? '选择或输入项目目录，创建后自动打开 Quorum 默认会话。' : '选择目录和参与的 Agent，在侧栏创建一张工作区卡片。'}
      />
      <Card variant="ws-form">
        <Card variant="ws-form-row">
          <Text type="ws-form-label" color="row-primary">{isProject ? '项目目录' : '工作目录'}</Text>
          <Card variant="ws-form-dir">
            <TextInput
              id="newWorkspaceCwd"
              size="sm"
              type="text"
              label={isProject ? '项目目录' : '工作目录'}
              isLabelHidden
              value={cwd}
              onChange={(val) => {
                setCwd(val);
                if (!nameEdited) setName(dirTail(val));
              }}
              placeholder="输入绝对路径或点击右侧浏览…"
            />
            <Card variant="ws-form-browse" role="button" tabIndex={0} aria-label="浏览目录" onClick={() => void browse()} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void browse(); } }}>
              <Icon icon={FolderOpenIcon} size="xsm" color="secondary" />
              <Text type="ws-form-browse-text">浏览…</Text>
            </Card>
          </Card>
          {duplicate ? <Text type="ws-form-hint" color="warning">该目录已有工作区，仍可继续创建。</Text> : null}
        </Card>

        <Card variant="ws-form-row">
          <Text type="ws-form-label" color="row-primary">名称</Text>
          <TextInput
            id="newWorkspaceName"
            size="sm"
            type="text"
            label="工作区名称"
            isLabelHidden
            value={name}
            onChange={(val) => { setName(val); setNameEdited(true); }}
            placeholder={suggestedName || '例如 checkout-flow'}
          />
        </Card>

        <Card variant="ws-form-row">
          <Card variant="ws-form-row-head">
            <Text type="ws-form-label" color="row-primary">参与的 Agent</Text>
            <StackItem size="fill" />
            <Text type="ws-form-hint" color="secondary">已选 {selected.length} / {agents.length}</Text>
          </Card>
          {agents.length ? (
            <Card variant="ws-form-agents">
              {agents.map((agent) => {
                const id = String(agent.id);
                const on = selected.includes(id);
                return (
                  <Card
                    key={id}
                    data-testid="ws-form-agent"
                    variant={on ? 'ws-form-agent-on' : 'ws-form-agent'}
                    role="checkbox"
                    tabIndex={0}
                    aria-checked={on}
                    aria-label={(agent.display_name || id) + (on ? ' 已选择' : ' 未选择')}
                    onClick={() => toggleAgent(id)}
                    onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleAgent(id); } }}
                  >
                    <Card variant="ws-form-agent-check" aria-hidden="true">{on ? <Icon icon={CheckIcon} size="xsm" color="secondary" /> : null}</Card>
                    <Text type="ws-form-agent-name" color="row-primary" maxLines={1}>{agent.display_name || id}</Text>
                    <Text type="ws-form-agent-runtime" color="secondary" maxLines={1}>{agent.runtime || id}</Text>
                  </Card>
                );
              })}
            </Card>
          ) : (
            <Text type="ws-form-hint" color="secondary">还没有已注册的 Agent。</Text>
          )}
        </Card>

        {error ? <Text type="ws-form-hint" color="error">{error}</Text> : null}
      </Card>
      <Card variant="ws-form-footer">
        <StackItem size="fill" />
        <Button label="取消" variant="secondary" onClick={() => onOpenChange?.(false)} />
        <Button label={busy ? '创建中…' : (isProject ? '创建项目' : '创建工作区')} variant="primary" isDisabled={busy} onClick={() => void submit()} />
      </Card>
    </Dialog>
  );
}
