# 三大 Agent 编排项目深度对比报告
## Quorum（本项目） vs T3 Code vs Orca

> 生成时间：2026-12-11 · 分析方式：源码级静态分析 + GitHub API 数据快照
> 参考项目：refs/t3code（本地已有）、refs/orca（本次新增克隆自 github.com/stablyai/orca）

---

## 0. 执行摘要

| 维度 | Quorum（本项目） | T3 Code | Orca |
| :--- | :--- | :--- | :--- |
| **一句话定位** | 跨厂商 Agent 协作总线 + 群主决策层 + 会诊 UI | 开源 Coding Agent 控制平面 | 并行 Agent 开发工作台（ADE）+ Bot 自动化平台 |
| **核心创新** | @Quorum 群主只读决策、MCP 会诊、群聊式协作 | 事件溯源编排 V2、Provider 差异化适配、多端同线程 | Coordinator→Worker 编排、Bot（Slack/Linear/GitHub）、远程/云 VM、多宿主一致 |
| **主控形态** | Node Hub 守护进程 + Electron 壳 | Node WebSocket Server + Electron/Web/Mobile | Electron + Daemon + Rust PTY + Workers + Cloud Relay + CLI |
| **Agent 接入** | 8+ CLI | 12+ 一等 Provider + ACP Registry | 48 TuiAgent ID + 22 ACP Spec（含 DSH 一等公民） |
| **通信协议** | HTTP JSON-RPC MCP + stdio 垫片 + SSE | HTTP MCP（外部 OAuth/内部 Bearer）+ WS t3 + ACP | MCP + ACP + IPC/daemon + Bot Webhook |
| **工作区隔离** | Git Worktree | Git Worktree + Checkpoint（隐藏 git ref） | Worktree-native + Folder Workspace + SSH/云 VM 宿主路由 |
| **结构化交付** | outputSchema + submit_output | outputSchema + submit_output + durable run + receipt | Run/Task/Dispatch/Decision gate + Bot PR |
| **多端覆盖** | macOS Electron（仅桌面） | Web + Desktop + iOS + Android | Desktop + Web + iOS + Android + CLI |
| **代码规模** | ~55 TS 文件（src） | ~1,431 TS + ~2,281 测试文件 | ~36,000 TS + ~5,353 测试文件 |
| **社区/成熟度** | v0.3.0，个人/研究阶段 | 96,197 Star · 12,895 commits · 50万+用户 | 173,850 Star · 日更 release · 生产级 |

**结论**：三者不在同一层面竞争。T3 Code 与 Orca 是面向最终用户的「Agent 客户端/IDE」，Quorum 是面向 Agent 自身的「协作中间件 + 决策层」。Quorum 借鉴了 T3 Code 的编排工具面，但独有的「群主 Quorum」只读决策机制和群聊式会诊是差异化核心；Orca 的 Bot 自动化、持久 PTY daemon、远程/多宿主执行和移动端能力是 Quorum 尚未覆盖的空白。

---

## 1. 项目定位与设计哲学

### 1.1 Quorum：给 Agent 用的「群聊 + 会诊 + 群主」

Quorum 解决的是**异构 Agent 之间如何互相求助、协同决策**。核心隐喻是「群聊」：

- 每个 Agent 是群成员，通过 `ask_agent` 发起一次性只读咨询（src/router.ts）；
- `@Quorum` 唤起群主，群主从源码构建的 pi 进程以 `--no-tools --no-extensions --no-mcp` 只读运行，只输出 JSON 动作（dispatch / note / close_thread / escalate），由 Hub 校验后执行；
- 编排层（src/orchestration.ts）吸收 T3 Code 工具面，支持 delegate_task、thread_send 四态续接、outputSchema、pending_request 反向提问；
- 所有状态存于本地 SQLite（node:sqlite），Hub 监听 127.0.0.1:7676，单例本机。

设计哲学：**Hub 是事实源，壳只做展示；群主只决策不执行，安全边界在 Hub 侧强制**。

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
| **Quorum** | TS / Node ≥22.19 | React 19 + Astryx、Electron 44 | node:sqlite（无原生依赖） | npm + tsc + esbuild；Go | ~55 TS + ~30 TSX/JS |
| **T3 Code** | TS / Node 26（Effect 4.1.5） | React 19 + TanStack Router + Tailwind；Electron 44；Expo RN 0.88 | SQLite statev2 + node-pty | pnpm + Vite+/vp + @effect/tsgo | ~1,431 TS + 2,281 测试 |
| **Orca** | TS / Node 24 | React 19.2 + Vite 8.4 + Tailwind 4.3 + shadcn；Electron 45.6；Expo RN 0.88 | node:sqlite + Cloud Relay | pnpm + Bun + Rust crates + oxlint/oxfmt | ~36,000 TS + 5,353 测试 |

**观察**：Quorum 最轻量（纯 JS 打包，ad-hoc 签名）；T3 Code 最学院派（Effect-ts，30+ packages，105 篇文档）；Orca 工程最重（Rust 原生、7.5MB reliability gates、日更 release）。

---

## 3. 架构设计对比

### 3.1 Quorum：中心化 Hub + 瘦壳 + 群主决策

```
Agent CLI → MCP over stdio / HTTP /mcp → Hub 守护进程（127.0.0.1:7676）
  ├─ Router：线程、限额、身份校验、群聊频道
  ├─ Orchestrator：delegate_task / thread_send / task_status / handoff / outputSchema
  ├─ Quorum 群主：群快照 → pi（只读）→ JSON 动作 → Hub 校验执行
  ├─ Waker：spawn 无头 CLI + 进程组 + 超时 SIGKILL
  ├─ Store：SQLite（threads/messages/group_messages/events）
  └─ Adapter：claude/codex/opencode/dsh/pi/gemini 唤醒模板
→ Electron 壳（OMB 会诊页，仅展示，不持 Hub token）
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
| 一次性问答 | ask_agent | t3_thread_launch 等 | Chat UI / CLI |
| 能力发现 | orchestrator_capabilities | orchestrator_capabilities | orca CLI / Agent catalog |
| 委派任务 | delegate_task | delegate_task（T3 child thread） | Run/Task/Dispatch + worker-start |
| 多轮追问 | thread_send（auto/queue/steer/restart） | t3_thread_send 同四态 + interrupt | Chat UI 原生续接 |
| 等待/轮询 | thread_wait ≤25s，禁 sleep | t3_thread_wait + interrupt | terminal wait --for tui-idle |
| 结构化输出 | outputSchema + submit_output | 同 + durable run + untilOutput | CLI JSON + Bot PR |
| 上下文交接 | handoff_create（16k token 确定性提取） | ContextHandoffServiceV2（四策略） | 会话摘要 + 外部平台上下文 |
| 群聊/频道 | post_message + @Quorum + 会诊抽屉 | 无 | Bot 入口（Slack/Linear/GitHub） |

### 4.2 鉴权模型

- **Quorum**：静态 Agent token → POST /v1/sessions 签发 HMAC Bearer（TTL 60–3600s，capabilities: read/orchestrate/submit/write），会话令牌不可再签会话令牌；secret 0600。
- **T3 Code**：双层——外部 Agent 走 HTTP MCP + OAuth（30 天有效可撤销）；内部 Provider session 由 McpSessionRegistry 签发绑定 (env, parentThread, providerInstance, providerSession) 的短期 bearer，raw token 不持久化；高权能力需明确授权；relay token 不是环境登录。
- **Orca**：桌面 App 为信任根，daemon/IPC 管理；Bot 走平台 OAuth/Webhook（SOUL.md 定义人格与权限）；Cloud 手机-桌面不直连，各开出站 WS 到 relay cell，X25519 换 24h session。

### 4.3 Provider 差异化适配

T3 Code 精华（Quorum 已吸收）：

| CLI | T3 Code 做法 | Quorum 落地 |
| :--- | :--- | :--- |
| Pi | 动态 RPC Extension 绕过 60s MCP 超时 | src/pi-mcp-extension.ts 生成扩展 |
| Codex | 双 MCP 注册：t3-code + t3-code-direct（绕过 Code Mode 30s 轮询） | NEXT_PLAN Phase 5 规划 |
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

- **Quorum**：src/worktree.ts 基于 HEAD 切 detached worktree 至 .agent-hub/worktrees/<taskId>；结束保留供检查，显式 task_cancel 回收；非 git 目录报错建议 shared。
- **T3 Code**：worktree per thread（isolation: worktree 从父提交创建，未提交父改动不复制）+ checkpoint（隐藏 git ref）+ CheckpointRollbackService 保证回滚安全。
- **Orca**：worktree 是不可越界单元——每任务独立 checkout/分支/文件/agent 终端；额外支持 Folder Workspace（不假设 git）与 local/ssh:/runtime: 三宿主路由；父子 worktree 嵌套 + orca.yaml 仓库级约定（setup/archive 脚本、环境配方、路径白名单）。

### 5.3 结构化交付与反向提问

Quorum 与 T3 Code 都支持 outputSchema / submit_output（Quorum 明确从 T3 吸收），都禁止 sleep 轮询。T3 把 outputSchema 纳入 durable run + receipt + thread_wait(untilOutput:true)；Quorum 的 pending_request 让子任务阻塞问题上浮给父 Agent 或人类；Orca 的 Bot 遇到问题在 Slack/Linear 里 @ 人并推手机通知。

---

## 6. 会话与上下文管理

| 维度 | Quorum | T3 Code | Orca |
| :--- | :--- | :--- | :--- |
| 线程模型 | threads+messages+group_messages+events（SQLite） | AppThread→Run→ExecutionNode（事件溯源 statev2.sqlite） | 细粒度 workspace session schema（Zod + salvage） |
| 会话续接 | claude --resume <session_id>；其余 portable | Provider session 持久化 + resume/fork | daemon 与 PTY 解耦：Cmd-Q/崩溃/更新后 agent 继续跑，下次启动热重连 |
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
| 设计语言 | 1:1 复刻 OpenMausBot（Midnight/Daylight、Geist、18px 气泡、HUD 状态环） | 自研，性能优先，多端一致 | 自研设计系统（Geist + pill tabs + 三级 elevation） |
| 特有视图 | OMB 会诊页 + PeerExchange 抽屉 + 原生 pane 贴合 | 线程列表 + diff + PR + 手机审批 | Dashboard + Bot 面板 + Diff 逐行批注 + Design Mode + 可拆分 pane |

**差距**：Quorum 仅 macOS 桌面、无移动端/远程访问，是与 T3/Orca 最显著的覆盖差距。

---

## 8. 扩展机制

| 项目 | 扩展方式 |
| :--- | :--- |
| **Quorum** | 插件 SDK（声明式 manifest + 宿主信任锁文件 + 语言无关 sidecar，P0–P10）；MCP 工具；Skills；Agent HUD 状态 adapter（Go）。禁止插件改 renderer DOM。 |
| **T3 Code** | Provider Adapter（packages/provider-*）；ACP Registry（官方目录 + 本地命令，SHA-256 校验）；Skills/Commands（/ 命令 + $ skill）；MCP toolkits；无终端用户插件市场。 |
| **Orca** | 插件四级执行档（data → declarative → sandboxed-ui → trusted-worker），contributes 覆盖面板/命令/hooks/主题/VM recipe/MCP server；Skills hybrid stub + 按版本从 CLI 动态下发；MCP per-host 签名列表共享进程；Bot SOUL.md 定义人格与权限。 |

---

## 9. 安全与权限模型

| 风险 | Quorum 的应对 | T3 Code 的应对 | Orca 的应对 |
| :--- | :--- | :--- | :--- |
| 递归/成本失控 | 跳数≤4、token 预算 200k、10 次/分、并发 1、群主每小时上限+冷却 | CommandPolicy、dispatch mode 限制、预算 | Bot 审批 gate + Decision gate |
| 误改文件 | 会诊 --disallowedTools + --strict-mcp-config；写角色必须 worktree | Checkpoint + CheckpointRollbackService；worktree per thread | Worktree/VM 隔离 + diff 审核后合并 |
| 身份冒充 | 静态 token + HMAC 会话 + reply 仅被求助方可答 | OAuth + pairing scope + DPoP-like + session credential 绑定 agent instance | 桌面信任根 + 平台 OAuth + X25519 配对 |
| 提示词注入 | 群主 --no-tools --no-extensions --no-mcp，快照文本仅作数据 | Provider adapter 边界转换 | Bot 输入来自可信平台 + 审批 + SOUL.md 权限 |

**评价**：Quorum 最防御性——作为 Agent 调 Agent 的中间件，假设所有 Agent 输出都可能恶意。T3/Orca 更侧重产品化信任边界（用户授权、平台 OAuth、环境隔离）。

---

## 10. 成熟度与社区

| 项目 | 版本/规模 | 社区数据（2026-12-11） | 平台 | 文档/测试 |
| :--- | :--- | :--- | :--- | :--- |
| **Quorum** | v0.3.0，~55 TS 文件 | 个人/研究项目 | macOS only | README 详尽 + NEXT_PLAN 源码级拆解；18+ smoke 套件 |
| **T3 Code** | 生产级，30+ packages | 96,197 Star · 16,373 forks · 12,895 commits（近 30 天 5,541）· 50万+用户 | 全平台 + 移动 | 105 文档 + 2,281 测试 + 30+ CI workflow |
| **Orca** | v1.4.304（日更） | 173,850 Star · 11,180 forks · 12,792 issues | 全平台 + 移动 | ~5,353 测试 + 18 golden E2E + 7.5MB reliability gates |

---

## 11. Quorum 的差异化定位与借鉴建议

### 11.1 已形成的差异化

1. **群主 Quorum 决策层**：唯一把「只读 LLM 决策者」作为一等公民嵌入 Agent 总线的项目，群主只做 dispatch/note/close/escalate，不能执行。
2. **群聊式协作**：群聊频道 + @Quorum + 会诊抽屉，多 Agent 同一时间线协作——T3/Orca 均无。
3. **会诊语义**：ask_agent（一次性只读求助）与 delegate_task（写任务）严格分离，成本可控。
4. **轻量但完整**：17 个 MCP 工具、会话级鉴权、worktree 隔离、outputSchema、handoff 全部落地，核心代码量仅 T3 packages 的 1/25。

> **2026-12-11 落地更新**：已从本报告借鉴项中实现 4 项——能力驱动 Provider 声明与门禁、Agent 配置化目录、任务执行图、**多宿主路由**（`src/host-router.ts` + `HostSpec` + `delegate_task.host`，远端经 ssh 执行）。详见 `docs/superpowers/plans/2026-12-11-quorum-orchestration-enhancements.md` 与 `docs/superpowers/plans/2026-12-11-multi-host-routing.md`。

### 11.2 可从 Orca 借鉴（按优先级）

| 优先级 | 能力 | Orca 参考实现 | 对 Quorum 的价值 |
| :--- | :--- | :--- | :--- |
| P0 | Bot 入口 | src/main/bots/：Slack/Linear/GitHub Webhook → Agent | 从 Agent 内部工具扩展到人从外部平台触发协作 |
| P0 | 持久 PTY daemon | src/main/daemon/ + Rust orca-terminal-host | 终端 Agent 在壳重启/更新后继续跑 |
| P0 | 多宿主路由 ✅ 已落地（2026-12-11） | local/ssh:/runtime: worktree 创建路由 | 新增 `src/host-router.ts` + `HostSpec`，delegate_task 支持 `host`，远端走 ssh 包装 |
| P1 | 移动端审批 | Cloud Relay + APNs/FCM + 24h session | pending_request 可由手机端人类拍板 |
| P1 | Agent 配置化目录 ✅ 已落地（2026-12-11） | 48 TuiAgent ID + 22 ACP spec + detect/launch 声明 | 新增 `src/agent-catalog.ts`，host-discovery 从目录派生探测项 |
| P1 | Diff 逐行批注 | docs/site/content/docs/review/annotate-ai-diff | 群主/worktree 产出 diff 可在 OMB 页内批注回灌 |
| P2 | 插件执行档 | data/declarative/sandboxed-ui/trusted-worker 四级 | Quorum 插件 SDK 补强安全分层 |
| P2 | 全平台支持 | Electron mac/win/linux | 当前仅 macOS |

### 11.3 可从 T3 Code 继续深挖

1. **事件溯源内核**：Command→Event→Projection→EffectWorker + outbox，适合 Quorum 做「群主决策回放」与多 Agent 时序审计。
2. **Execution graph 实体**：✅ 已落地轻量版（2026-12-11）：`task_graph` 工具从 Delegation.parentThreadId 派生 parent→child 边，`task_status.graph` 输出 parent/children；T3 完整 Attempt/ExecutionNode 模型仍属更深层演进。
3. **能力驱动 Provider Adapter**：✅ 已落地（2026-12-11）——AgentCapabilities 六项能力 + resolveCapabilities + delegate_task worktree 门禁。
4. **外部 MCP + 内部 MCP 双层模型**：T3 外部 OAuth MCP 与内部 provider-session-scoped 短期凭证隔离；Quorum 的 ?profile=standard|direct 已有雏形。
5. **Evals 体系**：T3 用真实模型测 tool description / agent instructions 质量——Quorum README 承认「群主质量未做系统评测」，这是直接可补的缺口。

---

## 12. 结论

**三者互补而非竞争**：

- 想统一管理多个编程 Agent 并跨设备工作 → T3 Code 或 Orca；
- 想让 Agent 之间互相求助、由「群主」协调决策、在群聊中协作 → Quorum 是唯一选项；
- 需要 Bot 自动化（Slack/Linear 提需求→自动 PR）、远程/云执行、关窗口不中断的持久 agent → Orca 最成熟。

Quorum 当前定位是「轻量、安全、可嵌入的 Agent 协作中间件 + 决策层」，与 T3/Orca 这类重型客户端/IDE 形成错位。Next Plan 已明确吸收 T3 的编排技术；下一步若能补齐 Orca 的 Bot 入口、持久 daemon、多宿主路由与移动端审批，将形成独特的「协作总线 + 决策层 + 全触点」优势。

---

## 附录 A：关键文件路径索引

| 项目 | 关键文件 |
| :--- | :--- |
| Quorum | src/orchestration.ts, src/quorum.ts, src/worktree.ts, src/session.ts, src/mcp-tools.ts, NEXT_PLAN.md, docs/PLUGIN-ARCHITECTURE.md |
| T3 Code | apps/server/src/orchestration-v2/Orchestrator.ts, EventSink.ts, EffectWorker.ts, ContextHandoffService.ts, docs/orchestration-v2/, packages/provider-* |
| Orca | src/main/, src/cli/, src/renderer/, src/shared/agent-launch/catalog/, src/main/acp/, src/main/bots/, native/orca-terminal-host/, cloud/, mobile/, docs/STYLEGUIDE.md |

## 附录 B：本次操作

- 新增参考项目：git clone --depth 1 https://github.com/stablyai/orca.git refs/orca（2026-12-11，commit c193cc0d，v1.4.214）
- 分析方式：纯静态源码阅读 + GitHub API 数据快照；未启动任何项目的 dev server 或测试（遵守各仓库 AGENTS.md）