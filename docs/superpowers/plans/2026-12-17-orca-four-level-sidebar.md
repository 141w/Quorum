# 项目视图对齐 Orca 四层结构

日期：2026-12-17

## 我上一版错在哪

上一版只把 Agent 行套上文件夹缩进，层级仍然是「文件夹 → Agent」，并没有 Orca 中间那层**工作区卡片**。放大 Orca hero 侧栏后可见真实结构是四层：

1. `Projects` 分组标题（右侧 3 个图标）
2. **项目**：`acme-web` / `acme-internal`，带地球或文件夹图标
3. **工作区卡片**：圆角 hairline 边框，标题 + `feature/...` 分支行，内部再列 agent
4. **Agent 行**：状态点 + 任务名 + 模型名（opus-5.5 / gpt-6-astra）+ 时间（49m / 3h / now）

## 本次实现

- `WorkspaceTree` 改为四层：项目（按 cwd）→ 工作区卡片（按 runtime 聚合，Quorum 无 git worktree，用运行时代表同一目录下的一个工作区）→ Agent 行。
- 卡片：圆角 10px + hairline 边框 + 微底色，标题行（状态点 + 名称 + N 个 Agent）、路径行（cwd）、Agent 列表。
- Agent 行精简为：状态点 + 名称 + 右侧「N 秒前」+ 眼睛（吸附）。
- 项目行用地球图标（Orca 同款位置），带折叠箭头与数量。

## 验证

- `npm run build:web` 通过；`astryx doctor` 0 失败；`npm run verify` rc=0
- `omb-react-smoke` 167/167（新增四层结构断言）
- 截图：`hub` → `deepseek` / `claude` 两张卡片，各含 1 个 Agent 行