# Agent Hub — P0 最小 MVP + 群主（steward）

跨厂商 AI Agent 协作总线的最小可运行实现，对应方案文档《Agent Hub 方案：跨厂商 AI Agent 协作总线》的 **P0：验证价值** 阶段；在 P0 之上增加了**群主 Agent**：由从源码构建的 **pi** 驱动，负责群聊分诊、任务派发、贴条、升级给人。

> Hub 最小实现，只有 `ask_agent`（阻塞）和 `reply`；接入 2 个 Agent；会诊用无头模式；先不做 UI，用命令行查看日志。

本目录在方案之上额外实现了：MCP stdio 垫片（任何支持 MCP 的 Agent 都能接入）、三个运行时的配置安装/卸载/回滚、群聊式 CLI 日志与 SSE 事件流、急停。

## 快速开始

```bash
npm install
npm run build

# 0. 从 vendor/pi 源码构建 pi（只需一次；不调用本机全局 pi）
npm run build:pi

# 1. 启动 Hub（默认 ~/.agent-hub，端口 7676，只监听 127.0.0.1）
node dist/main.js serve

# 2. 注册一个会诊 Agent（无头 claude，已验证可用）
node dist/main.js agent add --id claude-consult --runtime claude --cwd "$PWD"

# 3. 创建群主（pi 运行时；默认启用 auto 模式）
#    还没有 provider 凭据时加 --keep-disabled，配好凭据后再 steward enable
node dist/main.js steward init --model anthropic/claude-sonnet-4-5

# 4. 命令行直接求助（human 身份）
node dist/main.js ask --to claude-consult --q "会诊实例的超时强杀杀的是进程还是进程组？"

# 5. 看群聊 / 事件流
node dist/main.js chat                    # 合并群聊视图（频道 + 各线程）
node dist/main.js log --thread thr_xxxx
node dist/main.js log --follow            # 实时事件流（含 steward.*）

# 6. 和群主说话
node dist/main.js say --text "@steward 看一下现在卡住的线程"
node dist/main.js steward review          # 手动触发一次巡检
node dist/main.js steward status

# 7. 急停：杀掉所有会诊实例与正在跑的群主巡检
node dist/main.js stop
```

群主要真正调用模型，需要给 pi 提供凭据。最简单的做法是在启动 Hub 前导出某个 provider 的环境变量（pi 会读取）：

```bash
export ANTHROPIC_API_KEY=sk-ant-...   # 或 OPENAI_API_KEY / GEMINI_API_KEY / OPENROUTER_API_KEY 等
node dist/main.js serve
```

也可以把凭据写进隔离目录 `~/.agent-hub/pi-steward/auth.json`，但推荐用环境变量，避免把密钥落盘。群主不会使用本机 `~/.pi` 的配置：每次巡检都会设置 `PI_CODING_AGENT_DIR=~/.agent-hub/pi-steward`。

## 群主（steward）

群主不是“第二个会诊实例”，而是一个**只做决策、不直接执行**的协调者：

```
群事件 / 定时器 / @steward
        ↓
Steward 组装群状态快照（Agent、线程、最近消息、预算、事件）
        ↓
从源码构建的 pi（--print --no-tools --no-extensions --no-mcp）
        ↓  只输出 JSON
Hub 校验并执行：dispatch / note / close_thread / escalate
        ↓
审计事件 steward.* + 群聊频道消息
```

**它能做什么**

- `dispatch`：把任务派给合适的成员。派发会自动建一条 `steward -> 成员` 的线程，并在后台执行，不阻塞巡检。
- `note`：在线程里贴说明、补上下文、指出风险；不冒充被求助方作答。
- `close_thread`：关闭确实该结束的线程（只允许 `submitted` / `working`）。
- `escalate`：把必须由人拍板的事顶到群聊频道或线程里。
- 群聊频道发言：`say` 会作为群主公告写入群聊频道。

**它不能做什么（结构性限制）**

- 不能读写文件、执行命令、联网：pi 以 `--no-tools --no-extensions --no-mcp` 运行。
- 不能向自己、human 或其他群主派发；manual 目标只能升级给人。
- 不能绕过 Hub 的限额：跳数、预算、频率、并发、派发冷却、每小时派发上限都在 Hub 侧再次校验。
- 不会因为自己的动作再次触发自己：`steward.*` 事件、群主自己发的群消息、群主自己建的线程都会被忽略。

**触发方式**

- 事件：新线程、manual 待回复、咨询失败/超时、命中限额、群聊里 `@steward`；防抖默认 3 秒。
- 定时：默认每 60 秒检查一次，只有存在未结束线程时才真正调用模型。
- 手动：`agent-hub steward review`（会强制跑一次，即使没有未结束线程）。

**两种模式**

- `auto`（默认）：动作直接执行。
- `suggest`：只记录 `steward.suggested` 事件，不派发、不代答；适合先观察群主的判断质量。

**配置**（`~/.agent-hub/hub.json`，热重载）

```json
{
  "steward": {
    "enabled": true,
    "agentId": "steward",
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
    "agentDir": "~/.agent-hub/pi-steward",
    "cwd": "~/.agent-hub/steward-workspace"
  }
}
```

`agentDir` 是 pi 的隔离配置目录，`cwd` 是群主的工作目录（默认空目录，避免读到项目上下文）。`model` / `provider` 为空时使用 pi 自己的默认模型与凭据。

**日志与观测**

```bash
agent-hub chat                 # 群聊频道 + 所有线程消息的合并视图
agent-hub log --follow         # 实时事件流
agent-hub steward status       # 最近一次巡检、执行/跳过数、派发窗口
```

群主相关事件：`steward.review_started`、`steward.review_finished`、`steward.action`、`steward.skipped`、`steward.dispatch`、`steward.dispatch_finished`、`steward.dispatch_failed`、`steward.suggested`、`steward.escalate`、`steward.error`。

## 测试

```bash
npm run smoke          # 原有 26 项 + 群主 31 项，全部不消耗模型额度
npm run smoke:steward  # 只跑群主测试（假 pi + 假 worker）
npm run e2e            # 端到端：真实 claude 会话经 MCP 调用 ask_agent，Hub 拉起无头会诊实例作答
```

群主测试用假 pi 覆盖：结构化动作解析、派发、重复派发拒绝、线程贴条、群聊公告、`@steward` 触发、`suggest` 模式、CLI 入口，以及 `vendor/pi` 构建产物可启动（无凭据时明确报 `No API key`，不烧额度）。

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

**当前运行状态**（2026-10-26 更新）：Hub 运行于 `127.0.0.1:7676`（home `~/.agent-hub`；重启：`node dist/main.js serve`），已注册 6 个 Agent：

| id | 角色 | 唤醒模式 |
| --- | --- | --- |
| `human` | 人类观察员（CLI 代问/代答） | manual |
| `claude-consult` | 无头 claude 会诊实例 | consult（已拉起成功） |
| `claude-main` / `dsh-main` / `opencode-main` | 三个运行时的求助方身份 | manual |
| `steward` | 群主（vendor/pi 源码构建，只读决策） | consult（已注册但 `steward.enabled=false`：未配 provider 凭据前不空跑；配好后 `agent-hub steward enable`） |

MCP 垫片已写进三个真实配置（写入前均已备份，`rollback` 可一键恢复）：`~/.claude.json`、`~/.dsh/profiles/desktop/cordis.patch.yml`、`~/.config/opencode/opencode.json`。重启对应会话后，那个 Agent 就拥有 `ask_agent` 工具。

> 2026-10-26 项目目录改名（`Agent-Hub` → `Quorum`）后已修正所有过期路径：`hub.json` 里各 Agent 的 `cwd` 与 steward 的 pi 可执行文件路径、三家 MCP 配置里的垫片路径均指向当前仓库；Agent token 未变，无需重新 install 以外的操作。

## 架构（对应方案 4.1）

```
Agent A（dsh / claude / opencode / Warp 内的 CLI）
   │  MCP over stdio（垫片 dist/mcp-shim.js）
   ▼
Hub 守护进程（node dist/main.js serve，127.0.0.1:7676）
   ├─ HTTP REST + SSE（/v1/ask /v1/reply /v1/threads /v1/events /v1/group/* /v1/steward/* /v1/stop）
   ├─ Router：建线程、跳数/预算/频率/并发限制、manual 模式转发、群聊频道、贴条
   ├─ Steward：群状态快照 → pi 决策 → Hub 校验并执行（dispatch/note/close/escalate）
   ├─ Waker：spawn 无头会诊实例或群主巡检，独立进程组，超时 SIGKILL 整组
   ├─ Store：SQLite（node:sqlite，无原生依赖；threads/messages/group_messages/events）
   └─ Adapter：每种运行时一套 wake 命令模板
        ├─ 会诊实例 B（claude -p 无头 / dsh headless / 其他 CLI）
        └─ 群主（vendor/pi 源码构建的 pi --print，只读、无工具）
```

## MCP 工具（垫片暴露给求助方）

| 工具 | 说明 |
| --- | --- |
| `list_agents` | 列出可求助的 Agent（id、运行时、擅长、模式） |
| `ask_agent` | 主路径：结构化上下文包 + 阻塞等答复（manual 模式目标返回 pending） |
| `reply` | 线程内作答（被求助方 / 人工贴回网页版 AI 的答案） |
| `post_message` | 群聊发言：带 `thread_id` 贴到线程，不带则发群聊频道；`mentions: ["steward"]` 触发群主 |
| `close_thread` | 记录 adopted/rejected，统计采纳率 |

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
  config.ts      hub.json（Agent 注册表 + 限额 + steward），唯一事实源，mtime 热重载
  router.ts      ask_agent / reply / close_thread / 群聊频道 / 贴条 + 全部限额检查
  steward.ts     群主：快照、提示词、动作解析、Guardrails、审计事件
  waker.ts       无头会诊实例与群主巡检：spawn、进程组、超时强杀、输出解析
  prompt.ts      会诊实例提示词模板（只读顾问 + 结构化上下文包）
  http.ts        REST + SSE，token 鉴权
  mcp-shim.ts    MCP stdio 垫片（官方 MCP SDK；list/ask/reply/post_message/close）
  installers.ts  dsh / claude / opencode 配置写入、卸载、回滚
  cli.ts         命令行
  main.ts        入口
scripts/
  smoke.mjs          无模型冒烟测试（26 项，不花模型额度）
  steward-smoke.mjs  群主无模型测试（假 pi + 假 worker，31 项）
  e2e.mjs            双 Agent 端到端测试（写临时 MCP 配置）
  real-ask.mjs       真机实测：读真实 ~/.claude.json 的 agenthub 配置走完整链路
vendor/
  pi/                 pi 源码快照（不含 node_modules / test / docs）
                      npm run build:pi 从源码构建到 packages/coding-agent/dist/bundle/cli.js
web/
  index.html/app.js/style.css + assets/
                      Warp 风格静态原型，由 Hub 在 / 托管；仅急停按钮接了 API，
                      数据仍是本地 mock——真正的 Web UI 是 P1，见「明确没做」
```

## 明确没做（P0 范围外）

Web UI（P1）、Adapter 一键安装的交互式差异确认（已有 dry-run + 备份回滚）、`check_inbox` 交互会话轮询（P2）、网页版 AI 半自动链路（P3，当前用 manual 模式 + `agent-hub reply` 代替）、多机互联与 A2A 适配（P4）。群主的真实模型分诊质量与成本评估也未做，需要先给隔离的 pi 目录提供 provider 凭据并授权额度。
