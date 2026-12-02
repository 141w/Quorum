# Agent Hub Shell

Phase 1 **M1–M4 + 原生贴合 + 打包**：Electron 窗口 + Hub 真实数据（线程、频道、Agent、群主状态、急停）。
网页版 Agent 用 `WebContentsView`（全屏/缩放后会重算 bounds，见 `src/main/web-pane.ts`），桌面 App 用 macOS 浮窗覆盖；CLI 类 Agent 唤起系统默认终端原生贴合（**T7 已剥离 node-pty / xterm**，不再内置终端）。打包脚本生成 ad-hoc 签名的 `.app` / `.dmg`，出盘逻辑在 `scripts/dmg-lib.cjs`（diskutil → hdiutil → makehybrid 三段兜底）。设计与路线见 [DESIGN.md](./DESIGN.md)，交付步骤见 [../docs/DELIVERY.md](../docs/DELIVERY.md)。

壳不存业务事实：消息/线程/事件都来自 Hub；壳只保留 UI 状态。renderer 直接复用仓库根目录的
`web/`（不复制），浏览器打开时仍是 mock 模式，Electron 里检测到 `window.shell` 才切到真实数据。

## 网页版（WebContentsView）

Agent 信息页点「网页版」即可在该区域打开：

- 每家一个 `persist:web:<host>` 分区，登录态独立保存；切到「Agent 信息」只隐藏，切 Agent/频道即销毁。
- 初始 URL 白名单：`claude.ai` / `chat.deepseek.com` / `chatgpt.com` / `chat.openai.com` / `gemini.google.com` / `opencode.ai`；后续 https 导航（登录跳转）放行，非 http(s) 拦截。
- 原生视图叠在 HTML 之上：切视图、打开 MCP 模态、窗口 resize/侧栏收起都会同步 `bounds` 或 `setVisible(false)`。
- 登录/OAuth 弹窗允许为独立子窗口（同分区）；不做自动登录。
- 仍未接：dsh 本地 UI（`127.0.0.1:56932` + 401）。

## 桌面应用（macOS 浮窗覆盖）

Agent 信息页点「桌面应用」：

- main 用 `open -b <bundleId>` 拉起 App，再用 `osascript` / System Events（Accessibility）把它的窗口移到 FG 的屏幕矩形并前置。目标仍是独立 NSWindow，输入/渲染都是原生的，不是塞进 Electron。
- 需要「辅助功能」权限；未授权时会提示并返回失败原因。外壳在覆盖期间 `setVisibleOnAllWorkspaces(true)`，避免目标 App 在别的 Space 时看不到壳；关闭时恢复。
- 自动重新定位：监听壳的 `move/resize/最大化/全屏/显示器变化`，另有 600ms 轮询兜底；目标 App 窗口被用户拖走或缩放（偏差 >3px）也会被拉回 FG。
- 切「Agent 信息」：壳前置，App 留在原位被壳盖住；切频道/Agent：关闭面板并把目标窗口还原到打开前的 bounds。
## CLI 面板（node-pty + xterm）

- Agent 信息页对 `runtime=claude|opencode|codex` 显示「命令行」分段；打开后在 FG 区启动真实 CLI，继承真实环境、配置与 cwd。
- 安全边界：renderer 只能传 `agentId`；命令由 main 的 `RUNTIME_COMMANDS` 决定，不接受 renderer 指定 command/args/env。
- 输入/输出/resize/退出/重开：`claude` 在 2026-10-31 selftest 中实测 ready，显示 Claude Code TUI；切走/关闭会释放 pty 进程。
- 自检：`npm run pty-smoke`（Electron ABI 下的 node-pty）与 `npm run selftest:pty`（真实打开 claude 面板并截图 `selftest-cli.png`）。
- 打包后同样可用：`npm run package:app` 用 `asar.unpackDir=node_modules/node-pty` 保留原生模块。

## 打包

```bash
cd shell
npm run package:app
# 产物：dist-app/Agent Hub-darwin-arm64/Agent Hub.app
#       dist-app/Agent-Hub-<version>-arm64.dmg
```

当前为 **ad-hoc 签名、未公证**；对外分发需用自有 Developer ID 重新签名并 notarize。dmg 内附带 `README-FIRST.txt`。

- 默认映射：`dsh-main` → DeepSeek Harness（`com.deepseek.dsh`）。可在 `<AGENT_HUB_HOME>/shell-apps.json` 追加：
  ```json
  { "agent-id": { "appName": "App 名", "processName": "进程名", "bundleId": "com.example.app" } }
  ```
- 目标 App 自己的标题栏会占 FG 顶部约 28px；不做无边框/全屏改造。

## 运行

```bash
cd shell
npm install
npm start
```

- Electron 二进制下载失败时：`ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm install`
- 如果命令返回 0 但没有窗口，检查 `ELECTRON_RUN_AS_NODE` 是否被外部环境设为 1；`npm start` 已用 `env -u` 规避。
- 默认读 `AGENT_HUB_HOME`（默认 `~/.agent-hub`）下 `hub.json` 的 `id=human` token、`port`、`host`。
- 覆盖项：`AGENT_HUB_HOME` / `AGENT_HUB_URL` / `AGENT_HUB_TOKEN`。`serve --port` 不回写配置，换端口时请用 `AGENT_HUB_URL`。

## 自检

```bash
npm run hub-smoke   # headless：地址/token 解析 + REST + SSE 历史重放
npm run selftest    # 开窗、点开第一条线程、截图、输出状态 JSON
# 离线：
AGENT_HUB_URL=http://127.0.0.1:7999 AGENT_HUB_TOKEN=dummy npm run selftest
# 发言/回复/急停链路（假 Hub，不写真实数据）：
node scripts/fake-hub.cjs &
env -u ELECTRON_RUN_AS_NODE SHELL_SELFTEST=1 SHELL_SELFTEST_ACTIONS=1 \
  AGENT_HUB_URL=http://127.0.0.1:7799 AGENT_HUB_TOKEN=agtok_test_shell \
  ./node_modules/.bin/electron .
# 网页版：会真实加载 dsh-main 的 chat.deepseek.com
SHELL_SELFTEST_WEB=1 npm run selftest
# 指定侧栏 Agent 序号（0 human / 1 claude-consult / 2 claude-main / 3 dsh-main / 4 opencode-main）
SHELL_SELFTEST_WEB=1 SHELL_SELFTEST_WEB_AGENT=1 npm run selftest
# 桌面应用浮窗覆盖（会把 DeepSeek Harness 移到 FG 再还原，勿在正在用 DSH 时跑）
SHELL_SELFTEST_DESKTOP=1 npm run selftest
# CLI 面板：真实拉起 claude/opencode 并截图（会占用一个终端进程）
npm run selftest:pty
# 打包后的 app 自检（在 app 外执行；SHELL_SELFTEST_OUT 必须可写）
SHELL_SELFTEST=1 SHELL_SELFTEST_PTY=1 SHELL_SELFTEST_OUT=/tmp/agent-hub-selftest \
  "dist-app/Agent Hub-darwin-arm64/Agent Hub.app/Contents/MacOS/Agent Hub"
```

产物：`selftest-report.json`、`selftest-window.png`、`selftest-thread.png`、`selftest-agent.png`、`selftest-web.png`、`selftest-web-page.png`、`selftest-desktop.png`（均已 gitignore）。

## 已验证（2026-10-26，Electron 44.7.0 / Chrome 152 / Node 24）

- 真实 Hub（`127.0.0.1:7676`）：侧栏、频道事件流、线程详情（question + answer 两卡）、群主状态。实测时为 6 agents / 9 threads / 40 events，评审前已清空为 0 / 0 / 0 空态。
- UI 调整（2026-10-26 评审）：移除侧栏底部与状态栏；会话头并入消息流，作为吸顶标题；频道群聊消息改为左右气泡（human 在右、Agent 在左）；human 气泡悬停显示完整日期 + 编辑/复制，离开后 1.5s 收起（编辑=把文本带回输入框，不修改原消息）；急停保留在顶部工具栏。
- 群主巡检按钮门控：以 Hub `/v1/quorum/status` 的 `enabled` 为准，未启用时按钮置灰并在悬停时说明原因（用 class 而非 `disabled` 属性，否则提示弹不出来），点击只会写一条本地说明行，不会再打到后端拿 409。
- 网页版 WebContentsView：`chat.deepseek.com` 实测 `ready`，登录页完整显示；`claude.ai` 能加载（本地区域提示 "App unavailable in region"）。切「Agent 信息」隐藏、切回「网页版」复用原页面；打开 MCP 模态时原生视图隐藏、关闭后恢复；窗口截图包含原生网页层。
- 桌面浮窗覆盖：DeepSeek Harness 实测：目标窗口移到 FG 屏幕矩形（460,114 1003×752），原 bounds 在结束时还原（`restored: true`）；切 Agent 信息 active=false、切回 true；MCP 模态隐藏、关闭后恢复；整窗截图 2498×1680。自动跟随实测：壳移动 +40/+30 → 目标同步到 500,144；壳缩小 80×60 → 目标 923×692；目标窗口被拖 +30/+20、放大 +40/+30 → 600ms 内拉回 1003×752。辅助功能权限本机已授予（未授予路径只做了错误提示逻辑）。
- CLI 面板（2026-10-31）：`selftest:pty` 选择 `claude-consult`，`ptyTest.state.status=ready`、pid 有效，`cliText` 读到 Claude Code v2.1.309 的 TUI；关闭后 `closed`，无 ResizeObserver 报错。打包后的 .app 用同一 selftest 也通过（`SHELL_SELFTEST_OUT` 写到 /tmp）。
- 打包（2026-10-31）：`npm run package:app` 生成 `Agent Hub.app` + 162MB dmg；ad-hoc 签名通过；asar 解包 node-pty 后 pty 仍可用。
- SSE：假 Hub 建连后推 `group.message`，频道实时出现（`groupMessages: 1`）；断线补齐用 `/v1/events/history?since=`。
- 发言/急停 IPC：假 Hub 验证 `POST /v1/group/messages` 与 `POST /v1/stop`；返回结果回填 UI。
- 离线：Hub 不可达时不白屏，顶部红条 + 保留最后一次数据。
- 安全基线：`contextIsolation` + `sandbox` + `nodeIntegration:false`；网页版初始 URL 白名单；CSP 已加，渲染进程无 CSP/iframe 告警；Hub token 只在 main。

## 未验证 / 未实现

- 网页版的登录流程 / OAuth 弹窗（未输入任何账号，只验证了页面加载）。
- ChatGPT / Gemini / opencode 网页的逐家加载；Claude 被区域拦截，属于网络侧限制。
- 桌面浮窗：多显示器混合缩放、非标准窗口（无 `window 1`）、目标 App 全屏/特殊 Space、Windows/Linux；目前只映射了 `dsh-main`。
- dsh 本地 Web UI（`127.0.0.1:56932` 的 401）。
- **签名/公证**：当前 ad-hoc；对外分发需要 Developer ID。
- 对真实 Hub 的发言与线程回复（为避免污染现有群聊/线程，未写入真实数据）。
- 急停时确有会诊进程在跑（只验证了 `killed: 0` 路径）。

## 结构

```
src/main/index.ts        app 生命周期 + 自检
src/main/window.ts       BrowserWindow / preload / 单窗口
src/main/hub-client.ts   REST + SSE + 重连 + 配置解析（唯一持 token 的地方）
src/main/web-pane.ts     WebContentsView 网页版：分区/白名单/bounds/显隐
src/main/desktop-pane.ts 桌面 App 浮窗覆盖：open -b / AX 定位 / 还原 / 权限
src/main/cli-pane.ts     node-pty 托管真实 claude/opencode/codex
src/main/ipc.ts          IPC 白名单（含 webpane:* / desktoppane:* / ptypane:*）
src/preload/index.ts     contextBridge → window.shell
scripts/package-app.cjs  打包 ad-hoc 签名 .app + dmg
scripts/pty-smoke.cjs    Electron ABI 下的 node-pty 冒烟
scripts/fake-hub.cjs     SSE/动作链路的假 Hub
scripts/hub-smoke.cjs    headless 冒烟
```
