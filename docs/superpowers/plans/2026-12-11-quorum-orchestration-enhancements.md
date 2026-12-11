# Quorum 编排能力增强 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 从 T3 Code / Orca 借鉴三项可落地能力——能力驱动 Provider、Agent 配置化目录、任务执行图——增强 Quorum 编排层，同时不改动 Hub 核心架构。

**Architecture:** (1) 在 Agent 类型上新增显式 capabilities 声明，orchestrator_capabilities 输出完整能力面，delegate_task 做能力门禁；(2) 把 host-discovery 的硬编码 AGENT_CATALOG 抽为独立声明式目录模块，新增 alias/detect/capabilities 元数据；(3) 新增 task_graph 工具，从已有 Delegation 记录派生父子关系图，并在 task_status 里补 graph 字段。

**Tech Stack:** TypeScript, Node ≥22.19, 现有 npm/tsc 工具链，SQLite（node:sqlite），MCP JSON-RPC。

## Global Constraints

- 不引入新依赖；不改动 Hub 进程模型、鉴权模型、SQLite schema（复用现有 Delegation 字段）。
- 所有新增/修改的代码必须通过 `npm run build`（tsc -p tsconfig.json）。
- 新增能力必须向后兼容：旧 hub.json 无 capabilities 字段时按 runtime 推断默认值。
- 不修改 refs/t3code、refs/orca（只读参考）。
- 文档同步更新：README.md、docs/COMPARISON-QUORUM-T3CODE-ORCA.md 的「借鉴建议」章节标注已落地。

## 可落地项筛选依据

| 报告中的借鉴项 | 是否落地 | 理由 |
| :--- | :--- | :--- |
| 能力驱动 Provider Adapter（T3） | ✅ 本次落地 | 现有 orchestrator_capabilities 已有 supports_steer 雏形，扩展为完整 capabilities 对象成本极低 |
| Agent 配置化目录（Orca） | ✅ 本次落地 | host-discovery 已有 AGENT_CATALOG 硬编码数组，抽成声明式目录是自然重构 |
| 任务执行图（T3） | ✅ 本次落地 | Delegation 已有 parentThreadId，store 已持久化，新增读工具即可 |
| 插件执行档（Orca） | ❌ 暂缓 | plugin SDK 的 capabilities 已够用，四级执行档需要 IPC 层配合，超出轻量落地范围 |
| Bot 入口 / 持久 PTY daemon / 多宿主路由 / 移动端审批 | ❌ 暂缓 | 需要新进程模型、网络服务或移动端 App，属新子系统，应单独立 plan |
| 事件溯源内核 / Evals 体系 | ❌ 暂缓 | 前者是存储层重写，后者需要真实模型调用预算，均不宜混入本次轻量增强 |

---

### Task 1: 能力驱动 Provider 声明与门禁

**Files:**
- Modify: `src/types.ts`
- Modify: `src/config.ts`
- Modify: `src/mcp-tools.ts`
- Modify: `src/orchestration.ts`
- Test: `scripts/capabilities-test.mjs`（新建）

**Interfaces:**
- Produces: `AgentCapabilities` (types.ts)，`resolveCapabilities(agent)` (config.ts)，`orchestrator_capabilities` 输出新增 `capabilities` 对象。

- [ ] **Step 1: 在 types.ts 新增 AgentCapabilities 接口并挂到 Agent**

```ts
export interface AgentCapabilities {
  steer: boolean;
  sessionResume: boolean;
  worktree: boolean;
  structuredOutput: boolean;
  mcp: boolean;
  fork: boolean;
}
// Agent 接口内新增：capabilities?: Partial<AgentCapabilities>;
```

- [ ] **Step 2: config.ts 新增 resolveCapabilities，makeAgent 填充默认值**

默认值规则：steer = wake.steerable，sessionResume = runtime === "claude"，worktree = wakeMode === "consult"，structuredOutput = true，mcp = true，fork = false。显式配置优先。

- [ ] **Step 3: mcp-tools.ts orchestrator_capabilities 输出 capabilities 对象**

在原有 supports_steer / supports_session_resume 之外增加 `capabilities: resolveCapabilities(a)`。

- [ ] **Step 4: orchestration.ts delegate_task 增加能力门禁**

在 `delegate` 方法里，若目标 agent 的 capabilities.worktree !== true 且 isolation === "worktree"，抛 `HubError("目标 Agent 不支持 worktree 隔离", "capability_unsupported", 400)`。

- [ ] **Step 5: 新建 scripts/capabilities-test.mjs 验证**

断言：默认 claude agent 的 capabilities.sessionResume === true；显式覆盖生效；orchestrator_capabilities 返回完整对象；delegate_task 对不支持 worktree 的目标返回能力错误。

- [ ] **Step 6: 运行 npm run build 与 node scripts/capabilities-test.mjs**

Expected: 编译通过，测试全绿。

- [ ] **Step 7: git commit**

```bash
git add src/types.ts src/config.ts src/mcp-tools.ts src/orchestration.ts scripts/capabilities-test.mjs
git commit -m "feat(orchestration): add capability-driven provider declarations"
```

---

### Task 2: Agent 配置化目录

**Files:**
- Create: `src/agent-catalog.ts`
- Modify: `src/host-discovery.ts`
- Test: `scripts/agent-catalog-test.mjs`（新建）

**Interfaces:**
- Produces: `AgentCatalogEntry`, `AGENT_CATALOG`, `findCatalogEntry(id)`, `detectCommand(entry)`。

- [ ] **Step 1: 创建 src/agent-catalog.ts**

声明 8 个 Agent 条目（claude/codex/opencode/pi/dsh/gemini/qwen/crush），每条含 id、command、aliases、runtime、displayName、detectArgs（默认 ["--version"]）、capabilities（Partial）。导出 findCatalogEntry 支持 alias 查找。

- [ ] **Step 2: host-discovery.ts 改为从目录派生 AGENT_CATALOG 与探测参数**

```ts
import { AGENT_CATALOG } from "./agent-catalog.js";
const AGENT_CATALOG_LEGACY = AGENT_CATALOG.map((e) => ({ id: e.id, command: e.command }));
```
并把版本探测的 `--version` 参数改为 `entry.detectArgs`。

- [ ] **Step 3: 新建 scripts/agent-catalog-test.mjs**

断言：findCatalogEntry("claude") 与 alias 查找命中；AGENT_CATALOG 条目数与 host-discovery 导出一致；detectCommand 返回预期参数。

- [ ] **Step 4: 运行 build + test + commit**

```bash
npm run build && node scripts/agent-catalog-test.mjs
git add src/agent-catalog.ts src/host-discovery.ts scripts/agent-catalog-test.mjs
git commit -m "feat(host): extract declarative agent catalog"
```

---

### Task 3: 任务执行图（task_graph 工具）

**Files:**
- Modify: `src/mcp-tools.ts`
- Modify: `src/orchestration.ts`
- Test: `scripts/task-graph-test.mjs`（新建）

**Interfaces:**
- Produces: `Orchestrator.taskGraph()`, `task_graph` MCP tool。`task_status` 输出新增 `graph` 字段（parent / children / siblings）。

- [ ] **Step 1: orchestration.ts 新增 taskGraph(rootTaskId?) 方法**

从 store.listDelegations() 读取全部任务单，按 parentThreadId 关联 childThreadId 建图，返回 `{ tasks: [...], edges: [{from, to, type}] }`。

- [ ] **Step 2: mcp-tools.ts 注册 task_graph 工具**

```ts
{ name: "task_graph", description: "查询委派任务父子关系图...", inputSchema: obj({ root_task_id: { type: "string" } }), cap: "read" }
```
在 tool 分发里调用 ctx.orchestrator.taskGraph(args.root_task_id)。

- [ ] **Step 3: task_status 输出补 graph 字段**

在 task_status 返回对象里增加 `graph: { parent: string | null, children: string[] }`。

- [ ] **Step 4: 新建 scripts/task-graph-test.mjs**

断言：两次 delegate_task（第二次带 parentThreadId=第一次的 childThreadId）后，task_graph 返回一条 parent→child 边；task_status 的 graph.parent 非空。

- [ ] **Step 5: 运行 build + test + commit**

```bash
npm run build && node scripts/task-graph-test.mjs
git add src/mcp-tools.ts src/orchestration.ts scripts/task-graph-test.mjs
git commit -m "feat(orchestration): add task graph visibility"
```

---

### Task 4: 文档同步

**Files:**
- Modify: `README.md`
- Modify: `docs/COMPARISON-QUORUM-T3CODE-ORCA.md`

- [ ] **Step 1: README.md 的 MCP 工具表新增 task_graph 行**，能力自省段落补充 capabilities 对象说明。
- [ ] **Step 2: 对比报告第 11.2/11.3 节把三项标注为「已落地（2026-12-11）」**，并简述实现位置。
- [ ] **Step 3: git commit**

```bash
git add README.md docs/COMPARISON-QUORUM-T3CODE-ORCA.md
git commit -m "docs: record landed Orca/T3 borrowings"
```

---

## 执行后验证清单

- `npm run build` 通过
- `npm run smoke:quorum` 通过（不消耗模型额度）
- 三个新测试脚本全绿
- OCR 评审变更（ocr-review skill），报告落在仓库外
- 无新增依赖，无 schema 迁移
