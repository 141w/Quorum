# 侧边栏 · Simple 模式（方案 C）

> 状态：**原型待评审**，未设为默认。触发方式：`index.html?sbc=simple`。
> 需求来源：用户 2026-11-16——「左侧只保留参考项目的 Simple 模式，宽度一致，点击可跳转，
> 悬停可查看配额，最小化后保留模式，右侧展示原生 Agent 页面不做任何渲染，
> 左上角做品牌 logo，点击可跳转至群聊页面。」
> 参照：`refs/agent-hud-open`（Apache-2.0），只借设计语言与参数口径。
> 产出：`web/sidebar-simple.js`（新增 391 行）+ `web/status-bar.js`（变体门 +18 行）
> + `web/index.html`（+2 行）。

---

## 1. 交付清单与实测

| 需求 | 实现 | 实测 |
|---|---|---|
| 只保留 Simple 模式 | 搜索行 / 群聊组 / 智能体表头 / 底部设置全部 CSS 隐藏 | 四处 `display:none` |
| 宽度一致 | 侧栏 232px → **64px** 固定，min-width 同值 | `sidebarW: 64` |
| 点击可跳转 | 点被隐藏的既有 agent 行，复用 `selectShellTarget` | 点击后 `agentContainerView: flex`、`groupChatView: none`、行高亮正确 |
| 悬停可查看详情 | 环右侧弹出 232px 详情面板 | 面板含状态/runtime/role/wake/进行中/等你/最近线程/最近活跃；`left:69` 不溢出视口 |
| 最小化后保留模式 | ⌘B 从「整条藏掉」改成「收成 44px 环列」，品牌标与底栏收起、环列保留 | 64 → 44px，`rings: 8` 仍在；再点还原 64px |
| 右侧纯原生画面 | 本文件不碰右侧任何 DOM | 右侧仍是 app.js 的容器视图，未加任何元素 |
| 左上角品牌标 | `assets/quorum-logo.svg` + QUORUM 字标，点击回群聊 | 点击后 `groupChatView: flex`、`agentContainerView: none` |

**呼吸速率分档**（借参考项目 breath 1-12s / idleBreath 1-24s）：
busy 1.6s、waiting 3.2s、failed 2.4s、done 2.4s、idle 6s，实测 `animationDuration` 全部命中。

## 2. 借自参考项目的两样东西

### 2.1 环 + 只向外辉光（glowOutwardOnly）
四层结构：`sg`（径向渐变辉光）→ `sd`（与背景同色的挡光盘）→ `sr`（细环）→ logo。
挡光盘把漫过 logo 的内圈辉光挡掉，logo 始终干净——这是参考项目的真实做法。

### 2.2 头顶/角上符号（BotSign 语义）
源码里 `BotSign = exclamation | question | lines | cross | hourglass | ellipsis | z`，
`BotPhase = idle | working | asking | done | opened`，与 Quorum 五态对应：

| Quorum | 符号 | 参考语义 |
|---|---|---|
| waiting 等你 | `?` | `asking` → `permission` |
| failed 失败 | `×` | `badge: failed` → `cross` |
| done 刚完成 | `✓`（2.4s 后淡出） | `done` |
| busy 会诊中 | 无（呼吸即信号） | `working` → `plain` |
| idle 空闲 | 无，最暗 | `idle` |

**符号最终做成右上角 12px 徽章**，不是头顶：行距只有 8px，头顶符号必然和上一行的环
打架（实测 `overlapWithPrevRow: true`）。徽章斜出环外，零垂直占用。

## 3. 选中态怎么表达的
环色**只属于状态**，不参与选中表达（否则「选中的失败 agent」会同时红两次）。
选中用挡光盘明度：默认透明 → hover `surface-1` → 选中 `surface-2` + 环加粗到 2px。
实测选中态挡光盘 `rgb(39,42,45)` = `--warp-surface-2`。

## 4. 顺手修掉的既有缺陷

**`web/assets/quorum-logo.svg` 自创建起就是坏的**：SVG 注释里写了 `--warp-accent`
和 `--warp-ansi-green`，而 XML 规范禁止注释中出现 `--`，整个文件被判非法，
浏览器解码失败（`naturalWidth: 0`）——之前该 logo 从未在 UI 里被引用，所以没暴露。
已改为 `warp-accent` / `warp-ansi-green`，XML 校验通过，解码出 150x150。

## 5. 三个变体的关系

数据路径只有一份（`window.__statusBarSource`），三个方案共用，可同屏对比：

| 变体 | 触发 | 侧栏宽 | 行高 |
|---|---|---|---|
| A · ring（评审定稿，默认） | 无参数 | 232px | 27px |
| B · hud | `?sbv=hud` | 232px | 43px |
| C · simple | `?sbc=simple` | **64px** | 40px（环） |

非 ring 时 `status-bar.js` 只取数与投影，不碰 DOM。实测三变体互不串扰：
默认路径 `rings:8 / simpleRings:0 / hudRings:0`，hud 路径 `hudRings:8 / simpleRings:0`，
simple 路径 `sr:8`。

## 6. 待拍板

1. **方案 C 是否取代 A/B 成为默认**？它和参考项目形态一致，但代价是侧栏不再显示
   群聊列表、线程列表和 agent 名字——进群聊只能靠左上角品牌标。
2. **环列放几个**：现在 8 个 agent 全塞进 64px。参考项目 Simple 模式是 5 个左右。
   agent 增多后要限定只显示「活跃的」（busy/waiting/failed/done），idle 收进溢出菜单？
3. **「悬停查看配额」按现状降级为「悬停查看状态」**：Quorum 今天没有配额数据
   （设计稿 §9 列为二期）。面板里已有进行中线程数/等你/最近线程/最近活跃四项。
   要不要把空配额位先占上，还是等二期？
4. **最小化宽度 44px 够不够**：品牌标会收起，只剩环。参考项目最小化后 logo 仍在。

---

## 7. 方案 C2：规格对齐源码（2026-11-16 修订）

用户指出「为什么不能 1:1 复刻，从源码中找」后，通读 `refs/agent-hud-open/src/packages/hud/src/`
的真实渲染代码，发现 C1 有两处是从错误的地方搬来的。C2 逐条对齐源码：

### 7.1 C1 的两个错误

| C1 做法 | 源码事实 |
|---|---|
| 环外呼吸辉光 + 挡光盘（glowOutwardOnly） | **Simple 模式没有辉光**。`HUDGlow` 只在 `NotchSurface.tsx` 出现，辉光是 notch 模式（刘海）的特征。Simple 的 dock 是 `background: fill; border: 0; boxShadow: inset 0 0 0 1px outline` |
| 头顶 `?` / `×` / `✓` 符号 | 那些是 `BotSign`，属于 **bot 头顶**，不是 Simple 模式的标记。Simple 模式的等待标记是 `AgentMark.tsx` 里一个 **8px 橙点**：`#e9a16d`，`right:-2 bottom:-2`，`boxShadow: 0 0 0 2px <背景色>`，只在 `vendor.waiting > 0` 时画 |

### 7.2 C2 对齐的源码规格（全部实测命中）

| 项 | 源码 | C2 实测 |
|---|---|---|
| 环直径 | `simpleSize: 22` | mark 22×22 |
| 环线宽 | `ringWidth: 1.5` | stroke-width 1.5px |
| mark 间距 | `round(size*gapScale)` = round(22*0.45) | gap 10 |
| logo 直径 | `simpleLogoSize` = round(size*0.55) | 12px，居中，落在 hole(12.1) 内 |
| track 色 | `markTrack(false)` = `#ffffff1f` | rgba(255,255,255,0.12) |
| track linecap | `isWholeRing ? "butt" : "round"` | butt |
| 彩色弧 linecap | 写死 `"round"` | round |
| 环 SVG | `viewBox 0 0 size size`，`overflow: visible` | `0 0 22 22`，overflow visible |
| 等待点 | 8px `#e9a16d` + 2px 背景描边 | 8px rgb(233,161,109) + 2px rgb(29,32,34) |
| level 色 | `LEVEL_FILL.dark` | busy/done `#3ddc84`、waiting `#ffd23f`、failed `#ff453a`、idle `#8e8e93` |
| 数值补间 | `HUD_METRICS.duration` 0.4s + `ease [0.2,0.8,0.2,1]` | CSS `transition: stroke .4s cubic-bezier(.2,.8,.2,1)` |
| hover 延迟 | `hoverDelayMs: 400` | 400ms |
| 入场 | `entryDistance: 5` + duration 0.4 | translateY(5px) + 0.4s |

### 7.3 仍然不能 1:1 的三处（数据/素材/品牌，非实现难度）

1. **配额环 → 整环**：源码环是分段配额环（`simpleStyle: "segments"`，`SPANS` 定义 2/3/4 项的角度，
   每段画 track 全段 + `percent` 比例的彩色弧，`percent > 0.3` 才画）。Quorum 没有配额数据
   （设计稿 §9 列为二期），C2 画 1 段整环、percent 取 100。
2. **活的 bot → 静态 SVG**：`BotMark` 是 canvas 程序化动画（`BotActor` + `paintMark`），
   加 35 个厂商 PNG 素材，Claude 还专用一套精灵表（`clawd-sprites.json`，clip 名如 "Excited"）。
   1:1 需要引入这些素材（LobeIcons 许可证，见 `assets/THIRD_PARTY_NOTICES.txt`）+ 几百行动画状态机。
3. **Apple 色板 → Quorum 色板**：源码用 `#f5f5f7`/`#98989d`/`#3ddc84` 等 Apple 系统色，
   Quorum 侧栏是 Warp Adeberry。C2 的**环色用了源码的 level 色**（1:1），但 dock 表面仍用
   Quorum 的 `--warp-*`——换整套色板是品牌决策，该由用户定。

### 7.4 参考项目的呼吸参数（仅 notch 模式，备二期）

`glow-breath.ts` / `glow-motion.ts`：
- `breathFrames(amplitude)` = `[{opacity:1},{opacity:1-depth}]`，depth = clamp(amplitude,0,1)
- `breathTiming(period)` = `{duration: max(0.5,period)*500, direction:'alternate', iterations:Infinity, easing:'ease-in-out'}`
- 默认 `breathSeconds: 3` / `idleBreathSeconds: 7` / `breathAmplitude: 0.6` → 半周期 1500ms，opacity 1→0.4
- 关键优化：`glowMotion('blur','breathe')` 返回 `{pulse:true, framesPerSecond:0}`——
  **整层只做 opacity 动画交给 Core Animation 合成器，shader 只画一帧静止画面**，零每帧 GPU 开销。
  无 GPU 时 `framesPerSecond: 0`，只剩 pulse。

---

## 8. 方案 C3：三个「不能 1:1」的源码答案（2026-11-16）

用户指出「答案就在源码里」后回头重读，三个都有明确答案，C3 全部实现：

### 8.1 ① 配额环 → 分段几何照抄，段数用真实字段

`arcs.ts` 的分段几何完整实现（此前只画了整环）：
- `SPANS`：2/3/4 项的角度表（首段在正上方，其余顺时针）
- `inset = ((gap + width) / 2 / radius) * (180/PI)`——段与段之间留出的圆头间隙
- `usageArcs('segments', n, spec)`：n=1 → 整环；n≥2 → 按 SPANS 切段
- 每段仍画两层：track 全段（`isWholeRing ? butt : round`）+ 彩色弧（`percent > 0.3` 才画，round）

**段数用 Quorum 真实的 `open_threads`**（clamp 到 `MAX_USAGE_ITEMS = 4`）。
Quorum 没有「消耗百分比」，故每段 `percent = 100` 画满——语义重映射为「该段代表的那件事存在」。
几何与绘制规则 1:1，数据是真实的。

实测：段数 1/2/3/4 全部正确；n=1 时 track linecap = `butt`（整环），n≥2 时 = `round`；
彩色弧一律 `round`；track 色 `rgba(255,255,255,0.12)` = `#ffffff1f`。

### 8.2 ② bot 动画 → 抄 `HUDArtwork` 的三路渲染，素材用 Quorum 自己的

`HUDArtwork.tsx` 的三路逻辑完整实现：
1. **有 tint** → `maskImage: url(...)` 把图当蒙版，`background` 铺 tint 色
   （**该技巧对 SVG 同样有效**，这是关键）
2. **无 tint** → 直接 `<img>`，`objectFit: contain`
3. **无素材** → 通用图标（源码用 lucide `Terminal`，`size*0.75` / `strokeWidth 1.6`）

**素材边界（查过许可证）**：
- `assets/` 里 22 个原厂 PNG 是各厂商商标图（`README.md`："unchanged copies from
  agent-hud-native-open"），**不搬进 Quorum 仓库**
- LobeHub 那 8 个是 MIT（`LobeIcons-LICENSE.txt`），可用——但 Quorum 不需要
- Quorum 用**自己的** `web/assets/*.svg`（claude.svg / terminal.svg / agentmode.svg），
  app.js 早已按 agent 选好放在行里，这里只做渲染处理

tint 取值：源码 template 类用主题前景色（dark `#ffffff` / light `#1d1d1f`），
ChatGPT 用固定品牌色 `#10a37f`。C3 改成用**状态色**——让 logo 本身也承载状态，
这是有意的偏离（Quorum 没有 quota level，状态色是它自己的语义）。

### 8.3 ③ Apple 色板 → `tokens.ts` 逐值抄

`SURFACE.dark/light`、`LEVEL_FILL.dark/light`、`LEVEL_TEXT_LIGHT`、`ALERT_FILL`、
`idleText` 全部按值抄入，dock 表面**不再用 Quorum 的 `--warp-*`**：

| 用途 | dark | light |
|---|---|---|
| 文字 | `#f5f5f7` | `#1c1c1e` |
| 次要文字 | `#98989d` | `#6e6e73` |
| 三级文字/idle | `#6e6e73` / `#9a9aa0` | `#8e8e93` / `#6e6e73` |
| divider | `#ffffff1a` | `#00000014` |
| track | `#ffffff1f` | `#0000001a` |
| selected | `#ffffff1f` | `#0000001f` |
| ok | `#3ddc84` | `#1f9d4c` |
| warning | `#ffd23f` | `#c08000` |
| critical | `#ff453a` | `#ff3b30` |
| 等待点 | `#e9a16d` | `#a8521c` |

浅色主题实测：绿 `#1f9d4c`、黄 `#c08000`、红 `#ff3b30`——均命中 `LEVEL_FILL.light`。

### 8.4 一个需要拍板的 faithful 行为

**idle agent（0 个 open 线程）不画环**——这是源码行为：`markWindows` 无窗口时返回 `[]`，
`usageArcs(style, 0, spec)` 返回 `[]`，于是没有弧可画；源码此时靠 `showsNumbers`
显示一个数字。Quorum 的竖条没有数字位，所以 idle 只剩灰色 logo。

- 保持 faithful（现状）：idle = 无环 + 灰 logo
- 或偏离：idle 也画一个暗环（方案 A/B 的做法）

这条请你定。

---

## 9. 方案 C4：真 1:1 的活 bot 动画（2026-11-16）

用户坚持「我要的是 1:1」。回头读源码发现：**bot 动画不是「几个参数」，而是一整套
5400 行的系统**——但它只依赖一个外部模块，且全是 Canvas2D、无 React。
所以正确做法不是「模仿」，是**机械移植**。

### 9.1 移植范围

| 项 | 数量 | 处理 |
|---|---|---|
| `bots/*.ts` | 31 个文件 ~5400 行 | `tsc` 只擦类型，业务逻辑一行未改 |
| `release-canvas.ts` | 1 | 同上 |
| `agent-artwork.ts` | 1 | **改写**：素材指向 Quorum 自己的 SVG |
| `index.ts` | 新增 | 入口：把 React 的 `BotMark.tsx` 改成普通 DOM 版 |
| `clawd-sheet.ts` | 改 1 行 | JSON 路径 `../assets/` → `./assets/` |
| `clawd-sprites.json` | 107KB | 原样复制（Anthropic 原始精灵表） |

产物：`web/vendor/bots/`（572KB，34 个 .js）。
**只有 `?sbc=simple` 变体会动态 import 它；默认路径零成本。**

移植中修的三个实际问题：
1. **ES module 扩展名**：tsc 不补 `.js`，浏览器 404。后处理补上。
2. **vendor key 解析**：Quorum 的 agent id 是 `claude-consult`/`opencode-main` 这种
   带用途后缀的，而 spec 表查 `claude`/`opencode`。`makeForm` 拿原始 id 查表返回 null，
   bot 就退化成静态 logo。已在垫片加 `resolveVendorKey()`，loadArtwork 与
   makeForm 用同一个 key。
3. **mock 模式取不到 id**：浏览器 mock 下 app.js 不给 agent 行写 `title`，
   补了按显示名反查的表。

### 9.2 实测（不是「应该可以」）

| 行 | agent | 状态 | canvas | 像素 | 在动 |
|---|---|---|---|---|---|
| 1 | Claude 会诊实例 | busy | 50×50 | 215 | **是** |
| 3 | Claude 桌面端主会话 | done | 50×50 | 286 | 静止（done 是 calm） |
| 4 | OpenCode CLI Agent | failed | 36×36 | 291 | 静止 + 头顶 `!` |
| 5 | ChatGPT（网页版 AI） | idle | 36×36 | 178 | 静止（idle 是 calm） |
| 7 | pi 会诊实例 | done | 36×36 | 83 | 静止 |
| 8 | DeepSeek 网页版 | idle | 36×36 | 178 | 静止 |

- canvas 尺寸与源码公式一致：`extent = ceil(size*1.6) + hair*2 + pad*2`，
  claude 有 `pad = ceil(22*0.3) = 7` → 50×50；其余 36×36。
- 第 4 行 bbox 从 y=2 开始 = 头顶徽标（`badge: failed` → cross/exclamation）。
- 无素材的 agent（`human` / `dsh-main`）不画 bot，与源码回落一致
  （`loadArtwork` 返回 null → 走 HUDArtwork 静态 logo）。

### 9.3 仍然存在的两处偏离（都不是实现难度）

1. **Claude 走程序化渲染，没走 Clawd 精灵表**：`drawsClawdSprites(size, scale)`
   要求 `floor(1.8*side*scale/24 + 0.05) >= 2`，size=22/scale=1 时只有 1，
   低于阈值，所以源码在这个尺寸下也不用精灵表——**这是 faithful 行为**。
   想要精灵表动画需要把 mark 放大到约 30px+。
2. **Quorum 的 SVG 是 24×24 单色**，而源码的 PNG 是 256×256 多色厂商商标。
   `makeForm` 靠 PNG 的透明度轮廓推出 bot 身体形状；SVG 也能推（实测 form 全部建成），
   但细节丰富度低于原图。这是素材差异，不是逻辑差异。

### 9.4 许可证（已写 `web/vendor/bots/PORTED.md`）

- agent-hud-open 是 **Apache-2.0**，允许再分发与修改，条件是保留声明、
  标注改动、保留 NOTICE。已满足。
- `clawd-sprites.json` 是 **Anthropic 原始美术资产**——对外分发前需另行确认授权，
  本地原型自用可保留署名。
- 参考项目的 22 个原厂 PNG **没有复制进本仓库**（厂商商标）。

---

## 10. 方案 C5：融合度修正（2026-11-16）

用户指出「融合度太差，再去学习参考项目」。回头读
`packages/app/src/settings/SmallHUDPreview.tsx`——**这才是 Simple 模式的规范画法**
（注释明说 "The HUD strip and Settings' preview both draw marks with these"），
发现 C4 漏了最关键的三样。

### 10.1 C4 漏掉的三样（全部来自 SmallHUDPreview.tsx）

| # | C4 做法 | 源码规范 | 行号 |
|---|---|---|---|
| 1 | dock 是贴身扁平条（`background: var(--warp-background)`，无圆角无阴影） | **浮动岛**：`borderRadius: metrics.radius` + `boxShadow: 0 1px 3px rgba(0,0,0,.133)` + 距屏幕边缘 **24px** + `background: rgba(0,0,0,alpha)` 近黑 | :63,:121-137 |
| 2 | 无「生命感」机制 | **`!hasActiveVendor && index === 0 → "working"`**：没有活跃 agent 时，第一个 bot 自动演干活中 | :200-207 |
| 3 | 手写尺寸公式与色板 | 直接用转译过来的 `stripMetrics()` / `usageArcs()` / `hudPalette()` | :14,:42 |

第 2 条是参考项目截图里「总有一个在呼吸」的真正原因，C4 完全没做。

### 10.2 C5 的改动

**新增 `web/vendor/hud/`**（第二个移植目录，与 `vendor/bots/` 分开）：
`geometry.ts`（stripMetrics）、`usage-meter/arcs.ts`（usageArcs/arcPath/simpleRingSpec）、
`usage-meter/mark-windows.ts`（markTrack）、`tokens.ts`（hudPalette/levelFill/levelText/alertFill）、
`model.ts`（statusColor/meterLabel，最小版）。JSX 组件没移植——用
`index.ts` 的 `drawRing()` 按 UsageRing.tsx:62-94 等价重写。

**dock 改成浮动岛**：`.simple-on` 透明，内部 `.simple-island` 承载
`border-radius:16px` + `rgba(0,0,0,1)` + `0 1px 3px rgba(0,0,0,.133)` + `margin: 24px auto 0`。
侧栏宽 88px = 24(边距) + 42(岛) + 22。

**bot 尺寸修正**：C4 传了 `size: 22`（那是 `metrics.mark`，环的尺寸），
源码是 `BotMark size={metrics.logo}` = `round(22*0.55)` = **12**。修正后 bot 正确坐在环里。

**phase 规则对齐**：`phaseOf()` 实现 SmallHUDPreview.tsx:200-207 的三段式，
含「无活跃时第一个 working」。

### 10.3 C5 实测

| 项 | 实测 |
|---|---|
| 浮动岛 | 42×260，`radius:16px`，`bg: rgb(0,0,0)`，`shadow: 0 1px 3px rgba(0,0,0,.133)`，距左 24px |
| 岛内 mark | 22×22，间距 10px（`metrics.gap`） |
| 分段环 | 3/1/2/4 段（按 `open_threads`），track `rgba(255,255,255,0.1)` = `#ffffff1a` |
| 环色 | busy/done `rgb(61,220,132)`、waiting `rgb(255,210,63)`、failed `rgb(255,69,58)` |
| bot canvas | 20px / 28px（claude 带 pad），bot 身 12px |
| 动画 | busy `changed: true`（真在动） |
| phase | working / asking / done / idle 全对 |
| 报错 | 0 |

### 10.4 移植中修的实际问题

1. `mark-windows.ts` 引了不存在的 `../quota-rows.ts` → 打本地桩（Quorum 无配额窗口，
   `markWindows` 整条链路用不到，只保留 `markTrack`）
2. `model.ts` 的 `import hudDefaults from '*.json'` → 浏览器 ESM 需要 import attribute，
   改为内联常量（值逐条抄自 hud-defaults.json）
3. tsc 不补 `.js` 扩展名 → 后处理统一补
4. `ringSvg()` 在 HUD 模块懒加载到位前被调用，返回空 svg → 加 `loadHUD().then()` 重画

---

## §11 C6 · 按 simple-mode-tour 实测收敛（2026-11-16 13:25）

用户选定「对齐宣传图 simple-mode-tour.webp 的紧凑 5-agent 岛」方向。

**实测宣传图**（1000×666 webp，像素采样）：
- 浮动岛 ≈ 114px 宽 × 485px 高，radius≈48，距左边缘 24px
- 5 个 mark，环外径 66px、环粗 4px、中心距 95px（gap 29px）
- logo ≈ 36px，厂商上色（OpenAI 绿涡、Claude 橙星、蓝色系…）

**C6 实现**（`web/sidebar-simple.js`）：
| 项 | C5 | C6 |
|---|---|---|
| agent 数 | 8 全显，撑满 697px | **5**（活跃优先 + 原序补齐，其余 `.sb-hidden` 只隐藏视觉，DOM/点击保留） |
| 环尺寸 | 60px / 4px | **66px / 4px** |
| gap | 27px | **29px** |
| 岛面 | 纯黑 rgba(0,0,0,1)，融进侧栏 | **#1c1c1e@.92 + 1px 边框 + 双层阴影**，边界可读 |
| 侧栏宽 | 102px（岛宽溢出被裁） | **144px**（24 margin + 114 island + breathing） |
| logo | bot canvas 程序化渲染（棕色小兽/白星） | **自有 SVG + 品牌色 mask**（Claude 橙、DeepSeek 蓝、OpenCode 紫、Quorum 灰蓝） |
| bot canvas | 加载 vendor/bots | **本变体不加载**（函数保留为 no-op，vendor 仍在，默认路径零成本） |

**关键 bug 修复**：`buildArtwork()` 原先在 `icon.innerHTML=''` 之后执行，
`querySelector('img')` 永远为 null → logo 全变成 `>` glyph。改为从
`dataset.simpleIcon`（擦除前保存的原始 HTML）用正则解析 `src`/glyph。

**验证**：`npm run smoke` 全绿；headless Chrome 截图 `.sb-review/c6/C6-2-window.png`
显示 5 个紧凑环、品牌色 logo、可见岛面边界；DOM dump 确认 4 行 `.sb-hidden`、
可见行均有 `.sring` + `.sart`。右侧仍是原生 Agent 页，点击跳转未受影响。

**与参考图差距（诚实记录）**：Quorum 自有 SVG 是 24×24 单色线性图标
（claude.svg 是纹章、terminal.svg 是 `>_`、agentmode.svg 是箭头），
参考图是 256×256 多色商标图；C6 做到「一眼能认出是谁」的上色标，
但细腻度仍有客观差距——这是素材本身的上限，不违反「不引入第三方商标图」约束。

**截图轮次中又抓出并修掉的两个真 bug**（C6-4 → C6-9）：
1. **两个 Claude 星重复**：按 logo 去重（`logoIdentity()`：同一 `src`/glyph 只占一格），
   5 个 mark 变成 5 种不同身份；dsh-main 改用自身 `D` glyph 避免和箭头标撞脸。
2. **空闲 agent 没有环**：`open_threads=0` 时 `usageArcs('segments',0)` 返回 `[]`，
   画面只剩一个悬空 logo。改为 track 恒画一整圈（`Math.max(1,n)`），彩色弧仍按
   真实 segments 数——0 段时只显示暗色底环，忠实表达「无进行中线程」。
   期间一度把 `for...of` 写成 `forEach` 却留了 `i` 引用导致整环不渲染，
   已改为 `arcs.forEach((arc,i)=>...)` 并重新截图确认。

---

## §12 C7 · 原厂多色 logo（用户授权解除商标图约束，2026-11-16 13:40）

**授权变更**：用户明确说「你可以引用」，解除交接文档 §9 第 1 条「不引第三方商标图」约束。
按用户指定的 C7 方案执行：复制参考项目原厂 PNG，直接引用多色原图。

**素材**（`refs/agent-hud-open/src/packages/hud/src/assets/` → `web/assets/`）：
- `claude.png` / `chatgpt.png` / `deepseek.png` / `opencode.png` / `pi.png`（用户指定 5 个）
- 额外复制 `opencode-dark.png`：参考源码 agent-artwork.ts:145-147 规定深色栏用 dark 版，否则白块刺眼

**实现**（`web/sidebar-simple.js`）：
| 项 | C6 | C7 |
|---|---|---|
| logo 素材 | 自有 24×24 单色 SVG + 品牌色 mask | **原厂 640×640/256×256 多色 PNG，直接作背景图，不用 mask** |
| 映射 | BRAND_TINT 按 agent id 铺色 | `VENDOR_PNG` 按 agent id 引 PNG；claude/chatgpt/deepseek/opencode/pi |
| 纯黑图适配 | — | chatgpt 铺 `#10a37f`、pi 铺 `#ffffff`（照参考源码 source-in 口径，canvas 合成 + `TINT_CACHE` 缓存）；claude/deepseek 保留完整多色像素 |
| 5-agent 选择 | 活跃优先 | **有原厂 PNG 的优先**（否则 chatgpt/deepseek 空闲进不了前 5，5 个 PNG 用不全） |
| 去重 key | 原 SVG src | `vendorLogoOf()` 的 PNG 路径（agentmode/terminal 不再撞车） |
| 兜底 | — | 无原厂 PNG 的 agent（dsh-main/human/quorum）沿用 C6 自有 SVG + 品牌色 mask |

**保持 C6 其余不变**：岛 114px、环 66px/4px、gap 29px、可见岛面、不加载 bot canvas、
不改 app.js、不动默认路径、右侧原生 Agent 页。

**验证**：`npm run smoke` 全绿；headless Chrome 截图 `.sb-review/c7/C7-3-window.png`、
并列对比 `.sb-review/c7/C7-4-comparison.png`；DOM dump 确认 5 个 `.sart.img.png`
（3 个直接 PNG + 2 个 dataURL 铺色）、4 行 `.sb-hidden`、环齐全。
对比图可见 Claude 橙星 / OpenAI 绿涡 / DeepSeek 蓝鲸与参考图一一对应。

---

## §13 C8 · 接回 bot 动画 + 外圈改单段弧（2026-11-16 13:50）

**用户指出两点不足**：外圈和原版不同、bot 动画没做。逐项补齐。

### (1) bot 动画接回

| 项 | C7 | C8 |
|---|---|---|
| `ensureBots()` | no-op（C6 关的） | **重新启用**：active（working/asking/done）挂 BotMark canvas，idle 显示静态原厂 PNG |
| 素材 | 静态 PNG | `web/vendor/bots/agent-artwork.ts` 的 `QUIORUM_ART` 改指向 C7 原厂 PNG（claude/chatgpt/deepseek/opencode-dark/pi），bot 保留 logo 形状+配色 |
| tint 口径 | — | 照参考源码 agent-artwork.ts:156-163：chatgpt 固定 #10a37f、pi 主题前景色、claude/deepseek/opencode 为 null（完整多色） |
| 状态规则 | — | SmallHUDPreview.tsx:195-208：waiting→asking / busy 或(!hasActive && index 0)→working / 否则 idle；失败态加 cross 徽标 |
| 生命周期 | — | `unmountBot(row,state)` 从 active→idle 时放回静态 PNG；`applyBot` 原地更新相位 |

**重编译**：改过 `agent-artwork.ts` 后跑了 `node_modules/.bin/tsc -p web/vendor/bots/tsconfig.json`
和 `node fix-extensions.mjs`（patched 20 files），约束满足。`PORTED.md` 保留。

**动画验证**（CDP 采样 canvas 像素签名，12 次 ×180ms）：4 个 bot canvas 的签名分别出现
2/6/6/2 个不同值——wake→animate→settle 到 calm 姿态，与参考项目「忙碌时动、静止时眨眼」
一致。DOM 确认 4 canvas + 4 静态 logo、5 可见、0 报错。

### (2) 外圈改单段弧

`ringSvg()` 从「线程数分段环」改为「单段弧」（UsageRing.tsx:62-94 两层画法）：
- 第一层 `track` 整圈（`markTrack`）
- 第二层彩色弧，`fill = start + (end-start)*threads/4`（原语 `usageArcs('segments',1)` + `arcPath`）
- threads=0 只画暗色 track；弧长随 open_threads 变化（1/4、2/4、3/4、整圈）

注：没直接用 `drawRing()` 是因为它内置 `percent>0.3` 阈值会过滤掉 1/4 弧。

**验证**：`npm run smoke` 全绿；截图 `.sb-review/c8/C8-1-window.png`、
并列对比 `.sb-review/c8/C8-2-comparison.png`。对比图中单段弧与参考语言一致。

**保持 C7 其余**：紧凑 5-agent 岛、66px/4px 环、gap 29px、可见岛面、原厂多色 logo、
不改 app.js、不动默认路径、右侧原生 Agent 页。

---

## §14 C9 · 完整窗口下整体缩小（2026-11-16 13:57）

用户反馈：C8 放到完整窗口里略大。按统一系数 ~0.79 等比缩小，保持 C6 的宣传图比例关系。

| 项 | C8 | C9 |
|---|---|---|
| 环外径 simpleSize | 66px | **52px** |
| 环粗 ringWidth | 4px | **3px** |
| gap | 29px | **23px**（中心距 75） |
| logo | 36px | **29px** = round(52×0.55) |
| 岛宽 / radius | 114px / 48 | **90px / 38** |
| 岛 padding | 14px 24px | **11px 19px** = (90−52)/2 |
| 侧栏宽 | 144px | **116px** |
| mini 宽 | 138px | **112px** |

实现要点：环 SVG 与 bot 尺寸都从 `CFG.simpleSize` 计算（`simpleRingSpec` 与
`Math.round(CFG.simpleSize*0.55)`），所以只改 CFG + CSS 常量即可整体缩放；
居中/边距按新尺寸重算，无裁切。

**验证**：`npm run smoke` 全绿；CDP 等待 6s 截图 `.sb-review/c9/C9-5-window-6s.png`
确认环全部正常渲染（此前 `--screenshot` 在 HUD 异步加载完成前拍到空环，是截图时机问题，
不是代码问题）；并列对比 `.sb-review/c9/C9-7-before-after.png`；CDP 连续采样确认
bot 动画在新尺寸下仍工作（4/3/4/2 个不同帧）。

---

## §15 C10 · 修 bot 与环的对齐（2026-11-16 14:10）

用户指出：完整窗口下 logo 没对齐。CDP 实测确认：静态 logo 中心 (26,26) 正确，
但 bot canvas 的可见内容中心在 (14,15)——**偏左上约 12px，压在环的边缘**。

**根因**：参考项目的 `BotMark` 被包在一个 `size=metrics.logo` 的 span 里
（SmallHUDPreview.tsx:209），`paintMark` 的 `left/top = -(extent-size)/2` 偏移
是按这个 logo 尺寸的父容器算的。C8 接回 bot 时我把 canvas 直接挂进了 52px 的环容器，
少了 `(52−29)/2 ≈ 11px` 的补偿。

**修法**（不动 vendor 代码）：`mountBot()` 里先建一个 `LOGO_SIZE×LOGO_SIZE` 的
居中 `.sbot-host` span，canvas 挂进去；`unmountBot` 与异步失败路径一并清理 host。
CSS 给 `.sbot-host` 加 `position:relative; display:inline-grid; place-items:center`。

**验证**：CDP 复测可见内容相对环心偏移——静态 logo (0,0)、done bot (0,0)、
failed (−1,−5)、busy (+5,+3)，从 −12px 收到 ±5px 内（剩余是 bot 动画姿态浮动，
参考项目同样如此）；放大截图 `.sb-review/c9/C10-2-island-zoom.png` 可见 logo 居中。
`npm run smoke` 全绿。只改 `web/sidebar-simple.js`，未动 vendor，无需重编译。

---

## §16 C11 · bot「动态且始终居中」（2026-11-16 14:25）

用户指出 C10 的 pinCenter 把 bot 锁成静态，不满足「动态的、始终居于圆圈中心」。

**之前为什么错**：C10 把 `canvas.style.transform` 锁成 `none`，位移没了、表情冻结，
等于把 bot 弄死；而残余 5px 是绘制原点偏移，不是容器偏心（CDP 实测 canvas 中心与环心完全重合）。

**正确做法**：两层分离——
1. `mark-painter.ts` 的 `pinCenter`：**canvas 元素永不做 transform**（位移/旋转/缩放都不加），
   它始终精确停在环心；
2. `sidebar-simple.js` 的 `.sbot-host.active`：**宿主的 CSS 对称呼吸缩放**
   （`transform-origin:center; animation: bot-breathe 2.6s ease-in-out infinite`, 1→1.06→1）；
3. canvas 内容仍按 look/morph/face 逐帧重绘（四态表情/眨眼）。

`pinCenter` 默认 false，不改其它调用方；改过 vendor/*.ts 已跑 `tsc` + `fix-extensions.mjs`（patched 20）。

**CDP 8 帧验证**：`HOST_OFFSET_MAX = 0`（宿主中心与环心全程零偏差）、
`BREATHE_CHANGED = true`（缩放 1.0↔1.06 变化）、`CONTENT_CHANGED = [3,2,1]`
（canvas 内容在变）—— 既始终居中，又是动态的。截图 `.sb-review/c9/C11-2-island-zoom.png`；
`npm run smoke` 全绿。

---

## §17 C12 · 删除自造品牌位（2026-11-16 14:32）

用户问「原版品牌 logo 呢」。核对结果：参考宣传图 simple-mode-tour.webp 与源码
SmallHUDPreview.tsx 的 Simple 模式**没有独立品牌位**——岛上方是空白，第一个元素
就是 agent 环列；源码里除 `metrics.logo`（每个 agent 的 logo）与壁纸外，没有任何
品牌/AppIcon 引用。Quorum 岛上的「Quorum 环图 + QUORUM 文字 + MOCK 徽标」是
早期自造的，参考项目没有。

**改动**（仅 `web/sidebar-simple.js`）：
- 删掉 `.simple-brand` 的 DOM 构造（quorum-logo.svg + 文字 + 点击回群聊）
- 删掉 `SOURCE.isMock()` 时追加的 `.simple-mock` MOCK 徽标
- 删掉对应 CSS（`.simple-brand*/`、`.simple-mock`）与 mini 规则里的引用
- 删掉不再使用的 `groupChatList` 变量
- 返回群聊入口去掉（点击任一 agent 仍进右侧原生页）

岛的 `margin: 24px 0 0 24px` 保持不变，作为距顶留白（工具栏+横幅约 70px + 24px ≈ 94px，
与宣传图岛距顶 ~95px 一致）。

保留：右侧原生 Agent 页、最小化、悬停面板、bot 居中动画、原厂多色 logo、单段弧。
未改 app.js、默认路径；未动 vendor，无需重编译；PORTED.md 保留。

**验证**：`npm run smoke` 全绿；截图 `.sb-review/c9/C12-1-window-6s.png`
与并列对比 `.sb-review/c9/C12-2-comparison.png` 显示岛上方已无品牌位，第一个元素
就是 agent 环列，与参考图一致。

---

## §18 C13 · 侧栏内居中 + 去掉椭圆背景（2026-11-16 14:40）

用户看完整窗口后指出：环列要在侧栏里水平居中，且不需要椭圆卡片背景。

**改动**（仅 `web/sidebar-simple.js` 的 CSS）：
| 项 | C12 | C13 |
|---|---|---|
| 侧栏宽 | 116px | **100px**（90 island + 左右各 5px breathing） |
| 岛水平位置 | `margin-left:24px` 靠左 | `margin:24px auto 0` **左右 auto 居中** |
| 岛背景 | rgba(28,28,30,.92) | **none** |
| 岛边框 | 1px solid | **none** |
| 岛阴影 | 双层 | **none** |
| 岛圆角 | 38px（椭圆） | **0**（无卡片） |
| 岛 padding | 11px 19px | **0**（裸环列自带 gap） |
| mini 宽 | 112px | **100px** |

保留：C9 的环 52px/gap 23px、C11 的 bot 居中呼吸动画、C12 删除的品牌位、
右侧原生 Agent 页、最小化、悬停面板。未动 vendor/app.js/默认路径，无需重编译。

**CDP 验证**：侧栏中心 X=57、岛中心 X=57、5 个环中心全部 X=57（水平完全居中）；
岛 background=rgba(0,0,0,0)、border=none、radius=0px（椭圆背景已移除）。
截图 `.sb-review/c9/C13-1-window-6s.png`；`npm run smoke` 全绿。

---

## §19 C14 · 侧栏可拖拽宽度 + 图标等比缩放（2026-11-16 14:45）

用户问「侧边栏可以自由调节宽度吗？调整时图标会随之变化吗？」，选了方案 B（拖拽 + 图标弹性缩放）。

**为什么用 CSS transform 缩放**：环/logo/bot 的尺寸是 JS 写死进 SVG 和内联样式的，
逐个改成弹性单位容易漏。改为引入一个缩放系数 `--k`：
- `.simple-on { --k:1; width: calc(100px * var(--k)) }`：侧栏宽度随 `--k` 变
- `.simple-island { transform: scale(var(--k)); transform-origin: top center }`：
  岛内所有内容（含 JS 写死的 px 环、logo、bot canvas）一次性等比缩放
- mini 宽度同样 `calc(100px * var(--k))`

**拖拽手柄**：`simple-resizer` 挂在侧栏右缘（8px 宽，hover/拖动高亮）。
`pointerdown/move/up` 改 `--k`，宽度夹在 72–180px（对应环约 37–94px），
宽度存 `localStorage[quorum_simple_sidebar_width]` 下次载入恢复。拖动结束不重绘
bot——缩放由 CSS transform 完成。

**CDP 验证**：初始 sidebar=100px / --k=1 / 环=52px；模拟拖 +40px 后
sidebar=140px / --k=1.4 / 环=73px —— 宽度与图标同步缩放。
截图 `.sb-review/c9/C14-2-compare.png`（normal vs wide）可见环/logo 等比放大且居中不变。
`npm run smoke` 全绿。未动 app.js/默认路径/vendor，无重编译。

---

## §20 C16 · 隐藏浏览器预览横幅（2026-11-16 14:55）

用户觉得顶部深黄「MOCK 浏览器预览…」横幅不好，要求 Simple 模式下直接隐藏、不留替代提示。

**改动**：在 `web/sidebar-simple.js` 的 CSS 常量里加一条：
```css
body:has(.simple-on) #browserPreviewBanner { display: none !important; }
```
用 `:has(.simple-on)` 保证只在 Simple 模式生效——本 CSS 由 sidebar-simple.js
在 `?sbc=simple` 时注入，默认路径不加载，横幅保持原样。

未改 app.js / index.html；不动主体、侧栏交互。

**验证**：CDP 读 `getComputedStyle(#browserPreviewBanner).display = none`；
主体空白框架截图 `.sb-review/frame/C16-1-blank-main.png` 与前后对比
`.sb-review/frame/C16-2-compare.png` 显示横幅已消失；`npm run smoke` 全绿。

---

## §21 C17 · 主体区底部收口边框（2026-11-16 15:00）

用户看主体空白框架图指出下方应该有边框。核对：最外层 `.warp-app-shell` 虽有
`1px solid #2b2e30` 圆角边框，但颜色接近背景、肉眼几乎看不见；主体区
`.warp-main-stage` 自身没有下边框，主体留空时下方缺少清晰收口。

**改动**（仅 `web/sidebar-simple.js` 的 CSS 常量）：
```css
body:has(.simple-on) .warp-main-stage {
  border-bottom: 1px solid var(--border-subtle);
  box-sizing: border-box;
}
```
只在 Simple 模式生效，不动 style.css / app.js / index.html。

**验证**：CDP 读 `getComputedStyle(.warp-main-stage).borderBottomWidth = 1px`；
底部像素 y709–710 出现边框色 `rgb(44,48,50)`（改前只有 y710 的暗边框
`rgb(43,46,48)`）；截图 `.sb-review/frame/C17-1-blank-main.png` 与底部放大
`.sb-review/frame/C17-2-bottom-zoom.png`；`npm run smoke` 全绿。

---

## §22 C18 · 主体底部改成有高度的底栏（2026-11-16 15:40）

用户觉得 C17 的 1px 底边框太细，说后续要在下方显示内容。改成真正的底栏。

**改动**（仅 `web/sidebar-simple.js`）：
1. CSS：删掉 C17 的 `border-bottom:1px`，改为新增 `.agent-stage-footer`——
   `height:40px`、`border-top:1px solid var(--border-subtle)`、
   `background:var(--warp-surface-1)`；同时让 `.warp-main-stage > .warp-stage-view`
   改为 `height:auto; flex:1`，给底栏让出空间。
2. DOM：在 `.warp-main-stage` 末尾追加一个空的 `.agent-stage-footer` div。

底栏先留空（用户说后续放 Agent 原生画面的内容）。只在 Simple 模式生效，
不动 style.css / app.js / index.html。

**验证**：CDP 读 footer `height=40`、内容为空；截图
`.sb-review/frame/C18-1-blank-main.png` 显示主体为底栏让出空间、底栏有独立背景与
顶部分隔线；`npm run smoke` 全绿。

---

## §23 C21 · 群聊气泡变体（2026-11-16 21:00）

用户要求把群聊消息改成气泡样式。按表单推荐默认值实现：
自己（human）靠右、Agent 靠左、圆形 logo 头像、深色主题配色、仅 `?bubble=1` 生效。

**实现**：新增 `web/group-bubbles.js`（装饰器模式，不改 app.js 主体）：
- CSS 注入（body.bubble-on）：消息列 gap/padding、气泡圆角 12px、
  own 气泡蓝调 + 右下尖角、agent 气泡左下尖角、sys-line 居中细条
- DOM 包裹：app.js 渲染的 `.warp-block/.agent-surface-card/.chat-row`
  用 `.bubble-wrap` 包一层，附圆形头像（agent 用自有 SVG）+ meta（作者+时间）
- 作者判定：从 localStorage 的 group messages 按序取 author/from；human→own
- MutationObserver 监听流变化（发送/采纳/驳回后重渲染）自动重包
- 保留原语义内容：上下文包折叠、markdown、采纳/驳回、复制按钮都在气泡内
- 只在 `?bubble=1` 时加载，默认路径零成本
- index.html script 区加了一行 `<script src="group-bubbles.js">`

**验证**：CDP 注入 4 条 mock 消息，气泡渲染 `wraps=4`（human 2 靠右、claude/quorum 靠左、
sys-line 居中）；截图 `.sb-review/group/C21-2-bubbles-top.png`（顶部）与
C21-1-bubbles.png（底部）；`npm run smoke` 全绿。默认路径不受影响。

---

## §24 C21b · 深色半透明 + 状态描边（2026-11-16 21:10）

用户按表单确认四项参数，其中「深色半透明 + 状态描边」在 C21 未做到位
（当时是不透明 surface-1 + 统一淡描边）。本轮补齐。

**改动**（`web/group-bubbles.js`）：
- 气泡背景：`rgba(28,32,35,.62)` + `backdrop-filter: blur(6px)`（深色半透明，透出主体）
- own 气泡：`rgba(108,150,180,.14)`
- 状态描边（对齐 tokens.ts LEVEL_FILL 口径），按消息类型给 `.bubble-wrap` 加 class：
  - `b-state-human`：蓝 `rgba(108,150,180,.42)`（自己）
  - `b-state-warning`：黄 `rgba(255,210,63,.48)`（consult_ask / 等你）
  - `b-state-normal`：绿 `rgba(61,220,132,.44)`（consult_answer / 完成）
  - `b-state-critical`：红 `rgba(255,69,58,.5)`（failed）
  - `b-state-stale`：灰 `rgba(142,142,147,.32)`（其余）

其它三项参数 C21 已符合：自己靠右 / Agent 靠左、圆形 logo 头像、仅 `?bubble=1` 生效。

**CDP 验证**：读 `getComputedStyle` 得 human 气泡
border=`rgba(108,150,180,.42)`、bg=`rgba(108,150,180,.14)`；
consult_answer 气泡 border=`rgba(61,220,132,.44)`、bg=`rgba(28,32,35,.62)`。
截图 `.sb-review/group/C21-3-bubbles-state.png`；`npm run smoke` 全绿。

---

## §25 C22 · 合并验证：Simple 侧栏 + 气泡群聊共存（2026-11-16 21:20）

用户发现前面气泡截图里侧栏变回原始完整侧栏，问是否没合并。
排查：不是代码问题——截图时只开了 `?bubble=1`，没带 `?sbc=simple`，
两个变体各自独立（一个动侧栏、一个动主体），从不互相覆盖。

**合并验证**（`?sbc=simple&bubble=1`）：CDP 读
`simple=true, bubbles=true, rings=8, bubbleWraps=2, footer=true, banner=none, errors=0`。
截图 `.sb-review/group/C22-combo.png`：左侧 Simple agent 环列（含拖拽手柄），
右侧气泡群聊（human 蓝描边靠右 + Claude 绿描边答复卡靠左），底部信息栏在。
两个装饰器的 CSS 都是 scoped（`.simple-on` / `.bubble-on`），无冲突。
未改代码；`npm run smoke` 全绿。

---

## §26 C23 · 气泡细节打磨（2026-11-17 10:15）

**修了一个真 bug**：作者/状态映射原来用 `blocks[i] ↔ msgs[i]`，但 `blocks` 过滤掉了
`sys-line`，而 `msgs` 含 system——只要系统消息夹在中间，后面所有消息的作者、
头像、状态色全部错位（ask 会拿到 human 的作者、answer 拿到 system 的 meta）。
改为遍历所有消息 DOM（含 sys-line）按位置取数，system 消息单独处理（保持居中细条、
打断同作者分组）。

**细节打磨**（`web/group-bubbles.js`）：
- 头像改**顶部对齐**（原来 bottom，头重脚轻）
- **小三角尾巴**：用气泡自身的状态描边色，`::before` 旋转 45° 贴在头像侧；
  grouped 消息不显示尾巴
- **同作者连续消息合并**：`.grouped` 隐藏重复头像与作者名，只留时间（甚至时间也隐藏），
  上间距收紧到 −8px——读起来像微信的连续发言
- **hover 微反馈**：阴影加深 + 边框提亮 + 0.18s 过渡
- **入场动画**：`bubble-in`（opacity + translateY 6px，0.28s cubic-bezier(.2,.8,.2,1)），
  `prefers-reduced-motion` 时禁用

**CDP 验证**（7 条消息，system 夹在中间）：
`wraps=6, grouped=2, sys=1`；逐条 detail 全对——
human(蓝) / human(合并) / ask(黄,Claude) / answer(绿,Claude) / answer(合并) / human(蓝)。
截图 `.sb-review/group/C23-2-full.png`（完整对话）、`C23-polished.png`。
`npm run smoke` 全绿。仅动 `group-bubbles.js`，默认路径不受影响。

---

## §27 C24 · 气泡打磨 + 全站对比度修复（2026-11-21）

用户要求"继续打磨 UI，可参考优质开源项目"。按 impeccable 的 craft-floor 逐条核验，
并用 modern-web-guidance 查了滚动条与浏览器表面主题化的标准做法。

### 气泡本体（web/group-bubbles.js）
- **主题化表面**：原来气泡背景写死 `rgba(28,32,35,.62)`，浅色主题下变成白底黑块。
  改为 CSS 变量 + `:root[data-theme="light"]` 覆盖；同时给容器加 `color-scheme`，
  让浏览器原生 UI（滚动条/表单）跟随。
- **状态描边重标定**：原透明度（.44–.5）经混色后仅 1.6–2.9:1，全部低于非文本 3:1。
  按实测最小透明度重标（normal .55 / warning .50 / critical .80 / human .75 / stale .78），
  深色 3.5–3.9:1；浅色换不透明深色（4.9–7.0:1）。
- **浏览器表面**（craft-floor 点名"模型最常跳过"的一项）：
  `::selection` 主题色、`caret-color`、`scrollbar-color`（thumb/track 3.8–3.9:1，
  附 `@supports not` 的 ::-webkit 回退）、`:focus-visible` 焦点环、
  元信息 `font-variant-numeric: tabular-nums`（时间戳不再跳动）。
- **动效纪律**：原来所有历史消息逐个淡入。改为只给"新到达"的消息加 `enter`
  （`primed` 标记），并去掉 hover 的位移——读的时候不晃。
- **空态**：从一行灰字改为"圆形标 + 居中文本 + 46ch 行宽"的构图。

### 全站对比度（10 处 → 0）
- `--warp-text-hint` #6d7276 仅 3.37:1，却被 50 处三级文字使用 →
  深色提亮 `#8a9196`（4.52:1）、浅色压暗 `#6e6e6e`（4.60:1），层级仍保留在 sub 之下。
- `--warp-text-disabled` #45494c 被当成**普通文字**色（1.8:1）用于时间戳 →
  时间戳/系统 tag/空态改指 hint（它是"禁用"语义，不该承担正文）。
- 各 surface 层上仍不达标的（surface-2 的 .ac-desc/.autocomplete-title/.c-badge/.c-seg-btn/
  chat-avatar 字，surface-3 的 .target-capsule）逐一升到 `text-main`。
- `--warp-ansi-bgreen` #1ca05a（4.28:1）承担"成功闪烁" → 换同调色板 `ansi-green`
  #57c78a（6.83:1），涉及 save-toast / 已采纳胶囊 / 复制反馈三处。
- placeholder `text-hint` → `text-sub`；`cred-dot.env` 零偏移彩色光晕 → 带偏移+模糊的真实投影。

### 刻意保留（简报优先，craft-floor 明说 brief 覆盖默认偏好）
- 10px 文字（7 处）：这是 1:1 复刻 Warp 的既定规格，改字号会破坏复刻目标。
- Roboto 为主字体（5 处）：同上，Warp 官方 bundled font。
- 分段控件 `c-segmented` 的内衬与按钮 padding 已从 2px/3px 提到 3px/4px（cramped 项清零）。

**验证**：impeccable detect 从 10 处 low-contrast + 1 dark-glow + 1 cramped-padding
降到 **0 处 low-contrast / 0 cramped / 0 dark-glow**，仅剩 12 项已承诺规格
（7×10px 文字、5×Roboto）；`npm run smoke` 全绿；CDP 读计算样式确认深浅两套
主题各自达标；截图 `.sb-review/group/C24-final-dark.png` / `C24-final-light.png`。
只改 `group-bubbles.js` 与 `style.css`/一处 `app.js` 的单个颜色 token，
未改任何逻辑。
