# Agent 原生会话接力设计稿（待审阅）

日期：2026-12-17
状态：**仅设计，不修改代码、不提交**

## 1. 目标

用户要的不是跳回 Quorum 内部的 thread view，而是：

> 从工作区会话里的某个 Agent 入口，把当前 Hub 线程交给对应 Agent 的原生 CLI 会话继续。
> 典型形态是：在 Claude Code 中执行 `claude --resume <sessionId>`，并在工作区目录下恢复同一上下文。

下文把这件事称为 **原生会话接力 / native session handoff**。

## 2. 当前事实（代码现状）

### 2.1 工作区线程已有 workspaceId，但普通 ask 没有 sessionId

- `Thread` 已有 `sessionId?: string` 与 `workspaceId?: string`。
- 工作区会话 `POST /v1/workspaces/:id/messages` 会创建带 `workspaceId` 的 Hub thread。
- 但是当前工作区线程的 `session_id` 实际是 `null`：

```json
[
  {
    "id": "thr_08b446610001",
    "workspace_id": "ws_4894bd980001",
    "session_id": null,
    "status": "completed"
  }
]
```

原因：`orchestration.ts` 的委派续接路径会解析 Claude JSON 输出里的 `session_id` 并写回 child thread；但 `router.ask` 的普通会诊路径没有这一步。

### 2.2 当前“查看 Agent”只打开 Agent，不打开“此会话”

当前链路：

```js
viewWorkspaceAgent(agent)
  -> setWorkspacePane(null)
  -> selectAgent(agent)
  -> openNative(agent)
```

`openNative(agent)` 只知道 Agent，不知道：

- 哪个 workspace
- 哪条 thread
- 哪个 sessionId
- 应该 resume 还是普通打开

所以它打开的是“Agent 原生视图”，不是“这条会话”。

### 2.3 DesktopPane 不是内嵌终端

`openTerminalPane(terminalId, null)` 当前做的是：

- 找到本机终端 App
- 激活它
- 把它当成独立 NSWindow 贴合到 Quorum 主区域

它不会：

- 自动执行 `claude --resume ...`
- 自动 `cd <workspace.cwd>`
- 自动新建 tab
- 捕获终端输出

### 2.4 能力声明不完整

`agent-catalog.ts` 中：

- `claude`：`sessionResume: true`
- `codex`：`sessionResume: true`
- `dsh`：`sessionResume: true`
- 其他 runtime 未声明

但实际 session id 解析主要是 `parse: 'claude-json'`。因此第一版应以 **Claude 最确定**，其他 runtime 需要各自补解析与命令格式。

### 2.5 Headless 会诊与原生会话权限不同

当前 Claude 会诊命令使用：

```bash
claude -p \
  --output-format json \
  --strict-mcp-config \
  --disallowedTools Edit,Write,NotebookEdit,Bash,WebFetch,WebSearch,Task,ToolSearch
```

这是受限只读实例。原生 Claude Code 默认通常是完整工具权限。resume transcript 能恢复，但工具权限、MCP、环境、预算约束不一定自动一致。

## 3. 目标交互

### 3.1 入口

建议不要把原“查看 Agent”直接改掉，而是拆成两个动作：

1. **查看 Agent**：保持当前语义，打开 Agent 原生视图 / 详情。
2. **在 Agent 中继续此会话**：新增动作，只在有明确 thread 上下文时出现。

入口优先级：

- 最佳：放在某条工作区线程 header / 最后一条消息的 Agent 标签上，天然携带 `threadId`。
- 次优：工作区标题栏 Agent 菜单里显示，但要选择“最近一条该 Agent 参与的线程”。
- 不建议：项目侧栏 Agent 行直接触发，因为它没有当前会话上下文。

### 3.2 点击后流程

```text
用户在某条工作区会话中点“在 Agent 中继续此会话”
  -> 前端拿到 workspaceId + threadId + agentId
  -> Shell 向 Hub 查询该 thread 的 resume descriptor
  -> Hub 校验：workspaceId 匹配、Agent 在 workspace.agentIds、runtime 支持 resume、sessionId 存在
  -> Hub 返回服务端生成的 resume descriptor
  -> Shell 打开/激活目标终端 App，优先新建 tab
  -> 输入 cd <cwd> && <resume command>
  -> 前端把 thread 标记为“原生会话已接管”
```

关键原则：**命令只能由服务端生成**。renderer 不允许传任意 shell 字符串给 shell 执行。

## 4. 数据与接口设计

### 4.1 Thread 需要保存最新 sessionId

在 `router.ask` / `finishConsult` 中补：

- 如果 `target.wake.parse === 'claude-json'` 且 `res.rawStdout` 有值，调用 `extractClaudeSessionId`
- 用 `store.updateThread(thread.id, { sessionId })` 写回
- 多轮后以 **最新 sessionId** 为准

这样工作区线程才会具备 resume 的钥匙。

### 4.2 Resume Descriptor

建议新增 thread 级接口：

```http
GET /v1/threads/:id/resume
```

返回：

```json
{
  "supported": true,
  "reason": "",
  "agentId": "claude",
  "runtime": "claude",
  "workspaceId": "ws_4894bd980001",
  "cwd": "/Applications/Quorum.app/Contents/Resources/hub",
  "sessionId": "session_xxx",
  "command": "claude --resume session_xxx",
  "newTab": true,
  "warnings": [
    "进入原生会话后将不受 Quorum 的工具限制与预算约束"
  ]
}
```

不支持时：

```json
{
  "supported": false,
  "reason": "thread 没有 sessionId"
}
```

`command` 必须由 Hub 根据 Agent catalog / wake spec / workspace cwd 生成，不应由 renderer 拼接。

### 4.3 Shell IPC

新增两层：

1. **查询 descriptor**

   - Hub client: `getThreadResumeDescriptor(threadId)`
   - IPC: `shell:threadResume`
   - preload: `threadResume(threadId)`

2. **打开原生会话**

   - IPC: `shell:openAgentSession`
   - preload: `openAgentSession({threadId, terminalId?, newTab?})`
   - shell 内部先取 descriptor，再调用终端 adapter

renderer 不直接传 command / sessionId 给执行层。

## 5. 三种实现路径

### 路径 A：拷贝命令 / 打开终端并提示（最小版）

流程：

- Hub 返回 resume descriptor
- UI 显示确认框：命令 + cwd + 警告
- Shell 打开终端 pane
- 命令复制到剪贴板，用户手动粘贴回车

优点：风险最低，不依赖终端自动化。
缺点：不是一键恢复。

### 路径 B：终端 App 适配器自动输入（目标版）

按终端分别实现：

- iTerm2
- Terminal.app
- Warp
- Ghostty
- Wave

统一行为：

- 优先新建 tab，不复用当前 tab
- 输入 `cd <cwd> && claude --resume <sessionId>`
- 回车执行
- 需要辅助功能权限
- 执行前显示确认

优点：真正一键进入原生会话。
缺点：对 macOS 权限、终端版本、窗口状态敏感。

### 路径 C：Quorum 内嵌 PTY（长期版）

Shell 自己 spawn PTY：

```bash
cd <cwd> && claude --resume <sessionId>
```

优点：可控、可捕获输出、可做双向同步。
缺点：要新建终端面板系统，生命周期复杂，工作量最大。

建议顺序：A -> B -> C。第一版不要直接承诺 C。

## 6. 同步模型

### 简单交接

- Hub thread 在 handoff 点冻结
- 原生 Agent 后续消息不回写 Hub
- UI 显示“原生会话已接管”
- 工作区 composer 可以显示“此会话已移交，继续请在 Agent 中操作”

这是最现实的 MVP。

### 完整同步

需要以下之一：

- 原生 Agent 通过 MCP/CLI 调用 `reply(threadId, text)` 写回 Hub
- Shell 捕获 PTY 输出并入库
- 用户手动把结果贴回工作区

外部终端方案无法稳定捕获输出，所以完整同步最终会回到路径 C。

## 7. 局限与风险

1. **当前没有 sessionId**：必须先修普通 ask 的 session id 持久化。
2. **不是所有 Agent 支持**：第一版只对 Claude 开放最稳。
3. **headless 与 interactive 配置漂移**：resume 后工具权限可能扩大，预算/只读限制失效。
4. **原生终端不是内嵌**：需要 AppleScript / Accessibility，且不同终端行为不同。
5. **窗口/tab 竞态**：可能打开到错误 tab；必须优先新建 tab。
6. **sessionId 会变化**：多轮后必须保存最新 id，否则 resume 丢上下文。
7. **分叉风险**：原生回复默认不会出现在 Hub thread。
8. **cwd 风险**：workspace cwd 可能被删除或不可访问，执行前要校验。
9. **manual / dispatchable=false Agent**：无法自动接力，按钮应禁用并说明原因。
10. **安全边界**：renderer 不得传任意命令；所有命令由 Hub 依据 catalog 生成。

## 8. 建议实现清单（供审阅后执行）

- [ ] `src/router.ts`：普通 ask 提取并持久化 Claude `sessionId`
- [ ] `src/http.ts`：`GET /v1/threads/:id/resume`
- [ ] `shell/src/main/hub-client.ts`：`getThreadResumeDescriptor`
- [ ] `shell/src/main/ipc.ts`：`shell:threadResume`、`shell:openAgentSession`
- [ ] `shell/src/preload/index.ts`：暴露 `threadResume`、`openAgentSession`
- [ ] `shell/src/main/desktop-pane.ts` 或新 adapter 模块：终端新建 tab + 输入命令
- [ ] `web/omb-data.js`：`openAgentSession`
- [ ] `web/app/ChatView.jsx`：新增“在 Agent 中继续此会话”按钮
- [ ] `web/app/App.jsx`：处理 handoff 状态与线程刷新
- [ ] `scripts/omb-react-smoke.mjs`：新增 resume descriptor / UI 断言
- [ ] 真实手工测试：Claude thread -> 原生终端 -> 输入问题 -> 确认上下文连续

## 9. 验收标准

- 有 sessionId 的 Claude thread 显示“在 Agent 中继续此会话”。
- 无 sessionId / 不支持 runtime / manual Agent，按钮禁用并显示原因。
- 点击后在新终端 tab 中进入 workspace cwd，并执行 resume 命令。
- renderer 无法传入任意命令字符串。
- 执行前有权限/工具范围提示。
- Hub thread 被标记为原生会话已接管，不再假装同步原生回复。
- `build:web`、`omb-react-smoke`、`astryx doctor`、`npm run verify` 全绿。
- 真机验证：在原生 Claude Code 中继续提问，它能引用 Hub 线程里的上一轮内容。

## 10. 待你拍板的问题

1. 是否接受 MVP 为“打开终端 + 复制命令，用户回车”？还是第一版就做自动输入？
2. `查看 Agent` 是否保持原语义，另加一个独立的“在 Agent 中继续此会话”按钮？建议保持原语义。
3. resume 时是否保留 headless 的 `--strict-mcp-config` 与 `--disallowedTools`？这会影响可用工具。
4. 原生接管后，工作区 composer 是禁用、隐藏，还是允许发起新的 Hub 线程？
5. 第一版是否只支持 Claude，其他 runtime 全部置灰？建议是。
