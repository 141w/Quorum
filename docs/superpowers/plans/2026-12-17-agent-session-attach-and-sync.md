# 混合桌面端优先的 Agent 窗口吸附与会话双向同步 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 以**「带共享本地账本或已挂 Quorum MCP 的混合桌面端」**（如 DeepSeek Harness Desktop、Codex Desktop、Qoder / Qoder CN Desktop、挂载了 Quorum MCP 的桌面客户端）为核心主场景，同时向下兼容纯终端 CLI 与网页版 AI：在 Quorum 调度回答后，点击「查看 Agent」即将目标桌面应用（或终端/网页）吸附到 Quorum 主区域并精准定位/打开对应会话，用户在原生窗口内继续多轮对话的内容自动（或经 MCP）双向同步回 Quorum 对应会话，且无重复气泡、无锁冲突。

**Architecture:** 采用「**`DesktopPaneHost` 原生窗口吸附 + 多格式共享账本增量同步（`TranscriptSyncer`）+ Quorum MCP 会话绑定双通道（`McpSessionBridge`）**」三层协同架构：
1. **桌面应用调度与直达**：自动解析桌面应用随包 CLI（如 `DeepSeek Harness.app` 包内的 `runtime/cli/bin/dsh`）在 `workspace.cwd` 下建会话并落入桌面端共享账本；点击「查看 Agent」时先通过白名单深链 / 目录参数（`codex://threads/<sessionId>`、`dsh://open`、`open -b <bundleId> <cwd>` 或可选 DSH Cordis 宿主桥）定位会话，再由 `DesktopPaneHost` 将原生 `NSWindow` 吸附到 `#nativeSlot`。
2. **双通道同步与自动认领**：有共享本地账本的桌面端（DSH `session.v4.jsonl.zstd`、Codex `rollout-*.jsonl[.zst]`、Qoder/Qoder-CN `.jsonl`、Claude `.jsonl`、OpenCode `.db`）默认走 **0 Token 账本增量同步**，且支持无 CLI 桌面端在吸附后按 `cwd + mtime` **自动认领新建会话**；仅挂载了 Quorum MCP 而无可读本地账本的桌面端走新增的 **`session_bind` + `session_sync_turn` MCP 工具同步**；Store 层以 `(thread_id, external_id)` + 近邻内容指纹双保险去重，确保“账本 + MCP”双开时绝不重复入库。
3. **写锁感知与平滑兜底**：回到 Quorum 发消息前检测桌面端会话写锁（DSH `session.lock`、Codex `thread-writer-locks/<id>.lock`），防止无头续接与前台桌面窗口争抢同一文件；无账本且无 MCP 的纯手动应用由不被遮挡的 `NativeView` 顶栏剪贴板同步桥兜底。

**Tech Stack:** TypeScript (Node ≥ 22.19, `node:sqlite`, Node 内置 `node:zlib` `zstdDecompressSync`), Electron (`BrowserWindow`, `WebContentsView`, macOS `osascript` / System Events / Launch Services Deep Link), Model Context Protocol (`/mcp` HTTP & `mcp-shim` stdio), React 19, `@astryxdesign/core` v0.7.16.

## Global Constraints

- **Astryx UI 硬性规范（来自 `AGENTS.md`）**：JSX 中严禁使用原生 `<div>` / `<span>`，严禁引入自定义 `.css` / `@apply` 或硬编码 `#hex` / `px`；所有布局与样式必须使用 `@astryxdesign/core` 组件与主题变体（`web/app/native-theme.ts`、`web/app/chat-theme.ts`），交付前必须通过 `npx astryx doctor --built web/app`（0 失败）。
- **零新第三方重依赖**：DSH 的 `.jsonl.zstd` 与 Codex 的 `.jsonl.zst` 账本解压一律使用 Node ≥ 22.19 标准库 `node:zlib` 自带的 `zstdDecompressSync`（已在本机 Node 运行时验证可用），不引入新的 C++ 原生模块。
- **安全边界（零命令/URL 注入）**：Renderer 只能传 `{ threadId, agentId, workspaceId?, terminalId? }`；所有 CLI 参数、深链 URI（仅放行白名单 scheme `codex://threads/<safeId>`、`dsh://open`、`qoder://`、`qoder-cn://` 与白名单 HTTPS）和 `0700` 启动脚本均由服务端/主进程生成；`sessionId` 必须匹配 `/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/`（禁止前导 `-`）。
- **双通道零重复（Anti-Echo & Cross-Channel Dedupe）**：Hub 自身跑无头回合期间对 `threadId` 加 `inFlight` 锁并在结束时推进账本游标；`Store.insertSyncedMessage` 同时校验 `(thread_id, external_id)` 唯一索引与最近 6 条同角色消息的归一化文本哈希，杜绝“本地账本同步 + Agent 主动调 MCP `reply`/`session_sync_turn`”造成双气泡。
- **只读消费上游账本**：`TranscriptSyncer` 对 `~/.dsh`、`~/.codex`、`~/.qoder*`、`~/.claude`、`opencode.db` 严格只读，绝不修改或锁死桌面端自身的会话文件。

---

## 一、混合桌面端核心深度设计（本机实测对齐）

### 1.1 现状诊断：为什么当前混合桌面端在 Quorum 中断链？

经本机实测排查，当前代码对混合桌面端存在 **4 处断链**：
1. **随包 CLI 未被解析**：本机已安装 `DeepSeek Harness.app`，其内置 CLI 位于 `/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh`（不在系统 `$PATH`），导致 `hub.json` 中 `dsh-desktop` 被降级为 `wakeMode: 'manual'`、无法参与自动调度、也没有产出 `sessionId`。
2. **桌面候选与吸附表缺失**：`src/host-discovery.ts` 只认 `Qoder.app`（`com.qoder.desktop` / `~/.qoder`），漏掉了国内版 **`Qoder CN.app`**（`com.qodercn.app` / `~/.qoder-cn`）；`shell/src/main/desktop-pane.ts` 的 `DEFAULT_APPS` 只有 `dsh-main`/`dsh-desktop`，未内置 `codex-desktop`、`qoder`、`qoder-cn`，直接点击会报“没有配置桌面应用”。
3. **MCP 目标映射断层**：`src/mcp-info.ts` 的 `mcpTargetForRuntime('dsh-desktop')` 与 `mcpTargetForRuntime('codex-desktop')` 返回 `null`（只认不带 `-desktop` 后缀的 `'dsh'` / `'codex'`），导致桌面 Agent 的 MCP 接入状态误判为未支持。
4. **缺少账本回采与 MCP 会话上下文绑定**：吸附只把窗口搬过来，既没有打开对应会话，也没有从共享账本或 MCP 回写后续多轮对话。

### 1.2 四类混合桌面端全链路规格表

| 混合桌面端 | 应用探测与随包 CLI 调度 | 点击「查看 Agent」吸附与会话定位 | 共享本地账本自动同步（主通道，0 Token） | Quorum MCP 挂载协同（辅通道 / 纯 MCP 桌面端主通道） | 桌面写锁冲突保护 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **DeepSeek Harness Desktop**<br>(`dsh-desktop`) | `DeepSeek Harness.app` (`com.deepseek.dsh`)<br>自动绑定随包 CLI `.../runtime/cli/bin/dsh`：<br>• 首轮：`dsh --profile headless --json -`<br>• 续接：`dsh --profile headless --json --session-id <id> -` | 1. 调 `dsh://open` 唤醒桌面主窗（若已装可选 Cordis 桥接插件则直接聚焦 `sessionId`；无插件时该会话已位于对应工作区会话列表首位）<br>2. `DesktopPaneHost` 将窗口吸附到 `#nativeSlot` | **账本**：`~/.dsh/sessions/--<encoded-cwd>--/<sessionId>/session.v4.jsonl.zstd`<br>**解压**：`mtimeMs:size` 变化时用内置 `zlib.zstdDecompressSync` 解压<br>**游标**：`seq:<n>`<br>**提取**：`user/message` 取文本；`assistant/message` 仅取不含 `tool-call` 的 `type:'text'` 块（跳过 `reasoning`） | `~/.dsh/profiles/desktop/cordis.patch.yml` 挂载 `@deepseek-ai/dsh-mcp-client`（`quorum-dsh-desktop`）；桌面会话内可直接调 `session_bind` / `ask_agent` / `delegate_task` | 检测该会话目录下 `session.lock` 是否存在（或 stderr `session is already active`） |
| **Codex Desktop**<br>(`codex-desktop`) | `Codex.app` (`com.openai.codex`)<br>• 首轮：`codex exec --json --full-auto`<br>• 续接：`codex exec resume --json --full-auto <id>` | **原生 Deep Link 精准直达**：<br>1. 主进程调 `open "codex://threads/<sessionId>"`（未锁定时用 `codex://threads/wake/<sessionId>`）直接跳进该线程<br>2. `DesktopPaneHost` 吸附 `Codex.app` | **账本**：`$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*-<sessionId>.jsonl[.zst]`<br>**游标**：`offset:<bytes>` 或 `line:<n>`<br>**提取**：`event_msg` (`user_message`) 与 `response_item` (`role:'assistant'` 的 `output_text`) | `~/.codex/config.toml` 挂载 HTTP `/mcp`；支持 `session_bind` / `session_sync_turn` | 检测 `$CODEX_HOME/thread-writer-locks/<sessionId>.lock` |
| **Qoder / Qoder CN Desktop**<br>(`qoder` / `qoder-cn`) | `Qoder.app` (`com.qoder.desktop`) 与 **`Qoder CN.app` (`com.qodercn.app`)**<br>• 有 `qodercli`/`qoderclicn` 时走 CLI `--resume <id>`<br>• 无 CLI 时走桌面直开 + **后置账本自动认领** | 1. 执行 `open -b <bundleId> <workspace.cwd>` 在桌面端直接打开该工作区<br>2. `DesktopPaneHost` 吸附窗口；首次无 `sessionId` 时自动复制紧凑上下文包供 `⌘V` 粘贴 | **账本**：`~/.qoder/projects/<encoded-cwd>/<sessionId>.jsonl` 与 **`~/.qoder-cn/projects/<encoded-cwd>/<sessionId>.jsonl`**（实测与 Claude JSONL 同构）<br>**自动认领**：无初始 `sessionId` 时，按 `cwd + mtime >= attachedAt` 自动绑定新生成的 `<uuid>.jsonl` 并持续增量同步 | 支持挂载 Quorum HTTP/stdio MCP，在未生成本地账本前亦可调 `session_bind` + `session_sync_turn` | 检测账本最近 3 秒是否处于未闭合流式写入态 |
| **仅挂 Quorum MCP 的其他桌面端**<br>(Claude Desktop / Cursor / 插件 `native.desktop`) | 插件或 `shell-apps.json` 登记的桌面应用 | 1. `DesktopPaneHost` 吸附窗口<br>2. Hub 自动登记 `activeAttachedThread(agentId -> threadId)`，顶栏展示「MCP 已连接 · 线程已就绪」并复制一行续接提示 | 若存在 `~/.claude/projects/<cwd>/<id>.jsonl` 则自动走账本同步；否则无本地账本 | **MCP 主通道**：桌面端 Agent 调 **`session_bind`**（缺省自动命中当前吸附线程，无需手填 ID）拉取上文，每轮或阶段结束调 **`session_sync_turn`** 回写问答；顶栏保留剪贴板一键同步兜底 | 由 Hub `activeAttachedThread` 状态提示当前位于桌面交互中 |

*(注：纯终端 CLI Agent 如 `claude`/`opencode` 仍走 `0700` 启动脚本 + 外部终端新 Tab 吸附 + 账本自动同步；网页版 AI 仍走 `WebPaneHost` 会话 URL 记忆 + 顶栏剪贴板同步桥，共享同一套底层接口。)*

### 1.3 双通道同步与防重状态流

```mermaid
flowchart TD
    A["Quorum 工作区调度 (workspace.cwd)"] --> B{"目标混合桌面端形态"}
    B -->|"有随包/系统 CLI (DSH / Codex / Claude)"| C["无头执行产出首轮回答 + sessionId\n定格初始 syncCursor"]
    B -->|"仅 GUI 桌面端 (无 CLI 的 Qoder CN / MCP 桌面端)"| D["建线程 (记录 cwd)\n生成便携上下文包"]

    C --> E["用户点击「查看 Agent」"]
    D --> E

    E --> F["Hub 登记 activeAttachedThread(agentId -> threadId)\n返回 AttachDescriptor (syncStrategy)"]
    F --> G["Shell 执行深链/目录定位 + DesktopPaneHost 吸附窗口"]

    G --> H["用户在吸附的桌面端窗口内继续多轮对话"]

    H --> I{"同步通道仲裁"}
    I -->|"1. 共享本地账本可用 (主通道)"| J["TranscriptSyncer\n(已有 sessionId 直接读; 无 sessionId 按 cwd+attachedAt 自动认领)\n解析 .jsonl / .jsonl.zstd / .db"]
    I -->|"2. 已挂 Quorum MCP (无本地账本时主通道)"| K["桌面端 Agent 调用 MCP:\nsession_bind 拉取上下文\nsession_sync_turn / reply 回写问答"]
    I -->|"3. 顶栏手动兜底"| L["NativeView 顶栏「粘贴回复到会话」"]

    J --> M["Store.insertSyncedMessage\n(thread_id + external_id 唯一索引 + 近邻内容指纹去重)"]
    K --> M
    L --> M
    M --> N["落库 messages + SSE 实时刷新工作区会话气泡"]
```

---

## 二、文件结构与职责划分（File Structure）

- **数据层与去重底座**
  - Modify: `src/types.ts` — 扩展 `Runtime`（兼容 `'dsh-desktop' | 'codex-desktop' | 'qoder' | 'qoder-cn'` 或规范化映射）、`Thread`（`cwd?`、`syncCursor?`、`externalUrl?`、`attachedAt?`）、`Message`（`externalId?`、`source?`）、`SyncStrategy` 与 `AttachDescriptor`。
  - Modify: `src/store.ts` — `threads` / `messages` 幂等补列；`insertSyncedMessage` 实现 **`external_id` 唯一索引 + 近邻归一化内容指纹双重幂等去重**（防账本与 MCP 重复回写）；新增 `findLatestThreadForAgent` 与内存态 `activeAttachedThreads` 注册表。
- **混合桌面端发现、随包 CLI 与 MCP 映射**
  - Create: `src/desktop-runtime.ts` — 统一维护混合桌面端目录：解析 `DeepSeek Harness.app` 包内 `dsh` CLI、`Qoder.app` / `Qoder CN.app`、`Codex.app` 的 `DesktopAppSpec`、深链模板（`codex://threads/<id>`、`dsh://open`）、MCP target 归一（`dsh-desktop` → `dsh`、`codex-desktop` → `codex`）及桌面写锁检测 `checkDesktopSessionLock(runtime, cwd, sessionId)`。
  - Modify: `src/host-discovery.ts` — 补齐 `Qoder CN.app`（`com.qodercn.app` / `.qoder-cn`）探测，并在扫描桌面候选时暴露随包 `bundledCliPath`。
  - Modify: `src/config.ts` & `src/mcp-info.ts` — `defaultWakeSpec` 与 `makeAgent` 对 `dsh` / `dsh-desktop` 自动启用随包 CLI `--profile headless --json -`；`mcpTargetForRuntime` 兼容 `*-desktop` 后缀。
  - Modify: `shell/src/main/desktop-pane.ts` — `DEFAULT_APPS` 补齐 `dsh-desktop`、`codex-desktop`、`qoder`、`qoder-cn`，并新增 `openWithNavigation(agentId, rect, nav?: { deepLink?: string; cwd?: string })`。
- **多账本增量同步与会话自动认领**
  - Create: `src/session-extract.ts` — `isSafeSessionId`；提取 Claude JSON、DSH `--json`、Codex `--json`、OpenCode JSON 的 `sessionId`；构造无头续接参数（DSH `--session-id`、Claude `--resume`、Codex `exec resume`、OpenCode `--session`）与终端交互恢复参数。
  - Create: `src/transcript-sync.ts` — 插件化多账本 `TranscriptSyncer`：
    1. `DshZstdLedger`（`~/.dsh/sessions/--<cwd>--/<id>/session.v4.jsonl.zstd`，`mtime:size` 守卫 + `zlib.zstdDecompressSync` + `seq:<n>` 游标）；
    2. `CodexRolloutLedger`（`$CODEX_HOME/sessions/**/rollout-*-<id>.jsonl[.zst]`）；
    3. `ClaudeQoderJsonlLedger`（`~/.claude/projects/`、`~/.qoder/projects/`、`~/.qoder-cn/projects/`）；
    4. `OpenCodeSqliteLedger`（`opencode.db`）；
    5. `discoverActiveDesktopSession`（为无 CLI 桌面端按 `cwd + attachedAt` 自动认领新会话文件并写回 `thread.sessionId`）。
  - Modify: `src/waker.ts` & `src/router.ts` — 支持 `cwdOverride`、无头续接参数自动注入、桌面写锁预检（被桌面端锁定时返回 `desktop_session_locked` 友好错误而非崩溃）、生命周期防回声钩子。
- **Quorum MCP 双向会话工具与 HTTP 接口**
  - Modify: `src/mcp-tools.ts` — 新增 `session_bind`（拉取当前吸附线程上下文并绑定 `provider_session_id`）与 `session_sync_turn`（原子同步 `user_message` + `assistant_message` 到线程）。
  - Modify: `src/http.ts` & `src/service.ts` — 启动 `TranscriptSyncer`；工作区发消息透传 `workspace.cwd` 并默认续接同 Agent 最近活跃线程；新增 `GET /v1/threads/:id/attach`、`POST /v1/threads/:id/sync-turn`、`PATCH /v1/threads/:id/external-url`。
- **Electron Shell 启动器与 IPC 编排**
  - Create: `shell/src/main/terminal-session-launcher.ts` — 纯 CLI Agent 的 `0700` 启动脚本与输入法安全拉起（兼容 `WarpOss` `Cmd+T` + 剪贴板粘贴）。
  - Create: `src/dsh-bridge-template.ts`（可选增强模块，随 `installDsh` 联动）— 轻量 Cordis 宿主插件模板，支持在运行中的 `DeepSeek Harness.app` 内精确聚焦会话与透传 MCP 调用所属 `sessionId`。
  - Modify: `shell/src/main/web-pane.ts`、`shell/src/main/hub-client.ts`、`shell/src/main/ipc.ts`、`shell/src/preload/index.ts` — 暴露 `attachAgentSession` 与 `syncThreadTurn`，主进程闭环处理桌面深链 + 吸附 / 终端恢复 + 吸附 / Web URL 记忆。
- **Astryx 前端交互与顶栏同步状态栏**
  - Modify: `web/omb-data.js`、`web/app/bridge.js`、`web/app/native-theme.ts`、`web/app/NativeView.jsx`、`web/app/ChatView.jsx`、`web/app/App.jsx` — 气泡与顶栏「查看 Agent」携带 `threadId` 吸附；`NativeView` 顶栏按 `syncStrategy`（`ledger-auto` / `mcp-assisted` / `clipboard-manual`）展示状态胶囊、MCP 接入提示与剪贴板兜底同步按钮；关闭吸附直接返回原工作区会话。
- **测试套件**
  - Create: `scripts/hybrid-desktop-sync-test.mjs` — 端到端测试 DSH `.jsonl.zstd` 压缩账本同步、Qoder `.jsonl` 后置会话自动认领、Codex rollout 解析、MCP `session_bind` + `session_sync_turn` 及“账本 + MCP 双通道零重复”。
  - Create: `shell/scripts/terminal-launcher-test.mjs` — 启动脚本转义与深链白名单校验测试。
  - Modify: `scripts/omb-react-smoke.mjs` — 前端混合桌面端吸附顶栏与返回工作区回归断言。

---

## 三、分步实施任务（Bite-Sized TDD Tasks）

### Task 1: Store & Types 会话绑定、吸附态注册表与双通道防重入库

**Files:**
- Modify: `src/types.ts:7-20,91-195`
- Modify: `src/store.ts:45-210,335-375`
- Test: `scripts/store-smoke.mjs`

**Interfaces:**
- Produces:
  - `SyncStrategy = 'ledger-auto' | 'mcp-assisted' | 'clipboard-manual'`
  - `AttachMode = 'desktop-hybrid' | 'cli-resume' | 'web-session' | 'desktop-manual' | 'detail'`
  - `Thread` 新增 `cwd?: string`, `syncCursor?: string`, `externalUrl?: string`, `attachedAt?: string`
  - `Message` 新增 `externalId?: string`, `source?: 'hub' | 'ledger-sync' | 'mcp-sync' | 'clipboard-sync'`
  - `AttachDescriptor` 接口
  - `Store.insertSyncedMessage(...)`: 同时执行 `(thread_id, external_id)` 唯一去重 **以及** 同线程最近 6 条同 `type` 消息的归一化文本指纹比对（避免 Agent 既写了本地账本又调了 MCP `reply`/`session_sync_turn` 时出现双气泡）
  - `Store.setActiveAttachedThread(agentId: string, threadId: string)` / `Store.getActiveAttachedThread(agentId: string): Thread | null`

- [ ] **Step 1: 在 `scripts/store-smoke.mjs` 追加双通道防重与吸附线程查找失败用例**

```js
// 追加到 scripts/store-smoke.mjs 末尾
{
  const t = {
    id: 'thr_hybrid_01',
    fromAgent: 'human',
    toAgent: 'dsh-desktop',
    title: '混合桌面端双通道测试',
    status: 'completed',
    hop: 1,
    tokensUsed: 100,
    resolution: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    workspaceId: 'ws_hybrid_01',
    sessionId: 'session-1111-2222',
    cwd: '/tmp/hybrid-ws',
    syncCursor: 'seq:12',
  };
  store.insertThread(t);
  store.setActiveAttachedThread('dsh-desktop', 'thr_hybrid_01');
  assert.equal(store.getActiveAttachedThread('dsh-desktop')?.id, 'thr_hybrid_01');

  // 通道 1：MCP 工具先回写了某轮回答
  const mcpInserted = store.insertSyncedMessage({
    id: 'msg_h_1',
    threadId: 'thr_hybrid_01',
    from: 'dsh-desktop',
    to: ['human'],
    type: 'answer',
    text: '我已经完成了重构，所有单元测试均通过。',
    context: null,
    hop: 1,
    status: 'answered',
    createdAt: new Date().toISOString(),
    externalId: 'mcp:turn-1',
    source: 'mcp-sync',
  });
  // 通道 2：2 秒后本地账本 TranscriptSyncer 扫到了同一句回复（externalId 不同，但归一化文本一致）
  const ledgerDuplicate = store.insertSyncedMessage({
    id: 'msg_h_2',
    threadId: 'thr_hybrid_01',
    from: 'dsh-desktop',
    to: ['human'],
    type: 'answer',
    text: '我已经完成了重构，所有单元测试均通过。\n',
    context: null,
    hop: 1,
    status: 'answered',
    createdAt: new Date().toISOString(),
    externalId: 'dsh:seq:18',
    source: 'ledger-sync',
  });
  assert.equal(mcpInserted, true);
  assert.equal(ledgerDuplicate, false, '账本与 MCP 回写同一内容时必须自动幂等合并');
  assert.equal(store.listMessages('thr_hybrid_01').length, 1);
}
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm run build && node scripts/store-smoke.mjs`
Expected: FAIL (`store.setActiveAttachedThread is not a function`)

- [ ] **Step 3: 更新 `src/types.ts` 与 `src/store.ts`**

在 `src/types.ts` 中定义：

```ts
export type MessageSource = 'hub' | 'ledger-sync' | 'mcp-sync' | 'clipboard-sync';
export type SyncStrategy = 'ledger-auto' | 'mcp-assisted' | 'clipboard-manual';
export type AttachMode = 'desktop-hybrid' | 'cli-resume' | 'web-session' | 'desktop-manual' | 'detail';

export interface AttachDescriptor {
  ok: boolean;
  mode: AttachMode;
  syncStrategy: SyncStrategy;
  threadId: string;
  workspaceId: string | null;
  agentId: string;
  displayName: string;
  runtime: string;
  cwd: string;
  sessionId: string | null;
  mcpInstalled: boolean;
  /** 桌面客户端吸附定位信息（主进程使用） */
  desktop?: {
    desktopKey: string;
    deepLink?: string;
    openCwd?: boolean;
  };
  /** 纯 CLI 终端恢复信息（主进程使用） */
  cli?: {
    command: string;
    args: string[];
    sessionId: string;
  };
  /** 网页版 AI 会话地址 */
  webUrl?: string;
  /** 首次无 sessionId 或仅 MCP / 手动模式时的轻量续接文本 */
  handoffText?: string;
  warnings: string[];
  reason?: string;
}
```

在 `src/store.ts` 中实现幂等列迁移、`activeAttached` 映射（同时持久化 `threads.attached_at` 供重启后恢复）以及双保险 `insertSyncedMessage`：

```ts
  private activeAttached = new Map<string, string>();

  setActiveAttachedThread(agentId: string, threadId: string): void {
    this.ensureSyncSchema();
    const at = new Date().toISOString();
    this.activeAttached.set(agentId, threadId);
    this.updateThread(threadId, { attachedAt: at, updatedAt: at });
  }

  getActiveAttachedThread(agentId: string): Thread | null {
    this.ensureSyncSchema();
    const memId = this.activeAttached.get(agentId);
    if (memId) {
      const hit = this.getThread(memId);
      if (hit) return hit;
    }
    const row = this.db.prepare(
      'SELECT * FROM threads WHERE to_agent = ? AND attached_at IS NOT NULL ORDER BY attached_at DESC LIMIT 1'
    ).get(agentId) as Record<string, unknown> | undefined;
    return row ? rowToThread(row) : null;
  }

  insertSyncedMessage(m: Message & { externalId: string; source: Exclude<MessageSource, 'hub'> }): boolean {
    this.ensureSyncSchema();
    const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
    const targetNorm = norm(m.text);
    if (!targetNorm) return false;

    // 跨通道防重：检查该线程最近 6 条消息是否已有同发送方、同类型的完全相同正文（如先经 MCP reply 再经账本扫描）
    const recent = this.db.prepare(
      'SELECT sender, type, text FROM messages WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 6'
    ).all(m.threadId) as Array<{ sender: string; type: string; text: string }>;
    if (recent.some((r) => r.sender === m.from && r.type === m.type && norm(r.text) === targetNorm)) {
      return false;
    }

    const info = this.db.prepare(
      'INSERT OR IGNORE INTO messages ' +
      '(id, thread_id, sender, recipients, type, text, context_json, hop, status, created_at, external_id, source) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      m.id, m.threadId, m.from, JSON.stringify(m.to), m.type, m.text,
      m.context ? JSON.stringify(m.context) : null, m.hop, m.status, m.createdAt,
      m.externalId, m.source,
    );
    const inserted = Number(info.changes) > 0;
    if (inserted) {
      try { this.onMessageInserted?.(m); } catch { /* ignore */ }
    }
    return inserted;
  }
```

- [ ] **Step 4: 编译并运行 `store-smoke.mjs` 验证通过**

Run: `npm run build && node scripts/store-smoke.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/types.ts src/store.ts scripts/store-smoke.mjs
git commit -m "feat(store): add hybrid session metadata, active attach registry, and cross-channel dedupe"
```

---

### Task 2: 混合桌面端自动发现、随包 CLI 激活、MCP 归一与写锁检测

**Files:**
- Create: `src/desktop-runtime.ts`
- Modify: `src/host-discovery.ts:111-145`
- Modify: `src/mcp-info.ts:21-31`
- Modify: `src/config.ts:146-158,221-242`
- Modify: `shell/src/main/desktop-pane.ts:70-77,232-260`
- Test: `scripts/hybrid-desktop-sync-test.mjs`

**Interfaces:**
- Produces in `src/desktop-runtime.ts`:
  - `canonicalRuntime(runtimeOrId: string): string`（`'dsh-desktop'` → `'dsh'`，`'codex-desktop'` → `'codex'`，`'qoder-cn'` → `'qoder'`）
  - `resolveBundledDesktopCli(runtimeOrId: string): string | null`（探测 `/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh` 等随包 CLI）
  - `buildDesktopDeepLink(runtimeOrId: string, sessionId: string | null): string | null`（`codex` → `codex://threads/<sessionId>`，`dsh` → `dsh://open`）
  - `hasLocalLedgerSupport(runtimeOrId: string): boolean`（`claude` / `dsh` / `codex` / `qoder` / `opencode` 返回 `true`）
  - `isDesktopSessionLocked(runtimeOrId: string, cwd: string, sessionId: string, homeOverride?: { dshHome?: string; codexHome?: string }): { locked: boolean; reason?: string }`

- [ ] **Step 1: 新建 `scripts/hybrid-desktop-sync-test.mjs` 编写混合桌面端归一、写锁检测与 MCP 映射失败用例**

```js
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  canonicalRuntime,
  buildDesktopDeepLink,
  hasLocalLedgerSupport,
  isDesktopSessionLocked,
  encodeDshCwdDir,
} from '../dist/desktop-runtime.js';
import { mcpTargetForRuntime } from '../dist/mcp-info.js';

// 1. *-desktop 运行时归一与 MCP 目标映射
assert.equal(canonicalRuntime('dsh-desktop'), 'dsh');
assert.equal(canonicalRuntime('codex-desktop'), 'codex');
assert.equal(canonicalRuntime('qoder-cn'), 'qoder');
assert.equal(mcpTargetForRuntime('dsh-desktop'), 'dsh');
assert.equal(mcpTargetForRuntime('codex-desktop'), 'codex');
assert.equal(hasLocalLedgerSupport('dsh-desktop'), true);
assert.equal(hasLocalLedgerSupport('qoder-cn'), true);

// 2. 桌面端深链白名单生成
assert.equal(buildDesktopDeepLink('codex-desktop', '0197a1bc-2222-7333-8444-555555555555'), 'codex://threads/0197a1bc-2222-7333-8444-555555555555');
assert.equal(buildDesktopDeepLink('codex-desktop', '--evil-flag'), null);
assert.equal(buildDesktopDeepLink('dsh-desktop', 'session-123'), 'dsh://open');

// 3. DSH 与 Codex 桌面写锁检测
const fakeHome = mkdtempSync(join(tmpdir(), 'quorum-lock-test-'));
const wsPath = '/Users/demo/project';
const dshSessDir = join(fakeHome, 'dsh', 'sessions', encodeDshCwdDir(wsPath), 'session-abc');
mkdirSync(dshSessDir, { recursive: true });
assert.equal(isDesktopSessionLocked('dsh-desktop', wsPath, 'session-abc', { dshHome: join(fakeHome, 'dsh') }).locked, false);
writeFileSync(join(dshSessDir, 'session.lock'), '12345');
assert.equal(isDesktopSessionLocked('dsh-desktop', wsPath, 'session-abc', { dshHome: join(fakeHome, 'dsh') }).locked, true);

const codexLockDir = join(fakeHome, 'codex', 'thread-writer-locks');
mkdirSync(codexLockDir, { recursive: true });
writeFileSync(join(codexLockDir, 'thr-999.lock'), 'pid');
assert.equal(isDesktopSessionLocked('codex-desktop', wsPath, 'thr-999', { codexHome: join(fakeHome, 'codex') }).locked, true);
console.log('Task 2 checks passed');
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm run build && node scripts/hybrid-desktop-sync-test.mjs`
Expected: FAIL (`Cannot find module '../dist/desktop-runtime.js'`)

- [ ] **Step 3: 实现 `src/desktop-runtime.ts` 并更新 `host-discovery.ts`、`mcp-info.ts`、`config.ts`、`desktop-pane.ts`**

创建 `src/desktop-runtime.ts`：

```ts
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** 将桌面派生 id/runtime 归一为核心引擎族（如 dsh-desktop -> dsh）。 */
export function canonicalRuntime(runtimeOrId: string): string {
  const raw = String(runtimeOrId || '').trim().toLowerCase();
  if (raw === 'dsh-desktop' || raw === 'dsh-main' || raw === 'deepseek-harness') return 'dsh';
  if (raw === 'codex-desktop' || raw === 'openai-codex') return 'codex';
  if (raw === 'qoder-cn' || raw === 'qoder-desktop') return 'qoder';
  return raw.replace(/-desktop$/, '');
}

export function isSafeProviderSessionId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value);
}

/** DSH 会话目录名规则：`/Users/foo/bar.baz` -> `--Users-foo-bar.baz--`（首尾双横杠，`/` 换 `-`）。 */
export function encodeDshCwdDir(cwd: string): string {
  const trimmed = cwd.replace(/\/+$/, '');
  const body = trimmed.replace(/^\/+/, '').replace(/\//g, '-');
  return `--${body}--`;
}

/** 探测桌面客户端包内自带的 CLI 可执行文件（即使用户未将其加入全局 PATH）。 */
export function resolveBundledDesktopCli(runtimeOrId: string): string | null {
  const family = canonicalRuntime(runtimeOrId);
  const appRoots = ['/Applications', join(homedir(), 'Applications')];
  if (family === 'dsh') {
    for (const root of appRoots) {
      const p = join(root, 'DeepSeek Harness.app', 'Contents', 'Resources', 'runtime', 'cli', 'bin', 'dsh');
      if (existsSync(p)) return p;
    }
  }
  if (family === 'qoder') {
    for (const binName of ['qoderclicn', 'qodercli']) {
      for (const dir of [join(homedir(), '.qoder-cn', 'bin'), join(homedir(), '.qoder', 'bin'), '/usr/local/bin', '/opt/homebrew/bin']) {
        const p = join(dir, binName);
        if (existsSync(p)) return p;
      }
    }
  }
  return null;
}

/** 生成经严格校验的桌面应用深链（仅白名单协议，sessionId 必过安全正则）。 */
export function buildDesktopDeepLink(runtimeOrId: string, sessionId: string | null): string | null {
  const family = canonicalRuntime(runtimeOrId);
  if (family === 'codex') {
    if (!isSafeProviderSessionId(sessionId)) return null;
    return `codex://threads/${sessionId}`;
  }
  if (family === 'dsh') {
    return 'dsh://open';
  }
  return null;
}

export function hasLocalLedgerSupport(runtimeOrId: string): boolean {
  const family = canonicalRuntime(runtimeOrId);
  return family === 'claude' || family === 'dsh' || family === 'codex' || family === 'qoder' || family === 'opencode';
}

/** 检测桌面客户端是否正持有该会话的活跃写锁（避免 Hub 无头续接与桌面 GUI 并发写坏同一文件）。 */
export function isDesktopSessionLocked(
  runtimeOrId: string,
  cwd: string,
  sessionId: string,
  overrides?: { dshHome?: string; codexHome?: string },
): { locked: boolean; reason?: string } {
  if (!isSafeProviderSessionId(sessionId)) return { locked: false };
  const family = canonicalRuntime(runtimeOrId);
  if (family === 'dsh') {
    const dshHome = overrides?.dshHome || process.env.DSH_HOME || join(homedir(), '.dsh');
    const dirName = sessionId.startsWith('session-') ? sessionId : `session-${sessionId}`;
    const lockFile = join(dshHome, 'sessions', encodeDshCwdDir(cwd), dirName, 'session.lock');
    if (existsSync(lockFile)) {
      return { locked: true, reason: '该会话当前已在 DeepSeek Harness 桌面端打开并占用，请直接在吸附的桌面端继续输入' };
    }
  }
  if (family === 'codex') {
    const codexHome = overrides?.codexHome || process.env.CODEX_HOME || join(homedir(), '.codex');
    const lockFile = join(codexHome, 'thread-writer-locks', `${sessionId}.lock`);
    if (existsSync(lockFile)) {
      return { locked: true, reason: '该会话当前已在 Codex 桌面端打开并锁定，请直接在吸附的桌面端继续输入' };
    }
  }
  return { locked: false };
}
```

同步修改：
1. `src/mcp-info.ts:21`：`mcpTargetForRuntime(runtime)` 先调 `canonicalRuntime(runtime)`，使 `'dsh-desktop'` → `'dsh'`、`'codex-desktop'` → `'codex'`。
2. `src/host-discovery.ts:120`：`DESKTOP_CANDIDATES` 的 `qoder` 条目扩充为 `apps: ['Qoder.app', 'Qoder CN.app']`、`bundleIds: ['com.qoder.desktop', 'com.alibaba.qoder', 'com.qodercn.app']`、`processNames: ['Qoder', 'Qoder CN']`、`configDirs: ['.qoder', '.qoder-cn']`。
3. `src/config.ts`：`defaultWakeSpec('dsh')` 使用 `{ command: resolveBundledDesktopCli('dsh') ?? 'dsh', args: ['--profile', 'headless', '--json', '-'], stdinPrompt: true, parse: 'jsonl' }`；`makeAgent` 中若 `canonicalRuntime(partial.runtime) === 'dsh'` 且 `partial.wakeMode === 'manual'` 但本机探测到随包 `dsh` CLI 且用户未显式锁死空命令时，允许通过随包 CLI 唤醒（或在添加 `dsh-desktop` 时默认填入随包 CLI `wake` 配置）。
4. `shell/src/main/desktop-pane.ts`：
   - `DEFAULT_APPS` 扩展内置映射（按本机实际安装的 `.app` 动态择优匹配 `Qoder CN.app` vs `Qoder.app`）：
     - `dsh-desktop` / `dsh-main` / `dsh` → `DeepSeek Harness` (`com.deepseek.dsh`)
     - `codex-desktop` → `Codex` (`com.openai.codex`)
     - `qoder` / `qoder-cn` → `Qoder CN` (`com.qodercn.app`) 或 `Qoder` (`com.qoder.desktop`)
   - 新增 `openDesktopSession(agentId, rect, opts?: { deepLink?: string; cwd?: string })`：在 `open -b <bundleId>` 时，若有 `opts.deepLink` 则先执行 `open <deepLink>` 精准跳入线程（如 `codex://threads/<id>` 或 `dsh://open`），否则若有 `opts.cwd`（如 Qoder）则执行 `open -b <bundleId> <cwd>` 打开工作区，随后 `waitForWindow` + `position(true)` 贴合到 `#nativeSlot`！

- [ ] **Step 4: 编译并运行测试确认通过**

Run: `npm run build && npm --prefix shell run build && node scripts/hybrid-desktop-sync-test.mjs`
Expected: PASS (`Task 2 checks passed`)

- [ ] **Step 5: Commit**

```bash
git add src/desktop-runtime.ts src/mcp-info.ts src/host-discovery.ts src/config.ts shell/src/main/desktop-pane.ts scripts/hybrid-desktop-sync-test.mjs
git commit -m "feat(desktop): resolve bundled DSH CLI, Qoder CN, desktop deep links, and session locks"
```

---

### Task 3: 工作区 `cwd` 透传、多运行时 `sessionId` 提取与 `Router` 写锁感知续接

**Files:**
- Create: `src/session-extract.ts`
- Modify: `src/waker.ts:147-170,367-379`
- Modify: `src/router.ts:24-45,97-249`
- Test: `scripts/hybrid-desktop-sync-test.mjs`

**Interfaces:**
- Produces in `src/session-extract.ts`:
  - `extractProviderSessionId(agent: Pick<Agent, 'runtime' | 'wake'>, rawStdout: string): string | null`（支持 Claude `session_id`、DSH `--json` 首帧 `type:'session'` 的 `id` 或 `sessionId`、Codex `thread_id`/`session_meta.payload.id`、OpenCode `sessionID`）
  - `buildHeadlessResumeArgs(agent: Pick<Agent, 'runtime' | 'wake'>, sessionId: string): string[] | null`（DSH 注入 `--session-id <id>`，Claude 注入 `--resume <id>`，Codex `exec resume --json --full-auto <id>`，OpenCode `--session <id>`）
  - `buildInteractiveResumeSpec(agent: Pick<Agent, 'runtime' | 'wake'>, sessionId: string, cwd: string)`

- [ ] **Step 1: 在 `scripts/hybrid-desktop-sync-test.mjs` 追加 DSH / Codex / Claude `sessionId` 提取与 `Router` 续接/写锁拦截失败用例**

```js
import { extractProviderSessionId, buildHeadlessResumeArgs } from '../dist/session-extract.js';
import { Store } from '../dist/store.js';
import { Waker } from '../dist/waker.js';
import { Router } from '../dist/router.js';
import { defaultConfig, makeAgent } from '../dist/config.js';

// 4. 提取 DSH --json 与 Codex --json 的 sessionId
const dshStdout =
  '{"type":"session","version":4,"id":"session-09542ec3-d0e0-44e1-a6f9-122915138a55","cwd":"/tmp/ws"}\n' +
  '{"type":"assistant/message","seq":5,"data":{"message":{"role":"assistant","content":[{"type":"text","text":"DSH 回答完成"}]}}}\n';
assert.equal(
  extractProviderSessionId(
    { runtime: 'dsh', wake: { command: 'dsh', args: ['--profile', 'headless', '--json', '-'], stdinPrompt: true, parse: 'jsonl' } },
    dshStdout,
  ),
  'session-09542ec3-d0e0-44e1-a6f9-122915138a55',
);
assert.deepEqual(
  buildHeadlessResumeArgs(
    { runtime: 'dsh', wake: { command: 'dsh', args: ['--profile', 'headless', '--json', '-'], stdinPrompt: true, parse: 'jsonl' } },
    'session-09542ec3-d0e0-44e1-a6f9-122915138a55',
  ),
  ['--profile', 'headless', '--json', '--session-id', 'session-09542ec3-d0e0-44e1-a6f9-122915138a55', '-'],
);
console.log('Task 3 assertions ready');
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm run build && node scripts/hybrid-desktop-sync-test.mjs`
Expected: FAIL (`Cannot find module '../dist/session-extract.js'`)

- [ ] **Step 3: 实现 `src/session-extract.ts` 并升级 `src/waker.ts`（`parseOutput` 兼容 DSH `assistant/message` JSONL）与 `src/router.ts`**

1. `src/session-extract.ts`：
   - 对 `dsh`（或 `canonicalRuntime(agent.runtime) === 'dsh'`）：解析 JSONL 中 `obj.type === 'session' && isSafeProviderSessionId(obj.id)` 或 `obj.sessionId`；`buildHeadlessResumeArgs` 在尾部的 `'-'` 参数之前插入 `'--session-id', sessionId`。
   - 对 `codex`：提取 `obj.thread_id` 或 `obj.type === 'session_meta' && obj.payload?.id`。
   - 对 `claude` / `qoder` / `opencode`：提取 `session_id` / `sessionID`。
2. `src/waker.ts`：
   - `opts` 支持 `cwdOverride?: string`；
   - `parseOutput` 的 `spec.parse === 'jsonl'` 分支补强对 DSH `type === 'assistant/message'`（取 `data.message.content` 中 `type === 'text'` 的 `text`）与 Codex `response_item` `output_text` 的解析。
3. `src/router.ts`：
   - `AskInput` 增加 `cwd?: string`；
   - 续接已有 `thread.sessionId` 前先调 `isDesktopSessionLocked(target.runtime || target.id, effectiveCwd, thread.sessionId)`：若被桌面客户端锁定，直接抛 `new HubError(lock.reason!, 'desktop_session_locked', 409)`（不修改线程状态为 `failed`，保护原线程！）；
   - 无锁时自动注入 `buildHeadlessResumeArgs`，并在 `finishConsult` 中写回最新 `sessionId`、`cwd` 并触发 `onConsultLifecycle` 推进账本基线游标。

- [ ] **Step 4: 编译并运行测试确认通过**

Run: `npm run build && node scripts/hybrid-desktop-sync-test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/session-extract.ts src/waker.ts src/router.ts scripts/hybrid-desktop-sync-test.mjs
git commit -m "feat(router): support DSH/Codex/Claude session resume, cwd override, and desktop lock guard"
```

---

### Task 4: 多账本 `TranscriptSyncer`（含 DSH `.jsonl.zstd` 解压与无 CLI 桌面端会话自动认领）

**Files:**
- Create: `src/transcript-sync.ts`
- Modify: `src/service.ts`
- Test: `scripts/hybrid-desktop-sync-test.mjs`

**Interfaces:**
- Produces `class TranscriptSyncer`:
  - **支持 4 大类共享本地账本**：
    1. **DSH Desktop (`session.v4.jsonl.zstd`)**：定位 `~/.dsh/sessions/--<encoded-cwd>--/<session-dir>/session.v4.jsonl.zstd`；缓存 `stat.mtimeMs + ':' + stat.size` 避免无变更重复解压；变更时调用 `zlib.zstdDecompressSync(readFileSync(path))`，按 `seq:<lastSeq>` 游标只取 `seq > lastSeq` 的记录；`type === 'user/message'` 提取 `data.content` 文本；`type === 'assistant/message'` 仅在 `!content.some(c => c.type === 'tool-call')` 时提取 `type === 'text'` 块（自动跳过 `reasoning` 与工具调用帧）！
    2. **Codex Desktop (`rollout-*-<sessionId>.jsonl[.zst]`)**：在 `$CODEX_HOME/sessions/` 下按文件名后缀 `<sessionId>.jsonl` / `.jsonl.zst`（或缓存路径）读取 `event_msg(user_message)` 与 `response_item(assistant output_text)`。
    3. **Qoder / Qoder CN & Claude (`.jsonl`)**：分别在 `~/.qoder-cn/projects/<encoded-cwd>/`、`~/.qoder/projects/<encoded-cwd>/`、`~/.claude/projects/<encoded-cwd>/` 下按 `offset:<bytes>` 增量读取真实人类提问（过滤 `isMeta`、`tool_result`、Hub 会诊包装头）与非 `tool_use` 助手回复。
    4. **OpenCode (`opencode.db`)**：`sqlite3 -readonly -json` 按 `ts:<ms>` 增量读取已完成消息。
  - **桌面端后置会话自动认领 `discoverActiveDesktopSession(thread)`**：
    - 当混合桌面端（如未装 CLI 的 `Qoder CN.app` 或用户直接在吸附的 `DeepSeek Harness.app` 新开了会话）满足：`!thread.sessionId && thread.attachedAt && thread.cwd` 时：
    - 扫描对应 runtime 在 `thread.cwd` 分桶目录下的会话文件，筛选 `stat.mtimeMs >= Date.parse(thread.attachedAt) - 2000` 且未被其他 `Thread` 占用的最新 `sessionId`，自动执行 `store.updateThread(thread.id, { sessionId: discoveredId, syncCursor: '0' })` 并立即回采全部消息！

- [ ] **Step 1: 在 `scripts/hybrid-desktop-sync-test.mjs` 追加 DSH `.jsonl.zstd` 真实压缩账本增量同步与 Qoder 后置会话自动认领失败用例**

```js
import { zstdCompressSync } from 'node:zlib';
import { TranscriptSyncer } from '../dist/transcript-sync.js';

// 5. DSH Desktop session.v4.jsonl.zstd 真实 zstd 压缩账本同步测试
const syncHome = mkdtempSync(join(tmpdir(), 'quorum-hybrid-sync-'));
const dshHome = join(syncHome, 'dsh');
const qoderCnHome = join(syncHome, 'qoder-cn');
const wsCwd = '/Users/wweiqi/Desktop/demo-app';

const cfg = defaultConfig(syncHome);
const human = makeAgent({ id: 'human', runtime: 'human', wakeMode: 'manual', role: 'human' });
const dshDesktop = makeAgent({ id: 'dsh-desktop', runtime: 'dsh', displayName: 'DSH Desktop', wakeMode: 'manual' });
const qoderCn = makeAgent({ id: 'qoder-cn', runtime: 'generic', displayName: 'Qoder CN', wakeMode: 'manual' });
cfg.agents = [human, dshDesktop, qoderCn];

const store = new Store(join(syncHome, 'hub.sqlite'));
const dshThread = {
  id: 'thr_dsh_zstd',
  fromAgent: 'human',
  toAgent: 'dsh-desktop',
  title: 'DSH 压缩账本会话',
  status: 'completed',
  hop: 1,
  tokensUsed: 50,
  resolution: '',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  workspaceId: 'ws_demo',
  cwd: wsCwd,
  sessionId: 'session-dsh-001',
  syncCursor: 'seq:2', // 前 2 条是首轮基线
};
store.insertThread(dshThread);

const dshFileDir = join(dshHome, 'sessions', encodeDshCwdDir(wsCwd), 'session-dsh-001');
mkdirSync(dshFileDir, { recursive: true });
const dshLines = [
  JSON.stringify({ type: 'session', version: 4, id: 'session-dsh-001', cwd: wsCwd }),
  JSON.stringify({ type: 'user/message', seq: 1, data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '首轮问题' }] } }),
  JSON.stringify({ type: 'assistant/message', seq: 2, data: { message: { id: 'a1', role: 'assistant', content: [{ type: 'text', text: '首轮回答' }] } } }),
  // 以下为吸附到 DSH Desktop 后用户在桌面窗口内继续聊的新回合（含一条纯 reasoning+tool-call 中间帧，不应变成聊天气泡）
  JSON.stringify({ type: 'user/message', seq: 3, data: { id: 'u2', role: 'user', content: [{ type: 'text', text: '在 DSH 桌面端追问：加上缓存层' }] } }),
  JSON.stringify({ type: 'assistant/message', seq: 4, data: { message: { id: 'a2_step', role: 'assistant', content: [{ type: 'reasoning', text: '思考中' }, { type: 'tool-call', id: 'tc1', name: 'read', arguments: '{}' }] } } }),
  JSON.stringify({ type: 'assistant/message', seq: 5, data: { message: { id: 'a2_final', role: 'assistant', content: [{ type: 'reasoning', text: '思考完毕' }, { type: 'text', text: '已在桌面端为你加上 LRU 缓存层。' }] } } }),
].join('\n') + '\n';
writeFileSync(join(dshFileDir, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(dshLines, 'utf8')));

const syncer = new TranscriptSyncer(store, () => cfg, () => {}, {
  dshHome,
  qoderCnHome,
});
const resDsh = syncer.syncThreadNow('thr_dsh_zstd');
assert.equal(resDsh.inserted, 2);
const syncedDshMsgs = store.listMessages('thr_dsh_zstd');
assert.equal(syncedDshMsgs[0].text, '在 DSH 桌面端追问：加上缓存层');
assert.equal(syncedDshMsgs[1].text, '已在桌面端为你加上 LRU 缓存层。');

// 6. Qoder CN 无 CLI 桌面端：初始无 sessionId，点击「查看 Agent」吸附后在桌面端产生新 .jsonl，验证自动认领并同步
const attachedAt = new Date().toISOString();
store.insertThread({
  id: 'thr_qoder_auto',
  fromAgent: 'human',
  toAgent: 'qoder-cn',
  title: 'Qoder 自动认领测试',
  status: 'working',
  hop: 1,
  tokensUsed: 0,
  resolution: '',
  createdAt: attachedAt,
  updatedAt: attachedAt,
  workspaceId: 'ws_demo',
  cwd: wsCwd,
  attachedAt,
});
const qoderProjDir = join(qoderCnHome, 'projects', '-Users-wweiqi-Desktop-demo-app');
mkdirSync(qoderProjDir, { recursive: true });
writeFileSync(
  join(qoderProjDir, 'qoder-sess-999.jsonl'),
  JSON.stringify({ type: 'user', uuid: 'qu_1', sessionId: 'qoder-sess-999', message: { role: 'user', content: 'Qoder 桌面端第一句' } }) + '\n' +
  JSON.stringify({ type: 'assistant', uuid: 'qa_1', sessionId: 'qoder-sess-999', message: { id: 'qm_1', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Qoder 桌面端回复' }] } }) + '\n',
);

const resQoder = syncer.syncThreadNow('thr_qoder_auto');
assert.equal(resQoder.inserted, 2);
assert.equal(store.getThread('thr_qoder_auto')?.sessionId, 'qoder-sess-999');
console.log('Task 4 checks passed');
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm run build && node scripts/hybrid-desktop-sync-test.mjs`
Expected: FAIL (`Cannot find module '../dist/transcript-sync.js'`)

- [ ] **Step 3: 实现 `src/transcript-sync.ts` 并在 `src/service.ts` 启停守护**

关键实现要点（`src/transcript-sync.ts`）：
1. **DSH Zstd 解析器（`syncDshZstd`）**：
   - 路径：`join(dshHome, 'sessions', encodeDshCwdDir(cwd), dirName, 'session.v4.jsonl.zstd')`（兼容 `session-<id>` 与裸 `<id>`，若直接目录未命中则遍历 `sessions/*/<dirName>/session.v4.jsonl.zstd` 兜底软链差异）；
   - 内存维护 `statCache = new Map<string, string>()`（存 `${stat.mtimeMs}:${stat.size}:${thread.syncCursor}`），文件未变时 **0 解压开销**直接跳过；
   - 解压：`zstdDecompressSync(readFileSync(zstdPath)).toString('utf8')`；
   - 仅处理 `typeof obj.seq === 'number' && obj.seq > prevSeq`：
     - `obj.type === 'user/message'`：取 `obj.data?.content` 中 `type === 'text'` 的文本（跳过含 `[Agent Hub 会诊请求]` 的本源帧），`externalId = 'dsh:seq:' + obj.seq`；
     - `obj.type === 'assistant/message'`：读 `blocks = obj.data?.message?.content`，若数组内不含 `type === 'tool-call'`，提取所有 `type === 'text'` 块拼接，`externalId = 'dsh:msg:' + (obj.data?.message?.id || obj.seq)`；
   - 更新 `syncCursor: 'seq:' + maxSeq`。
2. **Claude & Qoder / Qoder CN JSONL 解析器（`syncProjectJsonl`）**：
   - 按 `canonicalRuntime` 选择根目录：`claude` → `~/.claude/projects`，`qoder` → 依次查 `~/.qoder-cn/projects` 与 `~/.qoder/projects`；
   - 按字节偏移 `offset:<bytes>` 只读到最后一个 `\n`，确保流式半行不被截断。
3. **Codex Rollout 解析器（`syncCodexRollout`）**：
   - 在 `$CODEX_HOME/sessions` 下匹配文件名含 `<sessionId>` 的 `rollout-*.jsonl` 或 `rollout-*.jsonl.zst`（命中后缓存绝对路径）。
4. **桌面后置认领（`discoverActiveDesktopSession`）**：
   - 若 `!thread.sessionId && thread.attachedAt && thread.cwd`：在对应 runtime 的 `thread.cwd` 会话目录下找 `mtimeMs >= Date.parse(thread.attachedAt) - 2000` 的最新会话文件，校验该 `sessionId` 尚未被 `store.listThreads(200)` 中其他线程绑定后，写回 `thread.sessionId` 并立刻回采。

- [ ] **Step 4: 编译并运行测试确认通过**

Run: `npm run build && node scripts/hybrid-desktop-sync-test.mjs`
Expected: PASS (`Task 4 checks passed`)

- [ ] **Step 5: Commit**

```bash
git add src/transcript-sync.ts src/service.ts scripts/hybrid-desktop-sync-test.mjs
git commit -m "feat(sync): add multi-ledger TranscriptSyncer with DSH zstd, Codex, Qoder, and auto session claim"
```

---

### Task 5: 已挂 Quorum MCP 桌面端的双向同步工具（`session_bind` & `session_sync_turn`）

**Files:**
- Modify: `src/mcp-tools.ts:38-183,189-333`
- Test: `scripts/hybrid-desktop-sync-test.mjs`

**Interfaces:**
- Produces 2 new MCP tools in `MCP_TOOLS` (`src/mcp-tools.ts`):
  - `session_bind` (`cap: 'read'`):
    - Input: `{ thread_id?: string, workspace_id?: string, provider_session_id?: string }`
    - 行为：若未传 `thread_id`，自动通过 `ctx.store.getActiveAttachedThread(ctx.agent.id)`（或 `findLatestThreadForAgent({ workspaceId, agentId: ctx.agent.id })`）定位当前用户在 Quorum 点击「查看 Agent」吸附的那条线程！若传入合法的 `provider_session_id`，自动更新 `thread.sessionId`（打通后续账本同步）；返回该线程的 `thread_id`、`workspace_id`、`cwd` 与结构化历史上下文包（`buildHandoff`）。
  - `session_sync_turn` (`cap: 'submit'`):
    - Input: `{ thread_id?: string, user_message?: string, assistant_message: string, turn_id?: string, provider_session_id?: string }`
    - 行为：供仅挂载了 Quorum MCP（无可读本地账本）的混合桌面端在对话后把人类追问与自身回复同步回 Quorum 线程；走 `ctx.store.insertSyncedMessage(..., source: 'mcp-sync')`，自动触发跨通道防重与 `message.created` SSE 广播！

- [ ] **Step 1: 在 `scripts/hybrid-desktop-sync-test.mjs` 追加 MCP `session_bind`（免填 `thread_id` 自动命中吸附线程）与 `session_sync_turn`（防重回写）失败用例**

```js
import { callMcpTool } from '../dist/mcp-tools.js';

// 7. 已挂 Quorum MCP 的桌面端：点击「查看 Agent」登记吸附后，桌面端调 session_bind 免填 ID 即可拿到上下文，并调 session_sync_turn 回写多轮对话
store.insertThread({
  id: 'thr_mcp_desk',
  fromAgent: 'human',
  toAgent: 'dsh-desktop',
  title: 'MCP 桌面端协同设计',
  status: 'working',
  hop: 1,
  tokensUsed: 0,
  resolution: '',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  workspaceId: 'ws_demo',
  cwd: wsCwd,
});
store.insertMessage({
  id: 'msg_init_q',
  threadId: 'thr_mcp_desk',
  from: 'human',
  to: ['dsh-desktop'],
  type: 'question',
  text: '请用桌面端的完整工具帮我排查构建失败原因',
  context: null,
  hop: 1,
  status: 'delivered',
  createdAt: new Date().toISOString(),
});
store.setActiveAttachedThread('dsh-desktop', 'thr_mcp_desk');

const mcpCtx = { cfg, store, router: new Router(cfg, store, new Waker(), () => {}), orchestrator: null, agent: dshDesktop };

const bindOutcome = await callMcpTool(mcpCtx, 'session_bind', { provider_session_id: 'desk-sess-777' });
assert.equal(bindOutcome.isError, undefined);
const bindJson = JSON.parse(bindOutcome.text);
assert.equal(bindJson.thread_id, 'thr_mcp_desk');
assert.equal(bindJson.cwd, wsCwd);
assert.equal(store.getThread('thr_mcp_desk')?.sessionId, 'desk-sess-777');

const syncOutcome = await callMcpTool(mcpCtx, 'session_sync_turn', {
  user_message: '顺便把 lint 也修一下',
  assistant_message: '已在桌面端修复构建与 lint，共改动 2 个文件。',
  turn_id: 'turn_01',
});
assert.equal(syncOutcome.isError, undefined);
const deskMsgs = store.listMessages('thr_mcp_desk');
assert.equal(deskMsgs.length, 3);
assert.equal(deskMsgs[1].text, '顺便把 lint 也修一下');
assert.equal(deskMsgs[2].text, '已在桌面端修复构建与 lint，共改动 2 个文件。');
assert.equal(store.getThread('thr_mcp_desk')?.status, 'completed');
console.log('Task 5 checks passed');
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm run build && node scripts/hybrid-desktop-sync-test.mjs`
Expected: FAIL (`未知工具: session_bind`)

- [ ] **Step 3: 在 `src/mcp-tools.ts` 注册并实现 `session_bind` 与 `session_sync_turn`**

在 `MCP_TOOLS` 数组中追加：

```ts
  {
    name: 'session_bind',
    description:
      '【桌面端/原生会话桥接】拉取当前用户在 Quorum 中点击「查看 Agent」所绑定线程的上下文与工作目录，' +
      '并可将当前客户端的 provider_session_id 关联到该线程。不传 thread_id 时自动匹配当前吸附线程。',
    inputSchema: obj({
      thread_id: { type: 'string', description: '可选；缺省时自动取当前吸附给本 Agent 的活跃线程' },
      workspace_id: { type: 'string', description: '可选；按工作区筛选最近线程' },
      provider_session_id: { type: 'string', description: '可选；当前客户端的原生会话 ID' },
    }),
    cap: 'read',
  },
  {
    name: 'session_sync_turn',
    description:
      '【桌面端/原生会话桥接】当本客户端无共享本地账本时，将在原生窗口中继续对话的用户追问与本轮回答同步回 Quorum 线程（幂等去重）。',
    inputSchema: obj({
      thread_id: { type: 'string', description: '可选；缺省取当前吸附给本 Agent 的活跃线程' },
      user_message: { type: 'string', description: '可选；用户在原生窗口中新输入的追问原文' },
      assistant_message: { type: 'string', description: '本轮 Agent 的最终回复正文' },
      turn_id: { type: 'string', description: '可选幂等键' },
      provider_session_id: { type: 'string', description: '可选；顺带更新原生会话 ID' },
    }, ['assistant_message']),
    cap: 'submit',
  },
```

在 `callMcpTool` 的 `switch (name)` 中实现对应分支（使用 `buildHandoff(ctx.store, thread.id, 12000)` 返回上下文，校验参与方身份，按 `insertSyncedMessage` 幂等写入并调用 `ctx.store.updateThread(thread.id, { status: 'completed', updatedAt: nowIso() })`）。

- [ ] **Step 4: 编译并运行测试（含现有 MCP smoke 测试）确认通过**

Run: `npm run build && node scripts/hybrid-desktop-sync-test.mjs && node scripts/mcp-http-smoke.mjs && node scripts/mcp-shim-smoke.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/mcp-tools.ts scripts/hybrid-desktop-sync-test.mjs
git commit -m "feat(mcp): add session_bind and session_sync_turn tools for MCP-mounted desktop Agents"
```

---

### Task 6: 统一 `AttachDescriptor` 仲裁与 HTTP 会话吸附/同步接口

**Files:**
- Modify: `src/http.ts`
- Test: `scripts/hybrid-desktop-sync-test.mjs`

**Interfaces:**
- Produces HTTP endpoints:
  - `POST /v1/workspaces/:id/messages` — 自动透传 `workspace.cwd`，默认复用同工作区与目标 Agent 最近一条未关闭线程（可通过 `new_thread: true` 强制新开），多轮共享同一 `sessionId`。
  - `GET /v1/threads/:id/attach?surface=desktop|terminal|web` —
    1. 立即调用 `svc.store.setActiveAttachedThread(target.id, thread.id)`（让 MCP `session_bind` 和后置会话认领立刻感知当前吸附线程！）；
    2. 先执行一次 `svc.transcriptSyncer.syncThreadNow(thread.id)`；
    3. 检测 `mcpInstalled = mcpInfoForAgent(target, svc.cfg.port)?.installed ?? false` 与 `ledgerSupported = hasLocalLedgerSupport(target.runtime || target.id)`；
    4. **智能判定 `syncStrategy`**：
       - `ledgerSupported === true` → `'ledger-auto'`（主推，0 Token 自动同步）；
       - `mcpInstalled === true` → `'mcp-assisted'`（顶栏提示 MCP 已就绪，提供一行轻量指令 `请调用 session_bind 继续当前 Quorum 会话并同步结论`）；
       - 其余 → `'clipboard-manual'`（提供完整 `PortableContextHandoff` 供粘贴）；
    5. 若 `surface === 'desktop'` → 返回 `mode: ledgerSupported || mcpInstalled ? 'desktop-hybrid' : 'desktop-manual'` 与 `desktop: { desktopKey: target.id, deepLink: buildDesktopDeepLink(target.runtime || target.id, thread.sessionId ?? null), openCwd: Boolean(effectiveCwd) }`。
  - `POST /v1/threads/:id/sync-turn` — 支持 `{ action: 'pull' }`（立即拉取一次本地账本并返回 `{ ok: true, inserted, sessionId }`）与 `{ role: 'user' | 'assistant', text }`（剪贴板手动兜底入库）。
  - `PATCH /v1/threads/:id/external-url` — 网页版 AI 会话 HTTPS URL 绑定（经过 `https:` + 私网/环回黑名单校验）。

- [ ] **Step 1: 在 `scripts/hybrid-desktop-sync-test.mjs` 追加 HTTP `GET /v1/threads/:id/attach?surface=desktop` 仲裁失败用例**

```js
import { createService } from '../dist/service.js';

// 8. HTTP 层验证：混合桌面端（dsh-desktop）点「查看 Agent」时返回 desktop-hybrid + ledger-auto + dsh://open 深链，并自动登记 activeAttachedThread
const httpHome = mkdtempSync(join(tmpdir(), 'quorum-http-hybrid-'));
const svc = await createService({ home: httpHome, port: 0 });
const base = `http://127.0.0.1:${svc.port}`;
const token = svc.cfg.agents.find((a) => a.role === 'human')?.token ?? svc.cfg.agents[0].token;
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

await fetch(`${base}/v1/agents`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ id: 'codex-desktop', runtime: 'codex', display_name: 'Codex Desktop', wake_mode: 'manual' }),
});
const ws = (await (await fetch(`${base}/v1/workspaces`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ name: 'HybridRepo', cwd: wsCwd, agent_ids: ['codex-desktop'] }),
})).json()).workspace;

const askRes = await (await fetch(`${base}/v1/workspaces/${ws.id}/messages`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ text: '检查接口幂等性', to: 'codex-desktop' }),
})).json();
svc.store.updateThread(askRes.threadId, { sessionId: '0197a1bc-2222-7333-8444-555555555555' });

const attachDesc = await (await fetch(`${base}/v1/threads/${askRes.threadId}/attach?surface=desktop`, { headers })).json();
assert.equal(attachDesc.ok, true);
assert.equal(attachDesc.mode, 'desktop-hybrid');
assert.equal(attachDesc.syncStrategy, 'ledger-auto');
assert.equal(attachDesc.desktop.deepLink, 'codex://threads/0197a1bc-2222-7333-8444-555555555555');
assert.equal(svc.store.getActiveAttachedThread('codex-desktop')?.id, askRes.threadId);

await svc.close();
console.log('Task 6 checks passed');
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm run build && node scripts/hybrid-desktop-sync-test.mjs`
Expected: FAIL (`404` on `/v1/threads/:id/attach`)

- [ ] **Step 3: 在 `src/http.ts` 实现上述 4 处路由逻辑**

- [ ] **Step 4: 编译并运行测试确认通过**

Run: `npm run build && node scripts/hybrid-desktop-sync-test.mjs`
Expected: PASS (`Task 6 checks passed`)

- [ ] **Step 5: Commit**

```bash
git add src/http.ts scripts/hybrid-desktop-sync-test.mjs
git commit -m "feat(http): implement hybrid desktop attach arbitration and workspace session continuity"
```

---

### Task 7: Electron Shell 桌面深链吸附、终端输入法安全启动器与 IPC 闭环

**Files:**
- Create: `shell/src/main/terminal-session-launcher.ts`
- Modify: `shell/src/main/desktop-pane.ts`
- Modify: `shell/src/main/web-pane.ts`
- Modify: `shell/src/main/hub-client.ts`
- Modify: `shell/src/main/ipc.ts`
- Modify: `shell/src/preload/index.ts`
- Test: `shell/scripts/terminal-launcher-test.mjs`

**Interfaces:**
- `DesktopPaneHost.openDesktopSession(agentId: string, rect: Rectangle | null, nav?: { deepLink?: string; cwd?: string })`:
  1. 严格校验 `nav.deepLink` 只允许 `/^(codex:\/\/threads\/[a-zA-Z0-9._:-]+|dsh:\/\/open)$/`；
  2. 若 `deepLink` 合法：调用 `execFileAsync('/usr/bin/open', [nav.deepLink])` 唤醒桌面客户端并跳入对应会话；
  3. 否则若 `nav.cwd && existsSync(nav.cwd)` 且目标为支持目录打开的桌面 IDE（如 `qoder` / `qoder-cn`）：调用 `execFileAsync('/usr/bin/open', ['-b', spec.bundleId, nav.cwd])`；
  4. 否则执行常规 `open -b <bundleId>`；
  5. 等待窗口就绪后，调用 `position(true)` 将该桌面客户端原生 `NSWindow` **精准吸附**到 Quorum 的 `#nativeSlot` 区域并启动 `watchTick` 跟随！
- `shell:attachAgentSession` IPC 主进程编排：
  1. 检查 `desktopPane().getApps()` 是否命中目标 `agentId` / `runtime`（混合桌面端**最优先**！）；
  2. 命中桌面端时请求 `hub.getThreadAttachDescriptor(threadId, 'desktop')`：
     - 若尚未产生 `sessionId` 且有 `descriptor.handoffText`，自动写入系统剪贴板供用户 `⌘V` 粘贴首句；
     - 调用 `desktopPane().openDesktopSession(desktopKey, rect, { deepLink: descriptor.desktop?.deepLink, cwd: descriptor.cwd })`；
  3. 未命中桌面端但为 CLI 时：请求 `hub.getThreadAttachDescriptor(threadId, 'terminal')`，生成 `$AGENT_HUB_HOME/launchers/attach-<id>.command`（`0700` POSIX 单引号转义），吸附终端并在新 Tab 无输入法污染启动（`Terminal` `do script` / `iTerm2` `create tab` / `WarpOss` `Cmd+T` + 剪贴板粘贴恢复）；
  4. 网页版 AI 时：走 `webPane().open(...)` 并在会话路由变化时回写 `hub.updateThreadExternalUrl(threadId, navUrl)`。
- *(可选增强预留)*：若后续需要让 `DeepSeek Harness.app` 在已打开多个会话时不用手动点选侧栏也能自动切会话，可在 `installDsh` 时附带向 `~/.dsh/profiles/desktop/cordis.patch.yml` 注册轻量模块 `$AGENT_HUB_HOME/dsh-plugin/quorum-dsh-bridge.mjs`（利用 DSH `ctx.get('sessionController')` 监听 `$AGENT_HUB_HOME/dsh-channel/focus.json`）；首期即使不装该内部插件，`dsh --profile headless` 产出的会话也已自动出现在 `DeepSeek Harness.app` 对应工作区顶部且共享 `.jsonl.zstd` 自动同步！

- [ ] **Step 1: 创建 `shell/scripts/terminal-launcher-test.mjs` 测试 POSIX 转义、`0700` 权限与桌面深链白名单守卫**

```js
import assert from 'node:assert/strict';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  posixQuote,
  isAllowedDesktopDeepLink,
  writeLauncherScript,
} from '../out/main/terminal-session-launcher.js';

assert.equal(isAllowedDesktopDeepLink('codex://threads/0197a1bc-2222-7333'), true);
assert.equal(isAllowedDesktopDeepLink('dsh://open'), true);
assert.equal(isAllowedDesktopDeepLink('file:///System/Applications/Calculator.app'), false);
assert.equal(isAllowedDesktopDeepLink('codex://threads/../../etc/passwd'), false);

const quoted = posixQuote(`/tmp/ws 'quote' $(uname)`);
assert.equal(quoted, `'/tmp/ws '\\''quote'\\'' $(uname)'`);

const home = mkdtempSync(join(tmpdir(), 'quorum-shell-launcher-'));
const file = writeLauncherScript(home, 'thr_test', {
  cwd: '/tmp',
  command: 'claude',
  args: ['--resume', 'sess_1'],
  title: 'Quorum',
});
assert.equal(statSync(file).mode & 0o777, 0o700);
console.log('Task 7 shell launcher & deep-link guard checks passed');
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm --prefix shell run build && node shell/scripts/terminal-launcher-test.mjs`
Expected: FAIL (`Cannot find module '../out/main/terminal-session-launcher.js'`)

- [ ] **Step 3: 实现 `terminal-session-launcher.ts` 并更新 `desktop-pane.ts`、`web-pane.ts`、`hub-client.ts`、`ipc.ts`、`preload/index.ts`**

- [ ] **Step 4: 编译 Shell 并运行全部 Shell 冒烟测试**

Run: `npm --prefix shell run build && node shell/scripts/terminal-launcher-test.mjs && npm --prefix shell run pane-process-smoke && npm --prefix shell run env-guard-smoke && npm --prefix shell run host-guard-smoke`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add shell/src/main/terminal-session-launcher.ts shell/src/main/desktop-pane.ts shell/src/main/web-pane.ts shell/src/main/hub-client.ts shell/src/main/ipc.ts shell/src/preload/index.ts shell/scripts/terminal-launcher-test.mjs
git commit -m "feat(shell): snap hybrid desktop apps with deep-link session navigation and safe CLI launchers"
```

---

### Task 8: Astryx 合规前端交互 —— 混合桌面端吸附顶栏与工作区上下文无缝往返

**Files:**
- Modify: `web/omb-data.js`
- Modify: `web/app/bridge.js`
- Modify: `web/app/native-theme.ts`
- Modify: `web/app/NativeView.jsx`
- Modify: `web/app/ChatView.jsx`
- Modify: `web/app/App.jsx`
- Test: `scripts/omb-react-smoke.mjs`

**UI & UX 细节（严格遵守 `AGENTS.md` 纯 Astryx 组件约束）:**
1. **点击「查看 Agent」直接吸附进入当前会话**：
   - **工作区顶栏「查看 Agent」图标与下拉菜单**（`ChatView.jsx:439-478`）：点击某 Agent 时，自动查找该工作区内 `to_agent === agent.id` 的最新 `threadId`，调用 `openAgentSession(agent, { threadId, workspaceId: workspace.id })`。
   - **消息气泡下方快捷入口**（`ChatView.jsx:411`）：在带 `token.threadId` 的 Agent 回复气泡旁增加 `↗ 在 Agent 中继续`（`data-testid="continue-in-agent-btn"`），精确打开该条回复所属的会话。
2. **`NativeView.jsx` 顶栏（位于 `#nativeSlot` 上方，永远不被吸附的外部桌面窗口遮挡）分策略展示**：
   - **`syncStrategy === 'ledger-auto'`（带共享本地账本的混合桌面端 / CLI，如 DSH Desktop、Codex Desktop、Qoder CN、Claude）**：
     - 展示绿色状态徽标 `账本自动同步`（若尚未认领到 `sessionId`，显示 `等待桌面端首条消息自动认领…` + `复制上下文` 按钮）；
     - 若同时 `mcpInstalled === true`，额外展示 `MCP 已连接` 标签；
     - 提供 `刷新同步` 按钮（`data-testid="native-pull-sync-btn"`，点击立即调 `syncThreadTurn(threadId, { action: 'pull' })` 并提示新增条数）。
   - **`syncStrategy === 'mcp-assisted'`（仅挂了 Quorum MCP、无本地账本的桌面端）**：
     - 展示 `MCP 协同同步` 标签 + `复制续接指令` 按钮（复制 `请调用 session_bind 读取当前 Quorum 会话并继续，完成后调用 session_sync_turn 同步结论`）+ `粘贴回复到会话` 快捷兜底按钮。
   - **`syncStrategy === 'clipboard-manual'`（网页版 AI / 纯手动应用）**：
     - 展示 `复制上下文`、`粘贴回复到会话`（`data-testid="native-paste-reply-btn"`）、`补录追问` 按钮。
3. **吸附期间后台实时轮询 + 返回原工作区**：
   - 当 `NativeView` 处于打开状态且绑定了 `threadId` 时，每 2.5 秒轻量感知 Hub 线程更新（或由 Hub `TranscriptSyncer` 的 SSE `message.created` 驱动顶栏显示 `已同步 N 条新消息`）；
   - 点击顶栏 `‹` 或 `✕` 关闭原生吸附窗口时：`App.jsx` 先执行一次 `syncThreadTurn(threadId, { action: 'pull' })` 确保最后一句话不漏，然后**直接恢复离开前的 `workspacePane`** 并刷新工作区气泡流（不再错误跳回全局群聊！）。

- [ ] **Step 1: 更新 `web/omb-data.js`、`web/app/bridge.js`、`web/app/native-theme.ts`、`web/app/NativeView.jsx`、`web/app/ChatView.jsx`、`web/app/App.jsx`**

*(自我检查：确认新增 JSX 中无任何 `<div>`、`<span>`、内联 `#hex`/`px` 样式，全部采用 `@astryxdesign/core/Card` 与 `@astryxdesign/core/Text`。)*

- [ ] **Step 2: 构建 Web 产物并执行 `astryx doctor`**

Run: `npm run build:web && npx astryx doctor --built web/app`
Expected: `0 failures`

- [ ] **Step 3: Commit**

```bash
git add web/omb-data.js web/app/bridge.js web/app/native-theme.ts web/app/NativeView.jsx web/app/ChatView.jsx web/app/App.jsx
git commit -m "feat(ui): add hybrid desktop session attach flow, sync strategy top bar, and workspace return"
```

---

### Task 9: 全链路回归测试与本机混合桌面端真机验收

**Files:**
- Modify: `scripts/omb-react-smoke.mjs`
- Modify: `package.json` (`smoke` 脚本接入 `node scripts/hybrid-desktop-sync-test.mjs` 与 `node shell/scripts/terminal-launcher-test.mjs`)

- [ ] **Step 1: 在 `scripts/omb-react-smoke.mjs` 增加混合桌面端三态顶栏与工作区往返断言**

新增验证点：
1. 工作区向混合桌面端发消息后，点击顶栏「查看 Agent」或气泡旁「在 Agent 中继续」，`attachAgentSession` 收到准确的 `{ threadId, agentId }`；
2. `syncStrategy: 'ledger-auto'` 时顶栏显示 `账本自动同步` 与 `native-pull-sync-btn`；`syncStrategy: 'mcp-assisted'` 时显示 `MCP 协同同步`；`syncStrategy: 'clipboard-manual'` 时显示 `native-paste-reply-btn`；
3. 关闭 `NativeView` 后页面保持在当前工作区会话，且在原生桌面端新增的问答气泡已出现在工作区消息列表中。

- [ ] **Step 2: 运行完整自动化门禁**

Run:
```bash
npm run build
npm run build:web
npx astryx doctor --built web/app
node scripts/hybrid-desktop-sync-test.mjs
node shell/scripts/terminal-launcher-test.mjs
node scripts/omb-react-smoke.mjs
npm run verify
```
Expected: 全部测试通过（exit code `0`），`astryx doctor` 0 失败。

- [ ] **Step 3: 本机真机验收清单（针对 DeepSeek Harness Desktop / Qoder CN / Claude）**

1. **DeepSeek Harness Desktop（`dsh-desktop`，共享 `.jsonl.zstd` 账本 + 已挂 MCP）**：
   - 在 Quorum 新建/打开工作区（加入 `dsh-desktop`），发送一条任务 → 确认随包 `dsh --profile headless --json` 自动完成首轮回答并产出 `session-<uuid>`；
   - 点击「查看 Agent」→ 确认 `DeepSeek Harness.app` 窗口吸附到 Quorum 主区域，顶栏显示 `账本自动同步`（及 `MCP 已连接`）；
   - 在吸附的 `DeepSeek Harness.app` 窗口打开该会话继续对话 1–2 轮 → 点击顶栏 `‹` 返回工作区，确认刚才在桌面端内的追问与最终回复（不含 reasoning 思考草稿）已自动同步为工作区聊天气泡，且无重复消息；
   - 关闭或释放桌面端会话占用后，在 Quorum 输入框再发一句，确认通过 `--session-id` 无缝续接同一上下文。
2. **Qoder CN Desktop（`qoder-cn`，无全局 CLI + 后置共享 `.jsonl` 账本认领）**：
   - 工作区关联 `qoder-cn`，发首条消息后点击「查看 Agent」→ `Qoder CN.app` 在该工作区目录打开并吸附；
   - 在 `Qoder CN.app` 中粘贴上下文并继续对话 → 确认 `TranscriptSyncer` 自动认领 `~/.qoder-cn/projects/<cwd>/<uuid>.jsonl` 并把多轮问答同步回 Quorum 工作区会话。

- [ ] **Step 4: Commit**

```bash
git add scripts/omb-react-smoke.mjs package.json
git commit -m "test: add full e2e verification for hybrid desktop session attach and dual-channel sync"
```
