# Quorum 编排内核 v2（T3 Code 互联技术吸收）实施计划

**Goal:** 把 Hub 从「一次性只读 ask_agent」升级为 T3 Code 风格的编排网关：会话级 HTTP MCP、delegate_task（幂等/权限天花板/worktree 隔离/outputSchema）、thread_send 四态、thread_read 分页、Pending Question 上浮、PortableContextHandoff，并补齐 Phase 1 的 host-discovery 后端。

**Architecture:** 新增 src/orchestration.ts（编排服务，复用 Store/Router/Waker）、src/session.ts（HMAC 会话令牌）、src/host-discovery.ts（本机探测）、src/worktree.ts（git worktree 隔离）、src/handoff.ts（确定性上下文接力）、src/mcp-tools.ts（MCP 工具目录）。HTTP 面挂在现有 createHttpServer；MCP 面新增 POST /mcp（JSON-RPC）并扩展 src/mcp-shim.ts 工具表。

**Tech Stack:** Node >= 22.19（node:sqlite / node:crypto / fetch）、TypeScript strict、无新依赖；测试沿用 scripts/*-smoke.mjs（spawn 真实 Hub + 假 worker）。

## Global Constraints

- 只监听 127.0.0.1；token 只走 Authorization 头（现有安全约束不变）。
- 所有新表用 CREATE TABLE IF NOT EXISTS + ALTER TABLE ADD COLUMN 前先查 pragma table_info（老 home 升级不炸）。
- 每个任务一个 smoke 断言组；完成时 npm run build && node scripts/<new>-smoke.mjs 全绿。
- 提交信息用 conventional commits；每个任务一次提交。

---

### Task 1: host-discovery 本机探测（Phase 1 后端）

**Files:**
- Create: src/host-discovery.ts
- Modify: src/http.ts（GET /v1/hosts）、src/cli.ts（quorum hosts 子命令）、src/types.ts（HubConfig.shell.defaultTerminal）、src/config.ts（默认值 + 归一）
- Test: scripts/hosts-smoke.mjs

**Interfaces:**
- Produces: scanHosts(): HostScan；TerminalInfo { id, name, appPath, installed }；AgentProbe { id, command, installed, version }。

- [ ] Step 1: 写 hosts-smoke.mjs：起 Hub（临时 home），GET /v1/hosts 断言 terminals 含 terminal.app 且 installed=true、agents 每项有 id/command/installed、defaultTerminal 默认 warp；PATCH /v1/config 设置 shell.defaultTerminal=iterm2 后再次 GET 生效。
- [ ] Step 2: 运行确认 FAIL（404 未知路由）。
- [ ] Step 3: 实现 src/host-discovery.ts：终端探测 /Applications 与 ~/Applications 下 {Warp,iTerm2,Ghostty,Wave,Terminal}.app；Agent 探测 which + <cmd> --version（3s 超时）：claude/codex/opencode/pi/dsh/gemini/qwen/crush。结果内存缓存 30s。
- [ ] Step 4: http.ts 加 GET /v1/hosts（requireHuman）；types/config 加 shell.defaultTerminal（warp|iterm2|ghostty|terminal|wave，默认 warp）；cli.ts 加 hosts 子命令（--json）。
- [ ] Step 5: smoke 全绿；npm run build；提交。

### Task 2: 会话级动态令牌（McpSessionRegistry-lite）

**Files:**
- Create: src/session.ts
- Modify: src/http.ts（POST /v1/sessions；authAgent 支持会话令牌 + cap 检查）
- Test: scripts/session-smoke.mjs

**Interfaces:**
- Produces: issueSession(home, claims): { token, expiresAt }；verifySession(secret, token): SessionClaims | null；SessionClaims { sub: string; thread: string | null; caps: Cap[]; exp: number }；type Cap = read | orchestrate | submit。

- [ ] Step 1: session-smoke.mjs：静态 token 访问 /v1/agents 200；签发 caps=['read'] 的 session token 后 /v1/agents 200、/v1/delegate 403；caps 含 orchestrate 时 /v1/delegate 到达业务层（404 agent_not_found 即证明鉴权通过）；过期 token 401；篡改 payload 401。
- [ ] Step 2: 运行确认 FAIL。
- [ ] Step 3: src/session.ts：secret = <home>/session-secret（首次随机 32B hex，chmod 600）；token = base64url(header).base64url(payload).base64url(HMAC_SHA256)；timingSafeEqual 校验。
- [ ] Step 4: http.ts：authAgent 先匹配静态 token 再验会话令牌；requireCap(agent, cap)（静态 token 视为全 cap）；POST /v1/sessions（parentThreadId?/capabilities?/ttlS? 上限 3600）。
- [ ] Step 5: smoke 全绿；提交。

### Task 3: 存储迁移与 delegations 表

**Files:**
- Modify: src/store.ts、src/types.ts
- Test: scripts/store-smoke.mjs

**Interfaces:**
- Produces: Delegation { id; threadId; childThreadId; parentThreadId; fromAgent; toAgent; role; isolation; status; clientRequestId; sessionId; outputJson; outputError; worktreePath; pendingQuestion; createdAt; updatedAt }；Store.insertDelegation/getDelegationByRequestId/updateDelegation/listDelegations；Thread 新增 sessionId/parentThreadId 字段。

- [ ] Step 1: store-smoke.mjs：老库（无新列）打开不炸；insertDelegation + getDelegationByRequestId 命中；updateDelegation 改 status/outputJson；thread 可存/取 sessionId。
- [ ] Step 2: 运行确认 FAIL。
- [ ] Step 3: store.ts：ensureColumn 保护迁移 threads.session_id/parent_thread_id；CREATE TABLE IF NOT EXISTS delegations，client_request_id+from_agent 唯一索引（幂等）。
- [ ] Step 4: types.ts 加 Delegation/DelegationStatus/DelegationRole/SendMode。
- [ ] Step 5: smoke 全绿；提交。

### Task 4: delegate_task / task_status / task_cancel

**Files:**
- Create: src/orchestration.ts、src/worktree.ts
- Modify: src/http.ts（POST /v1/delegate、GET /v1/tasks/<id>、POST /v1/tasks/<id>/cancel）、src/waker.ts（stopThread/steer）
- Test: scripts/delegate-smoke.mjs

**Interfaces:**
- Consumes: Task 1-3。
- Produces: Orchestrator.delegate(fromAgent, input): Promise<DelegateResult>；DelegateInput { to; task; role?; isolation?; outputSchema?; clientRequestId?; mode?; timeoutS?; context? }；DelegateResult { taskId; childThreadId; status; sessionId?; answer?; receipt?; hasPendingQuestion?; worktree? }。

- [ ] Step 1: delegate-smoke.mjs（假 worker 回显 stdin 前 80 字符 + PWD）：(a) 幂等：同 clientRequestId 两次返回同一 taskId 且第二次 receipt=true、不新建线程；(b) isolation:worktree 在真实 git 仓库下 child cwd 指向 .agent-hub/worktrees/<taskId>；(c) mode:async 立即返回 status=running，task_status 到 completed；(d) task_cancel 后 status=canceled；(e) 权限天花板：父为只读 agent（--no-tools）时 delegate role=implementation 被拒（privilege_ceiling）。
- [ ] Step 2: 运行确认 FAIL。
- [ ] Step 3: orchestration.ts：delegate 流程 = 幂等查询 → 解析目标 → 天花板校验 → worktree（isolation=worktree 时 git worktree add --detach；非 git 报 400）→ 建 childThread（parent_thread_id 落库）→ 建 delegation → renderDelegatePrompt（role 指令 + outputSchema 提交指令 + 禁止轮询契约）→ waker.run → 收尾（diff 统计、pending question 解析、session_id 落库）。
- [ ] Step 4: worktree.ts：createWorktree(baseDir, taskId) -> { path, branch }；collectWorktreeDiff(path) -> { stat, files }；removeWorktree(baseDir, path)。
- [ ] Step 5: smoke 全绿；提交。

### Task 5: thread_send 四态 + session 恢复

**Files:**
- Modify: src/orchestration.ts、src/http.ts（POST /v1/threads/<id>/send）、src/router.ts（claude session_id 落库）
- Test: scripts/thread-send-smoke.mjs

**Interfaces:**
- Produces: Orchestrator.threadSend(threadId, message, sendMode): { status; steered: boolean; fellBack?: string }；SendMode = auto | queue | steer | restart。

- [ ] Step 1: thread-send-smoke.mjs：auto 空闲直接起一轮；queue 在运行中入队、首轮结束后自动执行第二轮；steer 对 stdinPrompt worker 透传；restart 杀旧进程起新轮；claude-json 的 session_id 落库后 thread_send 走 --resume（假 claude 回显 argv）。
- [ ] Step 2: 运行确认 FAIL。
- [ ] Step 3: orchestration.ts：线程级 sendQueue（内存 Map）；steer 调 waker.steer 失败回落 queue；restart 调 stopThread 后启动；session 恢复：sessionId 非空且 runtime=claude 时注入 --resume，否则降级 hop+1 并标注 portable:true。
- [ ] Step 4: router.ts finishConsult：claude-json 提取 session_id 落库。
- [ ] Step 5: smoke 全绿；提交。

### Task 6: submit_output + pending_request + thread_read 分页

**Files:**
- Modify: src/orchestration.ts、src/http.ts（POST /v1/tasks/<id>/output、POST /v1/tasks/<id>/pending、GET /v1/threads/<id>?cursor&limit）
- Test: scripts/output-smoke.mjs

**Interfaces:**
- Produces: validateJsonSchema(schema, value): { ok: true } | { ok: false; errors: string[] }（type/properties/required/items/enum/additionalProperties:false）；Orchestrator.submitOutput(taskId, json)；Orchestrator.pendingRequest(taskId, action, text?)。

- [ ] Step 1: output-smoke.mjs：worker 输出含 QUESTION 标记（JSON 负载）-> delegate(mode:wait) 提前返回 hasPendingQuestion=true 且 answer 不含标记；pendingRequest(read) 返回问题；respond 后子线程收到 answer 且 completed；outputSchema 缺字段返回具体 errors、补齐后 ok；thread_read cursor 分页不重复。
- [ ] Step 2: 运行确认 FAIL。
- [ ] Step 3: orchestration.ts：解析 QUESTION 标记；submit_output 校验（失败 errors 入 output_error 可重交）；thread_read 按 (created_at,id) 游标。
- [ ] Step 4: http.ts 三个路由。
- [ ] Step 5: smoke 全绿；提交。

### Task 7: PortableContextHandoff

**Files:**
- Create: src/handoff.ts
- Modify: src/orchestration.ts（POST /v1/threads/<id>/handoff）
- Test: scripts/handoff-smoke.mjs

**Interfaces:**
- Produces: buildHandoff(store, threadId, budgetTokens=16000): HandoffPacket { threadRef; requirement; exchanges; keyResults; files; omitted; tokensEstimated }。

- [ ] Step 1: handoff-smoke.mjs：造 20 条超长消息 -> tokensEstimated<=16000、exchanges 只留最近数对、长行截断到 240 字符、threadRef 形如 quorum-thread://thr_xxx、omitted>0；GET /v1/threads/<id> 仍能取被省略原文。
- [ ] Step 2: 运行确认 FAIL。
- [ ] Step 3: handoff.ts：确定性提取（无模型调用）。
- [ ] Step 4: smoke 全绿；提交。

### Task 8: HTTP MCP 网关 /mcp

**Files:**
- Create: src/mcp-tools.ts
- Modify: src/http.ts（POST /mcp JSON-RPC）
- Test: scripts/mcp-http-smoke.mjs

**Interfaces:**
- Produces: MCP_TOOLS 目录（name/description/inputSchema）；JSON-RPC initialize/ping/tools/list/tools/call；错误码 -32601/-32602/-32000。

- [ ] Step 1: mcp-http-smoke.mjs：initialize 返回 protocolVersion/serverInfo/capabilities；tools/list 含 10 个编排工具 + 旧 6 工具；tools/call orchestrator_capabilities 返回 agents JSON；未授权 401；会话令牌缺 orchestrate 时 delegate_task 返回错误。
- [ ] Step 2: 运行确认 FAIL。
- [ ] Step 3: http.ts /mcp：JSON-RPC 解析，handler 调 Orchestrator/Router；通知返回 202。
- [ ] Step 4: smoke 全绿；提交。

### Task 9: stdio 垫片扩展编排工具

**Files:**
- Modify: src/mcp-shim.ts（TOOLS 增加 10 个编排工具）
- Test: scripts/mcp-shim-smoke.mjs

- [ ] Step 1: mcp-shim-smoke.mjs：spawn dist/mcp-shim.js，stdio initialize + tools/list 断言 >=16 工具；tools/call orchestrator_capabilities 得到 agents JSON。
- [ ] Step 2: 运行确认 FAIL。
- Step 3: mcp-shim.ts 增加编排工具并转发。
- [ ] Step 4: smoke 全绿；提交。

### Task 10: 壳 vibrancy + 设置页 hosts 数据面

**Files:**
- Modify: shell/src/main/window.ts（vibrancy）、web/settings-view.js、web/app.js、web/index.html、src/http.ts（PATCH /v1/config 支持 shell 补丁）
- Test: npm --prefix shell run build；hosts-smoke 回归

- [ ] Step 1: window.ts 加 vibrancy（仅 darwin）。
- [ ] Step 2: 设置页「本机探测」区：终端/Agent 清单 + 默认终端下拉（PATCH /v1/config）。
- [ ] Step 3: shell build 通过；提交。

### Task 11: 文档、回归与 OCR 评审

**Files:** Modify: README.md、docs/DELIVERY.md

- [ ] Step 1: 更新 README/DELIVERY：/mcp 端点、10 个编排工具、会话令牌、worktree 布局、降级策略。
- [ ] Step 2: npm run build && npm run smoke && 全部新 smoke；shell build。
- [ ] Step 3: open-code-review（ocr）评审工作区 diff，修复 P0/P1，记录报告路径。
