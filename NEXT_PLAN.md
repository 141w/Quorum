# Quorum 演进方案（v4 · OpenMausBot 前端 1:1 复刻 + Agent HUD 融合 + T3 Code 互联技术）

> **核心融合公式**：
> - **整体外壳与会话 UI** = **1:1 复刻 [OpenMausBot](refs/openmausbot)**（Midnight/Daylight 色板、Geist 排版、侧边栏展开/折叠双态、悬浮顶栏、18px 连续聚合气泡、`PeerExchange` 会诊抽屉、内联提问/审批卡片、22px 悬浮胶囊输入框）。
> - **左侧边栏头像位** = **替换为 [Agent HUD](refs/agent-hud-open) 状态圆环**（外圈五态/分段弧 + 内圈空闲原厂多色 Logo / 工作态变身活体 Canvas Bot 动画 + 右下角等待点）。
> - **右侧主视图路由** = 点击置顶的 **Quorum 会诊群** 进入复刻 OpenMausBot 的**会话页面**；点击下方本机自动检测到的 **其他 Agent** 则 **100% 保留原生展示**（CLI 类唤起/贴合所选默认终端如 `Warp` 窗口，桌面类贴合 `DSH` 窗口，网页类全屏 `WebContentsView`）。
> - **底层 Agent 互联通信** = **吸收 [T3 Code](refs/t3code) 的 V2 编排与跨 Agent 通信技术**（会话级动态鉴权 HTTP MCP、各运行时差异化注入、Git Worktree 隔离委派、多轮定向追问与 `steer` 插话、`outputSchema` 结构化交付、子任务反向提问上浮、跨厂商 `PortableContextHandoff` 上下文接力）。

---

## 第一部分：前端 1:1 复刻 OpenMausBot + 融合 Agent HUD 详细规格

### 1. 视觉 Token 与排版规范（逐项对齐 `refs/openmausbot/src/styles.css` & `DESIGN.md`）

#### 1.1 色彩 Token（Midnight 深色默认 + Daylight 浅色）
| 语义角色 | CSS 变量 | Midnight (深色) | Daylight (浅色) | 适用位置 |
| :--- | :--- | :--- | :--- | :--- |
| **主舞台背景** | `--color-app` | `#121212` | `#ffffff` | 右侧会话页画布背景 |
| **侧边栏背景** | `--color-panel` | `rgba(14,14,14,0.72)` *(配原生毛玻璃)* | `rgba(245,245,244,0.78)` | 左侧边栏、侧滑抽屉 (`PeerExchange`) |
| **选中行 / 浮层** | `--color-raised` / `-hover` | `#202020` / `#2c2c2c` | `#ffffff` / `#efefed` | 侧边栏当前选中的 Agent 行 |
| **通用行悬停** | `hover:bg-ink/[0.06]` | `rgba(245,245,245,0.06)` | `rgba(23,23,23,0.06)` | 侧边栏未选中行、图标按钮悬停 |
| **Agent 气泡 / 卡片** | `--color-card` | `#1f1f1f` | `#f2f2f0` *(带 `bubble-finish` 微光)* | 左侧 Agent 回复气泡、内联审批卡 |
| **人类消息气泡** | `--color-bubble-user` | `#5a5a5a` | `#262626` | 右侧用户发送的消息气泡 |
| **悬浮输入框** | `--color-composer` | `#1f1f1f` + `0.5px ring-ink/10` | `#ffffff` + `--shadow-composer` | 底部胶囊输入框、顶部悬浮胶囊 |
| **内凹输入框** | `--color-inset` | `#1b1b1b` | `#ececea` | 侧边栏顶部 `Search` 搜索框 |
| **分栏交界线** | `--color-edge` | `0.5px solid rgba(245,245,245,0.08)` | `0.5px solid rgba(23,23,23,0.08)` | 左侧边栏与右侧主舞台的分界线 |
| **卡片/菜单分割线** | `--color-hairline` | `#383838` | `#e2e2df` | 气泡内代码块/表格描边、弹窗边框 |
| **三层文字颜色** | `--color-ink` / `-secondary` / `-tertiary` | `#f5f5f5` / `#f5f5f5a8` / `#f5f5f591` | `#171717` / `#525252` / `#6b6b6b` | 主正文 / 摘要与副标题 / 时间戳与占位符 |
| **状态与强调色** | `--color-accent` / `success` / `warning` / `danger` | `#1084fe` / `#38d591` / `#ff9800` / `#ff5667` | 同左（适配对比度） | 焦点环、未读点、状态环与告警 |

#### 1.2 字体、字重与圆角阶梯
- **字体栈**：`--font-sans: "Geist Variable", -apple-system, BlinkMacSystemFont, system-ui, sans-serif`；代码与路径使用 `--font-mono: "Geist Mono Variable", "SF Mono", monospace`。
- **三档字重铁律**：正文统一 `415`（`--font-weight-normal`，字距 `+0.012em`）；列表名称与时间戳用 `500`；页面标题与会话流中的发言者名字用 `600`（严禁使用 `700` 粗体或全大写字母）。
- **字号严格对齐表**：
  - 会话气泡正文：`15px / 22px`（weight `415`）
  - 侧边栏条目名称：`14px / 20px`（weight `500`，单行 `truncate`）
  - 侧边栏状态摘要 / 菜单行：`13px / 18px`（weight `415`，`text-ink-secondary`）
  - 会话流发言者名称（`PeerLabel` / `ClusterLabel`）：`13px`（weight `600`，着该 Agent 的品牌专属色）
  - 时间戳 / 元信息：`12px / 16px`（weight `500`，`tabular-nums` 等宽数字防抖动）
- **圆角阶梯**：
  - 胶囊按钮 / 头像 / 顶部 Pill：`9999px` (`rounded-full`)
  - 侧边栏条目行 / 卡片 / 悬浮菜单：`12px` (`rounded-xl`)
  - 模态框：`14px` (`.ui-modal`)
  - 聊天消息气泡：`18px` (`rounded-[18px]`)，同一发言者连续多条消息时，间距从 `16px` 收紧到 `4px` (`-mt-3`)，且靠近自己一侧的底角收紧为 `6px` 尾角（左侧 Agent 为 `18px 18px 18px 6px`，右侧用户为 `18px 18px 6px 18px`）。
  - 底部 Composer 输入胶囊：单行 `22px`，多行折行后平滑过渡为 `18px`。

---

### 2. 整体布局与双态左侧边栏（OpenMausBot 骨架 × Agent HUD 头像）

参照 `refs/openmausbot/docs/screenshots/hero.png`（展开态）与 `agent-roster-avatar-only.png`（折叠 Rail 态），左侧边栏支持通过右侧边缘拖拽手柄（`SidebarResizeHandle`）或快捷键 `⌘B` 在**展开态（`280px`）**与**纯 HUD 窄栏态（`88px`）**之间无缝切换：

```text
【展开态 Sidebar (280px)】                                  【右侧主舞台 Main Stage】
+-----------------------------------+---------------------------------------------------------------+
| ● ● ● (Y=23px)                [+] |  ╭─────────────────────╮            ╭──────────╮ ╭─────────╮  |
| ╭───────────────────────────────╮ |  │ 💠 Quorum 联合会诊  │            │ + 巡检   │ │ 模型 ⌄  │  |
| │ 🔍 Search                     │ |  ╰─────────────────────╯            ╰──────────╯ ╰─────────╯  |
| ╰───────────────────────────────╯ |                                                               |
| ╭───────────────────────────────╮ |                         Today 3:02 PM                         |
| │ ╭────╮  Quorum 会诊群   14:20 │ |                                                               |
| │ │ 💠 │  claude-consult 已回复 │ |     🟠 Claude Code · 发起了会诊                               |
| │ ╰────╯                        │ |     ╭───────────────────────────────────────────────────╮     |
| ╰───────────────────────────────╯ |     │ > 向 DeepSeek 请求了会诊：检查 canvas 偏移补偿…   │     |
|   ╭────╮  Claude Code     会诊中  |     ╰───────────────────────────────────────────────────╯     |
|   │ 🦀 │● 默认终端: Warp · 1线程  |                                                               |
|   ╰────╯                          |     🔵 DeepSeek · 已完成会诊                                  |
|   ╭────╮  DeepSeek Harness  等你  |     ╭───────────────────────────────────────────────────╮     |
|   │ 🐳 │● 桌面应用 · 1 项待确认   |     │ 已经核对过 paintMark 的偏移逻辑，加一层 29px 的   │     |
|   ╰────╯                          |     │ 居中宿主 span 即可对齐环心，无需修改 vendor 源码。 │     |
|   ╭────╮  Pi Agent        刚完成  |     ╰───────────────────────────────────────────────────╯     |
|   │ 🤖 │  默认终端: Warp          |     查看完整会诊往来 (View exchange)                          |
|   ╰────╯                          |                                                               |
|   ╭────╮  OpenCode          空闲  |                                 ╭───────────────────────╮     |
|   │ ⬛ │  默认终端: Warp          |                                 │ 好的，采纳这个方案    │     |
|   ╰────╯                          |                                 ╰───────────────────────╯     |
|   ╭────╮  ChatGPT           空闲  |                                                               |
|   │ 🟢 │  网页版 AI               |  ╭─────────────────────────────────────────────────────────╮  |
|   ╰────╯                          |  │ Message Quorum… (支持 @Agent)                    [+] [↑]│  |
| ───────────────────────────────── |  ╰─────────────────────────────────────────────────────────╯  |
| ⌘ 终端与 Agents                   |                                                               |
| ● Quorum 在线                  ⚙️ |                                                               |
+-----------------------------------+---------------------------------------------------------------+
```

#### 2.1 左侧边栏的融合细节
1. **顶部区（Top Bar）**：
   - macOS 原生红黄绿交通灯（中心位于 `Y=23px`，行高 `46px`），右侧为 `+` 按钮（可快速发起新会诊或重新扫描本机 Agent）。
   - 下方为 OpenMausBot 同款圆角 `Search` 搜索框（`h-8 rounded-full bg-inset px-3 text-[13px]`），支持即时过滤会话与 Agent。
2. **头像位 100% 替换为 `Agent HUD` 状态圆环**：
   - 每一行（高 `54px`，`rounded-xl`，内边距 `8px`，图文间距 `10px`）左侧的头像容器，直接挂载我们的 **Agent HUD 状态圆环组件**：
     - **外环**：由 `quorum-status` 驱动的五态颜色（`busy` 绿 `#3ddc84`、`waiting` 黄 `#ffd23f`、`failed` 红 `#ff453a`、`done` 绿、`idle` 暗轨 `#ffffff1f`）与活跃线程分段弧。
     - **内圈**：`idle` 空闲时渲染**原厂高辨识度多色 Logo**（Claude、DeepSeek、ChatGPT、OpenCode、Pi、Quorum）；处于 `busy / waiting / done` 时**自动变身为活体 Canvas Bot 小机器人动画**（含 Claude Clawd 精灵表动画与呼吸律动）。
     - **角标**：`waiting` 态在圆环右下角点亮 `8px` 橙色等待圆点（`#e9a16d` + `2px` 背景描边）。
3. **条目构成与点击路由（核心交互）**：
   - **第一项（置顶主会话）**：**`Quorum`（跨厂商会诊中心）**
     - 左侧为 Quorum 品牌徽章 + HUD 环（反映群主巡检状态与全局活跃线程数），右侧显示最新一条会诊动态与时间。
     - **点击后**：右侧主舞台展示 **1:1 复刻 OpenMausBot 的会话页面**。
   - **下方列表（本机自动检测到的 Agent）**：
     - 启动时由主进程 `host-discovery.ts` 自动扫描本机已安装的 CLI Agent（`Claude Code`、`Pi`、`OpenCode`、`Codex`）、桌面应用（`DeepSeek Harness`、`Claude Desktop`）及已启用的网页版 AI。
     - 同一厂商的主交互身份（如 `claude-main`）与后台无头会诊身份（如 `claude-consult`）**聚合成同一行**。
     - **点击后**：**右侧保留 100% 原生展示**（不进聊天模拟页！CLI 类 Agent 自动按设置页选定的默认终端如 `Warp.app` 唤起并贴合窗口；桌面类贴合 `DeepSeek Harness.app`；网页类全屏渲染 `WebContentsView`）。
4. **折叠态（Rail 模式，`88px` 宽）**：
   - 当把侧边栏拖窄或按 `⌘B` 折叠时，文字与搜索框自动收起，变成 `agent-roster-avatar-only.png` 同款的 **`54×54px` 纯 HUD 圆环垂直列**，悬停 400ms 弹出毛玻璃状态详情卡片。
5. **底部区（Sidebar Footer）**：
   - 对齐 OpenMausBot 左下角结构：上方为「终端与 Agents」快捷入口行，最底行左侧显示 Hub/Quorum 在线状态点与名称，右侧为 `⚙️` 设置按钮。

---

### 3. 右侧会话页面 1:1 复刻 OpenMausBot 详细组件清单

当点击左侧置顶的 **Quorum** 进入会话页面时，右侧完全按 OpenMausBot 的 `ChatView.tsx` / `GroupView.tsx` 规范构建：

1. **顶部悬浮玻璃栏（`GlassBar edge="top"`）**：
   - 无传统通栏背景，内容滚动到顶部时自然淡出（`data-scroll-fade`）。
   - **左侧 `ChatHeadPill`**：`h-9 rounded-full bg-composer ring-[0.5px] ring-ink/10 shadow-float`，内含 `24px` Quorum 图标 + `14px font-medium` 标题 + 悬停滑出的 `ChevronRight`。
   - **右侧胶囊控制组**：
     - **参会成员头像叠放（`memberFaces`）**：显示当前在线/参会的 Agent 小头像（最多叠放 3 个 + `+N`，正在会诊的 Agent 头像带蓝色呼吸环 `ring-2 ring-accent/50`）。
     - **群主模型选择胶囊（`ModelPicker`）**：显示当前 Quorum 群主使用的模型（如 `Claude Sonnet 4.5 ⌄`），点击可快速切换。
     - **巡检 / 急停胶囊按钮**：平时显示轻量「巡检」胶囊；当有会诊或巡检正在运行时，出现 OpenMausBot 同款带实心方块图标的 `■ Stop` 急停胶囊按钮（`h-9 rounded-full border-hairline/40 bg-raised/60 px-3 text-[13px]`）。
2. **居中会话流（`.chat-column`，最大宽度 `60rem / 960px`）**：
   - **时间分隔戳（`DaySeparator`）**：居中 `12px font-medium text-ink-tertiary`（如 `Today 2:21 PM`），静默超过 15 分钟自动插入新时间戳。
   - **发言者头部（`PeerLabel` / `ClusterLabel`）**：
     - 每组 Agent 消息气泡上方显示：`20px` **原厂品牌 Logo 圆形头像** + `13px font-semibold` 厂商色名称（如 `Claude Code`、`DeepSeek`）+ `12px text-ink-tertiary` 动作描述（如 `· 请求了会诊` / `· 群主派单`）。
   - **跨 Agent 会诊折叠条与侧边抽屉（1:1 复刻 `PeerExchange.tsx`）**：
     - 当 Agent A 向 Agent B 发起含长篇上下文包的会诊请求时，主会话流不被大段代码刷屏，而是渲染为一行紧凑的 `PeerCompactRow`（`rounded-xl bg-card px-3 py-1.5 text-[14px] text-ink-secondary`：`▸ Claude Code 向 DeepSeek 发起会诊：关于异步轮询断联防御…`）。
     - 点击可展开详情，下方显示 `收起` 与 `💬 查看完整会诊往来`；点击后从窗口右侧滑出 `440px` 宽的 `PeerExchangeView` 独立抽屉，清晰展示该 `thread_id` 下双方的完整来回问答与上下文包！
   - **内联审批与决策卡片（1:1 复刻 `approval-card.png`）**：
     - 当群主 Quorum 发出 `escalate`（升级给人拍板）、`suggest` 提议，或 `manual` 网页中继等待人工贴回答案时，在对话流中直接渲染圆角卡片（`rounded-xl bg-composer ring-[0.5px] ring-ink/10`），提供清晰的选项行（`A / B / C` 或 `采纳 / 驳回`）与内联回复框 `Type your own answer`。
   - **代码块与表格（`One reply is one bubble`）**：
     - 气泡内的 Markdown 代码块与表格不另起刺眼底色，统一用 `1px hairline` 描边 + 微弱透明度底色嵌在同一个 `#1f1f1f` 气泡内，右上角悬停出现轻量复制按钮。
3. **底部悬浮胶囊输入框（`SIMPLE_COMPOSER`）**：
   - 位于 `.chat-column` 底部居中，`rounded-[22px]`（折行变 `18px`），`bg-composer ring-[0.5px] ring-ink/10 p-2 shadow-composer`。
   - 左侧支持输入文本与 `@` 呼出浮层选择目标 Agent，右侧为 `28px` (`size-7 rounded-full bg-ink/[0.06]`) 附加按钮与高对比度圆形发送按钮。

---

## 第二部分：深度吸收 T3 Code 的 Agent 互联通信技术

通过对 `refs/t3code`（特别是 `docs/orchestration-v2/orchestrator-mcp-server.md`、`thread-lineage-and-context-transfer.md`、`docs/user/outside-agents.md`、`docs/internals/providers.md` 及 `packages/provider-*`）的源码级拆解，T3 Code 之所以能让 Claude Code、Codex、Cursor、Grok、OpenCode、Pi 等 10+ 种异构 Agent 无缝协同，核心在于以下 **6 项互联技术**。我们将它们分阶段引入 Quorum Hub：

### 1. T3 Code Agent 互联架构全景图

```mermaid
flowchart TD
    subgraph ExternalAgents["异构 Agent 运行时 (Warp 内 CLI / 桌面端 / 子进程)"]
        Claude["Claude Code (HTTP MCP / stdio)"]
        Codex["Codex (双 MCP 注册: 普通 + direct 等待)"]
        Pi["Pi (动态 RPC Extension 绕过 60s 超时)"]
        OpenCode["OpenCode (每线程独立 MCP 条目隔离)"]
        DSH["DSH / ACP 兼容 Agent"]
    end

    subgraph HubMCP["Quorum Hub 统一编排网关 (127.0.0.1:7676/mcp)"]
        Auth["McpSessionRegistry\n动态会话凭据: (env, parentThread, agentInstance, session)"]
        Toolkit["OrchestratorToolkit (MCP 工具表面)\n· orchestrator_capabilities\n· delegate_task / task_status / task_cancel\n· thread_launch / thread_send / thread_read / thread_wait\n· submit_output (JSON Schema 强校验)"]
    end

    subgraph CoreEngine["ThreadManagementService & ContextHandoffService"]
        Lineage["Thread Lineage & ContextTransfer\n(subagent_spawn / subagent_result / provider_handoff)"]
        Worktree["Git Worktree 隔离器\n(isolation: 'shared' | 'worktree')"]
        Wakeup["响应式唤醒与插话引擎\n(SendMode: auto / queue / steer / restart)"]
        Handoff["PortableContextHandoff\n(16k token 预算确定性摘要 + 原文指针)"]
    end

    Claude & Codex & Pi & OpenCode & DSH <-->|"Bearer Session Token"| Auth
    Auth --> Toolkit
    Toolkit --> Lineage & Worktree & Wakeup & Handoff
```

---

### 2. 从 T3 Code 吸收的六大核心互联技术点与落地方案

#### 技术点 ①：从“静态 Token stdio 垫片”升级为“会话级 Scoped HTTP MCP 网关”
- **T3 Code 做法**（`McpHttpServer` + `McpSessionRegistry`）：
  - Hub 直接暴露原生 HTTP MCP 端点 `http://127.0.0.1:7676/mcp`（同时保留 stdio 垫片兼容老客户端）。
  - 每次拉起或配对一个 Agent 会话时，`McpSessionRegistry` 签发绑定了 **`(parentThreadId, agentInstanceId, sessionId, capabilities, runtimeMode)`** 的动态 Bearer Token（支持空闲过期与进程退出即吊销）。
- **对 Quorum 的价值**：
  - 服务端收到 MCP 调用时**自动从 Token 上下文识别调用方是谁、处于哪个父线程、权限天花板是什么**，彻底杜绝 Agent 伪造身份或丢失父子线程链路。

#### 技术点 ②：针对各异构 Agent CLI 特性的差异化 MCP 注入（解决超时与冲突坑）
T3 Code 在 `packages/provider-*` 中针对不同厂商 CLI 的怪癖做了专门适配，Quorum 可直接复用其成果：
1. **Pi 的 RPC 扩展桥接（绕过 60s 硬超时）**：
   - T3 Code 发现 Pi 原生 `mcp.json` 有 60 秒请求超时，会导致长耗时会诊被强行中断。
   - **借鉴方案**：参考 `packages/provider-pi/src/server/mcpExtensionSource.ts`，生成轻量扩展脚本并通过 `pi --extension <cache>/quorum-mcp-extension.ts` 注入，在扩展内直接走 HTTP `/mcp` 并透传 `AbortSignal`，同时利用 Pi 的 `tool_search` 按需暴露工具以节省上下文。
2. **Codex 的双入口拆分（防止 Code Mode 30s 脚本轮询）**：
   - Codex 的 Code Mode 会在 30 秒后把普通工具调用转成脚本循环轮询，白白烧毁上下文。
   - **借鉴方案**：向 Codex 注册两个指向同一 Hub 的条目：`quorum`（日常非阻塞工具）与 `quorum-direct`（仅含 `delegate_task` 与 `thread_wait`，声明 `omit_tools_from = ["code_mode", "deferred"]`），强制长耗时等待走直接调用。
3. **OpenCode 的线程级 MCP 隔离**：
   - OpenCode 的 MCP 配置是目录级的，同一目录下多个会话会互相覆盖连接。
   - **借鉴方案**：在 OpenCode 2.x 下为每个活动会话注册独立的 `quorum-<threadId>` 条目，并通过 session permission 禁止跨线程混用。
4. **Warp 中外部手工启动的 Agent（Outside Agents 接入）**：
   - 用户在 Warp 终端里直接手敲启动的 `claude` 或 `codex`，通过 `claude mcp add --transport http quorum http://127.0.0.1:7676/mcp`（或我们现有的 `install` 命令）接入后，自动获得跨项目 `thread_launch`、`thread_send`、`thread_wait`、`thread_read` 能力。

#### 技术点 ③：从“一次性只读问答 (`ask_agent`)”升级为“支持 Worktree 隔离的 `delegate_task` + 多轮追问 `thread_send`”
Quorum 目前的 `ask_agent` 每次都拉起一个只读（`--disallowedTools Edit,Write`）且用完即焚的无头进程，既不能动手验证代码，也不能针对回答继续追问。吸收 T3 Code 的双层工具模型后：
1. **能力自省 `orchestrator_capabilities`**：
   - Agent 发起委派前先调用一次，获取本机当前已安装、已登录、可调用的 Agent 实例清单、推荐模型（精简 Top 列表 + `search`）以及它们各自支持的 `runtimeModes`，避免盲目派单给未配密钥的 Agent。
2. **支持 Git Worktree 物理隔离的 `delegate_task`**：
   - 参数支持 `role`（`implementation | research | review | design | test | general`）与 **`isolation: "shared" | "worktree"`**。
   - 当 `isolation: "worktree"` 时，Hub 自动在 `.agent-hub/worktrees/<taskId>` 基于当前 HEAD 切出独立 Git Worktree 并在其中启动被求助的 Agent！这样**被求助的 Agent 不再局限于“只读动嘴”，而是可以在隔离 Worktree 里真改代码、跑测试、产出 commit/diff**，完全不会弄脏主 Agent 正在编辑的工作区！
   - 子 Agent 仅接收传入的 `task` 与 `role` 说明，不拷贝父线程的冗长历史。
3. **基于 `childThreadId` 的多轮追问与四态发送（`thread_send`）**：
   - 每个 `delegate_task` 都会持久化返回 `childThreadId`（以及底层的 provider `session_id`）。
   - 如果求助方对第一轮答复还有疑问，直接调用 `thread_send(threadId: childThreadId, message: "继续追问...", sendMode)`，Hub 通过 `--resume <session_id>` 唤醒同一个子会话继续作答！
   - 支持 T3 Code 的四态 `sendMode`：
     - `auto`：空闲则直接启动，运行中则排队或插话；
     - `queue`：排在当前正在运行的 Turn 之后作为下一轮；
     - `steer`：若目标运行时支持中途注入，直接把补充指令推进正在运行的 Turn；
     - `restart`：中断当前走偏的 Turn 并用新指令立即重开。

#### 技术点 ④：响应式唤醒（Reactive Wakeup）与子任务反向提问上浮（Pending Question Routing）
- **禁止轮询（No-Polling Contract）**：
  - `delegate_task(mode: "wait")` 若在超时时间内未完成，不会杀死子任务，而是返回 `{ status: "running", waitTimedOut: true, next: "wait_for_wakeup" }`。
  - 借鉴 T3 Code 的系统提示词规范（`orchestrationInstructions.ts`），严禁模型使用 `sleep` 或循环调 `task_status` 轮询；子任务结束时由 Hub 自动唤醒父线程或 `steer` 注入结果。
- **子 Agent 阻塞提问自动上浮**：
  - 当被委派的子 Agent 在执行中遇到需要确认的问题（`user_input_request`）时，Hub 不会让它在后台静默卡死，而是立即中断父线程的 `wait`（返回 `hasPendingQuestion: true`）或向父线程发送通知，由父 Agent 调用 `pending_request(action: "read" | "respond")` 直接代答，或呈现在右侧 OpenMausBot 会话页的内联 `QuestionCard` 上交由人类拍板。

#### 技术点 ⑤：结构化结果契约（`outputSchema` + `submit_output`）
- 发起会诊或委派任务时，调用方可传入 JSON Schema（`outputSchema`，例如要求返回固定格式的 `findings[]` 列表或决策枚举）。
- Hub 在被求助 Agent 的提示词末尾自动追加结构化提交指令；被求助 Agent 结束前调用 `submit_output` 工具提交 JSON，Hub 校验通过后才标记为有效输出，校验失败则立即返回具体字段错误让其当场修正。

#### 技术点 ⑥：跨厂商便携上下文接力（`PortableContextHandoff`）与幂等 `clientRequestId`
- **跨厂商无缝换脑（Provider Switching & Fork Handoff）**：
  - 借鉴 T3 Code 的 `ContextHandoffServiceV2`（`docs/internals/context-handoffs.md` & `docs/user/portable-handoffs.md`）：当用户在会话中把任务从 Claude 移交给 DeepSeek 或 Codex 时，不需要调用大模型慢吞吞生成摘要，而是**在 16,000 token 预算内确定性地提取**：原始需求、最近的问答对、关键命令执行结果与修改过的文件名（长条活动压缩为 240 字符以内），并附上 `<quorum-thread://thr_xxx>` 引用链接。接手的 Agent 可随时调用 `thread_read` 按游标分页读取被省略的原文。
- **权限天花板（Privilege Ceiling）与幂等键（`clientRequestId`）**：
  - 任何子任务或跨线程调用的权限模式（只读 / 需审批 / 自动执行）不得高于发起方；
  - 所有工具支持 `clientRequestId`，同一会话内重试相同 `clientRequestId` 直接返回已有事务收据，防止网络超时重试产生双份孤儿线程。

---

## 第三部分：分阶段落地路线图（Step-by-Step）

我们将上述【OpenMausBot 前端 1:1 复刻 + HUD 融合】与【T3 Code 互联技术升级】规划为 5 个清晰可验收的阶段：

| 阶段 | 模块 | 核心交付内容 |
| :--- | :--- | :--- |
| **Phase 1** | **外壳瘦身、毛玻璃与本机自动探测** | 1. Electron 主窗口开启 macOS 原生 `vibrancy` 毛玻璃，剥离 `node-pty` 与 `xterm.js`。<br>2. 实现 `host-discovery.ts`：自动检测本机终端工具（**Warp** / iTerm2 / Ghostty / Terminal.app）与已安装 Agent（Claude Code / Pi / OpenCode / Codex / DSH）。<br>3. 设置页支持选择默认终端（默认选中 Warp）与管理 HUD 展示列表。 |
| **Phase 2** | **左侧边栏 1:1 复刻 OpenMausBot × Agent HUD 头像** | 1. 落地 OpenMausBot Midnight/Daylight 色彩与 Geist 字体 Token。<br>2. 复刻 OpenMausBot 侧边栏（支持 `280px` 展开态与 `88px` 折叠 Rail 态、顶部交通灯 + 搜索框 + 底部设置栏）。<br>3. 将每一行的头像位替换为 **Agent HUD 状态圆环 + 活体 Canvas Bot 动画**（置顶为 Quorum 会诊主群，下方为本机检测到的各 Agent）。 |
| **Phase 3** | **右侧会话页 1:1 复刻 OpenMausBot & 原生 Agent 视图联动** | 1. 点击置顶 Quorum 行：右侧展示 1:1 复刻 OpenMausBot 的会话页（顶部悬浮 `GlassBar` + `ChatHeadPill` + 模型/巡检/急停胶囊；中部 `.chat-column` + `18px` 连续聚合气泡 + 原厂品牌 Logo 头像 + `PeerExchange` 会诊折叠条与右侧 `440px` 详情抽屉 + 内联审批/提问卡；底部 `22px` 悬浮胶囊输入框）。<br>2. 点击其他 Agent 行：右侧保留 100% 原生展示（CLI 类按默认终端如 `Warp` 唤起并贴合窗口；桌面类贴合 `DSH`；网页类全屏 `WebContentsView`）。 |
| **Phase 4** | **T3 Code 互联技术（上）：HTTP MCP 网关、能力发现与多轮会话** | 1. Hub 升级 `/mcp` HTTP 端点 + `McpSessionRegistry` 动态会话鉴权。<br>2. 落地 `orchestrator_capabilities`、`delegate_task`（含 `clientRequestId` 幂等、权限天花板）、`task_status`、`task_cancel`。<br>3. 支持会话 `session_id` 持久化与 `thread_send`（`auto / queue / steer / restart` 四态多轮追问）+ `thread_read` 分页读取。 |
| **Phase 5** | **T3 Code 互联技术（下）：Worktree 隔离、结构化输出与跨厂商接力** | 1. `delegate_task` 支持 `isolation: "worktree"`（自动切出独立 Git Worktree 供被委派 Agent 安全改代码跑测试）。<br>2. 落地 `outputSchema` + `submit_output` 结构化结果校验与子任务 `Pending Question` 反向提问上浮。<br>3. 落地 Pi 动态扩展桥接（绕过 60s 超时）、Codex 双入口注入与 `PortableContextHandoff` 跨厂商上下文接力。 |
