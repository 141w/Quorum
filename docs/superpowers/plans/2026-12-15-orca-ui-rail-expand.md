# rail 态展开按钮（第五轮）

日期：2026-12-15

## 反馈与处理

- 折叠侧栏后没有取消折叠的入口 → rail 态底栏**去掉通知按钮**，改为「展开侧边栏」按钮（`rail-expand-btn`，`ViewColumnsIcon`）。
- `App` 新增 `onExpandRail`：点击把宽度恢复到 280px 并写入 `quorum.omb.sidebarWidth`，与 ⌘B 行为一致。
- rail 底栏改为竖向图标列（`footrow-rail` 32×32），三个图标不再被 64px 宽度压扁。

## 验证

- `npm run build:web` 通过
- `node scripts/omb-react-smoke.mjs`：**156/156**
- `npx astryx doctor --built web/app`：0 warnings / 0 failures
- Electron 实测：rail 宽度 64、`expand=true`、`bell=false`；点击展开按钮后宽度 280