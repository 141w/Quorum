# Orca 侧栏反馈修正（第三轮）

日期：2026-12-15

## 反馈与处理

| 反馈 | 处理 |
| :--- | :--- |
| 恢复左侧栏毛玻璃 | 新增 `--quorum-sidebar-bg-glass`（rgba 0.86），`backdropFilter: blur(48px) saturate(220%)`；底栏同样使用玻璃底 |
| 标题被红绿灯遮挡 | `sidebar-brandrow` 左内边距 72px → 104px，标题让开交通灯 |
| 插件市场重复 | 删除顶部导航里的「插件市场」项，只保留底部图标入口（`market-btn`） |
| 底部按钮参考 Orca 图标布局 | 展开态改为 `footer-icons` 图标行：左侧 设置/通知/市场，右侧 项目切换/折叠侧栏；24×24 图标按钮、6px 圆角、通知用角标 |
| 点击本机 Agent 才切项目视图 | 新增 `projectView` 状态：默认渲染原 Agent 列表；点「本机 Agent」行切到「项目 / 工作区」树；再点「项目」或底部文件夹按钮返回原视图 |

## 验证

- `npm run build:web` 通过
- `node scripts/omb-react-smoke.mjs`：154/154（新增 3 条断言）
- `npx astryx doctor --built web/app`：0 warnings / 0 failures
- Electron 截图：默认 Agent 视图、项目视图、切换返回均正常