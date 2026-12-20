/**
 * Quorum 真实 Electron 验收门禁。
 *
 * 与旧版的区别：
 * - 加载真实的 web/app.html（React/Astryx 版），不是已废弃的 omb.html；
 * - 用隔离的临时 AGENT_HUB_HOME 与临时端口启动独立 Hub，绝不碰用户的 ~/.agent-hub；
 * - 断言真实 DOM 与交互，而不是静态 grep 源码；
 * - finally 里强制关 Hub、停 StatusClient，并断言退出后无残留 quorum-status 进程。
 *
 * 运行：npm --prefix shell run omb-accept
 */
const { app, BrowserWindow } = require('electron');
const { mkdirSync, writeFileSync, rmSync, existsSync, mkdtempSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn, execFileSync } = require('node:child_process');
const { tmpdir } = require('node:os');
const { createServer } = require('node:net');

const OUT = process.env.SHELL_ACCEPT_OUT || mkdtempSync(join(tmpdir(), 'quorum-accept-'));
const HOME = mkdtempSync(join(tmpdir(), 'quorum-accept-home-'));
const APP_ENTRY = join(__dirname, '..', '..', 'web', 'app.html');
const EXPECTED_BG = process.platform === 'darwin' ? '#000000' : '#1d2022';
let PORT = process.env.SHELL_ACCEPT_PORT ? Number(process.env.SHELL_ACCEPT_PORT) : 0;
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) throw new Error('SHELL_ACCEPT_PORT 必须是有效端口');

let failures = 0;
const results = [];
function check(name, cond, extra) {
  const ok = !!cond;
  results.push({ name, ok });
  console.log((ok ? '  PASS ' : '  FAIL ') + name);
  if (!ok) {
    failures++;
    if (extra !== undefined) console.log('        -> ' + JSON.stringify(extra).slice(0, 500));
  }
}

/** 在页面里执行一段表达式并取回 JSON 结果。 */
async function evalJs(win, expression) {
  // executeJavaScript 本身就会把返回值序列化一次；这里不要再 stringify，
  // 否则对象会变成「字符串里套 JSON」，解析出来永远是字符串。
  const script = '(async () => { try { return (' + expression + '); } catch (e) { return {__error: String(e && e.message || e)}; } })()';
  try {
    return await win.webContents.executeJavaScript(script, true);
  } catch (err) {
    return { __error: String(err && err.message || err) };
  }
}

/** 只走 Electron 可信鼠标事件；失败即失败，不用合成 click 兜底。 */
async function trustedClick(selector) {
  const rect = await evalJs(win, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2)};
  })()`);
  if (!rect || typeof rect.x !== 'number') return false;
  win.webContents.sendInputEvent({ type: 'mouseMove', x: rect.x, y: rect.y });
  win.webContents.sendInputEvent({ type: 'mouseDown', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
  return true;
}

function imageHasContent(img) {
  const bitmap = img.toBitmap();
  return bitmap.length > 0 && bitmap.some((value, index) => index > 0 && value !== bitmap[0]);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeoutMs = 15000, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await sleep(intervalMs);
  }
  return false;
}

let hubProc = null;
let statusClient = null;
let win = null;
let hub = null;
let hubOutput = '';
const statusPids = new Set();

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close((err) => err ? reject(err) : resolve(port));
    });
  });
}

async function startIsolatedHub() {
  const cli = join(__dirname, '..', '..', 'dist', 'main.js');
  if (!existsSync(cli)) throw new Error('缺少 ' + cli + '，先 npm run build');
  if (!PORT) PORT = await freePort();
  mkdirSync(HOME, { recursive: true });
  const childEnv = { ...process.env, AGENT_HUB_HOME: HOME, ELECTRON_RUN_AS_NODE: '1' };
  delete childEnv.AGENT_HUB_URL;
  delete childEnv.AGENT_HUB_TOKEN;
  const child = spawn(process.execPath, [cli, 'serve', '--port', String(PORT), '--home', HOME], {
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  hubProc = child;
  child.stdout.on('data', (chunk) => { hubOutput = (hubOutput + chunk.toString()).slice(-2000); });
  child.stderr.on('data', (chunk) => { hubOutput = (hubOutput + chunk.toString()).slice(-2000); });
  child.on('error', (err) => { hubOutput += '\nspawn error: ' + err.message; });
}

function waitForChildExit(child, timeoutMs) {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve(true);
    const done = () => { clearTimeout(timer); resolve(true); };
    const timer = setTimeout(() => {
      child.off('exit', done);
      child.off('close', done);
      resolve(false);
    }, timeoutMs);
    child.once('exit', done);
    child.once('close', done);
  });
}

async function stopIsolatedHub() {
  const child = hubProc;
  if (!child) return;
  try { if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM'); } catch { /* ignore */ }
  if (!(await waitForChildExit(child, 2000))) {
    try { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); } catch { /* ignore */ }
    await waitForChildExit(child, 2000);
  }
  hubProc = null;
}

/** 退出后不得残留本进程拉起的 quorum-status。 */
function assertNoOrphanStatus() {
  try {
    // 不用 shell 管道：管道会把 ps 的失败吃掉，grep 无匹配时也要靠退出码区分。
    const out = execFileSync('ps', ['axo', 'pid=,ppid=,command='], { encoding: 'utf8' });
    const rows = out.split('\n').map((line) => /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line))
      .filter(Boolean)
      .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }));
    const mine = rows.filter((row) => row.command.includes('quorum-status') &&
      (row.ppid === process.pid || statusPids.has(row.pid)));
    check('退出后无残留 quorum-status 子进程', mine.length === 0, mine.slice(0, 3));
  } catch (err) {
    // 探测失败就是无法证明干净，不能算通过。
    check('退出后无残留 quorum-status 子进程', false, String(err && err.message || err).slice(0, 200));
  }
}

// 验收脚本要等 finally 收尾并写汇总，不能因最后一个窗口关闭而提前退出。
app.on('window-all-closed', (event) => event.preventDefault());

app.whenReady().then(async () => {
  mkdirSync(OUT, { recursive: true });
  const consoleErrors = [];
  const consoleWarnings = [];
  const pageErrors = [];

  try {
    await startIsolatedHub();
    // 同时验证 health 与隔离 home 签发的 token，避免端口碰撞时连到别人的 Hub。
    const ready = await waitFor(async () => {
      if (!hubProc || hubProc.exitCode !== null || hubProc.signalCode !== null) return false;
      try {
        const base = 'http://127.0.0.1:' + PORT;
        const healthRes = await fetch(base + '/v1/health', { signal: AbortSignal.timeout(1000) });
        if (!healthRes.ok) return false;
        const health = await healthRes.json();
        const cfg = JSON.parse(readFileSync(join(HOME, 'hub.json'), 'utf8'));
        const token = cfg.agents.find((agent) => agent.id === 'human')?.token;
        if (!token) return false;
        const agentsRes = await fetch(base + '/v1/agents', {
          headers: { Authorization: 'Bearer ' + token },
          signal: AbortSignal.timeout(1000),
        });
        if (!agentsRes.ok) return false;
        const data = await agentsRes.json();
        return health.ok === true && Array.isArray(data.agents) && data.agents.some((agent) => agent.id === 'human');
      } catch {
        return false;
      }
    }, 20000);
    check('隔离 Hub 启动', ready, { port: PORT, output: hubOutput.slice(-500) });
    if (!ready) throw new Error('隔离 Hub 未就绪');

    const { HubClient } = require(join(__dirname, '..', 'dist-electron', 'main', 'hub-client.js'));
    const { registerIpc } = require(join(__dirname, '..', 'dist-electron', 'main', 'ipc.js'));
    const { StatusClient } = require(join(__dirname, '..', 'dist-electron', 'main', 'status-client.js'));

    process.env.AGENT_HUB_HOME = HOME;
    delete process.env.AGENT_HUB_URL;
    delete process.env.AGENT_HUB_TOKEN;
    hub = new HubClient({ onEvent: () => {}, onStatus: () => {} });
    hub.start();
    await sleep(1200);

    const preload = join(__dirname, '..', 'dist-electron', 'preload', 'index.js');
    win = new BrowserWindow({
      width: 1440, height: 900,
      // 必须真显示：sendInputEvent 对隐藏窗口的鼠标事件不生效，
      // 设置页/输入框这些交互断言会全部假失败。
      show: true,
      backgroundColor: process.platform === 'darwin' ? '#00000000' : '#1d2022',
      ...(process.platform === 'darwin' ? { transparent: true } : {}),
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.focus();

    // Electron 44 起第一个参数就是 details，level/message 都在它上面。
    win.webContents.on('console-message', (details) => {
      const level = String(details?.level || '');
      const message = String(details?.message || '');
      // error 与 warning 分开收：断言叫「无 console.error」，就不能被一条
      // 无害的 React key 警告弄红（否则排查方向完全错）。
      if (level === 'error') consoleErrors.push('[error] ' + message.slice(0, 300));
      else if (level === 'warning') consoleWarnings.push('[warning] ' + message.slice(0, 300));
    });
    win.webContents.on('render-process-gone', () => pageErrors.push('render-process-gone'));
    win.webContents.on('preload-error', (_e, p, err) => pageErrors.push('preload: ' + err.message));

    try {
      statusClient = new StatusClient({
        onEvent: (ev) => { try { if (!win.isDestroyed()) win.webContents.send('status:event', ev); } catch { /* ignore */ } },
        onState: (st) => { try { if (!win.isDestroyed()) win.webContents.send('status:state', st); } catch { /* ignore */ } },
        getToken: () => hub.getToken(),
      });
      statusClient.start();
    } catch (err) {
      console.log('   [diag] 状态服务不可用: ' + String((err && err.message) || err));
    }

    const paneStub = { listTerminals: () => [], getApps: () => ({}), getDebugState: () => ({}), close() {} };
    registerIpc(hub, () => ({ close() {} }), () => paneStub, () => statusClient);

    // 真实入口：React 版 app.html
    await win.loadFile(APP_ENTRY);
    await sleep(1500);
    check('验收加载生产 app.html', win.webContents.getURL() === pathToFileURL(APP_ENTRY).href, win.webContents.getURL());
    check('窗口背景与生产一致', win.getBackgroundColor() === EXPECTED_BG, win.getBackgroundColor());

    // ---- 基础渲染 ----
    const shellReady = await waitFor(async () => {
      const r = await evalJs(win, '!!document.querySelector("#root") && document.querySelectorAll("[data-testid=roster-row]").length > 0');
      return r === true;
    }, 20000);
    check('React 应用渲染出侧栏', shellReady);

    const domInfo = await evalJs(win, '({title: document.title, roster: document.querySelectorAll("[data-testid=roster-row]").length, hasComposer: !!document.querySelector("#composerInput")})');
    check('页面标题含 Quorum', String(domInfo.title || '').includes('Quorum'), domInfo);
    check('有输入框', domInfo.hasComposer === true, domInfo);

    // ---- 平台快捷键 rail 切换 ----
    const shortcutModifier = process.platform === 'darwin' ? 'meta' : 'ctrl';
    const shortcutLabel = process.platform === 'darwin' ? '⌘B' : 'Ctrl+B';
    const beforeW = await evalJs(win, 'document.querySelector("[data-testid=sidebar]")?.getBoundingClientRect().width || 0');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'b', modifiers: [shortcutModifier] });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'b', modifiers: [shortcutModifier] });
    await waitFor(async () => Number(await evalJs(win, 'document.querySelector("[data-testid=sidebar]")?.getBoundingClientRect().width || 0')) === 64, 5000);
    const afterW = await evalJs(win, 'document.querySelector("[data-testid=sidebar]")?.getBoundingClientRect().width || 0');
    check(shortcutLabel + ' 切换到 64px rail', Number(afterW) === 64, { beforeW, afterW });
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'b', modifiers: [shortcutModifier] });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'b', modifiers: [shortcutModifier] });
    await waitFor(async () => Number(await evalJs(win, 'document.querySelector("[data-testid=sidebar]")?.getBoundingClientRect().width || 0')) > 200, 5000);
    const restoredW = await evalJs(win, 'document.querySelector("[data-testid=sidebar]")?.getBoundingClientRect().width || 0');
    check(shortcutLabel + ' 恢复到展开态', Number(restoredW) > 200, { restoredW });

    // ---- @ 提及含 Quorum ----
    const mentionHasQuorum = await evalJs(win, `(async () => {
      const input = document.querySelector('#composerInput');
      if (!input) return false;
      input.focus();
      // React 受控组件要走原生 setter + input 事件，并显式设 caret 位置，
      // 否则 syncMention 拿到的 selectionStart 是 0，永远匹配不到 @token。
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(input, '@');
      input.selectionStart = 1;
      input.selectionEnd = 1;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 700));
      const menu = document.querySelector('[role="listbox"]');
      const items = menu ? Array.from(menu.querySelectorAll('button,[role="option"]')).map((n) => n.textContent || '') : [];
      return {open: !!menu, items};
    })()`);
    if (!mentionHasQuorum || mentionHasQuorum.open !== true) {
      // 失败时把关键 DOM 打出来，避免下次还要靠猜。
      const dbg = await evalJs(win, '({ta: !!document.querySelector("#composerInput"), val: document.querySelector("#composerInput")?.value, menus: Array.from(document.querySelectorAll("[role=listbox]")).length, bodyLen: document.body.innerText.length})');
      console.log('   [diag] mention: ' + JSON.stringify(dbg));
    }
    check('@ 提及菜单弹出', mentionHasQuorum && mentionHasQuorum.open === true, mentionHasQuorum);

    check('@ 提及候选含 Quorum',
      mentionHasQuorum && Array.isArray(mentionHasQuorum.items) && mentionHasQuorum.items.some((t) => /quorum/i.test(String(t))),
      mentionHasQuorum);

    // ---- 设置页：只接受可信鼠标点击 ----
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await waitFor(async () => (await evalJs(win, '!document.querySelector("[role=listbox]")')) === true, 3000);
    const settingsClicked = await trustedClick('[data-testid=tool-settings-btn]');
    const settingsReady = await waitFor(async () => {
      const state = await evalJs(win, '({hasGeneral: document.body.innerText.includes("通用设置"), back: !!document.querySelector("[aria-label=返回]")})');
      return state && state.hasGeneral === true && state.back === true;
    }, 5000);
    const settingsOpen = await evalJs(win, '({hasGeneral: document.body.innerText.includes("通用设置"), sections: document.querySelectorAll(".settings-section").length, back: !!document.querySelector("[aria-label=返回]"), head: document.body.innerText.slice(0, 60)})');
    if (!settingsReady) {
      const diag = await evalJs(win, `(() => {
        const el = document.querySelector('[data-testid=tool-settings-btn]');
        if (!el) return {missing: true};
        const r = el.getBoundingClientRect();
        const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2);
        const hit = document.elementFromPoint(x, y);
        return {rect: {x: r.x, y: r.y, width: r.width, height: r.height}, point: {x, y}, hit: hit?.outerHTML.slice(0, 400), pointerEvents: getComputedStyle(el).pointerEvents};
      })()`);
      console.log('   [diag] settings button: ' + JSON.stringify(diag));
    }
    check('可信鼠标点击打开设置页', settingsClicked && settingsReady, settingsOpen);
    if (!settingsReady) throw new Error('可信鼠标点击未打开设置页');

    // ---- 通过 React 外观控件切换双皮肤 ----
    const screenshots = [];
    for (const spec of [{skin: 'daylight', label: '浅色', mode: 'light'}, {skin: 'midnight', label: '深色', mode: 'dark'}]) {
      const clicked = await trustedClick('[aria-label="' + spec.label + '"]');
      const applied = await waitFor(async () => {
        const state = await evalJs(win, `({skin: document.documentElement.dataset.skin, theme: document.documentElement.dataset.theme, pref: localStorage.getItem('quorum.omb.skin')})`);
        return state && state.skin === spec.skin && state.theme === spec.mode && state.pref === spec.skin;
      }, 5000);
      const state = await evalJs(win, `(() => {
        const surface = document.querySelector('[data-testid=sidebar]') || document.body;
        return {skin: document.documentElement.dataset.skin, theme: document.documentElement.dataset.theme, background: getComputedStyle(surface).backgroundColor};
      })()`);
      await evalJs(win, 'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      const img = await win.webContents.capturePage();
      const png = img.toPNG();
      writeFileSync(join(OUT, 'skin-' + spec.skin + '.png'), png);
      screenshots.push({ png, background: state && state.background, content: imageHasContent(img) });
      check('React ' + spec.label + '皮肤切换', clicked && applied, state);
    }
    check('双皮肤截图不同且非空白', screenshots.length === 2 &&
      screenshots.every((shot) => shot.content) &&
      screenshots[0].background !== screenshots[1].background &&
      !screenshots[0].png.equals(screenshots[1].png),
      screenshots.map((shot) => ({ background: shot.background, content: shot.content })));

    // ---- 错误收集 ----
    check('无 console.error', consoleErrors.length === 0, consoleErrors.slice(0, 5));
    if (consoleWarnings.length) console.log('   [warn] 有 ' + consoleWarnings.length + ' 条 console.warning（不阻塞验收）：' + consoleWarnings[0]);
    check('无渲染进程异常', pageErrors.length === 0, pageErrors.slice(0, 3));

    // 截图留档
    try {
      const finalShot = await win.webContents.capturePage();
      writeFileSync(join(OUT, 'final.png'), finalShot.toPNG());
    } catch { /* 截图失败不影响结论 */ }

  } catch (err) {
    check('验收脚本无异常', false, String((err && err.stack) || err).slice(0, 600));
  } finally {
    const statusPid = statusClient?.child?.pid;
    if (statusPid) statusPids.add(statusPid);
    try { await statusClient?.stop?.(); } catch { /* ignore */ }
    statusClient = null;
    try { hub?.stop?.(); } catch { /* ignore */ }
    hub = null;
    try { if (win && !win.isDestroyed()) win.destroy(); } catch { /* ignore */ }
    win = null;
    await stopIsolatedHub();
    assertNoOrphanStatus();
    try { rmSync(HOME, { recursive: true, force: true }); } catch { /* ignore */ }

    const summary = {
      at: new Date().toISOString(),
      total: results.length,
      failed: failures,
      results,
    };
    writeFileSync(join(OUT, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
    console.log('\n' + (failures === 0
      ? 'omb-accept: 全部通过（' + results.length + ' 项）'
      : 'omb-accept: ' + failures + ' 项失败 / 共 ' + results.length + ' 项'));
    console.log('截图与汇总: ' + OUT);
    app.exit(failures === 0 ? 0 : 1);
  }
});
