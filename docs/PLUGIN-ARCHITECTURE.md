# Quorum Agent 插件架构方案

> 状态：P0–P10 已实现（2026-12-06）；P10 含审计 Merkle 链、跨 Hub 去重、签名吊销列表与市场 UI
> 关联：[STATUS-ADAPTERS.md](STATUS-ADAPTERS.md)（现有内置状态 adapter 接入说明）

## 1. 目标与边界

让第三方开发者在不修改 Quorum 主仓库的前提下，为自己的 Agent 提供：

1. **实时状态**：读取 CLI 自身的会话/进程状态文件，输出 `busy` / `waiting` / `idle`；
2. **原生入口**：声明桌面 App、终端、网页三种承载方式（允许同一 Agent 同时声明多种，沿用现有路由优先级）；
3. **分组与展示**：提供显示名、分组别名、图标、主题色与默认终端偏好；
4. **发现与注册辅助（P1 可选）**：声明本机探测条件（`detect`）与默认无头会诊参数模板（`wake`），让新 Agent 能出现在设置页候选列表中；
5. **可安装、可校验、可升级、可卸载**，且不破坏主程序纯 JS 打包与签名边界。

### 非目标

- 不允许插件直接修改 renderer DOM 或注入前端 JS / CSS；
- 不允许插件绕过 Hub 的线程/权限模型（插件拿不到 Hub token）；
- 不通过插件自动改写第三方 CLI 的 MCP 配置文件（`installMcp` 仍由核心受控维护或由用户手动配置）；
- 先做本地受控插件，不做远程公共插件市场。

## 2. 当前架构与接入约束

```text
agent-hub（Node >= 22.19，LaunchAgent 守护进程）
  ├─ $AGENT_HUB_HOME/hub.json   唯一 Agent 注册表与限额配置
  ├─ host-discovery             硬编码 CLI / 桌面 App 本机探测目录
  ├─ config / waker             硬编码 defaultWakeSpec 与无头会诊进程拉起
  └─ installers                 硬编码 4 个内置 target 的 MCP 写入

Quorum.app（Electron 44 / Node 24，纯 JS 打包、无原生模块）
  ├─ shell/main
  │    ├─ hub-home.ts           解析 AGENT_HUB_HOME（Finder 启动无 shell env）
  │    ├─ desktop-pane.ts       读 shell-apps.json（当前按 agentId 索引）
  │    ├─ web-pane.ts           硬编码 WEB_AI_HOSTS 域名白名单
  │    └─ status-client.ts      托管 Go 状态服务（关闭超时 3s → SIGKILL）
  ├─ web/（React 19 + Astryx）  GROUPS / COLOR / MARK / CLI_RUNTIMES / ASSETS 硬编码
  └─ cmd/quorum-status（Go 1.22）
       ├─ ProcessRegistry       内置 Claude / Codex / OpenCode 三个 adapter
       └─ Engine + SSE          2s 进程轮询 + 200ms Hub 事件防抖推导
```

落地插件必须直面的四个现实约束：

1. **主目录不能硬编码 `~/.agent-hub`**：全仓库（含 LaunchAgent 反查与多实例冒烟）统一以 `AGENT_HUB_HOME` 为准；
2. **三进程消费同一份插件元数据**：`quorum-status` 只负责状态，原生入口在 `shell/main`，分组/图标在 `web/`，必须定义单一事实源；
3. **Finder 启动没有用户 shell `PATH`**：`Quorum.app` 双击启动时通常找不到 nvm / fnm / Homebrew 下的 `node`；
4. **退出预算只有 3 秒**：`StatusClient.terminate()` 在 `SIGTERM` 后仅等 3s 便会 `SIGKILL` `quorum-status`，插件收尾超时必须严格小于此值，否则必然留下孤儿进程。

## 3. 总体方案（结论）

**采用“声明式清单 + 宿主信任锁文件 + 语言无关 sidecar 协议”的分层架构，不把 Bun 作为必需运行时。**

### 3.1 目录布局与信任锚点

```text
$AGENT_HUB_HOME/
  hub.json
  plugins-lock.json              # 宿主独占（0600）：记录已信任插件的哈希、批准权限与白名单域名
  plugins/
    <plugin-id>/
      plugin.json                # 声明式清单：id、runtime、capabilities、ui、native、entry、permissions
      assets/
        icon.png                 # 可选位图图标（仅允许 PNG/WebP，<= 128KB）
      bin/
        adapter-darwin-arm64     # 可选：status sidecar 可执行文件（或通用 ./adapter）
        adapter-darwin-x64
      README.md
```

### 3.2 三进程数据流与职责边界

```text
$AGENT_HUB_HOME/plugins/*/plugin.json + plugins-lock.json
   │
   ├──► agent-hub（配置与探测事实源）
   │      ├─ CLI：agent-hub plugin add / list / trust / remove / doctor
   │      ├─ 校验清单 schema、锁定 SHA-256 与用户批准的权限
   │      ├─ GET /v1/plugins：对外输出已信任插件的元数据（供壳与 UI 消费）
   │      └─ 合并 detect / wake 到 host-discovery 与 Agent 注册默认项（P1）
   │
   ├──► shell/main（原生入口与图标代理）
   │      ├─ DesktopPaneHost：合并 native.desktop（shell-apps.json 按 agentId 优先）
   │      ├─ WebPaneHost：合并已锁存的 native.web 域名（强制 https 且禁私网/localhost）
   │      └─ IPC：读取并校验插件 PNG/WebP 图标转为 data URL 下发给 renderer
   │
   └──► quorum-status（Go 状态宿主：PluginHost）
          ├─ 仅加载锁文件校验通过、且 capabilities 含 "status" 的插件
          ├─ 只为当前 Hub 已注册的 runtime 按需拉起 sidecar
          ├─ per-plugin 独立 goroutine 并发轮询（JSON-RPC 2.0 / stdio）
          └─ 写入内存缓存供 Engine.Apply() 非阻塞读取
```

宿主不关心 sidecar 用什么语言实现：

- Go / Rust：编译为单文件二进制（`entry.runtime = "binary"`，最推荐）；
- Bun：作者可用 `bun build --compile` 产单文件，宿主同样按 `binary` 对待；
- Node（可选）：`node adapter.js`，需经由宿主注入的可控 Node 路径启动（见 §6.1）；
- **Bun 是插件开发/编译工具，不是 Quorum 的运行时依赖。**

### 3.3 分层演进策略（Tier 1 声明式 + Tier 2 Sidecar）

现有 3 个内置 adapter 的数据源分别是 JSON 文件 + PID 存活（Claude）、JSONL 尾部事件（Codex）、只读 SQLite 查询（OpenCode）。因此：

- **P0 先落地 Tier 2（Sidecar 协议）**：表达力无上限，能立刻承接任意私有协议或复杂数据源；
- **P2 演进 Tier 1（声明式只读探针）**：在 `plugin.json` 中支持声明式规则（JSON/JSONL/只读 SQLite），让 80% 常规 CLI Agent 做到**零代码、零额外常驻进程、零跨架构编译、天然只读安全**；复杂场景再下沉到 Sidecar。

## 4. 插件能力与承载方式

一个插件可通过 `capabilities` 组合以下能力；**不含 `"status"` 的纯声明式插件不需要任何可执行代码**。

| 能力 | `capabilities` 项 | 是否需要代码 | 宿主与承载 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| 实时状态 | `"status"` | 是（P2 可选声明式） | `quorum-status` `PluginHost` spawn sidecar | 读 `~/.my-agent/sessions/*.json` 等 |
| 原生入口 | `"native"` | 否 | `shell/main`（`DesktopPaneHost` / 终端 / `WebPaneHost`） | 支持 `desktop` / `terminal` / `web` 共存，按 `desktop > terminal > web` 路由 |
| 分组与展示 | `"ui"` | 否 | `shell/main` → `web/` | 显示名、分组别名、图标、主题色、默认终端 |
| 本机探测 | `"detect"`（P1） | 否 | `agent-hub` `host-discovery` | 探测 CLI 命令、`.app` 或配置目录，进设置页候选列表 |
| 会诊模板 | `"wake"`（P1） | 否 | `agent-hub` `config` | 仅提供注册时的默认 `WakeSpec` 模板，仍受 Hub 限额与 `cleanEnv` 约束 |
| UI 扩展 | — | 不支持 | — | 禁止 renderer DOM / JS / CSS 注入 |

## 5. 清单格式与冲突规则

### 5.1 `plugin.json` Schema（`schemaVersion = 1`）

位置：`$AGENT_HUB_HOME/plugins/<plugin-id>/plugin.json`

```json
{
  "schemaVersion": 1,
  "id": "my-agent",
  "runtime": "my-agent",
  "displayName": "My Agent",
  "version": "0.1.0",
  "capabilities": ["status", "native", "ui"],
  "engines": {
    "quorum": ">=0.2.0",
    "protocol": 1
  },
  "ui": {
    "aliases": ["my-agent", "mya"],
    "color": "#4d6bfe",
    "mark": "M",
    "icon": "./assets/icon.png",
    "iconDark": "./assets/icon-dark.png",
    "defaultTerminal": "warp"
  },
  "entry": {
    "runtime": "binary",
    "targets": {
      "darwin-arm64": "./bin/adapter-darwin-arm64",
      "darwin-x64": "./bin/adapter-darwin-x64"
    },
    "args": []
  },
  "native": {
    "desktop": {
      "appName": "My Agent",
      "processName": "My Agent",
      "bundleId": "com.example.myagent"
    },
    "terminal": {
      "command": "my-agent"
    },
    "web": {
      "url": "https://app.my-agent.example"
    }
  },
  "detect": {
    "cli": "my-agent",
    "apps": ["My Agent.app"],
    "configDirs": [".my-agent"]
  },
  "wake": {
    "command": "my-agent",
    "args": ["--headless"],
    "stdinPrompt": true,
    "parse": "raw"
  },
  "permissions": {
    "fs": ["~/.my-agent"],
    "process": ["list"],
    "network": false
  }
}
```

### 5.2 字段校验规则

- **标识符约束**：`id` 与 `runtime` 必须匹配 `/^[a-zA-Z0-9._-]+$/`（与 Hub `agentId` 正则一致），且插件目录名必须与 `plugin.json` 中的 `id` 完全相同；
- **`runtime` 对齐**：状态合并以 `runtime` 与 Hub 的 `agent.runtime` 精确匹配为前提；
- **`entry` 规则**：
  - 仅当 `capabilities` 包含 `"status"` 时才允许并要求存在 `entry`；
  - `entry.runtime`：P0 支持 `"binary"`（默认/推荐）与 `"node"`；
  - 入口路径优先匹配 `entry.targets["<os>-<arch>"]`（如 `darwin-arm64` / `darwin-x64`），未设 `targets` 时回退 `entry.command`；
  - 入口路径必须为插件目录内相对路径，经 `EvalSymlinks` 解析后仍必须位于插件目录之内，禁止 `..` 越界与目录外符号链接；
  - `entry.args` 禁止携带解释器内联执行参数（如 `node` 的 `-e` / `--eval` / `-p` / `-r` / `--import`），防止绕过文件哈希校验；
- **`native` 规则**：
  - 使用嵌套多承载结构 `native.{desktop, terminal, web}`（不再使用扁平单选 `kind`），与现有 `web/omb-data.js` 的 `desktop > terminal > web` 路由顺序完全对齐；
  - `native.web.url` 必须为 `https:`，禁止 `localhost`、`127.0.0.0/8`、`::1` 及 RFC1918 私网地址；
- **`ui` 图标规则**：
  - `icon` / `iconDark` 仅接受插件目录内的 PNG / WebP 位图文件，单文件上限 `128 KiB`，由 `shell/main` 校验魔数后转 `data:` URL 下发（不接受 SVG，避免脚本/外链注入风险）；
- **`permissions` 说明**：P0/P1 为**透明声明 + 信任锁审批项**（修改权限即触发锁文件失效并要求用户重新确认），不构成操作系统级强制沙箱。

### 5.3 冲突优先级与热重载

1. **内置 adapter vs 插件**：内置 `claude` / `codex` / `opencode` 默认优先于同 `runtime` 插件；仅当用户在 `plugins-lock.json` 中显式设置 `"overrideBuiltin": true` 时允许插件接管；
2. **多插件同 `runtime` 冲突**：按锁文件中登记顺序先者生效，冲突插件标记为 `disabled: runtime_conflict`，在 `agent-hub plugin doctor` 与设置页提示，不静默覆盖；
3. **桌面应用映射优先级**：`shell-apps.json`（按 `agentId` 精确配置） > 插件 `native.desktop`（按 `runtime` 匹配） > `DesktopPaneHost` 内置默认；
4. **热重载**：插件安装、卸载或锁文件更新后，通过既有 `POST /v1/reload`（以及 `quorum-status` 对 `plugins-lock.json` mtime 的检测）触发增量重载，无需重启整个 Electron 应用。

### 5.4 Tier 1 声明式只读探针（已实现）

`capabilities` 含 `status` 的插件可以二选一：

- `entry`：Tier 2 sidecar（任意语言，JSON-RPC 2.0）
- `probe`：Tier 1 只读探针（零代码、零常驻子进程）

两者不能同时存在。`probe` 示例：

```json
{
  "probe": {
    "kind": "json",
    "path": "~/.my-agent/session.json",
    "fields": { "state": "$.status", "since": "$.updatedAt", "pid": "$.pid" },
    "map": { "busy": ["running"], "waiting": ["needs_input"], "idle": ["done"] }
  },
  "permissions": { "fs": ["~/.my-agent"], "process": [], "network": false }
}
```

支持：

| kind | 读取方式 | 关键字段 |
| :--- | :--- | :--- |
| `json` | 整个 JSON 文件 | `path`, `fields` |
| `jsonl` | 尾部事件行，取最后一条有效 JSON | `path`, `tailBytes`, `fields` |
| `sqlite` | `sqlite3 -readonly -json` 固定模板 `SELECT * FROM <table> [LIMIT 1]` | `path`, `query`, `fields` |

约束：

- `path` 必须是绝对路径或 `~` 前缀，且落在 `permissions.fs` 声明范围内；
- `sqlite.query` 只允许 `SELECT * FROM <table>` 或 `SELECT * FROM <table> LIMIT 1`；`WITH`、函数、`JOIN`、`WHERE`、注释、多语句与扩展加载均拒绝；
- 状态默认识别 `busy|running|working` → busy、`waiting|blocked|needs_input` → waiting、`idle|done|completed` → idle，可用 `map` 覆盖；
- 无法判断时返回 `null`，宿主按现有宽限/TTL 规则处理；
- 只读探针不启动进程（sqlite 只调用系统 `sqlite3 -readonly`），因此没有 sidecar 退出/孤儿风险。

最小示例：[examples/plugin-probe](../examples/plugin-probe)。

## 6. Sidecar 协议与进程管理

### 6.1 宿主拓扑与 Node 运行时定位

**状态 sidecar 的唯一宿主是 Go `quorum-status` 内的 `PluginHost`**（不再与 Electron `utilityProcess` 混用两套架构）：

- `entry.runtime = "binary"`：Go 直接启动目标架构可执行文件，无外部运行时依赖；
- `entry.runtime = "node"`：为避免 macOS Finder 启动缺少用户 `PATH` 导致找不到 `node`，`StatusClient` 启动 `quorum-status` 时探测并透传 `QUORUM_PLUGIN_NODE_BIN`（指向受控的本机 Node >= 22 路径）；若本机未装 Node，可按配置回退到 `ELECTRON_RUN_AS_NODE=1` 复用 Electron 44 内置 Node 24（但需明确告知单个常驻进程约 40–60MB 内存开销，因此可分发插件仍推荐轻量 `binary`）。

### 6.2 传输帧与健壮性

- 传输通道：`stdio` + JSON Lines（每行一条 JSON-RPC 2.0 消息，以 `\n` 结尾）；
- **单行长度上限 `64 KiB`**：超出立即判定协议违规并断开重启，防止故障插件拖垮 `quorum-status` 内存；
- **非 JSON 杂音防护**：插件依赖库误打到 `stdout` 的非 JSON 行丢弃并记入告警计数（不原样写入主日志）；
- **`stderr` 诊断缓冲**：宿主以 `4 KiB` 环形缓冲区截留插件 `stderr`，脱敏后供 `agent-hub plugin doctor` 排查，不直接刷屏主日志。

### 6.3 协议方法

#### 1) `initialize`（启动握手，超时 2s）

宿主 → 插件：

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "initialize",
  "params": {
    "protocol": 1,
    "host": "quorum-status",
    "version": "0.2.0",
    "runtime": "my-agent"
  }
}
```

插件 → 宿主：

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "protocol": 1,
    "runtime": "my-agent",
    "capabilities": ["status"]
  }
}
```

校验：`result.protocol` 必须等于 `1`，`result.runtime` 必须与清单一致，否则握手失败并中止进程。

#### 2) `status`（周期查询，每 2s，与 `procTicker` 对齐）

宿主 → 插件（携带该 runtime 下当前注册的 Agent 列表，便于支持多实例 / 多工作区匹配）：

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "status",
  "params": {
    "now": "2026-12-06T05:00:00Z",
    "agents": [
      { "id": "my-agent-main", "cwd": "/Users/alice/repo" }
    ]
  }
}
```

插件 → 宿主：

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "result": {
    "state": "busy",
    "since": "2026-12-06T04:59:58Z",
    "pid": 41820,
    "cwd": "/Users/alice/repo"
  }
}
```

字段约束：

- `state` 只能是 `"busy"` / `"waiting"` / `"idle"`；无法判断时返回 `"result": null`，不要猜测；
- `since` 为 RFC3339 时间戳；`pid`、`cwd` 为可选扩展字段（P0 按 runtime 聚合，同时预留给后续同 runtime 多实例精确归属）；
- 错误返回标准 JSON-RPC error，只影响该插件，不影响整帧快照：

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "error": { "code": -32000, "message": "session file unreadable" }
}
```

#### 3) `shutdown`（优雅退出与防孤儿契约）

- 宿主关闭预算约束：Electron `StatusClient` 给 `quorum-status` 的关闭窗口是 **3 秒**（`SIGTERM → 3s → SIGKILL`）；
- 因此 `quorum-status` 收到 `SIGINT` / `SIGTERM` 后，**并行**向所有插件发送 `shutdown`，最多等待 **`1.2s`**；
- 超时未退出的插件，使用独立进程组（`SysProcAttr{Setpgid: true}`）执行 `syscall.Kill(-pgid, SIGKILL)` 强杀整棵子进程树，确保 `quorum-status` 总收尾时间 `< 2.5s`；
- **硬性防孤儿契约**：所有插件 sidecar 必须监听 `stdin` 的 EOF / 管道关闭事件并在收到后立即退出，避免宿主被 `SIGKILL` 后遗留孤儿进程。

### 6.4 并发轮询与防阻塞设计

现有 `Engine.Apply()` 会同步调用 `ProcessRegistry.Refresh()`，且 200ms Hub 事件防抖与 2s `procTicker` 都会触发它。接入外部 sidecar 后：

- **禁止在 `Engine.Apply()` 主路径上同步等待 sidecar I/O**；
- `PluginHost` 为每个已激活插件维护独立后台 goroutine（每 2s 轮询，单次 `status` 超时 `500ms`），将最新有效状态写入只读快照缓存；
- `Engine.Apply()` 仅从缓存 `O(1)` 读取 `ProcessStates`，任一慢插件或超时都不会拖慢 Hub 事件推导或 `waitReady` 门闩；
- 连续失败退避：`1s → 2s → 5s → 15s → 30s`，成功即重置；连续失败超过 5 次（或进程短时间内反复崩溃）进入熔断状态 `degraded`，可通过 reload 或手动重试恢复。

## 7. 状态合并与失败降级语义

沿用 `DeriveAgents` 的五态优先级：

```text
线程推导 best + 插件 ProcessState
  → busy(4) > failed(3) > waiting(2) > done(1) > idle(0)
```

需明确区分三种返回结果对缓存与 UI 的影响（对照现有 `derive.go` 中未直接消费 `StateIdle` 的事实）：

| 插件返回 / 状况 | 缓存更新动作 | 对 `DeriveAgents` 与提醒的影响 |
| :--- | :--- | :--- |
| `busy` | 写入缓存并刷新时间戳 | 提升到 `busy(4)`，可覆盖线程的 `done` |
| `waiting` | 写入缓存并刷新时间戳 | 提升到 `waiting(2)`，并置 `waiting_on_you = true` |
| `idle`（明确结束） | **立刻清除**该 runtime 活跃态覆盖 | 立即回落到线程推导状态，触发 `agent.state_changed` 完成提醒 |
| `null`（未知）或单次偶发超时/报错 | 短暂宽限（最多保留上一帧 `1–2` 个周期，≤ 4s） | 避免偶发文件锁/抖动造成侧栏状态闪烁 |
| 连续失败 ≥ 2 次 / 超过宽限 TTL（6s） / 进程崩溃 | **强制清空**该 runtime 缓存 | 防止插件异常退出后侧栏永远卡死在 `busy` |
| `failed` / `done` | 宿主校验拒绝，按协议错误处理 | 插件不允许制造 `failed` / `done` |

## 8. 安全边界与信任模型

### 8.1 P0：本地受控插件（必须全部落地）

1. **宿主侧信任锁（`plugins-lock.json`，权限 `0600`）**：
   - 记录每个已启用插件的 `id`、`version`、`manifestSha256`、`entrySha256`、已批准的 `permissions` 与 `native.web.url`；
   - 未登记在锁文件中、或磁盘内容与锁文件哈希不一致的插件，**默认拒绝加载**（本地开发调试仅在显式开启 `--allow-dev-plugins` 或执行 `agent-hub plugin trust` 后放行）；
2. **最小环境变量（`cleanEnv`）**：
   - `quorum-status` 进程环境可能携带 `AGENT_HUB_TOKEN`；spawn 插件前**必须**过滤所有 `AGENT_HUB_*`、`QUORUM_*` 等宿主敏感变量（对齐 `src/waker.ts` 的 `cleanEnv`），仅透传基础环境（`HOME`、`USER`、`PATH`、`LANG`、`TMPDIR`、`XDG_*` 及插件声明所需的官方只读路径变量）；
3. **入口路径与参数校验**：
   - `EvalSymlinks` 校验入口文件严格留在插件目录内；禁止 `..` 越界与解释器内联执行参数；
4. **渲染与日志隔离**：
   - 插件不继承任何 Electron renderer 权限；
   - 图标仅接受 ≤ 128KB 的 PNG/WebP 位图；
   - 禁止将插件 `stdout` 原文或敏感路径写入主日志。

### 8.2 P1：原生入口确认与 macOS Gatekeeper 处理

- 安装或更新插件时（`agent-hub plugin add`），CLI 清晰展示插件声明的 `permissions`、`native.desktop.bundleId`、`native.web.url`、`wake` 模板，经用户确认后写入 `plugins-lock.json`；
- 权限或 `web.url` 发生变更时，更新自动挂起，需用户重新确认；
- `WebPaneHost` 仅放行已锁存在 `plugins-lock.json` 里的 `https:` 域名，并继续沿用独立的 `persist:web:<host>` 会话分区与 `sandbox: true`、`nodeIntegration: false`；
- 对下载自外部的未公证 macOS 二进制，检测 `com.apple.quarantine` 属性并在 `doctor` 中给出可读引导（**宿主绝不静默移除 quarantine 属性**）。

### 8.3 P3：可分发插件的强隔离演进方向

> **为什么不采用 `sandbox-exec` 或“独立低权限用户”？**
> - macOS 的 `sandbox-exec` 早已 deprecated，无官方策略兼容性保障，且极易与 Node/Bun/动态库加载及 JIT 冲突；
> - “独立低权限用户”在桌面端既需要管理员权限创建账号，又**天然无法读取当前用户的 `~/.my-agent/` 会话文件**，与状态 adapter 的核心职责直接矛盾。

更现实的 P3 强隔离路径：

1. **优先推广 Tier 1 声明式只读探针**（P2 起步），从根源上消除第三方任意代码执行；
2. **签名与公证验真**：对外部 `binary` 插件校验 `codesign --verify`（Developer ID）与版本兼容矩阵；
3. **WASI / WASM 沙箱评估**：若未来确需对外分发含自定义逻辑的强隔离插件，优先评估 WASM/WASI（跨平台、无 90MB 包体、原生 capability-based 只读目录预挂载、默认无网络）。

## 9. Bun 方案对比

| 方案 | 开发体验 | 包体与内存成本 | 兼容性与运维 | 签名/分发 | 结论 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Bun 内置进 Quorum** | 直接跑 TS | 主包每架构约 +90MB | Node API 非 100%，多维护一套运行时 | 随 App 签名/公证，链路变长 | **不推荐** |
| **Bun 编译为插件 sidecar** | TS 零配置 + `bun build --compile` | 每插件磁盘 50–100MB，内存 ~30MB+ | 作者自担，宿主按 `binary` 无感处理 | 插件自行签名，Quorum 校验锁文件哈希 | **可选路径** |
| **Go `PluginHost` + 轻量 `binary`（Go/Rust）** | 需编译但工具链成熟 | 每插件磁盘 2–10MB，内存 < 10MB | 无外部运行时依赖，最稳 | 按架构产出，Quorum 校验哈希 | **推荐默认** |
| **Go `PluginHost` + `node` 脚本** | JS/TS（Node 24 原生 strip-types + `node:sqlite`） | 磁盘几乎 0；常驻进程 ~30–60MB | 依赖受控 Node 路径或 `ELECTRON_RUN_AS_NODE` | 脚本哈希直验，无需跨架构编译 | **轻量备选** |

### 关于 Bun 的补充评估

- **优势**：TS 零配置、启动快、`bun test` 体验好、`bun build --compile` 能把插件打成单文件让用户免装环境；
- **代价**：单文件体积大（~90MB/架构）、不能换取免费的安全沙箱（仍以当前用户运行）、使用 Bun 专属 API 后无法回退 Node；
- **关键事实更新**：Quorum 当前运行在 **Electron 44（Node 24）** 上，Node 24 已经内置 `node:sqlite` 和 TypeScript type stripping；连“读 SQLite”或“轻量写 TS”都不必为了 Bun 去承担 90MB 包体。
- **最终结论**：**不内置 Bun；协议保持语言无关，作者愿意用 Bun 编译成 `binary` 随时兼容，但默认推荐轻量静态 `binary` 或纯 JS/TS + Node 路径。**

## 10. 落地路线

### P0：状态 Sidecar 协议与信任基础

- 定义 `$AGENT_HUB_HOME/plugins/` 扫描、`plugin.json` schema 校验与 `$AGENT_HUB_HOME/plugins-lock.json`（`0600`）锁校验；
- `cmd/quorum-status` 实现并发 `PluginHost`：
  - 支持 `initialize` / `status` / `shutdown`（JSON-RPC 2.0 over stdio）；
  - 与 `Engine.Apply()` 解耦（独立 goroutine 轮询 + 缓存 + 4s 宽限 / 6s TTL 清空）；
  - `cleanEnv` 剔除敏感变量、`64 KiB` 单行上限、`1.2s` 退出 + 进程组强杀 + 强制 `stdin` EOF 退出契约；
- P0 先支持 `binary`（含 `targets.<os>-<arch>`）与可选受控 `node` 入口；
- 保留现有 Claude / Codex / OpenCode 内置 Go adapter 不迁移；
- 交付 1 个最小示例插件 + 自动化冒烟测试（覆盖正常态、超时宽限、崩溃防卡 `busy`、退出无孤儿进程、锁文件篡改拒载）。

### P1：三进程打通、原生映射统一与 CLI 管理

- `agent-hub` 增加 `GET /v1/plugins` 及 `agent-hub plugin add / list / trust / remove / doctor` CLI（暂沿用当前 `package.json` 的 `agent-hub` bin 名，后续品牌收口时统一加 `quorum` 别名）；
- `shell/main` 接入已锁存插件：
  - `DesktopPaneHost` 合并 `native.desktop`（保持 `shell-apps.json` 按 `agentId` 优先兼容）；
  - `WebPaneHost` 动态放行已确认的 `native.web.url`（强制 `https:` 且禁私网/环回）；
  - 新增受控图标读取 IPC（仅 PNG/WebP ≤ 128KB 转 `data:` URL）；
- `web/` 将 `GROUPS`、`COLOR`、`MARK`、`CLI_RUNTIMES`、`ASSETS` 改为“内置默认 + 插件元数据动态合并”；
- 接入可选的 `detect`（设置页本机探测）与 `wake`（Agent 注册默认模板），以及热重载联动。

### P2：开发者体验与 Tier 1 声明式探针

- 发布 `@quorum/plugin-sdk`（TS 类型、JSON-RPC 2.0 封装、内置 `stdin` EOF 自动退出处理，兼容 Node 24 与 Bun）；
- 提供 `create-quorum-plugin` 模板与 `agent-hub plugin test <dir>` 协议合规自检工具；
- 评估并落地 Tier 1 声明式只读探针（JSON 字段 / JSONL 尾部 / SQLite 只读查询），覆盖绝大多数免代码状态接入场景。

### P3：对外分发与强隔离

- 二进制插件 `codesign --verify` 签名校验与 `engines.quorum` 兼容矩阵检查；
- 评估 WASI / WASM 作为可分发代码插件的强沙箱载体；
- 视生态规模决定是否建设只读插件索引与升级源。

## 10.1 P0 落地记录（2026-12-06）

已实现：

- `$AGENT_HUB_HOME/plugins/<id>/plugin.json` 扫描与 schema/路径/参数校验；
- `plugins-lock.json`（0600）信任锁：manifest/entry SHA-256、权限、web url 校验，篡改拒载；
- Go `PluginHost`：`initialize` / `status` / `shutdown` JSON-RPC 2.0 over stdio，2s 并发轮询，500ms 超时，null/错误宽限，崩溃清缓存，退避重启；
- 进程组 `Setpgid` + `SIGKILL` 整树、1.2s 退出预算、`stdin` EOF 契约；
- `binary` 与受控 `node` 入口（`QUORUM_PLUGIN_NODE_BIN`，Electron 内置 Node 走 `ELECTRON_RUN_AS_NODE=1`）；
- `agent-hub plugin list / trust / remove / doctor`；
- 示例插件 `examples/plugin-demo` 与 `scripts/plugin-smoke.mjs`（正常 busy→idle、退出无孤儿）。

未实现（后续）：`GET /v1/plugins`、shell/web 三进程元数据合并、`detect/wake`、Tier 1 声明式探针、插件 SDK/模板、签名/WASI。

> 上面这条是 10.1（P0）当时的状态快照。其中 `GET /v1/plugins`、三进程元数据合并、`detect/wake`、Tier 1 探针、插件 SDK/模板均已在此后各节落地；**当前仍未实现的只剩签名/公证与 WASI 强隔离**。

## 10.2 P1 进展：shell/web 元数据合并（2026-12-06）

已实现：

- `shell/src/main/plugin-meta.ts`：读取并校验 `plugins-lock.json` + `plugin.json`，输出已信任插件的 `native.desktop / native.terminal / native.web / ui`；
- `DesktopPaneHost.getApps()`：内置默认 < 插件 `native.desktop` < `shell-apps.json`（按 agentId）三级合并；
- `WebPaneHost.parseInitialUrl()`：内置网页白名单 + 已锁存插件 `native.web.url` 域名，继续禁止 http / 环回 / 私网；
- `shell:plugins` IPC：renderer 读取已信任插件元数据；
- `web/omb-data.js`：动态合并 `GROUPS`（显示名/别名）、`COLOR`、`MARK`、`CLI_RUNTIMES`、插件图标 data URL；
- `brandSrc()` 优先使用插件 PNG/WebP 图标（≤128KB，魔数校验）；
- `openAgentNative()` 支持插件 `native.web.url`、`native.desktop`（按 runtime 匹配）和插件 terminal runtime；
- 新增 `scripts/plugin-meta-smoke.mjs`，覆盖信任锁、UI 字段、PNG data URL、desktop 索引、web 域名与篡改拒载。

追加实现（同一轮）：

- `agent-hub` 新增 `GET /v1/plugins`，输出已信任插件的 `id/runtime/version/capabilities/ui/native/detect/wake/permissions`，供壳、设置页和外部工具消费；
- `scanHostsBase(home)` 合并插件 `detect` 候选（CLI 命令、`.app`、配置目录），候选带 `runtime`，设置页注册时使用插件 runtime；
- `POST /v1/agents` 在没有显式 `wake` 时使用插件 `wake` 模板，仍经 `makeAgent` / `hardenConsultWake` 兜底；
- `scripts/plugin-hub-smoke.mjs`：真实启动 Hub，验证 `/v1/plugins`、`/v1/hosts` detect、`POST /v1/agents` wake 注入与篡改拒载。

最后一轮（同轮完成）：

- `agent-hub plugin add <dir> [--force] [--override-builtin]`：复制插件目录到 `$AGENT_HUB_HOME/plugins/<id>` 并自动 trust；
- 热重载：shell 每 1.5s 检查 `plugins-lock.json` 与 `plugins/` 的 mtime/size，变化时广播 `shell:plugins-changed`；renderer 收到后清空元数据缓存并刷新 Agent 列表；Go `PluginHost` 在 `SetActiveRuntimes` 时对比插件签名，变化时取消旧 runner、重建索引并重启 sidecar（带 generation 防误删新 runner）；
- 设置页候选列表使用插件图标（`brandSrc()` 按 runtime 读取插件 PNG/WebP data URL）。

Tier 1 已实现：Go `status/probe.go` 支持 json / jsonl / sqlite 只读探针，`PluginHost` 对 probe-only 插件直接轮询，不启动 sidecar；`agent-hub plugin add` 与 `trust` 支持无 entry 的 probe-only 清单；新增 `examples/plugin-probe` 与 Go 单测（JSON busy/idle、权限越界拒绝、宿主热加载）。

尚未实现：插件 SDK/模板、签名公证与 WASI 强隔离。

## 10.3 P2 开发者体验：SDK 与模板（2026-12-06）

已实现两个可独立发布的包：

- `packages/plugin-sdk` → `@quorum/plugin-sdk`：协议类型、`handleMessage()`、`runPlugin()`、`defineStatusPlugin()`；处理 initialize/status/shutdown、状态校验、JSON-RPC 错误、stdin EOF/SIGTERM 自动退出；
- `packages/create-quorum-plugin` → `create-quorum-plugin`：`status`（Node sidecar + SDK）与 `probe`（Tier 1 声明式）两种脚手架；
- 根脚本：`build:plugin-sdk` / `test:plugin-sdk` / `smoke:plugin-template`，已接入 `npm run verify`；
- `scripts/plugin-template-smoke.mjs` 会真实启动生成的 status 插件，完成 initialize → status → shutdown 握手。

尚未实现：远程发布、插件签名/公证、插件索引。

## 10.4 P3：签名公证与 WASI 隔离（2026-12-06）

### 签名/公证

- `binary` 插件入口如果是 Mach-O，状态服务用 `/usr/bin/codesign --verify --strict --deep` 检查签名；
- `--require-signed-plugins`（或 `QUORUM_REQUIRE_SIGNED_PLUGINS=1`）要求签名通过，否则拒载；
- `--require-notarized-plugins`（或 `QUORUM_REQUIRE_NOTARIZED_PLUGINS=1`）额外要求 `/usr/sbin/spctl --assess --type execute` 通过；
- 默认只记录/报告，不阻断本地开发；`agent-hub plugin doctor` 会显示 `签名/公证: OK` 或具体失败原因；
- 脚本（Python/Node）和 `.wasm` 不做 Mach-O 签名检查。

注意：`spctl` 对命令行二进制可能返回 `rejected (the code is valid but does not seem to be an app)`；需要严格公证校验的分发场景建议把插件做成已签名的 `.app`/标准可执行分发形态，并用 `--require-notarized-plugins` 验证。

### WASI 隔离

- `entry.runtime = "wasi"`，入口必须是 `.wasm`；
- 使用 Go 内置 `wazero` 运行，模块通过 stdio 走同一套 JSON-RPC 协议；
- 默认**没有宿主文件系统 preopen、没有网络、没有子进程**，只有 stdin/stdout/stderr 和有限环境变量；
- 因此 WASI 插件适合纯计算/编码转换；需要读本机会话文件的 status 插件优先用 Tier 1 `probe` 或已签名 binary；
- 示例：[examples/plugin-wasi](../examples/plugin-wasi)。

尚未实现：`engines.quorum` 的完整 semver 兼容矩阵、WASI 只读目录预挂载、远程插件索引与签名分发。

## 10.5 P4：远程索引与 engines 兼容矩阵（2026-12-06）

### 索引

- `agent-hub plugin index <https-url>`：拉取索引、校验 schema/重复项/https/tarball sha256，写入 `$AGENT_HUB_HOME/plugins-index.json`（0600）；
- `agent-hub plugin install <id>[@<version>] [--index <url>] [--force]`：从缓存/指定索引选择兼容版本，下载 tarball、校验 sha256、解包、`plugin add` 并信任；
- 索引项格式：`id/version/runtime/displayName/description/tarball/sha256/engines.quorum`；
- 默认强制 https；`QUORUM_PLUGIN_INDEX_INSECURE=1` 只允许本地 `127.0.0.1/localhost` 测试镜像；
- 安装仍走信任锁：索引只负责分发，不绕过 `plugins-lock.json`。

### engines.quorum

- 插件可声明 `engines.quorum`，支持 `>=`、`>`、`<=`、`<`、`=`、`^`、`~`、空格与集、`||` 或集；
- `agent-hub plugin trust/add/install` 会用当前 `HUB_VERSION` 校验，不满足直接拒绝；
- Go `PluginHost` 用同一套规则再做一次运行时门禁（防止旧锁/手工放置的插件绕过）；
- 语义细节：
  - `^0.2.0` → `>=0.2.0 <0.3.0`；`^1.2.0` → `>=1.2.0 <2.0.0`；
  - `~0.2.0` → `>=0.2.0 <0.3.0`；
  - 空范围 = 不限制；`dev` 版本跳过门禁（本地开发）。

尚未实现：多平台 tarball 选择、索引签名、插件撤回/yank、依赖解析。

## 10.6 P5：索引签名、多平台包与撤回（2026-12-06）

### 索引签名

- 索引可带 `signature: { algorithm: "ed25519", keyId?, value }`；
- `agent-hub plugin index <url> --public-key <pem>` 使用本地公钥验签，缺公钥时拒绝已签名索引；
- `--require-signature` 强制索引必须验签；
- 签名覆盖 `canonicalIndexPayload()`：`schemaVersion`、`issuedAt`、`expiresAt`、`plugins`、`revoked`，不包含 `signature` 自身；
- 缓存记录 `verified`，`plugin install` 可要求 `--require-signature` 使用已验签缓存。

### 多平台 tarball

```json
"targets": {
  "darwin-arm64": { "tarball": "https://.../demo-arm64.tgz", "sha256": "..." },
  "darwin-x64":   { "tarball": "https://.../demo-x64.tgz",   "sha256": "..." }
}
```

- 没有 `targets` 时回退旧的单包 `tarball/sha256`；
- `plugin install` 按 `process.platform-process.arch` 选包，也可 `--platform darwin-arm64` 覆盖；
- 每个平台包独立校验 SHA-256。

### 撤回

- 索引可带 `revoked: [{ id, version?, reason?, at? }]`；
- `plugin install` 拒绝已撤回版本；`plugin list` 标记 `REVOKED`；`plugin doctor` 失败；
- 状态服务、shell 元数据和 Hub `/v1/plugins` 读取 `plugins-index.json`，运行时跳过已撤回插件；
- 索引缓存 mtime 进入状态服务插件签名，撤回后会自动重载。

尚未实现：索引签名密钥轮换/多公钥信任库、撤回的在线实时推送、平台包依赖解析。

## 10.7 P6：多公钥信任库、实时撤回与依赖解析（2026-12-06）

### 多公钥信任库

- `$AGENT_HUB_HOME/plugin-index-keys.json`（0600）保存 `keyId → 公钥 + SHA-256 指纹 + 加入时间`；
- `agent-hub plugin key add <keyId> --public-key <pem>` / `key list` / `key remove <keyId>`；
- `plugin index` / `install` / `watch` 自动按签名里的 `keyId` 从信任库选公钥；`--public-key` 仍可覆盖；
- 签名 keyId 不在信任库时拒绝。

### 实时撤回推送

- 索引可声明 `revocationFeed`（https SSE 地址）；
- `agent-hub plugin watch <index-url>` 订阅 SSE，事件 `event: index` 携带一份完整的、带签名的索引快照；
- 每份快照都重新走 Ed25519 验签，再写回 `plugins-index.json`（保留 `verified`）；
- 状态服务/shell 已经监听索引缓存 mtime，因此撤回会在下一次轮询/热重载时生效；
- 示例：`scripts/plugin-watch-smoke.mjs`。

### 依赖解析

索引项可声明：

```json
"dependencies": [
  { "id": "demo-dep", "version": ">=0.1.0" },
  { "id": "optional-dep", "version": "^1.0.0", "optional": true }
]
```

- `plugin install` 用 DFS 解析依赖，按依赖优先顺序安装；
- 支持 semver 范围、可选依赖、成环检测、缺失依赖报错；
- 每个依赖独立做 engines、撤回、平台包校验；
- 已信任且已安装的依赖默认跳过。

尚未实现：依赖冲突求解（不同父依赖要求不同大版本）、撤回推送断线重连退避、索引密钥轮换审计日志。

## 10.8 P7：依赖冲突、撤回重连与密钥审计（2026-12-06）

### 依赖冲突求解

- 同一依赖被多个父插件约束时，取所有约束的交集版本；
- 找不到交集时直接报 `依赖冲突 <id>: <parent> 要求 <range>；...`；
- 支持 semver 范围、可选依赖、成环检测；
- 选择结果仍逐个校验 engines、撤回状态和平台包；
- 仍有局限：目前是单版本选择 + 约束迭代，不做完整 SAT/多版本共存求解。

### 撤回重连退避

`agent-hub plugin watch` 的 SSE 连接断开后按指数退避重连：

```text
1s → 2s → 4s → 8s → 16s → 30s（封顶）
```

连接成功后退避重置；SIGINT/SIGTERM 会中止重连。每次收到的快照都重新验签。

### 密钥轮换审计

- `plugin key add` / `remove` / `rotate` 写入 `$AGENT_HUB_HOME/plugin-index-keys-audit.jsonl`（0600）；
- 审计行包含时间、事件（add/replace/remove/rotate）、keyId、指纹与前一指纹；
- `agent-hub plugin key rotate <old> <new> --public-key <pem>` 原子替换信任库密钥；
- `agent-hub plugin key audit` 查看轮换历史。

尚未实现：审计日志远程汇聚、密钥过期/吊销列表、依赖多版本共存。

## 10.9 P8：多版本共存、密钥生命周期与审计汇聚（2026-12-06）

### 依赖多版本共存

- `plugin install --multi-version` 按边独立解析依赖，同一 id 的不同版本可同时进入安装计划；
- 版本化目录：`plugins/<id>@<version>`；锁文件增加 `installId`，旧目录/旧锁完全兼容；
- CLI 只在实际出现同 id 多版本时才使用 `id@version` 目录；
- 状态服务按 runtime 仍只激活一个版本（重复 runtime 标记冲突），但多版本文件、锁记录和后续切换保留；
- 单版本/默认冲突模式仍保持 P7 的约束交集行为。

### 密钥过期与吊销

- `plugin key add ... --expires 2027-01-01T00:00:00Z` 写入到期时间；
- `plugin key revoke <keyId> --reason <text>` 标记吊销；
- `plugin key list` 显示 `usable/blocked`、到期时间与吊销状态；
- `usableKeyMap()` 在验签前过滤过期/吊销密钥；
- 审计日志记录 add/replace/remove/rotate。

### 审计日志远程汇聚

- Hub 新增 `POST /v1/plugins/audit`（`orchestrate` + human）与 `GET /v1/plugins/audit`（`read` + human）；
- Hub 把事件追加到 `$AGENT_HUB_HOME/plugin-audit.jsonl`（0600，单次最多 5000 条）；
- CLI：`agent-hub plugin audit push <hub-url> --token <token>`；
- 本地审计源是 `plugin-index-keys-audit.jsonl`。

尚未实现：多版本依赖的运行时同时激活、密钥吊销列表分发、审计日志签名与去重。

## 10.10 P9：多版本激活、吊销分发、审计签名去重（2026-12-06）

### 多版本激活

- 锁文件条目增加 `active`；`plugin activate <id>[@<version>]` 会把同 id 的其他版本置为 inactive；
- `plugin list` 显示 `active/inactive/REVOKED`；
- Go `PluginHost` 在一个 runtime 下优先选择 active 版本，否则保留最早版本；
- shell 元数据与 Hub `/v1/plugins` 也按 active 选择展示；
- 因此多版本文件可共存，但同一 runtime 只激活一个。

### 吊销分发

Hub 新增：

- `GET /v1/plugins/revocations`：返回插件撤回列表 + 过期/吊销的索引密钥；
- `GET /v1/plugins/revocations/stream`：SSE，索引缓存或密钥信任库 mtime 变化时推送 `event: revocations`。

本地状态服务/shell 继续直接读缓存；远程进程/机器可通过 Hub 订阅分发结果。

### 审计签名与去重

- `plugin audit push --sign-key <ed25519-private.pem> --audit-public-key <public.pem>`；
- CLI 为每条事件生成 `id`（排除 id 后的 SHA-256），并对整批事件做 Ed25519 签名；
- Hub 要求 `X-Quorum-Audit-Key`（base64 SPKI DER）并用它验签；
- Hub 按事件 id 去重，返回 `{received, duplicates}`；
- 审计文件行带 `receivedAt/id/event`，0600。

尚未实现：审计事件 Merkle 链、跨 Hub 去重、密钥吊销列表的远程签名。

## 10.11 P10：Merkle 审计、跨 Hub 去重、签名吊销与市场 UI（2026-12-06）

### 审计 Merkle 链

- 每批审计事件生成 `batchId` 与 `batchRoot`（事件 id 的 Merkle 根）；
- 行内记录 `seq / prevChain / chainHash`，链式覆盖前一批；
- `GET /v1/plugins/audit/verify` 重新计算每个批次的 Merkle 根并验证链，返回 `{ok, batches, events, head}`；
- 篡改/坏行会返回 `ok:false`。

### 跨 Hub 去重

- 审计事件 id 是内容哈希，跨 Hub 传播时保持稳定；
- Hub 按 `id` 去重，支持 `X-Quorum-Origin` 标记来源；
- `plugin audit push --origin <hub>` 可标注来源；
- 重复事件返回 `{received, duplicates}`。

### 签名吊销列表

- `GET /v1/plugins/revocations` 对 `{schemaVersion, plugins, keys}` 做 Ed25519 签名；
- 私钥路径由 `QUORUM_REVOCATION_PRIVATE_KEY` 指定（Hub 启动环境）；
- SSE 推送同样的签名 payload；
- CLI `plugin revocations <hub-url> --token ... --public-key ...` 验签并打印数量。

### 插件市场 UI

- 设置页新增「插件市场」区域；
- 读取 `$AGENT_HUB_HOME/plugins-index.json` 的缓存条目，显示名称/版本/描述/截图/评分；
- 市场卡片提供「安装」按钮，经 `shell:plugin-install` IPC 调用本地 CLI 安装；
- shell 新增 `shell:plugin-index` IPC；
- 构建产物打包进 `web/dist` 与 Electron shell（未做安装包）。

### Merkle 证明与跨 Hub 同步

- `GET /v1/plugins/audit/proof?batchId=&eventId=` 返回独立 Merkle 证明（leaf/root/steps/chain）；
- `GET /v1/plugins/audit/export?since=` 导出完整审计行；
- `POST /v1/plugins/audit/import` 按事件 id 去重后追加，标记 `import:<source>`；
- CLI/其他 Hub 可基于 export/import 做全量同步。

补充完成：

- 评分提交/审核：`POST /v1/plugins/ratings`、`GET /v1/plugins/ratings`、`POST /v1/plugins/ratings/review`；CLI `plugin rate/review/ratings`；未审核不计入聚合；
- 截图本地缓存：`shell:plugin-screenshot` 按 URL sha256 缓存到 `$AGENT_HUB_HOME/plugin-screenshots`，限制 https、2 MiB、image/*，市场卡片用 data URL 展示；
- 自动跨 Hub 同步：`QUORUM_AUDIT_SYNC_PEERS=url|token,...` + `QUORUM_AUDIT_SYNC_INTERVAL_S`，Hub 定时拉取 peer export 并导入本地；
- 跨 Hub 证明：import 行保留 `source.{hub,batchId,batchRoot,chainHash}`，proof 端点返回 `source`，本地 batchId 被重写时按 eventId 自动定位；
- 市场「安装」按钮经 `shell:plugin-install` 调用本地 CLI。

本轮补齐：

- 评分编辑/删除：`PATCH/DELETE /v1/plugins/ratings/:id`，编辑后回到 pending，删除后不计入聚合；CLI `rating-edit` / `rating-delete`；
- 截图缓存淘汰：`QUORUM_SCREENSHOT_CACHE_BYTES`（默认 50 MiB）与 `QUORUM_SCREENSHOT_MAX_AGE_S`（默认 30 天），按 mtime 从最旧开始清理；
- 跨 Hub 双向同步：定时 pull export + push 本地 export 到 peer，导入时按 id 去重并报告 `conflicts`；
- 安装包：`shell/dist-app/Quorum-darwin-arm64/Quorum.app` 与 `Quorum-0.2.0-arm64.dmg`，ad-hoc 签名校验通过（未做 Developer ID 公证）。

## 11. 为什么不现在做“Bun 插件宿主”

1. 当前只有 3 类状态 adapter，内置 Go 实现已经稳定；
2. Quorum 刚完成纯 JS 瘦身打包，引入 Bun 会重新加重包体、双架构构建和公证签名链路；
3. Node 24 已原生具备 `node:sqlite` 与 TS 运行能力，Bun 的独有收益进一步缩小；
4. 先把三进程事实源、锁文件信任模型与语言无关协议做扎实，未来任何语言（含 Bun 编译产物）都能无缝接入。

## 12. 参考

- 现有内置状态 adapter：[STATUS-ADAPTERS.md](STATUS-ADAPTERS.md)
- Go 状态服务：`cmd/quorum-status/main.go`、`cmd/quorum-status/status/engine.go`、`cmd/quorum-status/status/derive.go`
- Electron 壳边界：`shell/src/main/status-client.ts`、`shell/src/main/desktop-pane.ts`、`shell/src/main/web-pane.ts`、`shell/src/main/hub-home.ts`
- Hub 隔离与探测：`src/waker.ts`、`src/config.ts`、`src/host-discovery.ts`
- Bun 文档：https://bun.sh/docs
- JSON-RPC 2.0 规范：https://www.jsonrpc.org/specification
