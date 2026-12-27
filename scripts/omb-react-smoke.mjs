#!/usr/bin/env node
/** React/Astryx OMB 迁移的静态守护：入口、IconButton、Grid、窄侧栏、主题、构建链路。 */
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import vm from 'node:vm';

const ROOT = join(import.meta.dirname, '..');
let pass = 0;
let fail = 0;
const read = (path) => { try { return readFileSync(join(ROOT, path), 'utf8'); } catch (err) { console.log('  FAIL read ' + path + ': ' + err.message); fail++; return ''; } };
function check(name, ok) {
  if (ok) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name); }
}

const appHtml = read('web/app.html');
const windowTs = read('shell/src/main/window.ts');
const pkg = JSON.parse(read('package.json'));
const sidebar = read('web/app/Sidebar.jsx');
const settings = read('web/app/SettingsView.jsx');
const app = read('web/app/App.jsx');
const market = read('web/app/PluginMarketView.jsx');
const ombData = read('web/omb-data.js');
const css = read('web/app/styles.css');
const main = read('web/app/main.jsx');
const hud = read('web/app/AgentHud.jsx');
const useOmb = read('web/app/useOmb.js');
const chat = read('web/app/ChatView.jsx');
const onboarding = read('web/app/Onboarding.jsx');
const nativeView = read('web/app/NativeView.jsx');
const shellMain = read('shell/src/main/index.ts');
const shellDesktopPane = read('shell/src/main/desktop-pane.ts');
const shellWindow = read('shell/src/main/window.ts');
const shellIpc = read('shell/src/main/ipc.ts');
const preload = read('shell/src/preload/index.ts');
const installedAgentSection = settings.match(/<Section title="本机已探测的 Agent"[\s\S]*?<\/Section>/)?.[0] || '';

check('壳加载 React 入口 app.html', windowTs.includes('web/app.html'));
check('app.html 加载 bundle 与数据桥', appHtml.includes('./dist/app.js') && appHtml.includes('./omb-data.js'));
check('app.html 不再加载 legacy omb.js', !appHtml.includes('./omb.js'));
check('设置是工具栏按钮', sidebar.includes('ToolIcon') && sidebar.includes('tool-settings-btn') && sidebar.includes('aria-label={label}'));
check('插件市场是独立页面与侧栏入口', app.includes('PluginMarketView') && sidebar.includes('onMarket') && market.includes('搜索插件') && market.includes('pluginIndex'));
check('市场支持在应用内加载索引', market.includes('loadPluginIndex') && market.includes('加载索引') && shellIpc.includes('shell:plugin-index-load'));
check('插件已安装 ID 兼容三种形状', market.includes("plugin?.id || plugin?.manifest?.id || plugin?.lock?.id"));
check('安装进行中禁用所有安装按钮', market.includes("if (busy) return;") && market.includes("isDisabled={Boolean(busy)}"));
check('插件元数据跨 IIFE 桥接', ombData.includes('window.__quorumPluginMeta') && ombData.includes('window.__quorumPluginMeta?.load'));
check('原生面板打开后二次同步 slot 边界', app.includes('setDesktopPaneBounds') && app.includes('new ResizeObserver'));
check('桌面 pane 多实例按 pid 定位', shellDesktopPane.includes('targetPid') && shellDesktopPane.includes('resolveProcess') && shellDesktopPane.includes('first process whose unix id'));
check('设置页使用 Astryx Grid', settings.includes("from '@astryxdesign/core/Grid'") && (settings.match(/<Grid/g) || []).length >= 2);
check('支持的 Agent 在同一区域下方默认折叠', settings.includes('useCollapsible') && settings.includes('isCollapsible') && installedAgentSection.includes('AgentSupportCollapsible') && settings.includes('settings-count'));
check('侧栏可拖拽且折叠吸附到 64', app.includes('raw < 168 ? 64') && app.includes('startResize'));
check('窄侧栏进入 rail 只留头像', sidebar.includes('size < 168') && sidebar.includes("data-state={rail ? 'rail' : 'expanded'}"));
check('终端选择只列已安装项', settings.includes('installedTerminals') && settings.includes("terminal.installed !== false") && settings.includes('terminalSelect'));
check('终端与 Agent 区共用重新扫描', settings.includes('scanHosts') && (settings.match(/重新扫描/g) || []).length >= 2);
check('探测数量在加载时就显示', settings.includes("setProbeStatus('已探测：") && settings.includes("'已安装 ' + installedTerminalCount"));
check('模型区保留 BaseURL/API Key/模型与检测', settings.includes('quorumBaseUrl') && settings.includes('quorumApiKey') && settings.includes('quorumModel') && settings.includes('获取可用模型') && settings.includes('保存提供商'));
check('模型提供商列表可编辑删除新增', settings.includes('settings-provider-row') && settings.includes('startEditProvider') && settings.includes('deleteProvider') && settings.includes('添加模型提供商'));
check('设置页使用左侧分类导航', settings.includes('settings-nav-item') && settings.includes('SETTINGS_TABS') && settings.includes("tab !== 'model'"));
check('鼠标焦点不高亮输入框', main.includes('bindFocusModality') && css.includes('data-focus-modality="pointer"'));
check('对话按发言人分组且自己靠右', chat.includes("'msg-row-user'") && chat.includes("'msg-row'") && chat.includes('joined'));
check('输入 @ 弹出 Agent 选择器', chat.includes('mention-menu') && chat.includes('mentionCandidates') && chat.includes('applyMention') && css.includes('.mention-item'));
check('群聊新消息有切回提示', app.includes('groupUnread') && app.includes('group-unread-bar') && sidebar.includes('unread') && css.includes('.row-badge.unread'));
check('未读数与上次视图重启后保留', app.includes('quorum.omb.groupLastSeen') && app.includes('quorum.omb.lastView') && app.includes('readLastView') && app.includes('writeLastSeen'));
check('群聊不再有 peer 折叠条且回复带会诊详情入口', !ombData.includes("type: 'peer'") && chat.includes('bubble-source') && chat.includes('onOpenThread') && css.includes('.bubble-source'));
check('线程视图提供取消会诊入口', chat.includes('cancelThread') && chat.includes('取消会诊') && chat.includes("thread.state === 'busy'"));
check('聊天区错误用 banner 而不是 settings-status', chat.includes('app-banner') && chat.includes('role="alert"') && !chat.includes('settings-status'));
check('设置页状态分语气并带 ARIA', settings.includes('statusTone') && settings.includes('settings-inline-status') && settings.includes('toneAria'));
check('原生视图错误也用 banner', nativeView.includes('app-banner') && nativeView.includes('route?.error') && nativeView.includes('role="alert"'));
check('提示样式有 ok/error/danger 三态', css.includes('.inline-status[data-tone="ok"]') && css.includes('.inline-status[data-tone="error"]') && css.includes('.app-banner[data-tone="danger"]'));
check('Agent 消息不显示名字行', !chat.includes('msg-meta'));
check('运行限制按钮独立于栅格', settings.includes('保存限制') && settings.includes('settings-form-footer'));
check('模型名支持手动输入', settings.includes('list="quorumModelOptions"') && settings.includes('<datalist') && settings.includes('选择或输入模型名'));
check('模型配置含协议与模型目录', settings.includes('quorumProtocol') && settings.includes('openai-completions') && settings.includes('settings-model-chip') && settings.includes('添加模型'));
check('模型保存提交协议与目录', settings.includes('api: protocol') && settings.includes('models: modelCatalog'));
check('未安装 Agent 标注为未安装', settings.includes('未安装') && settings.includes('missingAgents'));
check('设置页去掉说明文案', !settings.includes('CLI 类 Agent 会唤起') && !settings.includes('使用响应式 Grid 排列'));
check('聊天头移除线程菜单与巡检', !chat.includes('threadMenuOpen') && !chat.includes('thread-menu-wrap') && !chat.includes('巡检') && !chat.includes('quorumReview'));
check('引导页 BaseURL 不预填旧配置', onboarding.includes("setBaseUrl('')") && !onboarding.includes('setBaseUrl(current.baseUrl'));
check('引导页有真实终端/Agent/模型数据', onboarding.includes('listTerminals') && onboarding.includes('getHosts') && onboarding.includes('quorumModels') && onboarding.includes('扫描本机 Agent'));
check('急停仅忙碌时显示', chat.includes("a.state === 'busy' || a.state === 'waiting'") && chat.includes('{busy ? <ClickableCard label="急停" variant="ctl-danger"'));
check('主侧栏过滤未注册 Agent', useOmb.includes('a.unregistered !== true') && useOmb.includes('a.registered !== false'));
check('Provider ID 新建时可编辑', settings.includes('editingProviderId') && !settings.includes('readOnly={providers.some((p) => p.id === providerId)}'));
check('凭据状态识别环境变量', settings.includes('已保存环境变量'));
check('模型元数据有格式化展示', settings.includes('formatTokens') && settings.includes('settings-model-meta'));
check('statusTone 抽成共享模块', read('web/app/status-tone.js').includes('export function statusTone'));
check('引导页状态分语气', read('web/app/Onboarding.jsx').includes('statusTone'));
check('插件市场状态分语气', read('web/app/PluginMarketView.jsx').includes('statusTone'));
check('顶栏胶囊可点击去设置', chat.includes('onOpenSettings?.') && chat.includes('head-model'));
check('openSettings 支持指定 tab', app.includes('setSettingsInitialTab'));
check('模型保存后通知刷新', settings.includes('onModelSaved'));
check('设置页有群主开关与模式', settings.includes('quorumEnabled') && settings.includes('quorumMode') && settings.includes('setQuorumConfig'));
check('设置页可移除 Agent', settings.includes('removeAgent') && settings.includes('shell?.removeAgent'));
check('设置页有选择性清理历史', settings.includes('purgeSelected') && settings.includes('purgeScope'));
check('恢复出厂可保留 Agent', settings.includes('keepAgentsOnReset'));
check('设置页支持 Escape 关闭', settings.includes("e.key !== 'Escape'"));
check('支持 ⌘B 切换侧栏', app.includes("toLowerCase() !== 'b'"));
check('rail 宽度可持久化', app.includes('saved === 64'));
check('中间展开宽度重启恢复', app.includes('saved >= 168 && saved <= 420'));
check('rail 态用 64px 宽度 prop', sidebar.includes('rail ? 64 : size'));
check('rail 态有悬停提示', sidebar.includes('title={name'));
check('重启恢复等首次加载完成', app.includes('if (omb.loading) return;') && app.includes('restoredRef'));
check('原生视图错误订阅面板状态', app.includes('onDesktopPaneState') && app.includes('onWebPaneState'));
check('原生槽位用 ResizeObserver 同步', app.includes('new ResizeObserver(schedule)') && app.includes('requestAnimationFrame'));
check('关闭原生视图重置选中态', app.includes("setSelected('quorum')"));
check('keepPaneFront 排除未读条', app.includes('group-unread-bar'));
check('DesktopPane 有 watchTick 并发守卫', read('shell/src/main/desktop-pane.ts').includes('watchBusy'));
check('DesktopPane 排队保留激活意图', read('shell/src/main/desktop-pane.ts').includes('pendingActivate'));
check('WebPane 先设 bounds 再显示', read('shell/src/main/web-pane.ts').includes('if (this.lastRect) this.applyBounds(this.lastRect)'));
check('WebPane close 清空 lastRect', read('shell/src/main/web-pane.ts').includes('this.lastRect = null'));
check('DesktopPane 提示文案为 Quorum', !read('shell/src/main/desktop-pane.ts').includes('Agent Hub Shell / Electron'));
check('接入 LayerProvider', read('web/app/main.jsx').includes('LayerProvider') && read('web/app/main.jsx').includes('maxVisible'));
check('有 ErrorBoundary 兜底', read('web/app/main.jsx').includes('ErrorBoundary') && read('web/app/ErrorBoundary.jsx').includes('getDerivedStateFromError'));
check('破坏性确认使用 Astryx AlertDialog', settings.includes('AlertDialog') && !settings.includes('window.confirm'));
check('Onboarding 不冒充 dialog', !read('web/app/Onboarding.jsx').includes('role="dialog"'));
check('toast 全局在 effect 中赋值', app.includes('window.__quorumToast = showToast;') && app.includes('useEffect'));
check('取消失败 toast 带 uniqueID', chat.includes("uniqueID: 'cancel-failed'"));
check('CSS 无未定义 --color-* 引用', !read('web/app/styles.css').includes('var(--color-'));
check('项目 token 已显式定义', read('web/app/styles.css').includes('--panel-hover:') && read('web/app/styles.css').includes('--hairline:'));
check('build-web 自动版本戳', read('scripts/build-web.mjs').includes('createHash') && read('scripts/build-web.mjs').includes('stamp'));
check('build-web 默认压缩', read('scripts/build-web.mjs').includes('minify'));
check('brandSrc 剥离 -desktop', read('web/app/bridge.js').includes('-desktop'));
check('Sidebar 用真实进行中计数', read('web/app/Sidebar.jsx').includes('busyCount'));
check('Sidebar 区分空列表与无匹配', read('web/app/Sidebar.jsx').includes('还没有已注册的 Agent'));
check('Agent 气泡有读屏发言者', chat.includes('sr-only') && read('web/app/styles.css').includes('.sr-only'));
check('openGroup 先同步选中态再 await', useOmb.includes("selectedRef.current = {kind: 'group'}") && useOmb.includes("setView({kind: 'group'})"));
check('轮询用请求序号丢弃过期响应', useOmb.includes('seqRef') && useOmb.includes('seq !== seqRef.current'));
check('订阅 onStatus 驱动在线态', useOmb.includes('sh.onStatus') && useOmb.includes('setOnline'));
check('HubStatus 读取 online 字段', useOmb.includes('Boolean(st && st.online)') && !useOmb.includes('st.connected'));
check('提供 reconnect 清理错误', useOmb.includes('reconnect') && useOmb.includes('clearError'));
check('ChatView 智能滚动只在贴底时跟随', chat.includes('stickRef') && chat.includes('gap <= 96'));
check('ChatView 有回到最新按钮', chat.includes('scrollBottom') && chat.includes('回到最新'));
check('Bubble 用 memo 且按值比较', chat.includes('React.memo') && chat.includes('prev.text === next.text'));
check('@ 候选含 Quorum', chat.includes("id: 'quorum'"));
check('App 的 inGroup 要求群聊视图', app.includes("omb.view?.kind === 'group'"));
check('停在群聊时不累加未读', app.includes('inGroupRef.current'));
check('omb-data 不再回落 Mock Agent', !read('web/omb-data.js').includes('return [...MOCK_AGENTS]'));
check('omb-data 区分 statusSnapshot 失败与合法空列表', read('web/omb-data.js').includes("if (!snap) return null;") && read('web/omb-data.js').includes("if (rawAgents.length === 0 && probes.length === 0) return [];"));
check('isUser 只认 human', read('web/omb-data.js').includes("const isUser = m.from === 'human';") && !read('web/omb-data.js').includes("m.from === 'claude-main'"));
check('Markdown 在游离节点渲染后整体搬入', chat.includes("document.createElement('div')") && chat.includes('replaceChildren(...Array.from(host.childNodes))'));
check('设置页复用 loader 并在切换/重置后刷新', settings.includes('const loadSettings = useCallback') && settings.includes('await loadSettings();'));
check('limits 保存前做有限数校验', settings.includes('function sanitizeLimits') && settings.includes('Number.isFinite(number)'));
check('设置页使用后端返回的 limits', settings.includes('setLimits(cfg?.limits || payload)'));
check('关闭 pane 后抑制 focus 守护', shellDesktopPane.includes('suppressUntil') && shellDesktopPane.includes('canReactivate'));
check('关闭 pane 后抢回 Electron 前台', shellDesktopPane.includes('app.focus({ steal: true })'));
check('点击会诊群等导航不激活 pane', app.includes('[data-testid="roster-row"]') && app.includes('[data-variant="sidebar-footer"]'));
check('工具栏设置按钮可点', sidebar.includes('tool-settings-btn') && sidebar.includes('onClick={onSettings}'));
check('设置页回显凭据掩码与模型列表', settings.includes('apiKeyMask') && settings.includes('已保存 ') && settings.includes('models') && settings.includes('选择或输入模型名'));
check('市场无缓存显示空态而非示例卡片', !shellIpc.includes('samplePluginIndex') && market.includes('没有匹配的插件'));
check('设置页不再包含插件市场区块', !settings.includes('title="插件市场"'));
check('DSH 桌面应用兼容旧键', shellDesktopPane.includes("apps['dsh-desktop'] = apps['dsh-main']"));
check('窗口接受第一下点击', shellWindow.includes('acceptFirstMouse: true'));
check('Agent 页可进入设置', app.includes('async function openSettings') && app.includes('await closeNativeView()') && app.includes('onOpenSettings={(tab) => void openSettings(tab)}'));
check('完成提醒由状态事件驱动', app.includes('onStatusEvent') && app.includes('agent.state_changed'));
check('失败提醒有 toast 与系统通知，成功不再弹', app.includes('useToast') && app.includes('if (to !== \'failed\') return;') && app.includes('showToast') && app.includes('shell.notify') && !app.includes('已完成本轮回复'));
check('失败 toast 排除 human 并从快照读显示名', app.includes("id === 'human' || agent?.role === 'human'") && app.includes('const snap = await shell.snapshot?.()'));
check('失败 toast 可点击跳转并关闭', app.includes('renderContent') && app.includes('dismiss(); onClick();') && app.includes('查看会诊') && app.includes('variant="toast-action"'));
check('侧栏完成信息在右侧显示用时', sidebar.includes('doneInfo.durationS') && sidebar.includes('已用时') && css.includes('.row-state.st-done') && app.includes('busyStartsRef'));
check('toast 位于左下角并避开侧栏底部', main.includes("position: 'bottomStart'") && main.includes('--quorum-sidebar-width') && app.includes('--quorum-sidebar-width'));
check('侧栏有通知铃铛与历史列表', sidebar.includes('tool-notifications-btn') && sidebar.includes('NotificationPanel') && sidebar.includes('unreadNotifications') && app.includes('NOTIFICATIONS_KEY'));
check('通知历史点击后自动关闭弹层', sidebar.includes('notificationsOpen') && sidebar.includes('onItemClick'));
check('系统通知 IPC 已接入', shellIpc.includes('shell:notify') && preload.includes('notify:'));
check('禁用原生全屏改用 simple fullscreen', shellWindow.includes('fullscreenable: false') && shellIpc.includes('setSimpleFullScreen') && preload.includes('toggleFullScreen'));
check('主进程 focus 时保持 pane 前台', shellMain.includes("win.on('focus'") && shellMain.includes('pane.activate()'));
check('原生 pane 点击时保持前台', app.includes('keepPaneFront') && app.includes('activateDesktopPane') && app.includes('[data-variant="native-bar"]') && app.includes('[data-testid="roster-row"]') && app.includes('[data-variant="sidebar-footer"]'));
check('Agent 原生视图为独立页面', app.includes('NativeView') && app.includes('native ?') && nativeView.includes('native-bar') && nativeView.includes('native-slot'));
check('原生 pane 定位到独立槽位', app.includes("getElementById('nativeSlot')") && app.includes('setDesktopPaneBounds') && app.includes('setWebPaneBounds'));
check('原生槽位保留上下边框', css.includes('border-block: 0.5px solid var(--edge)') && css.includes('.agent-native .native-body'));
check('外观标题与分段控件同一行', settings.includes('settings-appearance-row') && css.includes('.settings-appearance-row'));
check('选中分段有高亮背景', css.includes('astryx-segmented-control-item[data-selected="selected"]') && css.includes('background: var(--composer) !important'));
check('外观用 Card 图标三态且保留 ARIA', settings.includes('settings-skin-control') && settings.includes('SunIcon') && settings.includes('MoonIcon') && settings.includes('ComputerDesktopIcon') && settings.includes('aria-pressed={skin === option.value}'));
check('恢复出厂设置横向排列', settings.includes('settings-danger-row') && css.includes('.settings-danger-row'));
check('复用旧 OMB 视觉基座', css.includes('@import "../omb.css"'));
check('侧栏头像带 canvas 状态圆环', read('web/app/AgentHud.jsx').includes("createElement('canvas'") && read('web/app/AgentHud.jsx').includes('drawRing'));
check('rail 态圆环放大到 52/3.5/28', hud.includes('{size: 52, ring: 3.5, logo: 28}') && hud.includes('{size: 40, ring: 3, logo: 22}'));
check('AgentRow 使用 AgentHud 而非裸 Avatar', sidebar.includes('AgentHud') && !sidebar.includes('@astryxdesign/core/Avatar'));
check('rail 态保留工具栏图标且无重复底栏', sidebar.includes('sidebar-toolrail') && sidebar.includes('rail-expand-btn') && !sidebar.includes('sidebar-footer') && !sidebar.includes('StatusDot'));
check('rail 选中态不铺深色方块', (() => { const m = read('web/app/quorum-theme.ts').match(/variant:row-rail-selected'\s*:\s*\{backgroundColor:\s*'([^']+)'/); return m && m[1] === 'transparent'; })());
check('侧栏 hover 只作用于未选中行', read('web/app/global-styles.txt').includes('[data-testid="roster-row"]:hover:not([aria-pressed="true"])'));
check('顶栏模型胶囊可点击进入模型设置', (read('web/app/ChatView.jsx').match(/onOpenSettings\?\.\('model'\)/g) || []).length >= 2);
check('模型胶囊弹出模型列表', read('web/app/ChatView.jsx').includes('ModelPickerPill') && read('web/app/ChatView.jsx').includes('quorumModels'));
check('模型选项按 API provider 字段过滤', chat.includes("const providerId = current.providerId || current.provider") && chat.includes("(option.providerId || option.provider) === providerId"));
check('选择模型调用 saveQuorumModel', read('web/app/ChatView.jsx').includes('saveQuorumModel'));
check('壳内隐藏页面假交通灯', main.includes("document.documentElement.dataset.shell = '1'"));
check('主题 mode 跟随皮肤设置', main.includes('mode={mode}') && main.includes('resolveSkin(skin, dark)'));
check('data-skin 与 Astryx mode 同步', main.includes('document.documentElement.dataset.skin = resolved'));
check('Astryx 组件按皮肤强制 color-scheme', css.includes('html[data-skin="midnight"] #root *') && css.includes('html[data-skin="daylight"] #root *'));
check('构建脚本存在并接入 verify', pkg.scripts['build:web'] && pkg.scripts.verify.includes('build:web'));

check('Orca 风侧栏：工具栏 / 搜索 / section 行', sidebar.includes('sidebar-toolrail') && sidebar.includes('sidebarSearch') && sidebar.includes('sidebar-section-row') && !sidebar.includes('sidebar-brandrow') && !sidebar.includes('sidebar-nav'))
check('底部状态栏已移除且主区全高铺开', !app.includes('<StatusBar') && app.includes('app-body'));
check('StatusBar 组件、主题与样式残留已彻底移除', !existsSync(join(ROOT, 'web/app/StatusBar.jsx')) && !read('web/app/app-theme.ts').includes('statusbar') && !read('web/app/quorum-theme.ts').includes('--quorum-statusbar-') && !read('web/app/global-styles.txt').includes('data-statusbar'));
check('Orca 风 token 已定义', read('web/app/quorum-theme.ts').includes('--quorum-sidebar-bg'));

check('workspace / worktree 树接入侧栏', sidebar.includes('WorkspaceTree') && read('web/app/WorkspaceTree.jsx').includes('workspace-project-row') && read('web/app/WorkspaceTree.jsx').includes('workspace-row'));
check('QuotaView 已接入工具栏入口', sidebar.includes('tool-quota-btn') && app.includes('<QuotaView') && read('web/app/QuotaView.jsx').includes('data-testid="quota-page"'));

check('侧栏毛玻璃与独立工具栏', read('web/app/quorum-theme.ts').includes('--quorum-sidebar-bg-glass') && read('web/app/quorum-theme.ts').includes('backdropFilter: ') && read('web/app/quorum-theme.ts').includes("'variant:sidebar-toolrail'") && sidebar.includes('sidebar-toolrail'));
check('工具栏图标无底部重复', sidebar.includes('tool-market-btn') && sidebar.includes('tool-settings-btn') && sidebar.includes('tool-notifications-btn') && !sidebar.includes('sidebar-footer') && !sidebar.includes('id="market-btn"') && !sidebar.includes('id="settings-btn"') && !sidebar.includes('id="notifications-btn"'));
check('本机 Agent 与项目视图通过工具栏切换', sidebar.includes('projectView') && sidebar.includes('tool-projects-btn') && sidebar.includes('tool-sessions-btn') && sidebar.includes('WorkspaceTree'))

check('项目头部只保留新建项目动作', sidebar.includes('sidebar-section-action') && sidebar.includes('新建项目') && !sidebar.includes('新建 Agent') && !sidebar.includes('刷新项目与 Agent'))

check('rail 态用展开按钮替换通知', sidebar.includes('rail-expand-btn') && sidebar.includes('onExpandRail') && app.includes('onExpandRail') && !/rail \? \([\s\S]{0,400}notifications-btn/.test(sidebar));

check('项目视图复用会诊群 ChatView 设计', read('web/app/App.jsx').includes('workspace={workspacePane ? {...workspacePane, agents: workspaceAgents,') && read('web/app/ChatView.jsx').includes('onViewAgent') && read('web/app/ChatView.jsx').includes('view-agent-btn') && read('web/app/Sidebar.jsx').includes('onOpenWorkspace') && read('web/app/WorkspaceTree.jsx').includes('onViewAgent'));

check('工作区消息只取该工作区的数据', read('web/app/App.jsx').includes('workspaceMessages') && read('web/app/App.jsx').includes('workspacePane ? workspaceMessages : omb.messages') && read('web/app/ChatView.jsx').includes('这个工作区还没有专属消息'));

check('查看 Agent：图标直达 / 文字展开列表', read('web/app/ChatView.jsx').includes('variant="agent-btn-logo"') && read('web/app/ChatView.jsx').includes('data-testid="view-agent-btn"') && read('web/app/ChatView.jsx').includes('const agent = workspace.agents?.[0]; if (agent) onViewAgent?.(agent, workspace);') && read('web/app/ChatView.jsx').includes('variant="agent-btn-text"') && read('web/app/ChatView.jsx').includes('data-testid="view-agent-menu-btn"') && read('web/app/ChatView.jsx').includes('(workspace.agents || []).length > 1 ? <Text type="inherit" aria-hidden="true">▾</Text> : null') && read('web/app/chat-theme.ts').includes("'variant:agent-btn-group': {pointerEvents: 'auto'"));

check('查看 Agent 按钮为图标且可弹出列表', read('web/app/ChatView.jsx').includes('agent-btn-icon') && read('web/app/ChatView.jsx').includes('brandSrc(workspace.agents?.[0]?.runtime') && read('web/app/ChatView.jsx').includes('data-testid=\"agent-menu-row\"') && read('web/app/chat-theme.ts').includes("'variant:agent-menu-row': {pointerEvents: 'auto'"));

check('主进程精确 setTypeOfService EINVAL 过滤', read('shell/src/main/index.ts').includes("process.on('uncaughtException'") && read('shell/src/main/index.ts').includes('EINVAL') && !read('shell/src/main/index.ts').includes('Socket.prototype'));

check('OCR: 工作区 live agents / 服务端线程 / 真实发送', read('web/app/App.jsx').includes('workspaceAgents') && read('web/app/App.jsx').includes('workspaceThreads') && read('web/app/App.jsx').includes('sendWorkspaceMessage') && read('web/app/App.jsx').includes('postWorkspaceMessage') && !read('web/app/App.jsx').includes('工作区消息仅本地显示'));
check('OCR: Agent 状态一致与 no-drag 按钮', read('web/app/ChatView.jsx').includes('stateMeta(agent)') && read('web/app/chat-theme.ts').includes("WebkitAppRegion: 'no-drag'") && read('web/app/agent-state.js').includes('waiting:'));
check('OCR 复评：cwd 合并与待你回复独立徽标', read('web/omb-data.js').includes("shellCall(s, 'snapshot', { optional: true })") && read('web/omb-data.js').includes('cwd: agent.cwd ||') && read('web/app/agent-state.js').includes('needsYouBadge') && !read('web/app/agent-state.js').includes("return ['待你回复', 'warning']") && read('web/app/WorkspaceTree.jsx').includes('workspace-needs-you'));
check('项目视图入口移到工具栏', read('web/app/Sidebar.jsx').includes('tool-projects-btn') && read('web/app/Sidebar.jsx').includes('active={!settingsOpen && !marketOpen && !quotaOpen && projectView}') && !read('web/app/Sidebar.jsx').includes('sidebar-nav-item-active') && read('web/app/App.jsx').includes('onProjectViewChange={handleProjectViewChange}'))

check('项目视图按文件夹（cwd）分组', read('web/app/WorkspaceTree.jsx').includes('pathParts') && read('web/app/WorkspaceTree.jsx').includes('projectName(parts)') && read('web/app/WorkspaceTree.jsx').includes('data-testid="workspace-project-row"') && read('web/app/Sidebar.jsx').includes('>项目<'));

check('项目视图为 Orca 平铺四层结构', read('web/app/WorkspaceTree.jsx').includes('workspace-card-head') && read('web/app/WorkspaceTree.jsx').includes('data-testid="workspace-card"') && read('web/app/WorkspaceTree.jsx').includes('workspace-card-toggle') && !read('web/app/WorkspaceTree.jsx').includes('workspace-card-branch') && read('web/app/quorum-theme.ts').includes("'variant:workspace-card': {"))

check('工作区模型：后端表 + 路由 + 客户端 + UI', read('src/store.ts').includes('CREATE TABLE IF NOT EXISTS workspaces') && read('src/store.ts').includes('listWorkspaces') && read('src/http.ts').includes("'/v1/workspaces'") && read('shell/src/main/hub-client.ts').includes('createWorkspace') && read('shell/src/preload/index.ts').includes('workspaces:') && read('web/omb-data.js').includes('loadWorkspaces') && read('web/app/WorkspaceTree.jsx').includes('workspace.managed'));

check('新建工作区表单：目录选择 + Agent 多选', read('web/app/NewWorkspaceDialog.jsx').includes('pickDirectory') && read('web/app/NewWorkspaceDialog.jsx').includes('ws-form-agent') && read('shell/src/main/ipc.ts').includes("'shell:pickDirectory'") && read('shell/src/preload/index.ts').includes('pickDirectory:') && read('web/app/App.jsx').includes('NewWorkspaceDialog') && !read('web/app/App.jsx').includes('window.prompt'));

check('工作区会话：线程关联 workspace + 真实消息接口', read('src/types.ts').includes('workspaceId?: string') && read('src/store.ts').includes("ensureColumn('threads', 'workspace_id'") && read('src/store.ts').includes('t.workspaceId ?? null') && read('src/http.ts').includes("path.endsWith('/messages')") && read('shell/src/main/hub-client.ts').includes('postWorkspaceMessage') && read('web/app/App.jsx').includes('postWorkspaceMessage') && read('web/app/WorkspaceTree.jsx').includes('workspace.managed ?'));
check('工作区空线程：空消息数组有效且未加载线程会重试', read('web/omb-data.js').includes('if (!msgs.length) return [];') && read('web/app/App.jsx').includes('!workspaceThreadMessageMap[t.id]') && read('web/app/App.jsx').includes('if (m == null) continue;'));

check('混合桌面端会话接力：attach 编排 + 账本同步 + MCP 工具', read('src/desktop-runtime.ts').includes('buildDesktopDeepLink') && read('src/session-extract.ts').includes('extractProviderSessionId') && read('src/transcript-sync.ts').includes('class TranscriptSyncer') && read('shell/src/main/dsh-focus-bridge.ts').includes('writeDshFocus') && read('shell/src/main/terminal-session-launcher.ts').includes('writeLauncherScript') && read('shell/src/preload/index.ts').includes('attachAgentSession') && read('web/app/NativeView.jsx').includes('syncStrategy') && read('src/mcp-tools.ts').includes('session_sync_turn'));

check('HIGH 修复: 新建工作区 effect 不依赖 agents 且 App 线程只按 toAgent 匹配', read('web/app/NewWorkspaceDialog.jsx').includes('}, [isOpen, defaultCwd]);') && !read('web/app/NewWorkspaceDialog.jsx').includes('}, [isOpen, defaultCwd, agents]);') && read('web/app/App.jsx').includes('function latestThreadForAgent') && read('web/app/App.jsx').includes('t.toAgent === agentId') && !read('web/app/App.jsx').includes("threads.find((t) => t.fromAgent === agent.id)"));
check('原生会话接力：Hub 提供 resume descriptor 且命令由服务端生成', read('src/http.ts').includes("path.endsWith('/resume')") && read('src/http.ts').includes('buildInteractiveResumeSpec(target, thread.sessionId, cwd)') && read('src/http.ts').includes('runtime_unsupported') && read('src/http.ts').includes('not_dispatchable'));
check('原生会话接力：shell IPC/preload 暴露且不接收 renderer 命令', read('shell/src/main/ipc.ts').includes("shell:openAgentSession") && read('shell/src/main/ipc.ts').includes('hub.getThreadResumeDescriptor(threadId)') && !read('shell/src/main/ipc.ts').includes('raw.command') && read('shell/src/preload/index.ts').includes('openAgentSession') && read('shell/src/preload/index.ts').includes('threadResume'));
check('原生会话接力：UI 入口与禁用原因', read('web/app/ChatView.jsx').includes('在 Agent 中继续此会话') && read('web/app/ChatView.jsx').includes('continue-in-agent-btn') && read('web/app/ChatView.jsx').includes('resumeByAgent') && read('web/app/App.jsx').includes('openAgentSession') && read('web/omb-data.js').includes('d.threadResume'));
check('原生会话接力：接管状态可见', read('web/app/NativeView.jsx').includes('原生会话已接管') && read('web/app/ChatView.jsx').includes('已移交'));
check('原生会话接力：执行前确认 + 持久化接管标记', read('web/app/App.jsx').includes('resumeConfirm') && read('web/app/App.jsx').includes('AlertDialog') && read('web/app/App.jsx').includes('runResumeConfirmed') && read('src/store.ts').includes('handoff_at') && read('src/http.ts').includes('handoffAt') && read('web/app/App.jsx').includes('t.handoffAt'));
check('工作区头部不再嵌套交互卡片', read('web/app/ChatView.jsx').indexOf('const headerContent') > read('web/app/ChatView.jsx').indexOf('export default function ChatView') && read('web/app/ChatView.jsx').includes('<Card variant="head-pill" title="工作区消息">'));
check('Orca 工具栏：项目/通知/会话/工作区/设置', sidebar.includes('tool-projects-btn') && sidebar.includes('tool-notifications-btn') && sidebar.includes('tool-sessions-btn') && sidebar.includes('tool-workspaces-btn') && sidebar.includes('tool-settings-btn'));
check('项目树：Quorum 默认会话 + 新建会话', read('web/app/WorkspaceTree.jsx').includes('quorumAgent') && read('web/app/WorkspaceTree.jsx').includes('defaultSession') && read('web/app/WorkspaceTree.jsx').includes('NewSessionRow') && read('web/app/App.jsx').includes("defaultAgent: 'quorum'"));
check('创建项目/工作区后自动打开 Quorum 默认会话', read('web/app/App.jsx').includes('await openWorkspaceMessage') && read('web/app/App.jsx').includes("onCreateProject") && read('web/app/NewWorkspaceDialog.jsx').includes("mode = 'workspace'") && read('web/app/NewWorkspaceDialog.jsx').includes('创建项目'));
check('Quorum 默认会话走群聊巡检且不写入后端 agentIds', read('web/app/App.jsx').includes("omb.send('@quorum ") && read('web/app/App.jsx').includes("workspacePane?.defaultAgent === 'quorum'") && read('src/http.ts').includes("a.role === 'quorum'"));
check('项目树与 ChatView 菜单无嵌套交互按钮', read('web/app/WorkspaceTree.jsx').includes('variant="workspace-agent-item"') && read('web/app/ChatView.jsx').includes('variant="agent-menu-item"') && read('web/app/chat-theme.ts').includes("'variant:agent-menu-item'"));
const workspaceAgentsBlock = app.match(/const workspaceAgents = useMemo\(\(\) => \{[\s\S]*?\n  \}, \[workspacePane, workspaceKey, omb\.members\]\);/)?.[0] || '';
check('OCR M291: 受管工作区成员只按 agentIds 过滤', workspaceAgentsBlock.includes('workspaceDetail?.agentIds') && workspaceAgentsBlock.includes('memberIds.has(String(agent.id))') && workspaceAgentsBlock.includes('memberIds ? snapshot.filter'));

const workspaceGroupBlock = app.match(/const workspaceGroupMessages = useMemo\(\(\) => \{[\s\S]*?\n  \}, \[omb\.messages, workspaceAgentKeys\]\);/)?.[0] || '';
check('OCR M292: 工作区群聊保留用户消息回显', workspaceGroupBlock.includes("token.type === 'bubble-user'") && workspaceGroupBlock.includes("name: '你'"));

const notificationBlock = app.match(/async function openNotification\(item\) \{[\s\S]*?\n  \}/)?.[0] || '';
check('OCR M293: 通知打开线程前关闭覆盖层和工作区', notificationBlock.includes('closeNativeView') && notificationBlock.includes('setSettingsOpen(false)') && notificationBlock.includes('setMarketOpen(false)') && notificationBlock.includes('setWorkspacePane(null)') && notificationBlock.includes('omb.openThread'));

const nativeStateBlock = app.match(/const onState = \(state\) => \{[\s\S]*?\n    \};/)?.[0] || '';
check('OCR M294: 原生状态成功更新会清除旧错误', nativeStateBlock.includes('const nextErr = err') && nativeStateBlock.includes('Boolean(state.needsAccessibility)') && !nativeStateBlock.includes('prev.route.error && !err'));

const nativeInitBlock = app.match(/useEffect\(\(\) => \{\n    if \(!native\) return undefined;\n    const slot[\s\S]*?\n  \}, \[native\]\);/)?.[0] || '';
check('OCR M295: 原生初始化忽略过期完成', nativeInitBlock.includes('let alive = true') && nativeInitBlock.includes('if (!alive) return') && nativeInitBlock.includes('alive = false') && nativeInitBlock.includes('prev.agent.id !== native.agent.id'));

const handoffHelper = app.match(/function latestHandoffThread\(threads, agentId\) \{[\s\S]*?\n\}/)?.[0] || '';
const workspaceSendBlock = app.match(/async function sendWorkspaceMessage\(text\) \{[\s\S]*?\n  \}/)?.[0] || '';
check('OCR M296: handoff 只路由到当前工作区 Agent', handoffHelper.includes('String(t.toAgent) === String(agentId)') && workspaceSendBlock.includes('latestHandoffThread(workspaceServerThreads, workspacePane?.focusAgent?.id || workspacePane?.defaultAgent)'));

const quotaView = read('web/app/QuotaView.jsx');
check('OCR M297: 额度页优先使用实时 snapshot', quotaView.includes('snapshot?.quorum') && quotaView.includes('snapshot?.hub') && quotaView.includes('hub.dispatches_last_hour'));

const marketShotBlock = market.match(/function MarketShot\(\{ src \}\) \{[\s\S]*?\n  return data/)?.[0] || '';
const shotClearAt = marketShotBlock.indexOf("setData('');");
const shotGuardAt = marketShotBlock.indexOf('if (!src)');
check('OCR M288: MarketShot 换图与失败都会清空旧截图', shotClearAt >= 0 && shotGuardAt > shotClearAt && marketShotBlock.includes(".catch(() => { if (alive) setData(''); })"));

const dedupContext = {
  console,
  window: {
    shell: {
      plugins: async () => [],
      statusSnapshot: async () => ({ agents: [{ id: 'worker', display_name: 'Worker', runtime: 'generic', state: 'idle' }], hub: {} }),
      getHosts: async () => ({ agents: [], terminals: [] }),
      snapshot: async () => ({
        agents: [],
        hub: { online: true },
        groupMessages: [
          { id: 'm1', from: 'worker', text: 'same', createdAt: '2026-01-01T00:00:00.000Z' },
          { id: 'm1', from: 'worker', text: 'same', createdAt: '2026-01-01T00:00:00.000Z' },
          { id: 'm2', from: 'worker', text: 'same', createdAt: '2026-01-01T00:00:01.000Z' },
        ],
      }),
    },
  },
};
vm.createContext(dedupContext);
vm.runInContext(read('web/omb-data.js'), dedupContext);
const dedupOutput = await dedupContext.window.__ombData.loadMessages();
const dedupBubbles = dedupOutput.filter((item) => item.type === 'bubble').map((item) => item.text);
check('群聊按消息 ID 去重且保留同文不同 ID', JSON.stringify(dedupBubbles) === JSON.stringify(['same', 'same']), dedupBubbles);
const buildWebSource = read('scripts/build-web.mjs');
const appHtmlSource = read('web/app.html');
check('Web 资产全部参与内容哈希避免旧缓存',
  ["'app.js'", "'omb-data.js'", "'omb-brand.js'", "'omb-markdown.js'"].every((asset) => buildWebSource.includes(asset)) &&
  buildWebSource.includes('app.css') &&
  ['app.js', 'omb-data.js', 'omb-brand.js', 'omb-markdown.js'].every((asset) => new RegExp(asset.replace('.', '\\.') + '\\?v=[a-f0-9]{8}').test(appHtmlSource)));
check('添加 Agent 回显 MCP 安装/刷新/失败状态且去掉死字段 desktopPane',
  read('web/app/status-tone.js').includes('export function formatAddAgentStatus') &&
  settings.includes('formatAddAgentStatus') && !settings.includes('spec.desktopPane') &&
  onboarding.includes('formatAddAgentStatus') && onboarding.includes('display_name:') && !onboarding.includes('spec.desktopPane'));
console.log('\nomb-react-smoke: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
