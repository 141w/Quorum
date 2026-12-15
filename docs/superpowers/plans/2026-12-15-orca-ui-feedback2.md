# 侧栏第四轮修正：玻璃质感、点击区、分组动作

日期：2026-12-15

## 反馈与处理

| 反馈 | 处理 |
| :--- | :--- |
| 毛玻璃太不明显 | `--quorum-sidebar-bg-glass` 透明度 0.86 → **0.58 / 0.55**，blur 48px → **30px**；`body` 背景改透明，桌面蓝/绿光晕透出侧栏 |
| 本机 Agent 悬停无提示 | 标题改为 `sidebar-section-title-btn` 按钮，带 `title` 提示；hover 有背景高亮 |
| 点击区域太大 | 只有「图标 + 标题 + 数量」这一块可点，右侧空白不再触发切换 |
| 右侧缺新建等功能 | 分组头右侧新增三个动作（参考 Orca 的 project header actions）：**新建会话**、**新建 Agent**、**刷新 Agent 列表**；默认 0.35 透明度，hover/focus 升到 1 |

## 验证

- `npm run build:web` 通过
- `node scripts/omb-react-smoke.mjs`：**155/155**
- `npx astryx doctor --built web/app`：0 warnings / 0 failures
- Electron 截图确认玻璃透出桌面、分组动作按钮可见、点击区收窄