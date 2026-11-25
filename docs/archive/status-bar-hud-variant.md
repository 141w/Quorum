# 侧边栏 · Agent HUD 风格变体（方案 B）

> 状态：**原型待评审**，未设为默认。触发方式：`index.html?sbv=hud`。
> 参照：`refs/agent-hud-open`（Rust 15.3 万行 + Tauri + React，Apache-2.0）
> ——只借鉴**设计语言与参数口径**，不移植代码。
> 产出：`web/sidebar-hud.js`（新增 331 行）+ `web/status-bar.js`（+18 行变体开关）
> + `web/index.html`（+2 行）。

---

## 1. 从参考项目借了什么（逐条对应，不是凭感觉）

Agent HUD 的 **Simple 模式**（无 notch 的屏幕就走它）是一套可配置的视觉语言，
其配置项与取值范围就是设计规格：

| 参考项 | 参考范围 | 本项目取值 | 说明 |
|---|---|---|---|
| `simpleSize` logo/环直径 | 20-60px | **30px** | 中段；232px 侧栏里再大就挤名字 |
| `ringWidth` 环粗细 | 1-4px | **1.75px** | 中段，细到不抢 logo |
| `glowOutwardOnly` | bool | **开** | 辉光只向外：logo 底下垫一块与背景同色的盘，把内圈辉光挡掉 |
| `breath` 活跃呼吸 | 1-12s | **1.6s**（busy） | 快 = 在干活 |
| `idleBreath` 空闲呼吸 | 1-24s | **6s**（idle） | 慢 = 只是挂着 |
| `amplitude` 呼吸幅度 | 0-1 | **按状态分档** | 见下表 |
| `glowBlur/range` | 0-36 | 渐变半径 66% + inset -10px | 不用 filter:blur，改用 radial-gradient + 只动 opacity/transform |

**最核心的一条是「干活的 agent 动得更快」**：参考项目把呼吸周期分成活跃（1-12s）
与空闲（1-24s）两档。本项目按五态分档，实测呼吸速率确实不同：

```
busy : 1.6s，opacity 采样 0.40 -> 0.93 -> 0.69 -> 0.40（明显起伏）
idle : 6s，  opacity 采样 0.23 -> 0.25 -> 0.25 -> 0.25（几乎持平）
```

## 2. 五态视觉分档（实测值）

| 态 | 环/辉光色 | 辉光 opacity 起->止 | 周期 | 缩放 | 动效性质 |
|---|---|---|---|---|---|
| busy 会诊中 | `--warp-ansi-green` | .40 -> .95 | 1.6s | .90->1.10 | 呼吸 |
| waiting 等你 | `--warp-ansi-yellow` | .28 -> .70 | 3.2s | .95->1.05 | 慢呼吸 |
| failed 失败 | `--warp-error` | .55 -> 1.00 | 2.4s | .97->1.03 | **alert 脉冲**（非呼吸） |
| done 刚完成 | `--warp-green` | 1.00 -> .80 | 2.4s | 一次性 | 亮起后收敛停住 |
| idle 空闲 | `--warp-text-hint` | .10 -> .26 | 6s | .99->1.01 | 极轻慢呼吸 |

**failed 特意不呼吸**：呼吸在视觉语言里等于「在干活」。失败是一个已发生的状态，
用更急、更方硬的 alert 脉冲，避免看着像正在运行。这是从参考项目的
`glowEffect`（breathe/flow/scan/ripple/shimmer/boot）里挑的另一种效果语义。

**done 的辉光下限 .80**：沿用方案 A 修正过的口径——渐隐后不能淡过 idle，
否则「刚完成」比「空闲」更不可见（语义反了）。

## 3. 与方案 A 的关系：数据一份，视觉两条

- 变体开关 `?sbv=hud`，默认仍是评审定稿的方案 A（ring）。
- **数据路径只有一份**：`sidebar-hud.js` 不连 IPC、不读 MOCK，只消费
  `window.__statusBarSource`。两种视觉看到的事实完全一致。
- 方案 A 在 hud 模式下**完全不碰 DOM**（不贴环、不插注意力条），两条路径不会
  同时装饰同一批行。实测默认路径无回归：rowH 仍 27px、`.sb-ring` 8 个、
  `.hud-ring` 0 个、`hud-on` class 不存在。
- 回落规则一致：服务不可用时 hud 变体也**完全撤装饰**，还原 app.js 原样。

## 4. 交互（已验证）

- 点击行 -> 右侧切到该 agent 的原生画面（走 app.js 既有 `selectShellTarget`，
  本文件不改跳转逻辑）。实测：点「DeepSeek Harness 主会话」后
  `groupChatView display:none`、`agentContainerView display:flex`、行高亮正确。
- 来回切换正常。
- 注意力条点击 -> 跳到最紧急那条线程（与方案 A 同逻辑）。
- `prefers-reduced-motion` -> 全部辉光动画停掉。
- 深浅两主题都渲染过；impeccable detector 无 finding。

## 5. 代价（必须知道）

| 项 | 方案 A | 方案 B |
|---|---|---|
| 行高 | 27px | **43px**（8 个 agent 多占约 128px 垂直空间） |
| 侧栏宽度 | 232px 不变 | 232px 不变 |
| 动效元素 | 8 个环 | 8 个环 + 8 层辉光（只动 opacity/transform，GPU 友好） |
| 浅色主题 | 环偏淡 | 辉光在白底上更明显，反而更好读 |
| 信息密度 | 名字 + 右侧 runtime 词 | 名字 + 下方状态词（runtime 词让位给状态词） |

**行高 27->43px 是最大的代价**：8 个 agent 时侧栏多占约 128px，群聊 + 智能体
两组会更容易出现滚动。若 agent 数量继续增长，这是要盯的点。

## 6. 待拍板

1. **选 A 还是 B**（或 B 作为可选主题）。并排对比见
   `.sb-review/compare-ab-dark.png` / `compare-ab-detail.png`。
2. **runtime 词让位**：方案 B 把右侧的 runtime 词（claude/dsh/opencode）换成了
   名字下方的状态词。runtime 信息在 agent 详情页仍有，侧栏不再显示——可接受吗？
3. **右侧容器边框**：现在右侧还有容器 chrome（顶部导航 + 分段按钮 + 历史会话侧栏），
   不是纯粹的原生画面。要不要也让原生画面铺满？那需要动 app.js，超出本步约束。
4. **辉光半径**：当前 inset -10px（约 50px 光晕），8 行连排时相邻辉光会轻微相接。
   参考项目 `glowRange` 可到 36，本项目取的是保守值。要更收敛可调到 -7px。
