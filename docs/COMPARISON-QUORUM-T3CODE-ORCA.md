# 三大 Agent 编排项目深度对比报告
## Quorum（本项目） vs T3 Code vs Orca

> 生成时间：2026-12-12（重新评估）· 分析方式：源码级静态阅读 + GitHub API 指标快照。
> 基线：Quorum `main @ d5b45b2`（PR #1 已合并）；T3 Code `refs/t3code @ 7d3677f`；Orca `refs/orca @ c193cc0d`（v1.4.214）。
> T3 Code 远端已更正为 `github.com/pingdotgg/t3code`。三个项目均未启动应用或测试，遵守各仓库 AGENTS.md。

---

## 0. 执行摘要

| 维度 | Quorum（本项目） | T3 Code | Orca |
| :--- | :--- | :--- | :--- |
| **一句话定位** | 跨厂商 Agent 协作总线 + 群主决策层 + 会诊 UI | 开源 Coding Agent 控制平面 | 并行 Agent 开发工作台（ADE）+ Bot 自动化平台 |
| **核心创新** | @Quorum 群主只读决策、群聊会诊、17 工具 MCP 面、能力驱动编排、SSH 多宿主 | 事件溯源 V2、12 维 Provider capabilities、Checkpoint、Replay/Eval | Worktree-native、Rust PTY daemon、local/ssh:/runtime:、Bot/Cloud Relay |
| **主控形态** | Node Hub 守护进程 + React/Astryx Electron 壳 | Node WebSocket Server + Electron/Web/Mobile | Electron + Daemon + Rust PTY + Workers + Cloud Relay + CLI |
| **Agent 接入** | 8 CLI 声明式目录；4 类 installer | 12+ 一等 Provider + ACP Registry | 48 TuiAgent ID + 22 ACP Spec（含 DSH 一等公民） |
| **通信协议** | HTTP JSON-RPC MCP + stdio 垫片 + REST + SSE | HTTP MCP（外部 OAuth/内部 Bearer）+ WS t3 + ACP | MCP + ACP + IPC/daemon + Bot Webhook |
| **工作区隔离** | 本地/SSH 远端 Git Worktree；detached；取消回收 | Git Worktree + Checkpoint（隐藏 git ref）+ Rollback | Worktree-native + Folder Workspace + local/ssh:/runtime: |
| **结构化交付** | outputSchema 子集 + submit_output；无 token/金额硬预算 | outputSchema + submit_output + durable run + receipt | Run/Task/Dispatch/Decision gate + Bot PR |
| **多端覆盖** | macOS Electron（壳内 React/Astryx UI） | Web + Desktop + iOS + Android | Desktop + Web + iOS + Android + CLI |
| **代码规模** | 35 src TS（另有 ~30 TSX/JS） | ~25,831 TS + ~2,281 测试文件 | ~36,511 TS + 数百测试 |
| **社区/成熟度** | v0.3.0，1 star / 0 fork（研究阶段） | 97,360 star · 16,542 fork · 4,956 issue | 176,350 star · 11,344 fork · 12,345 issue |

**结论（重新评估）**：三者仍不在同一层面竞争，但 Quorum 已不是「只借鉴工具面」的 demo。能力驱动编排、Agent 目录、任务图、SSH 多宿主路由、插件 SDK、React/Astryx 唯一入口均已落地；差异化核心仍是「群主只读决策 + 群聊式会诊」。

T3 的更深优势是事件溯源内核、12 维能力/降级策略、线程血缘、Checkpoint/Rollback、Replay/Eval；Orca 的更深优势是持久 PTY daemon、`runtime:` 宿主、Bot 入口、Cloud Relay/移动端审批、插件执行档与 IDE 交互闭环。Quorum 在**事件内核、产品终端、Bot/移动端、持久会话、工程化验证**上与前两者不在一个量级。

---

## 1. 项目定位与设计哲学

### 1.1 Quorum：给 Agent 用的「群聊 + 会诊 + 群主」

Quorum 解决的是**异构 Agent 之间如何互相求助、协同决策**。核心隐喻是「群聊」：

- 每个 Agent 是群成员，通过 `ask_agent` 发起一次性只读咨询（src/router.ts）；
- `@Quorum` 唤起群主，群主从源码构建的 pi 进程以 `--no-tools --no-extensions --no-mcp` 只读运行，只输出 JSON 动作（dispatch / note / close_thread / escalate），由 Hub 校验后执行；
- 编排层（src/orchestration.ts）吸收 T3 Code 工具面，支持 delegate_task、task_graph、thread_send 四态续接、outputSchema、pending_request 反向提问；
- 能力解析（src/config.ts `resolveCapabilities`）驱动 worktree 门禁与续接判断，HostRouter 支持本地/SSH 远端执行；
- 所有状态存于本地 SQLite（node:sqlite），Hub 监听 127.0.0.1:7676；React + Astryx UI 由 Hub 与 Electron 壳共同加载。

设计哲学：**Hub 是事实源，壳只做展示；群主默认只决策不执行，安全边界在 Hub 侧强制；保持轻量但工具面完整**。

### 1.2 T3 Code：Bring-your-own-subscription 的控制平面

T3 Code 自述为「open-source control plane for coding agents」：

- 不转售 token，驱动用户已订阅的 Claude Code / Codex / Cursor 等 Agent；
- 一个 Server 管所有线程，Web / Desktop / Mobile 多端共享线程状态；
- 性能是特性：周期性审计掉帧、WebSocket 数据量、CSS 动画 GPU 尖刺；
- 事件溯源架构：Orchestrator 纯决策产生事件，EventSink 事务提交事件/投影/outbox，EffectWorker 执行副作用；
- 每 turn 结束生成 checkpoint（隐藏 git ref），支持 diff 与恢复；
- 远程访问：LAN / Tailscale / T3 Connect 隧道，手机端可审批命令。

设计哲学：**Open at the core, performance without compromise, remote ready, multi-surface**。

### 1.3 Orca：Bots inside your agent IDE

Orca 定位为「Next-gen IDE for parallel agentic development」，本质是 ADE + Bot 平台：

- **Worktree-native**：每任务一个独立 checkout + 分支 + agent 终端；
- **Orca Bots**：从 Slack / Linear / GitHub @bot 提需求，bot 用你的订阅完成 PR；
- **持久 PTY daemon**：Rust orca-terminal-host 持有 OS PTY 句柄，JS daemon 可无损升级，关窗口不杀 agent；
- **多宿主路由**：local/ssh:/runtime: 三种执行宿主共用领域逻辑；
- 移动端经 Cloud Relay（APNs/FCM + X25519 配对）接收 Needs you 提醒并远程回复；
- 深度 Git 集成：diff 逐行批注、commit/PR 起草、CI 失败回灌给 Agent。

设计哲学：**Bring your own everything，并行优先，全平台覆盖，we ship daily**。

---

## 2. 技术栈与工程规模

| 项目 | 语言/运行时 | 框架/UI | 数据层 | 构建/工具链 | 代码规模 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Quorum** | TS / Node ≥22（node:sqlite） | React 19 + Astryx、Electron 44 | SQLite（threads/messages/delegations） | npm + tsc + esbuild + Go sidecar | ~35 src TS + ~30 TSX/JS |
| **T3 Code** | TS / Node 26（Effect 4.1.5） | React 19 + TanStack Router + Tailwind；Electron；Expo RN | SQLite statev2 + checkpoint refs | pnpm + Vite + vp + @effect/tsgo | ~25,831 TS + 2,281 测试 |
| **Orca** | TS / Node 24 + Rust | React 19.2 + Vite + Tailwind + shadcn；Electron 45.6；Expo RN | node:sqlite + Cloud Relay | pnpm + Bun + Rust crates + oxlint/oxfmt | ~36,511 TS + 数百测试 |

**观察**：Quorum 最轻量（纯 JS 打包，ad-hoc 签名）；T3 Code 最「学院派」（Effect services、typed error、契约先行）；Orca 工程最重（Rust 原生、daemon、Cloud Relay、Bots）。

---

## 3. 架构设计对比

### 3.1 Quorum：中心化 Hub + 瘦壳 + 群主决策

```
Agent CLI → MCP over stdio / HTTP /mcp → Hub 守护进程（127.0.0.1:7676）
  ├─ Router：ask/reply/群聊/贴条 + ask 路径限额
  ├─ Orchestrator：delegate_task / task_graph / thread_send / pending_request / handoff
  │    ├─ Session caps：read / orchestrate / submit / write
  │    └─ Generation guard：restart 后旧回合迟到输出作废
  ├─ HostRouter：local / ssh 解析、硬化 ssh 参数、远端命令包装
  ├─ Quorum 群主：群快照 → pi（默认只读）→ JSON 动作 → Hub 校验执行
  ├─ Waker：spawn 无头 CLI / 群主巡检；超时 SIGKILL；远端 ssh 包装
  ├─ Store：SQLite（含 delegations.host / worktree_base）
  └─ AgentCatalog：8 CLI 目录 + host-discovery（终端/CLI/桌面/插件候选）
→ React + Astryx 壳（web/app.html；renderer 不持 Hub token，写操作走 preload）
```

关键文件：src/orchestration.ts、src/quorum.ts、src/worktree.ts、src/session.ts、src/mcp-tools.ts。

### 3.2 T3 Code：事件溯源 + Provider Adapter + 多端

```
Clients（Web/Desktop/Mobile）→ authenticated RPC over WebSocket/HTTP
→ Node Server：
   OrchestratorV2（command→events 纯决策）
   EventSink（events + projections + receipt + outbox 单事务）
   EffectWorker（provider turn / checkpoint 副作用）
   McpHttpServer（外部 OAuth + 内部 session credential）
   Provider Adapters（12+ 一等 + ACP Registry）
   SQLite statev2.sqlite + checkpoint refs
→ Provider CLI 子进程
```

核心数据模型：AppThread → Run → ExecutionNode tree，加 ProviderSession/ProviderThread/ProviderTurn/ContextTransfer/ContextHandoff/CheckpointScope。不变量：「App ids are primary, provider ids are refs」「child completion never closes parent run」。

关键文件：apps/server/src/orchestration-v2/Orchestrator.ts（约 1.7 万行）、EventSink.ts、EffectWorker.ts、ContextHandoffService.ts、packages/provider-*。

### 3.3 Orca：Electron + Daemon + Rust PTY + Cloud Relay + CLI

```
Desktop Electron App（src/main + renderer + preload）
   ├─ 48 TuiAgent 目录 + 22 ACP Launch Spec（含 DSH 一等公民）
   ├─ Bot 引擎（Slack/Linear/GitHub/Jira/Telegram/飞书）
   ├─ Worktree 管理（local/ssh:/runtime: 三宿主路由）
   ├─ Plugin 系统（data/declarative/sandboxed-ui/trusted-worker 四级）
   ├─ MCP Servers（per-host 签名、共享进程）
   └─ IPC → Rust PTY daemon（detached，无损升级）
   ▼
Cloud Relay（director/cell WebSocket + APNs/FCM push）
   ▼
Mobile App（iOS/Android）配对后远程审批/回复
```

关键文件：src/main/index.ts、src/main/daemon/daemon-entry.ts、native/orca-terminal-host/（Rust PTY，pty-bridge-v1 协议）、src/shared/agent-launch/catalog/tui-agent.ts、src/main/acp/acp-launch-registry.ts、cloud/README.md。

---

## 4. Agent 互联与协作机制

### 4.1 工具面对比

| 工具/能力 | Quorum | T3 Code | Orca |
| :--- | :--- | :--- | :--- |
| 一次性问答 | ask_agent（可传 thread_id 续接） | t3_thread_launch 等 | Chat UI / CLI |
| 能力发现 | orchestrator_capabilities（**已配置** Agent + 解析后 capabilities，不探测安装/登录） | orchestrator_capabilities + 12 维 capabilities | orca CLI / Agent catalog |
| 委派任务 | delegate_task（role/isolation/host/clientRequestId） | delegate_task（T3 child thread） | Run/Task/Dispatch + worker-start |
| 多轮追问 | thread_send（auto/queue/steer/restart） | t3_thread_send 同四态 + interrupt | Chat UI 原生续接 |
| 等待/轮询 | thread_wait ≤25s，服务端 250ms 轮询 store；调用方不 sleep | t3_thread_wait + interrupt | terminal wait --for tui-idle |
| 结构化输出 | outputSchema 子集 + submit_output | 同 + durable run + untilOutput | CLI JSON + Bot PR |
| 任务图 | task_graph + task_status.graph | ExecutionNode tree + lineage | Run/Task/Dispatch 状态机 |
| 上下文交接 | handoff_create（16k token 确定性提取）+ thread_read 游标 | native/portable/delta/checkpoint 四策略 + ContextTransfer | 会话摘要 + 外部平台上下文 |
| 群聊/频道 | post_message + @Quorum + 会诊抽屉 | 无 | Bot 入口（Slack/Linear/GitHub） |
| 反向提问 | pending_request（respond 提权为 submit） | approval/pending request 一等建模 | Decision gate / AskUserQuestion |

### 4.2 鉴权模型

- **Quorum**：静态 Agent token → POST /v1/sessions 签发 HMAC Bearer（TTL 60–3600s，caps: read/orchestrate/submit/write），secret 0600；静态 token 视为全 cap。pending_request(respond) 按 action 提权。REST `/v1/delegate` 与 MCP `delegate_task`（按工具使用 `parentThreadId`）均校验父线程绑定，缺省继承绑定线程，跨线程拒绝。
- **T3 Code**：双层——外部 Agent 走 HTTP MCP + OAuth（30 天有效可撤销）；内部 Provider session 由 McpSessionRegistry 签发绑定 (env, parentThread, providerInstance, providerSession) 的短期 bearer，raw token 不持久化；高权能力需明确授权；relay token 不是环境登录。
- **Orca**：桌面 App 为信任根，daemon/IPC 管理；Bot 走平台 OAuth/Webhook（SOUL.md 定义人格与权限）；Cloud 手机-桌面不直连，各开出站 WS 到 relay cell，X25519 换 24h session。

### 4.3 Provider 差异化适配

T3 Code 精华（Quorum 已吸收）：

| CLI | T3 Code 做法 | Quorum 落地 |
| :--- | :--- | :--- |
| Pi | 动态 RPC Extension 绕过 60s MCP 超时 | src/pi-mcp-extension.ts 生成扩展 |
| Codex | 双 MCP 注册绕过 Code Mode 轮询 | `quorum-<id>` + `quorum-<id>-direct`（standard/direct profile）已落地 |
| OpenCode | 每线程独立 MCP 条目隔离 | per-agent key（quorum-<agentId>） |
| Claude SDK | HTTP MCP + allowedTools | ~/.claude.json + stdio 垫片 |

Orca 走配置化目录路线：48 个 TuiAgent ID + detectCmd/launchCmd/prompt 注入模式声明；ACP registry 注册 22 个 launch spec。DSH 是一等公民：专用 ACP spec 绑定 DSH_HOME、从 $DSH_HOME/sessions 导入历史、scrub DSH_PERMISSION_MODE。

---

## 5. 任务编排与隔离

### 5.1 编排模型

| 项目 | 模型 | 特点 |
| :--- | :--- | :--- |
| **Quorum** | 工具调用驱动（MCP tools） | delegate_task 建任务单+子线程；clientRequestId 幂等；role+isolation；outputSchema；pending_request 反向提问 |
| **T3 Code** | 事件溯源（Event Sourcing） | command → Orchestrator（纯决策）→ EventSink（事务）→ EffectWorker（副作用）→ provider events 回填；每 turn checkpoint；execution-node 树 + receipt + outbox |
| **Orca** | Worktree-native Run/Task/Dispatch | 状态 pending→ready→dispatched→completed/failed/blocked；completion authority 绑定 active dispatch；worker-start 在新 worktree 起监督 worker |

### 5.2 隔离机制

- **Quorum**：src/worktree.ts 基于 HEAD 切 detached worktree 至 `<baseDir>/.agent-hub/worktrees/<taskId>`；本地与远端 SSH 都支持；结束只收集 diff、保留供检查，显式 task_cancel 回收；远端 cwd 必须绝对路径（拒绝 `~`）；非 git 目录报错建议 shared。
- **T3 Code**：worktree per thread（isolation: worktree 从父提交创建，未提交父改动不复制）+ checkpoint（隐藏 git ref）+ CheckpointRollbackService 保证回滚安全。
- **Orca**：worktree 是不可越界单元——每任务独立 checkout/分支/文件/agent 终端；额外支持 Folder Workspace（不假设 git）与 local/ssh:/runtime: 三宿主路由；父子 worktree 嵌套 + orca.yaml 仓库级约定（setup/archive 脚本、环境配方、路径白名单）。

### 5.3 结构化交付与反向提问

Quorum 与 T3 Code 都有 outputSchema / submit_output，但 Quorum 的校验器只是 JSON Schema 子集（`type/properties/required/items/enum/additionalProperties:false`）；调用方不 sleep，但 `thread_wait` 服务端仍是 250ms 轮询 store。T3 把 outputSchema 纳入 durable run + receipt + untilOutput；Quorum 的 `pending_request` 让子任务阻塞问题上浮给父 Agent 或人类；Orca 的 Bot 遇到问题在 Slack/Linear 里 @ 人并推手机通知，且有 Decision gate。

**新发现**：Quorum 的 token 预算与 per-Agent 频率限制主要覆盖 `ask_agent` 路径；`delegate_task` 受并发、能力门禁、权限天花板与续接跳数限制，但**没有同等 token/金额硬预算或频率闸**。

---

## 6. 会话与上下文管理

| 维度 | Quorum | T3 Code | Orca |
| :--- | :--- | :--- | :--- |
| 线程模型 | threads+messages+group_messages+events+delegations（SQLite） | AppThread→Run→ExecutionNode（事件溯源 statev2.sqlite） | Run/Task/Dispatch/Message/Decision（Zod schema） |
| 会话续接 | 有 sessionId + sessionResume 才 `--resume`；目前只有 claude-json 落 session_id，其余 portable | Provider session 持久化 + resume/fork + 显式 lineage | daemon 与 PTY 解耦：Cmd-Q/崩溃/更新后 agent 继续跑，热重连 |
| 上下文交接 | handoff_create：16k token 内确定性提取 + thread_read 游标原文 | ContextHandoffServiceV2：native_fork/portable_context/delta_context/checkpoint_context 四策略 | 会话摘要 + 外部平台上下文（GitHub issue / Linear task） |
| 群聊/频道 | 有（群聊频道 + @Quorum + 会诊抽屉） | 无 | Bot 入口（Slack/Linear/GitHub） |

**Quorum 独特之处**：群聊频道作为一等公民，所有 Agent 问答、群主公告、事件汇入统一时间线——T3/Orca 都是「一人一线程」模型，没有对应物。

---

## 7. UI/UX 与多端覆盖

| 维度 | Quorum | T3 Code | Orca |
| :--- | :--- | :--- | :--- |
| 桌面 | Electron 44（macOS only，纯 JS ad-hoc 签名） | Electron 44（mac/win/linux） | Electron 45.6（mac/win/linux） |
| Web | 无独立 Web（壳内渲染） | app.t3.codes + 本地托管 | 独立 Web bundle |
| 移动 | 无 | Expo RN（iOS/Android） | Expo RN 0.88 + Cloud Relay 推送 |
| 设计语言 | React + Astryx，Heroicons outline；Daylight/Midnight/Auto | 自研，性能优先，多端一致 | 自研设计系统（Geist + pill tabs + 三级 elevation） |
| 特有视图 | 会诊群 + 本机 Agent + 插件市场 + 原生 pane 贴合（唯一入口 `web/app.html`，OMB 仅 legacy） | 线程列表 + diff + PR + 手机审批 | Dashboard + Bot 面板 + Diff 逐行批注 + Design Mode + split panes |

**差距**：Quorum 仅 macOS 桌面、无独立 Web/移动端/远程访问，是与 T3/Orca 最显著的覆盖差距。SSH 多宿主已落地，但它解决的是「任务在哪台机器跑」，不是「用户从哪个端访问」。

---

## 8. 扩展机制

| 项目 | 扩展方式 |
| :--- | :--- |
| **Quorum** | 插件 SDK v1（stdio + JSON Lines + JSON-RPC）+ trust lock + status/probe 模板 + 插件市场 + 审计/Merkle + Go 状态 sidecar；权限是透明声明，**不是 OS 沙箱**。 |
| **T3 Code** | Provider Adapter（packages/provider-*）；ACP Registry（官方目录 + 本地命令，SHA-256 校验）；Skills/Commands（/ 命令 + $ skill）；MCP toolkits；无终端用户插件市场。 |
| **Orca** | 插件四级执行档（data → declarative → sandboxed-ui → trusted-worker），contributes 覆盖面板/命令/hooks/主题/VM recipe/MCP server；Skills hybrid stub + 按版本从 CLI 动态下发；MCP per-host 签名列表共享进程；Bot SOUL.md 定义人格与权限。 |

---

## 9. 安全与权限模型

| 风险 | Quorum 的应对 | T3 Code 的应对 | Orca 的应对 |
| :--- | :--- | :--- | :--- |
| 递归/成本失控 | 跳数≤4、token 预算 200k、10 次/分、并发 1、群主每小时上限+冷却 | CommandPolicy、dispatch mode 限制、预算 | Bot 审批 gate + Decision gate |
| 误改文件 | claude 默认 `--strict-mcp-config` + `--disallowedTools Edit,Write,NotebookEdit,Bash,WebFetch,WebSearch,Task,ToolSearch`；不再设 0.5 美元预算；写角色仅 worktree + `acceptEdits` 例外 | Checkpoint + CheckpointRollbackService；worktree per thread | Worktree/VM 隔离 + diff 审核后合并 |
| 跨线程越权 | 静态 token 全 cap；REST/MCP 委派均已校验线程绑定，缺省继承绑定线程 | OAuth + session credential 绑定 thread/instance + linkOrigin 不可抬权 | 桌面信任根 + 平台 OAuth + X25519 配对 |
| SSH 远端 | BatchMode/ConnectTimeout/PermitLocalCommand=no/ClearAllForwardings/ControlPath=none/SendEnv=-*；accept-new 是 MITM 权衡 | 连接只改可达性，不改执行模型 | local/ssh:/runtime: 统一领域逻辑 |
| 身份冒充 | 静态 token + HMAC 会话 + reply 仅被求助方可答 | OAuth + pairing scope + DPoP-like + session credential 绑定 agent instance | 桌面信任根 + 平台 OAuth + X25519 配对 |
| 提示词注入 | 群主 --no-tools --no-extensions --no-mcp，快照文本仅作数据 | Provider adapter 边界转换 | Bot 输入来自可信平台 + 审批 + SOUL.md 权限 |

**评价**：Quorum 最防御性——作为 Agent 调 Agent 的中间件，假设所有 Agent 输出都可能恶意。T3/Orca 更侧重产品化信任边界（用户授权、平台 OAuth、环境隔离）。

---

## 10. 成熟度与社区

| 项目 | 版本/规模 | 社区数据（2026-12-11） | 平台 | 文档/测试 |
| :--- | :--- | :--- | :--- | :--- |
| **Quorum** | v0.3.0，35 src TS | 1 star / 0 fork / 0 issue（研究阶段） | macOS only | README + 27 条无模型 smoke 链 + verify；无模型行为 eval |
| **T3 Code** | 生产级，30+ packages | 97,360 star / 16,542 fork / 4,956 issue（2026-12-12 API）；自述 50万+用户 | 全平台 + 移动 | 102 文档 + 2,281 测试 + 27 CI workflow + replay fixtures + evals |
| **Orca** | v1.4.214（日更） | 176,350 star / 11,344 fork / 12,345 issue（2026-12-12 API） | 全平台 + 移动 + CLI/Bot | 12 golden E2E + performance contracts + 三平台 Rust CI |

---

## 11. Quorum 的差异化定位与借鉴建议

### 11.1 已形成的差异化

1. **群主 Quorum 决策层**：唯一把「只读 LLM 决策者」作为一等公民嵌入 Agent 总线的项目，群主只做 dispatch/note/close/escalate，不能执行。
2. **群聊式协作**：群聊频道 + @Quorum + 会诊抽屉，多 Agent 同一时间线协作——T3/Orca 均无。
3. **会诊语义**：ask_agent（一次性只读求助）与 delegate_task（写任务）严格分离，成本可控。
4. **轻量但完整**：17 个 MCP 工具、会话级鉴权、worktree 隔离、outputSchema、handoff 全部落地，核心代码量仅 T3 packages 的 1/25。

> **2026-12-12 重新评估**：已从本报告借鉴项落地——能力驱动 Provider 声明与门禁、Agent 配置化目录、任务执行图、SSH 多宿主路由、Codex 双 MCP 注册、插件 SDK/市场、React + Astryx 唯一入口。PR #1 后补了一轮 smoke 兼容性修复，`npm run smoke` 27 条全绿。
> 详见 `docs/superpowers/plans/2026-12-11-quorum-orchestration-enhancements.md` 与 `docs/superpowers/plans/2026-12-11-multi-host-routing.md`。

### 11.2 可从 Orca 借鉴（按优先级）

| 优先级 | 能力 | Orca 参考实现 | 对 Quorum 的价值 |
| :--- | :--- | :--- | :--- |
| P0 | MCP delegate_task 线程绑定修复 ✅ 已落地 | T3 session credential 绑定 thread/instance + linkOrigin | HTTP 守卫现在按工具选择 parentThreadId/thread_id；缺省继承绑定线程，跨线程拒绝 |
| P0 | Bot 入口（部分）✅ 入站 + 出站回帖已落地 | src/main/bots/：Slack/Linear/GitHub Webhook → Agent | `POST /v1/connectors/:id/events`（HMAC + 重放拒绝 + ask/delegate）+ `replyUrl`/`reply_ref` 签名回帖；**SOUL/记忆、平台 OAuth 仍未做** |
| P0 | 持久 PTY daemon | src/main/daemon/ + Rust orca-terminal-host | 终端 Agent 在壳重启/更新后继续跑 |
| P1 | runtime: 宿主与 host-scoped 身份 | local/ssh:/runtime: worktree + plugin-host-api | Quorum 已落地 ssh，但 HostKind 只有 local/ssh，无 runtime: 与 VM recipe |
| P1 | 持久会话 ✅ 进程级 + 真 TTY（node-pty） | Rust PTY daemon + prepareHandover + resumeStream | Quorum 用 detached supervisor + 文件日志实现重启接管；`wake.pty=true` 时用 node-pty 提供真 PTY 与 socket 重连。scrollback / 多端 attach 仍待做 |
| P1 | 移动端审批（服务端核心）✅ | Cloud Relay + APNs/FCM + 24h session | `/v1/approvals` 短期令牌 + 首答生效 + 过期/吊销已落地；**无设备配对、推送、Relay** |
| P1 | Agent 配置化目录 ✅ 已落地 | 48 TuiAgent ID + 22 ACP spec + detect/launch 声明 | 已有 `src/agent-catalog.ts`（8 CLI），但远小于 Orca 目录，DSH ACP 未做 |
| P1 | Diff 逐行批注 | docs/site/content/docs/review/annotate-ai-diff | 群主/worktree 产出 diff 可在 OMB 页内批注回灌 |
| P2 | 插件执行档 | data/declarative/sandboxed-ui/trusted-worker 四级 | Quorum 插件 SDK 补强安全分层 |
| P2 | 全平台支持 | Electron mac/win/linux | macOS 有 .app；Windows/Linux 有便携目录；**NSIS/AppImage/deb 安装包在原生 CI 构建并验收**；签名与公证未做 |

### 11.3 可从 T3 Code 继续深挖

1. **事件溯源内核**：✅ 已落地（`src/event-kernel.ts` + `event-sink.ts` + `projection.ts` + `effect-worker.ts`）——委派决策、`thread.message`（question/answer/note）、`quorum.action`（dispatch/note/close/escalate）经单事务写事件/投影/回执/outbox，支持 `events rebuild` 重放与 `events log` 审计；T3 的完整 ExecutionNode/checkpoint scope 仍属更深层演进。
2. **Execution graph 实体**：✅ 轻量版已落地（task_graph + task_status.graph），但 T3 的完整 Attempt/ExecutionNode、lineage、checkpoint scope 仍属更深层演进。
3. **能力→策略→降级矩阵**：✅ 六项能力已落地，但缺 T3 的 12 维 ProviderCapabilities 与「能力缺失时拒绝/排队/portable/checkpoint」策略映射。
4. **线程血缘 + ContextTransfer**：在 handoff_create 之上补显式 transfer 记录、fork/merge-back、native/portable/delta/checkpoint 多策略。
5. **外部 MCP + 内部 MCP 双层模型**：T3 外部 OAuth MCP 与内部 thread/instance/session-scoped 短期凭证隔离；Quorum 的 `?profile=standard|direct` 已有雏形，REST/MCP 委派线程绑定已补齐，但仍缺 T3 式 OAuth + instance-scoped credential。
6. **Evals 体系**：✅ recorded-output 与 live 通路都已落地（`npm run test:eval` 默认不花额度；`eval:live --cmd` 注入模型命令才会真实调用）。CI 不跑付费调用；真实模型跑分需自备凭据与预算。
7. **Checkpoint/Rollback**：hidden-ref + 对话状态协调；Quorum 只有 detached worktree 与 diff 收集。

---

## 12. 结论

**三者互补而非竞争**：

- 想统一管理多个编程 Agent 并跨设备工作 → T3 Code 或 Orca；
- 想让 Agent 之间互相求助、由「群主」协调决策、在群聊中协作 → Quorum 是唯一选项；
- 需要 Bot 自动化（Slack/Linear 提需求→自动 PR）、远程/云执行、关窗口不中断的持久 agent → Orca 最成熟。

Quorum 当前定位是「轻量、安全、可嵌入的 Agent 协作中间件 + 决策层」，与 T3/Orca 这类重型客户端/IDE 形成错位。它已经把上一版报告中最值钱的借鉴项（T3 的工具/能力语义、Orca 的 SSH 多宿主）落地；下一阶段真正的分水岭不是“再加几个工具”，而是：

1. 修掉安全边界缺口（MCP 线程绑定）；
2. 引入事件内核与 eval 验证闭环；
3. 在保持轻量的前提下选择性吸收 Orca 的 `runtime:` 宿主、持久 daemon 与 Bot/移动触点。

若这三点推进，Quorum 才能从「协作总线 + 决策层」走向「协作总线 + 决策层 + 全触点」。

---

## 附录 A：关键文件路径索引

| 项目 | 关键文件 |
| :--- | :--- |
| Quorum | src/orchestration.ts, src/quorum.ts, src/worktree.ts, src/session.ts, src/mcp-tools.ts, NEXT_PLAN.md, docs/PLUGIN-ARCHITECTURE.md |
| T3 Code | apps/server/src/orchestration-v2/Orchestrator.ts, EventSink.ts, EffectWorker.ts, ContextHandoffService.ts, docs/orchestration-v2/, packages/provider-* |
| Orca | src/main/, src/cli/, src/renderer/, src/shared/agent-launch/catalog/, src/main/acp/, src/main/bots/, native/orca-terminal-host/, cloud/, mobile/, docs/STYLEGUIDE.md |

## 附录 B：本次操作与口径

- 重新读取 Quorum 合并后源码与刚更新的 README；未修改源码。
- T3 Code / Orca 均为本地参考项目，遵守各自 AGENTS.md 静态阅读；未启动应用或测试。
- 社区指标来自 2026-12-12 GitHub API：
  - `141w/Quorum`：1 star / 0 fork / 0 open issue。
  - `pingdotgg/t3code`：97,360 star / 16,542 fork / 4,956 open issue（旧报告仓库 slug 已更正）。
  - `stablyai/orca`：176,350 star / 11,344 fork / 12,345 open issue。
- 本地代码规模用 `find ... -name '*.ts'` 静态计数；与上游 CI 全量计数口径可能不同。