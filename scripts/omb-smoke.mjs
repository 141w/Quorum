#!/usr/bin/env node
/**
 * OMB 前端原型冒烟：静态资源存在、JS 语法、结构关键元素、交互脚本关键字。
 * 运行：node scripts/omb-smoke.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const WEB = join(ROOT, 'web');
let failures = 0;
function check(name, cond, extra) {
  console.log((cond ? '  PASS ' : '  FAIL ') + name);
  if (!cond) failures++;
}

async function behaviorTests({js, data}) {
  console.log('12) MEDIUM 行为回归');
  const quiet = {log() {}, warn() {}, error() {}};
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const makeDataContext = (shell) => {
    const context = {console: quiet, window: {shell}, Date, Map, Set, Promise};
    vm.createContext(context);
    vm.runInContext(data, context);
    return context;
  };
  const shell = {
    plugins: async () => [],
    statusSnapshot: async () => ({agents: [], hub: {}}),
    getHosts: async () => ({agents: [], terminals: []}),
    snapshot: async () => ({agents: [], hub: {online: true}, groupMessages: []}),
    threads: async () => [],
    getThread: async () => ({messages: []}),
  };

  // M157：线程日期条必须跟随消息自己的 createdAt，而不是今天。
  const dateContext = makeDataContext({...shell});
  const dayAgo = (days) => {
    const d = new Date();
    d.setDate(d.getDate() - days);
    d.setHours(12, 0, 0, 0);
    return d.toISOString();
  };
  dateContext.window.shell.getThread = async () => ({messages: [
    {id: 'a', from: 'human', text: 'a', createdAt: dayAgo(3)},
    {id: 'b', from: 'worker', text: 'b', createdAt: dayAgo(2)},
  ]});
  const threadTokens = await dateContext.window.__ombData.loadThreadMessages('t1');
  const threadDays = threadTokens.filter((token) => token.type === 'day').map((token) => token.text);
  check('M157 线程按真实日期生成多个分隔条', threadDays.length === 2 && !threadDays.includes('今天'), threadDays);

  // M224：聚合状态必须服从 busy > failed > waiting > done > idle。
  const rankContext = makeDataContext({...shell});
  const rankAgents = [
    {id: 'claude-main', display_name: 'Claude', runtime: 'claude', state: 'waiting'},
    {id: 'claude-consult', display_name: 'Claude Consult', runtime: 'claude', state: 'busy'},
  ];
  rankContext.window.shell.statusSnapshot = async () => ({agents: rankAgents, hub: {}});
  let roster = await rankContext.window.__ombData.loadAgents();
  check('M224 busy 聚合高于 waiting', roster.find((agent) => agent.runtime === 'claude')?.state === 'busy');
  rankAgents[1].state = 'failed';
  roster = await rankContext.window.__ombData.loadAgents();
  check('M224 failed 聚合高于 waiting', roster.find((agent) => agent.runtime === 'claude')?.state === 'failed');

  // M225：插件加载失败不能缓存成一个永久空 Promise。
  const pluginContext = makeDataContext({...shell});
  let pluginCalls = 0;
  pluginContext.window.shell.plugins = async () => {
    pluginCalls++;
    if (pluginCalls === 1) throw new Error('temporary');
    return [{id: 'plugin-a', runtime: 'plugin-a', terminal: true}];
  };
  const firstPlugins = await pluginContext.window.__quorumPluginMeta.load();
  const secondPlugins = await pluginContext.window.__quorumPluginMeta.load();
  check('M225 插件失败后下一次加载会重试', firstPlugins.length === 0 && secondPlugins.length === 1 && pluginCalls === 2);

  // M303：线程列表失败返回 null，useOmb 才能保留上一次成功数据。
  const fallbackContext = makeDataContext({...shell});
  fallbackContext.window.shell.threads = async () => { throw new Error('offline'); };
  check('M303 线程列表失败不伪装成合法空列表', await fallbackContext.window.__ombData.loadThreads() === null);

  // M298：bridge 只把浏览器预览的缺失 API 当作空列表，运行错误必须上抛。
  const previousWindow = globalThis.window;
  try {
    globalThis.window = {shell: {}, __ombData: {loadAgents: async () => { throw new Error('offline'); }}};
    const bridge = await import('../web/app/bridge.js?medium-behavior');
    let rejected = false;
    try { await bridge.loadAgents(); } catch { rejected = true; }
    check('M298 bridge 上抛运行错误而不是返回空数组', rejected);
    globalThis.window.__ombData.loadAgents = async () => null;
    check('M298 bridge 保留显式 null 结果', await bridge.loadAgents() === null);
    globalThis.window = {__ombData: {}};
    check('M298 浏览器预览缺 API 才回落空数组', JSON.stringify(await bridge.loadAgents()) === '[]');
    globalThis.window = {shell: {}, __ombData: {}};
    check('M298 壳内缺 API 不伪装成空数据', await bridge.loadAgents() === null);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }

  // M153/M156/M226：直接执行 legacy omb.js 的发送与原生路由函数。
  let instrumented = js.replace('  void boot();', '');
  const marker = '\n})();';
  const markerAt = instrumented.lastIndexOf(marker);
  check('M153/M156/M226 legacy 测试注入口可用', markerAt >= 0);
  if (markerAt >= 0) {
    instrumented = instrumented.slice(0, markerAt) + '\n  window.__mediumTest = {send, showAgentNative, navigate: (kind) => { selectedKind = kind; if (kind !== "quorum") { currentThreadId = kind; groupLoadToken = null; } }};\n})();' + instrumented.slice(markerAt + marker.length);
    const nodes = new Map();
    const makeNode = () => ({
      hidden: false, style: {}, value: '', textContent: '', className: '', children: [],
      scrollHeight: 100, scrollTop: 0, clientHeight: 100,
      appendChild(child) { this.children.push(child); },
      getBoundingClientRect() { return {x: 0, y: 0, width: 100, height: 100}; },
    });
    const document = {
      querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, makeNode()); return nodes.get(selector); },
      createElement() { return makeNode(); },
      documentElement: {dataset: {}},
    };
    let refreshCalls = 0;
    const legacyWindow = {
      shell: {openDesktopPane: async () => ({ok: true})},
      __ombData: {send: async () => false, loadMessages: async () => { refreshCalls++; return []; }},
      addEventListener() {},
    };
    const legacyContext = {console: quiet, window: legacyWindow, document, setTimeout, clearTimeout, requestAnimationFrame() {}};
    vm.createContext(legacyContext);
    vm.runInContext(instrumented, legacyContext);
    const input = document.querySelector('#composerInput');
    const column = document.querySelector('#chatColumn');
    input.value = 'keep this draft';
    await legacyWindow.__mediumTest.send();
    check('M153 send false 恢复草稿并标记乐观气泡', input.value === 'keep this draft' && column.children.at(-1)?.textContent.includes('发送失败'));

    let resolveSend;
    refreshCalls = 0;
    legacyWindow.__ombData.send = () => new Promise((resolve) => { resolveSend = resolve; });
    input.value = 'old destination';
    const pendingSend = legacyWindow.__mediumTest.send();
    legacyWindow.__mediumTest.navigate('thread');
    resolveSend(true);
    await pendingSend;
    check('M226 发送期间导航后旧群聊响应不刷新新视图', refreshCalls === 0 && input.value === '');

    let desktopKey = '';
    legacyWindow.shell.openDesktopPane = async (key) => { desktopKey = key; return {ok: true}; };
    legacyWindow.__ombData.openAgentNative = async () => ({mode: 'desktop', desktopKey: 'dsh'});
    await legacyWindow.__mediumTest.showAgentNative({id: 'dsh-main', runtime: 'dsh', display_name: 'DSH'});
    check('M156 桌面路由使用 registry desktopKey', desktopKey === 'dsh');
  }

  // ChatView 的轻量 hook 运行时：真实执行组件状态、effect 与事件回调。
  const {build} = await import('esbuild');
  const bundled = await build({entryPoints: [join(ROOT, 'web/app/ChatView.jsx')], bundle: true, write: false, format: 'cjs', platform: 'node', external: ['react', '@astryxdesign/*'], logLevel: 'silent'});
  const createChatHarness = (windowObj) => {
    const slotsByComponent = new Map();
    const timers = new Map();
    let timerId = 0;
    const React = {
      createElement: (type, props, ...children) => ({type, props: {...props, children}}),
      memo: (component) => component,
      // React 19 把 ref 放在 props 里；这里去掉保留字段后转发，兼容两种调用形状。
      forwardRef: (component) => function ForwardRef(props) { const rest = {...props}; delete rest.ref; return component(rest, props ? props.ref : undefined); },
      useRef: (initial) => { const i = cursor++; if (!slots[i]) slots[i] = {current: initial}; return slots[i]; },
      useState: (initial) => {
        const i = cursor++;
        if (!slots[i]) slots[i] = {value: typeof initial === 'function' ? initial() : initial};
        return [slots[i].value, (next) => {
          const value = typeof next === 'function' ? next(slots[i].value) : next;
          if (!Object.is(value, slots[i].value)) { slots[i].value = value; dirty = true; }
        }];
      },
      useMemo: (fn) => fn(),
      useEffect: (fn, deps) => {
        const i = cursor++;
        const previous = slots[i];
        if (!previous || !deps || !previous.deps || deps.some((dep, index) => !Object.is(dep, previous.deps[index]))) {
          slots[i] = {deps, cleanup: previous?.cleanup};
          effects.push(() => { slots[i].cleanup?.(); slots[i].cleanup = fn(); });
        }
      },
    };
    React.default = React;
    let slots = [], cursor = 0, dirty = false, effects = [];
    const module = {exports: {}};
    const context = {
      module, exports: module.exports, console: quiet, window: windowObj, Date,
      document: {createElement: () => ({}), addEventListener() {}, removeEventListener() {}},
      Element: class Element {}, requestAnimationFrame() {},
      setTimeout: (fn, ms) => { const id = ++timerId; timers.set(id, {fn, ms}); return id; },
      clearTimeout: (id) => timers.delete(id), setInterval: () => 0, clearInterval() {},
      require: (id) => id === 'react' ? React : new Proxy({}, {get: (_target, key) => key === '__esModule' ? true : String(key)}),
    };
    vm.runInNewContext(bundled.outputFiles[0].text, context);
    const ChatView = module.exports.default;
    const renderComponent = (Component, props) => {
      if (!slotsByComponent.has(Component)) slotsByComponent.set(Component, []);
      slots = slotsByComponent.get(Component);
      let tree;
      for (let pass = 0; pass < 10; pass++) {
        cursor = 0; dirty = false; effects = [];
        tree = Component(props);
        for (const effect of effects) effect();
        if (!dirty) break;
      }
      return tree;
    };
    return {
      render: (props) => renderComponent(ChatView, props),
      renderPicker: (Picker, props) => renderComponent(Picker, props),
      timers,
      runTimer: (ms) => { const entry = Array.from(timers.entries()).find(([, timer]) => timer.ms === ms); if (!entry) return false; timers.delete(entry[0]); entry[1].fn(); return true; },
    };
  };
  const walk = (node, predicate, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { for (const child of node) walk(child, predicate, out); return out; }
    if (predicate(node)) out.push(node);
    for (const child of node.props?.children || []) walk(child, predicate, out);
    return out;
  };
  const textOf = (node) => {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node !== 'object') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join('');
    return (node.props?.children || []).map(textOf).join('');
  };
  const baseProps = {view: {kind: 'group'}, messages: [], quorum: {snapshot: {hub: {quorum_enabled: true}}}, members: [], threads: [], send: async () => true, loading: false, model: 'model-a'};

  const busyHarness = createChatHarness({shell: {}});
  let chatTree = busyHarness.render({...baseProps, members: [{id: 'unrelated', state: 'busy'}], workspace: {key: 'ws-a', agents: [{id: 'mine', state: 'idle'}]}});
  check('M301 工作区不受其他项目忙碌 Agent 影响', walk(chatTree, (node) => node.props?.['data-thinking-timer']).length === 0);
  chatTree = busyHarness.render({...baseProps, view: {kind: 'thread', id: 't1'}, threads: [{id: 't1', fromAgent: 'mine', toAgent: 'peer', state: 'done'}], members: [{id: 'mine', state: 'idle'}, {id: 'peer', state: 'idle'}, {id: 'unrelated', state: 'busy'}]});
  check('M301 线程不受无关 Agent 忙碌影响', walk(chatTree, (node) => node.props?.['data-thinking-timer']).length === 0);
  chatTree = busyHarness.render({...baseProps, members: [{id: 'unrelated', state: 'busy'}]});
  check('M301 群聊仍显示全局忙碌状态', walk(chatTree, (node) => node.props?.['data-thinking-timer']).length === 1);

  const resetHarness = createChatHarness({shell: {}});
  let resetProps = {...baseProps};
  chatTree = resetHarness.render(resetProps);
  walk(chatTree, (node) => node.props?.id === 'composerInput')[0].props.onChange('thread draft', {target: {selectionStart: 11}});
  chatTree = resetHarness.render(resetProps);
  check('M302 当前目的地可编辑草稿', walk(chatTree, (node) => node.props?.id === 'composerInput')[0].props.value === 'thread draft');
  resetProps = {...resetProps, view: {kind: 'thread', id: 't2'}, threads: [{id: 't2', state: 'done'}]};
  chatTree = resetHarness.render(resetProps);
  check('M302 切换线程后清空上一目的地草稿', walk(chatTree, (node) => node.props?.id === 'composerInput')[0].props.value === '');

  const identityHarness = createChatHarness({shell: {}});
  let resolveIdentitySend;
  let identityProps = {...baseProps, send: () => new Promise((resolve) => { resolveIdentitySend = resolve; })};
  chatTree = identityHarness.render(identityProps);
  walk(chatTree, (node) => node.props?.id === 'composerInput')[0].props.onChange('old view', {target: {selectionStart: 8}});
  chatTree = identityHarness.render(identityProps);
  walk(chatTree, (node) => node.props?.label === '发送')[0].props.onClick();
  identityProps = {...identityProps, view: {kind: 'thread', id: 't3'}, threads: [{id: 't3', state: 'done'}]};
  chatTree = identityHarness.render(identityProps);
  resolveIdentitySend(true);
  await flush();
  chatTree = identityHarness.render(identityProps);
  check('M302 旧发送完成不会锁定或污染新视图', walk(chatTree, (node) => node.props?.['data-thinking-timer']).length === 0 && walk(chatTree, (node) => node.props?.id === 'composerInput')[0].props.value === '');

  const saveHarnessWindow = {shell: {quorumModels: async () => ({current: {providerId: 'hub', baseUrl: 'https://example.test', models: ['model-a']}, options: [{providerId: 'hub', value: 'model-b', label: 'Model B'}]})}};
  const saveHarness = createChatHarness(saveHarnessWindow);
  chatTree = saveHarness.render(baseProps);
  const picker = walk(chatTree, (node) => typeof node.type === 'function' && node.type.name === 'ModelPickerPill')[0];
  let pickerTree = saveHarness.renderPicker(picker.type, {model: 'model-a'});
  await flush();
  pickerTree = saveHarness.renderPicker(picker.type, {model: 'model-a'});
  walk(pickerTree, (node) => node.props?.variant === 'ctl-pill')[0].props.onClick();
  pickerTree = saveHarness.renderPicker(picker.type, {model: 'model-a'});
  const pickModel = () => walk(pickerTree, (node) => node.props?.['data-model-row'] && node.props?.label === 'Model B')[0].props.onClick();
  pickModel();
  await flush();
  pickerTree = saveHarness.renderPicker(picker.type, {model: 'model-a'});
  check('M299 缺失 save API 不关闭模型选择器', textOf(pickerTree).includes('当前环境不支持切换模型'));
  saveHarnessWindow.shell.saveQuorumModel = async () => ({ok: false, error: 'backend rejected'});
  pickModel();
  await flush();
  pickerTree = saveHarness.renderPicker(picker.type, {model: 'model-a'});
  check('M299 save 失败响应不关闭模型选择器', textOf(pickerTree).includes('backend rejected'));
  saveHarnessWindow.shell.saveQuorumModel = async () => undefined;
  pickModel();
  await flush();
  pickerTree = saveHarness.renderPicker(picker.type, {model: 'model-a'});
  check('M299 缺失成功响应不关闭模型选择器', textOf(pickerTree).includes('保存失败'));

  const timeoutHarness = createChatHarness({shell: {}});
  chatTree = timeoutHarness.render(baseProps);
  walk(chatTree, (node) => node.props?.id === 'composerInput')[0].props.onChange('hello', {target: {selectionStart: 5}});
  chatTree = timeoutHarness.render(baseProps);
  walk(chatTree, (node) => node.props?.label === '发送')[0].props.onClick();
  await flush();
  chatTree = timeoutHarness.render(baseProps);
  for (let i = 0; i < 3; i++) chatTree = timeoutHarness.render({...baseProps, messages: [{type: 'day', text: 'poll ' + i}]});
  const timeoutCount = Array.from(timeoutHarness.timers.values()).filter((timer) => timer.ms === 120000).length;
  check('M300 轮询消息变化不重置 120 秒思考超时', timeoutCount === 1);
  check('M300 超时后移除思考行', timeoutHarness.runTimer(120000) && timeoutHarness.render(baseProps) && walk(timeoutHarness.render(baseProps), (node) => node.props?.['data-thinking-timer']).length === 0);
}

async function main() {
  let src = '';
  try { src = readFileSync(join(ROOT, 'src', 'http.ts'), 'utf8'); } catch { /* x */ }
  let html = '', css = '', js = '';
  try {
    html = readFileSync(join(WEB, 'omb.html'), 'utf8');
    css = readFileSync(join(WEB, 'omb.css'), 'utf8');
    js = readFileSync(join(WEB, 'omb.js'), 'utf8');
  } catch (err) {
    console.log('  FAIL 读取 omb.html/css/js 失败: ' + String(err instanceof Error ? err.message : err));
    failures++;
  }

  console.log('1) 文件与结构');
  check('omb.html/css/js 均存在', existsSync(join(WEB, 'omb.html')) && existsSync(join(WEB, 'omb.css')) && existsSync(join(WEB, 'omb.js')));
  for (const id of ['sidebar','roster','quorumRow','agentRows','chatColumn','peerDrawer','composerInput','btnToggleSidebar','memberFaces']) {
    check('HTML 含 #' + id, html.includes('id="' + id + '"'));
  }
  // 旧工作台（index.html / app.js / omb-bridge.js）已下线：omb.html 是唯一入口。
  check('omb.html 是唯一入口（无 index.html 引用）', !html.includes('index.html'));
  check('旧工作台文件已移除', !existsSync(join(WEB, 'index.html')) && !existsSync(join(WEB, 'app.js')) && !existsSync(join(WEB, 'omb-bridge.js')));
  // 工作台方案已下线：OMB 不再提供返回 index.html 的入口，避免误认为还存在双入口
  check('omb.html 不再有返回工作台入口', !html.includes('href="index.html"') && !html.includes('返回工作台'));

  console.log('2) 令牌（与 OMB 源码一致）');
  for (const [name, value] of [
    ['--app:#121212', '--app:#121212'], ['--panel:#0e0e0e', '--panel:#0e0e0e'],
    ['--card:#1f1f1f', '--card:#1f1f1f'], ['--ink:#f5f5f5', '--ink:#f5f5f5'],
    ['--bubble-user:#5a5a5a', '--bubble-user:#5a5a5a'], ['--accent:#1084fe', '--accent:#1084fe'],
    ['Daylight app', 'data-skin="daylight"'], ['sidebar 280px', '--sidebar-w:280px'],
    ['rail 64px', '--rail-w:64px'],
  ]) check('CSS 含 ' + name, css.includes(value));
  let syntaxOk = false;
  try { execFileSync(process.execPath, ['--check', join(WEB, 'omb.js')], { encoding: 'utf8' }); syntaxOk = true; } catch { /* 解析失败 */ }
  check('JS 语法可被 node --check 解析', syntaxOk);
  // F24: 所有前端 JS 都要过语法检查（brand.js 带连字符 key 曾漏检）。
  const jsFiles = ['omb-brand.js', 'omb-data.js', 'omb-markdown.js'];  const badJs = jsFiles.filter((f) => { try { execFileSync(process.execPath, ['--check', join(WEB, f)], { encoding: 'utf8' }); return false; } catch { return true; } });  check('全部前端 JS 语法正确', badJs.length === 0, badJs);

  console.log('3) 组件与交互');
  for (const kw of ['drawHud','STATUS_COLOR','renderRoster','renderMessages','openDrawer','exchange','boot']) {
    check('JS 含 ' + kw, js.includes(kw));
  }
  check('含 18px 气泡与 22px composer', css.includes('border-radius:18px') && css.includes('border-radius:22px'));
  check('含 440px PeerExchange 抽屉', css.includes('min(440px,100vw)'));
  check('含 415 字重与 Geist 字体', css.includes('--fw-normal:415') && css.includes('Geist Variable'));
  check('含五态颜色', ['#3ddc84','#ffd23f','#ff453a','#38d591','#ffffff1f'].every(c => js.includes(c)));
  check('含 reduced-motion 降级', css.includes('prefers-reduced-motion'));

  console.log('4) 壳内真实数据接入');
  let data = '';
  try { data = readFileSync(join(WEB, 'omb-data.js'), 'utf8'); } catch { check('读取 omb-data.js', false); }
  check('omb.html 先加载 omb-data.js', html.includes('omb-data.js') && html.includes('omb.js') && html.indexOf('omb-data.js') < html.indexOf('omb.js'));
  for (const kw of ['loadAgents','loadMessages','sendGroupMessage','statusSnapshot','window.shell']) check('适配器含 ' + kw, data.includes(kw));
  // T5 收紧：有 shell 时绝不回落 Mock（断连就是断连，不能伪造 6 个本机 Agent）。
  check('有 shell 时不回落 mock Agent', !data.includes('return [...MOCK_AGENTS]'));
  check('statusSnapshot 失败返回 null 且合法空列表返回 []', data.includes("if (!snap) return null;") && data.includes("if (rawAgents.length === 0 && probes.length === 0) return [];"));
  check('omb.js 用适配器渲染 roster', js.includes('window.__ombData.loadAgents'));
  check('shell roster 空数组有效且失败保留缓存', js.includes("let rosterDataCache = null") && js.includes("all = rosterDataCache || rosterCache") && js.includes("if (Array.isArray(loaded))"));
  check('omb.js 发送走 shell.sendGroupMessage', js.includes('window.__ombData?.send'));
  let win = '';
  try { win = readFileSync(join(ROOT, 'shell/src/main/window.ts'), 'utf8'); } catch { check('读取 window.ts', false); }
  // OMB 前端已迁到 React/Astryx：壳只加载 app.html，不再保留 --view=legacy 回退。
  check('壳只加载 app.html（React 入口，legacy 回退已下线）', win.includes("web/app.html") && !win.includes('--view=legacy') && !win.includes("QUORUM_VIEW"));
  check('macOS 背景透明以透出 vibrancy', win.includes("process.platform === 'darwin' ? '#00000000'"));
  // 只有左侧栏走毛玻璃；主体（舞台/设置页/原生视图/气泡/输入框）一律实色。
  check('应用外壳透明', css.includes('background:transparent'));
  check('左侧栏半透明 + backdrop-filter', /\.sidebar\{[^}]*color-mix\(in srgb,var\(--panel\) 22%,transparent\)/.test(css) && /\.sidebar\{[^}]*backdrop-filter:blur\(/.test(css));
  check('侧栏玻璃有可见的 theme 光晕底', css.includes('.omb-app::before') && css.includes('radial-gradient(85% 60% at 0% 0%') && /\.sidebar\{[^}]*z-index:1/.test(css));
  check('主体舞台保持实色', /\.stage\{[^}]*background:var\(--app\)[;}]/.test(css) && !/\.stage\{[^}]*backdrop-filter/.test(css));
  check('设置页与原生视图保持实色', /\.settings-view\{[^}]*background:var\(--app\)[;}]/.test(css) && /\.agent-native\{[^}]*background:var\(--app\)[;}]/.test(css));
  check('消息气泡与输入框保持实色', /\.bubble\{[^}]*background:var\(--card\)[;}]/.test(css) && /\.composer-shell\{[^}]*background:var\(--composer\)[;}]/.test(css));
  // 输入框必须是正常流里的 flex 子项，而不是绝对定位浮层：
  // 浮层方案下长对话会滑到输入框底下，主体内容下边界压不住。
  check('输入框在正常流内（不再绝对浮层）', /\.composer-dock\{[^}]*position:relative/.test(css) && /\.composer-dock\{[^}]*flex:0 0 auto/.test(css));
  check('聊天区不再为浮层留 120px 底部 padding', /\.chat-scroll\{[^}]*padding:76px 24px 8px/.test(css));

  console.log('4.5) roster 数据契约（时间与等待）');
  check('rosterMember 透传 state_since', data.includes('state_since:'));
  check('rosterMember 透传 last_event_age_s', data.includes('last_event_age_s:'));
  check('aggregateMembers 保留 members 原始数组', /members:\s*members\.map/.test(data));
  // 状态枚举唯一权威是 StatusAgent.state 五值；'working' 是已废弃别名，
  // 残留在 omb.js 会造成「急停按钮不亮 / 呼吸动画不跑」这类静默功能损坏。
  check('omb-data.js 无 working 别名残留', !/['"]working['"]/.test(data));
  check('omb.js 无 working 别名残留', !/['"]working['"]/.test(js));
  check('omb.js 定义 STATE_META 五态', js.includes('STATE_META') && /busy:\s*\{/.test(js) && /failed:\s*\{/.test(js));
  check('omb.js 定义 relTime', js.includes('function relTime'));
  check('relTime 支持 刚刚/m/h/d 四档', js.includes("'刚刚'") && js.includes("'m'") && js.includes("'h'") && js.includes("'d'"));
  console.log('4.6) 设置页说明文字（T3 借鉴）');
  check('默认终端有说明文字', html.includes('id="terminalHint"') && html.includes('aria-describedby="terminalHint"'));
  check('群主开关有说明文字', html.includes('id="quorumEnabledHint"') && html.includes('aria-describedby="quorumEnabledHint"'));
  check('模型有说明文字', html.includes('id="quorumModelHint"') && html.includes('aria-describedby="quorumModelHint"'));
  check('皮肤有说明文字', html.includes('id="skinHint"') && html.includes('aria-describedby="skinHint"'));
  check('设置样式有 settings-hint', css.includes('.settings-hint'));
  check('F21 终端只列已安装项', js.indexOf('terminals || []).filter((t) => t && t.installed !== false)') >= 0);
  let lifecycleSrc = '';
  try { lifecycleSrc = readFileSync(join(ROOT, 'src', 'agent-lifecycle.ts'), 'utf8'); } catch (err) { console.log('  FAIL read src/agent-lifecycle.ts: ' + err.message); failures++; }
  check('F26 注册 Agent 自动装 MCP（同 token 复用 / 过期 token 刷新）',
    src.includes('registerAgent(') &&
    lifecycleSrc.includes('installMcp({ target, agent, hubUrl })') &&
    lifecycleSrc.includes("isMcpInstalled(target, 'desktop', agent.id)") &&
    lifecycleSrc.includes("mcpEntryMatchesToken(target, 'desktop', agent.id, agent.token)") &&
    js.includes('m.reused') && js.includes('m.refreshed'));
  check('roster 行使用 row-meta 槽位', js.includes("'row-meta'"));
  check('roster 行渲染等待徽标', js.includes("'row-badge'") && js.includes('waiting_on_you'));
  // 等待的文字徽标与「待你回复」语义重叠，已合并：由 badge 单独承担，避免同一行说两遍。
  check('等你状态合并进待你回复徽标', js.includes('waitingByBadge') && !css.includes('st-waiting'));
  // dataset.kind 在源码里并不含 'data-kind' 字面量，写属性才与断言一致；同时钉住取值 wait，
  // 否则任何一处无关的 data-kind 都能让断言假绿。
  check('等待徽标带 data-kind="wait"', /data-kind['"]\s*,\s*['"]wait['"]/.test(js));
  check('聚合行有展开箭头', js.includes('row-chevron'));
  check('聚合行可展开成员', js.includes('roster-submember'));
  // Number(null)===0 会让「无时间戳」显示成「刚刚」；空值必须先返回空串。
  check('relTime 对 null 返回空串（不谎报刚刚）', /function relTime\([^)]*\)\s*\{[\s\S]{0,220}== null[\s\S]{0,220}return ''/.test(js));
  console.log('4.7) bug 修复回归');
  check('peer 抽屉用 threadId 拉真实线程', /openDrawer[\s\S]{0,600}shell\.getThread\(m\.threadId\)/.test(js));
  check('子成员查找遍历聚合 members', /rosterCache\.find\([\s\S]{0,200}flatMap\(a => Array\.isArray\(a\.members\)/.test(js));
  check('群聊频道 SSE 事件主动重载', /followed === null && window\.__ombData\.loadMessages[\s\S]{0,300}loadMessages\(\)/.test(js));
  check('消息 bridge 失败不用空数组覆盖', !js.includes("else if (window.shell) { renderMessages([]); }") && js.includes("function showThreadLoadError") && js.includes("if (cached) renderMessages(cached);"));
  check('数据错误提示可访问且按来源恢复后清除', js.includes("dataErrorEl.setAttribute") && js.includes("dataErrorEl.dataset.kind = 'error'") && js.includes("if (source && dataErrorSource !== source) return;"));

  console.log('4.8) 安全 Markdown 与 @Agent 提及');
  let md = '';
  try { md = readFileSync(join(WEB, 'omb-markdown.js'), 'utf8'); } catch { /* 模块缺失 */ }
  // XSS 安全：内容路径不得出现 innerHTML/outerHTML/insertAdjacentHTML
  check('markdown 模块存在', md.length > 0);
  check('markdown 无 innerHTML 注入', !/innerHTML|outerHTML|insertAdjacentHTML/.test(md));
  check('markdown 用 textContent 建节点', md.includes('textContent'));
  check('markdown 只是 http(s) 放行', md.includes('ALLOWED_LINK') && /\^https\?:\\\/\\\//.test(md));
  check('代码块有复制按钮并走壳桥', md.includes('md-copy') && /function copyText\(text\)[\s\S]{0,400}s\.copyText\(text\)/.test(md));
  check('外链走 openExternal', md.includes('openExternal'));
  // 真实接线：气泡与抽屉都调用渲染器
  check('气泡接入 markdown 渲染', /m\.type === 'bubble' && window\.OmbMarkdown[\s\S]{0,60}render\(b, m\.text\)/.test(js));
  check('抽屉接入 markdown 渲染', /OmbMarkdown\.render\(msg, line\.text\)/.test(js));
  check('用户气泡保持纯文本', /else b\.textContent = String/.test(js));
  check('omb.html 引入 markdown 模块且在 omb.js 之前', html.indexOf('omb-markdown.js') > 0 && html.indexOf('omb-markdown.js') < html.indexOf('src="omb.js"'));
  // @ 提及
  check('提及菜单容器存在', html.includes('id="mentionMenu"') && html.includes('aria-controls="mentionMenu"'));
  check('提及按 isComposing 守卫', /if \(e\.isComposing\) return;/.test(js));
  check('提及候选来自 rosterCache', /function mentionCandidates\(query\)[\s\S]{0,400}rosterCache/.test(js));
  check('提及候选按已输入内容过滤', /const query = input\.value\.slice\(at \+ 1, caret\)[\s\S]{0,120}mentionCandidates\(query\)/.test(js));
  check('光标横移会关闭提及菜单', /ArrowLeft[\s\S]{0,200}closeMention\(\)/.test(js));
  check('提及只认行首/空格后的 @', /function mentionStart\(input\)[\s\S]{0,420}lastIndexOf\('@'\)/.test(js));
  check('提及支持上下键/回车/Tab/Esc', /ArrowDown[\s\S]{0,400}ArrowUp[\s\S]{0,600}Escape/.test(js));
  check('提及插入后恢复光标', /setSelectionRange\(pos, pos\)/.test(js));
  check('提及菜单样式存在', css.includes('.mention-menu') && css.includes('.mention-item.active'));

  console.log('4.9) F2/F3 扫描与添加 Agent');
  check('候选列表支持 candidates', js.indexOf('hosts.candidates') >= 0);
  check('未添加候选渲染添加按钮', js.indexOf("'p-add', '添加'") >= 0);
  check('添加走壳桥 addAgent', js.indexOf('s.addAgent(spec)') >= 0);
  check('已注册标记为已添加', js.indexOf("'已添加'") >= 0);
  console.log('4.10) F4/F5 布局切换与图标');
  check('布局切换按钮存在', html.indexOf('probeLayout') >= 0);
  check('probeList 带 data-layout', html.indexOf('data-layout="list"') >= 0);
  check('布局偏好持久化', js.indexOf('quorum.omb.probeLayout') >= 0);
  check('图标库存在且为内联 SVG', js.indexOf('ICON_PATHS') >= 0 && js.indexOf('createElementNS') >= 0);
  check('合理图标名已引用', ['wrench','search','copy','externalLink','viewColumns'].every((n) => js.indexOf(n) >= 0));
  check('设置齿轮已换成 wrench 图标', js.indexOf("icon('wrench'") >= 0);
  check('网格布局样式存在', css.indexOf('data-layout="grid"') >= 0);
  console.log('4.11) F7/F10 首页精简与左下入口');
  check('未注册 Agent 不进主页 roster', js.indexOf('unregistered === true') >= 0);
  check('左下只保留单一设置入口', html.indexOf('btnTerminals') < 0 && html.indexOf('id=\"btnSettings\"') >= 0);
  check('设置入口文案为设置', html.indexOf('>设置<') >= 0);
  console.log('4.12) F11 运行限制设置');
  check('限制分区存在', html.indexOf('saveLimits') >= 0 && html.indexOf('limitHops') >= 0);
  check('限制项带 aria-describedby', html.indexOf('aria-describedby="limitHopsHint"') >= 0);
  check('保存走壳桥 setLimits', js.indexOf('sh.setLimits(patch)') >= 0);
  check('限制项回填自 getConfig', js.indexOf('__ombFillLimits') >= 0);
  check('后端 PATCH 支持 limits', src.indexOf('body.limits !== undefined') >= 0);
  console.log('4.13) F1 历史数据清理');
  check('数据维护分区存在', html.indexOf('purgeRun') >= 0 && html.indexOf('purgeMessages') >= 0);
  check('清理范围三项可选', ['purgeMessages','purgeThreads','purgeEvents'].every((id) => html.indexOf(id) >= 0));
  check('清理走壳桥 purgeHistory', js.indexOf('sh.purgeHistory(scope)') >= 0);
  check('后端提供 purge 端点且不动 Agent', src.indexOf('maintenance/purge') >= 0 && src.indexOf('deleteThread') >= 0);
  console.log('4.14) F8 首次安装引导');
  check('引导容器存在', html.indexOf('onboardView') >= 0);
  check('引导三步字段存在', ['obBaseUrl','obApiKey','obModel','obTerminals','obQuorum'].every((id) => html.indexOf(id) >= 0));
  check('引导为全屏向导（tab + 上一步）', html.indexOf('onboard-tab') >= 0 && html.indexOf('obBack') >= 0 && html.indexOf('obScan') >= 0);
  // 日期分隔条必须按消息 createdAt 本地化，不能再硬编码 Today + 当前时间。
  let ombData = '';
  try { ombData = readFileSync(join(ROOT, 'web', 'omb-data.js'), 'utf8'); } catch { /* 文件缺失 */ }
  check('消息日期按 createdAt 本地化分组', ombData.includes('function dayLabel')
    && ombData.includes("return '今天'") && ombData.includes("return '昨天'")
    && !/text:\s*'Today '/.test(ombData));
  check('引导扫描用作用域内的 sh，且扫描按钮有监听', js.includes('fetchRegisteredIds(sh)')
    && /\$\('#obScan'\)[\s\S]{0,80}addEventListener\('click'/.test(js));
  check('F8 设置页无冗余按钮且支持 Esc 关闭', html.indexOf('settingsClose') < 0 && html.indexOf('settingsRerunOnboard') < 0 && js.indexOf("if (e.key === 'Escape' && !$('#settingsView').hidden) hideSettings()") >= 0 && js.indexOf('Escape') >= 0);
  check('F16 模型自动检测接线', js.indexOf('fetchUpstreamModels') >= 0 && js.indexOf('__ombDetectModels') >= 0);
  check('F17 未安装候选折叠为支持的 Agent', js.indexOf('支持的 Agent') >= 0 && js.indexOf('probe-fold') >= 0);
  check('F18 皮肤跟随系统', html.indexOf('value="auto"') >= 0 && js.indexOf('prefers-color-scheme') >= 0);
  check('F20 设置页卡片化两列布局', css.indexOf('.settings-sections') >= 0 && html.indexOf('class="settings-sections"') >= 0);
  check('F19 跳过引导后侧栏无预置 Agent', js.indexOf('addedAgents') >= 0 && js.indexOf('readAddedAgents') >= 0 && js.indexOf('writeAddedAgents([])') >= 0);
  check('完成后写向本地标记', js.indexOf('quorum.omb.onboarded') >= 0);
  check('完成走壳桥保存凭据与终端', js.indexOf('sh.saveQuorumModel') >= 0 && js.indexOf('sh.setDefaultTerminal') >= 0);
  check('引导样式存在', css.indexOf('.onboard-card') >= 0);
  console.log('5) sidebar linkage (phase 3)');
  check('omb.js routes selection', js.includes('selectedKind') && js.includes('showAgentNative'));
  check('adapter has thread loading', data.includes('loadThreads') && data.includes('loadThreadMessages'));
  check('adapter has native routing', data.includes('openAgentNative'));
  check('routing covers terminal/web/desktop/detail', data.includes("'terminal'") && data.includes("'web'") && data.includes("'desktop'") && data.includes("'detail'"));
  check('CLI runtimes route to default terminal', data.includes('CLI_RUNTIMES') && data.includes('defaultTerminalId'));
  check('terminal bridge via openTerminalPane', data.includes('openTerminalPane'));
  check('desktop check handles Record shape (desktoppane:apps returns object)', data.includes('hasOwnProperty.call(apps, agent.id)'));
  check('desktop checked before web', data.indexOf("'desktop'") < data.indexOf("openWebPane"));
  check('built-in xterm/pty removed', !js.includes('ptyTerm') && !js.includes('openPty') && !html.includes('xterm'));
  check('terminal slot container present', html.includes('id="terminalPaneSlot"'));
  check('native view containers', ['agentNativeView','webPaneSlot','desktopPaneSlot','terminalPaneSlot','nativeDetail'].every((id) => html.includes('id="' + id + '"')));
  check('css has native view styles', css.includes('.agent-native') && css.includes('.native-bar'));
  console.log('6) thread selection follow');
  check('follow state declared', js.includes('currentThreadId') && js.includes('threadLoadToken'));
  check('thread follow functions', js.includes('function showThread') && js.includes('function showGroup'));
  check('thread row selected class', js.includes('thread-row') && js.includes('classList.toggle'));
  check('event-driven refresh on followed thread', js.includes('__ombData.loadThreadMessages(followed)') || js.includes('loadThreadMessages(followed)'));
  check('thread chip in markup and css', html.includes('id="threadChip"') && css.includes('.thread-chip'));
  check('chip closes back to group', js.includes('#threadChipClose'));

  console.log('7) T2 品牌与活体 HUD');
  check('品牌渲染模块存在', existsSync(join(WEB, 'omb-brand.js')));
  check('品牌素材齐全', ['claude.png','deepseek.png','chatgpt.png','opencode.png','opencode-dark.png','pi.png','quorum-logo-256.png'].every(f => existsSync(join(WEB,'assets',f))));
  check('HUD 展开 40px / Rail 52px', css.includes('--hud-size:40px') && css.includes('--hud-size:52px'));
  let brand = '';
  try { brand = readFileSync(join(WEB, 'omb-brand.js'), 'utf8'); } catch { /* 模块不存在 */ }
  check('Bot 动态 import 且带 dispose', brand.includes("import('./vendor/bots/index.js')") && js.includes('disposeHudBots') && js.includes('disposeAllHudBots') && brand.includes('disposeAllBots'));
  check('Bot 滚出视口保留 observer 订阅（滚回可重挂）', brand.includes('releaseBot(n, false)'));
  let hostSrc = '';
  try { hostSrc = readFileSync(join(ROOT, 'src', 'host-discovery.ts'), 'utf8'); } catch { /* x */ }
  check('探测含 qoder/DSH/codex 桌面应用', ['qoder','dsh-desktop','codex-desktop'].every((id) => hostSrc.indexOf(id) >= 0));
  // 台前调度：检测开关存在、开启时跳过「目标窗口位置纠偏」、壳自身几何仍跟随。
  let deskPane = '';
  try { deskPane = readFileSync(join(ROOT,'shell','src','main','desktop-pane.ts'), 'utf8'); } catch { /* 文件不存在 */ }
  check('台前调度开启时不再强行拉回窗口', deskPane.includes('readStageManager')
    && deskPane.includes("GloballyEnabled")
    && /if \(this\.stageManager\) return;/.test(deskPane)
    && deskPane.includes('壳自身几何变化必须跟随'));
  // 主进程同步 execFileSync 一旦卡住会冻住所有 IPC；必须走异步 + 在途复用。
  // 状态服务：Go 端口被占会静默回落，壳必须采纳日志/health 里的 listen。
  let statusSrc = '';
  try { statusSrc = readFileSync(join(ROOT,'shell','src','main','status-client.ts'), 'utf8'); } catch { /* 缺失 */ }
  check('状态服务采纳 Go 回落的真实端口', statusSrc.includes('listen=127') && statusSrc.includes('this.port = Number(m[1])'));
  check('终端进程名以 catalog 为准（WarpOss/iTerm2 不再推导错）', deskPane.includes("processNames: ['Warp', 'warp-oss']")
    && deskPane.includes("processNames: ['iTerm2']"));
  check('多显示器增删与排列变化都会重算外窗位置', deskPane.includes("screen.on('display-metrics-changed'")
    && deskPane.includes("screen.on('display-added'") && deskPane.includes("screen.on('display-removed'")
    && deskPane.includes("content.x + rect.x"));
  check('台前调度探测不阻塞主进程', deskPane.includes('execFileAsync')
    && !/execFileSync\s*\(/.test(deskPane)
    && /refreshStageManager/.test(deskPane)
    && /if \(this\.stageProbe\) return this\.stageProbe;/.test(deskPane));
  check('探测仅在有证据时标 installed', hostSrc.indexOf('installed:') >= 0 && hostSrc.indexOf('existsSync') >= 0);
  check('原厂 logo 与消息头像接入', js.includes('renderBrand') && js.includes('speaker-avatar'));
  // 群主专属分层动画（六人会诊）：素材 / 绘制器 / 分流 / CSS 降级四处都要在。
  check('群主分层素材齐全', ['01_peach_circle.png','02_yellow_square.png','03_green_triangle.png','04_blue_cloud.png','05_flower_petal.png','06_gray_diamond.png','mark-256.png']
    .every(f => existsSync(join(WEB,'assets','quorum',f))));
  // 与周围的品牌/宿主读取一致：文件缺失只记一条 FAIL，不中断整轮 smoke。
  let qmark = '', botIndex = '', art = '';
  try { qmark = readFileSync(join(WEB,'vendor','bots','quorum-mark.js'), 'utf8'); } catch { check('读取 quorum-mark.js', false); }
  try { botIndex = readFileSync(join(WEB,'vendor','bots','index.js'), 'utf8'); } catch { check('读取 bots/index.js', false); }
  try { art = readFileSync(join(WEB,'vendor','bots','agent-artwork.js'), 'utf8'); } catch { check('读取 agent-artwork.js', false); }
  check('群主绘制器导出且接口同构', botIndex.includes('createQuorumMark') && qmark.includes('onNoArtwork') && qmark.includes('dispose()'));
  check('群主不再借 pi 的 bot', art.includes("'quorum': 'quorum'") && !art.includes("'quorum': 'pi'"));
  check('mountBot 对 quorum 走专属绘制器', brand.includes("key === 'quorum' && typeof bots.createQuorumMark"));
  // 断言要落到新动画真正所在的 HUD 选择器与其降级规则上（.hud * 在 reduced-motion 下关动画）。
  check('idle 呼吸 CSS + reduced-motion 降级', css.includes('q-idle-breathe')
    && css.includes('.hud-logo[data-bot-source="quorum"][data-bot-state="idle"] img')
    && css.includes('animation:none!important;transition:none!important'));

  console.log('8) T5 设置视图与顶栏真操作');
  check('设置视图容器', html.includes('id="settingsView"') && html.includes('id="terminalList"'));
  // 首次引导层是 z-index:40 的全屏覆盖层，进设置页必须先收起，否则会吃掉「添加」等点击。
  // 「已添加」必须查 Hub 真实注册表，且同时按 id 与 runtime 匹配
  // （候选是运行时名 claude，注册的是实例 id claude-main）。
  check('已添加状态按真实注册表 + runtime 判定', js.includes('async function fetchRegisteredIds')
    && js.includes('ids.add(a.runtime)') && js.includes("typeof s.snapshot === 'function'")
    && !js.includes('const registered = new Set((rosterCache || [])'));
  check('进设置页会收起首次引导层', /const onboard = \$\('#onboardView'\);[\s\S]{0,220}onboard\.hidden = true/.test(js)
    && js.includes("writePref('quorum.omb.onboarded', '1')"));
  // 恢复出厂：按钮 / 保留 Agent 开关 / 二次确认 / 走壳桥四处都要在。
  check('恢复出厂设置入口与确认流程', html.includes('id="factoryResetRun"')
    && html.includes('id="factoryKeepAgents"') && html.includes('id="factoryResetStatus"')
    && js.includes('factoryReset({ keepAgents })') && js.includes('window.confirm('));
  check('终端单选与探测清单', html.includes('id="probeList"') && html.includes('id="rescanHosts"'));
  check('默认终端持久化走 patchConfig', js.includes('patchConfig({ shell: { defaultTerminal'));
  check('急停按钮与巡检接线', html.includes('id="btnStop"') && js.includes('emergencyStop') && js.includes('quorumReview'));
  check('模型名来自 getConfig', js.includes('refreshModelLabel') && js.includes('cfg.quorum.model'));
  check('审批卡真实提交 replyThread', js.includes('replyThread') && js.includes('isComposing'));

  console.log('9) T7 检阅修复回归');
  // P0-1：三处头像容器必须裁切 + 约束 img
  for (const sel of ['.speaker-avatar', '.member-face', '.quorum-mark']) {
    const esc = sel.replace('.', '\\.');
    const hasClip = new RegExp(esc + '\\{[^}]*overflow\\s*:\\s*hidden').test(css);
    const hasImg = new RegExp(esc + ' img\\{[^}]*width\\s*:\\s*100%').test(css);
    check(sel + ' 有 overflow:hidden', hasClip);
    check(sel + ' img 受容器约束', hasImg);
  }
  // P0-2：renderFaces 不得销毁 HUD Bot
  const facesAt = js.indexOf('function renderFaces');
  const facesBlock = facesAt >= 0 ? js.slice(facesAt, facesAt + 400) : '';
  const callsDispose = facesBlock.split('\n').some((line) => !line.trim().startsWith('//') && line.includes('disposeAllHudBots()'));
  check('renderFaces 不再 disposeAllHudBots', facesBlock.length > 0 && !callsDispose);
  // P0-3：observer 判重 + release 退订
  check('observer 回调判重 botMarks.has', brand.includes('botMarks.has(n)'));
  check('releaseBot 支持 unobserve', brand.includes('botObserver.unobserve') && brand.includes('unobserve) {'));
  // P0-4：接口契约
  check('群主开关走 setQuorumConfig', js.includes('setQuorumConfig({ enabled: qEnabled.checked })'));
  check('模型按 current 结构读取', js.includes('res.current') && !js.includes('(models || []).forEach'));
  check('模型下拉走自动检测（不预置静态大列表）', js.includes('fetchUpstreamModels') && !js.includes('res.options'));
  check('模型清单由后端 PI_PROVIDERS 提供', readFileSync(join(ROOT, 'src', 'http.ts'), 'utf8').includes('PI_PROVIDERS.map'));
  // P1-5：视图切换
  check('showConsultation 先 hideSettings', /function showConsultation\(\)[\s\S]{0,200}hideSettings\(\)/.test(js));
  check('showAgentNative 先 hideSettings', /async function showAgentNative[\s\S]{0,200}hideSettings\(\)/.test(js));
  check('btnModel 打开设置页', /btnModel'\)\.addEventListener[\s\S]{0,300}showSettings\(\)/.test(js));
  // P1-6：真实群聊
  check('loadMessages 读 groupMessages', data.includes('snap.groupMessages'));
  // P1-7：壳内视觉与探测
  check('壳内隐藏手画交通灯 + 拖拽区', css.includes('data-shell') && css.includes('-webkit-app-region:drag'));
  let hostDisc = '', paneTs = '';
  try { hostDisc = readFileSync(join(ROOT, 'src', 'host-discovery.ts'), 'utf8'); } catch { /* ignore */ }
  try { paneTs = readFileSync(join(ROOT, 'shell', 'src', 'main', 'desktop-pane.ts'), 'utf8'); } catch { /* ignore */ }
  check('appDirs 含系统 Utilities', hostDisc.includes('/System/Applications/Utilities'));
  check('resolveTerminal 含系统 Utilities', paneTs.includes('/System/Applications/Utilities'));

  console.log('10) T4 模型凭据与偏好持久化');
  // 凭据行：id 必须钉住，否则 aria-describedby 的说明与控件会静默脱钩。
  for (const id of ['quorumBaseUrl', 'quorumApiKey', 'quorumSaveModel', 'quorumModelStatus']) {
    check('HTML 含 #' + id, new RegExp('id="' + id + '"').test(html));
  }
  check('BaseURL 为文本输入', /<input[^>]*id="quorumBaseUrl"[^>]*type="text"/.test(html));
  check('API Key 为密码输入（不回显明文）', /<input[^>]*id="quorumApiKey"[^>]*type="password"/.test(html));
  // aria-describedby 必须挂在控件本身：挂在 <label> 上读屏器读不到该控件的说明。
  const pairOf = (ctrl, hint) => {
    const m = html.match(new RegExp('<input[^>]*id="' + ctrl + '"[^>]*>'));
    return Boolean(m) && m[0].includes('aria-describedby="' + hint + '"');
  };
  check('BaseURL 控件带 aria-describedby', pairOf('quorumBaseUrl', 'quorumBaseUrlHint'));
  check('API Key 控件带 aria-describedby', pairOf('quorumApiKey', 'quorumApiKeyHint'));
  check('BaseURL 说明文字存在', html.includes('id="quorumBaseUrlHint"'));
  check('API Key 说明文字存在', html.includes('id="quorumApiKeyHint"'));
  const saveTag = (html.match(/<button[^>]*id="quorumSaveModel"[^>]*>/) || [''])[0];
  check('保存按钮带 aria-describedby', saveTag.includes('aria-describedby="quorumSaveModelHint"'));
  check('保存按钮文案为「保存凭据」', /id="quorumSaveModel"[^>]*>保存凭据</.test(html));
  check('说明文字不是挂在 label 上', !/<label[^>]*aria-describedby/.test(html));
  check('凭据行有单句中文说明（settings-hint）', ['quorumBaseUrlHint','quorumApiKeyHint','quorumSaveModelHint']
    .every((id) => new RegExp('class="settings-hint" id="' + id + '"').test(html)));

  // 保存路径：必须真的调 saveQuorumModel，并把三个字段一起提交。
  check('保存走 shell.saveQuorumModel', js.includes('saveQuorumModel({ baseUrl, apiKey: typedKey, model })'));
  check('保存按钮已接线', /#quorumSaveModel'\)[\s\S]{0,120}saveQuorumCredentials/.test(js));
  check('成功反馈写到 status 节点', js.includes("const status = $('#quorumModelStatus')") && js.includes("say('已保存："));
  check('失败展示后端错误', /catch[\s\S]{0,120}say\('保存失败：'/.test(js));
  check('保存后刷新 #btnModel', /async function saveQuorumCredentials[\s\S]{0,2000}refreshModelLabel\(\)/.test(js));
  check('保存后刷新 apiKeyMask（走 refreshSettings）', /async function saveQuorumCredentials[\s\S]{0,2000}await refreshSettings\(\)/.test(js));
  // 空 Key：明文只存在后端，前端只有掩码，所以沿用分支不能再打 saveQuorumModel（会被判 Key 不能为空）。
  check('留空 Key 走沿用分支（不发整包）', js.includes('stored.apiKeyMask') && js.includes('if (!typedKey && storedKey)'));
  check('API Key 永不写入 value（只写 placeholder 掩码）', /keyEl\.placeholder = current\.apiKeyMask \|\| '输入 API Key'/.test(js));
  check('BaseURL 自动回填 current.baseUrl', /baseEl\.value = current\.baseUrl/.test(js));

  // 偏好持久化：三个键名 + try/catch 包裹 + 宽度钳制。
  for (const key of ['quorum.omb.skin', 'quorum.omb.sidebarState', 'quorum.omb.sidebarWidth']) {
    check('localStorage 键 ' + key, js.includes("'" + key + "'"));
  }
  check('偏好读写包在 try/catch 中', /function readPref\([^)]*\)\s*\{\s*try\s*\{/.test(js) && /function writePref\([^)]*\)\s*\{\s*try\s*\{/.test(js));
  check('宽度钳制 200..420', /SIDEBAR_W_MIN = 200/.test(js) && /SIDEBAR_W_MAX = 420/.test(js) && /Math\.max\(SIDEBAR_W_MIN, Math\.min\(SIDEBAR_W_MAX/.test(js));
  check('非数字宽度回落到默认值', /clampSidebarWidth[\s\S]{0,200}Number\.isFinite[\s\S]{0,80}SIDEBAR_W_DEFAULT/.test(js));
  check('拖拽结束才落盘宽度', /addEventListener\('mouseup'[\s\S]{0,200}PREF_KEYS\.sidebarWidth/.test(js));
  check('折叠态变更即持久化', /applySidebarState\(next\)[\s\S]{0,120}PREF_KEYS\.sidebarState/.test(js));
  check('reduced-motion 关掉侧栏过渡与平滑滚动', css.includes('.sidebar{transition:none}')
    && css.includes('.chat-scroll{scroll-behavior:auto}'));
  check('切皮肤即持久化（存原始偏好，不固化 auto）', /applySkin\(skinSel\.value\);/.test(js)
    && /writePref\(PREF_KEYS\.skin, skinSel\.value\)/.test(js)
    && !/writePref\(PREF_KEYS\.skin, applySkin\(/.test(js));
  // 恢复必须在首次 renderRoster 之前：晚一步就会先闪一帧默认皮肤/宽度。
  const bootAt = js.indexOf('async function boot');
  const bootBody = bootAt >= 0 ? js.slice(bootAt, bootAt + 600) : '';
  check('boot() 首次渲染前恢复偏好', /restorePrefs\(\)[\s\S]{0,200}await renderRoster/.test(bootBody));

  // 皮肤说明文案：不再声称「仅本次会话」——T4 起切换会自动记住。
  check('皮肤说明不再写「仅本次会话」', !html.includes('仅本次会话'));
  check('皮肤说明改为自动记住', html.includes('切换立即生效并自动记住'));

  console.log('11) F12/F13 输入框与附加菜单');
  check('F12 composer 输入框带 .composer-input', /<textarea[^>]*id="composerInput"[^>]*class="composer-input"|<textarea[^>]*class="[^"]*composer-input[^"]*"[^>]*id="composerInput"/.test(html));
  check('F12 鼠标 focus-within 不再加高亮环', /\.composer-shell:focus-within\{[^}]*box-shadow:var\(--shadow-composer\)/.test(css));
  check('F12 键盘焦点由 :has + data-focus-modality="key" 画 2px 环', /html\[data-focus-modality="key"\] \.composer-shell:has\(\.composer-input:focus-visible\)\{[^}]*box-shadow:0 0 0 2px var\(--accent-text\)/.test(css));
  check('F12 鼠标焦点收敛为无环（pointer 只留基础阴影）', /html\[data-focus-modality="pointer"\] \.composer-shell:has\(\.composer-input:focus-visible\)\{box-shadow:var\(--shadow-composer\)\}/.test(css));
  check('F12 输入方式在 bind() 里接线（mousedown=pointer / keydown=key）', /function bindFocusModality\(\)[\s\S]{0,400}addEventListener\('mousedown'[\s\S]{0,200}paint\('pointer'\)[\s\S]{0,300}addEventListener\('keydown'[\s\S]{0,120}paint\('key'\)/.test(js) && /bindFocusModality\(\);\s*bindPlusMenu\(\);/.test(js));
  check('F12 不再把 composer 塞进旧的高亮 box-shadow 组合选择器', !/\.composer-shell textarea:focus-visible[^{]*\{[^}]*box-shadow:0 0 0 2px var\(--accent\)/.test(css));
  check('F12 强制颜色模式保留 outline 兜底', /@media \(forced-colors: active\)[\s\S]{0,160}\.composer-shell textarea:focus-visible\{[^}]*outline:2px solid Highlight/.test(css));
  check('F12 不支持 :has 时退回 textarea 自身细环', /@supports not selector\(:has\(\*\)\)\{\.composer-shell textarea:focus-visible\{[^}]*box-shadow/.test(css));
  check('F13 #btnPlus 有 aria 菜单关联', /id="btnPlus"[^>]*aria-haspopup="menu"[^>]*aria-expanded="false"[^>]*aria-controls="plusMenu"/.test(html) && /id="plusMenu"[^>]*role="menu"/.test(html));
  check('F13 bindPlusMenu 有真实 click handler 并切换 aria-expanded', /#btnPlus'\), menu = \$\('#plusMenu'\)[\s\S]{0,400}btn\.addEventListener\('click'[\s\S]{0,400}setAttribute\('aria-expanded'/.test(js));
  check('F13 附加菜单在 bind() 中调用（不是只有定义）', /function bind\(\)[\s\S]*?\n    bindPlusMenu\(\);/.test(js) && (js.match(/bindPlusMenu\(\);/g) || []).length === 1);
  check('F13 附加菜单含 @/代码块/清单三个动作', ['data-insert="mention"','data-insert="code"','data-insert="checklist"'].every((s) => html.includes(s)));
  const plusInsertBody = js.slice(js.indexOf('function insertPlusTemplate'), js.indexOf('function bindPlusMenu'));
  check('F13 三个模板定义齐全', /mention:\s*'@'/.test(plusInsertBody) && /code:\s*String\.fromCharCode\(96,96,96,10\)/.test(plusInsertBody) && /checklist:\s*'- \[ \] 待办 1'/.test(plusInsertBody));
  check('F13 插入后聚焦 textarea 并校正光标', /input\.value = before \+ text \+ after[\s\S]{0,200}input\.focus\(\)[\s\S]{0,200}setSelectionRange\(caret, caret\)/.test(plusInsertBody));
  check('F13 插入后补发 input 事件（@ 模板才唤起提及菜单）', /setSelectionRange\(caret, caret\)[\s\S]{0,300}dispatchEvent\(new Event\('input', \{ bubbles: true \}\)\)/.test(plusInsertBody));
  check('F13 菜单支持 Esc 关闭并把焦点还给按钮', /function closePlusMenu\(restoreFocus\)[\s\S]{0,260}if \(restoreFocus\) btn\.focus\(\)/.test(js) && /e\.key === 'Escape'[^\n]*closePlusMenu\(true\)/.test(js));
  check('F12 只有 Tab 才切回键盘焦点（点完接着打字不炸出高亮）', /addEventListener\('keydown', \(e\) => \{ if \(e\.key === 'Tab'\) paint\('key'\); \}, true\)/.test(js));
  await behaviorTests({js, data});
  console.log(failures === 0 ? '\nomb-smoke: 全部通过' : '\nomb-smoke: ' + failures + ' 项失败');
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((err) => { console.error(err); process.exit(1); });
