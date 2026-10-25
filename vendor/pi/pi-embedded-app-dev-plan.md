# Pi 内嵌 Agent 应用 — 开发计划（方式一：SDK 同进程）

制定日期：2026-10-12
选定方案：**SDK 同进程嵌入**（`@earendil-works/pi-coding-agent` 作为普通 npm 依赖，`createAgentSession()` 在你的宿主进程里跑 agent）
目标：终端用户只安装你的应用，不需要预装 pi、不产生第二个可见进程、界面上不出现 pi 品牌
参照代码库：`/Users/wweiqi/Downloads/pi-main`（`main` @ `4270522473e677ddba7b093caa0064a3df51d459`，包版本 `1.1.0`）
配套调研：[Pi 扩展技术文档调研](/Users/wweiqi/Downloads/pi-main/pi-extension-docs-survey.md)

> 本文件不修改仓库任何上游代码。计划里引用的所有 pi 侧事实都标注了出处；标注"未实测"的项必须在本计划 M0/M4 的验收步骤里变成实测结论，不允许直接当成前提使用。

---

## 0. 一句话结论

这条路的可行性已被三件事同时确认：pi 官方把 SDK 当作与 print/JSON/RPC 并列的一等集成面（`docs/cli-integration.md:7` 明确"SDK 不是 CLI 模式，它把 agent 直接嵌入 Node.js 或 Bun 进程"）；SDK 门面 `createAgentSession()` 走标准 npm 包导出（`src/index.ts:253` 导出 `CreateAgentSessionOptions`）；包本身没有 `peerDependencies` 也没有 `optionalDependencies`，依赖树自包含。真实先例是 OpenClaw——官方 README 点名的集成案例，它正是走 SDK 内嵌、之后进一步把 agent 内核 vendoring 进自己仓库。

**唯一可能翻车的是宿主运行时版本**：pi 的 `engines.node` 要求 `>= 22.19.0`，而 Electron 自带的 Node 是否达标我没有实测证据。所以 M0 第一件事就是量这个数，量出来不达标就切回退路线。

同进程方式还带来一个必须自己补的空缺：pi 不提供"就绪 / 配置坏了 / 重启还是终止"这类进程级可观测契约（那是 OpenClaw Gateway 才有的东西，见第 9 节）。同进程意味着这些信号一个都不会自动出现，全部要在 M6 里自己造，否则你的 app 在用户机上表现为"点了没反应，也不知道为什么"。

---

## 1. 已确认的事实（写代码前必须知道）

| 事实 | 出处 | 对计划的影响 |
|---|---|---|
| SDK 入口 `createAgentSession()`，返回 `{ session }`，`prompt()` 在运行结束时 resolve | `docs/sdk.md:8-18` | 最小闭环只需 5 行 |
| 包版本 `1.1.0`，`bin` 指向 `dist/bundle/cli.js`，`main` 指向 `dist/index.js` | `packages/coding-agent/package.json` | 作为库依赖时不需要 `bin`，但 `dist/` 必须完整 |
| 直接依赖 22 个，含 `@earendil-works/{chord,pi-agent-core,pi-ai,pi-codemode,pi-mcp,pi-tui}`、`quickjs-wasi@3.6.2`、`@silvia-odwyer/photon-node@0.3.4`、`undici@8.10.2`、`jiti@2.7.0`、`proper-lockfile@4.1.2`、`cross-spawn@7.0.6` | `packages/coding-agent/package.json` | 无 node-gyp 原生模块，两个 wasm 包是打包风险点 |
| `peerDependencies` / `optionalDependencies` 均为空对象 | 同上（实测读取） | npm 解析不会因 peer 报错 |
| 配置目录默认 `~/.pi/agent`，可由 SDK 的 `agentDir` 选项或环境变量覆盖 | `docs/configuration.md:9`、`src/config.ts:605-611` | 品牌无感靠这个，不靠改名 |
| 环境变量名由应用名派生：`${APP_NAME}_CODING_AGENT_DIR` / `${APP_NAME}_CODING_AGENT_SESSION_DIR` | `src/config.ts:585-586` | 改名会连带改 env 名，fork 的隐藏成本 |
| **SDK session 不加载内置扩展**；`codemode` / `tool_search` / MCP 要手动加进 `DefaultResourceLoader` 的 `extensionFactories`，且 MCP 在 `session_start` 连接，所以要调 `session.bindExtensions()` | `docs/sdk.md:116` | 别以为装完包就有 codemode 和 MCP |
| 事件消费规则：`message_update` 只给 delta，`message_end` 是权威终态，`agent_end` 之后可能还有自动恢复，终态判据是 `agent_settled` | `docs/cli-integration.md:48-50`、`docs/sdk.md:90-94` | UI 层的流式渲染契约 |
| 正在流式时再发 prompt 必须显式选择 steering 或 followUp，否则 **reject 而不是猜** | `docs/sdk.md:66` | 输入框必须区分两种语义并绑定快捷键 |
| `session.dispose()` 会中止工作、作废扩展上下文、移除监听；`AgentSessionRuntime` 的 `newSession/switchSession/fork/importFromJsonl` 会替换活动 session，替换后订阅必须重绑 | `docs/sdk.md:56-60` | 生命周期与内存泄漏的主战场 |
| `SessionManager` 是最终模型上下文的权威，给 `session.agent.state.messages` 赋值**不会**替换已持久化上下文 | `docs/sdk.md:40` | 想注入历史只能通过 manager |
| 模型目录数据随包发布（`build:offline` 会 `cp -r src/providers/data dist/providers/data`），运行时可再叠加 pi.dev 的新数据 | `packages/ai/package.json`、README 的 Nix 段 | 离线可用；但源码快照不含该目录（本次实测踩到） |
| 启动期网络行为可控：`PI_OFFLINE`、`PI_SKIP_VERSION_CHECK`、`PI_TELEMETRY`、`enableInstallTelemetry`（默认 true）、`enableAnalytics`（默认 false） | `docs/environment-variables.md`、`docs/settings.md:169-170` | 遥测默认开着，交付前必须决定 |
| 上游变更速度：0.80.3 → 1.1.0 共 31 个发布版本、3.5 个月；1.0.0 删除了 `pi-agent-core` 里的实验 harness 并迁到 `pi-durable`；SDK 侧 `authStorage`/`modelRegistry` 被异步 `modelRuntime` 取代 | `packages/*/CHANGELOG.md` | 锁精确版本 + 升级回归是硬规则 |
| 回退路线存在：官方发 6 个平台的独立二进制（darwin-arm64 31.0 MB、darwin-x64 33.5 MB、linux-x64 42.6 MB、linux-arm64 42.7 MB、windows-x64 45.1 MB、windows-arm64 43.7 MB） | v1.1.0 release 资产清单（API 实测） | 若 SDK 路线被运行时卡死，有现成退路 |
| 先例分布：OpenClaw 用 SDK 内嵌并最终 vendoring；`shenjie002/pi-electron` 是 Electron 应用把 pi 当 npm 依赖（但走每 session 一个 RPC 子进程）；`Sqowe/wingman` 明确要求用户自装 pi 并保持单 universal VSIX；`botiverse/pi-coding-agent` 有 Node SEA 单可执行方案 | 各仓库 HEAD package.json 与 README（并行调研代理取证） | 方案一在业界无孤立风险，Electron 宿主有先例 |
| SDK 门面参数已核对（源码实测）：`cwd`、`agentDir`（默认 `~/.pi/agent`）、`modelRuntime`（可注入自定义鉴权/模型运行时，默认用 `agentDir/auth.json` + `models.json`）、`model`、`thinkingLevel`、`scopedModels`、`noTools: "all" \| "builtin"`、`tools` 白名单、`excludeTools` 黑名单、`settingsManager`、`sessionManager` | `src/core/sdk.ts:51-60, 102, 193-204` | 目录隔离靠 `agentDir`，**M3 的 B 路线靠 `modelRuntime`**，不用 fork |

---

## 2. 范围

### 做什么

- 以 `createAgentSession()` 为内核，宿主进程内直接驱动 agent。
- 把配置、会话、凭据全部收进**你的应用数据目录**，不出现 `~/.pi`。
- 品牌、启动网络、遥测、更新链由你的应用掌控。
- **自己实现就绪与失败语义**（M6）：同进程不会自动提供"配置坏了 / 崩了 / 该重试 / 该终止"的区分，这套契约照 OpenClaw Gateway 的验证做法自建。

### 不做什么（明确排除）

- **不 fork 源码、不改 `piConfig` 改名**。同进程模式下没有 CLI 横幅，改名带来的收益接近 0，而代价是脱离上游更新链（第 1 节最后两行）。若将来要彻底去 pi 痕迹，走 OpenClaw 的 vendoring 路线，那是独立决策。
- 不引入 `RpcClient` / `--mode rpc` 子进程（那是方式二）。
- 不做 codemode/MCP 的首期交付（SDK 需要手工挂载，见 M4，风险独立）。
- 不在计划里承诺跨 6 平台首期交付。

---

## 3. 里程碑

### M0 运行时可行性（半天，最高优先级）

**起点实测值**：本机 Node `v22.22.3`、npm `12.2.0`、pi npm 全局 `1.1.0`（`~/.hermes/node/lib/node_modules/@earendil-works/pi-coding-agent`）、Electron 最新稳定 `44.7.0`（`npm view electron version` 实测；其**内置 Node 运行时版本未实测**）。

串行步骤：

1. 在目标宿主里打印运行时：
   ```bash
   # Electron
   npx electron -e "console.log(process.versions.node)"
   ```
   期望输出：`22.19.x` 或更高。
   - 达标 → 继续第 2 步。
   - 不达标（例如仍是 20.x）→ **停止本计划**，回到方式二（RPC 子进程 + 平台二进制）或要求用户装 Node ≥22.19，二者都要重新拍板，不要硬编。
2. 用 faux provider 起一个不联网的 session 验证 SDK 面可用（pi 自带假 provider 测试路径，见 `packages/coding-agent/test/suite/harness.ts`）。
   ```bash
   cd /Users/wweiqi/Downloads/pi-main && node "$(git rev-parse --show-toplevel 2>/dev/null || echo .)/node_modules/vitest/dist/cli.js" --run test/suite/
   ```
   期望输出：pass 列表，且日志里不出现真实 provider 域名。注意：本目录**没有 `.git`**，`git rev-parse` 会失败，直接写 `node_modules/vitest/dist/cli.js`。
   - 报 `Cannot find module .../providers/data/.manifest.json` → 说明用的是源码快照而非发布包；先跑 `npm run hydrate:model-data`（本次实测需要这一步），或改用 npm 上的 `@earendil-works/pi-coding-agent`。
3. 交付物：一页《宿主运行时结论》，写死三行——宿主名/内置 Node 版本/是否满足 `>=22.19.0`。

**待拍板**：无。

---

### M1 最小可跑内核（1 天）

**目标**：一个 30 行的 Node 脚本，在你的目录里跑通"建 session → 发一句 prompt → 流式收字 → 终态 → dispose"，全程不出现 pi 的默认目录。

要点（每条都有出处，不许凭感觉实现）：

- 显式传 `cwd`：`docs/sdk.md:54` 说明 `cwd` 决定项目资源发现、上下文文件、会话分组和内置工具路径，与 `process.cwd()` 不同时必须显式传。
- 显式传 `agentDir`（或设环境变量），指向 `~/Library/Application Support/<你的应用>/agent`。
- 订阅必须在 `prompt()` 之前建立（`docs/sdk.md:74`）。
- 渲染逻辑：累加 `message_update` 的 delta，`message_end` 到达时用权威消息整体替换（`docs/cli-integration.md:48`）。
- 完成判据用 `agent_settled`，不是 `agent_end`（`docs/sdk.md:92-94`）。
- `finally { session.dispose() }`（`docs/sdk.md:56`）。

验收：跑通一次真实模型往返（**这一步会花你的模型额度，跑之前我提醒并等你点头**）；同时验证退出后应用数据目录里只有你的目录、`~/.pi` 未被新建或未被写入。

失败分支：若 SDK 找不到 provider 凭据 → 检查 `agentDir` 是否指对，凭据落在 `<agentDir>/auth.json`。

---

### M2 会话模型与 UI 契约（2-3 天）

- 采用 `AgentSessionRuntime` 管新会话/切换/fork/import；每次替换后**重新绑定 subscribe**（`docs/sdk.md:58-60`）。
- 输入区两条语义：steering（当前轮及其工具调用之后进入）vs follow-up（本轮待办清空之后进入），对应 `steer()` / `followUp()`，返回 `"queued"` 或 `"handled"`（`docs/sdk.md:68`）。UI 必须让用户知道自己点的是哪一个。
- 历史注入只走 `SessionManager`（`docs/sdk.md:40`）。
- 会话文件格式与消息类型作为 UI 数据契约固化：`docs/session-format.md`（293 行）、`docs/message-types.md`（279 行）。
- 上下文压缩策略先按默认：`compaction.enabled=true`、`reserveTokens=16384`、`keepRecentTokens=20000`（`docs/settings.md:72-74`），M5 再按产品调。

验收清单（全部要在 UI 上看到）：新建 / 切换 / fork / 中断（`abort()` 后 `waitForIdle()` 生效）/ 崩溃重启后恢复到同一会话。

---

### M3 凭据与密钥归属（1-2 天，**决策依赖**）

现状：`auth.json` 明文落盘（0.80.3 修的 #6105 是文件权限位问题，不是加密）。两条路：

- **A 用户自带 key/订阅**：把 pi 的 `/login` 语义换成你自己 UI 里的"连接模型"向导，凭据落在你的应用数据目录；需要补 macOS Keychain / Windows CredentialManager 包装层，并决定不做。
- **B 你供 key**：模型调用必须过你的后端网关，本地进程只拿到短期凭据。落点很干净：SDK 的 `modelRuntime` 参数就是为此准备的（默认值才去读 `agentDir/auth.json` 与 `models.json`，`src/core/sdk.ts:54`），你传一个由你的网关发短期凭据的 runtime 进去，本地就完全不落任何长期密钥。备选是注册自定义 provider（`docs/custom-provider.md`）。B 的架构代价明显更高，但这是"开箱即用不给 key"的唯一解。

待拍板：**A 还是 B**（见第 5 节表 D2）。M1/M2 可以在 A 的前提下先跑。

---

### M4 能力面与打包（3-5 天）

1. **内置扩展按需挂**：若产品要 codemode / tool_search / MCP，必须显式加 `createCodemodeExtension()`、`createToolSearchExtension()`、`createMcpExtension()` 到 `DefaultResourceLoader.extensionFactories`，并调 `session.bindExtensions()`（`docs/sdk.md:116`）。首期可以全不加，把界面收窄。
2. **wasm 资源**：`quickjs-wasi`（codemode 沙箱）与 `@silvia-odwyer/photon-node`（图像）是 wasm 加载，Electron 的 asar 打包对"从包内读 wasm 文件"这条路要实测；官方独立二进制走 `bun build --compile` 时把 `image-resize-worker` 与 `codemode/worker` 一起内联（`scripts/build-binaries.sh:133`），说明 worker 类资源在打包边界上确实是个坎。
   - 期望：应用能加载 wasm 并跑一次 `!` 级图像读取。
   - 失败分支：改 asarUnpack 白名单，或首期禁用 codemode。
3. **离线与网络收敛**：交付包里设 `PI_OFFLINE`（禁自动模型目录刷新）、`PI_SKIP_VERSION_CHECK`、`enableInstallTelemetry=false` 或对应 env、`enableAnalytics` 保持默认 `false`。三条都要在你的启动日志里能证明生效。
4. **签名与公证**：macOS 必须签名 + 公证（未签未公证的表现就是"文件已损坏"，你在这上面踩过）；Windows 代码签名；Linux 出 deb/AppImage。**这一步与 pi 无关，是你自己的发行成本，且比 SDK 方案的代码工作更耗时**。

验收：干净机器（或新用户账户）安装你的 app，`ps` 里只有一个主进程，`~/.pi` 不存在，`ls` 应用数据目录结构符合设计。

---

### M5 升级与回归（长期机制，第 1 周建立）

规则（照抄 pi 自己的供应链做法）：

- 直接依赖**锁精确版本**（`save-exact=true`），升级视作代码评审。
- 每次升级 pi 前：读目标版本 `CHANGELOG.md` 的 `### Breaking Changes`，只跑一遍回归清单不升级盲测。
- 回归清单最小集：M1 的五行闭环 + M2 的六项会话行为 + M4 的三项网络证明。
- 上游节奏参考：3.5 个月 31 个版本、10 月单周 10+ 提交。建议**每月一次**评估升级，不追 main。
- 盯住还在变的实验区：`pi-durable`（1.1.0 起 Unreleased 里在改 `ToolTaskInput/Result` tagged union、`content`→`output`），SDK 门面相对稳定，但不要依赖 `src/experimental/*`。

---

### M6 可观测与失败语义契约（2-3 天，方式一的必做补偿项）

同进程没有子进程边界，所以 pi/OpenClaw 那套靠进程信号表达的语义，**在方式一里一个都不会自动存在**。这一节把第 9 节从 OpenClaw 抄到的纪律落成我们自己的实现要求；每条都要能在 UI 或日志里被看到，不接受"出错了会抛异常"这种笼统说法。

| 契约 | OpenClaw 的对应做法 | 我们要实现成什么 |
|---|---|---|
| **就绪 ≠ 已启动** | 等 `connect.challenge` 证明监听可用，`hello-ok` 才算应用就绪；侧车未齐返回可重试 `UNAVAILABLE{reason:"startup-sidecars"}` + 有界 `retryAfterMs` | `createAgentSession()` 前定义"资源加载完 + 凭据可用 + 模型可选"三条件就绪位；任一未满足时 UI 显示原因与下次重试时间，而不是转圈 |
| **配置坏了要区别于崩溃** | 启动期配置类失败固定 exit code `78`；systemd 用 `RestartPreventExitStatus=78` 停止无意义重启 | 定义内部错误分类枚举 `config-invalid` / `runtime-crash` / `credential-missing`，三类走不同恢复路径；配置类**不自动重试**，走修复向导 |
| **坏配置不覆盖好配置** | 运行期 reload 失败只记一句"跳过"，继续服务上一份已接受的内存快照 | settings 热加载必须是"校验通过才原子替换快照"，失败保留旧快照并上报，禁止半写状态 |
| **重启与终止可区分** | 关闭前广播 `shutdown{reason, restartExpectedMs}`；close code 两种情况都是 1012，**只能靠事件区分** | 会话生命周期事件里显式带 `intent: "restart" \| "stop"` 与预计回来时间；崩溃恢复与主动切换在 UI 上文案不同 |
| **终态判据唯一** | `agent` RPC 先回 `{runId, acceptedAt}`，`agent.wait` 超时**不取消运行** | 完成判据只用 `agent_settled`（pi 侧规则）；等待超时只改 UI 状态，绝不 abort 运行——这是同一个坑的两种表现 |
| **写入围栏** | 运行准入登记 `activeWriterRunId`，每次转录提交事务校验 `expectedWriterRunId`，被取代的运行无法提交 | 同进程同样需要：任何 fork/切换/并发改会话的操作前声明"当前写入者"，过期写入直接拒绝。防止旧 session 回调污染新 session |
| **状态所有权纪律** | "Gateway 是状态唯一所有者，宿主禁止读它的文件/SQLite/transcript/cache，只能走 RPC" | **禁止我们的代码直接读写 pi 的 session JSONL 与 `agentDir` 内部布局**；一切经 SDK 对象。该布局无兼容承诺，M5 每次升级都可能变 |
| **install, do not flatten** | 不能只拷 `dist` 或摊平包，因为 `dist/extensions` 保留裸自引用且 npm 包故意排除各扩展 `node_modules` | 交付包里 pi 必须是完整 `node_modules` 安装形态，wasm 资源走 `asarUnpack`（对应 M4-2 / R7） |
| **`process.execPath` 陷阱** | Electron 下 `process.execPath` 是 app 二进制，任何 `process.execPath -e` 子脚本会弹"Unable to find Electron app"；须显式用真 Node + `OPENCLAW_EXEC_SHELL_SNAPSHOT=0` | 全仓库 grep `execPath`/`execNode`，确认 pi 或我们的代码没有依赖"当前可执行文件是 Node"这一假设；有则显式注入 Node 路径 |
| **分级 opt-in 授权模型** | `dmPolicy` 默认 `pairing`、`open` 必须显式写 `"*"`、沙箱默认关、危险命令面才追加 `operator.admin` scope | 我们工具的开关按"默认最窄 + 显式放开"设计，破坏性/开放世界操作要求独立确认（正好可用 pi 的 `annotations` + `tool_call` handler，见调研文档第 5 节） |

**验收**：M6 结束时，故意制造四类故障（配置文件写坏、凭据缺失、模型请求中断、并发切会话），每一类都要有明确的用户可见状态和一条可执行的恢复动作，而不是同一条"出错了"。

**不做 M6 的后果**：方式一相对方式二省掉的是进程边界，不是失败语义。缺这一节的产品表现就是"界面卡住、用户只能重启 app"，而这是方式一最容易背锅的地方。

---

## 4. 风险表

| # | 风险 | 严重度 | 处置 |
|---|---|---|---|
| R1 | 宿主内置 Node < 22.19（**Electron 版本未实测**） | 阻断 | M0 第 1 步实测；不达标就切方式二/要求装 Node |
| R2 | SDK 不加载内置扩展，功能比 CLI 少 | 高 | M4-1 显式挂载 + `bindExtensions()`；首期收窄功能 |
| R3 | `agent_end` 被当成终态导致 UI 提前收尾 | 中 | 契约写死用 `agent_settled`，M2 加断言 |
| R4 | `AgentSessionRuntime` 换 session 后订阅失效造成幽灵回调 | 中 | 封装一个 `rebind()` 单点，禁止散写 subscribe |
| R5 | `session.agent.state.messages` 赋值不生效（被误当注入历史的办法） | 中 | 只走 `SessionManager`；CR 检查项 |
| R6 | 明文 `auth.json` | 高（合规敏感） | M3 决策 A/B；若做 A 需要评估 Keychain 包装 |
| R7 | wasm/worker 资源在 asar 下加载失败 | 中 | M4-2 实测，失败走 asarUnpack 或砍 codemode |
| R8 | 上游破坏性变更频繁，跟着 main 跑会天天返工 | 中 | M5 的锁版本 + 月度评估；只用稳定 SDK 面 |
| R9 | 遥测与自动版本检查默认开启，企业交付敏感 | 中 | M4-3 三项 env/setting 关闭并留日志证明 |
| R10 | 签名/公证被忽略导致"文件已损坏" | 高 | M4-4 独立排期，不放进"顺手做" |
| R11 | 同进程没有进程级失败信号，配置坏/崩溃/凭据缺失在 UI 上表现为同一种"卡住" | 高 | M6 整节，列为必做；四类故障各有可见状态与恢复动作 |
| R12 | 直接读写 pi 的 session JSONL / agentDir 内部布局，升级即断 | 高 | 第 9.2 节的状态所有权纪律：一切经 SDK 对象，CR 检查项 |

---

## 5. 待拍板清单

| 编号 | 议题 | 选项 | 影响 | 需要你的回复 |
|---|---|---|---|---|
| D1 | 宿主形态 | Electron / Tauri+内嵌 Node / 纯 Web 后端 | Tauri 不自带 Node，选它就必须回退方式二或要求装 Node | 桌面 app 还是 Web？ |
| D2 | 凭据归属 | A 用户自带 key / B 你供 key（后端网关） | B 要多建一套鉴权与配额；A 的首次体验有门槛 | 开箱可用是不是硬要求？ |
| D3 | 目标平台 | macOS / Windows / Linux，首期各几个 | 每个平台一套签名与 CI；独立二进制回退路线每平台 31-45 MB | 首期只 macOS 可行吗？ |
| D4 | 功能面 | 纯对话+工具 / 要不要 codemode、MCP | 不装内置扩展就没有 MCP 与 codemode（R2） | 首期功能清单 |
| D5 | 遥测策略 | 全关 / 匿名装机上报 | `enableInstallTelemetry` 默认 true，改默认值要写进交付配置 | 企业交付还是公开？ |
| D6 | 品牌 | 不 fork 不改名 / fork 并改 `piConfig` | 改名会连带改变环境变量名和配置目录，且脱离上游更新链（第 1 节） | 有无"必须看不见任何 agent 框架痕迹"的合规要求？ |
| D7 | M1 冒烟是否花额度 | 用 faux provider（0）/ 真实模型（小额） | 真实往返才能验 provider 链路与凭据落盘 | 授权我跑一次真实 prompt 吗？ |

---

## 6. 排期（假设 D1=Electron、D2=A、D4=首期不含 codemode/MCP）

| 周 | 内容 | 出口判据 |
|---|---|---|
| W1 | M0 + M1 | 一页运行时结论；30 行脚本跑通并落盘到你的目录 |
| W2 | M2 + M3(A) | 会话六项行为全通过；连接模型的向导 UI 可用 |
| W3 | M4-3/4（网络收敛 + 签名公证） | 干净账户安装、`ps` 单进程、`~/.pi` 不存在 |
| W4 | 产品化：日志、崩溃恢复、错误文案 + **M6 可观测与失败语义契约** | 断网/中断/凭据过期/配置写坏/并发切会话五种故障行为可解释且互不相同 |
| W5 | M5 机制 + M4-1（若要 MCP/codemode） | 升级回归清单可一键跑 |

---

## 7. 参考

- 本地 SDK 文档：`/Users/wweiqi/Downloads/pi-main/packages/coding-agent/docs/sdk.md`
- CLI 集成与模式选择：`/Users/wweiqi/Downloads/pi-main/packages/coding-agent/docs/cli-integration.md`
- 配置目录与 env：`/Users/wweiqi/Downloads/pi-main/packages/coding-agent/src/config.ts:553-625`
- SDK 示例（14 个，CI 类型检查）：`/Users/wweiqi/Downloads/pi-main/packages/coding-agent/examples/sdk/`
- 二进制构建脚本：`/Users/wweiqi/Downloads/pi-main/scripts/build-binaries.sh`
- 在线：[SDK](https://pi.dev/docs/latest/sdk)、[CLI Integration](https://pi.dev/docs/latest/cli-integration)、[Configuration](https://pi.dev/docs/latest/configuration)、[v1.1.0 发布资产](https://api.github.com/repos/earendil-works/pi/releases/latest)
- OpenClaw 参照（第 9 节来源）：[Gateway architecture](https://docs.openclaw.ai/concepts/architecture)、[Gateway runbook](https://docs.openclaw.ai/gateway)、[Embedding OpenClaw](https://docs.openclaw.ai/gateway/embedding)、[Network](https://docs.openclaw.ai/network)、[Channel routing](https://docs.openclaw.ai/channels/channel-routing)、[Access control](https://docs.openclaw.ai/gateway/security/access-control)、[Agent loop](https://docs.openclaw.ai/concepts/agent-loop)、[Sandboxing](https://docs.openclaw.ai/gateway/sandboxing)
- 先例（并行调研代理取证，均来自各仓库 HEAD）：`OpenClaw/OpenClaw`（SDK 内嵌后 vendoring，`docs/agent-runtime-architecture.md` 称"No external agent framework packages remain"，仅保留 `@earendil-works/pi-tui`）、`shenjie002/pi-electron`（Electron + pi 作 npm 依赖 + 每 session 一个 RPC 子进程）、`Sqowe/wingman`（要求用户自装 pi 的 VS Code GUI，反例）、`botiverse/pi-coding-agent`（Node SEA 单可执行改造）、`SonnyTaylor/pi-portable`（内附 Node 的免安装启动器）

---

## 8. 验证记录

已实测并直接引用：本机 Node/npm 版本、pi 全局安装位置与 `1.1.0`、`engines.node >= 22.19.0`、coding-agent 的依赖清单与空 peer/optional、`CreateAgentSessionOptions` 的参数名与默认值（读 `src/core/sdk.ts:51-60, 193-204`）、v1.1.0 六平台二进制大小、`npm view electron version` = `44.7.0`、`npm view electron engines` = `node >= 22.12.0`（**这是构建工具链要求，不代表其内置运行时版本**）、本仓库 `providers/data` 目录缺失导致的启动失败与 `hydrate:model-data` 修复路径。

未实测（已在正文标注）：Electron 44 内置 Node 具体版本（M0 第 1 步 10 秒可测）、SDK 在你宿主内的真实运行、wasm 资源在 asar 下的加载、签名公证流程、OpenClaw 具体在哪一版移除 pi SDK 依赖。

---

## 9. OpenClaw Gateway 参照（一手核对）

这一节是一次外部架构调研的落档：OpenClaw 是 pi 官方 README 点名的真实集成，它把"一个常驻进程接 20+ 聊天渠道"做成了产品并公开了完整规格。我们**不引入 OpenClaw、不依赖它**，只把它验证过的进程语义与失败契约作为 M6 的抄写来源。

来源：`openclaw/openclaw` 仓库 HEAD 的 `docs/concepts/architecture.md`、`docs/gateway/index.md`、`docs/gateway/embedding.md`、`docs/network.md`（这四篇我全文读过），以及 `docs/gateway/protocol/transport.md`、`docs/gateway/pairing.md`、`docs/gateway/security/access-control.md`、`docs/gateway/sandboxing.md`、`docs/channels/channel-routing.md`、`docs/concepts/agent-loop.md`（这六篇由并行子代理抽取、我按关键数字逐条 grep 复核）。

### 9.1 架构骨架

- 单个长驻 Gateway 进程持有全部渠道连接（WhatsApp=Baileys、Telegram=grammY，另有 Slack/Discord/Signal/iMessage/WebChat），**一个 host 一个 Gateway**，它是唯一打开 WhatsApp 会话的地方。
- 三类连入者共用一个 WS server：操作端（mac app/CLI/Web/自动化）、**节点**（macOS/iOS/Android/headless，在 `connect` 里声明 `role: "node"` 并上报 caps/commands，提供 `camera.*`、`screen.record`、`location.get`，macOS 另加 `canvas.*`）、WebChat 静态 UI。
- 一个端口（默认 `127.0.0.1:18789`）同时承载 WS 控制面、HTTP（`/v1/models`、`/v1/chat/completions`、`/v1/responses`、`/v1/embeddings`、`/tools/invoke`）、插件路由、Control UI、hooks、canvas/A2UI 资源。`/v1/models` 返回的是 agent（`openclaw`、`openclaw/default`、`openclaw/<agentId>`），把 OpenAI 兼容客户端直接变成 agent 客户端。
- 类型单一来源：TypeBox schema → 生成 JSON Schema → 生成 Swift 模型。一套协议保证 TS/Swift 两端一致。

### 9.2 我逐条核过的连接与失败语义（M6 的依据）

- 首帧必须 `connect`，非 JSON/非 connect 首帧硬关闭；默认每 IP 允许 **128** 条未认证连接；认证前帧上限 **64 KiB**（`MAX_PREAUTH_PAYLOAD_BYTES`）；**不协商 `permessage-deflate`**。
- 事件带 `seq`，**事件不重放**，客户端见 gap 必须重取 `health`/`system-presence`；认证连接用 ping/pong 保活，pong 有**完整 25 秒窗口**。
- `traceparent` 限 **128 字符**；`expectedProfileId` 为 **1-128 字符**、不 trim 不折叠大小写，需要 `profile-binding-v1` 能力，错配报 `EXPECTED_PROFILE_MISMATCH` 并回答 `execution: not_started | may_have_executed`。
- 副作用方法（`send`、`agent`）强制幂等键，服务端保持短期 dedupe；重试必须沿用原键。RPC 起始队列共享 **4 个准备槽**，等 **30 秒**返回可重试 `UNAVAILABLE{details.reason:"request-start-timeout"}`。
- 配置类启动失败固定 **exit code 78**；systemd 单元用 `RestartPreventExitStatus=78`；就绪靠 `connect.challenge` → `hello-ok`，侧车未齐返回 `UNAVAILABLE{reason:"startup-sidecars"}` + `retryAfterMs` 后以 **1013** 关闭。
- 关闭前广播 `shutdown{reason, restartExpectedMs}`，**数字代表要重启、缺失/null 代表终止**；两种情况 close code 都是 **1012**、reason 同为 `service reload`，所以**只能靠事件区分**。
- 反复启动失败会熔断渠道/provider 账号自启，但控制面照常起来供检修；配置热重载默认 `hybrid`，运行期坏配置只记"跳过"、继续服务上一份内存快照。
- 超时矩阵：`agent.wait` 默认 **30 秒**且**超时不取消运行**；`agents.defaults.timeoutSeconds` = **172800 秒（48h）**，每个 fallback 重新计预算、进度不重置、`0` 为无限；model idle 看门狗 **云 120 秒 / 自托管 300 秒**，另有一条 model-progress 截止线 = idle 的 **2 倍**，SSE comment keepalive 保活但不算进度；cron 触发的云流停顿上限 **60 秒**；卡死诊断警告阈值 **2 分钟**，abort 阈值 **≥5 分钟且 ≥3× 警告阈值**。
- **写入围栏**：准入时登记持久 `activeWriterRunId`，每次 transcript 追加/重写带 `expectedWriterRunId` 并在同一提交事务校验，被取代的运行无法提交；再叠 SQLite 每-agent 写队列 + 状态目录锁，防止两个 Gateway 或 `openclaw agent --local` 并发拥有同一状态目录。
- 渠道路由：**回复固定回到来源渠道，模型不选渠道**；会话键形如 `agent:<agentId>:main`、`agent:<agentId>:<channel>:group:<id>`、`...:channel:<id>`，线程追加 `:thread:<threadId>`，Telegram 话题内嵌 `:topic:<topicId>`；默认 `session.groupScope: "per-group"`。Agent 匹配共 **9 级**（精确 peer → 父 peer → peer 通配 → Discord guild+roles → guild → Slack team → account → channel → 回退 owner），binding 给了多字段时**全部字段都要命中**，多 agent 无 owner 时**不取第一个**。发现 legacy JSONL 时 Gateway **拒绝就绪**。
- 访问控制：`dmPolicy` 默认 `pairing`，配对码 **1 小时过期**、每频道 pending 上限 **3**；`open` 必须显式在 allowlist 里写 `"*"`；检查顺序是**先 `groupPolicy` 与群组 allowlist，再 mention/回复激活**，回复 bot 自己的消息不绕过 `groupAllowFrom`。
- 本地性定义很严：loopback 直连（含 SSH 转发）算本地、可自动批准配对；带 `Forwarded`、任何 `X-Forwarded-*` 或 `X-Real-IP` 头即**丧失本地性**；tailnet/LAN 一律人工批。SSH 自动批准需设备公钥精确匹配，密钥不匹配冷却 **5 分钟**；bootstrap 令牌 `oc-pair://` **10 分钟**过期；待批期间重连退避上限 **30 秒**。
- 执行边界：**沙箱默认关闭**，且有一条硬不变量——**Gateway 进程永远留在宿主，只有工具执行进沙箱**；工具策略 deny 优先于沙箱，`tools.elevated` 是唯一显式逃逸口；GitHub 身份默认不进沙箱，`allowInSandbox: true` 才只读挂载到 `/openclaw/github`。
- 嵌入姿态（`docs/gateway/embedding.md`）：宿主**监督子进程 + 用 WS 协议做控制面**，三条硬规则——(1) Gateway 是状态唯一所有者，禁止读它的文件/SQLite/transcript/cache；(2) **install, do not flatten**，不能只拷 `dist` 或摊平包（`dist/extensions` 保留 `openclaw/plugin-sdk/*` 裸自引用，npm 包又故意排除各扩展的 `node_modules`）；(3) Electron 下 `process.execPath` 是 app 二进制，shell snapshot 用 `process.execPath -e` 会弹"Unable to find Electron app"，必须显式传真 Node 并在**子进程**环境设 `OPENCLAW_EXEC_SHELL_SNAPSHOT=0`。

### 9.3 子代理转述、我未逐条复核（引用前需再确认）

- scope 分级附加规则（无命令 → `operator.pairing`；普通 → `+operator.write`；含 `system.run` / `browser.proxy` / `fs.listDir` / `system.execApprovals.get|set` → `+operator.admin`）与 `node.pair.*` 方法名清单。
- "device-pairing 请求 5 分钟过期"——我在 `pairing.md` 里**没能定位到原文**，不要在文档或代码注释里引用。
- `session.dmScope` / `contextVisibility` 的可选值集合、插件钩子的具体类别数与 `before_tool_call` 的终态语义。
- "2026.3.31 起未批准节点的排队命令**丢弃而非延后**"这一破坏性变更。

### 9.4 对方式一/方式二权衡的结论

OpenClaw 的经验把这条权衡讲清楚了：**进程边界省掉的不是失败语义，只是把失败语义外包给了 OS（exit code、信号、supervisor）**。方式一（SDK 同进程）在 pi 侧完全成立、且天生避开 `process.execPath` 那一类坑，代价是 M6 整节都得我们自己实现。计划保留方式一为选定方案，但把 M6 标成**必做**而非可选——否则一旦真机出问题，我们连"是配置坏了还是崩了"都区分不出来，而这恰好是 OpenClaw 用 exit 78 / 1013 / 1012 三个数字解决的问题。

