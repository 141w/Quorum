/**
 * OMB 会诊页壳内真机验收：与 shell/src/main/index.ts 同一套 HubClient + registerIpc
 * （IPC 面完全一致），加载 web/omb.html，验证真实 Hub 数据渲染与交互，输出截图与结论。
 * 运行：SHELL_ACCEPT_OUT=/tmp/omb-accept electron shell/scripts/omb-accept.cjs
 */
const { app, BrowserWindow } = require('electron');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { HubClient } = require(join(__dirname, '..', 'dist-electron', 'main', 'hub-client.js'));
const { registerIpc } = require(join(__dirname, '..', 'dist-electron', 'main', 'ipc.js'));
const { DesktopPaneHost } = require(join(__dirname, '..', 'dist-electron', 'main', 'desktop-pane.js'));
const { StatusClient } = require(join(__dirname, '..', 'dist-electron', 'main', 'status-client.js'));

const OUT = process.env.SHELL_ACCEPT_OUT || '/tmp/omb-accept';
let failures = 0;
function check(name, cond, extra) {
  const ok = !!cond;
  console.log((ok ? '  PASS ' : '  FAIL ') + name);
  if (!ok) { failures++; if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).slice(0, 400)); }
}

app.whenReady().then(async () => {
  mkdirSync(OUT, { recursive: true });

  // 与壳一致：HubClient + 完整 registerIpc（面板类 getter 返回 null，omb 页不使用）
  const hub = new HubClient({ onEvent: () => {}, onStatus: () => {} });
  hub.start();
  await new Promise((r) => setTimeout(r, 1500));
  // 桌面 pane 的注册推迟到窗口创建后（DesktopPaneHost 需要 win）

  const preload = join(__dirname, '..', 'dist-electron', 'preload', 'index.js');
  const win = new BrowserWindow({
    width: 1440, height: 900, show: false,
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // 状态服务与桌面 pane 都用真实实现（与 index.ts 同一套）
  let status = null;
  try {
    status = new StatusClient({
      onEvent: (ev) => { try { if (!win.isDestroyed()) win.webContents.send('status:event', ev); } catch { /* ignore */ } },
      onState: (st) => { try { if (!win.isDestroyed()) win.webContents.send('status:state', st); } catch { /* ignore */ } },
      getToken: () => hub.getToken(),
    });
    status.start();
  } catch (err) { console.log('   [diag] 状态服务不可用: ' + String((err && err.message) || err)); }
  const desktopPane = new DesktopPaneHost(win, (channel, payload) => {
    try { if (!win.isDestroyed()) win.webContents.send(channel, payload); } catch { /* ignore */ }
  });
  registerIpc(hub, () => null, () => desktopPane, () => status);
  const consoleErrors = [];
  const allConsole = [];
  win.webContents.on('console-message', (_e, level, message) => { allConsole.push('[' + level + '] ' + message); if (level >= 2) consoleErrors.push(message); });
  win.webContents.on('did-fail-load', (_e, code, desc, url) => consoleErrors.push('did-fail-load ' + code + ' ' + desc + ' ' + url));
  process.on('exit', () => { try { writeFileSync(join(OUT, 'console.log'), allConsole.join(String.fromCharCode(10))); } catch { /* ignore */ } });

  await win.loadFile(join(__dirname, '..', '..', 'web', 'omb.html'));
  await win.webContents.executeJavaScript("window.__pageErrors = []; window.addEventListener('error', (e) => { window.__pageErrors.push(String(e.message)); }); window.addEventListener('unhandledrejection', (e) => { window.__pageErrors.push('unhandledrejection: ' + String((e.reason && e.reason.message) || e.reason)); });", true);
  const deadline0 = Date.now() + 25000;
  while (Date.now() < deadline0) {
    const ready = await win.webContents.executeJavaScript('!!window.__ombReady', true).catch(() => false);
    if (ready) break;
    await new Promise((r) => setTimeout(r, 300));
  }

  // 1) preload 桥
  const bridge = await win.webContents.executeJavaScript("(() => ({ hasShell: typeof window.shell, methods: window.shell ? Object.keys(window.shell).length : 0 }))()", true);
  console.log('1) preload 桥（与壳同一套 registerIpc）');
  check('window.shell 已注入', bridge.hasShell === 'object', bridge);
  check('桥方法 >= 40', bridge.methods >= 40, bridge.methods);

  // 2) 真实数据
  const roster = await win.webContents.executeJavaScript("(() => [...document.querySelectorAll('.roster-row')].map(r => ({ id: r.dataset.id, kind: r.classList.contains('thread-row') ? 'thread' : 'agent', title: r.querySelector('.row-title')?.textContent, state: r.querySelector('.row-state')?.textContent, badge: r.querySelector('.row-badge')?.textContent, age: r.querySelector('.row-age')?.textContent })))()", true);
  console.log('2) 真实 Hub 数据（127.0.0.1:7676）');
  check('roster 含 Quorum 群（合成项）', (roster || []).some(r => r.id === 'quorum'), roster);
  const quorumRows = (roster || []).filter(r => /quorum|steward/i.test(r.id));
  check('群主不重复（合成项 + Hub 群主只出现一次）', quorumRows.length === 1, quorumRows);
  check('roster 含本机真实 Agent', (roster || []).filter(r => r.id !== 'quorum').length >= 1, roster);
  // 每行一个状态环 canvas（.hud-ring）；活跃态额外挂一个活体 Bot canvas（.hud-bot）。
  // 所以「环数 = 行数」成立，「canvas 总数 >= 行数」也成立，但总数 != 行数。
  const chat = await win.webContents.executeJavaScript("(() => ({ bubbles: document.querySelectorAll('.bubble').length, rings: document.querySelectorAll('.roster-row:not(.thread-row) .hud canvas.hud-ring').length, bots: document.querySelectorAll('.roster-row:not(.thread-row) .hud canvas.hud-bot').length, hud: document.querySelectorAll('.roster-row:not(.thread-row) .hud canvas').length }))()", true);
  const agentRows = (roster || []).filter((r) => r.kind !== 'thread').length;
  check('HUD 状态环与 Agent 行数一致', chat.rings === agentRows, { rings: chat.rings, agentRows });
  check('活体 Bot 数不超过行数', chat.bots <= agentRows && chat.hud === chat.rings + chat.bots, { bots: chat.bots, rings: chat.rings, hud: chat.hud, agentRows });
  // 每行都必须有状态徽标；无时间戳的行省略年龄，而不是显示「刚刚」谎报新鲜度。
  // 等待行的状态由「待你回复」badge 承担（两者语义重叠已合并），此时 .row-state 缺席。
  const hasIndicator = (r) => (typeof r.state === 'string' && r.state.length > 0) || (typeof r.badge === 'string' && r.badge.length > 0);
  check('每个 Agent 行都有状态指示', agentRows > 0 && (roster || []).filter((r) => r.kind !== 'thread').every(hasIndicator), roster);
  check('状态徽标取值在五档内', (roster || []).filter((r) => r.kind !== 'thread' && r.state).every((r) => ['进行中','等你','失败','完成','空闲'].includes(r.state)), (roster || []).map((r) => r.state));
  // 合并后不该再有「等你」文字与「待你回复」同时出现。
  check('等你与待你回复不重复渲染', (roster || []).every((r) => !(r.state === '等你' && r.badge === '待你回复')), (roster || []).map((r) => ({ id: r.id, state: r.state, badge: r.badge })));
  console.log('   roster: ' + JSON.stringify(roster));

  // 3) 交互
  // 先归一到 expanded：localStorage 可能持久化了上一次的 rail 状态（T4 起偏好会记住）。
  await win.webContents.executeJavaScript("(() => { const sb = document.querySelector('#sidebar'); if (sb.dataset.state !== 'expanded') document.querySelector('#btnToggleSidebar').click(); })()", true);
  await new Promise((r) => setTimeout(r, 400));
  const rail = await win.webContents.executeJavaScript("(() => { document.querySelector('#btnToggleSidebar').click(); return new Promise(r => setTimeout(() => r({ state: document.querySelector('#sidebar').dataset.state, w: Math.round(document.querySelector('#sidebar').getBoundingClientRect().width) }), 500)); })()", true);
  check('折叠到 88px rail', rail.state === 'rail' && rail.w === 88, rail);
  await win.webContents.executeJavaScript("(() => { document.querySelector('#btnToggleSidebar').click(); })()", true);
  await new Promise((r) => setTimeout(r, 500));
  const drawer = await win.webContents.executeJavaScript("(() => { const row = document.querySelector('.peer-row'); if (!row) return Promise.resolve({ noPeerRow: true }); row.click(); return new Promise(r => setTimeout(() => r({ hidden: document.querySelector('#peerDrawer').hidden, lines: document.querySelectorAll('#drawerList li').length }), 300)); })()", true);
  // 真实群聊模式下，Hub 无线程时页面不会有 .peer-row（此前依赖 MOCK 假数据才有）
  if (drawer.noPeerRow) {
    console.log('  SKIP PeerExchange 抽屉（Hub 当前无线程，页面如实空态）');
  } else {
    check('PeerExchange 抽屉可打开', drawer.hidden === false, drawer);
  }
  console.log('   [step] drawerClose 前');
  await win.webContents.executeJavaScript("(() => { document.querySelector('#drawerClose')?.click(); })()", true);
  console.log('   [step] drawerClose 后');

  // 3b) 侧栏联动：点 Agent → 原生视图；点线程 → 真实消息；点 Quorum → 回会诊页
  const linkage = await win.webContents.executeJavaScript("(async () => {\n    const out = {};\n    const agentRow = document.querySelector('.roster-row:not(.thread-row):not([data-id=quorum]):not([data-expandable])');\n    if (agentRow) {\n      agentRow.click();\n      await new Promise(r => setTimeout(r, 1200));\n      out.nativeShown = !document.querySelector('#agentNativeView').hidden;\n      out.badge = (document.querySelector('#nativeBadge') || {}).textContent;\n      out.chatHidden = document.querySelector('#chatScroll').style.display === 'none';\n    }\n    const threadRow = document.querySelector('.roster-row.thread-row');\n    if (threadRow) {\n      threadRow.click();\n      await new Promise(r => setTimeout(r, 1200));\n      out.threadNativeHidden = document.querySelector('#agentNativeView').hidden;\n      out.threadBubbles = document.querySelectorAll('.bubble').length;\n    }\n    document.querySelector('[data-id=quorum]').click();\n    await new Promise(r => setTimeout(r, 500));\n    out.backNativeHidden = document.querySelector('#agentNativeView').hidden;\n    return out;\n  })()", true).catch((e) => ({ error: e.message }));
  console.log('3b) 侧栏联动');
  if (linkage.error) {
    check('联动查询无异常', false, linkage.error);
  } else {
    if (linkage.nativeShown !== undefined) check('点击 Agent 打开原生视图', linkage.nativeShown === true && linkage.chatHidden === true, linkage);
    if (linkage.threadNativeHidden !== undefined) check('点击线程回到会诊页并加载消息', linkage.threadNativeHidden === true, linkage);
    if (linkage.backNativeHidden !== undefined) check('点击 Quorum 回到会诊页', linkage.backNativeHidden === true, linkage);
  }

  // 4) 真实发送（经 registerIpc → HubClient → Hub /v1/group/messages）
  console.log('   [step] beforeCount 前');
  const beforeCount = await win.webContents.executeJavaScript("document.querySelectorAll('.bubble.user').length", true);
  console.log('   [step] beforeCount 后 = ' + beforeCount);
  try {
    await win.webContents.executeJavaScript("(() => { const i = document.querySelector('#composerInput'); i.value = 'OMB 壳内验收消息'; document.querySelector('#btnSend').click(); return 'clicked'; })()", true);
    console.log('   [diag] 发送点击已派发');
  } catch (e) { console.log('   [diag] 发送点击异常: ' + e.message); }
  await new Promise((r) => setTimeout(r, 3500));
  const afterSend = await win.webContents.executeJavaScript("(() => ({ userBubbles: document.querySelectorAll('.bubble.user').length, inputCleared: document.querySelector('#composerInput').value === '' }))()", true);
  check('发送后输入框清空', afterSend.inputCleared === true, afterSend);
  check('用户气泡已上屏', afterSend.userBubbles > beforeCount, { beforeCount, afterSend });
  let groupCheck = null;
  try {
    groupCheck = await win.webContents.executeJavaScript("(async () => { const r = await window.shell.snapshot(); const msgs = (r && r.groupMessages) || []; return { total: msgs.length, last: msgs.length ? msgs[msgs.length - 1].text.slice(0, 40) : null }; })()", true);
  } catch (e) { console.log('   [diag] snapshot 查询异常: ' + e.message); }
  console.log('4) 真实发送');
  check('Hub 群聊频道收到该消息', !!(groupCheck.last && groupCheck.last.includes('OMB 壳内验收消息')), groupCheck);

  // 5) 截图（展开态 + rail 态）
  await win.webContents.executeJavaScript("(() => { const sb = document.querySelector('#sidebar'); if (sb.dataset.state !== 'expanded') document.querySelector('#btnToggleSidebar').click(); })()", true);
  await new Promise((r) => setTimeout(r, 600));
  writeFileSync(join(OUT, 'omb-shell-accept.png'), (await win.webContents.capturePage()).toPNG());
  await win.webContents.executeJavaScript("(() => { document.querySelector('#btnToggleSidebar').click(); })()", true);
  await new Promise((r) => setTimeout(r, 600));
  writeFileSync(join(OUT, 'omb-shell-accept-rail.png'), (await win.webContents.capturePage()).toPNG());

  const pageErrors = await win.webContents.executeJavaScript('window.__pageErrors || []', true).catch(() => []);
  if (pageErrors.length) console.log('   [diag] 页面错误: ' + JSON.stringify(pageErrors.slice(0, 4)));
  console.log('5) 控制台');
  // 过滤掉不是页面缺陷的三类噪声：
  // - willReadFrequently：浏览器给的 Canvas 性能建议；
  // - AbortError：验收脚本轮询期间 Hub 请求被主动取消（时序，不是代码问题）；
  // - deprecated / CSP：Electron 自身的告警。
  const realErrors = consoleErrors.filter((m) => !/deprecated|Insecure Content-Security-Policy|willReadFrequently|AbortError/.test(m));
  check('无 page error / console error', realErrors.length === 0, realErrors.slice(0, 5));

  // 7) T7 检阅修复回归（运行时）
  console.log('7) T7 运行时回归');
  const t7 = await win.webContents.executeJavaScript(`(async () => {
    const avatars = [...document.querySelectorAll('.speaker-avatar img, .member-face img, .quorum-mark img')].map((img) => {
      const r = img.getBoundingClientRect();
      const host = img.parentElement.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), hw: Math.round(host.width), hh: Math.round(host.height) };
    });
    const overflow = avatars.filter((a) => a.w > a.hw + 1 || a.h > a.hh + 1);
    const hudBots = document.querySelectorAll('.hud-bot, .hud canvas').length;
    let settingsOk = null, settingsHiddenAfterNav = null, quorumWriteOk = null;
    try {
      document.querySelector('#btnSettings').click();
      await new Promise((r) => setTimeout(r, 700));
      const view = document.querySelector('#settingsView');
      settingsOk = view && view.hidden === false;
      const box = document.querySelector('#quorumEnabled');
      if (box) {
        const before = box.checked;
        box.checked = !before;
        box.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 900));
        quorumWriteOk = true;
        box.checked = before;
        box.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 600));
      }
      document.querySelector('#sidebar').querySelector('[data-id=quorum], .roster-row').click();
      await new Promise((r) => setTimeout(r, 600));
      settingsHiddenAfterNav = document.querySelector('#settingsView').hidden === true;
    } catch (e) { settingsOk = 'err:' + e.message; }
    const bubbles = [...document.querySelectorAll('.bubble, .bubble-user')].map((b) => b.textContent.trim());
    return { overflow, avatarCount: avatars.length, hudBots, settingsOk, settingsHiddenAfterNav, quorumWriteOk, bubbles: bubbles.slice(0, 6), bubbleCount: bubbles.length };
  })()`, true).catch((e) => ({ error: e.message }));
  if (t7.error) {
    check('T7 运行时查询无异常', false, t7.error);
  } else {
    check('头像渲染不溢出容器', t7.overflow.length === 0, t7.overflow.slice(0, 4));
    check('活跃 Agent 的 Bot Canvas 存活', t7.hudBots > 0, t7.hudBots);
    check('设置页可打开', t7.settingsOk === true, t7.settingsOk);
    check('从设置页点左侧栏可切走', t7.settingsHiddenAfterNav === true, t7.settingsHiddenAfterNav);
    check('群主开关改动无异常', t7.quorumWriteOk === true, t7.quorumWriteOk);
    console.log('   [diag] 群聊气泡 ' + t7.bubbleCount + ' 条: ' + JSON.stringify(t7.bubbles));
  }

  // 5b) 安全 Markdown：必须在真实 DOM 里执行一次。
  // 不要在模板字符串里写反引号（转义后会变成字面反斜杠导致语法错误），用 fromCharCode(96) 拼围栏。
  console.log('5b) Markdown 运行时渲染');
  const mdRun = await win.webContents.executeJavaScript(`(() => {
    const out = {};
    const fence = String.fromCharCode(96).repeat(3);
    try {
      const host = document.createElement('div');
      const src = [
        fence + 'ts',
        'const n = 1;',
        fence,
        '',
        '<script>window.__xss = 1<\\/script>',
        '[bad](javascript:alert(1))',
        '[ok](https://example.com)',
        '',
        '| a | b |',
        '| - | - |',
        '| 1 | 2 |',
      ].join(String.fromCharCode(10));
      window.OmbMarkdown.render(host, src);
      out.blocks = host.querySelectorAll('.md-code').length;
      out.copy = host.querySelectorAll('.md-copy').length;
      out.script = host.querySelectorAll('script').length;
      out.xss = !!window.__xss;
      out.badLinks = [...host.querySelectorAll('a')].filter((a) => /^javascript:/i.test(a.getAttribute('href') || '')).length;
      out.okLinks = [...host.querySelectorAll('a')].filter((a) => /^https:/i.test(a.getAttribute('href') || '')).length;
      out.tables = host.querySelectorAll('.md-table').length;
    } catch (err) { out.error = String(err && err.message || err); }
    return out;
  })()`, true).catch((err) => ({ error: err.message }));
  check('Markdown 代码块真实渲染不抛错', !mdRun.error && mdRun.blocks === 1 && mdRun.copy === 1, mdRun);
  check('Markdown 表格真实渲染', mdRun.tables === 1, mdRun);
  check('XSS 载荷只作纯文本', mdRun.script === 0 && mdRun.xss === false, mdRun);
  check('javascript: 链接降级为纯文本', mdRun.badLinks === 0 && mdRun.okLinks === 1, mdRun);

  console.log('5c) ChatLayout 契约（对齐 Astryx anatomy）');
  const chatLayout = await win.webContents.executeJavaScript(`(async () => {
    const col = document.querySelector('#chatColumn');
    const btn = document.querySelector('#scrollBottom');
    const dock = document.querySelector('#composerDock');
    const dockBefore = dock ? getComputedStyle(dock, '::before') : null;
    const app = document.querySelector('.omb-app');
    const empty = document.querySelector('.chat-empty');
    const emptyTitle = document.querySelector('.chat-empty-title');
    const announcer = document.querySelector('#chatAnnouncer');
    return {
      role: col ? col.getAttribute('role') : '',
      live: col ? col.getAttribute('aria-live') : '',
      hasScrollBtn: !!btn,
      scrollBtnHidden: btn ? btn.hidden : null,
      dockBlur: dockBefore ? (dockBefore.backdropFilter || dockBefore.webkitBackdropFilter || 'none') : 'none',
      appHeightCss: app ? getComputedStyle(app).height : '',
      viewport: window.innerHeight,
      hasEmpty: !!empty,
      emptyText: emptyTitle ? emptyTitle.textContent : '',
      announcerLive: announcer ? announcer.getAttribute('aria-live') : '',
      colLive: col ? col.getAttribute('aria-live') : '',
      hasMessages: !!document.querySelector('#chatColumn .bubble, #chatColumn .speaker, #chatColumn .peer-row'),
    };
  })()`, true);
  check('消息容器是 role=log，朗读走专用 announcer', chatLayout.role === 'log' && !chatLayout.colLive && chatLayout.announcerLive === 'polite', chatLayout);
  check('存在「回到最新」按钮', chatLayout.hasScrollBtn === true);
  check('composer dock 有毛玻璃层', /blur\(/.test(String(chatLayout.dockBlur)), chatLayout.dockBlur);
  check('容器按 dvh 填满视口', Math.abs(parseFloat(chatLayout.appHeightCss) - chatLayout.viewport) <= 2, { h: chatLayout.appHeightCss, vp: chatLayout.viewport });
  // 有历史消息时不该出现空状态；真为空时必须给引导文案，否则这条断言没有意义。
  if (chatLayout.hasEmpty) check('空会话显示引导文案', chatLayout.emptyText === '还没有消息', chatLayout);
  else check('有消息时不渲染空状态', chatLayout.hasMessages === true, chatLayout);

  // 6) 桌面 pane 路径（dsh-main 有桌面 spec → 走 openDesktopPane 而非网页版）
  const deskCheck = await win.webContents.executeJavaScript("(async () => {\n    const row = document.querySelector('[data-id=dsh-main]');\n    if (!row) return { skipped: 'no-dsh-row' };\n    row.click();\n    await new Promise(r => setTimeout(r, 2500));\n    const st = await window.shell.desktopPaneState();\n    return {\n      badge: (document.querySelector('#nativeBadge') || {}).textContent,\n      deskHidden: document.querySelector('#desktopPaneSlot').hidden,\n      webHidden: document.querySelector('#webPaneSlot').hidden,\n      state: st ? { agentId: st.agentId, appName: st.appName, active: st.active, needsAccessibility: st.needsAccessibility, error: st.error ? String(st.error).slice(0, 60) : null } : null,\n    };\n  })()", true).catch((e) => ({ error: e.message }));

  console.log('6) 桌面 pane 路径');
  if (deskCheck.skipped) {
    console.log('  SKIP 桌面路径（roster 无 dsh-main，状态服务可能不可用）');
  } else if (deskCheck.error) {
    check('桌面路径查询无异常', false, deskCheck.error);
  } else {
    check('dsh-main 走桌面 pane（badge=桌面）', deskCheck.badge === '桌面', deskCheck);
    check('桌面槽位可见、网页槽位隐藏', deskCheck.deskHidden === false && deskCheck.webHidden === true, deskCheck);
    if (deskCheck.state && deskCheck.state.needsAccessibility) {
      console.log('  NOTE 需要辅助功能权限：' + String(deskCheck.state.error || ''));
    } else if (deskCheck.state && deskCheck.state.error) {
      console.log('  NOTE 桌面 pane 报错（可能是 App 未运行）: ' + deskCheck.state.error);
    } else {
      // 断言「目标 App 已被正确解析」这一核心事实：验收脚本本身是隐藏窗口，
      // macOS 在窗口不可见时可能拒绝激活（active=false 而 error=null），那不是路由缺陷。
      check('桌面 pane 命中 dsh-main 且解析到真实 App', Boolean(deskCheck.state) && deskCheck.state.agentId === 'dsh-main' && Boolean(deskCheck.state.appName), deskCheck.state);
      if (deskCheck.state && deskCheck.state.active !== true) {
        console.log('  NOTE 隐藏窗口下未激活（active=false, error=null）：属验收环境限制，非路由缺陷');
      }
    }
  }

  if (status) { try { await status.stop(); } catch { /* ignore */ } }
  if (desktopPane) { try { desktopPane.dispose(); } catch { /* ignore */ } }
  hub.stop();
  console.log(failures === 0 ? '\nomb-accept: 全部通过' : '\nomb-accept: ' + failures + ' 项失败');
  console.log('SCREENSHOTS: ' + OUT + '/omb-shell-accept.png | ' + OUT + '/omb-shell-accept-rail.png');
  app.exit(failures === 0 ? 0 : 1);
}).catch((err) => { console.error('FATAL', err); app.exit(1); });
