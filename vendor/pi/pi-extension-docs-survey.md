# Pi 扩展技术文档调研

调研对象：Pi agent harness（`earendil-works/pi`）官方扩展/自定义体系文档
本地快照：`/Users/wweiqi/Downloads/pi-main`，`main` @ `4270522473e677ddba7b093caa0064a3df51d459`（2026-10-12 00:23Z），包版本 `1.1.0`
调研日期：2026-10-12
方法：本地 `packages/coding-agent/docs/` 全量阅读（37 篇 / 7065 行）+ `src/core/extensions/types.ts` 源码抽取 + 在线 `pi.dev/docs/latest` 可达性与内容关键词校验

---

## 1. 结论

有，而且是一套**分层、成体系、以文档+类型+示例三件套交付**的官方扩展文档，不是单页说明。

评级（分轴打分，各自独立）：

| 维度 | 评级 | 依据 |
|---|---|---|
| 覆盖面 | A | 七种自定义机制各有专页，扩展 API 的 41 个事件、30+ 注册方法、跨模式限制、数值上限全部成文 |
| 约束明确度 | A- | 大量硬数字与"必须/不得/唯一"级措辞，且明确区分"只通知"与"可改写/可否决"事件 |
| 权威源单一性 | B | 没有 typedoc 式 API reference，精确签名要回落到 2273 行的 `types.ts`；文档自称"以导出声明为准" |
| 可发现性 | B+ | 在线文档 14 个扩展相关页全部 200 可达，quickstart 有决策表；但没有 API 索引页、没有事件全量枚举页 |
| 版本一致性 | B | 在线 `latest` 与本地未发布 `main` 内容基本同步（10 个新 API 关键词全部命中），但本次仅做关键词存在性校验，未逐行 diff |
| 上手摩擦 | A- | `jiti` 直跑 TS 无需编译，80 个受 CI 检查的示例，一条 `pi --extension <file>` 即可加载 |

一句话：把 Pi 当"可改装主机"来写的官方说明书是齐的；缺的是"IDE 级 API 手册"那一层，官方明确让你去读类型定义。

---

## 2. 文档在哪里

### 仓库内（源头）

`/Users/wweiqi/Downloads/pi-main/packages/coding-agent/docs/`，37 个 Markdown，共 7065 行。与扩展直接相关的 14 篇：

| 文件 | 行数 | 职责 |
|---|---|---|
| `extensions.md` | 274 | 扩展核心文档（本文第 4-6 节） |
| `mcp.md` | 272 | MCP 服务器配置、exposure、OAuth、资源工具 |
| `codemode.md` | 228 | 模型自写 JS 调工具的沙箱规范 |
| `rpc-extension-ui.md` | 200 | RPC 模式下扩展 UI 的转发协议与降级表 |
| `settings.md` | 171 | 全部设置项（含资源列表、内置扩展开关） |
| `custom-provider.md` | 173 | Provider 扩展 |
| `packages.md` | 129 | Pi package 打包与分发 |
| `sdk.md` | 147 | TypeScript SDK 内嵌 |
| `virtual-models.md` | 114 | 虚拟模型/路由 |
| `themes.md` | 138 | 主题 JSON 规范 |
| `skills.md` | 93 | Skill（Agent Skills 规范实现） |
| `prompt-templates.md` | 59 | Prompt 模板 |
| `tui.md` | 125 | 终端组件与渲染约束 |
| `slash-commands.md` | 60 | 内置命令 + 资源如何加命令 |
| `configuration.md` | 47 | 用户/项目配置目录矩阵 |
| `security.md` | 99 | project trust 的边界与优先级 |
| `cli.md` | 333 | 资源相关 flag、package 命令、MCP 命令、四种模式 |

### 在线

`https://pi.dev/docs/latest/<page>`，逐页探测全部 200：`extensions` `packages` `skills` `prompt-templates` `themes` `tui` `custom-provider` `virtual-models` `codemode` `mcp` `sdk` `rpc-extension-ui` `configuration` `quickstart`。

没有 `llms.txt`（`https://pi.dev/llms.txt` 与 `/docs/latest/llms.txt` 均 404）。没有独立的 API reference 站点。

### 权威类型源

- 事件/上下文/工具/结果类型：[`packages/coding-agent/src/core/extensions/types.ts`](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/extensions/types.ts)（2273 行）
- TUI 公开导出：`packages/tui/src/index.ts`
- 加载器实现：`src/core/extensions/loader.ts`（876 行）、`runner.ts`（1560 行）

文档在 `extensions.md` 第 88 行明确写："精确的事件、上下文、工具和结果类型请使用 `extensions/types.ts` 的导出声明"。

### 示例

- `packages/coding-agent/examples/extensions/`：**80 项**（含 9 个目录级完整包），CI 类型检查
- `packages/coding-agent/examples/sdk/`：14 个编号示例（01-minimal → 14-codemode-mcp）
- `packages/coding-agent/examples/rpc-extension-ui.ts`：与 `rpc-demo.ts` 配对，演示 RPC UI 协议
- Pi 自己吃自己的狗粮：仓库根 `.pi/extensions/` 有 4 个（`import-repro.ts` `prompt-url-widget.ts` `redraws.ts` `tps.ts`），另有 `.pi/skills/`（3 个 skill，含 `interactive-testing.md`、`release.md`）、`.pi/prompts/`、`.pi/npm/`、`.pi/git/`

### 包市场

`pi-package` 关键词让 npm 包进入官方 gallery：https://pi.dev/packages 。可选 `pi.image` / `pi.video` 字段用于 gallery 预览。

---

## 3. 官方分层：先选最弱的机制

`quickstart.md` 的"Choose how to customize Pi"是官方推荐入口，原则原文是"Start with the least powerful mechanism that meets your need"：

| 需求 | 机制 | 是否需要代码 |
|---|---|---|
| 某目录的常驻指令 | `AGENTS.md`（context file） | 否 |
| `/` 菜单复用一段 prompt | Prompt template（Markdown + frontmatter） | 否 |
| 按任务加载指令 + 附属脚本/参考文件 | Skill（`SKILL.md` 目录） | 否 |
| 可执行的工具/命令/事件处理/拦截 | **Extension**（TS 模块） | 是 |
| 自定义终端组件/覆盖层 | Extension + pi-tui | 是 |
| 接入不支持的模型服务 | Provider extension | 是 |
| 把以上打包分发 | Pi package（npm / git / 本地路径） | 是 |

`index.md` 进一步把"自动化/嵌入"分成四条并列路径：print 模式、JSON 事件流模式、RPC 模式、TypeScript SDK。四者的分工写得很直白：同进程用 SDK，跨语言或隔进程用 RPC/JSON。

一个容易忽略的点：**内置功能本身就是扩展**。`codemode`、`tool_search`、MCP、`llama` 都是 built-in extension，名字是 `builtin:mcp`、`builtin:llama.cpp`、`builtin:codemode`、`builtin:tool-search`，可以在 `pi config` 的 Built-in 里关掉，或在 settings 里用 `-builtin:mcp` 关掉。第三方扩展注册同名的 `/mcp`、`codemode`、`tool_search` 即**替换**内置实现。

---

## 4. Extension API 全表面（从 `types.ts` 抽取）

### 4.1 扩展形态

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  pi.registerCommand("hello", {
    description: "Show a greeting",
    handler: async (name, ctx) => { ctx.ui.notify(`Hello, ${name || "world"}!`, "info"); },
  });
}
```

factory 可同步可异步；异步 factory 会**阻塞启动**直到完成，这是为了让你在启动期注册 provider / 拉配置。用 `jiti` 加载，TS 不需要单独编译。

### 4.2 事件：41 个

`pi.on(event, handler)` 返回取消订阅函数。按用途分组（名称为源码字面量）：

| 组 | 事件 |
|---|---|
| 信任与资源 | `project_trust` `resources_discover` |
| 会话生命周期 | `session_start` `session_shutdown` `session_info_changed` `session_before_switch` `session_before_fork` `session_before_compact` `session_compact` `session_compact_failed` `session_before_tree` `session_tree` |
| Agent 循环 | `before_agent_start` `agent_start` `agent_end` `agent_before_settle` `agent_settled` `turn_start` `turn_end` |
| 消息 | `message_start` `message_update` `message_end` |
| 工具 | `tool_call` `tool_result` `tool_execution_start` `tool_execution_update` `tool_execution_end` |
| 上下文变换 | `context` `context_with_system` |
| Provider 请求链 | `before_provider_request` `before_provider_headers` `after_provider_response` `provider_stream_event` |
| 输入与命令 | `input` `user_bash` |
| 选择与缓存 | `model_select` `thinking_level_select` `cache_warming_decision` |
| UI | `ui_prompt_start` `ui_prompt_end` |
| MCP | `mcp_servers_change` |

有返回类型（可改写/可否决）的事件：`context` `context_with_system` `before_agent_start` `turn_end` `message_end` `tool_call` `tool_result` `user_bash` `input` `cache_warming_decision` `session_before_*` `project_trust`。其余为通知型。

### 4.3 `pi.*` 方法（按类别）

| 类别 | 方法 |
|---|---|
| 事件 | `on(...)` |
| 工具 | `registerTool()` `getActiveTools()` `getAllTools()` `setActiveTools()` |
| 命令/快捷键/flag | `registerCommand()` `registerShortcut()` `registerFlag()` `getFlag()` `getCommands()` |
| 消息与条目 | `sendMessage()` `sendUserMessage()` `appendEntry()` `setSessionName()` `getSessionName()` `setLabel()` |
| 渲染器 | `registerMessageRenderer(customType, renderer)` `registerEntryRenderer(customType, renderer)` `registerToolRenderer(resolver)` `registerMarkdownTransformer(transformer)` |
| Provider | `registerProvider(Provider)` / `registerProvider(name, ProviderConfig)` `unregisterProvider(name)` |
| MCP | `registerMcpServer(name, config)` `unregisterMcpServer(name)` `getMcpServers()` |
| 虚拟模型 | `registerVirtualModel(def)` `unregisterVirtualModel(provider, id)` |
| 模型/思考 | `setModel(model)` `getThinkingLevel()` `setThinkingLevel(level)` |
| 杂项 | `exec(command, args, options)` `getSettings()` `pi.events`（扩展间事件总线） |

### 4.4 上下文对象

`ExtensionContext`（所有 handler 都拿到）提供：工作目录、`ctx.mode`（`"tui" | "rpc" | "json" | "print"`）、`ctx.ui`、`ctx.sessionManager`、`ctx.modelRegistry`、`ctx.signal`、`ctx.tools`，方法 `abort()` `shutdown()` `compact()` `getContextUsage()` `getSystemPrompt()` `hasPendingMessages()` `isIdle()` `isProjectTrusted()`。

`ExtensionCommandContext`（只有命令 handler 拿到）额外有：`entryId` `sessionPath` `targetId` `waitForIdle()` `reload()` `newSession()` `switchSession()` `fork()` `navigateTree()` `getSystemPromptOptions()`。**原因文档写明了**：这些操作从生命周期 handler 调用会死锁 runtime，所以只给命令。`ReplacedSessionContext` 用于会话替换后。

`ctx.ui` 共 27 个成员：`select` `confirm` `input` `editor` `custom` `notify` `setStatus` `setWidget` `setTitle` `setHeader` `setFooter` `setWorkingIndicator` `setWorkingMessage` `setWorkingVisible` `setHiddenThinkingLabel` `setToolsExpanded` `getToolsExpanded` `getEditorText` `setEditorText` `pasteToEditor` `getEditorComponent` `setEditorComponent` `addAutocompleteProvider` `onTerminalInput` `getTheme` `setTheme` `getAllThemes`。

跨模式可用性是**显式表格**（`rpc-extension-ui.md`）：RPC 模式下 `custom()` 返回 `undefined`，`setHeader/setFooter/setWorkingIndicator/addAutocompleteProvider/setEditorComponent/setToolsExpanded/onTerminalInput` 等为 no-op，`getEditorText()` 返回 `""`，`setTheme()` 返回 `{ success: false, error: "Theme switching not supported in RPC mode" }`；四个对话框方法走 `extension_ui_request` / `extension_ui_response` 配对 id 的阻塞协议，客户端不需要跟踪 timeout（Pi 侧到期自动以 `undefined` 解析）。JSON 与 print 模式无 UI。

### 4.5 工具定义

`ToolDefinition` 要素：`name`、面向模型的 `description`、TypeBox 参数 schema、`execute()`、可选 `renderCall` / `renderResult` / `renderShell`、`outputSchema`、`exposure`、`namespace`、`annotations`、`prepareLoadout`、`execution`（顺序 vs 并行）、`exposeSessionEnvironment`。辅助导出 `defineTool()`。

结果契约：`content`（给模型）+ `details`（渲染与状态重建）；`structuredContent` 只在声明 `outputSchema` 时存在，给 codemode 脚本等程序化调用者。

---

## 5. 关键约束与数字（速查表）

生命周期：

- factory 里**不得**起进程/socket/watcher/定时器；从 `session_start` 起长生命周期资源；`session_shutdown` 里做**幂等**清理。
- `agent_before_settle` 是最后的可操作边界（可追加条目并要求一次续跑）；`agent_settled` 只通知。
- `user_bash` handler 返回 `undefined` 才向下一个 handler 传播；handler 抛错 = **拦截**该命令，不回退本地执行。
- `provider_stream_event` 在归一化前触发、只读、不持久化；handler 按流顺序 await，**慢 handler 会拖慢整个流**。
- 并行工具调用之间**不得**假设兄弟调用存在。

嵌套调用（`ctx.executeTool`）：

- `toolCallId` 形如 `<parent id>/<n>`，带 `parentToolCallId`；不产生 transcript 条目。
- 记录有界：单调用参数 >8 KiB 或单工具结果 >32 KiB 被省略，最多保留 256 条，丢失内容时标 `complete: false`。
- 嵌套结果 usage 逐层上卷到调用方 tool result。

工具执行：

- 只有从 `execute()` **抛异常**才算失败；返回对象不算错误。要"带数据的失败"就返回 `isError: true`。
- `terminate: true` 仅当该批所有已完成工具都同意终止时使用。
- 改文件的工具应把整个读-改-写包进 `withFileMutationQueue()`。
- 大结果要截断并告诉模型去哪读全文。
- 字符串参数用 `StringEnum`（Google API 兼容性要求）；`Type.Union([Type.Literal...])` 在 Google 上不行。

exposure 五档：

| 值 | 行为 |
|---|---|
| `direct`（默认） | 活跃时既声明给模型又可被调用 |
| `model-only` | 声明给模型，永不可被工具调用（编排型、问用户型） |
| `codemode` | 注册即可被脚本调用并被 `codemode` 列出；除非显式激活否则不声明给模型 |
| `deferred` | 同 `codemode`，但不被 codemode 列出，由 `tool_search` 召回并激活 |
| `hidden` | 注册但不可达；工具无法注销，只能这样撤回 |

`annotations` 走 MCP 语义：`readOnlyHint` / `destructiveHint` / `idempotentHint` / `openWorldHint`，缺省按 MCP 默认（非只读、可能破坏性、可达开放世界），**不校验**，仅供权限扩展决策。`extensions.md` 直接给了一段"照 Codex 审批范围做确认"的 `tool_call` 代码。

MCP：默认 per-request `timeout` 60s（progress 通知会重置）；HTTP 408/429/5xx 重试 2 次；首个 prompt 只为含 `direct` 工具的 server 等最多 10s；server 日志写 `~/.pi/agent/mcp.log`，超过 5 MB 转 `mcp.log.1`；文本结果 >20 KB 用 `…N chars truncated…` 中间挖空并存全文到临时文件；server 名只允许字母数字 `_` `-`，工具名 `mcp__<server>__<tool>`，非标识符字符转 `_`，冲突加 hash。

codemode：`max_output_tokens` 默认 10000；输出超 16777216 字符或超 100000 次 `text()/image()/console` 调用即失败；VM 256 MB；`codemode.inlineBudget` 默认 3000 est. token；`store()` 单值 ≤262144 JSON 字符、总量 ≤1048576；`classify()/generateImages()` 每脚本最多 4 个并发；脚本里 `bash` 的 `output` 可达 1 MiB（首尾各留 512 KiB），不受模型侧 2000 行/50KB 限制；脚本不能启动另一个 codemode 脚本；等待永不定型的 promise 立即失败（无定时器）。

设置默认值（与扩展相关的）：`defaultTools` = `read,bash,edit,write`；`tuiMode` = `fullscreen`；`showHardwareCursor` = `false`；`cacheWarming` = `streaming`（仅当模型声明 cache lifetime 且预估省 ≥$0.05 才暖）；`compaction.reserveTokens` = 16384，`keepRecentTokens` = 20000；`enableSkillCommands` = `true`。

---

## 6. 加载位置、trust 与优先级

### 6.1 目录矩阵

用户级（`<agent-dir>` 默认 `~/.pi/agent`，可用 `PI_CODING_AGENT_DIR` 覆盖）：`extensions/` `skills/` `prompts/` `themes/` `settings.json` `keybindings.json` `mcp.json` `models.json` `auth.json` `SYSTEM.md` `APPEND_SYSTEM.md` `AGENTS.md`/`AGENTS.override.md`/`CLAUDE.md`。

项目级：`.pi/extensions/` `.pi/skills/` `.pi/prompts/` `.pi/themes/` `.pi/settings.json` `.pi/mcp.json` `.pi/SYSTEM.md` `.pi/APPEND_SYSTEM.md`。

另有 Agent Skills 通用位置 `~/.agents/skills/` 与 `.agents/skills/`（后者从 cwd 向上找，遇仓库根停）。

Skill/Prompt 用直接文件与递归目录发现；Prompt 的常规目录**只加载直接 `.md` 子项**；Extension 接受直接 TS/JS 文件或含 `index.ts`/`index.js` 的子目录。

### 6.2 project trust

被 trust 门控的清单（`security.md`）：`.pi/settings.json`、`.pi/mcp.json`、`.pi/extensions`、`.pi/skills`、`.pi/prompts`、`.pi/themes`、`.pi/SYSTEM.md`、`.pi/APPEND_SYSTEM.md`、项目 `.agents/skills`。空的 `.pi` 目录本身不需要 trust。

决策优先级（原文顺序）：1) CLI `--approve` / `--no-approve`；2) 用户级与命令行扩展处理 `project_trust` 事件——**第一个返回 yes/no 的扩展拥有决策权**；3) `~/.pi/agent/trust.json` 里当前目录或最近祖先的已保存决定（用规范路径）；4) `defaultProjectTrust` 设置，默认 `"ask"`。

文档直说的边界：`sessionDir` 在 trust 解析前就被读取，拒绝也无法撤销那次查找；trust **不限制**启动后的工具访问；context file（AGENTS.md/CLAUDE.md）与 trust 无关照常加载；print/JSON/RPC 无法弹提示，此时 `always` 加载受保护资源、`ask`/`never` 跳过；"看 transcript、用 project trust、review 改动，这些加起来不构成安全边界"。

补充：只有个人扩展和显式命令行扩展能参与 `project_trust`（它们先于项目扩展加载）。`builtin:*` 扩展在 trust 解析后加载，因此**不能**处理 `project_trust`。

### 6.3 settings 资源列表与过滤

`extensions` `skills` `prompts` `themes` 四组数组，支持 `!pattern` 排除、`+path` 精确包含、`-path` 精确排除；用户级与项目级列出的资源都会加载；`packages` 的对象形式可按资源类型再过滤（省略=全放，`[]`=该类型全不放）。内置扩展用 `-builtin:<name>` 关，`--no-extensions` 一并关掉内置，`-e builtin:<name>` 显式加载一个。

`pi config` 用于交互式启停已发现资源与内置扩展，Tab 切换个人/项目作用域。

---

## 7. 分发：Pi package

一个 package 是普通目录或 npm 包。最简形式是约定目录 `extensions/ skills/ prompts/ themes/`；需要指向别处或过滤时用 `package.json` 的 `pi` 清单（数组接受 glob 与排除，点开头或符号链接的资源根要直接列出）。

依赖规则是文档里最硬的一段：Pi 宿主提供 `@earendil-works/pi-ai`、`pi-agent-core`、`pi-coding-agent`、`pi-tui`、`typebox` 五个包，必须在 `peerDependencies` 里以 `"*"` 声明且**不得打包**；放进 `dependencies` 会产生物理副本，在编译后 ESM 里绕过 Pi 的模块映射，造成重复 class/registry/初始化——Pi 会给出扩展警告。本地路径 package 不被安装或改写，其依赖树是作者的责任。已安装 package 用**各自独立的 module root** 加载，不能假设两个 package 共享一个依赖实例。

来源四种：`npm:@scope/name@1.0.0`、`git:github.com/org/repo@v1`、裸 URL（按 git 处理）、本地路径。带版本的 npm 与 git tag/commit 都是 pinned，`pi update` 会 reconcile checkout 但不会移动已配置的 ref。身份识别规则：npm 按包名，git 按去掉 ref 的仓库 URL，本地按解析后的绝对路径——避免同一 package 经等价声明加载两次。

命令：`pi install <source>`、`pi list`、`pi remove|uninstall <source>`、`pi config`、`pi update [--extensions|--models|--all|--force|--self]`、`--local/-l` 写项目声明、`-e/--extension` 单次试用不入 settings。

---

## 8. 其余三种"轻量自定义"的规范要点

Skill：实现 [Agent Skills 规范](https://agentskills.io/specification)。启动时把 name/description/path 注入 system prompt，**不注入全文**；模型自行判断是否读 `SKILL.md`，可能漏读，可用 `/skill:name` 强制；`disable-model-invocation: true` 只允许显式命令；`enableSkillCommands` 控制是否出现在命令发现（手敲仍有效）。字段：`name` `description` `license` `compatibility` `metadata` `allowed-tools`（标注 experimental） `disable-model-invocation`。name ≤64 字符、小写字母数字连字符、不得首尾或连续连字符；description ≤1024。描述要写"做什么 + 何时用"，"Helps with PDFs" 这类被点名批评。格式非法或声明了却没 description 的 skill 不加载；重名保留先发现的并告警。

Prompt template：文件名即命令名；frontmatter `description`（省略则取首个非空行）、`argument-hint`（`<>` 必填、`[]` 可选）；替换语法 `$1` `$@`/`$ARGUMENTS` `${1:-default}` `${@:-default}` `${@:N}` `${@:N:L}`；类 shell 引号；扩展先在 `input` 事件看到原始输入，同名扩展命令优先。

Theme：`system`（默认，从终端调色板派生，正文保持 ≥4.5:1 WCAG 对比）、`dark`、`light`，或自定义 JSON。选择格式支持 `"light/dark"` 自动对；主题名不得含 `/`；`system` 是保留名。文件字段 `$schema` `name`(必填) `appearance` `vars` `colors`(必填) `export`，**严格模式**：自定义色只能放 `vars`，`colors`/`export` 下的自定义键与额外顶层元数据会被拒。颜色六种写法：`#0af`/`#00aaff`、`oklch()`、`okhsl()`、256 色索引、`vars` 引用、`""`（终端默认）。Pi 解析链式引用，缺失或循环引用使主题失效；HTML 导出把 OKHSL 转十六进制。5 个可选色有继承回退（`scrollbarTrack`→`muted` 等）。终端颜色查询最多等 100 ms。

---

## 9. 三个进阶扩展面

Virtual model：`registerVirtualModel({provider, id, name, thinkingLevels, route, contextWindow, maxTokens, input})`，在 `/model`、`--model`、scoped models、settings 里与普通模型一样可选。"选择"与"派发"两套值严格分开——`model_change`/`thinking_level_change` 记录选择，每条 assistant message 记录物理 provider/api/model/thinkingLevel，因此跨物理模型回放等同手动切换。`route(request, ctx)` 每请求执行，`request.reason` ∈ `user | continuation | retry | direct`；返回 `previous`（续跑）或 `failed`（重试）能保住 prompt cache 与 thinking signature，换模型会掉缓存。`state` 必须是 JSON 可序列化、按 session branch 存储、能活过 compaction、`direct` 请求无 state 且忽略其返回。虚拟模型不能路由到虚拟模型；`unregisterProvider()` 不会移除虚拟模型，要用 `unregisterVirtualModel`。完整示例 `jev-router.ts`。

Custom provider：两种注册形态——完整 `Provider`（原生 auth/filtering/discovery/refresh/stream）或 legacy `ProviderConfig`。**refresh 契约不同**：完整 Provider 返回 void，靠 `context.publish({update})` 安装自有模型状态后由同步 `getModels()` 暴露；legacy `refreshModels` 返回混合操作的模型列表，由 Pi 替换并持久化。自定义 `streamSimple` 有 6 条硬性步骤（建 assistant message → 请求建立后发且仅发一个 `start` → 平衡地发 text/thinking/tool-call 并更新 block → 定稿 usage/cost/content/stopReason → 恰好一个终态 `done`/`error` 并关闭流 → 取消转为 aborted），且必须实现 `SimpleStreamOptions` 的三个 hook：`onPayload`、`onResponse`、`onProviderStreamEvent`，否则行为与内置 provider 不一致。文档明确警告：token/refresh token/authorization header/完整 provider 响应**绝不入日志**；上下文溢出只能在守卫过的 `message_end` 里归一化成 `context_length_exceed`，不要把限流和瞬时故障伪装成溢出。测试清单 10 项，并建议改写 `packages/ai/test` 下的内置 provider 测试套件而不是只靠手敲 prompt。

Codemode：QuickJS-on-WASM 沙箱，无 Node API/文件系统/网络/定时器，唯一能力是调注入的工具与 `models`。脚本全局：`tools.<name>` `text()` `image()` `console.log` `exit()` `store()/load()` `ALL_TOOLS` `searchTools(query,{limit,namespace})`（BM25，默认 limit 8） `describeTool()` `describeNamespace()` `models`。工具名里非法字符转 `_`。返回值按工具类型分化（有 outputSchema 的给结构化值、MCP 给 `CallToolResult`、`read` 给文本或 image block、其余给文本）。`codemode.mode = on|only` 决定活跃工具是否从模型视野里隐藏。

---

## 10. 示例库怎么用

`examples/extensions/README.md` 给的运行方式是 `pi --extension examples/extensions/permission-gate.ts`，或复制到 `~/.pi/agent/extensions/` 让自动发现。README 按能力分类：Lifecycle & Safety（`permission-gate.ts` `project-trust.ts` `protected-paths.ts` `dirty-repo-guard.ts` `sandbox/` `gondolin/`）、Custom Tools（`todo.ts` `hello.ts` `tool-override.ts` `dynamic-tools.ts` `structured-output.ts` `truncated-tool.ts` `subagent/`）、Commands & UI（`preset.ts` `plan-mode/` `handoff.ts` `rpc-demo.ts` `timed-confirm.ts` `doom-overlay/` 35 FPS 常驻覆盖层）、Resources（`dynamic-resources/` 走 `resources_discover`）、Messages（`event-bus.ts` 走 `pi.events`）、Providers（`jev-router.ts` 走 `registerVirtualModel`）、External Deps（`with-deps/`）。`extensions.md` 的"Examples and reference"按 integration point 指回这些文件，`tui.md` 也指了 6 个组件类示例。

另有行为类示例：`snake.ts` `tic-tac-toe.ts` `space-invaders.ts` `rainbow-editor.ts` `modal-editor.ts` `custom-header.ts` `custom-footer.ts` `widget-placement.ts` `overlay-test.ts` `overlay-qa-tests.ts` `working-indicator.ts` `status-line.ts` `titlebar-spinner.ts` `notify.ts` `bookmark.ts` `session-name.ts` `summarize.ts` `trigger-compact.ts`（100k token 触发压缩）`auto-commit-on-exit.ts` `git-checkpoint.ts` `git-merge-and-resolve.ts` `github-issue-autocomplete.ts` `ssh.ts` `interactive-shell.ts` `inline-bash.ts` `input-transform.ts` `input-transform-streaming.ts` `entry-renderer.ts` `built-in-tool-renderer.ts` `message-renderer.ts` `system-prompt-header.ts` `claude-rules.ts` `hidden-thinking-label.ts` `minimal-mode.ts` `debug-provider.ts`（`provider_stream_event` 观测器）`reload-runtime.ts` `file-trigger.ts` `model-status.ts` `qna.ts` `question.ts` `questionnaire.ts` `commands.ts` `tools.ts` `doom-overlay/`。

---

## 11. CLI 与环境变量（扩展开发会用到的）

资源类 flag：`-e/--extension <path>`（可重复，支持文件/目录/`builtin:mcp`）、`-ne/--no-extensions`（关掉发现+配置+内置，但显式 `-e` 仍加载，官方例子 `pi -ne -e builtin:mcp` = 只保留内置 MCP）、`--skill`/`-ns`、`--prompt-template`/`-np`、`--theme`/`--use-theme`/`--no-themes`、`-nc/--no-context-files`。资源路径只对本进程生效，相对路径从 cwd 解析。

工具类：`-t/--tools`、`-xt/--exclude-tools`（在**所有**其他选择之后应用，含 MCP）、`-nbt/--no-builtin-tools`、`-nt/--no-tools`、`--no-mcp`。

其他：`-a/--approve`、`-na/--no-approve`、`--offline`（等价 `PI_OFFLINE=1`）、`--no-env`（`pi-test.sh` 支持，清掉全部 provider 环境变量）。`-h` 的帮助里**包含已加载扩展注册的 flag**，且"未知短选项会被拒绝"。

相关环境变量：`PI_CODING_AGENT_DIR` `PI_CODING_AGENT_SESSION_DIR` `PI_PACKAGE_DIR` `PI_OFFLINE` `PI_SHARE_VIEWER_URL` `PI_TELEMETRY` `PI_SKIP_VERSION_CHECK` `PI_CACHE_RETENTION` `PI_HARDWARE_CURSOR` `PI_HYPERLINKS` `PI_PROGRAM_STATUS` `PI_IMAGE_PROTOCOL` `PI_TRUE_COLOR` `PI_TUI_ESC_TIMEOUT`（SSH 下默认 100ms，否则 10ms）、`PI_TUI_WRITE_LOG`（抓原始 ANSI 流做渲染诊断，出自 `tui.md`）、`VISUAL`/`EDITOR`。进程标记 `AI_AGENT=pi`、`PI_CODING_AGENT=true` 会传给子进程，但**不经 SDK 设置**，也不是 session 级。注入给 LLM 可调 `bash`/`powershell` 的会话变量：`PI_SESSION_ID` `PI_SESSION_FILE`（ephemeral 时不设） `PI_PROVIDER` `PI_MODEL` `PI_REASONING_LEVEL`——只注入工具调用，不注入用户的 `!`/`!!` 命令；自定义工具可用 `exposeSessionEnvironment: false` 关闭；注入发生在 spawnHook 之前。

---

## 12. 这套文档的缺口（实测出来的）

1. **没有集中 API reference**。精确签名只能读 `types.ts`（2273 行）。文档自己也这么说，所以这算设计选择而非疏漏，但对不熟悉 TypeScript 阅读的人摩擦最大。
2. **事件缺全量枚举页**。`extensions.md` 只展开讲其中十几个，并写"完整校验与顺序契约请使用导出的事件声明"——41 个事件名要靠源码 grep 才能拿全（本文第 4.2 节就是这么来的）。
3. **快捷键几乎没有产品文档**。`pi.registerShortcut()` 在全部 37 篇文档里只出现一次（`extensions.md` 集成点表格的一行），没有参数说明也没有示例段落。`keybindings.md` 只讲用户侧 `keybindings.json` 的 action→key 映射、键位语法和优先级规则，**完全不覆盖**扩展如何注册快捷键。
4. **仓库 `AGENTS.md` 引用了不存在的常量**（实测）：`AGENTS.md:27` 要求"禁止硬编码按键，把默认值加进 `DEFAULT_EDITOR_KEYBINDINGS` 或 `DEFAULT_APP_KEYBINDINGS`"，但这两个名字在 `main` 快照里**全局零命中**（`grep -rl` 在 `packages/` 下无结果）。真实存在的键位默认源是 `packages/tui/src/keybindings.ts` 的 `TUI_KEYBINDINGS`、`packages/coding-agent/src/core/keybindings.ts` 的私有 `APP_KEYBINDINGS` 与导出 `KEYBINDINGS`（后者把 `TUI_KEYBINDINGS` 展开后按平台覆盖若干 `defaultKeys`）。也就是说这条规则要照做，得先靠读源码找到正确的落点。
5. **`PI_TUI_WRITE_LOG` 未收进 `environment-variables.md`**，只在 `tui.md` 出现一句（实测 `grep -c` 在两文件中分别是 0 和 1）——环境变量清单与专题文档之间存在不一致。
6. **跨模式限制分散**。`ctx.hasUI` / `ctx.mode` 的用法在 `extensions.md`，逐方法的 RPC 降级表在 `rpc-extension-ui.md`，两处要对照读才能知道某个 `ctx.ui` 方法在非 TUI 下的行为。
7. **没有扩展脚手架**。文档里没有 `pi init` / `pi new` / `pi create` 之类的命令（37 篇全文检索零命中），起步靠复制示例文件。
8. **Schema 迁移未完成**。Unreleased 里写着配置 schema 迁到 `https://pi.dev/schemas/*.schema.json`、theme schema 路径变化，本地快照的 `themes.md` 已指向新址；在线 `latest` 是否同步这一条我没逐行核对。

---

## 13. 给你的最短上手闭环（针对当前源码快照）

```bash
cd /Users/wweiqi/Downloads/pi-main
# 1. 写一个最小扩展（放用户目录，避开项目 trust）
#    ~/.pi/agent/extensions/hello.ts
# 2. 单次加载试跑，不用装 package 也不用编译
./pi-test.sh --extension ~/.pi/agent/extensions/hello.ts
# 3. 会话内 /reload 重读发现到的资源
# 4. 类型不确定时直接看权威源
#    packages/coding-agent/src/core/extensions/types.ts
```

要碰 `codemode` / `tool_search`：它们是 built-in extension 且**默认注册为 inactive**，用 `defaultTools: ["+codemode"]` 或 `pi --tools +codemode` 开。SDK 场景更要注意：SDK session **不加载**内置扩展，得手动把 `createCodemodeExtension()` / `createToolSearchExtension()` / `createMcpExtension()` 塞进 `DefaultResourceLoader` 的 `extensionFactories`，并因为 MCP 在 `session_start` 连接而调用 `session.bindExtensions()`。

一个和你当前状态直接相关的提醒：`~/.pi/agent/auth.json` 现在是空的，扩展里任何会调模型的东西（`ctx.modelRegistry.streamSimple()`、`models.classify()`）都需要先 `/login` 或恢复旧凭据才能验证。

---

## 14. 验证记录

已实际验证：

- 本地 37 篇文档的行数与清单（`wc -l`）；14 篇扩展相关文档全文读过（`extensions` `packages` `skills` `prompt-templates` `themes` `tui` `configuration` `slash-commands` `custom-provider` `virtual-models` `sdk` `mcp` `codemode` `settings`）。
- 事件名/方法名/UI 成员名清单来自 `src/core/extensions/types.ts` 的静态抽取（`grep`/`awk`），非推测。
- 在线 14 个 `pi.dev/docs/latest/*` 页面 HTTP 200；`/llms.txt` 404。
- 在线 `latest` 的 extensions 正文含 `provider_stream_event`、`prepareLoadout`、`registerVirtualModel`、`registerMcpServer`、`cache_warming_decision`、`context_with_system`、`agent_before_settle`、`nestedCalls`、`structuredContent`、`exposure`（10/10 命中）。
- `examples/extensions/` 80 项、`examples/sdk/` 14 项、`.pi/extensions/` 4 项来自目录列举。
- 另外 6 篇（`rpc-extension-ui` `security` `cli` `environment-variables` `keybindings` `examples/extensions/README`）的要点由并行子代理按同一份原文抽取，我复核了其中若干条与文件路径的一致性，但未逐字重读全文。

交付前抽查复核（逐条命令命中确认）：

- `examples/sdk/` 实际 14 个 `.ts`；`examples/extensions/` 实际 80 项。
- `pi -ne -e builtin:mcp` 的说法出自 `docs/cli.md:197`；`pi mcp login [--timeout <seconds>]` 默认 300 秒出自 `docs/cli.md:328`。
- `StringEnum`（Google API 兼容）出自 `examples/extensions/README.md:186`；`session.bindExtensions()` 出自 `docs/sdk.md:116`。
- `exposeSessionEnvironment` 在 `src/core/tools/bash.ts` 与 `src/core/tools/powershell.ts` 中存在。
- `PI_TUI_WRITE_LOG` 在 `environment-variables.md` 命中 0 次、在 `tui.md` 命中 1 次。
- `registerShortcut` 在 `docs/` 下只被 `extensions.md` 提到（集成点表格一行），`keybindings.md` 命中 0 次。
- `DEFAULT_EDITOR_KEYBINDINGS` / `DEFAULT_APP_KEYBINDINGS` 在 `packages/` 下命中 0 次，仅在根 `AGENTS.md:27` 出现；实际键位默认源为 `packages/tui/src/keybindings.ts` 的 `TUI_KEYBINDINGS` 与 `packages/coding-agent/src/core/keybindings.ts` 的 `APP_KEYBINDINGS`(私有) / `KEYBINDINGS`(导出)。

未验证：

- 在线文档正文与本地 Markdown 的逐行差异（只做了关键词存在性检查）。
- 扩展示例的实际运行结果（没有对任何模型发过 prompt，本次调研 0 token 消耗）。
- `rpc-extension-ui` 的 JSON 字段名是否与 `packages/protocol` 的当前版本完全一致。

---

## 15. 来源

官方文档（在线）：

- [Extensions](https://pi.dev/docs/latest/extensions)
- [Quickstart / Choose how to customize Pi](https://pi.dev/docs/latest/quickstart)
- [Pi Packages](https://pi.dev/docs/latest/packages)
- [Skills](https://pi.dev/docs/latest/skills)
- [Prompt Templates](https://pi.dev/docs/latest/prompt-templates)
- [Themes](https://pi.dev/docs/latest/themes)
- [Terminal UI](https://pi.dev/docs/latest/tui)
- [Custom Providers](https://pi.dev/docs/latest/custom-provider)
- [Virtual Models](https://pi.dev/docs/latest/virtual-models)
- [Codemode](https://pi.dev/docs/latest/codemode)
- [MCP Servers](https://pi.dev/docs/latest/mcp)
- [SDK](https://pi.dev/docs/latest/sdk)
- [RPC Extension UI](https://pi.dev/docs/latest/rpc-extension-ui)
- [Pi 文档首页](https://pi.dev/docs/latest)
- [Pi package gallery](https://pi.dev/packages)
- [Theme JSON schema](https://pi.dev/schemas/theme.schema.json)
- [Agent Skills specification](https://agentskills.io/specification)

仓库内权威源与本地副本：

- [src/core/extensions/types.ts](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/extensions/types.ts)（本地 `packages/coding-agent/src/core/extensions/types.ts`，2273 行）
- [packages/tui/src/index.ts](https://github.com/earendil-works/pi/blob/main/packages/tui/src/index.ts)
- 本地 `packages/coding-agent/docs/`、`packages/coding-agent/examples/extensions/`、`.pi/extensions/`
- 示例：[Anthropic skills collection](https://github.com/anthropics/skills)、[Pi skills collection](https://github.com/badlogic/pi-skills)
