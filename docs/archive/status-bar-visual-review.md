# 侧边栏状态条 · 视觉原型评审（路线 A 步骤 5 前置）

> 状态：**原型待评审**。本步只做视觉，**未接 Go 状态服务**，五态与 attention 全部是硬编码 MOCK。
> 对应设计稿：`docs/status-bar-go-design.md` v3 §5.2。
> 产出：`web/status-bar.js`（新增 320 行）+ `web/index.html`（script 区 +2 行）。
> 截图与 diff：`.sb-review/`（未入库，评审用）。

---

## 1. 为什么先做这一步

方案评估的最大风险是「视觉未对实物」——agent-hud 的设计语言是照 README 推的，没在 Quorum 真实侧边栏上验证过。本步把状态环与注意力条**真的渲染到 `#warpSidebar` 上**，用真实 CSS 变量、真实行结构、真实主题切换核对，把视觉决策从推测变成可看的事实。

## 2. 落地方式：装饰器，不是新渲染路径

`app.js` 是封闭 IIFE，`renderShellSidebar()` 每次都 `dom.agentList.innerHTML = ''` 重建整个列表（`app.js:1474`）。因此原型不能"渲染一次"，必须**跟随重建**：

- `MutationObserver(agentList, { childList: true })` —— 只监听直接子节点增删；往行内部贴环不会再次触发，**天然无回环**（已实测：搜索过滤 → 清空 → 8 行全部重新贴环，`pageErrors: []`）。
- `app.js` 主体、`index.html` 现有结构**零改动**；`shell/`、`src/` 未碰。
- 步骤 5 接线时只改 `readSnapshot()` 与 `agentState()` 两个函数（改成读 `live.status`），渲染代码不动。

## 3. 已核对的事实（实测，非推断）

| 项 | 实测结果 |
|---|---|
| 五态覆盖 | busy 1 / waiting 2 / failed 1 / done 2 / idle 2，共 8 行全部装饰 |
| 行高 | 装饰前后均 **27px**，零变化（环用绝对定位） |
| 侧栏宽度 | **232px** 不变；环左缘距行左缘 6.5px，不溢出 |
| 环/图标间隙 | 16px→0.5px（贴死）· **18px→1.5px** · 20px→2.5px |
| 呼吸动画 | `sb-breathe 1.6s`，opacity 0.51↔1.0、scale 0.88↔1.0 实测在跑 |
| done 渐隐 | `sb-done 3s forwards`，终值 opacity 0.456 |
| prefers-reduced-motion | 全部 `animation: none`、`transform: none`；done 静态停在 0.45 |
| 键盘可达 | 注意力条是 `<button>`，focus-visible 出 1px `--warp-accent` 描边；带 `aria-label` |
| 注意力条几何 | 215px 宽（与普通行同宽同左缘）、41.9px 高（两行文案） |
| 点击行为 | 走既有线程行的 `.click()`；MOCK 线程不存在时给可读回落，不报错 |
| 浅色主题 | 已核对，**发现 3 个问题，2 个已修，1 个待拍板**（见 §5） |

## 4. 视觉映射（按设计稿 §5.2）

| 态 | 环色变量 | 深色实测对比 | 文案 | 动效 |
|---|---|---|---|---|
| busy 会诊中 | `--warp-ansi-green` | 7.76:1 | 会诊中 | 呼吸 1.6s |
| waiting 等你 | `--warp-ansi-yellow` | 6.90:1 | 等你 | 静态 |
| failed 失败 | `--warp-ansi-red` | 4.11:1 | 失败 | 静态 |
| done 刚完成 | `--warp-green` | 4.86:1 | 刚完成 | 实心→渐隐 3s |
| idle 空闲 | `--warp-text-hint` | 3.37:1 | （保留 runtime） | 静态 |

**颜色只走环这一个通道**：状态词统一 `--warp-text-sub`（深色 5.87:1 / 浅色 4.95:1，均过 4.5:1），不再给文字上色。这样色盲用户靠文字、正常用户靠环，两条通道不互相干扰。

## 5. 需要用户拍板的视觉决策点

### D1 · 环的尺寸：16 / **18** / 20 px（建议 18）
既有图标位是 15px 硬尺寸（`style.css:749`）。
- 16px：环与图标只隔 0.5px，视觉上"糊"在一起（见 `05-ring16.png`）
- **18px：隔 1.5px，环读得出是独立一圈，又不挤占文字**（`05-ring18.png`）
- 20px：隔 2.5px，更清楚但环开始比图标"重"，8 行连排显得花（`05-ring20.png`）

### D2 · 环的位置：**套在图标外圈**（建议）vs 行首独立小圆点
现方案套在既有 15px 图标位外圈，**不新增列、行高零变化**。
备选是行首另起一个 6px 圆点列——会把文字整体右推 ~14px，232px 侧栏里 agent 名字截断更早（"DeepSeek Harness 主会话"已经在截断边缘）。
**建议保持套圈**：agent-hud 的 logo-in-ring 语义也正是这个。

### D3 · 是否替代现有 busy 徽标：**替代**（建议）
既有 `.item-sub-text.busy` 把"会诊中"染成绿色（`style.css:1668`）。原型**撤掉了这个绿色**（`classList.remove('busy')`），文字转中性灰，颜色交给环。
- 替代：单一颜色通道，不会出现"绿字+绿环"双重强调
- 并存：绿色文字更抢眼，但和环重复，且浅色主题下 `--warp-ansi-green` 只有 3.08:1（文字不达标）
**注意**：这是唯一一处"改了既有视觉"的地方，需要明确认可。

### D4 · idle 是否也画暗环：**画**（建议）vs 只给非 idle 画
- 画（`01-dark-sidebar.png`）：8 行都有一圈，列表节奏统一，"空闲"也是一种状态
- 不画（`06-no-idle-ring.png`）：只有 4 行有环，注意力更聚焦，但图标列参差不齐
对比图已备，**这一条纯审美，请直接看图选**。

### D5 · 注意力条挂载位置：**智能体分组内、列表上方**（建议）vs 滚动区顶部
- 现方案（`01-dark-sidebar.png`）：紧贴 agent 列表，"谁在等你"和"谁"在同一视觉组里，符合设计稿口径
- 备选（`07-attention-top.png`）：置顶到群聊之上，更像全局通知，但和 agent 列表断开关联
**建议现方案**；若将来 attention 里出现非 agent 类条目（如 quorum_error），再考虑置顶。

### D6 · 浅色主题的 failed 环是**洋红**，不是红（必须拍板）
`--warp-ansi-red` 在浅色主题被官方 Light 调色板覆盖为 **`#c30771`（洋红）**（`style.css:158`）。实测浅色下 failed 环 = `rgb(195,7,113)`，见 `09-light-zoom3.png`——**读起来像"品红/警告"，不像"失败"**。
三个选项：
1. **保持 `--warp-ansi-red`**：忠于主题变量，但浅色下语义失真
2. **failed 改用 `--warp-error`（`#bc362a`，两主题同值）**：语义稳定，浅色 5.68:1、深色 4.98:1，都达标 —— **建议这个**
3. 浅色单独覆盖一个红色变量：最准，但要动 `style.css`（本步约束外）

### D7 · 浅色主题 waiting / idle 环对比不足（建议接受）
浅色下 `--warp-ansi-yellow` = 2.83:1、`--warp-text-hint` = 2.61:1，**低于非文本 3:1 门槛**。
但这两个态的文案（"等你" / runtime）都是 4.95:1 达标的中性灰，**信息不依赖环色也能读到**。
- 接受（建议）：环是辅助通道，文字已达标
- 不接受：需为浅色单独提亮/压暗环色 → 要动 `style.css`，超出本步约束

## 6. 本步已自行修掉的 2 个缺陷（无需拍板，报备）

1. **MOCK 药珠在浅色主题是一块黑牌**：既有 `.preview-pill` 是为顶部深色横幅硬编码的（`#2a1f10` 底 / `#ffd98a` 字）。直接放进侧栏，浅色下与白底割裂。已改为 `--warp-text-sub` 字 + 透明底 + `--warp-surface-4` 描边，两主题都融入。
2. **`--border-strong` 没有浅色覆盖**（`style.css:133` 只在 `:root` 定义，浅色块未覆盖），值是 `rgba(228,238,245,.14)` —— 白底上等于隐形。药珠描边改用 `--warp-surface-4`（浅色 `#cfcfcf`）。**这是既有 CSS 的一个坑，其他用到该变量的地方在浅色下同样受影响，建议单独记一笔。**

## 7. 截图索引（`.sb-review/`）

| 文件 | 内容 |
|---|---|
| `01-dark-sidebar.png` | 深色 · 现方案全貌（D4=画环 / D5=组内） |
| `02-dark-full.png` | 深色 · 整窗，看侧栏与主舞台的关系 |
| `03-light-sidebar.png` | 浅色 · 现方案全貌 |
| `04-zoom3-agents.png` | 深色 3× 放大 · 环与图标是否打架 |
| `05-ring16/18/20.png` | **D1** 三档尺寸对比 |
| `06-no-idle-ring.png` | **D4** idle 不画环 |
| `07-attention-top.png` | **D5** 注意力条置顶 |
| `08-reduced-motion.png` | reduced-motion 静态版 |
| `09-light-zoom3.png` | 浅色 3× · **D6 洋红 failed** / D7 对比 |
| `10-focus-visible.png` | 键盘聚焦描边 |
| `prototype.diff` | 完整 diff（338 行） |

## 8. 复现方式

```bash
cd web && python3 -m http.server 49920 --bind 127.0.0.1
# 浏览器打开 http://127.0.0.1:49920/index.html
# 控制台读 window.__statusBar 看五态计数；改 REVIEW_SWITCHES 对比方案
```

浏览器 mock 模式即可评审（本步不需要 Electron 壳、不需要 Go 服务）。
壳模式的 agent 名字（`Quorum` / `DSH 主会话（求助方）` 等）也已在 MOCK 表里覆盖。

## 9. 本步明确没做

- 不接 Go 服务、不发任何网络请求（`readSnapshot()` 返回硬编码常量）
- 不碰 `shell/`、不碰 hub `src/`、不改 `app.js`
- 不改 `style.css`（D6/D7 若要改色，需另开一步）
- 未并入 `publishShellState()` 的 `__shellState` 投影（步骤 5 再做；现另挂 `window.__statusBar` 供评审）
- 未做 hub offline 回落（设计稿 §5.2 的"权威规则"）——那要真实服务在线状态才有意义
