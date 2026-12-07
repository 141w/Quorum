#!/usr/bin/env node
/** React/Astryx OMB 迁移的静态守护：入口、IconButton、Grid、窄侧栏、主题、构建链路。 */
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
let pass = 0;
let fail = 0;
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
check('设置行是整行按钮', sidebar.includes('className="foot-row"') && sidebar.includes('type="button"') && sidebar.includes('aria-label="设置"'));
check('插件市场是独立页面与侧栏入口', app.includes('PluginMarketView') && sidebar.includes('onMarket') && market.includes('搜索插件') && market.includes('pluginIndex'));
check('市场支持在应用内加载索引', market.includes('loadPluginIndex') && market.includes('加载索引') && shellIpc.includes('shell:plugin-index-load'));
check('插件元数据跨 IIFE 桥接', ombData.includes('window.__quorumPluginMeta') && ombData.includes('window.__quorumPluginMeta?.load'));
check('原生面板打开后二次同步 slot 边界', app.includes('setDesktopPaneBounds') && app.includes('setTimeout(sync, 120)') && app.includes('setTimeout(sync, 400)'));
check('桌面 pane 多实例按 pid 定位', shellDesktopPane.includes('targetPid') && shellDesktopPane.includes('resolveProcess') && shellDesktopPane.includes('first process whose unix id'));
check('设置页使用 Astryx Grid', settings.includes("from '@astryxdesign/core/Grid'") && (settings.match(/<Grid/g) || []).length >= 2);
check('支持的 Agent 在同一区域下方默认折叠', installedAgentSection.includes('Collapsible') && installedAgentSection.includes('defaultIsOpen={false}') && installedAgentSection.includes('trigger={<h3>支持的 Agent') && installedAgentSection.includes('settings-count') && !settings.includes('<section className="settings-section">\n            <Collapsible'));
check('侧栏可拖拽且最小宽度放开到 96', app.includes('Math.max(96') && app.includes('startResize'));
check('窄侧栏进入 rail 只留头像', sidebar.includes('size < 168') && sidebar.includes("data-state={rail ? 'rail' : 'expanded'}"));
check('终端选择只列已安装项', settings.includes('installedTerminals') && settings.includes("terminal.installed !== false") && settings.includes('terminalSelect'));
check('终端与 Agent 区共用重新扫描', settings.includes('scanHosts') && (settings.match(/重新扫描/g) || []).length >= 2);
check('探测数量在加载时就显示', settings.includes("setProbeStatus('已探测：") && settings.includes("'已安装 ' + installedTerminalCount"));
check('模型区保留 BaseURL/API Key/模型与检测', settings.includes('quorumBaseUrl') && settings.includes('quorumApiKey') && settings.includes('quorumModel') && settings.includes('获取可用模型') && settings.includes('保存提供商'));
check('模型提供商列表可编辑删除新增', settings.includes('settings-provider-row') && settings.includes('startEditProvider') && settings.includes('deleteProvider') && settings.includes('添加模型提供商'));
check('设置页使用左侧分类导航', settings.includes('settings-nav-item') && settings.includes('SETTINGS_TABS') && settings.includes("tab !== 'model'"));
check('鼠标焦点不高亮输入框', main.includes('bindFocusModality') && css.includes('data-focus-modality="pointer"'));
check('对话按发言人分组且自己靠右', chat.includes('msg-row from-user') && chat.includes('msg-row from-agent') && chat.includes('joined') && css.includes('.msg-row.from-user'));
check('运行限制按钮独立于栅格', settings.includes('保存限制') && settings.includes('settings-form-footer'));
check('模型名支持手动输入', settings.includes('list="quorumModelOptions"') && settings.includes('<datalist') && settings.includes('选择或输入模型名'));
check('模型配置含协议与模型目录', settings.includes('quorumProtocol') && settings.includes('openai-completions') && settings.includes('settings-model-chip') && settings.includes('添加模型'));
check('模型保存提交协议与目录', settings.includes('api: protocol') && settings.includes('models: modelCatalog'));
check('未安装 Agent 标注为未安装', settings.includes('未安装') && settings.includes('missingAgents'));
check('设置页去掉说明文案', !settings.includes('CLI 类 Agent 会唤起') && !settings.includes('使用响应式 Grid 排列'));
check('聊天头移除线程菜单与巡检', !chat.includes('threadMenuOpen') && !chat.includes('thread-menu-wrap') && !chat.includes('巡检') && !chat.includes('quorumReview'));
check('引导页 BaseURL 不预填旧配置', onboarding.includes("setBaseUrl('')") && !onboarding.includes('setBaseUrl(current.baseUrl'));
check('引导页有真实终端/Agent/模型数据', onboarding.includes('listTerminals') && onboarding.includes('getHosts') && onboarding.includes('quorumModels') && onboarding.includes('扫描本机 Agent'));
check('急停仅忙碌时显示', chat.includes("a.state === 'busy' || a.state === 'waiting'") && chat.includes('{busy ? <button className="ctl-pill ctl-danger"'));
check('主侧栏过滤未注册 Agent', useOmb.includes('a.unregistered !== true') && useOmb.includes('a.registered !== false'));
check('openGroup 先同步选中态再 await', useOmb.includes('selectedRef.current = {kind: \'group\'};\n    setView({kind: \'group\'});\n    setMessages(await loadGroup())'));
check('Markdown 在游离节点渲染后整体搬入', chat.includes("document.createElement('div')") && chat.includes('replaceChildren(...Array.from(host.childNodes))'));
check('设置页复用 loader 并在切换/重置后刷新', settings.includes('const loadSettings = useCallback') && settings.includes('await loadSettings();'));
check('limits 保存前做有限数校验', settings.includes('function sanitizeLimits') && settings.includes('Number.isFinite(number)'));
check('设置页使用后端返回的 limits', settings.includes('setLimits(cfg?.limits || payload)'));
check('关闭 pane 后抑制 focus 守护', shellDesktopPane.includes('suppressUntil') && shellDesktopPane.includes('canReactivate'));
check('关闭 pane 后抢回 Electron 前台', shellDesktopPane.includes('app.focus({ steal: true })'));
check('点击会诊群等导航不激活 pane', app.includes('.roster-row, .sidebar-foot'));
check('设置行整行可点且无齿轮提示', sidebar.includes('className="foot-row"') && sidebar.includes('foot-gear') && !sidebar.includes('tooltip="设置'));
check('设置页回显凭据掩码与模型列表', settings.includes('apiKeyMask') && settings.includes('已保存 ') && settings.includes('models') && settings.includes('选择或输入模型名'));
check('市场无缓存显示空态而非示例卡片', !shellIpc.includes('samplePluginIndex') && market.includes('没有匹配的插件'));
check('设置页不再包含插件市场区块', !settings.includes('title="插件市场"'));
check('DSH 桌面应用兼容旧键', shellDesktopPane.includes("apps['dsh-desktop'] = apps['dsh-main']"));
check('窗口接受第一下点击', shellWindow.includes('acceptFirstMouse: true'));
check('Agent 页可进入设置', app.includes('async function openSettings') && app.includes('await closeNativeView()') && app.includes('onSettings={() => void openSettings()}'));
check('完成提醒由状态事件驱动', app.includes('onStatusEvent') && app.includes('agent.state_changed'));
check('完成提醒有 toast 与系统通知', app.includes('useToast') && app.includes('showToast') && app.includes('shell.notify'));
check('侧栏完成信息在右侧显示用时', sidebar.includes('doneInfo.durationS') && sidebar.includes('已用时') && css.includes('.row-state.st-done') && app.includes('busyStartsRef'));
check('系统通知 IPC 已接入', shellIpc.includes('shell:notify') && preload.includes('notify:'));
check('禁用原生全屏改用 simple fullscreen', shellWindow.includes('fullscreenable: false') && shellIpc.includes('setSimpleFullScreen') && preload.includes('toggleFullScreen'));
check('主进程 focus 时保持 pane 前台', shellMain.includes("win.on('focus'") && shellMain.includes('pane.activate()'));
check('原生 pane 点击时保持前台', app.includes('keepPaneFront') && app.includes('activateDesktopPane') && app.includes(".native-bar, .roster-row, .sidebar-foot"));
check('Agent 原生视图为独立页面', app.includes('NativeView') && app.includes('native ?') && nativeView.includes('native-bar') && nativeView.includes('native-slot'));
check('原生 pane 定位到独立槽位', app.includes("getElementById('nativeSlot')") && app.includes('setDesktopPaneBounds') && app.includes('setWebPaneBounds'));
check('原生槽位保留上下边框', css.includes('border-block: 0.5px solid var(--edge)') && css.includes('.agent-native .native-body'));
check('外观标题与分段控件同一行', settings.includes('settings-appearance-row') && css.includes('.settings-appearance-row'));
check('选中分段有高亮背景', css.includes('astryx-segmented-control-item[data-selected="selected"]') && css.includes('background: var(--composer) !important'));
check('外观用 SegmentedControl 图标三态', settings.includes('@astryxdesign/core/SegmentedControl') && settings.includes('SunIcon') && settings.includes('MoonIcon') && settings.includes('ComputerDesktopIcon') && (settings.match(/isLabelHidden/g) || []).length >= 3);
check('恢复出厂设置横向排列', settings.includes('settings-danger-row') && css.includes('.settings-danger-row'));
check('复用旧 OMB 视觉基座', css.includes('@import "../omb.css"'));
check('侧栏头像带 canvas 状态圆环（旧版 HUD）', hud.includes('canvas') && hud.includes('hud-ring') && hud.includes('hud-logo'));
check('rail 态圆环放大到 52/3.5/28', hud.includes('{size: 52, ring: 3.5, logo: 28}') && hud.includes('{size: 40, ring: 3, logo: 22}'));
check('AgentRow 使用 AgentHud 而非裸 Avatar', sidebar.includes('AgentHud') && !sidebar.includes('@astryxdesign/core/Avatar'));
check('壳内隐藏页面假交通灯', main.includes("document.documentElement.dataset.shell = '1'"));
check('主题 mode 跟随皮肤设置', main.includes('mode={mode}') && main.includes('resolveSkin(skin, dark)'));
check('data-skin 与 Astryx mode 同步', main.includes('document.documentElement.dataset.skin = resolved'));
check('Astryx 组件按皮肤强制 color-scheme', css.includes('html[data-skin="midnight"] #root *') && css.includes('html[data-skin="daylight"] #root *'));
check('构建脚本存在并接入 verify', pkg.scripts['build:web'] && pkg.scripts.verify.includes('build:web'));

console.log('\nomb-react-smoke: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);