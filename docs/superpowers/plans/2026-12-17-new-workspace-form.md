# 新建工作区表单（Orca 风）

日期：2026-12-17

## 背景

上一版新建工作区用的是 `window.prompt` 只收一个名字，目录和参与 Agent 都拿不到。Orca 的 New Workspace 是一个对话框：Project（目录）+ 名称 + agent 选择。

## 本次实现

### 目录选择能力

- `shell/src/main/ipc.ts`：新增 `shell:pickDirectory`，用 `dialog.showOpenDialog({ properties: ['openDirectory','createDirectory'] })`。
- `shell/src/preload/index.ts`：暴露 `pickDirectory({ defaultPath, title })`。

### 表单（`web/app/NewWorkspaceDialog.jsx`）

- Astryx `Dialog`（`purpose="form"`，防止误点背景丢输入）。
- 三个区块：
  1. **工作目录**：显示当前路径 + 「浏览…」按钮，未选时占位「尚未选择目录」；目录已存在工作区时给提示。
  2. **名称**：留空时用目录名作占位/回退。
  3. **参与的 Agent**：多选列表（勾选框 + 名称 + runtime），顶部显示「已选 N / M」。
- 底部：取消 / 创建工作区（提交中禁用）。
- 替换了 `App` 里的 `window.prompt` 流程；创建成功后 toast + 刷新侧栏工作区列表。

## 验证

- `omb-react-smoke` 169/169（新增表单断言）、`astryx doctor` 0 失败、`npm run verify` rc=0。
- 真实 profile 渲染：对话框正确显示目录行（含浏览按钮）、名称输入、2 个 Agent 多选（已选 2/2）、取消/创建按钮；`window.shell.pickDirectory` 为 function。