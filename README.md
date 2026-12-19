# Quorum — 跨厂商 AI Agent 协作工作台

Quorum（包名与 CLI 名为 `agent-hub`）是一个本地优先的多 Agent 协作系统：用 MCP 接入不同厂商的 Agent，用 Hub 统一管理线程、委派、配额与审计，并提供 React + Astryx + Electron 桌面工作台。群主 **Quorum** 由仓库内构建的 pi 驱动，只做分诊与决策，动作由 Hub 校验后执行。

> **当前版本：v0.3.1-beta.2（2026-12-19）**。Hub 为 TypeScript + Node.js + SQLite；桌面壳为 Electron 44 + React 19 + Astryx。macOS 可构建 `.app` / `.dmg`，Windows / Linux 的 x64 便携目录与安装包由 CI 构建。LaunchAgent 服务化与桌面窗口贴合仍为 macOS 功能。

## 核心能力

- **跨厂商协作**：Claude Code、Codex、OpenCode、Pi、DeepSeek Harness 等运行时可通过 MCP over HTTP 或 stdio 接入。
- **项目工作区**：按目录组织项目与工作区，工作区消息进入真实 Hub 线程，可指定参与 Agent，也可交给 Quorum。
- **任务编排**：`delegate_task`、能力门禁、Git worktree 隔离、结构化输出、任务图、幂等键、多轮追问与跨厂商上下文接力。
- **原生会话接力**：从工作区线程打开 Claude / DSH / Codex 原生会话；支持本地账本回采、MCP 协同同步与手动接力。
- **群主 Quorum**：事件与定时巡检、`auto` / `suggest` 模式、派发冷却与小时配额；浏览器中继默认关闭。
- **可靠执行**：持久会话跨 Hub 重启、实验性真 PTY、会话输出回放、决策事件日志、投影重建与 outbox 重试。
- **生态与集成**：插件 SDK / 市场、签名 Webhook 连接器、一次性审批令牌、远端 SSH 宿主。

## 架构

```text
CLI Agent / 桌面 Agent / 浏览器 / 外部平台
                 │
                 │ MCP HTTP POST /mcp · MCP stdio shim · REST · SSE
                 ▼
            Hub 守护进程（默认 127.0.0.1:7676）
            ├─ HTTP / 鉴权：Agent token + 会话级 Bearer + 能力分级
            ├─ Router：ask / reply / 群聊 / 工作区线程 / 限额
            ├─ Orchestrator：委派 / 任务图 / worktree / 续接 / 审批
            ├─ Quorum：群状态快照 → pi 只读决策 → Hub 执行
            ├─ Waker + SessionDaemon：无头进程 / 持久会话 / 可选 PTY
            ├─ TranscriptSyncer：DSH / Claude / Qoder 本地账本增量回采
            ├─ Connectors：签名入站、出站回帖与 outbox
            ├─ EventSink：决策事件 + 投影 + 回执 + effect outbox
            └─ Store：SQLite（threads / messages / workspaces / delegations / …）
                          │
                          ▼
                本机或 SSH 上的 Agent 运行时
```

Hub 是事实源。Electron renderer 不持有 Hub token，写操作经 preload 白名单桥接到主进程；网页版与桌面面板只是原生会话的容器。

## 快速开始

### 环境要求

- Node.js **>= 22.19.0**（使用内置 `node:sqlite`；DSH 账本解压还需要 Node 的 zstd API）。
- npm；至少安装并登录一个要接入的 Agent CLI。
- 可选：Go（构建 `quorum-status` 状态 sidecar 与运行完整 `verify`）；macOS 打包会强制要求该 sidecar 存在。
- 可选：Google Chrome（仅群主浏览器中继需要）。
- macOS：LaunchAgent、桌面窗口贴合、系统终端唤起；Windows / Linux 可使用 Hub、Web 与安装包，但原生面板能力不同。

### 1. 安装与构建

```bash
npm ci
npm --prefix shell ci

npm run build             # Hub TypeScript → dist/
npm run build:web         # React/Astryx → web/dist/app.js
npm run build:plugin-sdk  # 插件 SDK 与脚手架
npm run build:pi          # 从 vendor/pi 构建群主运行时（Quorum 必需）
npm run build:status      # 可选：Go 状态 sidecar；无 Go 时跳过
```

`vendor/pi` 是源码快照。Hub 优先使用该构建产物，不依赖机器上全局安装的 pi。

### 2. 启动 Hub

```bash
node dist/main.js serve
```

默认配置目录是 `~/.agent-hub`，端口 `7676`，只监听 `127.0.0.1`。可用 `--home`、`--port` 或 `AGENT_HUB_HOME` 覆盖。

macOS 可安装为 LaunchAgent（先停掉手工启动的进程）：

```bash
node dist/main.js service install --home ~/.agent-hub
node dist/main.js service status
node dist/main.js doctor --home ~/.agent-hub
```

模型凭据可写在 `~/.agent-hub/env`（建议 `chmod 600`），手工启动与 LaunchAgent 都会读取：

```bash
# ~/.agent-hub/env
OPENROUTER_API_KEY=...
```

也可在桌面壳的「设置 → 模型」中配置 OpenAI 兼容 Provider。Quorum 使用隔离的 `PI_CODING_AGENT_DIR=<home>/pi`，不会读取本机 `~/.pi` 的配置。

### 3. 注册 Agent 与启用群主

```bash
node dist/main.js agent add --id claude-consult --runtime claude --cwd "$PWD"

# 还没有模型凭据时先保持禁用
node dist/main.js quorum init --model anthropic/claude-sonnet-4-5 --keep-disabled
node dist/main.js quorum enable

node dist/main.js ask --to claude-consult --q "请评审这个项目的并发边界"
node dist/main.js chat
node dist/main.js log --follow
node dist/main.js say --text "@Quorum 看一下现在卡住的线程"
node dist/main.js quorum review
node dist/main.js quorum status
```

`quorum init` 默认启用群主并采用 `auto` 模式；`--keep-disabled` 适合先配置凭据。旧名 `steward` 仍可作为 CLI 子命令、配置键、角色与 @ 别名使用。

### 4. 启动桌面工作台

先构建 Web 与 Hub，再在另一个终端运行：

```bash
npm --prefix shell run start
```

壳连接本机 Hub，不会自行启动 Hub。首次启动依次配置群主模型、扫描本机 Agent、选择默认终端；跳过引导只会写入本地标记，之后仍可在设置页补齐。`shell` 的 `start` 脚本使用 POSIX `env -u`；Windows 开发态可先运行 `npm --prefix shell run build`，再在未设置 `ELECTRON_RUN_AS_NODE` 的环境中执行 `npx electron shell`。

Hub 也会在 `http://127.0.0.1:7676/` 提供 `web/app.html`。纯浏览器预览使用 mock 数据；真实 Hub 数据、原生面板与会话接力需要 Electron 壳。

## 桌面工作台

### 项目、工作区与会话

侧栏可在「会话」和「项目」之间切换：

- **会话视图**：顶部为 Quorum 会诊群，下面是已注册的本机 Agent；显示进行中、等你回复、完成与未读状态。
- **项目视图**：按目录聚合项目，再按工作区 / 运行时分组，列出参与 Agent。可新建项目和工作区，工作区必须使用存在的绝对目录。
- **工作区消息**：发送后创建真实 Hub 线程；Quorum 会话走群聊路由，Agent 会话走 `router.ask`，回答通过轮询与事件更新。
- **查看 Agent**：对已创建工作区中的线程选择桌面、终端或网页路径，并登记为当前吸附线程。

工作区记录持久化在 SQLite 的 `workspaces` 表中；线程通过 `workspaceId` 归属工作区。工作区不等于 Git worktree：`delegate_task(isolation="worktree")` 仍会真实创建独立 Git worktree。

### 原生会话接力与同步

「查看 Agent」与「继续此会话」是两条不同路径，都由 Hub 生成 descriptor，renderer 不拼接 shell 命令：

- **查看 Agent**：`POST /v1/threads/:id/attach?surface=desktop|terminal|web`，登记活跃吸附线程并触发同步，不会标记 handoff。
- **继续此会话**：`GET /v1/threads/:id/resume` 只读探测；确认后调用 `POST /v1/threads/:id/handoff-confirm`，再在系统终端恢复 Claude / DSH / Codex 原生会话。

| 模式 | 行为 |
| --- | --- |
| `desktop-hybrid` | 打开桌面应用；优先账本自动同步，否则使用 MCP 协同同步 |
| `desktop-manual` | 打开桌面应用，但当前没有自动同步通道 |
| `cli-resume` | 用线程的 `sessionId` 在系统终端新标签页恢复 CLI 会话 |
| `web-session` | 在独立 `WebContentsView` 分区打开已配置的公网 HTTPS 会话地址 |
| `detail` | 无法接力时展示原因，不静默换成其他路径 |

同步策略对应「账本自动同步 / MCP 协同同步 / 手动同步」：

- **本地账本**：DSH `session.v4.jsonl.zstd`、Claude `~/.claude/projects/*.jsonl`、Qoder / Qoder CN 的同类 JSONL 账本。仅回采用户与助手文本，跳过工具、思考块和 Hub 提示词帧，并用外部 ID 与近邻文本指纹防重。后台每 2.5 秒只扫描已吸附或有同步游标的线程，找不到账本时退避 30 秒。
- **MCP 协同**：没有共享账本的桌面端可调用 `session_bind` 与 `session_sync_turn` 回写本轮问答；只允许 human / quorum 发起的线程，Agent → Agent 线程拒绝写入。
- **手动接力**：没有 sessionId 或同步通道时复制交接上下文，由用户粘贴到原生会话。

只有显式执行「继续此会话」并确认打开后，线程才写入 `handoffAt`；Quorum 停止账本同步，在工作区继续发送会创建新的 Hub 线程。原生会话不再受无头会诊实例的工具与预算限制。

自动账本同步有明确边界：压缩账本上限 16 MB、解压上限 64 MB，超限返回 `deferred`；没有 sessionId 时的自动认领依赖 `attachedAt` / cwd / mtime 启发式，不保证精确。Codex 与 OpenCode 当前没有本地账本适配。

Codex 的会话 ID 提取、深链与写锁检测已有代码路径；Qoder 国际版与 Codex 桌面的真机验收仍取决于本机安装环境。DSH 精确聚焦需要 Cordis focus bridge，首次安装后可能需重启 DSH。

### 原生面板

- **CLI Agent**：唤起系统默认终端并贴合到主窗口；不内置 xterm 界面。
- **网页版 Agent**：`WebContentsView` 使用每 Agent 独立分区与导航白名单，登录态隔离。
- **桌面应用**：macOS 通过 `open -b` 与 Accessibility 移动、前置和还原原生窗口，需要「辅助功能」权限。
- **窗口变化**：缩放、全屏、侧栏折叠、切换 Space 与显示器变化会重新计算面板边界。

### 设置页

| Tab | 内容 |
| --- | --- |
| 通用设置 | 外观、默认终端、探测刷新、选择性清理历史、恢复出厂设置 |
| Agent 预设 | 已探测 Agent、支持的 Agent、添加 / 移除与图标 |
| 模型 | 多 Provider、协议、密钥来源、模型探测与目录、Quorum 开关 / 模式 / 巡检配额 |
| 运行限制 | 跳数、会诊超时、派发频率、线程 token 预算、每 Agent 并发、回复长度 |

顶栏模型胶囊可打开模型设置。当前 React 界面没有「立即巡检」按钮，手动巡检使用 `node dist/main.js quorum review`；preload 仍保留 `quorumReview()` 桥。浏览器中继也通过 CLI 开关控制，设置页没有对应入口。

## 群主 Quorum

Quorum 是只读协调者，不是第二个可执行任务的会诊实例：

```text
群事件 / 定时器 / @Quorum
  → 组装 Agent、线程、消息、预算与事件快照
  → pi（--print --no-tools --no-extensions --no-mcp）输出 JSON
  → Hub 校验并执行 dispatch / note / close_thread / escalate
  → 写审计事件与群聊消息
```

### 动作与限制

- `dispatch`：创建 `quorum -> 成员` 线程并后台执行。
- `note`：在线程补充上下文或风险，不冒充被求助方作答。
- `close_thread`：关闭允许结束的未完成线程。
- `escalate`：把需要人类拍板的问题顶到群聊或线程。
- 不能向自己、human 或其他群主派发；manual 目标只能升级给人。
- 跳数、token 预算、频率、并发、冷却、未结束线程数与小时配额都在 Hub 侧再次校验。
- `quorum.*` 事件、群主自己的消息与线程不会再次触发群主，避免自激。

### 触发与模式

- 事件：manual 待回复、会诊失败 / 超时、`limit.hit`、群聊 `@Quorum` / `@steward` / 句首「群主」；默认防抖 3 秒。
- 定时：内部 15 秒 tick，按 `intervalS`（默认 60 秒）与未结束线程判断，空闲时不调用模型。
- 手动：`node dist/main.js quorum review`；仍要求 `quorum.enabled=true`。
- `auto`：直接执行动作；`suggest`：只记录 `quorum.suggested`，不派发、不代答。

主要默认值：

| 配置 | 默认值 | 说明 |
| --- | --- | --- |
| `intervalS` / `debounceMs` | 60 / 3000 | 巡检间隔与事件防抖 |
| `reviewTimeoutS` | 180 | 单次巡检超时 |
| `maxActions` | 3 | 单次最多动作数 |
| `maxDispatchesPerHour` | 20 | 每小时最多派发 |
| `maxReviewsPerHour` | 12 | 每小时自动巡检；手动 review 不受此项阻断 |
| `maxMentionsPerHour` | 30 | 每小时 @ 唤醒 |
| `dispatchCooldownS` | 600 | 相同目标与相近问题的冷却 |
| `maxOpenThreads` / `maxSnapshotThreads` | 20 / 30 | 未结束线程上限 / 快照线程数 |

完整配置见 `src/types.ts` 的 `QuorumConfig`；`hub.json` 支持热重载。

### 浏览器中继（可选）

```bash
node dist/main.js quorum browse on
node dist/main.js quorum browse off
node dist/main.js quorum status
```

默认关闭。开启后群主额外挂载 chrome-devtools MCP，并受到域名白名单、工具白名单、单次巡检调用上限、每小时次数上限与审计日志约束。审计写入 `<home>/browse-audit.log`。

浏览器动作发生在群主 pi 进程内，Hub 无法在动作发生前逐项拦截，只能依赖 wrapper 闸门与事后审计。开启后应把 Quorum 视为具有出网能力的组件。详细设计与验收记录见 [方案 C](方案C-群主直连浏览器中继.md)。

## MCP 接入

Hub 同时提供两种传输，工具目录与分发逻辑只有一份：

- **HTTP MCP**：`POST http://127.0.0.1:<port>/mcp`（JSON-RPC 2.0）。
- **stdio 垫片**：`node dist/main.js mcp`，把调用转发给 HTTP 端点。
- **Codex 双入口**：`?profile=standard` 排除 `delegate_task` / `thread_wait`；`?profile=direct` 只保留这两个长耗时工具。

### 安装到 Agent 运行时

```bash
node dist/main.js install --agent claude-consult --target dsh --profile desktop
node dist/main.js install --agent claude-consult --target claude
node dist/main.js install --agent claude-consult --target codex
node dist/main.js install --agent claude-consult --target opencode

node dist/main.js uninstall --target claude
node dist/main.js rollback --target claude
```

| 运行时 | 写入位置 | 说明 |
| --- | --- | --- |
| `dsh` | `~/.dsh/profiles/<profile>/cordis.patch.yml` | managed block；插件 id 为 `agent-hub-<id>`，serverName 为 `quorum-<id>` |
| `claude` | `~/.claude.json` 的 `mcpServers` | 默认 HTTP，可用 `--transport stdio` |
| `codex` | `~/.codex/config.toml` | `quorum-<id>` 与 `quorum-<id>-direct` 两段；仅 HTTP |
| `opencode` | `~/.config/opencode/opencode.json` | 默认 HTTP，可用 `--transport stdio`；支持 `--session-key` |

每个 Agent 使用独立 key 与 token。写入前自动备份，`rollback` 可恢复；安装后需重启对应 Agent 会话。通过设置页或 `DELETE /v1/agents/:id` 删除 Agent 会级联摘除 MCP key；CLI `agent rm` 只改注册表，需要额外执行 `uninstall --agent <id>`。

### 工具目录（19 个）

兼容工具面：

| 工具 | 说明 |
| --- | --- |
| `list_agents` | 列出可求助 / 委派的 Agent |
| `ask_agent` | 一次性问答；返回 `thread_id`，可续接已有线程 |
| `check_thread` | 查询或长轮询线程，最多 25 秒 |
| `reply` | 被求助方或人工回帖 |
| `post_message` | 群聊频道发言；可带 `thread_id` 贴到线程，`mentions: ["quorum"]` 触发群主 |
| `close_thread` | 记录 adopted / rejected / abandoned 结论 |

编排工具面：

| 工具 | 说明 |
| --- | --- |
| `orchestrator_capabilities` | 查询已配置 Agent 的运行时能力、模式与限额 |
| `delegate_task` | 委派角色、shared / worktree 隔离、outputSchema、幂等键、wait / async、远端宿主 |
| `task_status` | 任务状态、答复、待决问题、结构化输出、worktree、sessionId、host |
| `task_cancel` | 取消任务并回收 worktree |
| `task_graph` | 查询任务父子关系图 |
| `thread_send` | `auto` / `queue` / `steer` / `restart` 四态追问 |
| `thread_read` | 游标分页读取线程原文 |
| `thread_wait` | 长轮询等待终态，最多 25 秒 |
| `submit_output` | 按 outputSchema 提交并校验结构化结果 |
| `pending_request` | 读取子任务问题或代答并唤醒续跑 |
| `handoff_create` | 生成 16000 token 预算内的跨厂商上下文交接包 |

桌面会话桥接：

| 工具 | 说明 |
| --- | --- |
| `session_bind` | 获取当前吸附线程的上下文与工作目录，可关联 provider sessionId |
| `session_sync_turn` | 无共享账本时幂等回写原生窗口中的本轮问答 |

## 编排、执行与数据

### 委派规则

- `clientRequestId` 按 `(发起方, 键)` 幂等，重试返回原任务单。
- 能力解析优先级：显式 `capabilities` > Agent 目录 > 运行时推断；`steer` 只认真实 stdin 能力，不把展示元数据当作可插话。
- 只读发起方执行 `implementation` / `test` 写角色时必须使用 worktree，否则拒绝。
- worktree 基于当前 HEAD 创建 detached worktree，收尾回收 diff 与文件清单；非 Git 目录应使用 `shared`。
- `mode="wait"` 超时不杀任务，返回 `wait_for_wakeup`；完成与提问通过事件通知。
- 子任务可用 `[[QUESTION]]...[[/QUESTION]]` 上浮阻塞问题，也可用 `submit_output` 提交结构化结果。

### 会话恢复与输出回放

线程已有 `sessionId` 且运行时支持 `sessionResume` 时，无头续接会注入对应 resume 参数。当前 Claude、DSH、Codex、OpenCode 有会话 ID 提取 / 续接参数；OpenCode 等运行时还需显式声明 `capabilities.sessionResume`，实际恢复质量取决于运行时与登录态。

持久会话由 detached supervisor 托管，Hub 正常重启后子进程继续运行，新 Hub 自动接管并只消费一次输出。急停、取消与超时仍会杀进程组。

```bash
node dist/main.js sessions list --limit 20
node dist/main.js sessions output sess_xxx --offset 0 --limit 4096
```

REST 等价接口为 `GET /v1/sessions`、`GET /v1/sessions/:id`、`GET /v1/sessions/:id/output?offset=0&limit=4096`，仅 human token 可访问。输出文件默认保留 7 天。

实验性真 PTY 需原生模块可用：

```bash
node dist/main.js agent add --id claude-pty --runtime claude --pty
```

PTY supervisor 提供 `PING` / `WRITE` / `RESIZE` socket；无 PTY 的 runner 会跳过或验证优雅失败。它与壳「系统默认终端原生贴合」是两条不同路径。

### 决策事件与投影

委派、线程消息与群主动作同时写入 append-only `decision_events`，并维护 `delegations` / `threads` / `messages` 等查询投影。命令回执与 effect outbox 同事务提交，Hub 重启后可补跑已提交但未执行的副作用。当前副作用为 `wake.run` 与 `quorum.action`：前者在恢复时按 taskId 补跑一次回合，真正开始执行时标记完成，避免重复补跑。

```bash
node dist/main.js events log --since 0 --limit 100
node dist/main.js events actions --limit 50
node dist/main.js events rebuild --dry-run
node dist/main.js events rebuild --reset   # 会改投影，先备份 hub.db
node dist/main.js events archive --keep-days 30 --apply
```

### 审批令牌

`POST /v1/approvals` 为待决任务签发默认 15 分钟有效的一次性令牌；`GET /v1/approvals/:token` 查看问题，`POST /v1/approvals/:token` 提交答案。令牌只存 sha256，首答生效，任务被代答或取消时吊销。

当前没有设备配对、APNs / FCM 推送或 Cloud Relay；令牌本身就是该次审批的凭证。

### Webhook 连接器

在 `hub.json` 的 `connectors` 中声明 `kind: "webhook"`、`agentId`、至少 16 字符的 `secret` 与可选 `replyUrl`。外部平台调用 `POST /v1/connectors/:id/events`：

```json
{
  "action": "ask",
  "to": "claude-consult",
  "question": "请评审这个 PR 的并发风险",
  "reply_ref": "slack:C123:1712345678.000200"
}
```

也支持 `action: "delegate"`。请求需带 `X-Quorum-Timestamp` 与 `X-Quorum-Signature: sha256=<HMAC>`，签名覆盖 `timestamp + "." + 原始 body`；时间窗为 ±5 分钟，重放请求返回 409，重放记录跨 Hub 重启保留。

只有显式绑定 `reply_ref` 且配置了 `replyUrl` 的线程才会把 Agent 答复签名 POST 回原平台；只外发 Hub 自身产生的 answer，账本 / MCP / 剪贴板同步消息不会重复回帖。投递超时 8 秒、每批最多 10 条，失败进入 outbox 并最多尝试 5 次。当前不会把 `pending_request` 提问卡投递到外部平台。

`replyUrl` 只校验 `http(s)` 前缀，不是内网 / SSRF 白名单；只应配置受信平台地址。

### 远端 SSH 宿主

```json
{
  "hosts": [
    { "id": "build-box", "kind": "ssh", "target": "dev@10.0.0.5", "cwd": "/srv/app", "displayName": "构建机" }
  ]
}
```

`delegate_task(host="build-box")` 会在远端执行；未知宿主明确报错，不静默回落到本机。远端 worktree 要求绝对 `cwd`，SSH 使用 `BatchMode=yes`，因此需预先配置 key。

已知限制：远端 pi 不支持；超时只杀本地 ssh 客户端；非登录 shell 的 PATH 可能找不到 nvm / asdf 安装的 CLI；远端 git 与探活使用同步调用，慢宿主会阻塞当次 Node 事件循环。建议先运行 `node dist/main.js hosts --probe` 排查。

## 插件与 SDK

插件协议 v1 使用 stdio + JSON Lines + JSON-RPC 2.0，方法为 `initialize` / `status` / `shutdown`。状态只允许 `busy` / `waiting` / `idle`，业务日志必须走 stderr。

```bash
npx create-quorum-plugin my-agent --template status
npx create-quorum-plugin my-agent --template probe

node dist/main.js plugin add .
node dist/main.js plugin trust <id>
node dist/main.js plugin list
node dist/main.js plugin remove <id>
```

插件清单与入口做哈希校验，支持签名索引、多版本、吊销、评分与跨 Hub 审计同步。详见 [插件 SDK](packages/plugin-sdk/README.md)、[插件脚手架](packages/create-quorum-plugin/README.md) 与 [插件架构](docs/PLUGIN-ARCHITECTURE.md)。

## 打包

### macOS

```bash
npm run build
npm run build:pi
npm run build:status
npm --prefix shell ci
npm --prefix shell run package:app
```

产物：

- `shell/dist-app/Quorum-darwin-<arch>/Quorum.app`
- `shell/dist-app/Quorum-<version>-<arch>.dmg`

`.app` 内含 Electron renderer、`Resources/hub`、vendor/pi 与状态 sidecar，可脱离仓库运行；仍需本机 Agent CLI、模型凭据与 `~/.agent-hub` 配置。当前为 ad-hoc 签名、未公证。`npm --prefix shell run package:app:no-dmg` 可跳过 DMG。

### Windows / Linux

```bash
npm run package:portable -- --platform linux --arch x64
npm run package:portable -- --platform win32 --arch x64
npm run package:installer -- --targets linux --arch x64   # AppImage + deb
npm run package:installer -- --targets win32 --arch x64   # NSIS
```

便携目录位于 `shell/dist-portable/<platform>-<arch>/Quorum-<platform>-<arch>/`，安装包位于 `shell/dist-installer/<platform>-x64/`。应在对应原生 runner 上构建；CI 的 `package-matrix.yml` 会真实构建并验收，`release-beta.yml` 在 tag 上发布三平台 beta artifact。当前 `build:status` 只产 macOS 二进制，Windows / Linux 包缺少 sidecar 时降级运行。

## 测试与验收

```bash
npm run smoke           # 无模型 smoke 套件，不消耗模型额度
npm run smoke:quorum    # 假 pi + 假 worker 的群主测试
npm run check:live      # 真实 Hub + 假 worker：委派、完成、会话回放
npm run check:packaged  # 验收 .app 内自带 Hub（需先 package:app:no-dmg）
npm run test:eval       # recorded-output 工具选择评测，不调模型
npm run e2e:live:dry    # 真实互联 e2e 的 dry-run

npm run verify          # 完整本地验证；需要 shell 依赖与 Go
npm run e2e             # 真实 Claude MCP 端到端；会消耗模型额度
npm run eval:live -- --cmd "<模型命令>"  # 显式调用真实模型
```

`smoke` 覆盖路由、群主、服务、守卫、状态、探测、会话、存储、委派、限额、续接、输出、MCP HTTP / stdio / 安装、事件内核、连接器、持久会话、审批、工作区与桌面同步等。测试使用隔离 home，避免污染真实 MCP 配置。

## 安全边界

- Hub 默认只监听回环地址；Agent 独立 token，只走 `Authorization` 头，query token 已禁用。
- `hub.json` 以 0600 落盘；会话令牌使用 HMAC、短 TTL、`read` / `orchestrate` / `submit` / `write` 能力分级与父线程绑定。
- Claude 只读会诊实例使用 `--strict-mcp-config` 并禁用写、执行、联网、Task 与 ToolSearch；写角色仅在 worktree 隔离下放开编辑权限。
- 群主默认无工具、无网络；浏览器中继需显式开启，并受白名单、调用上限与审计约束。
- Webhook 连接器使用 HMAC、时间窗与持久化重放防护；外部文本只作为不可信数据。
- 桌面深链、sessionId、启动命令、cwd 与 IPC 参数均有白名单 / 转义 / 路径校验。
- `node dist/main.js stop` / `POST /v1/stop` 会终止运行中的会诊与群主进程组。

## 已知限制

- **签名与分发**：没有 Developer ID 签名、公证或自动更新；对外分发需自行重签名与 notarize。
- **平台**：Windows / Linux 已有便携目录与安装包 CI，但 LaunchAgent、Accessibility 桌面贴合和部分原生面板行为仍为 macOS-only 或未做真机回归。
- **单用户本机**：没有多用户、A2A 联邦或跨 Hub 任务互联；插件审计同步不等于任务联邦。
- **数据库**：SQLite 仍使用 Node 实验特性；只有轻量加列迁移，没有版本化 schema 迁移、自动备份或降级路径。升级前请备份 `~/.agent-hub/hub.db`。
- **群主成本**：有次数、动作、跳数与粗估 token 限制，但没有模型金额硬预算或系统性质量评测。
- **远端执行**：SSH 超时残留、非登录 shell PATH、同步 git 阻塞与远端 pi 不支持等限制见上文。
- **结构化输出**：outputSchema 校验只支持 `type / properties / required / items / enum / additionalProperties:false` 子集。
- **连接器 / 审批**：没有 pending question 外投、设备配对、移动推送或 Cloud Relay。
- **原生会话**：进入原生窗口后不再受 Hub 无头工具与预算约束；Codex / Qoder 桌面真机验收受安装环境限制。

## 目录概览

```text
src/
  main.ts                 入口、服务组装、账本轮询、重启接管
  cli.ts / doctor.ts      CLI 与自检
  config.ts / types.ts    hub.json、默认值、能力解析与共享类型
  router.ts               ask / reply / 群聊 / 工作区线程与限额
  orchestration.ts        委派、任务图、续接、审批与输出契约
  quorum.ts               群主快照、提示词、动作解析与 guardrails
  waker.ts                无头执行、进程组、超时与远端包装
  session-daemon.ts       持久会话 supervisor
  pty-supervisor.ts       实验性真 PTY
  transcript-sync.ts      本地账本增量回采与防重
  desktop-runtime.ts      桌面运行时归一、深链、写锁与随包 CLI
  session-extract.ts      多运行时 sessionId 提取与 resume 参数
  event-kernel.ts         决策事件纯函数
  event-sink.ts           事务化事件 / 投影 / 回执 / outbox
  projection.ts           投影重建
  connectors.ts           Webhook 签名与重放防护
  connector-outbound.ts   签名回帖与 outbox
  approvals.ts            一次性审批令牌
  plugins.ts / plugin-index.ts / audit*.ts
  http.ts / mcp-tools.ts / mcp-shim.ts
  installers.ts / mcp-info.ts
  host-discovery.ts / host-router.ts / worktree.ts
web/
  app.html + dist/app.js   React + Astryx 唯一入口
  app/                    工作台、项目树、设置、原生视图与数据桥
  omb-data.js             壳数据桥；纯浏览器回落 mock
  omb.html / omb.js / omb.css  legacy，仅 smoke 夹具，不是运行时入口
shell/
  src/main/                Electron 主进程、Hub client、IPC、网页 / 桌面 / 终端面板
  src/preload/             contextBridge 白名单
  scripts/                 打包、便携目录、安装包与验收
packages/
  plugin-sdk/              插件协议 SDK
  create-quorum-plugin/    插件脚手架
cmd/quorum-status/        Go 状态 sidecar
vendor/pi/                群主 pi 源码快照
scripts/                  构建、smoke、e2e 与验收脚本
docs/                     交付记录、设计、插件与实施计划
```

## 文档

- [文档索引](docs/README.md)：查找交付、设计、插件与实施计划。
- [内测发布说明](release/RELEASE-NOTES.md) 与 [GUI 人工验收清单](release/GUI-ACCEPTANCE.md)：安装、验收与已知限制。
- [交付与验证矩阵](docs/DELIVERY.md)：安装、LaunchAgent、打包、回滚与历史验收记录。
- [插件架构](docs/PLUGIN-ARCHITECTURE.md)：插件协议、信任、签名与市场。
- [混合桌面会话接力](docs/superpowers/plans/2026-12-17-hybrid-desktop-phase1.md)：账本 / MCP / 手动同步范围。
- [工作区真实会话](docs/superpowers/plans/2026-12-17-workspace-conversation.md)：工作区消息到 Hub 线程的链路。
- [产品覆盖计划](docs/superpowers/plans/2026-12-12-product-coverage-deferred.md)：连接器、持久会话、审批、跨平台与 IDE 交互的完成边界。
- [下一阶段计划](NEXT_PLAN.md)：产品演进方向；未完成项以代码与测试为准。

本项目采用 MIT 许可；vendor/pi 为 MIT，字体为 SIL OFL 1.1。第三方声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
