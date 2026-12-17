# 工作区会话真实链路

日期：2026-12-17

## 背景

工作区消息之前是本地回显 + toast「后端暂无工作区频道」。本次把工作区会话接到真实的 Hub 线程与 Agent。

## 实现

- `Thread` 新增 `workspaceId`；`threads` 表幂等加 `workspace_id` 列，`insertThread/updateThread` 持久化，`rowToThread` 读回。
- `AskInput` 新增 `workspaceId`；`router.ask` 新建线程时写入。
- Hub 新增：
  - `GET /v1/workspaces/:id/messages`：取 `workspace_id` 匹配线程。
  - `POST /v1/workspaces/:id/messages`：从工作区成员里选可派发 Agent（可用 `to` 指定），调用 `router.ask` 发起真实会话。
- Hub client / IPC / preload：`workspaceThreads`、`postWorkspaceMessage`。
- 前端 `WorkspaceTree` 打开工作区时把 `{workspace:{id,name,cwd,agentIds}}` 带进 pane；App 每 3 秒拉工作区线程，把线程消息渲染成 bubble；composer 调真实接口，回答随轮询出现。
- 删除本地回显与「仅本地显示」toast。

## 验证

- `omb-react-smoke` 170/170、`astryx doctor` 0 失败、`npm run verify` rc=0。
- 旧的「本地发送」断言改成「服务端线程 + 真实发送」。