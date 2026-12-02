# Agent Hub Shell — 工作台壳设计文档

> 方向决策（2026-10-26，用户确认）：**转向壳/工作台——真实嵌入各厂商应用**。
> 本文件是 Phase 1 详细设计 + Phase 2–4 路线图。评审通过后才开工。
>
> 实施状态（2026-12-02 更新）：**M1–M4 已落地**。真实 Hub REST/SSE、线程/频道/Agent、群主状态、急停、离线降级；网页版 WebContentsView（DeepSeek/Claude 实测，dsh 本地 UI 未接）；桌面 App 浮窗覆盖（DSH 实测）；**CLI 类改唤起系统默认终端原生贴合（T7 已剥离 node-pty / xterm，本文下方 CLI 面板章节仅存设计史价值）**；线程 Agent 链接、侧栏 busy 状态；打包 `.app` + `.dmg`（ad-hoc 签名，三段兜底出盘）。实现与验收见 [README.md](./README.md)，交付步骤见 [../docs/DELIVERY.md](../docs/DELIVERY.md)。

## 0. 目标与边界

**用户初衷**：各厂商应用原封不动地展示，只套一层壳，在应用的最外侧。

落到本项目的具体含义：

1. **原封不动**：壳启动的就是用户自己的二进制/实例——CLI 用 pty 跑真实 `claude`/`opencode`（继承真实环境与配置），dsh 嵌入的就是当前运行的那个 Web UI 实例（不是副本、不是重新登录）。
2. **最外侧**：壳不碰任何应用内部。Hub 的 MCP 垫片仍插在各家配置里（已装好），壳与 Hub 之间只有 HTTP/SSE。
3. **Hub 总线一行不动**：壳是新目录 `shell/`，独立 package.json，通过 `HubClient` 与 Hub 通信。协作流（线程/群聊/会诊）以 Hub 为唯一事实源，壳自己不存消息。

## 1. 现状盘点（细化计划的依据）

现有 `web/` 原型（Warp 风格 UI）已具备壳的**完整骨架**，但两个核心都是空的：

| 部件 | 现状 | 处理 |
|---|---|---|
| 整体布局（工具栏/侧栏/双视图/模态） | 真；状态栏与侧栏底部已移除 | 复用为壳的 renderer |
| 侧栏「群聊 + 智能体」列表 | 智能体是硬编码 VENDOR_AGENTS | 接 GET /v1/agents 真实注册表，厂商图标元数据保留做展示增强 |
| 视图 A 群聊消息流 | 假：localStorage + setTimeout 编造的会诊问答（app.js handleSendMessage） | 换 Hub 真实数据：频道消息 + 线程 + SSE 事件增量渲染 |
| 视图 B「原厂界面」 | 假：renderOfficialUi() 手画的静态 HTML（假 DeepSeek/假 Claude 界面） | 已删。CLI→pty+xterm（M3）；网页版→WebContentsView（已接）；桌面 App→macOS 浮窗覆盖（已接，DSH 实测） |
| 视图 B「网页视图」 | iframe 元素是真的，但内容打不开：`chat.deepseek.com` 返回 `frame-ancestors 'none'`，`claude.ai` 返回 `frame-ancestors 'self'` + `X-Frame-Options: SAMEORIGIN`（2026-10-26 实测） | 已接：WebContentsView + 独立 `persist:web:<host>` 分区（公共网页版 AI）；iframe 仅保留占位；dsh 本地 UI 仍属 Phase 2 |
| 急停按钮 | 实际无效：`handleEmergencyStop()` 调了 `POST /v1/stop`，但 fetch 未带 `Authorization`，而 Hub 要求 Bearer token（`src/http.ts`）→ 401；页面不检查响应，仍追加「急停已触发」消息（2026-10-26 实测） | 改由 main 进程持 token 调用（`hub:stop`，见 4.2），renderer 不直接访问 Hub |
| 「+ 上下文包」模态 | 已按方案 4.3 结构化 | 保留，ask 时带上 |
| MCP 配置展示模态 | 静态文案 | Phase 1 可选：main 进程读真实配置文件 |

**结论：Phase 1 = 把这两个空心处填真（群聊接 Hub、原厂界面接 pty），其余骨架复用。**

## 2. 总体架构

```
┌─ Electron 壳（shell/，新目录，独立 package.json）
│  ├─ main 进程
│  │   ├─ PaneHost：面板生命周期 + 适配器注册表
│  │   │   ├─ CliPaneAdapter  → node-pty → 真实 claude / opencode / codex…
│  │   │   └─ WebPaneAdapter  → WebContentsView（Phase 2 dsh / Phase 3 网页 AI）
│  │   ├─ HubClient：REST + SSE（fetch 流式读），token 来自 <AGENT_HUB_HOME>/hub.json
│  │   └─ IPC 总线（contextBridge 白名单）
│  └─ renderer（= 现有 web/ 原型嫁接）
│      ├─ 左侧栏：群聊列表 + Agent 列表（真实注册表 + 在线/会诊中状态）
│      ├─ 视图 A：群聊频道 + 线程流（Hub 真数据，SSE 驱动）
│      └─ 视图 B：面板挂载区
│          ├─ CLI 面板：xterm.js（数据经 IPC 来自 main 的 pty）
│          └─ Web 面板：占位 div，bounds 经 IPC 同步给 main 的 WebContentsView
├─ Hub 守护进程（src/，127.0.0.1:7676）——不改一行
└─ 各厂商应用（用户的真实进程/实例）
```

数据流原则：**壳不存业务状态**。消息、线程、事件全部来自 Hub；壳只存 UI 状态（当前视图、打开哪些面板、xterm 滚动缓冲）。

## 3. 目录结构与依赖

```
shell/
  package.json            # 独立依赖，不污染 Hub
  tsconfig.json / electron.d.ts
  DESIGN.md               # 本文件
  src/
    main/
      index.ts            # app 入口：建窗、注册 IPC、HubClient 启动
      window.ts           # BrowserWindow + WebContentsView 图层管理
      hub-client.ts       # REST + SSE（fetch 流式）+ token 装载 + 断线重连
      pane-host.ts        # 面板注册表/生命周期
      adapters/
        cli-pane.ts       # node-pty 托管真实 CLI
        web-pane.ts       # WebContentsView + session partition（Phase 2/3）
      ipc.ts              # channel 定义与 handler
    preload/
      index.ts            # contextBridge：window.shell.*（openPane/ptyInput/...）
    renderer/             # ← 现有 web/ 原型整体迁入并改造
      index.html / app.js / style.css / assets/
      panes/
        pane-host.ts      # renderer 侧面板管理（挂载 xterm、同步 bounds）
        xterm-pane.ts     # xterm.js 封装
  dist-electron/          # tsc 产物（gitignore）
```

> 实施偏差（2026-10-31）：renderer 没有复制到 `shell/renderer`。Electron 直接
> `loadFile` 仓库根 `web/index.html`（打包后读 app 内的 `web/`），`web/app.js` 检测到 `window.shell` 才切到壳模式；
> 浏览器里打开显示 MOCK 横幅。这样 Hub 自带控制台与壳共用一份 UI，避免两份漂移。
> M1/M2 的 web/desktop 适配器实际为 `src/main/web-pane.ts` 与 `desktop-pane.ts`；
> M3 没有引入独立 `PaneHost` 抽象，直接由 `src/main/cli-pane.ts` 管单个 CLI 面板；`panes/` 目录未使用。
> UI 调整：移除侧栏底部（身份 + 急停）与底部状态栏；急停保留在顶部工具栏；
> 会话头并入消息流滚动区，作为吸顶标题；频道群聊消息改为左右气泡，human 气泡悬停显示日期/编辑/复制。
> 群主巡检按钮按 Hub `/v1/quorum/status` 的 `enabled` 置灰并给出悬停说明，未启用时不会发出 `/v1/quorum/review` 请求。
**依赖选型**：

| 包 | 用途 | 选型理由 |
|---|---|---|
| electron | 壳运行时 | 唯一能同时做「per-pane cookie 隔离」+「原生进程托管」的方案；与 dsh、Hub 同技术栈 |
| node-pty | CLI 面板的伪终端 | 事实标准（VS Code 同款）；需 @electron/rebuild 按 Electron ABI 重编 |
| @xterm/xterm + @xterm/addon-fit | 终端渲染 | 事实标准；fit 插件处理 resize |
| @electron/rebuild | 原生模块重编 | node-pty 必须 |

构建：**plain tsc + electron .**，不引 bundler——与仓库现有极简风格一致（Hub 也只有 tsc）。打包已用 `@electron/packager` 落地（2026-10-31）：`npm run package:app` 生成 ad-hoc 签名 `.app` + dmg；公证仍需 Developer ID。

## 4. 核心接口设计

### 4.1 PaneAdapter（面板适配器，壳的唯一扩展点）

```ts
export type PaneKind = 'cli' | 'web';

export interface PaneSpec {
  paneId: string;              // 稳定 id：'cli:claude-consult' / 'web:dsh-main'
  agentId: string;             // 对应 Hub Agent id（联动用）
  kind: PaneKind;
  title: string;
  // cli 字段
  command?: string;            // 真实二进制名或绝对路径（PATH 解析）
  args?: string[];
  env?: Record<string, string>;// 追加/覆盖，默认继承用户真实环境
  cwd?: string;                // 默认继承 main 进程 cwd（= 用户启动壳的目录）
  // web 字段（Phase 2/3）
  url?: string;
  partition?: string;          // 'persist:<agentId>' —— 每家独立 cookie 隔离
  injectAuth?: AuthInjection;  // Phase 2：dsh 401 的鉴权注入描述
}

export interface PaneAdapter {
  open(): Promise<void>;       // 创建 pty / WebContentsView 并挂载
  setBounds(r: Rectangle): void;
  focus(): void;
  close(): void;
  status(): 'starting' | 'ready' | 'exited' | 'error';
  onExit(cb: (code: number | null) => void): void;
}
```

新增一家厂商 = 写一个 adapter + 在注册表加一行，不动壳的其他部分。

### 4.2 IPC 协议（contextBridge 白名单，禁用 nodeIntegration）

| channel | 方向 | 载荷 |
|---|---|---|
| shell:openPane | R→M | PaneSpec |
| shell:closePane / shell:focusPane | R→M | paneId |
| shell:setPaneBounds | R→M | paneId, Rectangle（renderer 布局变化时同步） |
| pty:input | R→M | paneId, string（键盘输入） |
| pty:resize | R→M | paneId, cols, rows |
| pty:data | M→R | paneId, string（pty 输出 → xterm） |
| pty:exit | M→R | paneId, code |
| hub:event | M→R | HubEvent（SSE 转发，侧栏实时渲染） |
| hub:stop | R→M | —（急停） |
| webpane:open | R→M | { agentId, url }，main 侧做域名白名单 |
| webpane:bounds | R→M | Rectangle（DOMRect；main clamp 到内容区） |
| webpane:visible | R→M | boolean（模态/切 Agent 信息时隐藏原生视图） |
| webpane:reload / close | R→M | — |
| webpane:state | M→R | 状态/标题/可见性/bounds |
| desktoppane:open | R→M | { agentId, rect }，main 侧映射到 App/bundleId |
| desktoppane:bounds / activate / hide / close | R→M | 浮窗跟随/前置/隐藏/关闭并还原 |
| desktoppane:state | M→R | active/bounds/error/needsAccessibility |

M1/M2 实际已实现 `shell:snapshot/threads/thread/sendGroupMessage/replyThread/emergencyStop/quorumReview/refreshConnection/openExternal` 与 `webpane:*`、`desktoppane:*`；M3 增加的 `ptypane:open/input/resize/close/state` 与 `pty:data`/`pty:state` 事件已实现并实测（2026-10-31）。

WebContentsView 是 main 进程的原生视图，叠在 BrowserWindow 之上；renderer 在面板区放占位 div 并把 bounds 同步给 main（窗口 resize / 视图切换时都要发）。

### 4.3 HubClient（main 进程）

- **地址**：配置目录以 `AGENT_HUB_HOME` 为准，默认 `~/.agent-hub`（Hub 若用 `--home` 启动，需把同一路径设进 `AGENT_HUB_HOME`）。本机当前运行的实例用的是 `~/.agent-hub`，仓库内另有一份 `.agent-hub/` 配置，不能写死其中任何一份。`port` / `host` 从 `<home>/hub.json` 读，不写死 7676；`serve --port` 只改运行端口、不回写配置，故仍需 `AGENT_HUB_URL` 覆盖。
- **身份**：token 取 `<home>/hub.json` 的 `agents[]` 中 `id=human` 的条目（壳 = 人类观察员控制台），`AGENT_HUB_TOKEN` 环境变量可覆盖。启动时用 `GET /v1/agents` 验一次 token，失败按「Hub 离线 / 凭证失效」提示。
- **REST**：GET /v1/threads、/v1/threads/:id、/v1/group/messages、/v1/agents、/v1/quorum/status；POST /v1/group/messages（发言，支持 @quorum）、/v1/stop（急停）。POST /v1/ask（human 代问）与 /v1/reply（人工贴答案）Phase 1 后期接入。
- **SSE**：GET /v1/events 要求 Authorization 头，EventSource 无法设 header——main 进程用 fetch 拿 ReadableStream 手写解析（约 30 行），断线 1s 重连；连续失败降级为轮询 /v1/events/history?since=<seq>。
- **Hub 离线**：壳照常启动、CLI 面板照常跑，侧栏显示「Hub 离线」+ 重试中——壳不依赖 Hub 也能用。

## 5. 原型嫁接方案（具体到函数）

| 原型部件 | 现在 | 改成 |
|---|---|---|
| renderOfficialUi()（app.js） | 手画假 HTML | 删除。CLI：window.shell.openPane(cliSpec) + 挂 xterm；web：占位 div + bounds 同步 |
| handleSendMessage() | push 到 localStorage + setTimeout 假会诊 | POST /v1/group/messages（human 身份）；随后由 SSE 事件驱动渲染真实回帖 |
| state.groups（localStorage） | 唯一数据源 | 降级为纯 UI 状态（当前选中群/视图）；消息全部来自 HubClient |
| VENDOR_AGENTS（app.js 顶部硬编码） | 智能体列表数据 | 保留为「厂商展示元数据」（图标/官网/描述），列表主体换成 GET /v1/agents，按 id 合并 |
| 「Agent 信息 / 网页版」分段按钮 | 假容器 vs 被厂商 CSP 拦截的 iframe（见 §1） | Agent 信息 = 壳内事实页；网页版 = WebContentsView（公共网页版 AI，已接）；dsh 本地端口 Phase 2 |
| MCP 配置模态 | 静态文案 | Phase 1 可选：main 进程读真实 ~/.claude.json 等并展示 |
| busy / 会诊中状态 | 无 | 从 SSE 推导：consult.started → 会诊中，consult.finished → 空闲 |

## 6. Phase 1 里程碑与验收

- M1 壳骨架：cd shell && npm start 起 Electron 窗，现有 UI 原样可见（群聊仍 mock）。
- M2 侧栏接真数据：HubClient + SSE；群聊频道显示真实消息、线程列表、quorum status、急停可用；Hub 离线有提示。
- M3 CLI 面板（已完成 2026-10-31）：node-pty + xterm.js 托管真实 claude / opencode / codex；输入/输出/resize/退出/重开正确。`selftest:pty` 读到 Claude Code TUI 并验证 close。
- M4 联动打磨（已完成）：侧栏 Agent 打开 Agent 容器（网页版/桌面/命令行按分段选择）；线程头部的 Agent 可点回 Agent；`busyShellAgents()` 实时显示会诊中；侧栏与线程随 SSE 刷新。

**验收标准**：
1. 壳内在 claude 面板正常交互；在该 claude 里 ask_agent 会诊 → 侧栏 2 秒内出现线程，并实时看到 consult.started/finished 与答复。
2. 壳里发言 → agent-hub chat 同时可见（双向）。
3. 急停按钮能杀掉会诊进程。
4. 关面板再开，CLI 重新拉起；pty 无僵尸进程。
5. Hub 没起时壳不白屏、面板可用。

## 7. Phase 2–4 路线图

- Phase 2 — dsh 本地面板：端口发现（lsof 扫 DeepSeek 进程监听端口 + 缓存/变化检测）→ 探明 401 鉴权机制（cookie 还是 token）→ WebContentsView + persist:dsh-main partition + preload 注入 →「原厂界面」嵌入真实的 dsh GUI。公共网页版 AI 的 WebContentsView 已在 main 落地（web-pane.ts）；dsh 剩余的是本地端口与鉴权。降级路径：「外部打开」按钮。
- Phase 3 — 其他厂商网页版与打包：分区/登录态扩展；桌面 App 映射扩展（`shell-apps.json`，目前只有 dsh-main）；manual 人工中继（agent-hub reply）完善；codex/Warp Oz 等 CLI 即插即用。**打包已完成 2026-10-31**：`npm run package:app` 生成 ad-hoc 签名 `.app` + dmg（约 160MB）；签名/公证仍需 Developer ID。群主浏览器中继（方案 C）已落地：`quorum.browse.*` 开关 + 域名白名单 + wrapper 审计；壳侧只做可见性（FG 区「上网中」状态）与急停，不执行任何浏览器动作。
- Phase 4 — 深度融合：Hub 侧 check_inbox（方案 P2）让壳里跑的**真实会话**可被 @（告别只会诊无头副本）；线程↔面板深度联动（点击线程跳转/高亮、上下文包一键带入面板）。

## 8. 风险与对策

| 风险 | 对策 |
|---|---|
| node-pty 原生编译与 Electron ABI 不匹配 | @electron/rebuild；备选预编译包 @homebridge/node-pty-prebuilt-multiarch |
| dsh Web UI 401 鉴权机制未探明（源码在 app.asar 内，shell 工具读不到） | Phase 2 第一件事专门探；公共网页版 WebContentsView 已可用，dsh 未解时用外部打开 |
| dsh 端口动态 | lsof -nP -iTCP 发现（已验证本机可行：DeepSeek 进程监听 56932）；失败则设置里手填 |
| WebContentsView 与 renderer 叠加的 bounds 同步 | 渲染层用 `ResizeObserver` + resize/侧栏切换发 `webpane:bounds`；main 侧 clamp 到内容区（当前单 web 面板） |
| WebContentsView 永远盖在 HTML 之上 | 打开 MCP 模态/切 Agent 信息时 `webpane:visible(false)`，关闭后恢复；已实测 |
| 厂商登录/区域限制（Claude 本地区域不可用、Google 可能拒绝内嵌登录） | 不做自动登录；登录由用户在内嵌页完成；失败保留「外部打开」。OAuth 弹窗允许为同分区子窗口 |
| 多 web 面板内存 | 同一时刻只保留一个 WebContentsView；切 Agent/频道即 close，切 Agent 信息只隐藏 |
| 桌面浮窗需要 Accessibility | 启动前 `isTrustedAccessibilityClient` 检测/提示；未授权时返回可读错误，不静默失败 |
| 目标 App 在别的 Space | 覆盖期间 `setVisibleOnAllWorkspaces(true)`，让壳跟随到目标 App 的 Space；关闭时恢复 |
| 目标 App 标题栏占 FG 顶部 | 接受原生标题栏（约 28px）；不做无边框/全屏改造，保证用户仍能拖动/关闭目标窗口 |
| 浮窗与壳的焦点层级 | 壳前置会盖住 App；点 FG / 「重新定位」重新激活 App；切频道/Agent 时还原目标窗口 bounds |
| 窗口位置/大小变化后浮窗脱位 | 监听壳 move/resize/maximize/全屏/显示器变化 + 600ms 轮询；目标窗口被拖走/缩放偏差 >3px 自动拉回 FG |
| SSE 的 token header 问题 | main 进程 fetch 流式读（见 4.3），禁用 EventSource |
| 壳变胖、边界腐烂 | 壳不存业务状态、不碰应用内部；Hub 是唯一事实源；adapter 是唯一扩展点 |

## 9. 明确不做（YAGNI）

- 不做应用内自动化/读屏/点击代理——保持「原封不动」。桌面浮窗只做窗口位置/尺寸/前置，不读也不点 App 内部。
- 不做壳自己的消息持久化——一切以 Hub 为准。
- dsh 本地 UI 的 401 鉴权仍未接；桌面原生 App 通过浮窗覆盖，不读也不点内部。
- 不做跨机器；打包已提供未公证 dmg，签名/公证不在本仓库能力范围内（需要证书）。
