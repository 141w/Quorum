# 工作区（workspace）模型：给项目视图一个真实卡片层

日期：2026-12-17

## 背景

之前项目视图的「工作区卡片」是拿 runtime 凑出来的，1 张卡 = 1 个 Agent，视觉上等于给 Agent 行套了个框。
Orca 的卡片层是 **git worktree**（任务级磁盘副本 + 分支 + 一组 agent），Quorum 没有这个概念。

## 本次实现（方案 2：给 Quorum 加工作区概念）

### 后端

- `src/types.ts`：新增 `Workspace { id, name, cwd, agentIds, createdAt, updatedAt }`。
- `src/store.ts`：新增 `workspaces` 表（含 `idx_workspaces_cwd` 索引）与 `listWorkspaces / getWorkspace / insertWorkspace / updateWorkspace / deleteWorkspace`。
- `src/http.ts`：新增 `GET/POST /v1/workspaces`、`PATCH/DELETE /v1/workspaces/:id`（read/write cap 校验，name 必填）。

### 桌面端

- `hub-client`：`Snapshot.workspaces` + `listWorkspaces / createWorkspace / updateWorkspace / deleteWorkspace`。
- `ipc.ts` + `preload`：暴露 `shell.workspaces / createWorkspace / updateWorkspace / deleteWorkspace`。
- `web/omb-data.js`：`loadWorkspaces()`（挂在第二个 IIFE 的 `d` 上，注意作用域）。

### 前端

- `App` 每 5 秒拉一次工作区列表，传给 `Sidebar`。
- `WorkspaceTree` 卡片层改为**真实 workspace**：按 `cwd` 匹配；未被任何 workspace 覆盖的 Agent 才按 runtime 回退，并打上「未建工作区」标签。
- 没有 Agent 的 workspace 也会显示（Orca 里空 worktree 同样在列表里）。
- 项目视图下顶部「+」按钮改为「新建工作区」。

## 验证

- 后端 API 实测（临时 home）：GET/POST/PATCH/DELETE 全部 200/201。
- 真实 profile 渲染：`hub 工作区 | 2 个 Agent`、`Quorum 源码 | 0 个 Agent` 两张卡片正常出现。
- `omb-react-smoke` 168/168、`astryx doctor` 0 失败、`npm run verify` rc=0。