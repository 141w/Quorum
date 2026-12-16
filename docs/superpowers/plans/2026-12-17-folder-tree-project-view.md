# 项目视图文件夹层级树 + 顶部项目行合并

日期：2026-12-17

## 参考 Orca 的设计理念

- Orca `docs/STYLEGUIDE.md`：quiet、monochrome；分组不画框。
- Orca `docs/site/content/docs/model/worktrees.mdx` + `first-session.mdx`：Orca is worktree-native —— 组织的层级是 **Project（仓库/目录）→ worktree → agent 会话**；核心动线 add → worktree → agent。
- Orca hero 截图：Projects 展开为多层 worktree 卡片，每张下面挂若干 agent 行（opus-5.5 / gpt-6-astra / grok-4.7 等）。

## 本轮改动

- 顶部「项目」行合并：加入成员数 + 三个动作（新建会话 / 新建 Agent / 刷新）到右侧；删除重复的「项目 N」section 标题行。
- 项目视图改为**文件夹层级树**：按 cwd 拆路径，`Applications / Quorum.app / Contents / Resources / hub` 单链压成一行，展开后挂该目录的 Agent 会话（状态点、名字、runtime、时间、状态、眼睛）。
- 「工作区」分组标题改名为「文件夹」；深度缩进用 data-depth CSS。
- 顶部按钮与动作加 stopPropagation，避免点动作时误触发视图切换。

## 验证

- `npm run build:web` 通过；`astryx doctor` 0 失败；`npm run verify` rc=0
- `omb-react-smoke` 166/166
- Electron 截图：顶部项目行显示 2 + 三个图标；文件夹树一行路径 + 2 个 Agent；点工作区仍打开 `hub · 2 个 Agent` 消息视图