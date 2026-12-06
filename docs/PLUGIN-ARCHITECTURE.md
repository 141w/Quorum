# Quorum Agent 插件架构方案

> 状态：方案文档（未实现） · 2026-12-06
> 关联：[STATUS-ADAPTERS.md](STATUS-ADAPTERS.md)（现有状态 adapter 接入说明）

## 1. 目标

让第三方开发者在不改 Quorum 仓库的前提下，为自己的 Agent 提供：

1. **实时状态**：读 CLI 自己的会话/进程文件，返回 busy / waiting / idle；
2. **原生入口**：桌面 App、终端、网页三种承载方式；
3. **分组与展示**：Agent 名称、别名、图标、默认终端；
4. **可安装、可升级、可卸载**，且不破坏主程序签名与安全边界。

非目标：

- 不允许插件直接改 renderer DOM；
- 不允许插件绕过 Hub 的线程/权限模型；
- 不把 Quorum 变成通用插件市场（先做本地插件）。

## 2. 当前架构与约束

```text
Electron 44 (Node 24)
  ├─ shell/main       窗口、原生 pane、IPC、状态服务监督
  ├─ renderer         React 19 + Astryx
  └─ Go quorum-status 状态推导、SSE、2s 进程轮询
```

关键事实：

- 状态服务已经能读 Claude / Codex / OpenCode，但 adapter 是**编译进 Go 二进制**的；
- 桌面 App 映射已经支持 `~/.agent-hub/shell-apps.json`（声明式，无需代码）；
- 终端类走 `CLI_RUNTIMES` + 默认终端贴合；
- 网页类走 `vendorMeta().webUrl`；
- 没有统一的插件清单、安装目录和进程协议。

## 3. 推荐方案（结论）

**采用“声明式清单 + 语言无关 sidecar 协议”，不把 Bun 作为必需运行时。**

```text
~/.agent-hub/plugins/<plugin-id>/
  plugin.json          # 清单：id、runtime、capabilities、entry、permissions
  adapter              # 可执行文件（Go / Rust / Bun 编译产物 / Node 脚本）
  README.md

quorum-status
  └─ PluginHost（Go）
       ├─ 读取 plugin.json
       ├─ 只为已注册 runtime 启动 sidecar
       ├─ JSON Lines / stdio 调用 status
       └─ 校验结果、超时、退避重启
```

宿主不关心插件用什么语言写：

- Go 写：编译成单文件；
- Rust 写：编译成单文件；
- Bun 写：`bun build --compile` 成单文件；
- Node 写：`node adapter.js`，或由 Electron `utilityProcess` 启动；
- Python 写：`python3 adapter.py`（需声明解释器）。

**Bun 是插件开发工具，不是 Quorum 的运行时依赖。**

## 4. 插件类型与承载方式

| 类型 | 是否需要代码 | 承载 | 例子 |
| :--- | :--- | :--- | :--- |
| 状态 adapter | 是 | Go 状态服务 spawn sidecar | 读 `~/.my-agent/sessions/*.json` |
| 桌面 App 映射 | 否 | `plugin.json` 的 `native.desktop` | `{appName, processName, bundleId}` |
| 终端 Agent | 否 | `plugin.json` 的 `native.terminal` + 默认终端 | 任意 CLI |
| 网页 Agent | 否 | `plugin.json` 的 `native.web` | 内置 WebView |
| UI 扩展 | 不支持 | — | 不开放 renderer 注入 |

## 5. 清单格式

`~/.agent-hub/plugins/<plugin-id>/plugin.json`：

```json
{
  "schemaVersion": 1,
  "id": "my-agent",
  "displayName": "My Agent",
  "runtime": "my-agent",
  "version": "0.1.0",
  "capabilities": ["status", "native"],
  "entry": {
    "command": "./adapter",
    "args": [],
    "runtime": "binary"
  },
  "native": {
    "kind": "desktop",
    "appName": "My Agent",
    "processName": "My Agent",
    "bundleId": "com.example.myagent"
  },
  "permissions": {
    "fs": ["~/.my-agent"],
    "process": ["list"],
    "network": false
  },
  "engines": {
    "bun": ">=1.1",
    "node": ">=20"
  }
}
```

字段说明：

- `runtime` 必须与 Hub 里的 `agent.runtime` 一致，否则状态不会合并；
- `entry.command` 是相对插件目录的可执行文件或脚本；
- `entry.runtime`：`binary` / `node` / `bun` / `python`；
- `native.kind`：`desktop` / `terminal` / `web`；
- `permissions` 是**声明**，P0 不构成强制沙箱；P1 用 `sandbox-exec` / 独立用户 / 容器做强制。

## 6. Sidecar 协议

stdio + JSON Lines，一行一个 JSON-RPC 2.0 消息。

### 6.1 启动

宿主：

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocol":1,"host":"quorum-status","version":"0.2.0"}}
```

插件：

```json
{"jsonrpc":"2.0","id":1,"result":{"protocol":1,"runtime":"my-agent","capabilities":["status"]}}
```

### 6.2 查询状态

宿主每 2 秒（与 `procTicker` 对齐）：

```json
{"jsonrpc":"2.0","id":7,"method":"status","params":{"now":"2026-12-06T05:00:00Z"}}
```

插件返回：

```json
{"jsonrpc":"2.0","id":7,"result":{"state":"busy","since":"2026-12-06T04:59:58Z"}}
```

规则：

- `state` 只能是 `busy` / `waiting` / `idle`；
- 不知道就返回 `{"result":null}`，不要猜；
- 只有 `busy` / `waiting` 会提升五态优先级；
- `waiting` 会被映射为 `waiting_on_you=true`；
- 单次超时 500ms，超时按失败处理；
- 连续失败退避：1s → 2s → 5s → 15s → 30s，成功即重置；
- 宿主退出时调用 `shutdown`，5s 后强杀。

### 6.3 错误

```json
{"jsonrpc":"2.0","id":7,"error":{"code":-32000,"message":"session file unreadable"}}
```

错误只影响该插件，不影响整帧快照。

## 7. 状态合并

沿用现有 `DeriveAgents`：

```text
线程推导 best + 插件 ProcessState
  → busy(4) > failed(3) > waiting(2) > done(1) > idle(0)
```

- 插件返回 `busy` 可覆盖线程的 `done`；
- 插件返回 `waiting` 设置 `waiting_on_you`；
- 插件不能制造 `failed` / `done`；
- 插件返回 `idle` 只用于把“明确结束”反映出来，不会覆盖更高优先级状态。

## 8. 安全边界

P0（本地插件，先跑通）：

- 插件以当前用户身份运行；
- 只能读声明过的路径（声明不是强制，靠 code review + 文档约束）；
- 不把插件 stdout 原样写日志（可能含路径/密钥）；
- 插件进程不继承 Electron 的 renderer 权限；
- 清单和可执行文件做 SHA-256 校验；
- 安装时展示权限，要求用户确认。

P1（可分发插件）：

- macOS `sandbox-exec` 或独立低权限用户；
- 网络默认关闭，按 manifest 白名单；
- 插件二进制必须签名/公证；
- 版本兼容检查（`protocol` / `engines`）；
- 失败隔离：插件崩溃不影响状态服务主循环。

## 9. Bun 方案对比

| 方案 | 启动/开发体验 | 包体成本 | 兼容性 | 签名/分发 | 适用结论 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Bun 内置进 Quorum** | 直接跑 TS，最快 | 每架构约 +90MB | Node API 非 100%，原生模块可能不兼容 | 需随 App 签名/公证，版本绑定 | 不推荐 |
| **Bun 编译为插件 sidecar** | 作者用 TS + `bun build --compile` | 每个插件约 50–100MB | 插件作者自担，宿主无感 | 插件自行签名，Quorum 只校验哈希 | 推荐作为可选路径 |
| **Electron utilityProcess（Node）** | 无新运行时，需预打包 TS | 0 | 与 Electron 同栈，最稳 | 随 App 签名 | 默认宿主 |
| **语言无关 sidecar** | 任何语言 | 取决于插件 | 最好 | 每插件自管 | 推荐协议 |

### Bun 的优点

- TS/JSX 零配置，开发插件很快；
- 启动快，适合短生命周期工具；
- 自带 `bun:sqlite`、`bun:ffi`、`Bun.spawn`；
- `bun test` 可直接跑插件测试；
- `bun build --compile` 产出单文件，用户不需要装 Bun。

### Bun 的代价

- 单文件体积大（约 90MB/架构），不适合塞进主程序；
- Node 兼容性不是 100%，某些 npm 包/原生模块会踩坑；
- 多一个运行时版本要维护，签名/公证链路变长；
- 安全边界没有免费提升：Bun 进程仍以当前用户跑，仍要自己限制权限；
- 插件作者若用 Bun 专属 API，就无法回退 Node，必须出独立二进制。

### 结论

- **不把 Bun 作为 Quorum 的必需运行时**；
- **Bun 作为插件开发/编译工具**：作者可以用 Bun 写、测试、编译；
- 宿主默认支持 `binary` / `node`，Bun 产物按 `binary` 处理；
- 需要 Bun 专属能力（如 `bun:sqlite` 读 OpenCode DB）时，编译成 sidecar，Quorum 不感知 Bun。

## 10. 落地路线

### P0：本地插件协议

- 新增 `~/.agent-hub/plugins/` 扫描；
- 新增 `plugin.json` schema 与校验；
- Go 状态服务实现 sidecar host（initialize/status/shutdown）；
- 支持 `binary` / `node` 两种 entry；
- 把现有 Claude / Codex / OpenCode 保留为内置 adapter，不迁移；
- 文档 + 示例插件（读一个 JSON 文件返回 busy）。

### P1：原生映射统一

- 把 `shell-apps.json` 合并进 `plugin.json.native.desktop`；
- 把 `vendorMeta().webUrl` 合并进 `native.web`；
- 新增 `quorum plugin add/list/remove` CLI；
- 安装时展示权限并做哈希校验。

### P2：开发者体验

- 发布 `@quorum/plugin-sdk`（TypeScript 类型 + JSON-RPC 客户端）；
- 提供 `create-quorum-plugin` 模板；
- SDK 同时支持 Node 与 Bun；
- 提供 `quorum plugin test` 本地调试。

### P3：分发与沙箱

- 插件签名/公证；
- `sandbox-exec` 或独立用户；
- 网络白名单；
- 版本兼容矩阵。

## 11. 为什么不现在做“Bun 插件宿主”

1. 当前只有三类 adapter，内置 Go 实现已经稳定；
2. 引入 Bun 会让打包、签名、兼容性同时变复杂；
3. 插件协议一旦定成语言无关，Bun 只是其中一个实现，随时可加；
4. 先把协议和权限模型做对，比先选运行时更重要。

## 12. 参考

- 现有状态 adapter：[STATUS-ADAPTERS.md](STATUS-ADAPTERS.md)
- Bun 文档：https://bun.sh/docs
- Electron `utilityProcess`：https://www.electronjs.org/docs/latest/api/utility-process
