# Pi 工作机理与运行机制（内部原理笔记）

调研日期：2026-10-12
代码基线：`/Users/wweiqi/Downloads/pi-main`，`main` @ `4270522473e677ddba7b093caa0064a3df51d459`（包版本 1.1.0 + 未发布改动）
方法：核心热路径由我本人逐行精读（`packages/agent/src/agent-loop.ts`、`packages/agent/src/types.ts`、`packages/ai/src/utils/transcript.ts`、`packages/coding-agent/src/core/agent-session.ts` 关键段、`packages/coding-agent/src/core/sdk.ts` 装配段），并逐条 grep 复核关键常量；外围子系统（pi-ai 全量、扩展运行时、会话/压缩、TUI）由并行代理精读后我对代表性结论回源复核。文末列出复核清单与未验证项。

阅读约定：所有路径相对 `/Users/wweiqi/Downloads/pi-main/packages/`。

---

## 1. 三条主线设计

理解 pi 只要抓住三件事，其余都是这三件事的推论。

**一，转录（transcript）是唯一权威，系统提示与工具声明都是转录里的普通消息。**
`AgentContext` 只有两个字段：`messages` 和 `tools`（`agent/src/types.ts:502-507`）。没有 `systemPrompt` 字段暴露给 provider——`StreamFn` 的契约注释写死了这一点："the system prompt and tool declarations are carried by the transcript's system messages, never by `context.systemPrompt` or `context.tools`"（`agent/src/types.ts:22-32`）。系统提示词、工具增删都以 append-only 的 system 消息进入转录，请求前按顺序回放得到当前状态。

**二，运行循环与产品层之间是"钩子链"，扩展系统全靠挂在这些钩子上实现。**
低层循环 `agentLoop` 提供 8 个可替换回调（`beforeToolCall` / `afterToolCall` / `transformContext` / `convertToLlm` / `prepareRequest` / `prepareNextTurn` / `finishTurn` / `getSteeringMessages` / `getFollowUpMessages`）。产品层 `AgentSession` 用统一的"`previous = this.agent.X; this.agent.X = async (...) => { ...调用 previous... }`"模式逐层包装（`coding-agent/src/core/agent-session.ts:788, 887, 900, 1768, 1788`），每个扩展事件就是其中一层。这意味着**扩展能力不是特例机制，而是同一条钩子链上的普通节点**。

**三，一切对外行为都靠"落盘 + 重放"复现，不靠内存状态。**
会话是 append-only 的 JSONL 树，进程重启、分支、fork、压缩、跨模型接力都从条目重放得到同样的上下文。副作用最小化：模型可见状态 = f(条目序列, 活跃叶子)。

---

## 2. 包分层与依赖

自下而上（依赖方向即阅读顺序）：

| 层 | 包 | 行数 | 职责 |
|---|---|---|---|
| 基座 | `chord` | 8.9k | 与 pi 无关的应用组合运行时：facet/service、复制状态、delta、远程 service 边界 |
| 传输 | `ai` | 27.2k | 统一多 provider LLM API：模型目录、鉴权、流归一化、成本、image/classifier |
| 运行时 | `agent` | 2.5k | 低层 agent 循环 + `Agent` 状态机（就 6 个文件，是全文最值得读的一层） |
| 持久 | `durable` | 24.8k | 实验：会话/轮次/工具调用/自有状态先落盘再展示 |
| 执行沙箱 | `codemode` | 3.1k | QuickJS-on-WASM，模型自写 JS 调工具 |
| 协议 | `mcp` | 3.2k | 自研 MCP 客户端（stdio + streamable HTTP + OAuth） |
| UI | `tui` | 19.5k | 差分渲染终端组件库 |
| 产品 | `coding-agent` | 86.2k | CLI/SDK/会话/扩展/压缩/打包，几乎全部产品语义 |
| 远端 | `protocol` `client` `server` `env` | 各 1-2k | 实验性远程会话栈 |
| 观测 | `telemetry` | 0.9k | 厂商中立埋点契约 |

一个反直觉点：**`coding-agent` 依赖 `tui`，即使你只用 SDK 不用终端**。因为工具渲染器、主题、扩展 UI 类型都在那条链上。

---

## 3. 一次 turn 的完整路径（核心热路径）

入口有两条：`agentLoop(prompts, ...)` 带新 prompt 启动，`agentLoopContinue(...)` 用于重试/续跑（`agent-loop.ts:38-100`）。后者有一条硬校验：**上下文末尾不能是 assistant 消息**（`:81-83`、`:139-141`），否则 provider 会拒——这个约束在续跑路径上被显式守卫。

### 3.1 双层循环结构

```
外层 while(true)：处理"本该停止但来了 follow-up"
  内层 while(hasMoreToolCalls || pendingMessages)：一次 turn = 一条 assistant 回复 + 它的工具批次
    prepareNextTurn → 追加分派消息 → prepareRequest → streamAssistantResponse
    → 工具批次 → finishTurn → turn_end
```

内层每轮的顺序（`agent-loop.ts:183-298`）：

1. **`prepareNextTurn(lastCompletedTurn)`**：返回 `{context?, messages?, model?, thinkingLevel?}` 快照替换运行时状态。注释明确它可能很慢（压缩就在这里跑），所以**跑完之后要再捞一次 steering 队列**（`:201-206`）——这个细节是为了解决"压缩期间用户输入了新消息"。
2. **追加分派消息与待处理消息**，每条都 `declareToolChanges` 后发 `message_start`/`message_end`（`:211-216`）。注意顺序：先在转录里落定，再发请求。
3. **`prepareRequest({context, model, thinkingLevel}, signal)`**：每次 provider 请求前必调，**包括第一条**。只允许改 context/model/thinkingLevel，不轮询队列（`types.ts:266-271`）。产品层用它做虚拟模型路由与压缩阈值复检（见 3.4）。
4. **`streamAssistantResponse`**（`:381-469`）。
5. **错误/中断即硬退出**：`stopReason` 为 `error` 或 `aborted` 时，调 `finishTurn` → `turn_end` → `agent_end` 直接 return（`:245-256`）。扩展的 `finishTurn` 无法把失败轮次救活。
6. **工具批次**：`stopReason === "length"` 时**整批不执行**，全部转成错误结果（`:471-503`）。原因写在注释里：截断响应的流式参数由"best-effort JSON 抢救解析器"补全，可能解析校验都通过但**语义不完整**，没有一个安全可执行。
7. **`finishTurn` 决定去留**：`{action:"end"}` 立刻结束且不轮询队列；`{action:"continue"}` 保证至少再发一次 provider 请求（若工具结果/steering/follow-up 本来就要发一次，则不额外多花一次请求），这就是 `agent_before_settle` 能"要求一次续跑"的实现基础（`types.ts:149-158`）。

外层在 `agent_end` 前的判定（`:301-318`）：先看 follow-up 队列，其次看尚未兑现的 `explicitContinuation` 决定，都没有才真正结束。

### 3.2 流式响应如何写进转录

`streamAssistantResponse` 的转换链：`transformContext`（AgentMessage→AgentMessage，扩展的 `context` 事件挂这里）→ `convertToLlm`（AgentMessage→LLM Message，自定义条目在此转成 user/toolResult 或被过滤）→ `normalizeContext`（把 `systemPrompt`/`tools` 折成首部 system 消息）→ 解析 key（`getApiKey` 每次调用都重新解析，专门为了 OAuth 在长工具执行后过期，`:399-401`）→ `streamFunction`。

流事件处理有个值得注意的实现细节：`start` 事件时把 partial 消息 **push 进 `context.messages`**，后续每个 delta 都**原地替换最后一个元素**（`:417-440`），终态再用权威消息替换。所以内存转录在流式期间始终含有一条不完整消息，`agent.state.streamingMessage` 就是它。

### 3.3 工具批次的并发语义（精确）

`executeToolCalls`（`:508-523`）：只要批次里**有任一工具声明 `executionMode: "sequential"`**，整批降级串行。默认 `parallel`。

并行路径（`:586-660`）分三段：

- **preflight 是串行的**：对每个调用依次发 `tool_execution_start`、跑 `prepareArguments` → `validateToolArguments` → `beforeToolCall`（即扩展 `tool_call`，含权限门）。所以**权限决策不会并发交错**，且 `tool_call` handler 修改的 input 对同批后续 handler 可见。
- **execute 并发**：`Promise.all` 跑 `execute()` → `afterToolCall`（扩展 `tool_result`）→ 每个工具完成即发 `tool_execution_end`（**完成顺序**）。
- **toolResult 消息按 assistant 源顺序发出**（`:650-654`），即 `message_start`/`message_end` 是源顺序而 `tool_execution_end` 是完成顺序——两种顺序故意不同。

早停判定 `shouldTerminateToolBatch`：`finalizedCalls.length > 0 && 全部 result.terminate === true`（`:690-692`）。这解释了文档里那句"只有该批所有已完成工具都同意终止才终止"。

`afterToolCall` 的字段合并是**逐字段整体替换、无深合并**，且有一条容易被忽略的规则：`content` 被替换而 `structuredContent` 没提供 ⇒ **structuredContent 被删除**（`:884-895`，注释理由："结构化内容可能已与替换后的内容不匹配"）。文档里"脱敏 content 时要同时替换 structuredContent"就是这条的实现面。

### 3.4 产品层往钩子里塞了什么

`AgentSession`（`coding-agent/src/core/agent-session.ts`，4398 行）：

| 钩子 | 产品层用途 | 行号 |
|---|---|---|
| `beforeToolCall` | 派发扩展 `tool_call`；**不 catch**，异常直接上抛 → fail-closed | `:658-681` |
| `afterToolCall` | 派发扩展 `tool_result`，然后**在钩子之后**做图片归一化/缩放（这样扩展注入的图也会被缩放） | `:684-724` |
| `prepareRequest` | 用 `sessionManager.buildSessionProjection()` 重建权威上下文 → 虚拟模型路由（`reason` 取 `retry`/`user`/`continuation`，路由状态作为 custom entry 落盘）→ 按**路由后的物理模型**复检压缩阈值 → 必要时压缩后重新 prepare | `:787-844` |
| `finishTurn` | 派发 `turn_end` 边界（扩展可追加 `custom`/`context_edit`/`compaction` 条目并要求 `continue`），再串上游 `previousFinishTurn`；`end` 优先于 `continue` | `:886-896` |
| `prepareNextTurnWithContext` | 阈值压缩 → 重建 system prompt 选项（`selectedTools`/`toolSnippets`/`toolGuidelines`）→ `_preparePromptAndToolLoadout` 产出"只含变化 sections"的 system 补丁消息 | `:898-931` |
| `transformContext` | 两层投影：隐藏声明过滤（`prepareLoadout` 的 `hiddenDeclarations`）+ 强制系统提示（`before_agent_start` 返回 `systemPrompt` 时把整段折叠成一条头部 system，其余 system 丢弃） | `:1767-1802` |

`_recordSelection`（`:628-637`）的注释值得一读：它解释了为什么虚拟选择只能通过 `model_change` 条目记录而物理选择不能——assistant 消息只写物理模型，用消息判断会把每次 `prepareRequest` 的重定向都误记成一次选择变更。这类"为什么这样写"的注释是本库最好的教材。

### 3.5 SDK 装配（对你的内嵌方案直接相关）

`createAgentSession()`（`coding-agent/src/core/sdk.ts:191-`）顺序：`cwd`/`agentDir` 解析 → `ModelRuntime.create({authPath, modelsPath})`（**仅当显式传 `agentDir` 时才把 auth/models 路径改到该目录**，`:196-198`）→ `SettingsManager.create(cwd, agentDir)` → `SessionManager.create(cwd, getDefaultSessionDir(...))` → `DefaultResourceLoader.reload()` → 从既有会话恢复模型与思考档（校验 `hasConfiguredAuth`，失败给 `modelFallbackMessage`）→ 模型选择回落链（会话 → `defaultProvider/defaultModel` → 可用默认）→ 工具选择（`+name`/`-name` 修饰符语义与 `defaultTools` 一致）→ 把 provider 请求选项（timeout/maxRetries/websocket 连接超时/`transformHeaders`/`onPayload`/`onResponse`）与扩展事件缝在一起（`:340-389`）。

两个细节直接影响可靠性：
- `httpIdleTimeoutMs` 为 0 时映射成 `2147483647`（`:345-346`），"关闭超时"= 一个巨大值。
- 缓存预热只热**当前选中模型**的请求，且用一个前缀相等判断函数确认上下文没被路由/扩展改道（`cacheContextIsCurrent`，`:367-381`）——避免为永远不会复用的前缀烧钱。

### 3.6 单飞与队列

`Agent.prompt()` 若已在处理直接抛错，提示用 `steer()`/`followUp()`（`agent/src/agent.ts:373-376`）。两个队列各自有 `QueueMode`（`"all"` 全排空 / `"one-at-a-time"` 只取最旧一条，`:147-171`）。`waitForIdle()` 在**所有 awaited 事件监听器 settle 之后**才 resolve（`:346-350`），所以 `agent_end` 只是"最后一个事件"，不是"运行结束"。

---

## 4. 转录回放：提示词与工具声明的 delta 模型

`packages/ai/src/utils/transcript.ts` 是 pi 1.x 最重要的一小块代码（约 240 行）。

- `normalizeContext(context)` 是**唯一**产出 `TranscriptContext` 的入口，它带 brand，不能靠手搓对象伪造（`:30-34`）。
- `getCurrentTools(messages)`：按序回放所有 system 消息的 `toolsRemoved`/`toolsAdded`，Map 保序（`:58-66`）。
- `getCurrentSystemMessage(messages)`：把回放结果合成一条头部 system——`content` 依次拼接，`sections` 按名增删（值为 `null` 即删除），工具取当前集（`:73-96`）。
- `collapseSystemMessages` / `resolveTranscript(context, supportsMidConvoSystemMessages)`：provider 不支持会话中途 system 消息就折叠（Google/Bedrock 走这条路），支持就原位保留（Anthropic 把后续变更渲染成原位块、工具变更用 `tool_addition`/`tool_definition` 内联块）。
- `toToolDeclaration` 只保留 `name`/`description`/`parameters`/`constrainedSampling`，且 `declarationsEqual` 靠 **JSON 往返后的字符串相等**比较（`:123-142`）——注释说明这是为了不引入 deep-equal 依赖并保持 browser-safe。
- `getToolStateChanges(previous, current)`：定义变化 = 一次移除 + 一次新增（`:150-`）。

为什么这么设计（可推论）：把提示词/工具变更做成 append delta，历史前缀就不变，provider 的 prompt cache 命中得以保住；只有当 provider 无法表达"变更"时才退化成整段 checkpoint，代价是缓存失效——文档里"无法表达转换的 provider 会收到完整转录 checkpoint，可能使缓存前缀失效"正是这条实现的对外表述。

---

## 5. 会话持久化与投影（代理精读 + 我抽查）

- 文件：`~/.pi/agent/sessions/--<path>--/<时间>_<id>.jsonl`；首行 header（`type:"session"`, version 3, id, cwd, 可选 `parentSession`），其余每行一个条目，均带 8 位 hex `id` + `parentId`，构成 append-only 树。
- 活跃叶子 `leafId` 只是一个指针：`branch(id)` 只移动指针（`session-manager.ts:1579-1584`），`_appendEntry` 以当前 leaf 为父追加并推进（`:1191-1196`）。**被放弃的分支不需要删除、也不会被读**：`getBranch()` 从 leaf 沿 `parentId` 回溯到根（`:469-479`），兄弟子树自然不在路径上。这就是"别用遍历所有文件条目来重建状态"的原因。
- 上下文重建：`buildContextEntries()` 在路径上应用最新 `CompactionEntry`——compaction 自身 + `firstKeptEntryId` 起的非 system 条目 + compaction 之后的全部条目（`:476-512`）；`buildSessionProjection()` 再叠加 `context_edit`（`:543-573`）。
- `context_edit` 是**分支相对的后置编辑**：按 `targetId` 建 Map（后到覆盖），`replacement: null` 让目标产出 0 条消息，非 null 只替换 content 保留 role/metadata。
- display-only 内容：`pi.appendEntry()` → `custom` 条目，`sessionEntryToContextMessages` 对它返回 `[]`（`:118-132, 439-466`）⇒ 可被 `registerEntryRenderer` 显示但永不进模型上下文；要进上下文必须用 `custom_message`（`pi.sendMessage()`）。
- **"SessionManager 是权威"的实现方式**：每次请求前用投影覆盖 `context.messages`（`agent-session.ts:787-815`），所以给 `agent.state.messages` 赋值会被下一次投影替换掉——不是禁止写，而是**写了也没用**。
- **常规 JSONL 会话没有跨进程锁**（我抽查：`proper-lockfile` 出现在 `settings-manager.ts`、`auth-storage.ts`、`trust-manager.ts`、`extensions/mcp/oauth.ts`、`package-manager-cli.ts` 和 `src/experimental/*`，**不在 `session-manager.ts`**）。首次落盘用 `openSync(..., "wx")` 只防覆盖已存在文件，之后是纯 `appendFileSync`。含义：两个 pi 进程打开同一会话文件会交叉追加。有目录锁的是实验性 durable 路径（保护 `session.sqlite`），不是常规会话。

---

## 6. 扩展运行时（代理精读 + 我抽查）

路径相对 `coding-agent/src/`。

- **发现顺序**：项目 `.pi/extensions` → 全局 `<agentDir>/extensions` → CLI 配置路径（`core/extensions/loader.ts:849-873`）；目录先读 `package.json` 的 `pi.extensions` manifest，否则 `index.ts|js`；递归只下一层。
- **加载**：每个文件 `createJiti(import.meta.url, {moduleCache: false})` 后取 default 导出（`:559-590`）。三种解析形态：打包二进制/bundled Node 用 `virtual-modules.ts` 内嵌模块；TS 源码运行用 tsconfig paths；普通 Node 用别名表。`@earendil-works/*`（含旧 `@mariozechner/*`）都映射到宿主 dist 入口，且 `pi-ai` 根指向 compat 入口——**目的就是禁止扩展带自己的副本**，`resource-loader.ts:53-97` 会在检测到安装副本时报警告："installed copies can bypass the extension module mapping and create duplicate runtime classes/registries"。
- **注册时机**：`createExtensionRuntime()` 先建共享 runtime，所有 action 是抛错桩（"Extension runtime not initialized"）；factory 里的 `registerProvider/virtualModel/MCP` 走 `applyRuntimeChange`，**加载期入队、`commit()` 时批量应用**，之后 `runner.bindCore()` flush 并切成即时调用（`extensions/runner.ts:464-543`）。factory 失败则 `discard()` 回滚 loading 期的 event-bus 订阅。这解释了"异步 factory 可以安全地注册启动期需要的 provider"。
- **冲突**：同名 tool/flag 报 error 但**不阻止加载**，加载顺序决定优先级；`getAllRegisteredTools` 首注册胜出；命令重名自动 `name:2` 消歧。`replaceable` 的内置/builtin 扩展若与不可替换扩展重名 tool/command/flag，**整个被剔除**——第三方替换内置 `/mcp` 的机制就在这里（`resource-loader.ts:120-151`）。
- **分发**：处理器顺序 = 扩展加载序 + 扩展内 `on()` 注册序，且用 `snapshotEventHandlers` 取快照，分发中途的注册变更不影响本次。带返回值的事件用 `ExtensionHandler<E, R>` 的类型重载区分（`types.ts:1559-1636`），运行期只有 `emitXxx` 系列消费返回值。
- **错误语义不对称（重要）**：绝大多数 emit 内部 try/catch → `emitError` → UI 提示，流程继续；**`emitToolCall` 没有 catch**（`runner.ts:1246-1248`），异常上抛到 `prepareToolCall` 的 try（`agent-loop.ts:725-776`）变成 error tool result ⇒ **fail-closed，工具不执行**。这就是文档"user_bash handler 失败即阻断，而不是回退本地执行"这一类设计的同一根源。
- **reload**：`session_shutdown(reason:"reload")` → `oldRunner.invalidate()` → runtime 打 stale 标记并退订（`runner.ts:722-729`；`loader.ts:193-200`）。此后旧 `pi`/`ctx` 的**每个方法与 getter 都会 `assertActive` 抛错**（`runner.ts:877-955`）。所以 `await ctx.reload()` 之后不能用捕获的 ctx，会话替换后必须把后续工作放进 `withSession(新 ctx)`。
- **trust 两遍加载**：先 `setProjectTrusted(false)` 强制屏蔽项目资源、只装 user/global/CLI 扩展，对这份 preTrustExtensions 派发 `project_trust`，**首个返回 yes/no 的胜出**；裁决后才加载项目扩展（`resource-loader.ts:505-511`；`runner.ts:295-322`）。builtin 扩展被排除在 pre-trust pass 之外，所以不能处理 `project_trust`。原因：不能让被裁决对象参与裁决。
- **注销不对称**：有 `unregisterProvider/unregisterMcpServer/unregisterVirtualModel`，**没有 `unregisterTool`**——运行期不能卸载扩展，且转录可能仍引用该工具。补偿是 `exposure: "hidden"`（注册但不可达，激活无效，`setActiveTools` 忽略它），MCP 扩展正是用重注册为 hidden 来撤下掉线 server 的工具（`extensions/mcp/index.ts:446-463`）。

---

## 7. pi-ai：provider、鉴权与成本（代理精读）

- 请求链：`Models.stream()`（`ai/src/models.ts:877`）→ `normalizeContext` → `lazyStream`（同步返回流、异步装配）→ `requireChatProvider()` 按 `model.provider` 选 provider → `applyAuth()` → `provider.stream()`。API 实现按 `model.api` 从 map 派发，全部经 `lazyApi()` 懒加载（`api/lazy.ts:74-99`）。
- 事件归一化：每个 API 实现（`api/anthropic-messages.ts:571+`、`api/openai-completions.ts:303+` 等）自己解析 SSE/协议事件，统一成 `AssistantMessageEvent`（start / text_* / thinking_* / toolcall_* / done / error），usage 在 `message_start`/`message_delta` 捕获，成本 `calculateCost()` 按 `model.cost`（含阶梯与 1h 缓存写 2 倍）计算。
- **目录三层**：① `providers/data/<id>.json` 原始目录（gitignore，随包发布，本地快照需 `npm run hydrate:model-data` 生成——我实测踩过）；② 每 provider 一个 `<id>.models.ts` 薄壳，`import values from "./data/x.json" with {type:"json"}` 后 `flatten*ModelCatalog` 摊平，并用 `ChatModelCatalog` 类型从 JSON 字面量推导 `Model<api>` 联合类型；③ `models.generated.ts` 聚合 `MODELS/IMAGE_MODELS/CLASSIFIER_MODELS`。数据源是 models.dev / OpenRouter / Vercel AI Gateway / NVIDIA。
- **鉴权解析顺序**（`ai/src/auth/resolve.ts:33-93`）：显式 `overrides.apiKey` → 存储的 OAuth 凭据 → 存储的 api_key → **只有无存储凭据时**才走 ambient（env/AWS profile/ADC）。注释写明理由：有存储凭据即"凭据拥有该 provider"，**不做 env 静默回退**。OAuth 在剩余 <5 分钟时刷新，且在 credential-store 锁内双重检查、**先持久化再放锁**，刷新启动后忽略取消以防轮换出的 refresh token 丢失。
- pi-ai 本身不认识 `auth.json`：它只接受注入的 `CredentialStore`，默认 `InMemoryCredentialStore`；落盘由宿主（coding-agent 的 `AuthStorage`，路径 `getAgentDir()/auth.json`）实现。这层切分对内嵌方是好消息——你可以只提供自己的 store。
- 非 chat 操作：image/classifier 模型与 chat 同存于 data JSON（key 前缀 `image:`/`classifier:`），`Models.generateImages()`/`Models.classify()` 不 reject（错误进结果），`createProvider` 按 `model.api` 派发 `images`/`classifiers` map。llama.cpp 分类器无内置 provider，由 coding-agent 的 llama 扩展接线。

---

## 8. 压缩与 prompt cache（代理精读 + 我复核常量）

- 触发判据（我逐字读过）：`shouldCompact(contextTokens, contextWindow, settings)` = `enabled && contextTokens > contextWindow - reserveTokens`；`DEFAULT_COMPACTION_SETTINGS = {enabled: true, reserveTokens: 16384, keepRecentTokens: 20000}`（`coding-agent/src/core/compaction/compaction.ts:126-130, 265-270`）。
- token 估计：末条 assistant 的真实 usage + 其后消息按 chars/4 估（图按 `ESTIMATED_IMAGE_CHARS=4800`）；**若 usage 之后存在 `context_edit` 或新的 compaction，则弃用 usage 全量重估**（`:196-262`）——因为缓存前缀已失效。
- 切点在投影条目上反向累计到 `keepRecentTokens`，**绝不切在 toolResult 上**；单 span 超预算时走 split-turn：分别摘要"历史"与"本轮前缀"，用 `**Turn Context (split turn):**` 合并。
- `serializeConversation()` 只输出 `[User]/[Assistant]/[Assistant tool calls]/[Tool result]`，**thinking 块被省略**（`utils.ts:96-155`）。注释给出的理由是硬约束：重放的 thinking 常常不在实时上下文里，包含它会让摘要请求比它要概括的上下文还大从而失败。tool result 截断 2000 字符。摘要末尾附 `<read-files>/<modified-files>`，文件列表从上一次 pi 生成的 compaction details 继承。
- **cache warming**：`CACHE_WARMING_MINIMUM_EXPECTED_SAVINGS = 0.05`（美元，`core/cache-warmer.ts:20`，我复核）；`IDLE_CONTINUATION_PROBABILITY = 0.15`，注释注明"从自家使用数据测得，per-session 估计并不比这个常数更好"；刷新延迟 = TTL 的 90% 且保底 10 秒；安全窗 streaming 1h / idle 30min；warm 请求以 `maxTokens: 1` 重放，usage 以 `kind:"cache_warm"` 条目落盘、不进上下文；摘要类一次性请求强制 `cacheRetention: "none"`。
- 决策式：`expectedSavings = continuationProbability * missCost - warmCost`。这是少见的把"要不要花钱"写成可读常量的实现。

---

## 9. TUI 引擎（代理精读 + 我复核关键实现）

- **帧模型**：组件 `render(width)` 产出整篇 `newLines: string[]`，与上一帧 `previousLines` 做**整行字符串比较**求 firstChanged/lastChanged（`tui/src/tui-main-screen.ts:366-377`，我逐行读过）。**不是 cell 级差分**。变更行用 `\x1b[row;1H\x1b[2K` 重写；防闪烁靠 CSI 2026 同步输出包裹（`?\x1b[?2026h` / `l`，`:281-303`）。
- **节流**：`requestRender()` 用布尔去重 + `process.nextTick` 排程 + `MIN_RENDER_INTERVAL_MS = 16` 最小间隔（`tui.ts:518`，我复核）；键盘输入走 `requestImmediateRender` 绕过节流。
- **宽度正确性**：`visibleWidth` 有 ASCII 快路径，否则剥 CSI/OSC/APC + `Intl.Segmenter` 分字素，Mark/控制符 0 宽、RGI emoji 2、区域指示符保守 2、`eastAsianWidth` 判全角，结果进 512 条 FIFO 缓存。每行末尾追加 `\x1b[0m\x1b]8;;\x07` 复位样式与超链接 ⇒ **样式不跨行**，组件多行样式必须靠 `wrapTextWithAnsi` 的 `AnsiCodeTracker` 在换行处重放。超宽行**直接抛错并写 crash log**。
- **光标与 IME**（我复核）：聚焦组件在光标格发 `CURSOR_MARKER = "\x1b_pi:c\x07"`（零宽 APC，终端忽略，`tui.ts:196`），渲染后从视口内自底向上扫描、用 `visibleWidth(前缀)` 算列并剥掉标记，主屏相对移动、备用屏绝对定位。`showHardwareCursor` 为真时 `resolveFakeCursors` 删掉 marker 后的伪光标，只留终端硬件光标（这正是 main 上那条 breaking change）。容器必须把 `focused` 透传给 `Input`/`Editor`，否则子组件不发 marker，**中文/日文 IME 候选窗位置错**。
- **两种模式**：regular 渲染进主屏、scrollback 归终端、不捕获鼠标；fullscreen 进 1049h 备用屏并自持 ScrollView 视口，退出时把完整文档打回主屏。滚轮 `WheelScrollAccelerator`："auto" 在本地 macOS 恒 1 行/事件（系统已加速），其他平台按事件间隔平均 1..6 行，Alt+滚轮 ×5。
- **输入解析**：残余缓冲的纯 ESC 超时由 `resolveEscapeTimeoutMs` 决定——`PI_TUI_ESC_TIMEOUT` 优先，SSH 下 100ms，否则 10ms（`tui/src/terminal.ts:128-145`，我逐行读过，含注释理由：legacy Alt+key 是 ESC + 一个字节，高延迟传输需要更长重组窗）。终端能力回复（OSC 10/11/4/7501、XTVersion、Kitty APC）被识别后等终止符，flush 时把 Alt 键与控制串拆开，防 BEL 变成 Ctrl+G——这是文档里那个"颜色回复十六进制值泄漏进 prompt 并触发外部编辑器"的修复面。
- **overlay 合成**：`compositeTuiLine` 单遍取 base 前后段并继承 overlay 的 SGR 状态，段间插 `SEGMENT_RESET`。近期 bug 类：overlay 右缘恰在光标左侧时丢弃边界零宽 APC（含 CURSOR_MARKER），修法是保留 after 段起始的 `\x1b_` 序列。
- **缓存与失效**：组件级按 `(text, width)` 缓存行数组，宽度变化不需要显式失效（键含宽度）；**主题变化必须调 `invalidate()`**，它会遍历挂载根 + 全部 overlay。README 明确警告：把带色字符串长期存进应用状态是错的，因为 `invalidate()` 能重建但删不掉已嵌进状态里的旧 ANSI。

---

## 10. 数字速查（全部回源确认）

| 数字 | 含义 | 出处 |
|---|---|---|
| 16384 / 20000 | 压缩 reserveTokens / keepRecentTokens | `coding-agent/src/core/compaction/compaction.ts:126-130` |
| `contextTokens > contextWindow - reserveTokens` | 压缩触发判据 | 同上 `:265-270` |
| 4800 | 单张图的估算字符数 | `compaction.ts`（`ESTIMATED_IMAGE_CHARS`） |
| 2000 | 摘要里单个 tool result 的最大字符 | `compaction/utils.ts:94` |
| 0.05 USD | 缓存预热最小预期收益 | `core/cache-warmer.ts:20` |
| 0.15 | idle 时续跑概率常数 | `core/cache-warmer.ts:26` |
| 90% / ≥10s | 预热提前量（TTL 的 90%，保底 10 秒） | `core/cache-warmer.ts:29-32` |
| 1h / 30min | streaming / idle 预热安全窗 | `core/cache-warmer.ts:16-18` |
| 256 / 8KiB / 32KiB / 500 | 嵌套调用条数上限 / 单调用参数 / 总量 / 错误长度 | `core/nested-tool-calls.ts:26-31` |
| `<parent id>/<n>` | 嵌套调用 toolCallId 形式 | `core/nested-tool-calls.ts:189` |
| 16ms | TUI 最小渲染间隔 | `tui/src/tui.ts:518` |
| 10ms / 100ms | 本地 / SSH 的 ESC 重组窗口 | `tui/src/terminal.ts:128-145` |
| 512 | `visibleWidth` 全局缓存条数 | `tui/src/utils.ts:51` |
| `#`/8 位 hex | 会话条目 id（冲突回退全 UUID） | `core/session-manager.ts:277-284` |

---

## 11. 热路径上的设计不对称（第 15 节继续补充）

1. **`tool_call` 是 fail-closed，其他事件是 fail-open。** 扩展 handler 抛异常，绝大多数只上报不阻断；唯独工具调用门会阻断执行。做权限系统时这是可依赖的性质。
2. **常规会话无跨进程锁，但 settings / auth / trust / MCP OAuth 有。** 同目录并发跑两个 pi 是被上游工作流允许的（AGENTS.md 明确"多个 pi 会话同时跑在同一 cwd"），但那是各自开各自会话文件的约定，不是机制保护。
3. **`tool_execution_end` 是完成顺序，toolResult 消息是源顺序。** UI 与转录的顺序不一致是有意的，写渲染逻辑时必须按事件类型分别处理。
4. **工具无法注销，只能 hidden。** 转录可能仍引用它，所以"消失"在语义上不允许。
5. **给 `agent.state.messages` 赋值不报错，只是无效。** 下一次 `prepareRequest` 会用投影覆盖。这类"静默被覆盖"比抛错更危险。
6. **截断响应里所有工具调用一起失败**（`stopReason === "length"`），因为流式 JSON 抢救解析会产生"能解析、能校验、但语义不完整"的参数。这是我从注释里看到的、文档没写的行为。
7. **`waitForIdle()` ≠ `agent_end`。** 后者只是最后一个事件，前者要等所有 awaited 监听器 settle。SDK 里等错对象会读到半完成状态。

---

## 12. durable + chord：先落盘再展示

Chord 与 pi 无关（它不依赖任何 pi 包），是 pi 的"组合运行时"底座；durable 建在它上面。

### 12.1 chord 的四个原语

- **Facet** = `{id, setup(env)}` 的同步装配单元（`chord/src/types.ts:303-306`）。`env` 只给 `provide/use/observe/replicatedState/own/onActivate`（`:281-301`）。kernel 先收集全部 provide/requires，再校验依赖图并**拓扑排序**，按序激活、**逆序销毁**（`facets/host.ts:808-880`）；reload 时保持 consumer 句柄不断（`:423-511`）。
- **Service** 是带 `local` 标志的类型化 token，可 singleton 或 keyed（`api.ts:73-85`）。keyed 实例地址是 `{key, generation}`——`generation` 存在的目的：**防止拿着陈旧实例的句柄继续调用**。
- **复制状态**：`change()` 一次回调产出一个**原子修订**（`services/state.ts:184,202`）；底层 delta tracker 走 `beginChange/prepare/adopt`，**只有存储采纳后才换根指针**（`delta/tracker.ts:235,254,321`）。Op 是元组 `r/s/d/a/t/p/m`（`delta/index.ts:32`）。
- **远程边界**：应用只提供 `RemoteServiceTransport{invoke, subscribe}`（`types.ts:259-267`），线语法归 Chord 所有。每订阅待投递上限 **100 条**，第 101 条整体换成 `{type:"reset", snapshot}` **全量重基线**（`provider.ts:453-458`）——即"追不上就重放快照，不搞增量补发"。
- **Context**：Go 式不可变链表 + AbortSignal 派生（`context/index.ts:33-53,71-92`）。一条关键语义：`awaitWithContext` **只取消等待者，不取消工作**（`:94-116`）。

一次远程调用的完整 trace：`svc.method(a, ctx)` → Proxy 校验**末位参数必须是 Context** → 组 `ServiceCall{serviceId, instance, member, args}` 交 transport → provider 端 `endpoint.invoke` 区分控制调用/普通调用 → `Reflect.apply(method, impl, [...args, context])`。状态回传由 provider `#emit` 推 op 批次，consumer 按 sequence 续接。

### 12.2 durable 的提交模型

所有变更走同一条线：**`#runCommit` 准备 → `storage.commit(writes)` 原子落盘 → `tx.adopt` 才改内存 → 发布**（`durable/src/session/session.ts:690-742`）。这就是 README 那句"committed to storage before anything is shown"的实现。

一次被回答的输入：`submit()` 提交时写入 submission 与 `pi.user` 条目 → generation 任务 `prepare→request→classify`，assistant 条目连同 usage 在**同一提交**写入 → 工具轮在同一提交建 `pi.tool` 任务 → 工具结果写 `pi.tool-result`。**流式 partial 与工具输出以默认 100ms 节流提交进 `pi.live` 文档**，所以崩溃最多丢一个节流窗口。

文档缓存：`SessionImpl.#documents`（`session.ts:114`），无观察者的文档闲置超过 `documentRetentionMs`（**默认 600000ms**，`session.ts:78`，我复核）被清扫。

### 12.3 崩溃恢复与调度器

`scheduler.open()` 扫四种 live 状态，把 `running` 回写为 `pending`，收集 `abandonOnRestart` 与 failFast 等待者（`harness/scheduler.ts:289-315`）；`#reconcile` 的原则是"**持久记录即意图**"，据此重放崩溃未竟的 abort 级联与 finalize。

在途标记 = 任务 checkpoint：ToolTask 执行**前**先提交 `{phase:"execute", arguments, replay}` 意图；恢复后**只有存储与当前定义都声明 `replay:"safe"` 才重跑**，否则给模型一个 `interrupted` 结果。这条规则把"工具是否可安全重放"变成持久化契约的一部分——对做副作用工具（写文件、发消息）是决定性的。

"调度器不再每轮遍历所有 live 任务"靠一组被 live 工作限界的索引：`#below`（自顶向下所有权树）、`#intent`、`#runnable`、`#finalizeChecks`、`#failFastChecks`、`#waiters`；失去下属节点的父边进 `#dropQueue` 由 `#sweep` 丢弃，旧会话再出现时从存储重装链。

### 12.4 失败语义（一次很彻底的收紧）

`StorageRejected` 已删除，替代规则简单粗暴：**任何 Storage 方法抛错就失败整个 Session**。`GuardedStorage.#call`（`session.ts:1054-1075`，我读过原文）里豁免只有两类——`StorageRequestError`（无效读）和调用者自己取消的读；`commit/mintId` 永不豁免。`fail()` 让后续所有调用与等待以 `SessionFailed` 拒绝并自关。恢复方式 = 重开 + 同 `requestId` 重提交。

另外两条诚实的规则：`abandonOnRestart: true` 的任务重启时连同它拥有的全部工作一起以 `abortReason:"restart"` 中止；**非 replay-safe 工具的嵌套调用会自动获得这个标记**。后台任务 `{background:true}` 是边界：它拥有的工作**在父任务 abort 后存活**且不占用父任务。

### 12.5 成熟度（不要误判）

`durable/README.md:3` 自称 Experimental、API 无通知变更。`coding-agent/src/experimental/durable/` 的路径（`runtime.ts:144` 开 Harness、`session-worker.ts` 常驻 worker、coordinator 管进程）**是门控在 `PI_EXPERIMENTAL=1` 后面的可跑形态，不是发布路径**——正式 CLI 仍走 `packages/agent` + `coding-agent/src/core`。

---

## 13. codemode：脚本如何跨界调工具

- **WASM 产物**：`createRequire(...).resolve("quickjs-wasi/quickjs.wasm")` → `WebAssembly.compile`，按路径缓存 Promise（`codemode/src/wasm.ts:21-35`），可由 `options.wasm` 注入。
- **包装**：脚本输入就是 async function body，`vm.evalCode("(async (tools, console) => {" + code + "\n})")`（`runtime/vm.ts:327`）。前缀与脚本**共用第一行以保证行号对齐**（`:323`）——这样报错行号对用户是真实的。可选首行 `// @options:` 被替换成空行，只允许 `max_output_tokens` / `timeout_ms`（`source.ts:11,27`）。
- **prelude 先冻结全部内建**，并把 `name/message/toJSON` 等改造成可覆盖 accessor，**防止脚本污染宿主桥**（`runtime/prelude-source.ts:58-139`）。
- **一次工具调用的往返**（跨线程只有 JSON 字符串）：prelude `caller()` → `bridge("call", id, name, json)` → host 侧 `newFunction("bridge")` 转成 `{type:"call"}` → `parentPort.postMessage` → `Execution.handleCall` 跑 `tool.execute(args, {signal})` → `{type:"result", id, ok, payload}` 回投 → `session.deliver` → `apply` → prelude `settle(id, ok, payload)` resolve Promise。host 解码失败抛 `BridgeError` 并归类为 `sandbox` 错误。
- **三个 launcher 共用同一套 host 逻辑**：worker 线程 + `SharedArrayBuffer` 中断标志（注释理由很实在：**Bun 的 `terminate()` 停不住 wasm**，`runtime/host.ts:30-64`）、调用线程 + interrupt budget、远端 RPC。
- **代理生成**：`toCodemodeIdentifier` 把非法标识符字符换成 `_`；host 下发 `{name, jsName}`；prelude 同时挂 `tools[jsName]` 与 `tools[name]`，**同名先注册者胜**；再用 Proxy 把拼错的成员访问变成 "Did you mean …" 错误。MCP 工具名 `mcp__<server>__<tool>` 本身就是合法 JS 标识符，所以 `jsName` 与 name 通常一致。
- **限额的归属容易搞错**（我复核）：`MAX_OUTPUT_CHARS = 16*1024*1024`、`MAX_OUTPUT_ITEMS = 100_000` 在**库内**（`prelude-source.ts:42-43`）；store 262144/1048576 也在库内；但**256MB 内存不是库默认**（库默认无上限，`types.ts:128-131`），是 coding-agent 传的 `CODEMODE_MEMORY_LIMIT_BYTES = 256*1024*1024`（`coding-agent/src/extensions/codemode/execute.ts:56`）。Cloudflare 远端上限 32MB。`codemode.inlineBudget`（默认 3000）只管**工具目录描述的排版预算**，与脚本输出预算（10000 token / 4 字符一条）是两套账。
- **Cloudflare 路径：库层可用、产品层未接线**。已实现 `RemoteCodemodeSandbox`、`serveCodemodeRemote`（输出按 1000 项/1MiB 批量冲刷）、可直接部署的 Durable Object 类、无 Node 依赖的 `/portable` 入口，且全部记在 `[Unreleased]`。未完成：**客户端无法中断正在计算的远端 VM**（只能在下次 exchange 生效）；测试用假 remote 对象、没有真实 Workers 验证；coding-agent 本身不调用远端沙箱。

---

## 14. mcp / protocol / server / client / telemetry

**MCP 是自研客户端，不依赖官方 SDK**（`mcp/src/client.ts:153`），接受 `2025-11-25` 并向下协商三个旧版本。**不支持 batch、legacy HTTP+SSE、sampling、tasks**。

- stdio：换行分帧 + 字节上限；`detached` 进程组，关停走 close stdin → SIGTERM → SIGKILL 阶梯（这也解释了文档里"包装脚本如 npx/uvx 启动的 server 也能被停掉"）。
- streamable HTTP：每消息一 POST、捕获 `Mcp-Session-Id`、带 `MCP-Protocol-Version`、GET 服务端流、SSE 逐事件字节上限、`Last-Event-ID` 续流 + 指数退避。
- OAuth：PRM/ASM 发现、`iss` 与 issuer **精确比对**（RFC 9207）、CIMD（用 https URL 作 `client_id` 并采用其自带 redirect）、DCR 并按 URL 推断 `application_type`、PKCE S256、并发 401 共享一次刷新、`insufficient_scope` 升级重签。
- 映射到 pi：`mcp__<server>__<tool>`，非 `[A-Za-z0-9_]` 归 `_`，超 64 字符或冲突加 sha256 后缀；`McpExposure.codemode → ToolExposure.deferred`；每个 MCP 工具声明 `CallToolResult` 的 outputSchema，于是**脚本拿完整结构化结果、模型拿截断文本**。

**远程会话栈（`protocol`/`server`/`client`）全是实验性，且缺口是显式写在代码里的**：

- `PROTOCOL_VERSION = 8`（`protocol/src/protocol.ts:5`，我复核）；所有 schema `additionalProperties:false`；`serverId` 必须是规范小写 UUIDv4。
- 目标二选一：`{serverId}` 或 `{serverId, sessionId, attachmentId}`。分帧 = 4 字节大端长度 + 一个定长 CBOR 项，默认 16MiB；CBOR 限 16MiB / 1e6 元素 / 深度 64。
- "multi-presentation attachment"：一条连接只有一个**活路由**，重复 attach 幂等，`attachmentId` 由服务端生成 UUID 且只通过带外 `attachment` 消息下发；同一 Session 可被多条连接同时附着。断连时，只有在**该连接已准入的调用落定后**才释放附着。
- 两种 attach 的粒度不同：`RoutedServerServiceHost.attachClient()` 给**连接级**句柄（server 范围服务 + `attachSession/detachSession/prepareSessionRemoval` 三个窄能力）；`RoutedSessionHandle.attachClient()` 给**呈现级**句柄（绑定到某 Session 某附着，只有 `invokeService()/release()`）。
- **server 明确不校验**：不加载 facet 契约、不解业务负载（只验路由）；**没有对端认证/授权，握手传的是 `TODO_CONTEXT`**（`server/src/server.ts:280,431`）；`serverId` 不符的 cancel 静默忽略。client 侧同样刻意**不重连不重放**。README 自己写了无兼容性保证。
- 整条路径由 `PI_EXPERIMENTAL=1` 门控（`coding-agent/src/core/experimental.ts:1-3`，我复核）。

**telemetry 是契约不是实现**：回调式 `startSpan({name, attributes}, cb)` + 显式父上下文传递；`NOOP_TELEMETRY_CONTEXT` 是单个冻结惰性 span；参考实现 `InMemoryTelemetryContext` 进程内无界且不记时间戳。模式化 schema 是**纯数据、只用于类型推断、不做运行时校验**，`ExactTelemetryAttributes` 在类型层拒绝多余键。**刻意省略**：无 exporter、无全局 current span/context manager、不依赖后端。仓库内没有真实 adapter，只有 `pi-ai` 依赖它；coding-agent 那个"install telemetry"是独立的 env/settings 开关，与本包无关。

---

## 15. 我读这些代码时记下的"不对称"清单（新增）

1. `tool_call` fail-closed，其他事件 fail-open。
2. 常规会话无跨进程锁，settings/auth/trust/MCP OAuth 有。
3. `tool_execution_end` 按完成顺序，toolResult 消息按源顺序。
4. 工具不能注销，只能 `hidden`。
5. 给 `agent.state.messages` 赋值不报错但会被投影覆盖。
6. `stopReason === "length"` 时整批工具调用不执行。
7. `waitForIdle() ≠ agent_end`。
8. **codemode 的 256MB 是调用方给的，不是库默认**——读文档时容易误记成库上限。
9. **远程栈没有对端认证**（握手是 `TODO_CONTEXT`）。如果照它做部署，认证层是你自己的责任。
10. **`awaitWithContext` 只取消等待者不取消工作**；取消语义在 chord/durable 里是显式区分的，不像 AbortSignal 那样一刀切。
11. **工具可否重放是持久化契约**（`replay:"safe"` 双侧都同意才重跑），这比"幂等提示"强得多，也是 durable 路径最值得抄走的一点。

---

## 16. 验证记录


我本人逐行读过：`agent/src/agent-loop.ts`（949 行全文）、`agent/src/types.ts`（539 行全文）、`ai/src/utils/transcript.ts:25-155`、`coding-agent/src/core/agent-session.ts:600-930` 与 `:1750-1860`、`coding-agent/src/core/sdk.ts:150-390`、`tui/src/tui-main-screen.ts:366-378`、`tui/src/terminal.ts:128-146`、`core/cache-warmer.ts` 与 `core/nested-tool-calls.ts` 与 `compaction.ts` 的常量段。

我抽查确认过的代理结论：预热阈值 0.05、嵌套上限 256/8KiB/32KiB/500 与 `<parent>/<n>` id 形式、压缩默认值与判据公式、`emitToolCall` 无 try/catch、`CURSOR_MARKER` 字面量与 16ms 节流、ESC 超时 10/100ms、CSI 2026 包裹、主屏整行比较、扩展发现顺序（`loader.ts:849-860`）、`omitReplacedExtensions`（`resource-loader.ts:120,709`）、`branch()` 只移 leafId（`session-manager.ts:1579-1584`）、`buildContextEntries`/`buildSessionProjection` 存在且行号接近、durable `documentRetentionMs` 默认 600000 与 `GuardedStorage.#call` 豁免规则原文、`MAX_OUTPUT_CHARS=16MiB`/`MAX_OUTPUT_ITEMS=100_000`、`CODEMODE_MEMORY_LIMIT_BYTES` 确在 coding-agent、`// @options:` 前缀常量、`PROTOCOL_VERSION = 8`、`PI_EXPERIMENTAL === "1"` 门控、durable codemode 模块"沙箱被关闭不代表脚本结局"的注释与判断分支。

我抽查确认过的"缺失"结论：`proper-lockfile` 在 `settings-manager`/`auth-storage`/`trust-manager`/`mcp/oauth`/`package-manager-cli`/`experimental/*` 中出现，在 `session-manager.ts` 中不出现（grep 全量枚举）。

未验证 / 需继续读：

- 各子系统内部**逐行**覆盖度不均：pi-ai 27k 行、durable 25k 行、coding-agent 86k 行只读了主干与常量点；`api/` 下每个 provider 实现的 SSE 细节、`compaction` 的 split-turn 完整算法、`tui` 的 Kitty 协议分片重组只到"能解释机制"的程度。
- `scripts/check-entry-graphs.mjs` 的 `maxFiles` 具体预算值未逐包读取；它校验的是包入口值导入图，与扩展加载无关（这点代理已澄清，我未再复核预算数字）。
- `virtual-modules` 在 Bun/SEA 下与 alias 路径的运行时选择细节，仅由 `loader.ts:41-45` 的三个标志推断。
- `telemetry` 的 conformance 测试覆盖面、`mcp` 的资源分页实现细节未读。
- 所有结论均为静态阅读：**未运行任何模型请求，本次调研 0 token 消耗**；`durable`/远程栈的实际运行行为（含崩溃恢复重放）没有做过实验。

