# 侧边栏状态条 · Go 状态服务设计（路线 A）

> 状态：**设计稿 v2（评审修订版）**。v1 经一轮评审后修复 9 项，修订记录见文末。基于 95ee07c 快照 + 3 个未提交改动的现状调研写成。
> 参照项目：`refs/agent-hud-open`（agent-hud，Rust 15.3 万行 + Tauri + React，Apache-2.0）——只借鉴其**设计语言**与 **Snapshot 数据形状**，不移植其代码。
> 用户约束：该功能用 **Go** 编写；配额/统计类能力列二期。
> 前置条件：开发机需 Go 工具链（`brew install go`，本机当前未装；CI 由 setup-go 保证）。

---

## 0. TL;DR

- 新增一个**零外部依赖的 Go Sidecar 服务 `quorum-status`**（约 800–1200 行）：作为 hub 的 HTTP/SSE 客户端消费现有端点，在 Go 侧完成「每 agent 状态推导 + 注意力队列」，向壳主进程暴露 tiny REST+SSE。
- 壳（Electron main）新增 `status-client.ts`（完全仿照 `hub-client.ts` 的现存范式），把状态快照/事件经**既有 IPC 推送模式**转给 renderer；**hub 与 web 现有代码零改动**（MVP）。
- 侧边栏在 `renderShellSidebar` 的 agent 列表上扩展状态环与「N 项等你」注意力条，视觉照抄 agent-hud 的 glow 分级，色板复用 `--warp-*` 现成变量。
- 配置单一来源：壳只透传环境变量 + `AGENT_HUB_HOME`，URL/token 一律由 Go 自读 `hub.json`（poll mtime 热更新）；端口由壳探测后传入（唯一主路径）。
- 安全口径与 hub 对齐：Go 服务除 `/v1/status/health` 外全部要求 Bearer（同一 human token）。
- 打包：`build:status`（对标 `build:pi`，产出版本文件）+ `package-app.cjs` 的 `asar.unpackDir` 扩容 + CI `setup-go`。
- MVP 状态五态：busy / waiting / failed / done（瞬时）/ idle，口号「谁在忙 / 谁完成 / 谁在等你」全部有着落。

---

## 1. 现状事实清单（调研结论，全部带出处）

### 1.1 hub 数据面（src/）

| 事实 | 出处 |
|---|---|
| 存储 SQLite（`node:sqlite`，WAL），`<home>/hub.db`，四张表 threads/messages/events/group_messages | `src/store.ts:5-56` |
| 事件广播 = 落库（seq 自增）+ SSE 推送 + 通知 Quorum | `src/main.ts:48-55` |
| REST 端点：`/v1/agents`、`/v1/threads`、`/v1/group/messages`、`/v1/quorum/status`、`/v1/events/history?since=` | `src/http.ts:88 / 243 / 199 / 94 / 265` |
| SSE 事件流 `/v1/events`（Bearer 鉴权，127.0.0.1 only） | `src/http.ts:71-83` |
| 除 `/v1/health` 外一切端点要求 Bearer（本地也鉴权） | `src/http.ts:85-86` |
| **完整快照 `buildSnapshot()` 已存在但无 HTTP 端点暴露**（只喂 LLM 巡检提示词）：agents(含 busy)/threads/open_threads/pending_manual/group_messages/recent_events/stats | `src/quorum.ts:447-489` |
| `status()` 暴露计数类摘要（open_threads、dispatches_last_hour、reviews_last_hour、last_review、last_error…） | `src/quorum.ts:209-240` |
| **agent 的 busy 在 hub 进程内存里**（`waker.activeCount()`），数据库无此列 | `src/waker.ts:42-46` |
| 线程生命周期：insert=submitted → 唤醒前同步置 working + emit consult.started → 成功 completed / 失败 failed → 人工回复 completed | `src/router.ts:104/143/149/158/179-184/225` |
| **群主巡检不建线程、不发 consult.* 事件**：`quorum.review()` 直接调 `waker.run()`，只发 quorum.review_started/finished；巡检中标志只在 `status().running` | `src/quorum.ts:268-311 / 357-359` |
| 事件类型：thread.created/closed/deleted、message.created、group.message/cleared、consult.started/finished/timeout、limit.hit、quorum.* | `src/router.ts`、`src/quorum.ts` emit 点 |
| hub 以 launchd 常驻或手工 `node dist/main.js serve` 运行；**壳不 spawn hub**；hub 自己按 hub.json mtime 热重载 | `src/service.ts:120`、`src/main.ts:69`、`src/http.ts:342-353` |

### 1.2 web 控制台（web/）

| 事实 | 出处 |
|---|---|
| `web/index.html` 才是壳内真控制台；`warp-layout.html` 是**纯静态设计参照**（不挂 app.js） | `web/index.html:293-295`、`web/warp-layout.html:646-667` |
| app.js 双模式：`SHELL ? initShellMode() : mock`；mock 模式的 `HUB_API_BASE` 硬编码 7676 仅用于浏览器演示 | `web/app.js:9 / 798 / 3020-3033` |
| **壳模式 renderer 从不直连 hub**：`window.shell` 桥 → IPC → main `HubClient` → REST+SSE | `web/app.js:1304-1358` |
| **CSP `connect-src 'self'`**：renderer 禁止 fetch 任何端口（含 7676） | `web/index.html:6` |
| 无定时轮询；「SSE 事件 → 300ms 防抖拉线程列表」 | `web/app.js:2406-2450` |
| 运行时侧边栏 = `aside.warp-sidebar#warpSidebar`，渲染函数 `renderShellSidebar`：`#groupChatList`（线程+全局频道）、`#agentList`（agent）、foot 设置入口 | `web/index.html:65-109`、`web/app.js:1395-1502` |
| busy 判定 = 派生自 `status==='working'` 线程的 from/to 集合 | `web/app.js:1512-1521` |
| `live{}` 是 hub 数据只读镜像；`publishShellState()` 写 `window.__shellState` 供壳 selftest 探针 | `web/app.js:133-173 / 2452-2480` |

### 1.3 Electron 壳（shell/）

| 事实 | 出处 |
|---|---|
| `HubClient` 宪法：「只走 HTTP：REST 取数/操作，SSE 增量；**token 只在 main 进程持有，不进入 renderer**」 | `shell/src/main/hub-client.ts:4-7` |
| 地址解析（壳侧既有实现，状态服务复用同一文件同一规则）：`AGENT_HUB_HOME`（默认 `~/.agent-hub`）→ `hub.json` 读 port/host/`agents[human].token`；`AGENT_HUB_URL/TOKEN` env 覆盖 | `hub-client.ts:385-424` |
| snapshot = 4 个并发 GET；SSE 断线指数退避 1s→10s；重连先 `history?since=` 补放（≤40 批×500 条）；事件按 seq 去重、环形保留 500 条 | `hub-client.ts:182-187 / 278-295 / 364-383` |
| main→renderer 推送通道**已存在**：`hub:event`、`hub:status`（preload subscribe 封装） | `shell/src/main/index.ts:27-34`、`shell/preload/index.ts:11-61` |
| IPC 全清单（renderer→main invoke + main→renderer push） | `shell/src/main/ipc.ts:33-170` |
| 打包/开发双路径解析范式（asar 只读） | `shell/src/main/window.ts:25-29`、`index.ts:18-19` |
| 子进程管理范式：白名单命令 + 状态机 + `onExit` 身份守卫 | `shell/src/main/cli-pane.ts:31-35 / 63-96` |
| BrowserWindow 加载 `web/index.html`；`contextIsolation:true`、`sandbox:true` | `shell/src/main/window.ts:6-31` |
| 测试替身 fake-hub：支持 `/v1/events` SSE 活推，但 `/v1/events/history` 恒返回空数组 | `shell/scripts/fake-hub.cjs:104-120` |

### 1.4 打包与 CI（shell/scripts、.github）

| 事实 | 出处 |
|---|---|
| `package:app` = tsc → stage（dist-electron + web + node_modules + 最小 package.json）→ @electron/packager → ad-hoc `codesign --deep` → dmg | `shell/scripts/package-app.cjs:59-154` |
| 产物结构自检三样（MacOS 主程序 / app.asar / node-pty 解包）；Electron 版本严格回读 | `package-app.cjs:107-125` |
| 离线通道 `ELECTRON_ZIP_DIR`（指向本地 electron zip 目录） | `package-app.cjs:37-47 / 98` |
| **不做公证**（对外分发需自行 Developer ID + notarize） | `package-app.cjs:6-7 / 142-143` |
| asar 内不可 spawn 原生二进制 → 必须 `asar.unpackDir` | `package-app.cjs:94` |
| CI 仅 `verify.yml`：push/PR/workflow_dispatch；smoke job（macos-latest arm64，node 22，四步）；package job 仅手动；**无 Go 工具链** | `.github/workflows/verify.yml:9-43` |
| `npm run verify` = build + smoke×4 + shell build + pty-smoke；`build:pi` 是「vendored 子构建」范式 | `package.json:22-23` |
| 端口等待范式（isPortOpen / waitForHealth） | `src/service.ts:175-215` |

---

## 2. 总体架构

```
                 ┌──────────────────────────── 本机（127.0.0.1）────────────────────────────┐
                 │                                                                        │
  hub (Node)     │  REST /v1/*  +  SSE /v1/events          ┌─ Go sidecar: quorum-status    │
  dist/main.js   │◄───────────────────────────────────────│  (零依赖，stdlib only)         │
  serve          │  Bearer human token（Go 自读 hub.json） │  · upstream client（REST+SSE） │
                 │                                         │  · 状态推导 engine            │
                 │                                         │  · /v1/status/snapshot        │
                 │                                         │  · /v1/status/events (SSE)    │
                 │                                         │  · /v1/status/health          │
                 │                                         └───────┬───────────────────────┘
  Electron main  │                                                 │ HTTP + SSE（127.0.0.1:<壳传端口>）
  shell/         │  HubClient（既有）        StatusClient（新增，仿 HubClient）               │
                 │      │ IPC 推送                    │ IPC 推送（status:snapshot/status:event）
                 │      ▼                            ▼                                      │
                 │  renderer (web/index.html, CSP connect-src 'self')                        │
                 │      live{} 镜像 → renderShellSidebar 扩展 → 状态环 + 注意力条            │
                 └──────────────────────────────────────────────────────────────────────────┘
```

**四个关键设计决定（含被否方案）**：

1. **Go 服务做 hub 的 HTTP/SSE 客户端，不直读 `hub.db`**。否方案：Go 用 sqlite 驱动只读打开 WAL 库——busy 在 hub 内存里拿不到、WAL 只读并发坑、schema 耦合，全部规避。
2. **renderer 不直连 Go 服务**（CSP 禁止），由 main 进程 `StatusClient` 代理转 IPC——与 `HubClient` 完全同构，token/端口不出 main。
3. **hub 零改动**。否方案：给 hub 加 `/v1/snapshot` 端点直接暴露 `buildSnapshot()`——能省 Go 侧聚合，但违背「先不动 hub」且把状态逻辑留在了 TS；列为二期可选项。
4. **Go 服务由壳 spawn 并 supervise**（壳本来就是桌面入口）。否方案：launchd 第二条 plist（hub 已有的 `src/service.ts` 生成器可仿写）——对 MVP 过重，列二期。

**配置单一来源原则**（v2 修订）：URL / token / home 的解析只发生在两个地方——hub 自己读 `hub.json`，Go 服务读同一个 `hub.json`（规则照抄 `hub-client.ts:385-424`，含 env 覆盖）。**壳不做解析、不注入**，只透传自身进程环境 + 保证 `AGENT_HUB_HOME` 有值。这样不存在「壳灌进去的值过期」问题：hub 换端口时 Go 侧 poll mtime 自然跟上（§3.3）。

---

## 3. Go 服务设计（`cmd/quorum-status/`）

### 3.1 模块划分

```
cmd/quorum-status/            # 独立 Go module（module quorum-status, go 1.22，零外部依赖）
├── go.mod                    # 无 require；go.sum 不需要
├── main.go                   # 入口：--version/--port flag、装配、SIGTERM 优雅退出
├── config.go                 # 配置：AGENT_HUB_HOME / AGENT_HUB_URL / AGENT_HUB_TOKEN / QUORUM_STATUS_PORT
├── upstream/
│   ├── types.go              # 上游 DTO：HubAgent/HubThread/HubGroupMessage/HubQuorumStatus/HubEvent
│   └── client.go             # hub 客户端：4 个并发 GET + SSE + 退避重连 + history 补放
├── status/
│   ├── model.go              # 输出模型：StatusSnapshot / AgentStatus / AttentionItem / StatusEvent
│   ├── derive.go             # 状态推导：五态 + attention 队列（纯函数，可单测）
│   └── engine.go             # 引擎：事件→内存态→发布 StatusEvent；快照组装
└── server/
    └── http.go               # 127.0.0.1 only：/v1/status/snapshot、/v1/status/events(SSE)、/v1/status/health
```

分层原则照搬 agent-hud 的边界纪律（其 `docs/platform-architecture.md` 的 ownership 表）：`upstream` 只负责「取数」，`status` 只负责「推导」，`server` 只负责「暴露」，互不越界。全部标准库，`go vet` + `go test ./...` 即可保证质量，不引入模块代理依赖。

### 3.2 配置与启动

| 项 | 规则 |
|---|---|
| 监听 | `127.0.0.1` only（与 hub `src/http.ts:2` 同纪律） |
| 端口 | **主路径：壳探测空闲端口后以 `QUORUM_STATUS_PORT` 传入**（壳 probe 7677..7687，范式照 `src/service.ts:175-190`）；回落：无该 env 时（开发手工运行）Go 自 probe 7677..7687。最终端口写入 `/v1/status/health` 与 snapshot 的 `listen` 字段 |
| 上游 hub | `AGENT_HUB_URL` env 覆盖优先；否则 `AGENT_HUB_HOME`（默认 `~/.agent-hub`）→ 读 `hub.json` 的 `host:port`。规则与 `hub-client.ts:385-424` 逐条一致 |
| 凭证 | `AGENT_HUB_TOKEN` env 覆盖优先；否则 `hub.json` 的 `agents[human].token`。**只进 Go 进程内存，不落盘、不进任何对 renderer 的输出**。该 token 同时用于本服务下游端点的 Bearer 校验（§3.6） |
| 下游鉴权 | `/v1/status/snapshot` 与 `/v1/status/events` 要求 `Authorization: Bearer <同一 human token>`；`/v1/status/health` 不鉴权（循 hub `/v1/health` 先例，`src/http.ts:60-63`） |
| 版本 | `-ldflags "-X main.version=<package.json version>"`；`--version` 输出 `quorum-status <version> (<goos>/<goarch>)` |

### 3.3 上游客户端（upstream/client.go）

- **全量快照**（启动 + 重连后 + 每 30s 兜底）：4 个并发 GET——`/v1/agents`、`/v1/threads?limit=1000`、`/v1/group/messages?limit=200`、`/v1/quorum/status`（端点集同 `hub-client.ts:182-187`；threads 取 1000 而非 100——stats 计数口径对齐 `buildSnapshot` 的 `listThreads(1000)`，`src/quorum.ts:456/481-487`），单项 8s 超时。
- **增量**：SSE `GET /v1/events`（Bearer），帧按 `\n\n` 边界、只认 `data:` 行；连接后先 `GET /v1/events/history?since=<lastSeq>` 补放（≤40 批×500 条），按 seq 去重——行为与 `hub-client.ts:349-383` 一致。
- **hub.json 热更新**：每 5s stat 一次 `<home>/hub.json` 的 mtime，变化则重读 host/port/token 并重连上游（范式照 hub 自己的 `maybeReload`，`src/http.ts:342-353`）——hub 换端口/换 token 时 Go 侧自动跟上，**不需要壳做任何事**。
- **重连**：指数退避 1s→10s 上限；连续失败 → hub 置 offline（UI 走既有 `.shell-offline-banner` 视觉）。

### 3.4 状态推导（status/derive.go，纯函数）

每个 agent 的 `state`（状态条分级的核心；优先级从高到低，取第一个命中）：

| state | 判定规则（全部来自 hub 现有事实） | 视觉（agent-hud 语义映射） |
|---|---|---|
| `busy` | ① 该 agent 是某条 `status==='working'` 线程的 from/to；或 ② 该 agent `role==='quorum'` 且 `/v1/quorum/status` 的 `running===true`（群主巡检不建线程也不发 consult 事件，只能用这个标志，见 §1.1）；或 ③ SSE 见到 `consult.started` 未见配对 `consult.finished/timeout` | 呼吸动画环（agent-hud glow「干活的 agent 动得更快」） |
| `failed` | 最近（≤24h）存在 `status==='failed'` 的相关线程；或（仅 quorum agent）`last_error` 非空**且 `last_review_at` 在 1 小时内**（防 stale error 长红，v2 修订） | 红色环（90% 档语义：紧急） |
| `waiting` | open 线程（submitted/working）且 to 方 `wake_mode==='manual'`——即**在等人**。实现化简：`router.reply` 原子地插 `answer` 并关线程（`src/router.ts:213-225`），故 open+manual ⇔ 尚未人工回复，无需再按线程拉消息判 `last_message.type`（与 `buildSnapshot` 的 pending_manual 口径行为等价，少 N 次 HTTP） | 黄色环（70% 档语义：需要你注意） |
| `done` | ≤`QUORUM_STATUS_DONE_WINDOW_S`（默认 600s）内该 agent 有 `completed` 线程——瞬时态，窗口过后落回 idle（v2 修订，落地「谁完成」） | 实心绿环亮起后渐隐 |
| `idle` | 其余 | 暗环（`--warp-text-hint`） |
| （hub 级）`offline` | 上游不可达 | 既有 offline banner |

**attention 队列**（「N 项等你」的数据源，按 age 倒序）：

| kind | 来源 |
|---|---|
| `pending_manual` | open 线程 ∧ to 方 wakeMode=manual ∧ last_message 非 answer（= `buildSnapshot` 的 pending_manual 口径，`src/quorum.ts:452-455`） |
| `failed_thread` | `status==='failed'` 且 ≤24h |
| `quorum_error` | `/v1/quorum/status` 的 `last_error` 非空且 `last_review_at` 在 1h 内（v2 修订，同 failed 时效） |

**stats**：open/completed/failed/pending_manual 计数（对齐 `src/quorum.ts:481-487` 口径）。

### 3.5 数据模型（输出契约）

```go
type StatusSnapshot struct {
    SchemaVersion int             `json:"schema_version"` // 1
    GeneratedAt   string          `json:"generated_at"`
    Listen        string          `json:"listen"`         // "127.0.0.1:7677"
    Version       string          `json:"version"`        // quorum-status 版本（壳启动时校验）
    Hub           HubStatus       `json:"hub"`
    Agents        []AgentStatus   `json:"agents"`
    Attention     []AttentionItem `json:"attention"`
    Stats         StatusStats     `json:"stats"`
}

type HubStatus struct {
    Online             bool    `json:"online"`
    BaseURL            string  `json:"base_url"`
    Home               string  `json:"home"`
    QuorumEnabled      bool    `json:"quorum_enabled"`
    QuorumRunning      bool    `json:"quorum_running"`
    OpenThreads        int     `json:"open_threads"`
    DispatchesLastHour int     `json:"dispatches_last_hour"`
    LastReviewAt       *string `json:"last_review_at"`
    LastError          *string `json:"last_error"`
}

type AgentStatus struct {
    ID              string  `json:"id"`
    DisplayName     string  `json:"display_name"`
    Runtime         string  `json:"runtime"`
    Role            string  `json:"role"`
    WakeMode        string  `json:"wake_mode"`
    State           string  `json:"state"`      // busy|waiting|failed|done|idle
    StateSince      string  `json:"state_since"`
    OpenThreads     int     `json:"open_threads"`
    WaitingOnYou    bool    `json:"waiting_on_you"`
    LastThreadTitle *string `json:"last_thread_title"`
    LastEventAgeS   *int    `json:"last_event_age_s"`
}

type AttentionItem struct {
    Kind     string `json:"kind"`      // pending_manual|failed_thread|quorum_error
    ThreadID string `json:"thread_id"` // quorum_error 时为空
    Title    string `json:"title"`
    From     string `json:"from"`
    To       string `json:"to"`
    AgeS     int    `json:"age_s"`
    Detail   string `json:"detail"`
}

type StatusStats struct {
    Open          int `json:"open"`
    Completed     int `json:"completed"`
    Failed        int `json:"failed"`
    PendingManual int `json:"pending_manual"`
}
```

### 3.6 API 与事件形状

```
GET /v1/status/health    → {"ok":true,"ready":true,"version":"0.2.0","listen":"127.0.0.1:7677","hub_online":true}  （无鉴权；`ready`=首帧快照已落库，壳必须等它再拉 snapshot，否则拿到零值）
GET /v1/status/snapshot  → StatusSnapshot（完整 JSON，见 3.5）                                                  （Bearer）
GET /v1/status/events    → text/event-stream，每帧 data: 一个 StatusEvent                                       （Bearer）
```

`StatusEvent`（SSE 帧体）：

```json
{"seq":12,"ts":"2026-11-15T09:00:00.000Z","kind":"agent.state_changed",
 "agent_id":"codex","thread_id":"t-42",
 "detail":{"from":"idle","to":"busy"}}
```

| kind | 触发 | detail |
|---|---|---|
| `agent.state_changed` | 某 agent 状态迁移（含 done→idle 的窗口消退） | `{from,to}` |
| `attention.added` / `attention.cleared` | 注意力队列增删 | `{item}` |
| `hub.online` / `hub.offline` | 上游可达性变化 | `{base_url}` |
| `snapshot.rev` | 聚合类变化（节流 ≤1/s） | `{revision}`（renderer 收到后拉一次全量） |

壳侧 `StatusClient` 的消费协议与 `HubClient` 对称：连上先 `GET /v1/status/snapshot`，之后 SSE 事件驱动局部更新，`snapshot.rev` 防抖 300ms 拉全量（与 renderer 现有 `scheduleThreadsRefresh` 同节奏，`web/app.js:2406-2415`）。

---

## 4. hub 状态 → 状态条数据模型映射

| hub 现有字段（出处） | → Go 模型 | 状态条用途 |
|---|---|---|
| `Agent{id,runtime,role,wakeMode,dispatchable,displayName}`（`src/types.ts:43-59`，`/v1/agents`） | `AgentStatus` 静态字段 | 每行 agent 的身份与图标 |
| `Thread.status∈{submitted,working,completed,failed,canceled}`（`types.ts:61`） | `state`/`OpenThreads`/`LastThreadTitle` | busy/failed 判定 |
| `quorum.status().running`（`src/quorum.ts:221`） | quorum agent 的 `busy` | 群主巡检中可见（v2 修订，见 §1.1） |
| `quorum.status().last_review_at/last_error`（`src/quorum.ts:236-238`） | `failed` 时效 + `quorum_error` | 防 stale 长红（v2 修订） |
| `Message{type,status}` + `wakeMode==='manual'`（`types.ts:62-63`） | `waiting_on_you` / `attention(kind=pending_manual)` | 「在等你」 |
| `completed` 线程 + `updated_at` | 瞬时 `done` | 「谁完成」（v2 修订） |
| `consult.started/finished/timeout` 事件 | `state=busy` 的实时性 | 呼吸动画起停 |
| `events`（seq, ts, kind, agentId, threadId） | `LastEventAgeS` + 事件驱动 | 「最近活跃」 |

> agent-hud 的 Snapshot 里 quota/token/pricing 部分**不映射**——Quorum 今天没有这些事实，二期自建账本后再补（见 §9）。

---

## 5. 集成点

### 5.1 shell 主进程（新增，零改动现有文件的行为）

**`shell/src/main/status-client.ts`**（新文件，仿 `hub-client.ts`）：

- **二进制定位**（双路径，照 `window.ts:25-29`）：打包态 `join(process.resourcesPath,'app.asar.unpacked','bin','quorum-status')`；开发态 `join(repoRoot,'dist','status','quorum-status-<goos>-<goarch>')`。不存在 → 状态特性静默关闭（UI 隐藏状态条，不报错）。
- **spawn**（照 `cli-pane.ts` 范式）：`child_process.spawn`，env = **原样透传进程环境**（用户自设的 `AGENT_HUB_URL/TOKEN` 自然继承）+ `AGENT_HUB_HOME` 兜底（默认 `~/.agent-hub`）+ `QUORUM_STATUS_PORT=<壳 probe 7677..7687 得到的空闲端口>`。**壳不解析 URL/token**（§2 单一来源）。
- **supervise**：意外退出 → 退避重启（1s→10s），**最多 5 次**后放弃并推一条 warning（防配置错误导致无限重启烧 CPU，v2 修订）；`before-quit` → SIGTERM + 等 3s → SIGKILL。
- **单例**：spawn 挂在 `app.whenReady` 级（与既有 `ensureHub` 同级，`index.ts:59-66`），**不挂窗口级**——多窗口时只能有一个实例（v2 修订，备忘）。
- **客户端**：启动后轮询 `/v1/status/health` 至 ok（照 `service.ts:207` 的 waitForHealth）；SSE 连 `/v1/status/events`（Bearer 用 HubClient 已解析的 human token，同文件同规则，不新增解析逻辑）；断线退避 + 重连拉 snapshot。
- **版本校验**：期望值来自随二进制分发的 `version.txt`（§6.1/§6.2），与 health 的 `version` 比对，不一致 → 推一条 warning（「状态服务版本不匹配」），不阻断。

**IPC**（`ipc.ts` / `preload/index.ts` 各加两行，模式与现有完全一致）：

| 通道 | 方向 | 用途 |
|---|---|---|
| `status:snapshot` | renderer→main invoke | 首次/重连后拉全量 |
| `status:event` | main→renderer push | SSE 事件转发（与 `hub:event` 同构） |

### 5.2 web 控制台（新增一个文件，不改 app.js 主体）

**`web/status-bar.js`**（新文件，`index.html:293-295` 处 app.js 之后加载）：

- 读 `live.status`（新镜像字段，由 `status:snapshot`/`status:event` 填充，写方只有它自己）；
- 渲染挂载点：`renderShellSidebar`（`app.js:1395`）的 `#agentList` 每项加状态环；agent 列表上方插注意力条（`N 项等你`，点击 → 既有 `selectShellTarget('thread', id)` 跳转，`app.js:1523`）；
- **状态权威规则**（v2 修订）：状态服务在线时，agent 行的一切状态视觉以 `live.status` 为准；服务不在线时回落到既有 `busyShellAgents`（`app.js:1512`）派生——单一渲染路径，不会双轨显示；
- CSS 全部复用 `--warp-*`（`style.css:48-133`）：忙=`--warp-ansi-green` 呼吸（与既成事实一致，`style.css:1668`）、等你=`--warp-ansi-yellow`、失败=`--warp-ansi-red`、完成=`--warp-green` 实心渐隐、空闲=`--warp-text-hint`；动画尊重 `prefers-reduced-motion`；
- `publishShellState()`（`app.js:2452`）投影增加 `status:{agents:{busy,waiting,failed,done,idle},attention:n,goVersion,hubOnline}`——壳 selftest 探针（`index.ts:87+` 的 runSelfTest）可直接断言。

### 5.3 hub 与 web 现有代码

**MVP 零改动。**（可选二期：hub 暴露 `/v1/snapshot`。）

---

## 6. 构建与打包

### 6.1 仓库内新增

| 文件 | 说明 |
|---|---|
| `cmd/quorum-status/go.mod` + 源码 | 独立 Go module，放 `cmd/` 下与 TS 源码平级；`dist/` 已被 `.gitignore` 忽略，产物不污染 git |
| `scripts/build-status.mjs` | 仿 `build:pi` 的子构建范式：读 `package.json` version → `go build -ldflags "-X main.version=…"` 两遍（`GOOS=darwin GOARCH=arm64` 与 `amd64`，macOS 上天然交叉编译）→ 输出 `dist/status/quorum-status-darwin-{arm64,amd64}`；**同时写 `dist/status/version.txt`（version + goos/goarch 矩阵，v2 修订：壳的版本期望值来源）**。`go` 不在 PATH 时警告并跳过（本地纯 TS 工作流不被打断），CI 因有 setup-go 而严格 |
| `scripts/status-smoke.mjs` | 起**专用替身 `scripts/status-stub-hub.cjs`**（v3 修订：`fake-hub.cjs` 数据固定——一条 completed 线程、两个 agent，表达不了五态矩阵与 attention 队列；专用替身允许冒烟脚本经 `POST /__smoke/state` 改写数据并推 SSE 事件）+ 起 Go 二进制 → 断言后杀。挂进 `package.json` 的 `smoke` 链（二进制缺失时警告跳过，不阻断无 Go 机器）。覆盖：401/200 鉴权、五态矩阵、attention 倒序、stats、事件全链路（替身推事件 → Go 防抖刷新 → `status:events` 收 `agent.state_changed`）。**不覆盖 SSE 补放（替身 history 恒空）——补放用例对真 hub 手验** |
| `package.json` | 新增 `build:status`；`verify` 在 `npm run build` 后追加（CI 有 Go；本地 go 缺失时 build:status 跳过） |
| `.github/workflows/verify.yml` | 两个 job 均加 `actions/setup-go@v5`；`build:pi` 后加 `npm run build:status`；package job 的 `package:app` 前同样保证已构建 |

### 6.2 `shell/scripts/package-app.cjs` 改动点（5 处，均可对照现有范式）

1. **拷贝**（:59-69 那组 `cpSync` 旁）：`dist/status/quorum-status-<goarch>` → `stage/bin/quorum-status` 并 `chmod 0o755`；**同拷 `dist/status/version.txt` → `stage/bin/version.txt`**（v2 修订）。goarch 映射 `arm64→darwin-arm64`、`x64→darwin-amd64`；缺失即 `exit 1`（照 :44-47 风格）。
2. **asar 解包**：`asar.unpackDir` 从字符串 `'node_modules/node-pty'`（:94）改数组 `['node_modules/node-pty','bin']`——产物落 `Contents/Resources/app.asar.unpacked/bin/quorum-status`（asar 内不可 spawn）。
3. **结构自检**（:107-114 checks 数组）：追加「bin/quorum-status 与 bin/version.txt 存在且二进制可执行」。
4. **版本纪律**（照 :115-125 的 Electron 回读范式）：打包后跑 `quorum-status --version`，与 `bin/version.txt` 及 `package.json` version 三方比对，不一致即失败——杜绝「壳新二进制旧」。运行时壳读 `bin/version.txt` 得期望值，与 health 返回值再比一次（v2 修订）。
5. **签名**：ad-hoc `codesign --deep`（:127）会覆盖嵌套 Mach-O；单独放入 Resources 的二进制建议显式再签一次该文件（或接受 --deep 覆盖），dmg 前复验。将来换 Developer ID 公证时，Go 二进制必须进签名集合（既有缺口，不因本设计产生）。

### 6.3 CI 矩阵

- smoke/package 两 job 均 `macos-latest`（arm64）+ `setup-go`；amd64 产物由 macOS 上的 Go 交叉编译产生（`GOOS=darwin GOARCH=amd64`），**不需要 x64 runner**——这正是选 Go 而非预编译 node 原生模块的结构性优势。
- `package` job 保持 `workflow_dispatch` 手动触发不变。

---

## 7. MVP 落地步骤（谁在忙 / 谁完成 / 谁在等你）

| # | 步骤 | 产出 | 验收 |
|---|---|---|---|
| 0 | 前置：开发机装 Go（`brew install go`，本机当前未装——v2 修订补记） | 工具链 | `go version` ≥ 1.22 |
| 1 | Go 骨架：go.mod + main/config + `--version` | 二进制可起，health 通 | `quorum-status --version` 输出版本 |
| 2 | upstream client：4 并发 GET + SSE + 补放 + 退避 + hub.json mtime 热更新 | 能 mirror hub 事实 | 对 fake-hub 跑通断线重连；改 hub.json 端口后上游自动跟上 |
| 3 | derive + engine：五态状态机 + attention + snapshot/events API + Bearer | 核心逻辑 | `status-smoke.mjs` 全绿（§6.1 用例清单）；无 token 请求 snapshot 得 401 |
| 4 | 壳：status-client.ts（spawn/supervise≤5 次/SSE/版本校验）+ IPC 两通道 + preload 两行 | 壳能拿到状态 | `hub-smoke.cjs` 同款无头探针跑通；版本不匹配出 warning |
| 5 | web：status-bar.js（五态环 + 注意力条 + offline 复用 + 权威规则）+ `__shellState` 投影 | 侧边栏可见 | 壳 selftest 探针断言五态与 attention 计数 |
| 6 | 构建打包：build-status.mjs（含 version.txt）+ package-app.cjs 5 处 + CI setup-go | dmg 内含二进制 | 打包态 `quorum-status --version` 三方校验通过；dmg 安装后状态条在壳内工作 |
| 7 | 文档：DELIVERY.md 记一笔 + 本设计稿归档 | 可交接 | — |

步骤 1–3 不依赖壳和 web，可先行；4–5 依赖 3 的契约冻结；6 收尾。

---

## 8. 风险与对策

| 风险 | 对策 |
|---|---|
| 壳不养 hub，Go 服务成「私生子」：hub 重启/换端口时 Go 侧失效 | Go 自己 poll hub.json mtime（5s）热更新上游地址（§3.3）；壳零参与 |
| token 泄露面（Go 进程与下游端点都持 human token） | 与 HubClient 同权同级：只在 main/Go 进程内存；不写盘、不进 renderer、不进任何 snapshot 输出；plist/env 不落 token（循 `src/service.ts:5-8` 纪律） |
| 下游端点无鉴权被同机其他进程读线程标题 | Bearer 同一 human token（§3.6），health 除外 |
| CSP 使 renderer 不能直连 Go 服务 | 已设计为 IPC 代理；无需改 CSP |
| asar 内不可 spawn | `unpackDir` 数组化 |
| 双架构/签名 | Go 交叉编译一条命令；ad-hoc `--deep` 覆盖 + 单独复签；公证缺口照旧记录在案 |
| 版本错配（壳新/二进制旧） | ldflags 烧版本 + version.txt 三方比对 + 运行时 health 校验（§6.2-4） |
| Go 启动即崩导致无限重启 | 退避重启最多 5 次后放弃 + warning（§5.1） |
| 状态推导与 hub 事实漂移 | 推导规则全部锚定 hub 现有字段/事件（§4 表），hub 不改则不会漂移；derive.go 纯函数单测锁定口径 |
| 团队 Go 经验/工具链门槛 | 零外部依赖 + stdlib only；build:status 对无 go 环境警告跳过；壳对二进制缺失静默降级 |
| 事件乱序/重复 | 沿用 hub 的 seq 语义：按 seq 去重、`history?since=` 补放、环形缓冲 |

---

## 9. 二期（明确不做）

1. **hover 详情面板**：agent-hud `HoverPanel` 的 Quorum 版（该 agent 的线程、待答、最近事件）——MVP 只有点击跳转既有线程详情。
2. **配额/用量统计**：Go 侧消费 `consult.finished` 的 token 估算自建账本（SQLite/boltdb），glow 的百分比语义此时才真正启用（agent-hud 的 quota ring 需要它）。
3. **MCP 布局工具**：agent 通过 MCP 改侧边栏状态条布局（agent-hud「Build your own UI」对应物）。
4. **launchd 独立托管**：仿 `src/service.ts` 生成第二条 plist，使状态服务不依赖壳存活。
5. **hub 侧 `/v1/snapshot` 端点**：若不愿让 Go 重复聚合，可由 hub 直接暴露 `buildSnapshot()`（TS 改 3 行 + 测试）。

---

## 附：快照 JSON 示例

```json
{
  "schema_version": 1,
  "generated_at": "2026-11-15T09:00:03.412Z",
  "listen": "127.0.0.1:7677",
  "version": "0.2.0",
  "hub": {
    "online": true, "base_url": "http://127.0.0.1:7676", "home": "/Users/wweiqi/.agent-hub",
    "quorum_enabled": true, "quorum_running": true,
    "open_threads": 3, "dispatches_last_hour": 1,
    "last_review_at": "2026-11-15T08:59:58Z", "last_error": null
  },
  "agents": [
    { "id": "quorum", "display_name": "Quorum 群主", "runtime": "pi", "role": "quorum",
      "wake_mode": "consult", "state": "busy", "state_since": "2026-11-15T08:59:58Z",
      "open_threads": 0, "waiting_on_you": false,
      "last_thread_title": null, "last_event_age_s": 5 },
    { "id": "codex", "display_name": "Codex", "runtime": "codex", "role": "member",
      "wake_mode": "consult", "state": "busy", "state_since": "2026-11-15T08:58:11Z",
      "open_threads": 1, "waiting_on_you": false,
      "last_thread_title": "review: shell 打包脚本", "last_event_age_s": 12 },
    { "id": "claude", "display_name": "Claude", "runtime": "claude", "role": "member",
      "wake_mode": "consult", "state": "done", "state_since": "2026-11-15T08:56:40Z",
      "open_threads": 0, "waiting_on_you": false,
      "last_thread_title": "fix: 端口占用提示", "last_event_age_s": 203 },
    { "id": "human", "display_name": "人类观察员", "runtime": "human", "role": "human",
      "wake_mode": "manual", "state": "waiting", "state_since": "2026-11-15T08:57:40Z",
      "open_threads": 1, "waiting_on_you": true,
      "last_thread_title": "问：端口占用怎么处理", "last_event_age_s": 83 }
  ],
  "attention": [
    { "kind": "pending_manual", "thread_id": "t-42", "title": "问：端口占用怎么处理",
      "from": "codex", "to": "human", "age_s": 83, "detail": "manual 成员待人工回复" }
  ],
  "stats": { "open": 3, "completed": 18, "failed": 1, "pending_manual": 1 }
}
```

---

## 修订记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v1 | 2026-11-15 | 首版：路线 A 架构、Go 服务设计、集成点、打包改造、MVP 七步 |
| v2 | 2026-11-15 | 评审修订 9 项：① 群主巡检 busy 特判（`status().running`）；② 新增瞬时 `done` 态（600s 窗口，落地「谁完成」）；③ `quorum_error`/`failed` 加 `last_review_at` 1h 时效；④ 上游配置单一来源——壳只透传 env + `AGENT_HUB_HOME`，Go 自读 hub.json 并 poll mtime 热更新，删除「壳重灌 env 重启 Go」；⑤ 端口统一为壳传端口主路径，Go self-probe 仅开发回落；⑥ 下游端点加 Bearer 鉴权（health 除外）；⑦ 版本期望值机制落地（`version.txt` 随二进制分发，三方比对）；⑧ 壳监督加 max retries 5 次 + app 级单例备忘；⑨ 补记前置条件（开发机需 Go，本机未装；fake-hub history 恒空，补放用例对真 hub 手验） |
| v3+ | 2026-11-15 | **状态更新（非设计变更）**：步骤 4–5 已由另一并行会话落地——`shell/src/main/status-client.ts`、`shell/src/main/ipc.ts`/`preload/index.ts` 扩展、`web/status-bar.js`、`shell/scripts/status-smoke.cjs` + `status-ipc-smoke.cjs`（替身 electron 验证 IPC 契约），视觉评审进行中（`.sb-review/` 截图 + `docs/status-bar-visual-review.md`）。其壳侧冒烟依赖本目录 Go 产物（`dist/status/` + `scripts/build-status.mjs`），两部分互为上下游。步骤 6（打包）未动。 |
| v3 | 2026-11-15 | MVP 步骤 1–3 落地：`cmd/quorum-status/` 全量源码（8 个 Go 文件 + 单测，约 1100 行）、`scripts/build-status.mjs`、`scripts/status-smoke.mjs` + 专用替身 `scripts/status-stub-hub.cjs`；`package.json` 挂 `build:status`/`smoke:status` 并接入 smoke 链与 verify。验证：go vet / go test / gofmt 全绿，status-smoke 18/18 通过。口径修订三处：threads limit 100→1000（stats 对齐 buildSnapshot）；waiting 规则等价化简（免按线程拉消息）；health 增加 `ready` 门闩（壳须等 ready 再拉快照，防零值快照——冒烟实测抓到的竞态） |
