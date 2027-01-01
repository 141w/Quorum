import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Text} from '@astryxdesign/core/Text';
import {Heading} from '@astryxdesign/core/Heading';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Grid} from '@astryxdesign/core/Grid';
import {useCollapsible} from '@astryxdesign/core/Collapsible';
import {Card} from '@astryxdesign/core/Card';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {Icon} from '@astryxdesign/core/Icon';
import {ChevronDownIcon, ComputerDesktopIcon, CpuChipIcon, FolderIcon, InformationCircleIcon, MoonIcon, PuzzlePieceIcon, ServerStackIcon, SunIcon, WrenchScrewdriverIcon, XMarkIcon} from '@heroicons/react/24/outline';
import {brandSrc} from './bridge';
import {percentOf} from './usage-meter.js';
import {formatAddAgentStatus, statusTone, toneAria} from './status-tone.js';

const nativeControlStyle = {
  font: 'inherit', fontSize: '13px', letterSpacing: 'normal', color: 'light-dark(#1c1c1c, #f5f5f5)',
  background: 'var(--color-background-muted)', border: '0.5px solid var(--color-border)',
  borderRadius: '8px', padding: '6px 10px', minHeight: '32px', flex: '1 1 auto', minWidth: 0,
};

function NativeInput({label, ...props}) {
  return React.createElement('input', {...props, 'aria-label': label, style: nativeControlStyle});
}
function NativeSelect({label, children, ...props}) {
  return React.createElement('select', {...props, 'aria-label': label, style: nativeControlStyle}, children);
}
function NativeCheckbox({label, ...props}) {
  return React.createElement('input', {...props, type: 'checkbox', 'aria-label': label, style: {flex: 'none'}});
}

function ClickableCard({label, role = 'button', variant, hoverVariant, isDisabled = false, onClick, onKeyDown, onMouseEnter, onMouseLeave, children, ...props}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Card
      {...props}
      variant={hovered && hoverVariant ? hoverVariant : variant}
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
      onMouseEnter={(event) => { if (!isDisabled) setHovered(true); onMouseEnter?.(event); }}
      onMouseLeave={(event) => { setHovered(false); onMouseLeave?.(event); }}
    >
      {children}
    </Card>
  );
}

/** 128000 → 128K，便于在窄卡片里显示。 */
function formatTokens(n) {
  const value = Number(n);
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value >= 1000000) return (value / 1000000).toFixed(value % 1000000 === 0 ? 0 : 1) + 'M';
  if (value >= 1000) return Math.round(value / 1000) + 'K';
  return String(value);
}

const KIND_LABEL = { builtin: '内置', 'third-party': '第三方', custom: '自定义' };

const LIMIT_LABELS = {
  maxHops: '线程跳数上限',
  consultTimeoutS: '会诊超时',
  ratePerMin: '每分钟派发上限',
  humanMentionRatePerMin: '人工 @提及/分钟',
  budgetTokens: '线程 token 预算',
  maxConcurrentPerAgent: '每 Agent 并发',
  maxReplyChars: '回复字数上限',
};

const LIMIT_HINTS = {
  maxHops: '范围 1–20',
  consultTimeoutS: '范围 10–600 秒',
  ratePerMin: '范围 1–120',
  humanMentionRatePerMin: '范围 1–300',
  budgetTokens: '范围 1000–10000000',
  maxConcurrentPerAgent: '范围 1–10',
  maxReplyChars: '范围 200–200000',
};

const QUORUM_ADVANCED_FIELDS = [
  { key: 'intervalS', label: '巡检间隔（秒）', min: 15, max: 3600 },
  { key: 'reviewTimeoutS', label: '复评超时（秒）', min: 10, max: 600 },
  { key: 'maxActions', label: '单轮最大动作', min: 1, max: 10 },
  { key: 'maxDispatchesPerHour', label: '每小时派发上限', min: 1, max: 200 },
  { key: 'maxOpenThreads', label: '最大活跃线程', min: 1, max: 200 },
  { key: 'dispatchCooldownS', label: '派发冷却（秒）', min: 0, max: 86400 },
];

const SHORTCUTS = [
  { keys: '⌘B', desc: '展开 / 折叠侧边栏' },
  { keys: '⌘⌃F', desc: '切换全屏模式' },
  { keys: 'Esc', desc: '关闭表单或设置弹窗' },
  { keys: '@', desc: '在输入框中提及 Agent' },
  { keys: 'Enter / ⇧Enter', desc: '发送消息 / 换行' },
];

const SETTINGS_TABS = [
  { id: 'general', label: '通用设置', icon: WrenchScrewdriverIcon },
  { id: 'agents', label: 'Agent 预设', icon: CpuChipIcon },
  { id: 'model', label: '模型与群主', icon: ServerStackIcon },
  { id: 'workspaces', label: '工作区', icon: FolderIcon },
  { id: 'limits', label: '运行限制', icon: PuzzlePieceIcon },
  { id: 'about', label: '状态与关于', icon: InformationCircleIcon },
];

function UsageBar({label, value, max}) {
  const pct = percentOf(value, max);
  return (
    <Card variant="settings-usage-row">
      <Text type="settings-usage-label">{label}</Text>
      <Card variant="settings-usage-track">
        <Card variant="settings-usage-fill" style={{width: pct + '%', minWidth: pct > 0 ? '3px' : '0px'}} />
      </Card>
      <Text type="settings-usage-num">{value}/{max || '—'}</Text>
      <Text type="settings-usage-pct">{pct}%</Text>
    </Card>
  );
}

function QuorumAdvancedCollapsible({children}) {
  const {isOpen, toggle} = useCollapsible({isCollapsible: {defaultIsOpen: false}});
  return (
    <Card variant="settings-support">
      <ClickableCard label="高级参数" variant="settings-support-trigger" aria-expanded={isOpen} aria-controls="quorum-advanced-params" onClick={toggle}>
        <Heading level={3} type="settings-subsection" accessibilityLevel={3} color="primary">高级参数</Heading>
        {React.createElement(Icon, {icon: ChevronDownIcon, style: {width: '17px', height: '17px'}})}
      </ClickableCard>
      {isOpen ? <Card id="quorum-advanced-params" variant="settings-support-content">{children}</Card> : null}
    </Card>
  );
}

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

function Section({title, children, hidden = false, danger = false}) {
  if (hidden) return null;
  return (
    <Card variant={danger ? 'settings-section-danger' : 'settings-section'}>
      {title ? <Heading level={2} accessibilityLevel={2} color={danger ? 'error' : 'primary'}>{title}</Heading> : null}
      {children}
    </Card>
  );
}


function AgentSupportCollapsible({count, children}) {
  const {isOpen, toggle} = useCollapsible({isCollapsible: {defaultIsOpen: false}});
  return (
    <Card variant="settings-support">
      <ClickableCard label="支持的 Agent" variant="settings-support-trigger" aria-expanded={isOpen} aria-controls="supported-agents" onClick={toggle}>
        <Heading level={3} type="settings-subsection" accessibilityLevel={3} color="primary">支持的 Agent <Text type="settings-count" color="secondary">{count} 个未安装</Text></Heading>
        {React.createElement(Icon, {icon: ChevronDownIcon, style: {width: '17px', height: '17px'}})}
      </ClickableCard>
      {isOpen ? <Card id="supported-agents" variant="settings-support-content">{children}</Card> : null}
    </Card>
  );
}

function candidateKind(candidate) {
  return candidate.kind === 'desktop' ? '桌面应用' : (candidate.version || '命令行');
}

export default function SettingsView({onBack, members, refresh, skin = 'auto', setSkin, initialTab = null, activeTab = null, onTabChange = null, onModelSaved = null, online = true, workspaces = [], onWorkspacesChanged = null, onOpenMarket = null, onRerunOnboarding = null}) {
  const shell = window.shell;
  const [config, setConfig] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [plugins, setPlugins] = useState([]);
  const [workspaceList, setWorkspaceList] = useState(workspaces);
  const [editingWsId, setEditingWsId] = useState('');
  const [wsDraft, setWsDraft] = useState({name: '', cwd: '', agentIds: []});
  const [expandedAgentId, setExpandedAgentId] = useState('');
  const [quorumAdvanced, setQuorumAdvanced] = useState({});
  const [reviewingNow, setReviewingNow] = useState(false);
  // 群主行为（F11）：开关、运行模式与两档配额。
  const [quorumEnabled, setQuorumEnabled] = useState(true);
  const [quorumMode, setQuorumMode] = useState('auto');
  const [maxReviews, setMaxReviews] = useState(12);
  const [maxMentions, setMaxMentions] = useState(30);
  // F1：选择性清理历史（默认全选数据类，不动配置）。
  const [purgeScope, setPurgeScope] = useState({messages: true, threads: true, events: true, delegations: false});
  const [keepAgentsOnReset, setKeepAgentsOnReset] = useState(true);
  const [terminals, setTerminals] = useState([]);
  const [probes, setProbes] = useState([]);
  const [probeStatus, setProbeStatus] = useState('');
  const [terminalStatus, setTerminalStatus] = useState('');
  const [status, setStatus] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [storedBaseUrl, setStoredBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiKeyEnv, setApiKeyEnv] = useState('');
  const [keySource, setKeySource] = useState('plain');
  const [apiKeyMask, setApiKeyMask] = useState('');
  const [currentApiKeyEnv, setCurrentApiKeyEnv] = useState('');
  const [model, setModel] = useState('');
  const [models, setModels] = useState([]);
  const [protocol, setProtocol] = useState('openai-completions');
  const [displayName, setDisplayName] = useState('');
  const [modelCatalog, setModelCatalog] = useState([]);
  // 模型元数据（name/contextWindow/maxTokens/input），与 modelCatalog 同 id 对应。
  const [modelDetails, setModelDetails] = useState([]);
  const [modelConfigured, setModelConfigured] = useState(false);
  const [newModel, setNewModel] = useState('');
  const [providers, setProviders] = useState([]);
  const [tab, setTabState] = useState(initialTab || activeTab || 'general');
  // 设置页是条件渲染，关闭即卸载；tab 同步回写 App，下次打开才能回到上次停留。
  function setTab(next) {
    setTabState(next);
    onTabChange?.(next);
  }
  // 外部（顶栏模型胶囊）指定了落点 tab 时跟随它。
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);
  const [showProviderForm, setShowProviderForm] = useState(false);
  const [providerId, setProviderId] = useState('hub');
  // 正在编辑已有 provider 时记它的 id；新建时为 null（ID 输入框始终可编辑）。
  // 原来用「providers 里存在同 id」判断只读，输 'hub-2' 打到 'hub' 前缀就锁死。
  const [editingProviderId, setEditingProviderId] = useState(null);
  const [editingKeyMask, setEditingKeyMask] = useState('');
  const [limits, setLimits] = useState(null);
  const [pendingConfirmation, setPendingConfirmation] = useState(null);
  const [confirmationBusy, setConfirmationBusy] = useState(false);
  const backdropPressRef = useRef(false);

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
    const [cfg, terms, hosts, quorum, snap, pluginRows, wsRows] = await Promise.all([
      shell?.getConfig?.().catch(() => null),
      shell?.listTerminals?.().catch(() => []),
      shell?.getHosts?.().catch(() => null),
      shell?.quorumModels?.().catch(() => null),
      shell?.snapshot?.().catch(() => null),
      shell?.plugins?.().catch(() => []),
      shell?.workspaces?.().catch(() => null),
    ]);
    const terminalList = Array.isArray(terms) ? terms : [];
    const installedTerminalCount = terminalList.filter((terminal) => terminal && terminal.installed !== false).length;
    const probeList = applyProbes(hosts);
    const installedProbeCount = probeList.filter((candidate) => candidate && candidate.installed !== false).length;
    setConfig(cfg);
    setSnapshot(snap);
    setPlugins(Array.isArray(pluginRows) ? pluginRows : []);
    if (Array.isArray(wsRows)) setWorkspaceList(wsRows);
    // 群主行为回填
    const q = cfg?.quorum || {};
    setQuorumEnabled(q.enabled !== false);
    setQuorumMode(q.mode === 'suggest' ? 'suggest' : 'auto');
    setMaxReviews(Number(q.maxReviewsPerHour ?? 12));
    setMaxMentions(Number(q.maxMentionsPerHour ?? 30));
    setQuorumAdvanced({
      intervalS: String(q.intervalS ?? 60),
      reviewTimeoutS: String(q.reviewTimeoutS ?? 180),
      maxActions: String(q.maxActions ?? 3),
      maxDispatchesPerHour: String(q.maxDispatchesPerHour ?? 20),
      maxOpenThreads: String(q.maxOpenThreads ?? 20),
      dispatchCooldownS: String(q.dispatchCooldownS ?? 600),
    });
    setTerminals(terminalList);
    setTerminalStatus(installedTerminalCount ? '已安装 ' + installedTerminalCount + ' 个终端' : '未检测到已安装终端');
    setProbeStatus('已探测：' + installedProbeCount + ' 个已安装，' + (probeList.length - installedProbeCount) + ' 个未安装');
    const current = quorum?.current || {};
    setBaseUrl(current.baseUrl || '');
    setStoredBaseUrl(current.baseUrl || '');
    setApiKeyMask(current.apiKeyMask || '');
    setCurrentApiKeyEnv(current.apiKeyEnv || '');
    setKeySource(current.apiKeyEnv && !current.apiKeyMask ? 'env' : 'plain');
    setModel(current.model || '');
    setModels(Array.isArray(quorum?.options) ? quorum.options : []);
    setProtocol(current.api || 'openai-completions');
    setDisplayName(current.displayName || '');
    setModelCatalog(Array.isArray(current.models) ? current.models : []);
    setModelDetails(Array.isArray(current.modelDetails) ? current.modelDetails : []);
    setModelConfigured(Boolean(current.configured));
    setProviders(Array.isArray(quorum?.providers) ? quorum.providers : []);
    setProviderId(current.providerId || 'hub');
    setLimits(cfg?.limits || null);
  }, [shell, applyProbes]);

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

  const modelState = modelConfigured ? '已配置' : (!apiKeyMask ? '未配置' : '已保存凭据，模型或协议未完成');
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
      const result = await shell?.addAgent?.(spec);
      setStatus(formatAddAgentStatus(candidate.name || id, result));
      await loadSettings();
      await refresh?.();
    } catch (err) { setStatus('添加失败：' + String(err?.message || err)); }
  }

  // F25：Esc 关闭设置页。表单展开时先收起表单，再按一次才退出——
  // 直接退出会让正在填的表单白填。
  useEffect(() => {
    function onKeyDown(e) {
      if (e.key !== 'Escape') return;
      // AlertDialog 自己处理 Escape 取消；不要让事件继续关闭整个设置页。
      if (pendingConfirmation) return;
      const tag = String(e.target?.tagName || '').toLowerCase();
      // 输入框里的 Esc 交给浏览器（如清除下拉），不劫持。
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (showProviderForm) {
        e.preventDefault();
        setShowProviderForm(false);
        setStatus('已取消编辑');
        return;
      }
      e.preventDefault();
      onBack?.();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showProviderForm, onBack, pendingConfirmation]);

  /** 执行 AlertDialog 确认操作；直到异步操作结束前保持对话框打开并禁用重复提交。 */
  async function confirmPending() {
    if (!pendingConfirmation || confirmationBusy) return;
    const request = pendingConfirmation;
    setConfirmationBusy(true);
    try {
      if (request.kind === 'purge') {
        await performPurge(request.scope);
      } else if (request.kind === 'remove-agent') {
        await performRemoveAgent(request.candidate);
      } else if (request.kind === 'delete-provider') {
        await performDeleteProvider(request.providerId);
      } else if (request.kind === 'delete-workspace') {
        await performDeleteWorkspace(request.workspaceId, request.name);
      } else if (request.kind === 'factory-reset') {
        await performFactoryReset(request.keepAgents);
      }
      setPendingConfirmation(null);
    } finally {
      setConfirmationBusy(false);
    }
  }

  async function copySettingText(text, label) {
    try {
      if (typeof shell?.copyText === 'function') await shell.copyText(String(text));
      else if (typeof navigator.clipboard?.writeText === 'function') await navigator.clipboard.writeText(String(text));
      else throw new Error('当前环境不支持复制');
      setStatus('已复制' + label);
    } catch (err) {
      setStatus('复制失败：' + String(err?.message || err));
    }
  }

  async function testNotification() {
    try {
      const ok = await shell?.notify?.({title: 'Quorum 测试通知', body: '系统通知工作正常。'});
      setStatus(ok === false ? '当前系统不支持或未授权通知' : '已发送测试通知');
    } catch (err) {
      setStatus('发送失败：' + String(err?.message || err));
    }
  }

  async function triggerQuorumReview() {
    if (reviewingNow) return;
    setReviewingNow(true);
    setStatus('正在触发群主巡检…');
    try {
      await shell?.quorumReview?.();
      setStatus('已触发群主巡检');
      await loadSettings();
      await refresh?.();
    } catch (err) {
      setStatus('巡检失败：' + String(err?.message || err));
    } finally {
      setReviewingNow(false);
    }
  }

  async function saveQuorumAdvanced() {
    const patch = {};
    for (const field of QUORUM_ADVANCED_FIELDS) {
      const raw = String(quorumAdvanced[field.key] ?? '').trim();
      if (!raw) continue;
      const num = Number(raw);
      if (!Number.isFinite(num) || num < field.min || num > field.max) {
        setStatus(field.label + ' 需在 ' + field.min + '–' + field.max + ' 之间');
        return;
      }
      patch[field.key] = Math.round(num);
    }
    await saveQuorum(patch);
  }

  function startEditWorkspace(ws) {
    setEditingWsId(ws.id);
    setWsDraft({name: ws.name || '', cwd: ws.cwd || '', agentIds: Array.isArray(ws.agentIds) ? ws.agentIds.map(String) : []});
  }

  async function browseWorkspaceCwd() {
    try {
      const picked = await shell?.pickDirectory?.({defaultPath: wsDraft.cwd || undefined, title: '选择工作区目录'});
      if (picked) setWsDraft((prev) => ({...prev, cwd: String(picked)}));
    } catch (err) {
      setStatus('选择目录失败：' + String(err?.message || err));
    }
  }

  async function saveWorkspaceEdit(id) {
    const name = wsDraft.name.trim();
    if (!name) { setStatus('工作区名称不能为空'); return; }
    setStatus('保存中…');
    try {
      await shell?.updateWorkspace?.(id, {name, cwd: wsDraft.cwd.trim(), agentIds: wsDraft.agentIds});
      setEditingWsId('');
      setStatus('已更新工作区 ' + name);
      await loadSettings();
      await onWorkspacesChanged?.();
    } catch (err) {
      setStatus('保存失败：' + String(err?.message || err));
    }
  }

  function confirmDeleteWorkspace(ws) {
    setPendingConfirmation({
      kind: 'delete-workspace',
      workspaceId: ws.id,
      name: ws.name || ws.id,
      title: '删除工作区？',
      description: '将删除工作区「' + (ws.name || ws.id) + '」（不会删除本地文件夹和历史消息）。',
      actionLabel: '删除工作区',
    });
  }

  async function performDeleteWorkspace(id, name) {
    try {
      await shell?.deleteWorkspace?.(id);
      if (editingWsId === id) setEditingWsId('');
      setStatus('已删除工作区 ' + name);
      await loadSettings();
      await onWorkspacesChanged?.();
    } catch (err) {
      setStatus('删除失败：' + String(err?.message || err));
      throw err;
    }
  }

  async function reconnectHub() {
    setStatus('正在重连 Hub…');
    try {
      await shell?.refreshConnection?.();
      await loadSettings();
      await refresh?.();
      setStatus('已刷新连接');
    } catch (err) {
      setStatus('重连失败：' + String(err?.message || err));
    }
  }

  async function performDeleteProvider(id) {
    try {
      await shell?.deleteQuorumProvider?.(id);
      setStatus('已删除提供商 ' + id);
      await loadSettings();
      await refresh?.();
    } catch (err) {
      setStatus('删除失败：' + String(err?.message || err));
      throw err;
    }
  }

  async function performFactoryReset(keepAgents) {
    setStatus('重置中…');
    try {
      await shell?.factoryReset?.({keepAgents});
      await loadSettings();
      setStatus('已重置');
      await refresh?.();
    } catch (err) {
      setStatus('重置失败：' + String(err?.message || err));
      throw err;
    }
  }

  /** F1：按勾选项清理历史数据，不影响 Agent 注册与凭据。 */
  function purgeSelected() {
    const scope = Object.fromEntries(Object.entries(purgeScope).filter(([, on]) => on));
    if (Object.keys(scope).length === 0) {
      setStatus('请先勾选要清理的数据');
      return;
    }
    setPendingConfirmation({
      kind: 'purge',
      title: '清理所选历史数据？',
      description: '所选群聊消息、会诊线程、事件日志或委派记录将被永久删除；Agent 注册和模型凭据会保留。',
      actionLabel: '清理历史数据',
      scope,
    });
  }

  async function performPurge(scope) {
    setStatus('清理中…');
    try {
      const result = await shell?.purgeHistory?.(scope);
      const done = result && result.done ? result.done : {};
      const summary = Object.entries(done).map(([k, v]) => k + ' ' + v).join('、');
      setStatus('已清理：' + (summary || '无数据'));
      await refresh?.();
    } catch (err) {
      setStatus('清理失败：' + String(err?.message || err));
    }
  }

  /** F11：保存群主行为。走 shell.setQuorumConfig，成功后就地回填并提示。 */
  async function saveQuorum(patch) {
    setStatus('保存中…');
    try {
      const result = await shell?.setQuorumConfig?.(patch);
      if (result && result.ok === false) throw new Error(result.error || '保存失败');
      if (typeof patch.enabled === 'boolean') setQuorumEnabled(patch.enabled);
      if (typeof patch.mode === 'string') setQuorumMode(patch.mode);
      if (typeof patch.maxReviewsPerHour === 'number') setMaxReviews(patch.maxReviewsPerHour);
      if (typeof patch.maxMentionsPerHour === 'number') setMaxMentions(patch.maxMentionsPerHour);
      setStatus('已保存群主设置');
      await loadSettings();
    } catch (err) {
      setStatus('保存失败：' + String(err?.message || err));
    }
  }

  /** F28：移除已添加的 Agent；确认后 Hub 会连带卸载 MCP 接入。 */
  function removeAgent(candidate) {
    const id = candidate.agentId || candidate.id;
    if (!id) return;
    setPendingConfirmation({
      kind: 'remove-agent',
      candidate,
      title: '移除 Agent？',
      description: '将移除「' + (candidate.name || id) + '」并卸载它的 MCP 接入。此操作不可撤销。',
      actionLabel: '移除 Agent',
    });
  }

  async function performRemoveAgent(candidate) {
    const id = candidate.agentId || candidate.id;
    try {
      const result = await shell?.removeAgent?.(id);
      const mcp = result && result.mcp;
      let suffix = '';
      if (mcp && mcp.error) suffix = '，但 MCP 卸载失败：' + mcp.error;
      else if (mcp && mcp.removed) suffix = '（已卸载 MCP 接入）';
      setStatus('已移除 ' + (candidate.name || id) + suffix);
      await loadSettings();
      await refresh?.();
    } catch (err) {
      setStatus('移除失败：' + String(err?.message || err));
      throw err;
    }
  }

  async function saveModel() {
    const typedKey = apiKey.trim();
    const selected = String(model || '').trim();
    if (!selected) { setStatus('请先选择或填写模型'); return; }
    const isEditingSame = Boolean(editingProviderId) && providerId.trim() === editingProviderId;
    const existingEnv = isEditingSame ? currentApiKeyEnv : '';
    const existingMask = isEditingSame ? editingKeyMask : '';
    const envName = String(apiKeyEnv || '').trim();
    const usingEnv = keySource === 'env';
    if (usingEnv) {
      if (!envName && !existingEnv) { setStatus('请填写环境变量名'); return; }
      if (envName && !/^[A-Z][A-Z0-9_]*$/.test(envName)) { setStatus('环境变量名必须是大写字母/数字/下划线'); return; }
    } else if (!typedKey && !existingMask) {
      setStatus('请输入 API Key');
      return;
    }
    setStatus('保存中…');
    try {
      const result = await shell?.saveQuorumModel?.({
        providerId,
        baseUrl,
        apiKey: usingEnv ? '' : typedKey,
        apiKeyEnv: usingEnv ? (envName || currentApiKeyEnv) : '',
        model: selected,
        api: protocol,
        displayName,
        models: modelCatalog,
        modelDetails,
      });
      if (result && result.ok === false) throw new Error(result.error || '保存失败');
      setApiKey('');
      setEditingKeyMask('');
      setEditingProviderId(null);
      setShowProviderForm(false);
      setStatus('已保存凭据与模型 ' + selected);
      await loadSettings();
      // 通知 App 刷新顶栏模型胶囊：否则保存后顶栏还显示旧模型。
      onModelSaved?.();
      await refresh?.();
    } catch (err) { setStatus('保存失败：' + String(err?.message || err)); }
  }

  function startNewProvider() {
    setProviderId('');
    setEditingProviderId(null);
    setDisplayName('');
    setBaseUrl('');
    setProtocol('openai-completions');
    setApiKey('');
    setApiKeyEnv('');
    setCurrentApiKeyEnv('');
    setKeySource('plain');
    setEditingKeyMask('');
    setModel('');
    setModelCatalog([]);
    setModelDetails([]);
    setModelConfigured(false);
    setShowProviderForm(true);
  }

  function startEditProvider(provider) {
    setProviderId(provider.id);
    setEditingProviderId(provider.id);
    setDisplayName(provider.displayName || '');
    setBaseUrl(provider.baseUrl || '');
    setProtocol(provider.api || 'openai-completions');
    setApiKey('');
    setEditingKeyMask(provider.apiKeyMask || '');
    setApiKeyEnv(provider.apiKeyEnv || '');
    setCurrentApiKeyEnv(provider.apiKeyEnv || '');
    setModelDetails(Array.isArray(provider.modelDetails) ? provider.modelDetails : []);
    setKeySource(provider.apiKeySource === 'env' ? 'env' : 'plain');
    setModel(provider.active ? model : (provider.models?.[0] || ''));
    setModelCatalog(Array.isArray(provider.models) ? provider.models : []);
    setShowProviderForm(true);
  }

  function deleteProvider(provider) {
    setPendingConfirmation({
      kind: 'delete-provider',
      providerId: provider.id,
      title: '删除模型提供商？',
      description: '将删除「' + (provider.displayName || provider.id) + '」的配置与模型关联。此操作不可撤销。',
      actionLabel: '删除提供商',
    });
  }

  function cancelProviderForm() {
    setEditingProviderId(null);
    setShowProviderForm(false);
    void loadSettings();
  }

  function addModelToCatalog() {
    const name = newModel.trim();
    if (!name) return;
    setModelCatalog((previous) => previous.includes(name) ? previous : [...previous, name]);
    setNewModel('');
    if (!model) setModel(name);
  }

  /** 取某个模型的元数据；没有就用 id 兜底。 */
  function modelDetailOf(id) {
    return (modelDetails || []).find((m) => m && m.id === id) || null;
  }

  function removeModelFromCatalog(name) {
    setModelCatalog((previous) => previous.filter((id) => id !== name));
  }

  async function detectModels() {
    // env 模式下变量名为空会拼出字面量 "$"，Shell 不认，只会换回一个莫名其妙的 401。
    const probeEnv = String(apiKeyEnv || currentApiKeyEnv || '').trim();
    if (keySource === 'env' && !/^[A-Z][A-Z0-9_]*$/.test(probeEnv)) {
      setStatus('请输入环境变量名（大写字母/数字/下划线）');
      return;
    }
    // 主进程白名单只认 models.json 里已落盘的变量名。
    // 新增 provider、或编辑时改了变量名，探测都会报「未登记」——先存一次再来。
    if (keySource === 'env' && probeEnv !== String(currentApiKeyEnv || '').trim()) {
      setStatus('请先保存该提供商，再获取可用模型');
      return;
    }
    setStatus('正在检测上游模型…');
    try {
      const probeKey = keySource === 'env' ? '$' + probeEnv : apiKey;
      const ids = await shell?.fetchUpstreamModels?.(baseUrl, probeKey);
      const list = Array.isArray(ids) ? ids : [];
      setModels(list.map((id) => ({ value: id, label: id })));
      setModelCatalog((previous) => Array.from(new Set([...previous, ...list])));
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

  function reset() {
    const keep = keepAgentsOnReset;
    setPendingConfirmation({
      kind: 'factory-reset',
      keepAgents: keep,
      title: '恢复出厂设置？',
      description: keep
        ? '会清空线程与会诊记录，但保留已添加的 Agent 和模型凭据。此操作不可撤销。'
        : '会清空已添加的 Agent、线程与会诊记录；模型凭据按 Hub 规则保留。此操作不可撤销。',
      actionLabel: '恢复出厂设置',
    });
  }

  return (
    <Card
      variant="settings-view"
      onMouseDown={(event) => { backdropPressRef.current = event.target === event.currentTarget; }}
      onClick={(event) => {
        if (backdropPressRef.current && event.target === event.currentTarget && !pendingConfirmation) onBack?.();
        backdropPressRef.current = false;
      }}
    >
      <Card variant="settings-shell" role="dialog" aria-modal="true" aria-label="设置">
        <Card variant="settings-nav">
          <Card variant="settings-nav-head">
            <Heading level={3} type="settings-nav" accessibilityLevel={1} color="row-primary">设置</Heading>
          </Card>
          <Card variant="settings-nav-list">
            {SETTINGS_TABS.map((item) => (
              <ClickableCard
                key={item.id}
                label={item.label}
                variant={tab === item.id ? 'settings-nav-item-active' : 'settings-nav-item'}
                hoverVariant="settings-nav-item-hover"
                onClick={() => setTab(item.id)}
              >
                <Icon icon={item.icon} size="sm" />
                <Text type="settings-nav-label" color="row-primary">{item.label}</Text>
              </ClickableCard>
            ))}
          </Card>
          <Card variant="settings-nav-footer">
            <Text type="settings-version">{config?.version ? 'Quorum v' + config.version : 'Quorum'}</Text>
          </Card>
        </Card>

        <Card variant="settings-scroll">
          <Card variant="settings-head">
            <Card variant="settings-head-title-wrap">
              <Heading level={1} color="row-primary">{SETTINGS_TABS.find((item) => item.id === tab)?.label || '设置'}</Heading>
              {status ? <Text type="settings-inline-status" color={statusTone(status) === 'error' ? 'error' : statusTone(status) === 'ok' ? 'success' : 'secondary'} {...toneAria(statusTone(status))}>{status}</Text> : null}
            </Card>
            <ClickableCard label="关闭设置" title="关闭（Esc）" variant="settings-icon-btn" onClick={onBack}><Icon icon={XMarkIcon} size="sm" /></ClickableCard>
          </Card>

          <Card variant="settings-sections">
            <Section title={null} hidden={tab !== 'general'}>
              <Card variant="settings-appearance-row">
                <Heading level={2} type="settings-row-title" accessibilityLevel={2} color="primary">外观</Heading>
                <Card variant="settings-skin-control" role="group" aria-label="皮肤">
                  {[{value: 'daylight', label: '浅色', icon: SunIcon}, {value: 'midnight', label: '深色', icon: MoonIcon}, {value: 'auto', label: '跟随系统', icon: ComputerDesktopIcon}].map((option) => (
                    <ClickableCard key={option.value} label={option.label} aria-pressed={skin === option.value} variant={skin === option.value ? 'settings-skin-item-selected' : 'settings-skin-item'} onClick={() => setSkin?.(option.value)}>
                      <Icon icon={option.icon} />
                    </ClickableCard>
                  ))}
                </Card>
              </Card>
            </Section>

            <Section title="终端" hidden={tab !== 'general'}>
              <Card variant="settings-row">
                <Text as="label" htmlFor="terminalSelect" type="settings-label" color="primary">默认终端</Text>
                <NativeSelect id="terminalSelect" label="默认终端" value={terminalValue} onChange={async (event) => {
                  const id = event.target.value;
                  if (!id) return;
                  try { await shell?.patchConfig?.({shell: {defaultTerminal: id}}); await loadSettings(); setStatus('已切换终端'); }
                  catch (err) { setStatus('切换失败：' + String(err?.message || err)); }
                }}>
                  {installedTerminals.length === 0 ? <option value="">未检测到已安装终端</option> : null}
                  {installedTerminals.map((terminal) => <option key={terminal.id} value={terminal.id}>{terminal.name || terminal.id}</option>)}
                </NativeSelect>
                <ClickableCard label="重新扫描" variant="settings-ctl" hoverVariant="settings-ctl-hover" onClick={() => void scanHosts()}>重新扫描</ClickableCard>
                {terminalStatus ? <Text type="settings-status" color="primary" role="status">{terminalStatus}</Text> : null}
              </Card>
              <Card variant="settings-row">
                <Text type="settings-label" color="primary">系统通知</Text>
                <ClickableCard label="测试系统通知" variant="settings-ctl" hoverVariant="settings-ctl-hover" onClick={() => void testNotification()}>测试通知</ClickableCard>
                <Text type="settings-inline-hint" color="secondary">确认 macOS 通知权限是否已开启</Text>
              </Card>
            </Section>

            <Section title="快捷键与引导" hidden={tab !== 'general'}>
              {SHORTCUTS.map((item, index) => (
                <Card key={item.keys} variant={index === SHORTCUTS.length - 1 ? 'settings-kv-row-last' : 'settings-kv-row'}>
                  <Text type="settings-status" color="primary">{item.desc}</Text>
                  <Card variant="settings-shortcut-key"><Text type="inherit">{item.keys}</Text></Card>
                </Card>
              ))}
              {onRerunOnboarding ? (
                <Card variant="settings-kv-row-last">
                  <Text type="settings-status" color="primary">重新体验首次初始化向导</Text>
                  <ClickableCard label="重新运行首次引导" variant="settings-ctl" hoverVariant="settings-ctl-hover" onClick={onRerunOnboarding}>重新运行引导</ClickableCard>
                </Card>
              ) : null}
            </Section>

            <Section title="本机已探测的 Agent" hidden={tab !== 'agents'}>
              <Card variant="settings-row">
                <ClickableCard label="重新扫描" variant="settings-ctl" onClick={() => void scanHosts()}>重新扫描</ClickableCard>
                {probeStatus ? <Text type="settings-status" color="primary" role="status">{probeStatus}</Text> : null}
              </Card>
              <Grid columns={{minWidth: 280, max: 3}} gap={2}>
                {installedAgents.map((candidate) => {
                  const added = addedIds.has(candidate.id) || addedIds.has(candidate.runtime);
                  const cfgAgent = (config?.agents || []).find((a) => a && a.id === candidate.id)
                    || (config?.agents || []).find((a) => a && a.runtime === (candidate.runtime || candidate.id));
                  const mcp = cfgAgent?.mcp || null;
                  const expanded = expandedAgentId === candidate.id;
                  return (
                    <Card key={candidate.id} variant="settings-agent-card">
                      <Card variant="settings-agent-row">
                        <Card variant="settings-agent-avatar"><img src={brandSrc(candidate.runtime || candidate.id)} alt="" width="36" height="36" /></Card>
                        <Card variant="settings-agent-text">
                          <Text type="settings-agent-title" color="primary">{candidate.name || candidate.id}</Text>
                          <Text type="settings-agent-sub" color="secondary">{candidate.version || (candidate.kind === 'desktop' ? '桌面应用' : '命令行')}</Text>
                        </Card>
                        <Card variant="settings-spacer" />
                        {added ? (
                          <>
                            <Text type={String(candidate.version || '').length > 15 ? 'settings-agent-state-done-compact' : 'settings-agent-state-done'} color="success">已添加</Text>
                            <ClickableCard label="移除" variant={String(candidate.version || '').length > 15 ? 'settings-small-btn-compact' : 'settings-small-btn'} onClick={() => void removeAgent(candidate)}>移除</ClickableCard>
                          </>
                        ) : (
                          <ClickableCard label="添加" variant="settings-small-btn" onClick={() => void addAgent(candidate)}>添加</ClickableCard>
                        )}
                      </Card>
                      {added && cfgAgent ? (
                        <>
                          <Card variant="settings-agent-meta-row">
                            {mcp ? (
                              <Text type={mcp.installed ? 'settings-agent-state-done' : 'settings-agent-state-idle'} color={mcp.installed ? 'success' : 'disabled'}>
                                {mcp.installed ? 'MCP 已连接' : 'MCP 未配置'}
                              </Text>
                            ) : null}
                            {cfgAgent.dispatchable === false ? <Text type="settings-agent-state-idle" color="disabled">不可派发</Text> : null}
                            <Card variant="settings-spacer" />
                            <ClickableCard label={(expanded ? '收起 ' : '查看 ') + (candidate.name || candidate.id) + ' 详情'} variant="settings-small-btn" onClick={() => setExpandedAgentId(expanded ? '' : candidate.id)}>
                              {expanded ? '收起' : '详情'}
                            </ClickableCard>
                          </Card>
                          {expanded ? (
                            <Card variant="settings-mcp-panel">
                              {cfgAgent.cwd ? <Text type="settings-mono" color="secondary">目录：{cfgAgent.cwd}</Text> : null}
                              {mcp?.configFile ? <Text type="settings-mono" color="secondary">配置：{mcp.configFile}</Text> : null}
                              {mcp?.snippet ? (
                                <>
                                  <Card variant="settings-code-box"><Text type="settings-mono">{mcp.snippet}</Text></Card>
                                  <ClickableCard label="复制 MCP 配置" variant="settings-small-btn" onClick={() => void copySettingText(mcp.snippet, ' MCP 配置')}>复制 MCP 配置</ClickableCard>
                                </>
                              ) : null}
                            </Card>
                          ) : null}
                        </>
                      ) : null}
                    </Card>
                  );
                })}
              </Grid>
              <AgentSupportCollapsible count={missingAgents.length}>
                <Grid columns={{minWidth: 240, max: 4}} gap={2}>
                  {missingAgents.map((candidate) => (
                    <Card key={candidate.id} variant="settings-agent-mini-card">
                      <Card variant="settings-agent-row">
                        <Card variant="settings-agent-avatar-sm"><img src={brandSrc(candidate.runtime || candidate.id)} alt="" width="28" height="28" /></Card>
                        <Card variant="settings-agent-text">
                          <Text type="row-title" color="row-primary">{candidate.name || candidate.id}</Text>
                          <Text type="settings-agent-sub" color="secondary">{candidateKind(candidate)}</Text>
                        </Card>
                        <Card variant="settings-spacer" />
                        <Text type="settings-agent-state-idle" color="disabled">未安装</Text>
                      </Card>
                    </Card>
                  ))}
                </Grid>
              </AgentSupportCollapsible>
            </Section>

            <Section title="群主行为" hidden={tab !== 'model'}>
              <Card variant="settings-row">
                <Text as="label" htmlFor="quorumEnabled" type="settings-check-label" color="primary">
                  <NativeCheckbox id="quorumEnabled" label="启用群主" checked={Boolean(quorumEnabled)} onChange={(e) => void saveQuorum({ enabled: e.target.checked })} />
                  <span>启用群主</span>
                </Text>
                <Text type="settings-inline-hint" color="secondary">关闭后 @成员 仍可直接派发，只是不再自动巡检</Text>
              </Card>
              <Card variant="settings-row">
                <Text as="label" htmlFor="quorumMode" type="settings-label" color="primary">运行模式</Text>
                <NativeSelect id="quorumMode" label="运行模式" value={quorumMode} onChange={(e) => void saveQuorum({ mode: e.target.value })}>
                  <option value="auto">auto —— 自动派发与收尾</option>
                  <option value="suggest">suggest —— 只给建议不自动派发</option>
                </NativeSelect>
              </Card>
              <Card variant="settings-row">
                <Text as="label" htmlFor="maxReviews" type="settings-label" color="primary">巡检配额</Text>
                <NativeInput id="maxReviews" label="巡检配额" type="number" min="1" max="200" value={maxReviews} onChange={(e) => setMaxReviews(e.target.value)} onBlur={(e) => void saveQuorum({ maxReviewsPerHour: Number(e.target.value) })} />
                <Text type="settings-inline-hint" color="secondary">次 / 小时（1–200）</Text>
              </Card>
              <Card variant="settings-row">
                <Text as="label" htmlFor="maxMentions" type="settings-label" color="primary">@提及配额</Text>
                <NativeInput id="maxMentions" label="@提及配额" type="number" min="1" max="200" value={maxMentions} onChange={(e) => setMaxMentions(e.target.value)} onBlur={(e) => void saveQuorum({ maxMentionsPerHour: Number(e.target.value) })} />
                <Text type="settings-inline-hint" color="secondary">次 / 小时（1–200）</Text>
              </Card>
              <Card variant="settings-row">
                <ClickableCard label="立即巡检一次" variant="settings-ctl" hoverVariant="settings-ctl-hover" isDisabled={reviewingNow} onClick={() => void triggerQuorumReview()}>{reviewingNow ? '巡检中…' : '立即巡检一次'}</ClickableCard>
                <Text type="settings-inline-hint" color="secondary">手动唤醒群主检查一次当前群聊与待办线程</Text>
              </Card>
              <QuorumAdvancedCollapsible>
                <Grid columns={{minWidth: 170, max: 3}} gap={2}>
                  {QUORUM_ADVANCED_FIELDS.map((field) => (
                    <Card key={field.key} variant="settings-field">
                      <TextInput label={field.label} value={String(quorumAdvanced[field.key] ?? '')} onChange={(v) => setQuorumAdvanced((prev) => ({...prev, [field.key]: v}))} />
                      <Text type="settings-limit-hint">范围 {field.min}–{field.max}</Text>
                    </Card>
                  ))}
                </Grid>
                <Card variant="settings-form-footer">
                  <ClickableCard label="保存高级参数" variant="settings-ctl" onClick={() => void saveQuorumAdvanced()}>保存高级参数</ClickableCard>
                </Card>
              </QuorumAdvancedCollapsible>
            </Section>

            <Section title="群主 Quorum 与模型" hidden={tab !== 'model'}>
              <Card variant="settings-row">
                <Text type="settings-status" color="primary" role="status">凭据：{apiKeyMask ? '已保存 ' + apiKeyMask : currentApiKeyEnv ? '已保存环境变量 $' + currentApiKeyEnv : '未保存'}</Text>
                <Text type="settings-status" color="primary" role="status">模型：{model || '未选择'}（{modelState}）</Text>
              </Card>
              {!showProviderForm ? (
                <Card variant="settings-provider-list">
                  {providers.map((provider) => (
                    <Card variant="settings-provider-row" key={provider.id}>
                      <Card variant={provider.configured ? 'settings-provider-dot-ok' : 'settings-provider-dot'} />
                      <Text type="settings-provider-name" color="primary">{provider.displayName || provider.id}</Text>
                      <Text type={'settings-badge-' + (provider.kind || 'custom')} color={provider.kind === 'builtin' ? 'accent' : provider.kind === 'third-party' ? 'warning' : 'disabled'}>{KIND_LABEL[provider.kind] || '自定义'}</Text>
                      {provider.active ? <Text type="settings-inline-hint" color="secondary">当前</Text> : null}
                      <Card variant="settings-spacer" />
                      <ClickableCard label="编辑" variant="settings-ctl" hoverVariant="settings-ctl-hover" onClick={() => startEditProvider(provider)}>编辑</ClickableCard>
                      <ClickableCard label="删除" variant="settings-ctl-danger" hoverVariant="settings-ctl-danger-hover" onClick={() => void deleteProvider(provider)}>删除</ClickableCard>
                    </Card>
                  ))}
                  {!providers.length ? <Text type="settings-hint" color="secondary">还没有模型提供商。</Text> : null}
                  <ClickableCard label="添加模型提供商" variant="settings-add-provider" hoverVariant="settings-add-provider-hover" onClick={startNewProvider}>＋ 添加模型提供商</ClickableCard>
                </Card>
              ) : (
                <Card variant="settings-provider-form">
                  <Card variant="settings-provider-form-row">
                    <Text as="label" htmlFor="quorumProvider" type="settings-provider-label" color="secondary">Provider ID</Text>
                    <NativeInput id="quorumProvider" label="Provider ID" value={providerId} onChange={(e) => setProviderId(e.target.value)} readOnly={Boolean(editingProviderId) && providerId === editingProviderId} placeholder="provider-id" />
                  </Card>
                  <Card variant="settings-provider-form-row">
                    <Text as="label" htmlFor="quorumDisplayName" type="settings-provider-label" color="secondary">显示名称</Text>
                    <NativeInput id="quorumDisplayName" label="显示名称" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="例如 StepFun / 自建网关" />
                  </Card>
                  <Card variant="settings-provider-form-row">
                    <Text as="label" htmlFor="quorumBaseUrl" type="settings-provider-label" color="secondary">API 地址</Text>
                    <NativeInput id="quorumBaseUrl" label="API 地址" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.example.com/v1" />
                  </Card>
                  <Card variant="settings-provider-form-row">
                    <Text as="label" htmlFor="quorumProtocol" type="settings-provider-label" color="secondary">API 协议</Text>
                    <NativeSelect id="quorumProtocol" label="API 协议" value={protocol} onChange={(e) => setProtocol(e.target.value)}>
                      <option value="openai-completions">OpenAI Chat Completions</option>
                      <option value="openai-responses">OpenAI Responses</option>
                      <option value="anthropic-messages">Anthropic Messages</option>
                      <option value="google-generative-ai">Google Generative AI</option>
                    </NativeSelect>
                  </Card>
                  <Card variant="settings-provider-form-row">
                    <Text as="label" htmlFor="quorumApiKey" type="settings-provider-label" color="secondary">API 密钥</Text>
                    <NativeInput id="quorumApiKey" label="API 密钥" type={keySource === 'env' ? 'text' : 'password'} value={keySource === 'env' ? apiKeyEnv : apiKey} onChange={(e) => (keySource === 'env' ? setApiKeyEnv(e.target.value) : setApiKey(e.target.value))} placeholder={keySource === 'env' ? '环境变量名，如 MAGPIE_GATEWAY_KEY' : ((editingKeyMask || apiKeyMask) ? '已保存 ' + (editingKeyMask || apiKeyMask) + '，留空沿用' : '输入 API 密钥')} />
                  </Card>
                  <Card variant="settings-provider-form-inline">
                    <Text as="label" type="settings-provider-label" color="secondary">密钥来源</Text>
                    <NativeSelect label="密钥来源" value={keySource} onChange={(e) => setKeySource(e.target.value)}>
                      <option value="plain">直接填写密钥</option>
                      <option value="env">引用环境变量</option>
                    </NativeSelect>
                    <Text type="settings-hint" color="secondary">{keySource === 'env' ? '密钥不落盘，运行时从环境变量读取' : '密钥写入 models.json（权限 0600）'}</Text>
                  </Card>
                  <Card variant="settings-provider-form-inline">
                    <Text as="label" type="settings-provider-label" color="secondary">模型目录</Text>
                    <Text type="settings-hint" color="secondary">目录外 ID 仍可直接填写</Text>
                    <Card variant="settings-spacer" />
                    <ClickableCard label="获取可用模型" variant="settings-ctl" onClick={() => void detectModels()}>获取可用模型</ClickableCard>
                  </Card>
                  <Card variant="settings-model-catalog">
                    {(modelCatalog.length ? modelCatalog : (model ? [model] : [])).map((id) => {
                      const detail = modelDetailOf(id);
                      return (
                        <Card variant="settings-model-chip" key={id}>
                          <Text type="settings-model-name" color="row-primary">{detail?.name || id}</Text>
                          {detail?.name && detail.name !== id ? <Text type="settings-model-id" color="disabled">{id}</Text> : null}
                          {detail?.contextWindow ? <Text type="settings-model-meta" color="secondary">{formatTokens(detail.contextWindow)} 上下文</Text> : null}
                          {detail?.maxTokens ? <Text type="settings-model-meta">{formatTokens(detail.maxTokens)} 输出</Text> : null}
                          {(detail?.input || []).map((mode) => <Text type="settings-model-mode" color="accent" key={mode}>{mode}</Text>)}
                          <ClickableCard label={'移除 ' + id} variant="settings-model-remove" onClick={() => removeModelFromCatalog(id)}>×</ClickableCard>
                        </Card>
                      );
                    })}
                    {!modelCatalog.length && !model ? <Text type="settings-hint" color="secondary">还没有模型，先添加一个。</Text> : null}
                  </Card>
                  <Card variant="settings-provider-form-inline">
                    <NativeInput label="新增模型 ID" value={newModel} onChange={(e) => setNewModel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.isComposing) addModelToCatalog(); }} placeholder="输入模型 ID，例如 step-3.7-flash" />
                    <ClickableCard label="添加模型" variant="settings-ctl" onClick={addModelToCatalog}>添加模型</ClickableCard>
                  </Card>
                  <Card variant="settings-provider-form-row">
                    <Text as="label" htmlFor="quorumModel" type="settings-provider-label" color="secondary">当前模型</Text>
                    <NativeInput id="quorumModel" label="当前模型" list="quorumModelOptions" value={model} onChange={(e) => setModel(e.target.value)} placeholder="选择或输入模型名" />
                    <datalist id="quorumModelOptions">
                      {(models || []).filter((option) => option.value).map((option, index) => <option key={(option.value || option.label) + index} value={option.value}>{option.label || option.value}</option>)}
                      {(modelCatalog || []).map((id) => <option key={'catalog-' + id} value={id} />)}
                    </datalist>
                  </Card>
                  <Card variant="settings-form-footer">
                    <ClickableCard label="取消" variant="settings-ctl" onClick={cancelProviderForm}>取消</ClickableCard>
                    <ClickableCard label="保存提供商" variant="settings-ctl" onClick={() => void saveModel()}>保存提供商</ClickableCard>
                  </Card>
                </Card>
              )}
            </Section>

            <Section title="工作区管理" hidden={tab !== 'workspaces'}>
              {workspaceList.length ? (
                <Card variant="settings-provider-list">
                  {workspaceList.map((ws) => {
                    const editing = editingWsId === ws.id;
                    return (
                      <Card key={ws.id} variant="settings-ws-row">
                        {editing ? (
                          <>
                            <Card variant="settings-provider-form-row">
                              <Text type="settings-provider-label" color="secondary">名称</Text>
                              <NativeInput label="工作区名称" value={wsDraft.name} onChange={(e) => setWsDraft((prev) => ({...prev, name: e.target.value}))} />
                            </Card>
                            <Card variant="settings-provider-form-row">
                              <Text type="settings-provider-label" color="secondary">目录</Text>
                              <Card variant="settings-provider-form-inline">
                                <NativeInput label="工作区目录" value={wsDraft.cwd} onChange={(e) => setWsDraft((prev) => ({...prev, cwd: e.target.value}))} />
                                <ClickableCard label="浏览目录" variant="settings-ctl" onClick={() => void browseWorkspaceCwd()}>浏览…</ClickableCard>
                              </Card>
                            </Card>
                            <Card variant="settings-provider-form-row">
                              <Text type="settings-provider-label" color="secondary">参与 Agent</Text>
                              <Card variant="settings-ws-agents">
                                {(members || []).map((ag) => {
                                  const id = String(ag.id);
                                  const on = wsDraft.agentIds.includes(id);
                                  return (
                                    <ClickableCard
                                      key={id}
                                      label={(ag.display_name || id) + (on ? ' 已选' : ' 未选')}
                                      aria-pressed={on}
                                      variant={on ? 'settings-chip-on' : 'settings-chip'}
                                      onClick={() => setWsDraft((prev) => ({...prev, agentIds: on ? prev.agentIds.filter((x) => x !== id) : [...prev.agentIds, id]}))}
                                    >
                                      {ag.display_name || id}
                                    </ClickableCard>
                                  );
                                })}
                              </Card>
                            </Card>
                            <Card variant="settings-form-footer">
                              <ClickableCard label="取消" variant="settings-ctl" onClick={() => setEditingWsId('')}>取消</ClickableCard>
                              <ClickableCard label="保存工作区" variant="settings-ctl" onClick={() => void saveWorkspaceEdit(ws.id)}>保存</ClickableCard>
                            </Card>
                          </>
                        ) : (
                          <Card variant="settings-ws-head">
                            <Card variant="settings-ws-info">
                              <Text type="settings-provider-name" color="primary">{ws.name || ws.id}</Text>
                              <Text type="settings-agent-sub" color="secondary">{ws.cwd || '未指定目录'} · {(ws.agentIds || []).length} 个 Agent</Text>
                            </Card>
                            <ClickableCard label={'编辑 ' + (ws.name || ws.id)} variant="settings-ctl" hoverVariant="settings-ctl-hover" onClick={() => startEditWorkspace(ws)}>编辑</ClickableCard>
                            <ClickableCard label={'删除 ' + (ws.name || ws.id)} variant="settings-ctl-danger" hoverVariant="settings-ctl-danger-hover" onClick={() => confirmDeleteWorkspace(ws)}>删除</ClickableCard>
                          </Card>
                        )}
                      </Card>
                    );
                  })}
                </Card>
              ) : (
                <Text type="settings-hint" color="secondary">还没有已创建的工作区，可在侧栏「项目」视图点击 + 创建。</Text>
              )}
            </Section>

            <Section title={null} hidden={tab !== 'limits'}>
              {limits ? (
                <>
                  <Grid columns={{minWidth: 180, max: 3}} gap={2}>
                    {Object.entries(LIMIT_LABELS).map(([key, label]) => (
                      <Card key={key} variant="settings-field">
                        <TextInput label={key === 'consultTimeoutS' ? '会诊超时（秒）' : label} value={String(limits[key] ?? '')} onChange={(v) => updateLimit(key, v)} />
                        {LIMIT_HINTS[key] ? <Text type="settings-limit-hint">{LIMIT_HINTS[key]}</Text> : null}
                      </Card>
                    ))}
                  </Grid>
                  <Card variant="settings-form-footer">
                    <ClickableCard label="保存限制" variant="settings-ctl" onClick={() => void saveLimits()}>保存限制</ClickableCard>
                  </Card>
                </>
              ) : (
                <Text type="settings-hint" color="secondary">暂未读取到运行限制配置，连接 Hub 后重试。</Text>
              )}
            </Section>

            <Section title="连接与环境" hidden={tab !== 'about'}>
              <Card variant="settings-kv-row">
                <Text type="settings-status" color="secondary">Hub 状态</Text>
                <Card variant="settings-agent-actions">
                  <Card variant={(snapshot?.hub?.online ?? online) ? 'settings-dot-ok' : 'settings-dot-err'} />
                  <Text type="settings-status" color="primary">{(snapshot?.hub?.online ?? online) ? '在线' : '离线'}</Text>
                  <ClickableCard label="立即重连" variant="settings-small-btn" onClick={() => void reconnectHub()}>重连</ClickableCard>
                </Card>
              </Card>
              <Card variant="settings-kv-row">
                <Text type="settings-status" color="secondary">版本</Text>
                <Text type="settings-mono">{config?.version || '—'}</Text>
              </Card>
              <Card variant="settings-kv-row">
                <Text type="settings-status" color="secondary">Hub 地址</Text>
                <Text type="settings-mono">{config?.host && config?.port ? 'http://' + config.host + ':' + config.port : (snapshot?.hub?.base_url || '—')}</Text>
              </Card>
              <Card variant="settings-kv-row-last">
                <Text type="settings-status" color="secondary">数据目录</Text>
                <Card variant="settings-agent-actions">
                  <Text type="settings-mono">{config?.home || '—'}</Text>
                  {config?.home ? <ClickableCard label="复制数据目录" variant="settings-small-btn" onClick={() => void copySettingText(config.home, '数据目录')}>复制</ClickableCard> : null}
                </Card>
              </Card>
            </Section>

            <Section title="用量与配额" hidden={tab !== 'about'}>
              {(() => {
                const q = snapshot?.quorum || {};
                const qCfg = config?.quorum || {};
                const reviews = Number(q.reviews_last_hour) || 0;
                const mentions = Number(q.mentions_last_hour) || 0;
                const dispatches = Number(q.dispatches_last_hour ?? snapshot?.hub?.dispatches_last_hour) || 0;
                const threads = Number(q.open_threads ?? snapshot?.hub?.open_threads) || 0;
                const lastReview = q.last_review_at ? new Date(q.last_review_at).toLocaleString('zh-CN', {hour12: false}) : '—';
                return (
                  <>
                    <UsageBar label="评审" value={reviews} max={Number(q.max_reviews_per_hour || qCfg.maxReviewsPerHour) || 0} />
                    <UsageBar label="提及" value={mentions} max={Number(q.max_mentions_per_hour || qCfg.maxMentionsPerHour) || 0} />
                    <UsageBar label="派发" value={dispatches} max={Number(qCfg.maxDispatchesPerHour) || 0} />
                    <UsageBar label="活跃线程" value={threads} max={Number(qCfg.maxOpenThreads) || 0} />
                    <Card variant="settings-kv-row-last">
                      <Text type="settings-status" color="secondary">最近复评</Text>
                      <Text type="settings-mono">{lastReview}</Text>
                    </Card>
                    {q.last_error ? <Text type="settings-inline-status" color="error">最近错误：{String(q.last_error)}</Text> : null}
                  </>
                );
              })()}
            </Section>

            <Section title="已安装插件" hidden={tab !== 'about'}>
              {plugins.length ? (
                <Card variant="settings-provider-list">
                  {plugins.map((plugin) => {
                    const id = plugin?.id || plugin?.manifest?.id || plugin?.lock?.id || 'unknown';
                    const name = plugin?.ui?.displayName || plugin?.displayName || id;
                    const ver = plugin?.version || plugin?.manifest?.version || plugin?.lock?.version || '';
                    return (
                      <Card key={id} variant="settings-plugin-row">
                        <Card variant="settings-ws-info">
                          <Text type="settings-provider-name" color="primary">{name}</Text>
                          <Text type="settings-agent-sub" color="secondary">{id}{ver ? ' · v' + ver : ''}</Text>
                        </Card>
                        <Text type="settings-agent-state-done" color="success">已安装</Text>
                      </Card>
                    );
                  })}
                </Card>
              ) : (
                <Text type="settings-hint" color="secondary">暂未安装第三方插件。</Text>
              )}
              {onOpenMarket ? (
                <Card variant="settings-form-footer">
                  <ClickableCard label="打开插件市场" variant="settings-ctl" hoverVariant="settings-ctl-hover" onClick={onOpenMarket}>浏览插件市场</ClickableCard>
                </Card>
              ) : null}
            </Section>

            <Section title="清理历史数据" hidden={tab !== 'general'}>
              <Text as="p" type="settings-hint" color="secondary">只清数据，不动 Agent 注册与模型凭据。</Text>
              {[
                ['purgeMessages', '群聊消息', 'messages'],
                ['purgeThreads', '会诊线程', 'threads'],
                ['purgeEvents', '事件日志', 'events'],
                ['purgeDelegations', '委派记录', 'delegations'],
              ].map(([id, label, key]) => (
                <Card variant="settings-row" key={id}>
                  <Text as="label" htmlFor={id} type="settings-check-label" color="primary">
                    <NativeCheckbox id={id} label={label} checked={purgeScope[key]} onChange={(e) => setPurgeScope({...purgeScope, [key]: e.target.checked})} />
                    <span>{label}</span>
                  </Text>
                </Card>
              ))}
              <Card variant="settings-row">
                <ClickableCard label="清理选中的数据" variant="settings-ctl" hoverVariant="settings-ctl-hover" onClick={() => void purgeSelected()}>清理选中的数据</ClickableCard>
              </Card>
            </Section>

            <Section title={null} hidden={tab !== 'general'} danger>
              <Card variant="settings-danger-row">
                <Heading level={2} type="settings-row-title" accessibilityLevel={2} color="error">恢复出厂设置</Heading>
                <ClickableCard label="恢复出厂设置" variant="settings-ctl-danger" hoverVariant="settings-ctl-danger-hover" onClick={() => void reset()}>恢复出厂设置</ClickableCard>
              </Card>
              <Card variant="settings-row">
                <Text as="label" htmlFor="keepAgents" type="settings-check-label" color="primary">
                  <NativeCheckbox id="keepAgents" label="保留已添加的 Agent" checked={keepAgentsOnReset} onChange={(e) => setKeepAgentsOnReset(e.target.checked)} />
                  <span>保留已添加的 Agent</span>
                </Text>
              </Card>
            </Section>
          </Card>
        </Card>
      </Card>
      <AlertDialog
        isOpen={Boolean(pendingConfirmation)}
        onOpenChange={(isOpen) => { if (!isOpen && !confirmationBusy) setPendingConfirmation(null); }}
        title={pendingConfirmation?.title || '确认操作'}
        description={pendingConfirmation?.description || '此操作不可撤销。'}
        actionLabel={pendingConfirmation?.actionLabel || '确认'}
        cancelLabel="取消"
        isActionLoading={confirmationBusy}
        onAction={() => void confirmPending()}
      />
    </Card>
  );
}
