# 交接：Quorum 侧边栏 Agent HUD 风格改造

> 写给**新对话**的你。本文档自包含：背景、现状、已验证的、坏掉的、待办的、怎么跑。
> 最后更新：2026-11-16 13:08。

---

## 1. 一句话现状

侧边栏状态条已从「方案 A 状态环」演进到「方案 C5：参考项目 Agent HUD 的 Simple 模式」。
**视觉/数据/交互链路已通，但用户认为融合度仍不够，需要继续向参考项目靠拢。**
当前工作目录 `/Users/wweiqi/Desktop/update plan/Quorum`。

---

## 2. 需求演进史（理解用户要什么）

| 轮次 | 用户说的 | 我的产出 |
|---|---|---|
| 1 | 状态条功能，五态 + 注意力条 | 方案 A：`web/status-bar.js`，232px 侧栏 + 18px 状态环（**已评审定稿**） |
| 2 | 「改成和 Agent Hud 相似，实时动画，点击切换，右侧全给 Agent 原生画面」 | 方案 B：`web/sidebar-hud.js`，232px 侧栏 + 呼吸辉光 |
| 3 | 「参考项目的渲染图给我」 | 读了 `refs/agent-hud-open/docs/videos/*.webp`，发现 Simple 模式才是目标 |
| 4 | 「左侧只留 Simple 模式，宽度一致，点击跳转，悬停看配额，最小化保留，右侧纯原生，左上品牌标」 | 方案 C：`web/sidebar-simple.js`，88px 侧栏 + 浮动岛 |
| 5 | 「为什么不能 1:1，从源码中找」 | 读了 `packages/hud/src/` 真实渲染代码，改 C2/C3 |
| 6 | 「我要的是 1:1！」 | C4：移植 `bots/` 5401 行 TS 到 `web/vendor/bots/` |
| 7 | 「融合度太差了，再去学习参考项目」 | C5：读 `SmallHUDPreview.tsx`，补浮动岛 + 生命感 + 真实模块 |
| 8 | 「更差了，先分析原因」 | 量化参考图比例：size 66 / ringWidth 4 / gap 29（我此前抄了 hud-defaults.json 的 22/1.5，是错误的比例尺） |
| 9 | 「品牌 logo 为什么不传进来，bot 动画呢？」 | 诊断：logo 加载成功但 20px 下不可读；bot 只有 working 态在动（**这是 faithful 的**）；发现 2 行空 canvas 遮挡 |
| 10 | 「开始」 | 修了空 canvas 遮挡 + 尺寸改 60/4；**用户仍不满意** |

**关键教训（新对话请先读）**：
- 参考项目的 `hud-defaults.json` 是**未配置 notch 屏的默认值**，不是宣传图的配置。宣传图实测 size≈66、ringWidth≈4、gap≈29。
- `SmallHUDPreview.tsx` 是 Simple 模式的**规范画法**（注释明说 strip 和 Settings 预览都用这些画），比读 `HUDMarkStrip.tsx`/`AgentMark.tsx` 更直接。
- 用户要的「1:1」= 视觉比例 + 活的 bot + 浮动岛形态，**不是**「把参考项目代码搬过来」。素材（22 个原厂 PNG 是商标图）不该进 Quorum 仓库。

---

## 3. 文件清单（当前状态）

### 3.1 本功能新增/修改

| 文件 | 行数 | 说明 |
|---|---|---|
| `web/status-bar.js` | ~470 | **方案 A（评审定稿）** + 变体路由 + 数据源出口 `window.__statusBarSource` |
| `web/sidebar-hud.js` | ~330 | 方案 B（`?sbv=hud`），已边缘化 |
| `web/sidebar-simple.js` | ~693 | **方案 C5（当前主力）**，`?sbc=simple` |
| `web/index.html` | +2 行 | script 区追加 3 个引用 |
| `web/vendor/bots/` | 572K, 31 js | 移植 `refs/agent-hud-open/.../bots/`（5401 行 TS → tsc 只擦类型） |
| `web/vendor/hud/` | 92K, 13 js | 移植 geometry/arcs/mark-windows/tokens/model |
| `web/vendor/bots/PORTED.md` | 60 行 | Apache-2.0 合规声明 + Clawd 精灵表授权提示 |
| `fix-extensions.mjs` | 35 行 | **必跑**：tsc 编译后补 `.js` 扩展名 |

### 3.2 壳侧（步骤 4，已完成，与本视觉问题无关但链路依赖）

| 文件 | 说明 |
|---|---|
| `shell/src/main/status-client.ts` | 443 行，spawn/supervise≤5/SSE/版本校验 |
| `shell/scripts/status-smoke.cjs` | 30 项全绿 |
| `shell/scripts/status-ipc-smoke.cjs` | 16 项全绿 |
| `shell/src/main/{ipc,index,hub-client}.ts`、`preload/index.ts` | 各加几行 |

### 3.3 文档

| 文件 | 内容 |
|---|---|
| `docs/status-bar-go-design.md` | 原始设计稿 v3 |
| `docs/status-bar-visual-review.md` | 方案 A 评审（D1-D7 已定） |
| `docs/status-bar-step45-delivery.md` | 壳+web 接线交付记录 |
| `docs/status-bar-simple-mode.md` | **334 行，方案 C 全历史**（§10 是 C5 融合度修正） |
| `docs/status-bar-hud-variant.md` | 方案 B 记录 |

### 3.4 截图

`.sb-review/` 下 10 个目录共 52 张。**最有信息量的**：
- `verify/V3-island-4x.png` — 当前最新状态
- `diag/D1-brand.png` — 品牌标 20px 糊掉
- `c5/C5-3-island-4x.png` — C5 浮动岛
- `c4/C4-3-detail4x.png` — bot 首次跑活

---

## 4. 怎么跑

```bash
# 1. 起静态服务（必须，CSP 禁止 file://）
cd web && python3 -m http.server 49932 --bind 127.0.0.1

# 2. 浏览器打开
# 方案 A（默认，评审定稿）:  http://127.0.0.1:49932/index.html
# 方案 B:                    http://127.0.0.1:49932/index.html?sbv=hud
# 方案 C5（当前主力）:       http://127.0.0.1:49932/index.html?sbc=simple

# 3. 若改过 vendor/*.ts，重新编译后必跑：
node fix-extensions.mjs
```

**验证 bot 动画**（浏览器 console）：
```js
const rows = [...document.querySelectorAll('#agentList .warp-list-item')];
const sig = r => { const c = r.querySelector('canvas'); if (!c) return null;
  const d = c.getContext('2d').getImageData(0,0,c.width,c.height).data;
  let s = 0; for (let i=0;i<d.length;i+=4) s += d[i]*3+d[i+1]*5+d[i+2]*7+d[i+3]; return s; };
const a = rows.map(sig);
setTimeout(() => { const b = rows.map(sig);
  console.log(rows.map((r,i) => ({ name: r.querySelector('.item-title-text').textContent, animating: a[i]!==null && a[i]!==b[i] }))); }, 3000);
```

---

## 5. 已验证 ✅

### 5.1 参考项目源码规格（逐条对齐）

| 项 | 参考图实测 | 当前实现 | 来源 |
|---|---|---|---|
| 环外径 `simpleSize` | 66px | **60**（范围上限） | `simple-mode-tour.webp` 实测 |
| 环粗 `ringWidth` | 4px | **4** | 同上 |
| 间距 `gap` | 29px | **27** = `round(60×0.45)` | `geometry.ts:117-121` |
| logo `metrics.logo` | ~33px | **33** = `round(60×0.55)` | `geometry.ts:98-112` |
| track 色 | — | `#ffffff1a` | `mark-windows.ts:56` |
| level 色 | — | `#3ddc84`/`#ffd23f`/`#ff453a`/`#8e8e93` | `tokens.ts:141-144` |
| 浮动岛 | 有 | 114×697，radius 44，`0 1px 3px rgba(0,0,0,.133)`，距边 24 | `SmallHUDPreview.tsx:63,121-137` |
| 分段环 | — | 按 `open_threads` 1-4 段 | `arcs.ts:SPANS` |
| 生命感 | — | `!anyActive() && index===0 → working` | `SmallHUDPreview.tsx:200-207` |
| 悬停延迟 | — | 400ms | `hoverDelayMs` |
| 过渡 | — | 0.4s `cubic-bezier(.2,.8,.2,1)` | `HUD_METRICS.ease` |

### 5.2 交互

点击环 → 右侧切原生 Agent 页 ✅；品牌标 → 群聊 ✅；悬停 400ms 弹详情 ✅；⌘B 最小化 84px 留环 ✅；服务掉线完全回落 ✅；默认路径零成本 ✅。

### 5.3 测试

`npm run smoke` 5 套件绿；`shell run status-smoke` 30/30；`shell run status-ipc-smoke` 16/16；impeccable detect 无 finding。

---

## 6. 坏在哪（用户说「还是不行」）

**已修**：
- ✅ 空 canvas 遮挡（`createBotMark` 同步返回但 artwork 异步 → 加 `onNoArtwork` 回调）
- ✅ 尺寸比例尺错误（22/1.5 → 60/4）
- ✅ tsc 冲掉 `.js` 扩展名（加 `fix-extensions.mjs`）

**仍未解决（按优先级）**：

### P0 · 整体观感仍不对

用户连续三次说「融合度差/更差了/还是不行」。可能的原因（**新对话请先验证再改**）：
1. **浮动岛太高太瘦**：114×697px，8 个 agent 撑满整窗。参考图只画 5 个，高 439px。可能需要 `resting-agents.ts` 那套「只显示活跃的」。
2. **bot 太小/太糊**：logo 33px 里塞一个 bot，而参考图 66px 环 + 33px logo 里 bot 是主角。Quorum 的 SVG 是 24×24 单色（参考项目是 256×256 多色商标图），`makeForm` 靠透明度轮廓推身体形状，细节丰富度差一个量级。
3. **只有 working 态在动**：7/8 静止。这是 faithful 的，但用户可能期望「都在动」。参考图 `agent-bots.webp` 是静态定格，但 `agent-hud-loop.webp` 的 notch 模式辉光在呼吸。
4. **侧栏 102px 仍偏窄**，岛 114px 宽溢出侧栏（`x:7, width:114` 但侧栏 102）。

### P1 · 品牌标

`quorum-logo.svg` 是 512×512 的 quorum 环（7 节点 + 中心枢纽 + 6 连线），缩到 20px 完全糊。参考项目 `SmallHUDPreview` **没有品牌位**，比例是我拍的。三个选项待用户定：去掉 / 重设计简化标 / 文字 `Q`。

### P2 · Claude 未走精灵表

`drawsClawdSprites(33, 1)` = `floor(1.8×33/24 + 0.05 + 1e-9)` = `floor(2.52)` = **2 ≥ 2，应该走精灵表**。但实测走的是程序化渲染（canvas 73×73 含 pad）。需查 `mark-painter.ts:101-104` 的 `sprites` 判定为何没生效。若修好，Claude 会播放 `clawd-sprites.json` 的 DancingHappy/Excited 等动画，**这是「1:1」最直观的一步**。

---

## 7. 新对话建议的推进顺序

1. **先问用户要哪张参考图的效果**（`simple-mode-tour.webp` 的环列？`agent-hud-loop.webp` 的呼吸辉光？`agent-bots.webp` 的 bot 表情？）——避免再猜。
2. **量参考图比例并复述给用户确认**（size/ringWidth/gap/几个 agent/岛占屏比）。
3. 修 P2（Claude 精灵表）——这是「活的 bot」最直接的证据。
4. 若仍不满意，考虑只显示活跃 agent（移植 `resting-agents.ts`，107 行）。
5. 品牌标让用户选。

---

## 8. 代码关键锚点（快速定位）

```
web/sidebar-simple.js
  35    if (get('sbc') !== 'simple') return;      // 入口
  47    CFG = { simpleSize: 60, ringWidth: 4, ... }  // ← 调比例改这里
  62    EDGE_MARGIN = 24
  67    width: 102px                            // ← 侧栏宽
  80-93 浮动岛 CSS
  392   buildArtwork()                          // HUDArtwork 三路
  415   mountBot()                              // 含 onNoArtwork 回落
  449   applyBot()
  460   ensureBots()
  528   phaseOf()                               // 含「首 agent 自动干活」

web/vendor/hud/index.ts     drawRing() —— 按 UsageRing.tsx:62-94 重写
web/vendor/hud/geometry.ts  stripMetrics() —— 真实移植
web/vendor/bots/index.ts    createBotMark(canvas, key, light, {size,state}, onNoArtwork)
web/vendor/bots/agent-artwork.ts  Quorum ID → vendor key 映射 + SVG 素材表
```

---

## 9. 绝对不要做的事

1. **不要把 `refs/agent-hud-open/assets/*.png` 复制进 Quorum** —— 22 个原厂 PNG 是各厂商商标图。
2. **不要改 `web/app.js` 主体** —— 整个方案建立在「装饰器 + MutationObserver」上，app.js 是封闭 IIFE。
3. **不要在默认路径加载 `vendor/*`** —— 只有 `?sbc=simple` 动态 import，已核实零成本。
4. **改完 `vendor/*.ts` 必须跑 `node fix-extensions.mjs`** —— tsc 不补 `.js`，浏览器 404。
5. **不要删 `web/vendor/bots/PORTED.md`** —— Apache-2.0 合规要求。
