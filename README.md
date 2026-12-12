# Agent Hub — P0 最小 MVP + 群主 Quorum

跨厂商 AI Agent 协作总线 + 群主 Quorum + OpenMausBot 风格会诊界面 + Electron 壳。Hub 是事实源，壳只做展示与交互；群主由从源码构建的 **pi** 驱动，负责分诊、派发、贴条、升级给人，并可在受控条件下直连浏览器中继。

> **2026-12-09 当前状态（v0.3.0 Quorum）**：NEXT_PLAN v4 五阶段与 v5 日常化计划 M1-M3 均已落地——OMB 会诊页是**唯一入口**，CLI 类 Agent 走系统默认终端原生贴合，内置 xterm/pty 与旧工作台已彻底下线，产物为 `Quorum.app` / `Quorum-<ver>-arm64.dmg`（纯 JS，无原生模块，ad-hoc 签名）。跨厂商互联支持 `POST /mcp`（HTTP JSON-RPC，含 `?profile=standard|direct` 工具集过滤）、会话级 Bearer、`delegate_task`（worktree 隔离）、`thread_send` 四态、`thread_read` 分页、`outputSchema` 与交接包。完整安装、验证矩阵与已知限制见 [docs/DELIVERY.md](docs/DELIVERY.md)，文档导航见 [docs/README.md](docs/README.md)。

本目录在方案之上实现了：MCP stdio 垫片（任何支持 MCP 的 Agent 都能接入）、三个运行时的配置安装/卸载/回滚、群聊式 CLI 日志与 SSE 事件流、急停、LaunchAgent 服务化与 `doctor` 自检。

## 快速开始

```bash
npm install
npm run build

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

- 不能读写文件、执行命令、联网：pi 以 `--no-tools --no-extensions --no-mcp` 运行。
- 不能向自己、human 或其他群主派发；manual 目标只能升级给人。
- 不能绕过 Hub 的限额：跳数、预算、频率、并发、派发冷却、每小时派发上限都在 Hub 侧再次校验。
- 不会因为自己的动作再次触发自己：`quorum.*`（含旧名 `steward.*`）事件、群主自己发的群消息、群主自己建的线程都会被忽略。

**触发方式**

- 事件：新线程、manual 待回复、咨询失败/超时、命中限额、群聊里 `@Quorum`（`@steward` 仍兼容）；防抖默认 3 秒。
- 定时：默认每 60 秒检查一次，只有存在未结束线程时才真正调用模型。
- 手动：`agent-hub quorum review`（会强制跑一次，即使没有未结束线程）。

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
    "intervalS": 60,
    "debounceMs": 3000,
    "reviewTimeoutS": 180,
    "maxActions": 3,
    "maxDispatchesPerHour": 20,
    "dispatchCooldownS": 600,
    "maxOpenThreads": 20,
    "maxSnapshotThreads": 30,
    "agentDir": "~/.agent-hub/pi-quorum",
    "cwd": "~/.agent-hub/quorum-workspace"
  }
}
```

`agentDir` 是 pi 的隔离配置目录，`cwd` 是 Quorum 的工作目录（默认空目录，避免读到项目上下文）。`model` / `provider` 为空时使用 pi 自己的默认模型与凭据。旧版 hub.json 里的 `steward` 配置键照样能读，写回时自动改成 `quorum`。

**日志与观测**

```bash
agent-hub chat                 # 群聊频道 + 所有线程消息的合并视图
agent-hub log --follow         # 实时事件流
agent-hub quorum status        # 最近一次巡检、执行/跳过数、派发窗口
```

群主相关事件：`quorum.review_started`、`quorum.review_finished`、`quorum.action`、`quorum.skipped`、`quorum.dispatch`、`quorum.dispatch_finished`、`quorum.dispatch_failed`、`quorum.suggested`、`quorum.escalate`、`quorum.error`（旧名 `steward.*` 仅存在于历史事件里）。

## 桌面壳（OMB 会诊页）

OMB 是唯一入口：壳只做视图层，数据全走 Hub 的 HTTP / SSE；renderer 不持 Hub token，所有写操作经 preload 桥。

### 启动与打包

```bash
cd shell && npm run build && npm run start   # 开发态直跑（壳连本机 Hub）
cd shell && npm run package:app               # 打包 Quorum.app（hub 随包，可脱离仓库运行）
```

### 首次引导

首启弹出全屏三步向导：

1. **群主模型** — BaseURL / API Key / 模型。填好 BaseURL + Key 后自动探测上游 `GET {base}/models`；没有 Key 不发请求（避免无意义的 401）。
2. **扫描本机 Agent** — 已安装的排前面，未安装的折叠进「支持的 Agent」。
3. **选择终端** — 只列本机已安装的终端。

点「跳过引导」会写入空集合：侧栏「本机 Agent」保持空白，直到你在设置页手动添加。设置页可随时重新运行引导。

### 侧栏

- **会诊群**：恒定在顶部。
- **本机 Agent**：只列你显式添加过的（记在 `quorum.omb.addedAgents`）。Hub 预置但你没添加的不会出现在这里。

### 设置页分区

| 分区 | 内容 |
| --- | --- |
| 终端与 Agents | 默认终端（只列已安装）、扫描并添加 Agent、列表 / 图标布局切换 |
| 群主 Quorum 与模型 | 启用开关、模型下拉、BaseURL、API Key、保存凭据 |
| 数据维护 | 清空群聊消息 / 会诊线程 / 委派任务单 / 事件日志 |
| 运行限制 | 线程跳数、会诊超时、派发速率、token 预算 |
| 外观 | 皮肤：跟随系统 / Midnight / Daylight |

### 巡检

顶栏「巡检」= 手动触发群主复盘一次（机制见上文「群主 Quorum」）。自动巡检按 `intervalS` + 事件防抖运行；手动触发不受 `maxReviewsPerHour` 限制，即使没有待处理线程也会跑。

### 图标体系

- UI 功能图标用 Astryx 语义名：`close` `arrowUp` `chevronRight` `search` `wrench` `copy` `externalLink` `viewColumns` `menu`。
- Agent 品牌图标用 `web/assets/` 的官方素材；Qoder / DSH Desktop 从本机 app bundle 的 icns 提取。
- 加号与品牌标识不在 Astryx 语义表内，按 `custom-icons` 自行提供 SVG。

### 多实例接入（per-agent MCP key）

每个 Agent 的接入键是 `quorum-<agentId>`，写进各自的运行时配置（`~/.claude.json`、`~/.codex/config.toml`、`~/.config/opencode/opencode.json`、`~/.dsh/profiles/<profile>/cordis.patch.yml`）：

- 同一 runtime 的多个 Agent 各写各的键，互不覆盖；codex / dsh 用合并策略保留其他 Agent 的段。
- 旧版共享键（`quorum` / `agenthub`）按 token 归属迁移，其他 Agent 的键与会话隔离键一律保留。
- 删除 Agent 时同步摘除它的键，不留孤儿。
- 写入后需要重启该 Agent 的会话才生效。

### 原生 pane 贴合

网页 / 桌面 / 终端三类原生视图按 renderer 上报的矩形贴合。窗口缩放、进出全屏、侧栏折叠都会重算，避免全屏后仍按旧坐标被主页面遮住。

## 测试

```bash
npm run smoke          # 18 套件全绿（基础/群主/服务/守卫/状态/探测/会话/存储/委派/续接/输出/接力/MCP-HTTP/MCP-shim/OMB/MCP-安装/MCP-per-agent/Pi 扩展），全部不消耗模型额度
npm run smoke:quorum   # 只跑群主测试（假 pi + 假 worker，含旧名兼容层）
npm run e2e            # 端到端：真实 claude 会话经 MCP 调用 ask_agent，Hub 拉起无头会诊实例作答
```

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
Agent A（dsh / claude / opencode / Warp 内的 CLI）
   │  MCP over stdio（垫片 dist/mcp-shim.js）
   ▼
Hub 守护进程（node dist/main.js serve，127.0.0.1:7676）
   ├─ HTTP REST + SSE（/v1/ask /v1/reply /v1/threads /v1/events /v1/group/* /v1/quorum/* /v1/steward/* /v1/stop）
   ├─ Router：建线程、跳数/预算/频率/并发限制、manual 模式转发、群聊频道、贴条
   ├─ Steward：群状态快照 → pi 决策 → Hub 校验并执行（dispatch/note/close/escalate）
   ├─ Waker：spawn 无头会诊实例或群主巡检，独立进程组，超时 SIGKILL 整组
   ├─ Store：SQLite（node:sqlite，无原生依赖；threads/messages/group_messages/events）
   └─ Adapter：每种运行时一套 wake 命令模板
        ├─ 会诊实例 B（claude -p 无头 / dsh headless / 其他 CLI）
        └─ 群主（vendor/pi 源码构建的 pi --print，只读、无工具）
```

## MCP 工具（17 个：/mcp HTTP 端点与 stdio 垫片同一份目录）

兼容工具面（ask_agent 体系）：

| 工具 | 说明 |
| --- | --- |
| `list_agents` | 列出可求助的 Agent（id、运行时、擅长、模式） |
| `ask_agent` | 一次性问答：结构化上下文包 + 异步不阻塞（返回 thread_id 后 check_thread 取结果） |
| `check_thread` | 查询/长轮询线程（wait_s 最大 25s） |
| `reply` | 线程内作答（被求助方 / 人工贴回网页版 AI 的答案） |
| `post_message` | 群聊发言：带 `thread_id` 贴到线程，不带则发群聊频道；`mentions: ["quorum"]` 触发群主 Quorum |
| `close_thread` | 记录 adopted/rejected，统计采纳率 |

编排工具面（吸收 T3 Code Orchestrator，2026-11-22 上线）：

| 工具 | 说明 |
| --- | --- |
| `orchestrator_capabilities` | 能力自省：可委派的 Agent 清单、运行模式、完整 `capabilities`（steer/sessionResume/worktree/structuredOutput/mcp/fork）、限额 |
| `delegate_task` | 委派子任务：role（implementation/research/review/design/test/general）、isolation（shared/worktree）、outputSchema、clientRequestId 幂等、mode（wait/async） |
| `task_status` | 任务单：状态、答复、待决问题、结构化输出、worktree、session_id、graph（parent/children） |
| `task_cancel` | 取消任务：杀进程、清队列、回收 worktree |
| `task_graph` | 委派任务父子关系图：返回 tasks 与 parent→child 边；仅返回调用方参与的任务，可传 root_task_id 只看一条链 |
| `thread_send` | 多轮追问四态：auto / queue / steer（不支持时回落 queue 并如实告知）/ restart |
| `thread_read` | 游标分页读线程（cursor 取上一页 nextCursor） |
| `thread_wait` | 长轮询等终态（≤25s）；禁止 sleep 轮询，结束由 Hub 事件唤醒 |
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

### delegate_task 的硬规则

- **幂等**：`clientRequestId` 同一 `(发起方, 键)` 只建一单，重试返回原收据（`receipt: true`），不会重复拉起子任务。
- **能力门禁**：目标 Agent 的 `capabilities.worktree` 为 false 时禁止 `isolation: "worktree"`（400 capability_unsupported）；能力由 `src/config.ts resolveCapabilities()` 按「显式声明 > agent-catalog 声明 > runtime/wake 推断」解析，`orchestrator_capabilities` 完整输出。`makeAgent` 保留原始 partial 声明，不把推断默认值固化进 hub.json。
- **权限天花板**：发起方自身是只读运行时（wake 禁工具）时，写角色（implementation/test）必须 `isolation: "worktree"` 物理隔离，否则 403。
- **Worktree 隔离**：`.agent-hub/worktrees/<taskId>` 基于当前 HEAD 切 detached worktree，子任务在其中真改代码跑测试，收尾回收 `git diff --stat` 与改动文件清单；非 git 目录明确报错并提示改用 `shared`。
- **禁止轮询**：`mode: "wait"` 超时不杀任务，返回 `{ waitTimedOut: true, next: "wait_for_wakeup" }`；完成与待决问题都走事件（SSE）通知。
- **结构化契约**：`outputSchema` 追加进子任务提示词；子任务可调 `submit_output` 提交，Hub 校验通过才记为有效输出；没提交时从答复里的 json 代码块兜底提取并校验。
- **反向提问上浮**：子任务用 `[[QUESTION]]{...}[[/QUESTION]]` 标记阻塞问题，Hub 立即中断父线程等待（`hasPendingQuestion: true`），父方或人类 `pending_request(respond)` 代答后续跑。

### 多轮续接与会话恢复

`thread_send` 四态：`auto`（空闲直接发/运行中排队）、`queue`（排到当前轮后）、`steer`（仅对声明 `steerable` 的运行时透传 stdin，否则回落 queue 并返回原因）、`restart`（杀当前轮用新指令重开；旧轮的迟到输出由世代守卫挡掉，不污染线程）。
会话恢复：claude 运行时从 `claude-json` 输出提取 `session_id` 落库，续接时注入 `--resume <session_id>`；
其余运行时不假装支持——降级为「上一轮结论摘要 + 新指令」的 portable 续接（与 T3「无原生 fork 时用 portable context」一致）。

### 跨厂商上下文接力

`handoff_create` 不调大模型：16000 token 预算内确定性提取原始需求、最近问答对、关键命令结果行（长条压到 240 字符）与文件清单，
附 `<quorum-thread://thr_xxx>`；被省略的原文随时用 `thread_read` 按游标取回。

### 本机探测（Phase 1 数据面）

`GET /v1/hosts`（human）与 `agent-hub hosts [--json]`：扫描本机终端（Warp/WarpOss、iTerm2、Ghostty、Wave、Terminal.app）
与 Agent CLI（claude/codex/opencode/pi/dsh/gemini/qwen/crush）的存在性与版本，30s 缓存；
CLI Agent 目录为声明式单一事实源 `src/agent-catalog.ts`（id / command / aliases / runtime / detectArgs / capabilities），新增一种 Agent 只需追加一条；`host-discovery.ts` 从目录派生探测项。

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
- 远端执行把唤醒命令包装成 `ssh <target> -- cd '<cwd>' && '<cmd>' '<arg>'`，提示词仍走 stdin；命令与参数做 shell 单引号转义。
- 一律带 `-o BatchMode=yes -o ConnectTimeout=5`：**禁止交互式密码提示**，连不上立即失败并把 stderr 尾部写进线程答案，不会挂起巡检。因此要求预先配好 SSH key（`ssh-copy-id` 或 `~/.ssh/config`）。
- 主机键策略为 `StrictHostKeyChecking=accept-new`（首次连接自动信任新主机键）：这是**已知的 MITM 权衡**。高安全场景请先把目标主机键写入 `~/.ssh/known_hosts`（`ssh-keyscan host >> ~/.ssh/known_hosts`），此后主机键变化会直接拒绝。默认另加 `PermitLocalCommand=no`、`ClearAllForwardings=yes`、`ControlPath=none`、`SendEnv=-*`，禁止 `~/.ssh/config` 本地命令与转发、避免本地环境泄漏到远端。
- `agent-hub hosts --no-probe` 可跳过远端可达性探测（脚本/壳层轮询 `--json` 时用）；跳过时 `reachable` 为 `null`（未探测），与探测失败 `false` 明确区分。
- 未知宿主 id 明确返回 `400 host_not_found`，**不静默降级到本机**——静默降级会让「以为跑在远端」的任务实际改坏本地文件。
- `isolation: "worktree"` 在远端同样生效：`git worktree add` 在远端的 `cwd` 上执行，worktree 路径也是远端路径。
- `task_status` / `delegate_task` 返回 `host` 字段；`agent-hub hosts` 会逐条探活（`[x]` 可达 / `[ ]` 不可达并附原因），`GET /v1/hosts` 返回 `configuredHosts` 元信息（不探活，避免请求被 ssh 超时拖住）。

**已知限制**：

- 远端宿主上的 `steer` 依赖该 CLI 本身支持 stdin 长连接；会话 `--resume` 目前只对本机 claude 验证过，远端未验证，能力声明不谎报。
- 远端暂不支持 `pi` 运行时（其 MCP 扩展路径与 `QUORUM_MCP_*` 回调地址都在 Hub 本机，远端无法使用）——调用会明确报错而不是静默退化成无回调回合。
- 远端回合超时只会杀掉本地 `ssh` 客户端，远端进程可能残留（持有 worktree/branch）；不使用 `timeout` 包远端命令，因为 macOS 远端默认无 GNU `timeout`，强加会破坏所有远端委派。
- 远端 `worktree` 隔离要求 `hosts[].cwd` 为绝对路径（不接受 `~`），否则 `git worktree` 会建在工作区的字面 `~` 目录里。
- **性能**：远端 `git worktree` / 探活用的是同步 `execFileSync`（单次 120s 上限），一个慢或挂死的远端会在该次委派/取消期间阻塞 Node 事件循环。生产环境请给远端配置可达的 `cwd` 与稳定网络，或对脚本轮询使用 `hosts --no-probe`（`hosts --json` 默认已不探活）；后续可改为异步 `execFile` 并行化。
- **远端 PATH**：`ssh host '<cmd>'` 是非登录 shell，不会 source `~/.zshrc`/`~/.bash_profile`；用 nvm/asdf/volta 安装的 `claude`/`codex` 可能不在该 PATH 上（表现为 `exit=127 command not found`）。请在 `hosts[].wake` 或 Agent 的 wake.command 里写绝对路径，或把命令软链到远端系统 PATH。
- **远端诊断**：`isGitRepo` 在远端把连不上/超时/认证失败都归为「不是 Git 仓库」，报错可能与真相不符；排查时先用 `agent-hub hosts --probe` 确认宿主可达与 cwd 正确。

## 接入（install，支持 dry-run / 卸载 / 回滚）

```bash
node dist/main.js install --agent claude-consult --target dsh     --profile desktop [--dry-run]
node dist/main.js install --agent claude-consult --target claude
node dist/main.js install --agent claude-consult --target opencode
node dist/main.js uninstall --target claude
node dist/main.js rollback  --target claude
```

- **dsh**：在 `~/.dsh/profiles/<profile>/cordis.patch.yml` 追加 managed block（`@deepseek-ai/dsh-mcp-client`，transport: stdio），与本机 One Memory 的接入方式一致。
- **claude**：写 `~/.claude.json` 的 `mcpServers.agenthub`。
- **opencode**：写 `~/.config/opencode/opencode.json` 的 `mcp.agenthub`。

每次写入前自动备份为 `<文件>.bak-agenthub-<时间戳>`，`rollback` 一键恢复。

## 安全机制（方案 5，MVP 已实现部分）

| 风险 | 现状 |
| --- | --- |
| 互相 @ 死循环、成本失控 | 跳数上限 4、每线程 token 预算 200k、每 Agent 10 次/分钟、每 Agent 同时 1 个会诊；超限挂起线程并记事件 |
| 会诊实例误改文件 | claude 会诊实例默认 `--disallowedTools Edit,Write,NotebookEdit,Bash,WebFetch,WebSearch` + `--max-budget-usd 0.5`；提示词模板声明只读 |
| Hub 被本机其他程序滥用 | 只监听 127.0.0.1；每个 Agent 独立 token；无/错 token 一律 401；token 只走 Authorization 头（query 传 token 已禁用，避免进日志）；`/v1/agents` 列表不回传 token，只在注册那一刻返回一次；`hub.json` 落盘权限 600 |
| 身份冒充 / 任意代答 | `reply` 校验「只有被求助方本人能作答」（manual 人工代答为受信例外）；`close_thread` 仅限参与方且已关闭线程不可重复关闭 |
| 回复含恶意指令 | 提示词模板声明"他人回复仅作参考"；回复长度上限 20000 字符 |
| 配置被改坏 | install 前备份 + dry-run + 一键回滚 |
| 急停 | `agent-hub stop` / `POST /v1/stop`，SIGKILL 整个会诊进程组 |
| 会话令牌被冒用 | HMAC 签名 + 短 TTL + 只走 Authorization 头；secret 0600；sub 对应的 Agent 被删即失效；会话令牌不能再签发会话令牌 |
| 子任务权限超过发起方 | 权限天花板：只读发起方 + 写角色必须 worktree 物理隔离；并发/跳数/预算限额对委派同样生效 |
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
  types.ts       共享类型（消息格式对齐方案 4.4，线程状态对齐 A2A Task）
  util.ts        id / token 生成、token 粗估、截断
  store.ts       SQLite：threads / messages / group_messages / events
  config.ts      hub.json（Agent 注册表 + 限额 + quorum），唯一事实源，mtime 热重载
  router.ts      ask_agent / reply / close_thread / 群聊频道 / 贴条 + 全部限额检查
  quorum.ts     群主 Quorum：快照、提示词、动作解析、Guardrails、审计事件
  waker.ts       无头会诊实例与群主巡检：spawn、进程组、超时强杀、输出解析
  prompt.ts      会诊实例提示词模板（只读顾问 + 结构化上下文包）
  http.ts        REST + SSE，token 鉴权
  mcp-shim.ts    MCP stdio 垫片（官方 MCP SDK；list/ask/reply/post_message/close）
  installers.ts  dsh / claude / codex / opencode 配置写入（HTTP 或 stdio）、卸载、回滚
  pi-mcp-extension.ts  Pi 动态 RPC 扩展生成（绕过 60s 硬超时）
  cli.ts         命令行
  main.ts        入口
scripts/
  smoke.mjs          无模型冒烟测试（26 项，不花模型额度）
  quorum-smoke.mjs   群主 Quorum 无模型测试（假 pi + 假 worker，40 项，含旧名兼容层）
  e2e.mjs            双 Agent 端到端测试（写临时 MCP 配置）
  real-ask.mjs       真机实测：读真实 ~/.claude.json 的 agenthub 配置走完整链路
vendor/
  pi/                 pi 源码快照（不含 node_modules / test / docs）
                      npm run build:pi 从源码构建到 packages/coding-agent/dist/bundle/cli.js
web/
  omb.html + omb.css + omb.js + omb-data.js + omb-brand.js + omb-markdown.js + assets/
                      OpenMausBot 风格会诊页，由 Hub 在 / 与 Electron 壳共同加载（唯一入口）。
                      浏览器直接打开是 mock 预览；壳内（window.shell 存在）才切到真实 Hub 数据。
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
- **单人本机**：没有多用户、多机互联、A2A。
- **数据库**：SQLite（Node 实验特性），没有 schema 迁移/自动备份；升级前备份 `~/.agent-hub/hub.db`。
- **许可**：本项目为 MIT；`vendor/pi` 为 MIT；字体为 SIL OFL 1.1（`web/assets/fonts/LICENSE-Geist.txt`），第三方声明见 `THIRD_PARTY_NOTICES.md`。
- **群主质量/成本**：有每小时巡检次数上限，但没有 token/金额硬预算；模型质量未做系统评测。
- Adapter 一键安装的交互式差异确认（已有 dry-run + 备份回滚）、`check_inbox` 交互会话轮询、多机协作仍未做。
