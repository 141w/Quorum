# Agent Hub — 跨厂商 Agent 协作总线 + 群主 Quorum

跨厂商 AI Agent 协作总线 + 群主 Quorum + Astryx 会诊界面 + Electron 壳。Hub 是事实源，壳只做展示与交互；群主由从源码构建的 **pi** 驱动，负责分诊、派发、贴条、升级给人，并可在受控条件下直连浏览器中继。

> **2026-12-12 当前状态（v0.3.0 Quorum，含 PR #1）**：入口是 React + Astryx 的 `web/app/`（`app.html`）；旧 `web/omb.html` 已废弃，仅作历史回落与 smoke 夹具。CLI 类 Agent 走系统默认终端原生贴合，内置 xterm/pty 已下线，产物为 `Quorum.app` / `Quorum-<ver>-arm64.dmg`（纯 JS，无原生模块，ad-hoc 签名）。
>
> 跨厂商互联：`POST /mcp`（HTTP JSON-RPC，`?profile=standard|direct` 工具集过滤）、会话级 Bearer、`delegate_task`（worktree 隔离）、`task_graph`、`thread_send` 四态、`thread_read` 分页、`outputSchema`、交接包，以及**多宿主路由**（委派到远端 SSH 主机执行）。
>
> 编排层新增：能力驱动 Provider（`capabilities` 六项 + 门禁）、声明式 Agent 目录（`src/agent-catalog.ts`）、任务执行图。完整安装、验证矩阵与已知限制见 [docs/DELIVERY.md](docs/DELIVERY.md)，文档导航见 [docs/README.md](docs/README.md)。

本目录在方案之上实现了：MCP stdio 垫片（任何支持 MCP 的 Agent 都能接入）、四个运行时（dsh / claude / codex / opencode）的配置安装/卸载/回滚、群聊式 CLI 日志与 SSE 事件流、急停、LaunchAgent 服务化与 `doctor` 自检、插件 SDK 与插件市场。

## 快速开始

```bash
npm install
npm run build            # Hub（tsc）
npm run build:web        # React/Astryx 前端 → web/dist/app.js
npm run build:plugin-sdk # 插件 SDK 与脚手架
npm run build:status     # Go 状态 sidecar（可选，壳需要）
# 或一次跑完所有构建与验证：npm run verify

# 0. 从 vendor/pi 源码构建 pi（只需一次；不调用本机全局 pi）
npm run build:pi

# 1. 启动 Hub（默认 ~/.agent-hub，端口 7676，只监听 127.0.0.1）
node dist/main.js serve
# 或安装成 LaunchAgent（登录/崩溃自动拉起；需先停掉手工进程）
node dist/main.js service install --home ~/.agent-hub
node dist/main.js doctor --home ~/.agent-hub

# 2. 注册一个会诊 Agent（无头 claude，已验证可用）
node dist/main.js agent add --id claude-consult --runtime claude --cwd "$PWD"

# 3. 创建群主 Quorum（pi 运行时；默认启用 auto 模式）
#    还没有 provider 凭据时加 --keep-disabled，配好凭据后再 quorum enable
node dist/main.js quorum init --model anthropic/claude-sonnet-4-5

# 4. 命令行直接求助（human 身份）
node dist/main.js ask --to claude-consult --q "会诊实例的超时强杀杀的是进程还是进程组？"

# 5. 看群聊 / 事件流
node dist/main.js chat                    # 合并群聊视图（频道 + 各线程）
node dist/main.js log --thread thr_xxxx
node dist/main.js log --follow            # 实时事件流（含 quorum.*）

# 6. 和群主说话
node dist/main.js say --text "@Quorum 看一下现在卡住的线程"
node dist/main.js quorum review           # 手动触发一次巡检
node dist/main.js quorum status

# 7. 急停：杀掉所有会诊实例与正在跑的群主巡检
node dist/main.js stop
```

群主要真正调用模型，需要给 pi 提供凭据。可以在壳的设置页填写 BaseURL + API Key + 模型名，也可以把 provider 环境变量写进 `~/.agent-hub/env`（`chmod 600`）；手工启动和 launchd 服务都会读取这个文件：

```bash
# ~/.agent-hub/env
OPENROUTER_API_KEY=...
# 或用 settings 写入 ~/.agent-hub/pi/models.json
```

群主不会使用本机 `~/.pi` 的配置：每次巡检都会设置 `PI_CODING_AGENT_DIR=~/.agent-hub/pi`。

## 群主 Quorum

> 命名：2026-10-26 起群主全量改名 **Quorum**（原名 steward）。`@Quorum` / `@steward` / 群里写“群主”都能唤起它。
> 兼容层：旧名 `steward` 在各处仍然有效——hub.json 旧配置键 `steward`、旧角色名、CLI `agent-hub steward …`、HTTP `/v1/steward/*`、旧事件名 `steward.*`；读取时统一归一成 `quorum`。

Quorum 不是“第二个会诊实例”，而是一个**只做决策、不直接执行**的协调者：

```
群事件 / 定时器 / @Quorum
        ↓
Steward 组装群状态快照（Agent、线程、最近消息、预算、事件）
        ↓
从源码构建的 pi（--print --no-tools --no-extensions --no-mcp）
        ↓  只输出 JSON
Hub 校验并执行：dispatch / note / close_thread / escalate
        ↓
审计事件 quorum.* + 群聊频道消息
```

**它能做什么**

- `dispatch`：把任务派给合适的成员。派发会自动建一条 `quorum -> 成员` 的线程，并在后台执行，不阻塞巡检。
- `note`：在线程里贴说明、补上下文、指出风险；不冒充被求助方作答。
- `close_thread`：关闭确实该结束的线程（只允许 `submitted` / `working`）。
- `escalate`：把必须由人拍板的事顶到群聊频道或线程里。
- 群聊频道发言：`say` 会作为群主公告写入群聊频道。

**它不能做什么（结构性限制）**

- 默认不能读写文件、执行命令、联网：pi 以 `--no-tools --no-extensions --no-mcp` 运行。
- 唯一例外是**可选的浏览器中继**（`quorum.browse.enabled=true`）：只挂 chrome-devtools-mcp，并经域名白名单 + 工具白名单 + 单次调用上限 + 审计日志四层闸门；默认关闭。
- 不能向自己、human 或其他群主派发；manual 目标只能升级给人。
- 不能绕过 Hub 的限额：跳数、预算、频率、并发、派发冷却、每小时派发上限都在 Hub 侧再次校验。
- 不会因为自己的动作再次触发自己：`quorum.*`（含旧名 `steward.*`）事件、群主自己发的群消息、群主自己建的线程都会被忽略。

**触发方式**

- 事件：manual 待回复、咨询失败/超时、`limit.hit`、群聊里 `@Quorum` / `@steward` / 句首“群主”。成功的 `consult.finished`、human 自己新建的线程、Agent 自己的群聊消息都会被忽略，避免自激。防抖默认 3 秒。
- 定时：内部 15s tick，但按 `intervalS`（默认 60s）+「是否存在未结束线程」判断，空闲时不调用模型。
- 手动：`agent-hub quorum review`（强制跑一次，即使没有未结束线程；仍要求 `quorum.enabled=true`）。

**两种模式**

- `auto`（默认）：动作直接执行。
- `suggest`：只记录 `quorum.suggested` 事件，不派发、不代答；适合先观察群主的判断质量。

**配置**（`~/.agent-hub/hub.json`，热重载）

```json
{
  "quorum": {
    "enabled": true,
    "agentId": "quorum",
    "mode": "auto",
    "model": "anthropic/claude-sonnet-4-5",
    "provider": "",
    "aliases": ["steward", "群主"],
    "intervalS": 60,
    "debounceMs": 3000,
    "reviewTimeoutS": 180,
    "maxActions": 3,
    "maxDispatchesPerHour": 20,
    "maxReviewsPerHour": 12,
    "maxMentionsPerHour": 30,
    "dispatchCooldownS": 600,
    "maxOpenThreads": 20,
    "maxSnapshotThreads": 30,
    "agentDir": "~/.agent-hub/pi",
    "cwd": "~/.agent-hub/quorum-workspace",
    "browse": {
      "enabled": false,
      "allowHosts": ["chat.deepseek.com"],
      "maxPerHour": 3,
      "maxToolCallsPerReview": 12,
      "chromeProfileDir": "~/.agent-hub/chrome-profile"
    }
  }
}
```

`agentDir` 是 pi 的隔离配置目录（默认 `<home>/pi`，**不读**本机 `~/.pi`），`cwd` 是 Quorum 的工作目录（默认空目录，避免读到项目上下文）。`model` / `provider` 为空时使用 pi 自己的默认模型与凭据。旧版 hub.json 里的 `steward` 配置键照样能读，写回时自动改成 `quorum`。

**巡检配额**：`maxReviewsPerHour`（默认 12）限制自动巡检，`maxMentionsPerHour`（默认 30）限制 @ 触发；手动 `quorum review` 不受小时配额阻断，但仍计入窗口。

### 群主浏览器中继（可选）

默认关闭。`quorum browse on`（或 `browse.enabled=true`）后，群主会额外挂载 chrome-devtools-mcp，用于读取指定网页：

- **域名白名单**：只允许 `browse.allowHosts` 里的域名，其余一律拒绝。
- **工具白名单**：只放行导航/读取类工具，不放行任意 JS 执行。
- **次数上限**：每次巡检最多 `maxToolCallsPerReview` 次调用，每小时最多 `maxPerHour` 次。
- **审计**：每次调用写 `<home>/browse-audit.log`，可回溯。

打开后群主就不再是「结构性无网络」，安全评估时请把它当作**有出网能力**的组件。

**日志与观测**

```bash
agent-hub chat                 # 群聊频道 + 所有线程消息的合并视图
agent-hub log --follow         # 实时事件流
agent-hub quorum status        # 最近一次巡检、执行/跳过数、派发窗口
```

群主相关事件：`quorum.review_started`、`quorum.review_finished`、`quorum.action`、`quorum.skipped`、`quorum.dispatch`、`quorum.dispatch_finished`、`quorum.dispatch_failed`、`quorum.suggested`、`quorum.escalate`、`quorum.error`（旧名 `steward.*` 仅存在于历史事件里）。

## 桌面壳（React + Astryx 会诊页）

唯一入口是 React + Astryx 的 `web/app/`（`web/app.html` + `web/dist/app.js`）。旧 `web/omb.html` / `omb.js` / `omb.css` 已废弃，仅作历史回落与 smoke 夹具。

壳只做视图层，数据全走 Hub 的 HTTP / SSE；renderer 不持 Hub token，所有写操作经 preload 桥。主窗口只加载本入口（`will-navigate` 白名单 + 拒绝新窗口），避免渲染层任意链接读到宿主机文件。

### 启动与打包

```bash
cd shell && npm run build && npm run start   # 开发态直跑（壳连本机 Hub）
cd shell && npm run package:app               # 打包 Quorum.app（hub 随包，可脱离仓库运行）
```

### 首次引导

首启弹出三步向导（`web/app/Onboarding.jsx`）：

1. **群主模型** — BaseURL / API Key / 模型。点「检测模型」会请求上游 `GET {base}/models`；没有 Key 时请求不带 `Authorization`（可能返回 401，属预期）。
2. **扫描本机 Agent** — 已安装的排前面，未安装的折叠进「支持的 Agent」。
3. **选择终端** — 只列本机已安装的终端。

「跳过引导」只在 localStorage 写 `quorum.omb.onboarded` 标记，不写空集合；侧栏「本机 Agent」来自 Hub 注册项 + 本机探测结果。**设置页目前没有重跑向导的入口**，需要重看引导请清掉该 localStorage 键后刷新。

### 侧栏

- **会诊**：恒定在顶部，进群聊视图。
- **本机 Agent**：来自 Hub 已注册 Agent + 本机探测候选（`useOmb.js` 过滤掉 `unregistered` 项），不是你手动维护的独立列表。
- 另有：搜索、未读提醒条、`⌘/Ctrl+B` 折叠成 rail、底部「插件市场」与「设置」入口。

### 设置页分区

实际是左侧四个 Tab（`web/app/SettingsView.jsx`）：

| Tab | 内容 |
| --- | --- |
| 通用设置 | 外观（跟随系统 / 浅色 / 深色）、默认终端（只列已安装）、清理历史、恢复出厂设置 |
| Agent 预设 | 已探测 Agent 与「支持的 Agent」，添加/移除、图标 |
| 模型 | 群主行为（启用、模式、巡检间隔、`maxReviewsPerHour`、`maxMentionsPerHour`）、多 Provider 管理、协议、密钥来源（环境变量或直填）、模型探测与目录 |
| 运行限制 | 线程跳数、会诊超时、每分钟派发上限、线程 token 预算、每 Agent 并发、回复字数上限 |

### 巡检

手动巡检目前走 CLI：`agent-hub quorum review`（机制见上文「群主 Quorum」）。自动巡检按 `intervalS` + 事件防抖运行。

> React 版顶栏（`ChatView.jsx`）只有模型胶囊、线程 chip、取消会诊、成员头像与急停，**没有巡检按钮**；preload 仍暴露 `quorumReview()`，但 UI 未接线。

### 图标体系

- UI 功能图标用 `@heroicons/react/24/outline`，传给 Astryx `<Icon>` 组件（`Sidebar.jsx` / `SettingsView.jsx` / `PluginMarketView.jsx`）。
- Agent 品牌图标用 `web/assets/` 的官方素材；Qoder / DSH Desktop 从本机 app bundle 的 icns 提取。
- 插件图标由插件清单提供，经 `window.__quorumPluginIcons`（`web/app/bridge.js`）注入。

### 多实例接入（per-agent MCP key）

每个 Agent 的接入键是 `quorum-<agentId>`，写进各自的运行时配置：

| 运行时 | 写入位置 | 说明 |
| --- | --- | --- |
| `dsh` | `~/.dsh/profiles/<profile>/cordis.patch.yml` | 插件 id 是 `agent-hub-<id>`，`serverName` 才是 `quorum-<id>` |
| `claude` | `~/.claude.json` 的 `mcpServers` | 默认 HTTP，可 `--transport stdio` |
| `codex` | `~/.codex/config.toml` | 写两段：`quorum-<id>`（`?profile=standard`）与 `quorum-<id>-direct`（`?profile=direct`）；仅支持 HTTP |
| `opencode` | `~/.config/opencode/opencode.json` | 支持 `--session-key` 做会话隔离；可 `--transport stdio` |

- 同一 runtime 的多个 Agent 各写各的键，互不覆盖；codex / dsh 用合并策略保留其他 Agent 的段。
- 旧版共享键（`quorum` / `agenthub` / `quorum-direct`）**只在 token 命中时**迁移；`quorum-*` 与其他 Agent 的会话隔离键一律保留，`agenthub` 别名会被删除。
- 删除 Agent：**设置页 / `DELETE /v1/agents/:id` 会同步摘除它的键**；CLI `agent-hub agent rm --id <id>` 目前只改 `hub.json`，需要再跑一次 `uninstall --agent <id>` 才不留孤儿。
- 写入后需要重启该 Agent 的会话才生效。

```bash
node dist/main.js install   --agent claude-consult --target dsh|claude|codex|opencode \
  [--transport http|stdio] [--profile desktop] [--session-key ID] [--dry-run|--print]
node dist/main.js uninstall --target claude [--profile desktop] [--session-key ID]
node dist/main.js rollback  --target claude [--profile desktop]
```

### 原生 pane 贴合

网页 / 桌面 / 终端三类原生视图按 renderer 上报的矩形贴合。窗口缩放、进出全屏、侧栏折叠都会重算，避免全屏后仍按旧坐标被主页面遮住。

### 跨平台打包（CI 骨架）

完整安装包仍只产 macOS；但三平台现在都能做**打包预检**，提前发现构建产物缺失：

```bash
npm run package:check   # 输出 JSON：platform / supported / electronVersion / artifacts / missing
npm run test:package    # 断言本机预检通过，并模拟 linux/win32 预检
```

- 预检检查：`shell/dist-electron/main/index.js`、`web/app.html`、`web/dist/app.js`，以及 `shell/package.json` 的 Electron 版本 pin。
- 非 darwin：`supported=false`、`missing=[]` 时退出码仍为 0——只证明「能构建出可打包产物」，不产安装包。
- `.github/workflows/package-matrix.yml`：PR（改到 shell/web/scripts/package 文件）或手动触发，在 `macos-latest` / `ubuntu-latest` / `windows-latest` 上跑 build + preflight。
- 完整 macOS 打包仍是 `npm --prefix shell run package:app`（ad-hoc 签名、不公证）。

### Windows / Linux 便携目录

不产安装包，但可以产出可直接运行的便携目录，用于跨平台验证与内部分发：

```bash
npm run package:portable -- --platform linux --arch x64
npm run package:portable -- --platform win32 --arch x64

npm run check:portable -- --dir shell/dist-portable/linux-x64/Quorum-linux-x64
npm run check:portable -- --dir shell/dist-portable/win32-x64/Quorum-win32-x64 --win32
```

- 产物：`shell/dist-portable/<platform>-<arch>/Quorum-<platform>-<arch>/`（已被 gitignore）。
- 包含：Electron 可执行文件、`resources/app.asar`（主进程 + React UI）、`resources/hub`（Hub + node-pty 依赖）。
- 状态服务二进制：有对应平台产物才带上；缺失时便携目录仍可用，状态服务降级。
- CI：`.github/workflows/package-matrix.yml` 的 `portable` job 在 ubuntu / windows runner 上真实产出并验收结构。

### 安装包（NSIS / AppImage / deb）

在**原生 runner** 上构建；macOS 本地没有 NSIS/wine 与 AppImage 工具链，不能可靠产出 Linux/Windows 安装包。

```bash
npm run package:installer -- --targets linux --arch x64   # AppImage + deb
npm run package:installer -- --targets win32 --arch x64   # NSIS

npm run check:installer -- --targets linux --dir shell/dist-installer/linux-x64
npm run check:installer -- --targets win32 --dir shell/dist-installer/win32-x64
```

- 产物：`shell/dist-installer/<platform>-<arch>/`（已被 gitignore）。
- 技术栈：AppImage 与 NSIS 用 electron-builder 26；deb 从 `linux-unpacked` 用 `dpkg-deb` 手工组装（electron-builder 的 deb 文件清单会漏 `extraResources`）。暂存逻辑与便携目录共用 `stage-app.cjs`。
- Hub 作为 `extraResources` 打进 `resources/hub`，`bin/` 从 asar 解包。
- CI：`.github/workflows/package-matrix.yml` 的 `installer` job 在 ubuntu（AppImage/deb）与 windows（NSIS）上真实构建并上传 artifact。
- 未做：代码签名、公证、自动更新、macOS dmg（已有的 dmg 通道需另外补）。

**未做**：代码签名与公证、Windows/Linux 原生面板行为回归。

**未做**：Windows/Linux 安装包（NSIS/AppImage/deb）、代码签名与公证、真正的跨平台原生面板。

## 测试

```bash
npm run check:live     # 本机可用性检查：起真 Hub → 委派 → 完成 → 回放会话输出
npm run check:packaged # 打包产物验收：用 .app 内自带 Hub 跑委派（需先 package:app:no-dmg）
npm run smoke          # 36 条无模型测试全绿，不消耗模型额度
npm run smoke:quorum   # 只跑群主测试（假 pi + 假 worker，含旧名兼容层）
npm run verify         # 完整本地验证：build + 插件 SDK/模板 + web/status 构建 + 全部 smoke + shell 冒烟
npm run e2e            # 端到端：真实 claude 会话经 MCP 调用 ask_agent，Hub 拉起无头会诊实例作答
npm run e2e:live:dry   # 真实互联 e2e 的 dry-run（不实际起模型）
```

`npm run smoke` 覆盖 36 条无模型测试：基础 / 群主 / 服务 / 守卫 / 状态 / 探测 / 会话 / 存储 / 委派 / 委派限额 / 续接 / 输出 / 唤醒解析 / 接力 / MCP-HTTP / MCP-shim / OMB / OMB-React / MCP-安装 / MCP-per-agent / Pi 扩展 / 插件（模板·市场·索引·监听）/ 能力 / Agent 目录 / 任务图 / 宿主路由 / 远端 worktree / 远端执行 / 宿主端到端 / 事件内核 / 事件归档 / 事件端到端 / 连接器 / 持久会话 / 会话回放 / 审批令牌 / eval-live。

`npm run test:eval` 跑 recorded-output 计分（默认 3 个用例、不发模型请求、不花额度）；`npm run test:eval-live` 用假模型子进程验证 live 通路；`npm run eval:live -- --cmd "<模型命令>"` 才会真实调用模型（stdin 进、stdout 出 JSON）。`--self-test` 验证计分器能识别错误输出。

群主测试用假 pi 覆盖：结构化动作解析、派发、重复派发拒绝、线程贴条、群聊公告、`@Quorum` / `@steward` 触发、`suggest` 模式、CLI 入口，以及 `vendor/pi` 构建产物可启动（无凭据时明确报 `No API key`，不烧额度）。

e2e 实测（2026-10-25，本机）：求助方 46s 内拿到答复，会诊实例 12.8s 返回，答案被求助方采纳；全程约 $0.30 模型费用。

真机实测（读真实 MCP 配置，不走临时配置）用 scripts/real-ask.mjs，数据见下文「真机实测」一节。

## 真机实测（2026-10-25，读真实 MCP 配置）

复现：`node scripts/real-ask.mjs --q "你的问题"`（不传 `--mcp-config`，让 claude 读真实 `~/.claude.json` 里装好的 agenthub 服务器）。

| # | 线程 | 求助方 → 会诊方 | 问题 | 结果 |
| --- | --- | --- | --- | --- |
| 1 | `thr_1e4247030001` | human → claude-consult（CLI） | P0 验收前最明显的 3 个风险 | 89.8s 返回，3 条风险全部属实，直接触发安全修复 |
| 2 | `thr_16bebd660009` | claude-main → claude-consult（真实 MCP） | P1 超时方案选 (a) 55s / (b) 异步轮询 / (c) SSE 推送 | 求助方会话 143.7s / $0.507，会诊 72.1s；选 (b)，附代码行号与改动顺序 |
| 3 | `thr_c961b1d20001` | claude-main → claude-consult（真实 MCP） | 怎么让 dsh 也成为会诊运行时 | 求助方会话 156.2s / $0.281；给出三条路径、代价排序、回滚方式与一条安全红线 |

对应方案 P0 验收三条：**求助方一分钟内拿到答复**——会诊实例本身 72–90s 返回（含模型思考），整条链路（MCP → Hub → 无头实例 → 回传）无自身延迟；**至少 2 次答复改变做法**——3/3 采纳（风险清单→安全修复、超时方案→(b)、dsh 路径→不新增 wakeSpec 分支）；**无失控循环**——会诊实例带 `--strict-mcp-config` 结构上无法再求助，全程无跨 Agent 递归。

实测中暴露并已修复的问题：求助方被「会诊中」429 拒绝后连续重试，曾留下 3 条没有下文的 `submitted` 线程（并发检查已提到建线程之前）；cwd 配置写错只报一句 `spawn ENOENT`（已加起飞前检查）；会诊失败曾被记成 `completed`（已改 `failed`）。

**当前运行状态**（2026-12-09 更新）：Hub 通过 LaunchAgent `com.agenthub.hub.a9352017ad` 常驻于 `127.0.0.1:7676`（home `~/.agent-hub`；`agent-hub service status` 查看）。浏览器中继默认关闭；DeepSeek 专用 profile 的登录态保留。打包产物 `Quorum.app` 由 `npm --prefix shell run package:app:no-dmg` 产出，已实测自包含（`Resources/hub` + `app.asar.unpacked/bin/quorum-status`），可脱离仓库运行。

| id | 角色 | 唤醒模式 |
| --- | --- | --- |
| `human` | 人类观察员（CLI 代问/代答） | manual |
| `claude-consult` | 无头 claude 会诊实例 | consult（已拉起成功） |
| `claude-main` / `dsh-main` / `opencode-main` | 三个运行时的求助方身份 | manual |
| `pi-consult` | pi 会诊实例（vendor/pi 源码构建，`--no-tools` 只读；模型走 OpenRouter 免费档 `poolside/laguna-s-2.1:free`；LaunchAgent 下 key 必须写入 `~/.agent-hub/env` 的 `OPENROUTER_API_KEY`） | consult（已实测：DSH 经真实 MCP `ask_agent` 提问，10–18s 返回） |
| `deepseek-web` | DeepSeek 网页版（人工中继：控制台开 `chat.deepseek.com` 提问，答案贴回线程） | manual（已实测：ask → pending → reply → completed） |
| `steward` | Quorum / 群主（vendor/pi 源码构建，只读决策；可挂 chrome-devtools-mcp 做浏览器中继，见下） | consult（`quorum.enabled` 可开；模型在设置页配 BaseURL + API Key + 模型名） |

> 三条链路已打通并实测（2026-10-26）：**DSH → pi-consult** 自动会诊（真实 MCP → Hub → spawn pi → OpenRouter → 答案写回线程）；
> **DSH → DeepSeek 网页版** 人工中继（pending 线程在控制台可见，选中线程即可回帖闭环）；**群聊频道**发言（`post_message`，`@Quorum` 可唤起群主）。
> 渲染存档：`docs/console-live-chain.png`。
>
> **群主浏览器中继（方案 C，2026-10-31 真机验收）**：`quorum.browse.enabled=true` 后，群主的那次巡检会带上 chrome-devtools-mcp，
> 能自己打开白名单里的网页版 AI、把问题送过去、把答案读回来，再用 `note` + `close_thread` 写回线程。开关用 `agent-hub quorum browse on|off`。
> 四层闸门：pi 参数只放行 `mcp__chrome_devtools__*`（内建工具与其它扩展全关）；`mcp.json` 的 `toolExposure` 只放行 10 个工具；
> `scripts/mcp-url-guard.mjs` 在 MCP 进程外拦导航域名、禁 JS 求值、`click` 永久拒绝、`press_key` 只允许 Enter、限制单次巡检调用数并写审计；提示词把网页正文定为不可信数据。
> 默认限额 3 次/小时、12 次工具调用/巡检；群主另有每小时自动巡检次数上限（默认 12，手动 review 不受阻断）。
> 已知结构性弱点：浏览器动作发生在群主的 pi 进程内，**Hub 无法事前拦截**，只能事后看审计——要事前拦截请用方案 B（Hub 持浏览器）。
> 详见 `方案C-群主直连浏览器中继.md`。
>
> 
> ### DeepSeek 网页版中继验收（2026-10-31 已跑通）
>
> 实测结果：群主用 `list_pages → new_page → take_snapshot → fill → press_key(Enter) → take_snapshot`，没有使用 `click`，
> 把「用一句话说明什么是幂等」送进 `chat.deepseek.com`，读回答案后在线程写 note 并 `close_thread(adopted)`。
> 线程 note 与 DeepSeek 页面上的回答一致，审计见 `~/.agent-hub/browse-audit.log`。
>
> 复现步骤：
>
> 1. **登录专用 profile**。必须用巡检同款的 `--password-store=basic` 启动，否则登录态（系统钥匙串加密）巡检读不到，页面会一直停在 `sign_in`：
>    ```bash
>    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
>      --user-data-dir="$HOME/.agent-hub/chrome-profile" \
>      --password-store=basic \
>      --no-first-run --no-default-browser-check \
>      https://chat.deepseek.com
>    ```
>    登录一次长期有效。登录后请 **Cmd+Q 退出这个 Chrome 实例**（不要只关窗口，否则 profile 锁还在）。
> 2. **打开「群主可上网」**：设置 → 群主 Quorum → 浏览器中继（方案 C）→ 允许群主上网 → 保存配置。
> 3. **开一条中继线程**：
>    ```bash
>    agent-hub ask --to deepseek-web --q "用一句话说明什么是幂等" --home ~/.agent-hub
>    ```
> 4. **触发巡检**：`agent-hub quorum review --wait --home ~/.agent-hub`（或壳里点「立即巡检」）。
> 5. **看结果**：线程里出现 `[网页版代答 · chat.deepseek.com · 时间]` 开头的 note，状态变 canceled + resolution=adopted；
>    `~/.agent-hub/browse-audit.log` 有每一步的放行/拒绝审计行。
>
> 实测 `step-3.7-flash` 可以走完整套多步操作；如果某次它只升级不浏览，可把 `quorum.browse.model` / `browse.provider`
> 指到强模型，只有需要上网的那次巡检会用它，平时仍是 step-3.7-flash。验收后默认保持关闭：`agent-hub quorum browse off`。
> 

MCP 垫片已写进三个真实配置（写入前均已备份，`rollback` 可一键恢复）：`~/.claude.json`、`~/.dsh/profiles/desktop/cordis.patch.yml`、`~/.config/opencode/opencode.json`。重启对应会话后，那个 Agent 就拥有 `ask_agent` 工具。

> 2026-10-26 项目目录改名（`Agent-Hub` → `Quorum`）后已修正所有过期路径：`hub.json` 里各 Agent 的 `cwd` 与 Quorum 的 pi 可执行文件路径、三家 MCP 配置里的垫片路径均指向当前仓库；Agent token 未变，无需重新 install 以外的操作。
>
> 2026-10-26 群主全量改名 steward → Quorum：默认 agentId、CLI 子命令、HTTP 端点、事件名、配置键统一为 quorum；steward 作为旧名在配置键 / 角色 / CLI / HTTP / 事件名 / @提及 六处保留兼容。已注册 Agent 的 id 未改（保留历史线程归属），displayName 已是 Quorum。

## 架构（对应方案 4.1）

```
Agent A（dsh / claude / codex / opencode / Warp 内的 CLI）
   │  MCP over stdio（垫片 dist/mcp-shim.js）或 HTTP POST /mcp
   ▼
Hub 守护进程（node dist/main.js serve，127.0.0.1:7676）
   ├─ HTTP REST + SSE
   │    /v1/ask /v1/reply /v1/threads/*（close|cancel|note|send|handoff）
   │    /v1/events[/history] /v1/group/* /v1/quorum/* /v1/steward/* /v1/stop /v1/config
   │    /v1/sessions（会话令牌） /v1/delegate /v1/tasks[/:id] /v1/hosts
   │    /v1/agents /v1/maintenance/* /v1/plugins/* /mcp
   ├─ Router：ask/reply/群聊/贴条，以及 ask 路径的跳数/预算/频率/并发限制
   ├─ Orchestrator：delegate_task、task_graph、thread_send 四态、outputSchema、pending_request
   │    └─ Session caps（read/orchestrate/submit/write 分级鉴权）
   ├─ HostRouter：local / ssh 宿主解析与命令包装（多宿主路由）
   ├─ Quorum：群状态快照 → pi 决策 → Hub 校验并执行（dispatch/note/close/escalate）
   ├─ Waker：spawn 无头会诊实例或群主巡检，独立进程组，超时 SIGKILL 整组
   ├─ Store：SQLite（node:sqlite，无原生依赖）
   │    threads/messages/group_messages/events/delegations（含 host、worktree_base）
   ├─ AgentCatalog：声明式 Agent 目录，host-discovery 从中派生探测项
   └─ Adapter：每种运行时一套 wake 命令模板
        ├─ 会诊实例 B（claude -p 无头 / dsh headless / codex exec / opencode run …）
        └─ 群主（vendor/pi 源码构建的 pi --print，只读、无工具）
```

## MCP 工具（17 个：/mcp HTTP 端点与 stdio 垫片同一份目录）

兼容工具面（ask_agent 体系）：

| 工具 | 说明 |
| --- | --- |
| `list_agents` | 列出可求助的 Agent（id、运行时、擅长、模式） |
| `ask_agent` | 一次性问答：结构化上下文包 + 异步不阻塞（返回 thread_id 后 check_thread 取结果）；传 `thread_id` 可续接已有线程 |
| `check_thread` | 查询/长轮询线程（wait_s 最大 25s） |
| `reply` | 线程内作答（被求助方 / 人工贴回网页版 AI 的答案） |
| `post_message` | 群聊发言：带 `thread_id` 贴到线程，不带则发群聊频道；`mentions: ["quorum"]` 触发群主 Quorum |
| `close_thread` | 记录 adopted/rejected，统计采纳率 |

编排工具面（吸收 T3 Code Orchestrator，2026-11-22 上线）：

| 工具 | 说明 |
| --- | --- |
| `orchestrator_capabilities` | 能力自省：所有非 Quorum 的**已配置** Agent、运行模式、解析后的 `capabilities`（steer/sessionResume/worktree/structuredOutput/mcp/fork）、限额。不做「是否已安装/已登录」探测 |
| `delegate_task` | 委派子任务：role（implementation/research/review/design/test/general）、isolation（shared/worktree）、outputSchema、clientRequestId 幂等、mode（wait/async） |
| `task_status` | 任务单：状态、答复、待决问题、结构化输出、worktree、session_id、graph（parent/children） |
| `task_cancel` | 取消任务：杀进程、清队列、回收 worktree |
| `task_graph` | 委派任务父子关系图：返回 tasks 与 parent→child 边；仅返回调用方参与的任务，可传 root_task_id 只看一条链 |
| `thread_send` | 多轮追问四态：auto / queue / steer（不支持时回落 queue 并如实告知）/ restart |
| `thread_read` | 游标分页读线程（cursor 取上一页 nextCursor） |
| `thread_wait` | 长轮询等终态（≤25s）；服务端短间隔轮询 store，调用方无需自己 sleep |
| `submit_output` | 按 outputSchema 提交结构化结果；失败返回字段级错误可重交 |
| `pending_request` | 子任务反向提问：read 取问题 / respond 代答并唤醒续跑 |
| `handoff_create` | 跨厂商便携上下文包：16000 token 预算内确定性提取，附 `<quorum-thread://thr_xxx>` 引用 |

## 编排内核 v2（吸收 T3 Code 互联技术）

Hub 现在同时提供两条传输、一份工具目录与分发逻辑：

- **HTTP MCP**：`POST http://127.0.0.1:<port>/mcp`（JSON-RPC 2.0：initialize / ping / tools/list / tools/call）。
- **stdio 垫片**：`agent-hub mcp`，把同样的调用转发给 `/mcp`（不重复实现工具）。

### 会话级动态令牌

`POST /v1/sessions`（静态 Agent token 调用）签发绑定 `(sub, parentThread, capabilities, exp)` 的 Bearer 令牌：
HMAC-SHA256 签名，secret 落 `<home>/session-secret`（0600），TTL 60–3600s。能力分四级：
`read` / `orchestrate` / `submit` / `write`，每个工具按 cap 鉴权；静态 token 视为全能力（已安装的 MCP 配置不受影响）。
会话令牌不能再次签发会话令牌（禁止逐级提权链）。

**按 action 提权**：`pending_request` 声明 `cap: 'read'`，但 `action: 'respond'` 在 HTTP 层额外要求 `submit`，只读令牌不能代答。

**线程绑定**：会话令牌绑定的父线程会约束 `thread_send` / `delegate_task`。REST `/v1/delegate` 校验 `parentThreadId`；MCP 守卫按工具选择字段（`delegate_task` 用 `parentThreadId`，`thread_send` 用 `thread_id`），缺省继承绑定线程，显式不同则拒绝。该路径已纳入安全边界，并有回归测试覆盖。

### delegate_task 的硬规则

- **幂等**：`clientRequestId` 同一 `(发起方, 键)` 只建一单，重试返回原收据（`receipt: true`），不会重复拉起子任务。
- **能力门禁**：目标 Agent 的 `capabilities.worktree` 为 false 时禁止 `isolation: "worktree"`（400 capability_unsupported）。
- **能力解析**（`src/config.ts resolveCapabilities()`）逐项规则不同：
  - `steer` = 显式 `capabilities.steer` ?? `wake.steerable`。**目录里的 steer 只是展示元数据，不参与推断**——否则以 stdin EOF 结束的 CLI 会被误判可 steer 而永不退出。
  - `sessionResume` / `worktree` = 显式 ?? agent-catalog ?? 运行时推断（claude/codex/opencode/pi 推断 worktree）。
  - `structuredOutput` = 显式 ?? `wakeMode === 'consult'`；`mcp` / `fork` 默认 `false`，必须显式声明。
- `makeAgent` 保留原始 partial 声明，不把推断默认值固化进 hub.json；`orchestrator_capabilities` 输出解析后的完整结果。
- **权限天花板**：发起方自身是只读运行时（wake 禁工具）时，写角色（implementation/test）必须 `isolation: "worktree"` 物理隔离，否则 403。
- **Worktree 隔离**：`.agent-hub/worktrees/<taskId>` 基于当前 HEAD 切 detached worktree，子任务在其中真改代码跑测试，收尾回收 `git diff --stat` 与改动文件清单；非 git 目录明确报错并提示改用 `shared`。
- **禁止轮询**：`mode: "wait"` 超时不杀任务，返回 `{ waitTimedOut: true, next: "wait_for_wakeup" }`；完成与待决问题都走事件（SSE）通知。
- **结构化契约**：`outputSchema` 追加进子任务提示词；子任务可调 `submit_output` 提交，Hub 校验通过才记为有效输出；没提交时从答复里的 json 代码块兜底提取并校验。
- **反向提问上浮**：子任务用 `[[QUESTION]]{...}[[/QUESTION]]` 标记阻塞问题，Hub 立即中断父线程等待（`hasPendingQuestion: true`），父方或人类 `pending_request(respond)` 代答后续跑。

### 决策事件内核（事件溯源）

委派决策现在同时落两份数据：**投影**（`delegations` / `threads`，供查询）与**事件日志**（`decision_events`，append-only 事实源）。

```
命令（delegate_task / thread_send / 群主动作）
   ↓  校验一次
EventSink.commit()  单事务：decision_events + 投影 + command_receipts + effect_outbox
   ↓
EffectWorker 每 2s 排空 outbox（at-least-once，最多重试 5 次后进死信，行永不删除）
```

- **幂等**：`commandId` 由 `(kind, aggregateId, businessKey)` 哈希得出；重复提交返回原回执（`status: replayed`），不再追加事件。
- **可重放**：`agent-hub events rebuild` 把事件重放成投影；`--reset` 先清空 `delegations` 再建，`--dry-run` 只报告事件条数。
- **可审计**：`agent-hub events log [--since N] [--limit N]` 查看决策事件流；消息与群主动作成功执行后同样入日志。
- **不破坏旧库**：首次启动若事件日志为空，会把现有 `delegations` 补成 `delegate.created` 基线，历史不丢。

```bash
agent-hub events log --limit 20          # 看最近的决策事件
agent-hub events actions --limit 20      # 看群主动作投影
agent-hub events rebuild --dry-run       # 先确认事件条数
agent-hub events rebuild --reset         # 重建投影（先备份 hub.db）
agent-hub events archive --keep-days 30  # 归档窗口外事件（默认 dry-run）
agent-hub events archive --keep-days 30 --apply  # 写 JSONL 并删除主库事件
```

**覆盖范围**：`delegate.created/assigned/completed/failed`、`thread.message`（question/answer/note）、`quorum.action`（dispatch/note/close/escalate）。投影重建覆盖 `delegations` / `threads` / `messages` / `quorum_actions`；审计 `events` 表与决策事件是两套日志，重建不会触碰前者。重建前请备份 `~/.agent-hub/hub.db`。

**日志增长**：`events archive` 先把窗口外事件写成 JSONL（默认 `<home>/archives/`），再删主库行；`command_receipts` 与 `effect_outbox` 始终保留，前者维持幂等、后者保住未完成副作用。默认 dry-run，必须显式 `--apply`。

### Bot / Webhook 连接器（入站 + 出站回帖）

外部平台（Slack / GitHub / Linear 或自建服务）可以用共享密钥签名后触发 Agent，**不需要把 Agent token 交给第三方**。

```json
{
  "connectors": [
    { "id": "slack", "kind": "webhook", "agentId": "slack-bot", "secret": "<至少 16 字符的随机串>" }
  ]
}
```

`agentId` 必须是已注册的成员 Agent；连接器只以它的身份执行，不能提权。

```bash
# 请求体
# { "action": "ask", "to": "worker", "question": "..." }
# { "action": "delegate", "to": "worker", "task": "...", "mode": "async" }
#
# 签名：HMAC(secret, "<timestamp>.<raw_body>")
# 头：X-Quorum-Timestamp: <unix 秒>
#     X-Quorum-Signature: sha256=<hex>
```

**安全边界**：

- 签名覆盖 **timestamp + 原始 body**，用 `timingSafeEqual` 比较；时间戳偏移超过 5 分钟拒绝。
- 同一 `(connector, signature)` 在窗口内只接受一次，重放返回 409；重放缓存落 SQLite，**Hub 重启后仍生效**。
- 未知连接器 404；签名错误统一 401，不区分「签名错」与「密钥错」。
- 连接器密钥写在 `hub.json`（0600），`GET /v1/config` 不返回它。
- 连接器触发的 `ask` / `delegate` 仍走 Router/Orchestrator 的速率、并发、权限与预算闸门。

**当前边界**：入站触发与**签名出站回帖**已做；平台专用适配器、Bot 的 SOUL/记忆、平台 OAuth、`pending_request` 提问卡回投仍未做。

### 审批令牌（移动审批核心）

`pending_request` 的问题可以换成一个**短期、一次性**令牌，让手机或外部审批页在**不持有 Agent token** 的情况下作答。

```bash
# 1) 人类为某个待回答任务签发令牌（需要 Agent token）
curl -s -X POST http://127.0.0.1:7676/v1/approvals \
  -H 'Authorization: Bearer <human-token>' -H 'Content-Type: application/json' \
  -d '{"task_id":"task_xxx"}'

# 2) 手机/外部页查看（令牌本身就是凭证，无需其他头）
curl -s http://127.0.0.1:7676/v1/approvals/apv1.<token>

# 3) 回答：首答生效
curl -s -X POST http://127.0.0.1:7676/v1/approvals/apv1.<token> \
  -H 'Content-Type: application/json' -d '{"text":"批准","by":"phone"}'
```

- 默认 15 分钟过期；同一任务新建令牌会吊销旧令牌。
- 只存 token 的 sha256，不存明文；回答后状态变 `answered`，第二次回答返回 409。
- 回答成功后会走正常的 `pendingRequest(respond)`：唤醒子任务继续执行。
- 任务被正常代答/取消时，未使用的令牌自动吊销。

**当前边界**：只有令牌与 HTTP 接口；**没有设备配对、推送（APNs/FCM）、Cloud Relay**。所以它是「移动审批可用的服务端核心」，不是完整移动端。

#### 出站回帖

连接器可配置 `replyUrl`；入站请求带 `reply_ref` 时，Hub 会把该线程里** Agent 的答复**签名 POST 回去：

```json
{ "id": "slack", "kind": "webhook", "agentId": "slack-bot", "secret": "<同一密钥>", "replyUrl": "https://example.com/quorum/reply" }
```

```bash
# 入站时带 reply_ref
# { "action": "ask", "to": "worker", "question": "...", "reply_ref": "msg-42" }
```

- 出站与入站用**同一 HMAC secret**；接收方可按 `X-Quorum-Timestamp` + 原始 body 验签。
- 只回投 Agent 的 `answer`；入站 question / note 不回，避免回声。未带 `reply_ref` 或未配 `replyUrl` 的线程不外发。
- 投递失败进 `connector_outbox`，每 3s 重试，最多 5 次后进死信；行永不删除。



### 持久会话（Hub 重启不中断）

本地、非 steer 的会诊/委派回合不再由 Hub 直接持有子进程：

```
Hub → detached supervisor（<home>/sessions/supervisor.mjs）→ CLI 子进程
        ├─ 提示词写 <id>.prompt，作为子进程 stdin
        ├─ stdout / stderr 落文件
        └─ 退出时原子写 <id>.exit.json
```

- **Hub 崩溃/重启**：子进程继续跑；新 Hub 启动时扫描 `sessions/*.json`，打印「已接管 N 个未完成的持久会话」，等子进程结束后照常收尾。答复与事件只写一次。
- **正常退出**：`SIGTERM` 时保留持久会话，留给下个 Hub 接管；`agent-hub stop`（急停）、`task_cancel`、`restart` 仍杀 supervisor 进程组。
- **文件清理**：启动时调用 `sessions.prune(7)`，清掉 7 天前的会话文件。
- **失败关闭**：supervisor 消失但没有退出标记时，返回失败而不是假装成功。

#### 真 TTY（`node-pty`，实验）

Agent 的 `wake.pty=true` 时，本地非 steer 回合走 `node-pty` supervisor：子进程拥有真实 PTY（`process.stdin.isTTY === true`），Hub 重启后可重连 socket。

```bash
agent-hub agent add --id claude-consult --runtime claude --pty
```

- PTY supervisor 输出落会话文件；socket 支持 `PING` / `WRITE <base64>` / `RESIZE cols rows`。
- `Waker.steer()` 对 PTY 会话直接写 TTY，不需要 `steerable` 声明。
- **当前验收环境无 PTY 设备**：本机测试验证优雅失败；CI runner 同样无 PTY，测试明确 SKIP；真 TTY 需在有 PTY 的本机终端验收。
- 影响：项目不再是零原生依赖；`node-pty` 是可选平台能力，打包时需带对应架构的 prebuild。

**传统会话边界**：不启用 `wake.pty` 时仍是进程级持久化，不是终端 PTY——没有 scrollback、没有热重放缓冲、没有多端 attach。远端 SSH 回合仍是原来的同步包装（不持久）。

#### 会话输出回放 API

持久会话的 stdout/stderr 在回合结束后仍保留（`sessions.prune(7)` 清 7 天前文件），可按字节偏移回放：

```bash
# 列出会话（人类 token）
curl -s http://127.0.0.1:7676/v1/sessions?limit=20 \
  -H 'Authorization: Bearer <human-token>'

# 按偏移读取 stdout；nextOffset 用于续读，eof=true 表示读完
curl -s 'http://127.0.0.1:7676/v1/sessions/sess_xxx/output?offset=0&limit=4096' \
  -H 'Authorization: Bearer <human-token>'

# 单条会话详情
curl -s http://127.0.0.1:7676/v1/sessions/sess_xxx \
  -H 'Authorization: Bearer <human-token>'
```

CLI 等价命令：

```bash
agent-hub sessions list --limit 20
agent-hub sessions output sess_xxx --offset 0 --limit 4096
```

**边界**：只读回放，不是交互式 attach；`status` 可能是 `running` / `exited` / `lost`（supervisor 消失且无退出标记）。非人类 token（成员/会话令牌）访问返回 403。



### 多轮续接与会话恢复

`thread_send` 四态：`auto`（空闲直接发/运行中排队）、`queue`（排到当前轮后）、`steer`（仅对声明 `steerable` 的运行时透传 stdin，否则回落 queue 并返回原因）、`restart`（杀当前轮用新指令重开；旧轮的迟到输出由世代守卫挡掉，不污染线程）。
会话恢复：续接条件是「线程已有 `sessionId`」且「`capabilities.sessionResume` 为真」，满足时注入 `--resume <session_id>`。

注意当前**只有 `claude-json` 解析路径会提取并落库 `session_id`**；其他运行时即便显式声明 `sessionResume`，没有 sessionId 也只能降级为「上一轮结论摘要 + 新指令」的 portable 续接（与 T3「无原生 fork 时用 portable context」一致）。

### 跨厂商上下文接力

`handoff_create` 不调大模型：16000 token 预算内确定性提取原始需求、最近问答对、关键命令结果行（长条压到 240 字符）与文件清单，
附 `<quorum-thread://thr_xxx>`；被省略的原文随时用 `thread_read` 按游标取回。

### 本机探测（Phase 1 数据面）

`GET /v1/hosts`（human）与 `agent-hub hosts [--json]`：扫描本机终端（Warp/WarpOss、iTerm2、Ghostty、Wave、Terminal.app）、
Agent CLI（claude/codex/opencode/pi/dsh/gemini/qwen/crush）、桌面候选（Qoder / DSH Desktop / Codex Desktop）与**已信任插件的 detect 候选**，30s 缓存。

CLI Agent 目录是声明式单一事实源 `src/agent-catalog.ts`（id / command / aliases / runtime / detectArgs / capabilities），新增一种 Agent 只需追加一条；`host-discovery.ts` 从目录派生探测项。目录里的 `capabilities` 只含 `steer` / `sessionResume` / `worktree` 三项**展示元数据**，是否真的可 steer 仍以 `wake.steerable` 或显式 `capabilities.steer` 为准。

默认终端存 `hub.json` 的 `shell.defaultTerminal`（`PATCH /v1/config` 修改），壳的设置页「本机探测」分区可视化管理与选择。

### 多宿主路由（远端 SSH 执行）

借鉴 Orca 的 `local/ssh:/runtime:` 宿主路由：委派任务可以指定在远端 SSH 主机上执行，而不是只在本机。

在 `hub.json` 声明宿主（首项恒为 `local`，无需手写）：

```json
{
  "hosts": [
    { "id": "build-box", "kind": "ssh", "target": "dev@10.0.0.5", "cwd": "/srv/app", "displayName": "构建机" }
  ]
}
```

`delegate_task` 增加 `host` 参数：

```json
{ "to": "claude-consult", "task": "跑一遍集成测试", "isolation": "worktree", "host": "build-box" }
```

**行为约定**

- 未指定 `host` 时走本机，行为与之前**完全一致**（本地路径连 `spawn` 参数都不变）。
- 远端执行把唤醒命令包装成 `ssh <硬化选项> -- <target> "cd '<cwd>' && <env 前缀> '<cmd>' '<arg>'"`。注意 `--` 在 **target 之前**（OpenSSH 遇首个非选项即停止解析，`--` 放后面会被当成远端命令）。提示词仍走 stdin；命令与参数做 shell 单引号转义。
- 一律带 `-o BatchMode=yes -o ConnectTimeout=5`：**禁止交互式密码提示**，连不上立即失败并把 stderr 尾部写进线程答案，不会挂起巡检。因此要求预先配好 SSH key（`ssh-copy-id` 或 `~/.ssh/config`）。
- 主机键策略为 `StrictHostKeyChecking=accept-new`（首次连接自动信任新主机键）：这是**已知的 MITM 权衡**。高安全场景请先把目标主机键写入 `~/.ssh/known_hosts`（`ssh-keyscan host >> ~/.ssh/known_hosts`），此后主机键变化会直接拒绝。默认另加 `PermitLocalCommand=no`、`ClearAllForwardings=yes`、`ControlPath=none`、`SendEnv=-*`，禁止 `~/.ssh/config` 本地命令与转发、避免本地环境泄漏到远端。
- `agent-hub hosts --no-probe` 可跳过远端可达性探测（脚本/壳层轮询 `--json` 时用）；跳过时 `reachable` 为 `null`（未探测），与探测失败 `false` 明确区分。
- 未知宿主 id 明确返回 `400 host_not_found`，**不静默降级到本机**——静默降级会让「以为跑在远端」的任务实际改坏本地文件。
- `isolation: "worktree"` 在远端同样生效：`git worktree add` 在远端的 `cwd` 上执行，worktree 路径也是远端路径。
- `task_status` 总返回 `host`；`delegate_task` 在正常异步/完成路径返回 `host`，但**幂等重放与 wait 超时路径不带**该字段。
- `agent-hub hosts`（交互）逐条探活：`[x]` 可达 / `[ ]` 不可达附原因 / `[?]` 未探测。`hosts --json` **默认不探活**（需显式 `--probe`），未探测时 `reachable: null`。`GET /v1/hosts` 只返回 `configuredHosts` 元信息，不探活。

**已知限制**：

- 远端宿主上的 `steer` 依赖该 CLI 本身支持 stdin 长连接；会话 `--resume` 目前只对本机 claude 验证过，远端未验证，能力声明不谎报。
- 远端暂不支持 `pi` 运行时（其 MCP 扩展路径与 `QUORUM_MCP_*` 回调地址都在 Hub 本机，远端无法使用）——调用会明确报错而不是静默退化成无回调回合。
- 远端回合超时只会杀掉本地 `ssh` 客户端，远端进程可能残留（持有 worktree/branch）；不使用 `timeout` 包远端命令，因为 macOS 远端默认无 GNU `timeout`，强加会破坏所有远端委派。
- 普通远端命令会把 `cwd` 的 `~` / `~/` 展开成远端 `$HOME`；但**远端 `worktree` 隔离要求 `hosts[].cwd` 是绝对路径**（明确拒绝 `~`），否则 `git worktree add` 会把路径当相对路径，建在工作区的字面 `~` 目录里。
- `HostSpec` 只有 `id / kind / target / cwd / displayName`，**没有 `wake` 字段**；要指定远端可执行文件请在 Agent 的 `wake.command` 写绝对路径。
- **性能**：远端 git 操作（`worktree add` / `diff` / `status`）与宿主探活都用同步 `execFileSync`——git 单次上限 120s、探活默认 5s。一个慢或挂死的远端会在该次委派/取消期间阻塞 Node 事件循环（SSE、健康检查、其他 MCP 调用一起卡住）。生产环境请给远端配置可达 `cwd` 与稳定网络；脚本轮询用 `hosts --json`（默认不探活）。后续可改异步 `execFile` 并行化。
- **stderr 不回传**：普通失败只回「执行失败：…」摘要；只有「会诊实例无输出」兜底文案才附 `stderr` 尾部 300 字符，排查远端问题请直接手动跑一次 `ssh`。
- **远端 PATH**：`ssh host '<cmd>'` 是非登录 shell，不会 source `~/.zshrc`/`~/.bash_profile`；用 nvm/asdf/volta 安装的 `claude`/`codex` 可能不在该 PATH 上（表现为 `exit=127 command not found`）。请在 Agent 的 `wake.command` 里写绝对路径，或把命令软链到远端系统 PATH（`HostSpec` 本身没有 wake 字段）。
- **远端诊断**：`isGitRepo` 在远端把连不上/超时/认证失败都归为「不是 Git 仓库」，报错可能与真相不符；排查时先用 `agent-hub hosts --probe` 确认宿主可达与 cwd 正确。

## 插件与 SDK

Agent 状态接入可以做成插件，不必改 Hub 源码。协议 v1：**stdio + JSON Lines + JSON-RPC 2.0**，方法只有 `initialize` / `status` / `shutdown`。

### 两种模板

```bash
npx create-quorum-plugin my-agent --template status   # Node sidecar + SDK，可主动上报状态
npx create-quorum-plugin my-agent --template probe    # 只读声明式探针，不常驻进程
```

最小 sidecar 插件：

```js
import { runPlugin } from '@quorum/plugin-sdk';

runPlugin({
  runtime: 'my-agent',
  async status({ agents }) {
    // 判断不了就返回 null，不要猜 busy
    return null;
  },
});
```

### 安装与信任

```bash
agent-hub plugin add .            # 加入本地插件目录
agent-hub plugin trust <id>       # 标记可信（哈希校验）
agent-hub plugin list             # 查看已安装与状态
agent-hub plugin remove <id>
```

- 单一事实源是 `<home>/plugins/<id>/plugin.json` + `plugins-lock.json`；清单与入口都做哈希校验，篡改即视为不可信。
- 状态取值只有 `busy` / `waiting` / `idle`；stdout 只允许 JSON-RPC 帧，日志必须走 stderr。
- 插件崩溃或超时不拖垮 Hub：按失败降级，保留其他 Agent 的状态。
- 侧栏底部「插件市场」可浏览/安装/评分；评分与吊销列表走 `/v1/plugins/*`。

详见 [packages/plugin-sdk/README.md](packages/plugin-sdk/README.md)、[packages/create-quorum-plugin/README.md](packages/create-quorum-plugin/README.md) 与 [docs/PLUGIN-ARCHITECTURE.md](docs/PLUGIN-ARCHITECTURE.md)。

## 接入（install，支持 dry-run / 卸载 / 回滚）

支持 `dsh` / `claude` / `codex` / `opencode` 四种运行时；默认写 HTTP MCP，claude / opencode 可 `--transport stdio` 兼容老客户端，codex 仅 HTTP。

```bash
node dist/main.js install --agent claude-consult --target dsh     --profile desktop [--dry-run]
node dist/main.js install --agent claude-consult --target claude
node dist/main.js install --agent claude-consult --target codex
node dist/main.js install --agent claude-consult --target opencode
node dist/main.js uninstall --target claude
node dist/main.js rollback  --target claude
```

- **dsh**：在 `~/.dsh/profiles/<profile>/cordis.patch.yml` 追加 managed block（`@deepseek-ai/dsh-mcp-client`，transport: stdio）。
- **claude**：写 `~/.claude.json` 的 `mcpServers.quorum-<agentId>`。
- **codex**：写 `~/.codex/config.toml` 的 `[mcp_servers.quorum-<agentId>]` 与 `-direct` 两段。
- **opencode**：写 `~/.config/opencode/opencode.json` 的 `mcp.quorum-<agentId>`，支持 `--session-key`。

每次写入前自动备份为 `<文件>.bak-agenthub-<时间戳>`，`rollback` 一键恢复。详见上文「多实例接入」。

## 安全机制（方案 5，MVP 已实现部分）

| 风险 | 现状 |
| --- | --- |
| 互相 @ 死循环、成本失控 | 跳数上限 4、每线程 token 预算 200k、每 Agent 10 次/分钟、每 Agent 同时 1 个会诊；超限挂起线程并记事件 |
| 会诊实例误改文件 | claude 会诊实例默认 `--strict-mcp-config` + `--disallowedTools Edit,Write,NotebookEdit,Bash,WebFetch,WebSearch,Task,ToolSearch`；提示词模板声明只读。**不再设 `--max-budget-usd`**（0.5 美元会截断长任务），成本靠线程 token 预算与超时控制 |
| 写角色越权 | 只有 `role: implementation/test` **且** `isolation: worktree` 时，Hub 才临时去掉写工具禁用并加 `--permission-mode acceptEdits`；改动被限制在该 worktree 内 |
| Hub 被本机其他程序滥用 | 只监听 127.0.0.1；每个 Agent 独立 token；无/错 token 一律 401；token 只走 Authorization 头（query 传 token 已禁用，避免进日志）；`/v1/agents` 列表不回传 token，只在注册那一刻返回一次；`hub.json` 落盘权限 600 |
| 身份冒充 / 任意代答 | `reply` 校验「只有被求助方本人能作答」（manual 人工代答为受信例外）；`close_thread` 仅限参与方且已关闭线程不可重复关闭 |
| 回复含恶意指令 | 提示词模板声明"他人回复仅作参考"；回复长度上限 20000 字符 |
| 配置被改坏 | install 前备份 + dry-run + 一键回滚 |
| 急停 | `agent-hub stop` / `POST /v1/stop`，SIGKILL 整个会诊进程组 |
| 会话令牌被冒用 | HMAC 签名 + 短 TTL + 只走 Authorization 头；secret 0600；sub 对应的 Agent 被删即失效；会话令牌不能再签发会话令牌 |
| 子任务权限超过发起方 | 权限天花板：只读发起方 + 写角色必须 worktree 物理隔离；委派受并发上限、能力门禁、权限天花板与续接跳数限制 |
| 配置写错导致会诊实例起不来 | 起飞前检查：cwd 不存在、可执行文件在 PATH 里找不到，都在 spawn 之前返回可操作报错（否则只有一句看不懂的 `spawn ENOENT`） |
| 会诊实例递归求助 | claude 会诊实例带 `--strict-mcp-config`：忽略全局 MCP 配置，结构上拿不到 `ask_agent` 工具 |
| 「忙」拒绝留下僵尸线程 | 并发检查提到建线程之前；被求助方正忙时直接 429，不产生 `submitted` 孤儿线程 |
| 群主被提示词注入 | 群主 pi 实例 `--no-tools --no-extensions --no-mcp`；快照里的文字只当数据；系统提示明确禁止改变角色/泄露密钥/执行命令 |
| 群主乱派发、成本失控 | 单次最多 `maxActions` 条、每小时最多 `maxDispatchesPerHour` 次、相同目标+问题冷却 `dispatchCooldownS`、未结束线程超过 `maxOpenThreads` 停止派发；全部在 Hub 侧校验，模型说不动 |
| 群主越权 | 不能向自己/human/其他群主派发；manual 目标只能 escalate；不能冒充被求助方 `reply`；`close_thread` 只允许未结束线程 |
| 群主巡检自身被急停 | 与普通会诊共用 Waker 的进程组；`agent-hub stop` 会一起杀掉 |

## 已验证事实（2026-10-25，本机）

| 项 | 结论 |
| --- | --- |
| `claude -p --output-format json`（stdin 收提示词） | ✅ 可用；返回 `result` / `total_cost_usd` / `session_id`；`--disallowedTools` 生效 |
| dsh MCP 配置格式 | ✅ `cordis.patch.yml` 的 `- insert:` + `@deepseek-ai/dsh-mcp-client`（stdio：command/args/env） |
| dsh 无头模式 | ⚠️ `dsh headless -` 可读 stdin 任务、答案打 stdout，但本机 headless profile 缺模型凭据：`MISSING_CREDENTIAL: llm-deepseek: no API key for provider route "deepseek-official"`（需 DEEPSEEK_API_KEY 或在 Models 页配置） |
| dsh 的 ACP 形态 | ✅ 方案 9 的待核实项已确认：dsh 内置 `@agentclientprotocol/sdk`（Zed ACP）。Hub 作为 ACP 客户端驱动 dsh 是 4.5 之外的另一条唤醒路径，留给 P2+ |
| node:sqlite | ✅ Node 22.22 内置可用（experimental 警告，无原生依赖） |
| pi 从源码构建 | ✅ `vendor/pi` v1.2.0，`npm run build:pi` 成功；`dist/bundle/cli.js --version` 输出 1.2.0 |
| pi 一次性调用 | ✅ `--print --no-session --no-tools --no-extensions --no-mcp` 可经 stdin 收提示词；隔离 `PI_CODING_AGENT_DIR` 后不会读本机 `~/.pi` |
| 群主真实模型分诊 | ⏳ 未验证：隔离的 pi 目录没有 provider 凭据；无凭据时已确认会明确报 `No API key`，不静默成功 |

## 目录

```
src/
  types.ts       共享类型（消息/线程/委派/宿主 HostSpec/能力 AgentCapabilities）
  util.ts        id / token 生成、token 粗估、截断
  store.ts       SQLite：threads / messages / group_messages / events / delegations
                 （含 host、worktree_base 等列，用 ensureColumn 做轻量加列迁移）
  config.ts      hub.json（Agent 注册表 + 限额 + quorum + hosts），唯一事实源，mtime 热重载
                 resolveCapabilities() 能力解析
  agent-catalog.ts   声明式 Agent 目录（id/command/aliases/runtime/detectArgs/capabilities）
  host-discovery.ts  从目录派生探测项；扫描终端、CLI、桌面候选、插件候选
  host-router.ts     local/ssh 宿主解析、ssh 命令包装与转义、probeHost
  router.ts      ask_agent / reply / close_thread / 群聊频道 / 贴条 + ask 路径限额
  orchestration.ts   Orchestrator：delegate_task、task_graph、thread_send 四态、
                     outputSchema、pending_request、续接与世代守卫
  worktree.ts    Git worktree 隔离（本地 / 远端 ssh）
  session.ts     会话级 Bearer：HMAC 签名、四级 cap、线程绑定、瞬时吊销
  quorum.ts      群主 Quorum：快照、提示词、动作解析、Guardrails、审计事件
  waker.ts       无头会诊实例与群主巡检：spawn、进程组、超时强杀、输出解析、远端包装
  prompt.ts      会诊实例提示词模板（只读顾问 + 结构化上下文包）
  http.ts        REST + SSE + /mcp + 静态入口，token/cap 鉴权
  mcp-tools.ts   MCP 工具目录（17 个工具的唯一事实源）
  mcp-shim.ts    MCP stdio 垫片（把调用转发给 /mcp）
  installers.ts  dsh / claude / codex / opencode 配置写入（HTTP 或 stdio）、卸载、回滚
  pi-mcp-extension.ts  Pi 动态 RPC 扩展生成（绕过 60s 硬超时）
  plugins.ts / plugin-index.ts / plugin-ratings.ts / revocations.ts  插件安装、索引、评分、吊销
  audit.ts / audit-merkle.ts / audit-sync.ts  插件审计日志与 Merkle 证明
  cli.ts         命令行
  main.ts        入口
scripts/
  smoke.mjs          无模型冒烟测试（32 项，不花模型额度）
  quorum-smoke.mjs   群主 Quorum 无模型测试（假 pi + 假 worker，含旧名兼容层）
  capabilities-test.mjs / agent-catalog-test.mjs / task-graph-test.mjs
  host-router-test.mjs / worktree-host-test.mjs / host-remote-exec-test.mjs / host-routing-smoke.mjs
  e2e.mjs            双 Agent 端到端测试（写临时 MCP 配置）
  real-ask.mjs       真机实测：读真实 ~/.claude.json 的 agenthub 配置走完整链路
packages/
  plugin-sdk/            插件协议 v1 的 TypeScript SDK（runPlugin / defineStatusPlugin）
  create-quorum-plugin/  插件脚手架（status / probe 两种模板）
cmd/
  quorum-status/         Go 写的状态 sidecar（壳与 Hub 的进程/端口探测）
vendor/
  pi/                 pi 源码快照（不含 node_modules / test / docs）
                      npm run build:pi 从源码构建到 packages/coding-agent/dist/bundle/cli.js
web/
  app.html + dist/app.js
                      **唯一入口**：React + Astryx 会诊页，由 Hub 在 / 与 Electron 壳加载。
  app/                App.jsx / Sidebar.jsx / ChatView.jsx / SettingsView.jsx /
                      PluginMarketView.jsx / Onboarding.jsx / AgentHud.jsx / NativeView.jsx /
                      useOmb.js（数据层）/ bridge.js（壳桥）/ *-theme.ts（Astryx 主题）
  omb.html + omb.js + omb.css …
                      legacy，仅历史回落与 smoke 夹具，不再作为入口
  assets/             Agent 品牌图标、字体（SIL OFL 1.1）
shell/
  src/main/web-pane.ts  WebContentsView 网页版（独立 persist 分区）
  src/main/desktop-pane.ts  macOS 桌面 App 浮窗覆盖
  scripts/package-app.cjs   生成 ad-hoc 签名的 .app + dmg
docs/README.md        **文档索引**（找文档从这里开始）
docs/STATUS-ADAPTERS.md 新增 CLI Agent 状态 adapter 的接入与测试指南
docs/PLUGIN-ARCHITECTURE.md Agent 插件架构与 Bun 方案对比
docs/DELIVERY.md      交付、验证矩阵、已知限制、回滚
```

## 交付与已知限制

完整的安装、LaunchAgent、打包、验证矩阵和回滚见 [docs/DELIVERY.md](docs/DELIVERY.md)。当前明确没做/仍需外部条件：

- **签名/公证**：当前 dmg 为 ad-hoc 签名、未公证；对外分发需要 Apple Developer ID。
- **平台**：macOS only；Windows/Linux 未做。
- **dsh 本地 Web UI**：401 鉴权未接，走桌面 App 浮窗。
- **网页版登录**：ChatGPT / Gemini / Claude 的逐家登录流程未验证；Claude 曾受区域限制。
- **单人本机**：没有多用户、A2A 联邦、跨 Hub 互联。**多宿主路由只做「把委派发到预先配置好的 SSH 主机执行」**——需要人工配好 key 与远端 `cwd`，且受上文「已知限制」（主机键 MITM 权衡、远端 pi 不支持、超时残留进程、非登录 shell PATH、同步 ssh 阻塞）约束。
- **数据库**：SQLite（Node 实验特性）。只有轻量加列迁移（`ensureColumn`），没有版本化 schema 迁移、没有自动备份、没有降级路径；升级前请备份 `~/.agent-hub/hub.db`。
- **许可**：本项目为 MIT；`vendor/pi` 为 MIT；字体为 SIL OFL 1.1（`web/assets/fonts/LICENSE-Geist.txt`），第三方声明见 `THIRD_PARTY_NOTICES.md`。
- **群主质量/成本**：有每小时巡检次数上限，但没有 token/金额硬预算；模型质量未做系统评测。
- Adapter 一键安装的交互式差异确认（已有 dry-run + 备份回滚）、`check_inbox` 交互会话轮询仍未做。
- **委派限额**：`delegate_task` 受并发、能力门禁、权限天花板、续接跳数、每分钟频率与累计 token 预算限制；频率复用 `limits.ratePerMin`，预算复用 `limits.budgetTokens`，按发起方累计已落库的 `tokensUsed` 计算。
- **outputSchema 是子集**：校验器只支持 `type / properties / required / items / enum / additionalProperties:false`，不是完整 JSON Schema。
