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
const { mkdirSync, writeFileSync, rmSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { tmpdir } = require('node:os');

const OUT = process.env.SHELL_ACCEPT_OUT || join(tmpdir(), 'quorum-accept');
const PORT = Number(process.env.SHELL_ACCEPT_PORT || 7891);
const HOME = join(tmpdir(), 'quorum-accept-home-' + process.pid);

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

function startIsolatedHub() {
  const cli = join(__dirname, '..', '..', 'dist', 'main.js');
  if (!existsSync(cli)) throw new Error('缺少 ' + cli + '，先 npm run build');
  mkdirSync(HOME, { recursive: true });
  hubProc = spawn(process.execPath, [cli, 'serve', '--port', String(PORT), '--home', HOME], {
    env: { ...process.env, AGENT_HUB_HOME: HOME, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  hubProc.stdout.on('data', () => {});
  hubProc.stderr.on('data', () => {});
}

async function stopIsolatedHub() {
  if (!hubProc) return;
  try { hubProc.kill('SIGTERM'); } catch { /* ignore */ }
  await sleep(800);
  try { hubProc.kill('SIGKILL'); } catch { /* ignore */ }
  hubProc = null;
}

/** 退出后不得残留本进程拉起的 quorum-status。 */
function assertNoOrphanStatus() {
  try {
    // 不用 shell 管道：管道会把 ps 的失败吃掉，grep 无匹配时也要靠退出码区分。
    const out = execFileSync('ps', ['axo', 'pid,ppid,command'], { encoding: 'utf8' });
    const mine = out.split('\n').filter((line) => line.includes('quorum-status') && line.includes(String(process.pid)));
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
    startIsolatedHub();
    // 等 Hub 起来
    const ready = await waitFor(async () => {
      try {
        const res = await fetch('http://127.0.0.1:' + PORT + '/v1/health');
        return res.ok;
      } catch {
        return false;
      }
    }, 20000);
    check('隔离 Hub 启动', ready);

    const { HubClient } = require(join(__dirname, '..', 'dist-electron', 'main', 'hub-client.js'));
    const { registerIpc } = require(join(__dirname, '..', 'dist-electron', 'main', 'ipc.js'));
    const { StatusClient } = require(join(__dirname, '..', 'dist-electron', 'main', 'status-client.js'));

    process.env.AGENT_HUB_HOME = HOME;
    hub = new HubClient({ onEvent: () => {}, onStatus: () => {} });
    hub.start();
    await sleep(1200);

    const preload = join(__dirname, '..', 'dist-electron', 'preload', 'index.js');
    win = new BrowserWindow({
      width: 1440, height: 900,
      // 必须真显示：sendInputEvent 对隐藏窗口的鼠标事件不生效，
      // 设置页/输入框这些交互断言会全部假失败。
      show: true,
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.focus();

    // Electron 44 起 console-message 是 (event, details)，details.level 是字符串。
    // 旧签名 (e, level, message) 下 `level >= 2` 恒为 false —— 等于没测。
    win.webContents.on('console-message', (_e, detailsOrLevel, maybeMessage) => {
      const level = typeof detailsOrLevel === 'object' && detailsOrLevel
        ? String(detailsOrLevel.level || '')
        : (Number(detailsOrLevel) >= 2 ? 'error' : 'info');
      const message = typeof detailsOrLevel === 'object' && detailsOrLevel
        ? String(detailsOrLevel.message || '')
        : String(maybeMessage || '');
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

    registerIpc(hub, () => null, () => null, () => statusClient);

    // 真实入口：React 版 app.html
    await win.loadFile(join(__dirname, '..', '..', 'web', 'app.html'));
    await sleep(1500);

    // ---- 基础渲染 ----
    const shellReady = await waitFor(async () => {
      const r = await evalJs(win, '!!document.querySelector("#root") && document.querySelectorAll("[data-testid=roster-row]").length > 0');
      return r === true;
    }, 20000);
    check('React 应用渲染出侧栏', shellReady);

    const domInfo = await evalJs(win, '({title: document.title, roster: document.querySelectorAll("[data-testid=roster-row]").length, hasComposer: !!document.querySelector("#composerInput")})');
    check('页面标题含 Quorum', String(domInfo.title || '').includes('Quorum'), domInfo);
    check('有输入框', domInfo.hasComposer === true, domInfo);

    // ---- ⌘B rail 切换 ----
    const beforeW = await evalJs(win, 'document.querySelector("[data-testid=sidebar]")?.getBoundingClientRect().width || 0');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'b', modifiers: ['meta'] });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'b', modifiers: ['meta'] });
    await sleep(600);
    const afterW = await evalJs(win, 'document.querySelector("[data-testid=sidebar]")?.getBoundingClientRect().width || 0');
    check('⌘B 切换到 64px rail', Number(afterW) === 64, { beforeW, afterW });
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'b', modifiers: ['meta'] });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'b', modifiers: ['meta'] });
    await sleep(600);
    const restoredW = await evalJs(win, 'document.querySelector("[data-testid=sidebar]")?.getBoundingClientRect().width || 0');
    check('⌘B 恢复到展开态', Number(restoredW) > 200, { restoredW });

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

    // ---- 设置页：新建 hub-2 不锁死 ----
    // 用真实鼠标事件点设置：直接 .click() 在部分 Astryx 按钮上不触发 onClick。
    const btnRect = await evalJs(win, `(() => {
      const btn = document.querySelector('[data-testid=settings-btn]');
      if (!btn) return null;
      const r = btn.getBoundingClientRect();
      return {x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2)};
    })()`);
    // 双保险：先真实鼠标点一次，再直接派发一次 click（Astryx 按钮偶尔吃掉合成事件）。
    if (btnRect && typeof btnRect.x === 'number') {
      win.webContents.sendInputEvent({ type: 'mouseDown', x: btnRect.x, y: btnRect.y, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', x: btnRect.x, y: btnRect.y, button: 'left', clickCount: 1 });
      await sleep(600);
    }
    const stillClosed = await evalJs(win, '!document.body.innerText.includes("通用设置")');
    if (stillClosed) {
      await evalJs(win, `(() => {
        const btn = document.querySelector('[data-testid=settings-btn]');
        if (!btn) return false;
        btn.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, view: window}));
        return true;
      })()`);
      await sleep(900);
    }

    const settingsOpen = await evalJs(win, '({hasGeneral: document.body.innerText.includes("通用设置"), sections: document.querySelectorAll(".settings-section").length, back: !!document.querySelector(".settings-back, [aria-label*=返回]"), head: document.body.innerText.slice(0, 60)})');
    check('设置页可打开', settingsOpen && settingsOpen.hasGeneral === true, settingsOpen);

    // ---- 双皮肤截图 ----
    for (const skin of ['daylight', 'midnight']) {
      await evalJs(win, 'document.documentElement.dataset.skin = "' + skin + '"');
      await sleep(500);
      const img = await win.webContents.capturePage();
      writeFileSync(join(OUT, 'skin-' + skin + '.png'), img.toPNG());
    }
    check('双皮肤截图已保存', existsSync(join(OUT, 'skin-daylight.png')) && existsSync(join(OUT, 'skin-midnight.png')));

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
