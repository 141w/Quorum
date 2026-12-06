# CLI Agent 状态 Adapter 接入说明

本文说明如何给 `quorum-status` 增加一个新的 CLI Agent 实时状态来源。若要把 adapter 做成可分发的本地插件，见 [PLUGIN-ARCHITECTURE.md](PLUGIN-ARCHITECTURE.md)。
现有 adapter：Claude Code、Codex、OpenCode；参考实现来自 `refs/agent-hud-open` 的“进程/会话注册表”思路。

## 1. 为什么需要 adapter

Hub 的线程只能反映会诊状态。用户在 Agent 自己的终端里直接开一轮对话时，
不会创建 consult 线程，线程推导永远是 `idle`。

adapter 直接读 CLI 自己写在本机的会话/进程状态文件，把“当前这一轮是否在跑”
补进状态服务，使侧栏 Agent 行能显示 `busy` / `waiting` / `idle`。

## 2. 数据流

```text
CLI 自己的状态文件
  → read<X>Registry(now) → (ProcessState, bool)
  → ProcessRegistry.Refresh(now, runtimes)
  → DeriveInput.ProcessStates[runtime]
  → DeriveAgents() 合并线程状态
  → statusSnapshot().agents[].state
  → web/omb-data.js → React 侧栏 AgentRow / AgentHud
```

关键代码：

- `cmd/quorum-status/status/registry.go`：注册表容器与 Claude adapter
- `cmd/quorum-status/status/registry_codex.go`：Codex adapter
- `cmd/quorum-status/status/registry_opencode.go`：OpenCode adapter
- `cmd/quorum-status/status/derive.go`：合并规则
- `cmd/quorum-status/status/engine.go`：2 秒快轮询与缓存重算
- `cmd/quorum-status/main.go`：`procTicker`

## 3. 状态契约

adapter 只返回三类状态：

| 常量 | 含义 | 对 UI 的影响 |
| :--- | :--- | :--- |
| `StateBusy` | 正在执行一轮 | 侧栏显示“进行中”，HUD 环高亮 |
| `StateWaiting` | 在等用户输入 | 显示“待你回复”，`waiting_on_you=true` |
| `StateIdle` | 明确已结束 | 回到空闲 |

不要从 adapter 返回 `failed` / `done`：

- `failed` / `done` 属于 Hub 线程语义，由线程推导负责；
- adapter 只在“明确知道这一轮结束了”时返回 `idle`，不知道就返回 `false`。

五态优先级（高 → 低）：

```text
busy(4) > failed(3) > waiting(2) > done(1) > idle(0)
```

因此 adapter 的 `busy` 会盖过线程里刚完成的 `done`，但不会制造假的 `failed`。

## 4. 新增 adapter 的步骤

### 4.1 新建 reader

文件：`cmd/quorum-status/status/registry_<id>.go`

签名固定：

```go
func read<X>Registry(now time.Time) (ProcessState, bool)
```

返回：

```go
ProcessState{
    State: StateBusy,       // 或 StateWaiting / StateIdle
    Pid:   0,               // 有进程号就填，没有填 0
    Since: now,             // 状态发生时间，用于排序
}
```

第二个返回值：

- `true`：这次读到了可信状态；
- `false`：没有状态 / 文件不存在 / 解析失败 / 过期 / 进程已结束。

**约束：**

- 只读，不写 CLI 的文件或数据库；
- 优先使用官方环境变量（如 `CODEX_HOME`、`XDG_DATA_HOME`），再回退 HOME；
- 用 `Since` 做新鲜度判断，别采信陈年状态；
- 有 pid 时调用 `pidRunning(pid)` 确认进程还活着；
- 不把 token、prompt 正文、路径里的用户名写进日志；
- 扫描要有边界（时间窗口 / 文件尾部大小），不要全量遍历大日志。

### 4.2 接入 Refresh

在 `ProcessRegistry.Refresh(now, runtimes)` 里加一段：

```go
if runtimes["<runtime-id>"] {
    if state, ok := read<X>Registry(now); ok {
        next["<runtime-id>"] = state
    }
}
```

`runtimes` 来自当前 Hub 注册 Agent 的 `runtime` 字段（见 `Engine.Apply`）。
这一步很关键：只为已注册的 runtime 扫描，避免每 2 秒打开无关数据库。

**runtime-id 必须和 Hub 的 `agent.runtime` 完全一致**，否则 `DeriveAgents` 查不到。

### 4.3 加测试

文件：`cmd/quorum-status/status/registry_<id>_test.go`

推荐做法：

- 用 `t.TempDir()` 造临时 HOME / XDG_DATA_HOME；
- 用 `t.Setenv(...)` 指向临时目录；
- 分别测 busy、idle、进程已死、文件缺失；
- 不依赖真实用户目录。

然后运行：

```bash
cd cmd/quorum-status
go test ./...
```

或在仓库根：

```bash
npm run test:status
```

### 4.4 重建并验证

```bash
npm run build:status
npm run verify
```

壳会随状态服务重启后加载新二进制。验证时可在 renderer 控制台执行：

```js
await window.shell.statusSnapshot()
```

看 `agents[]` 里对应 runtime 的 `state` / `waiting_on_you` / `state_since`。
同时在 OMB 侧栏确认 Agent 行从“空闲”变成“进行中”或“待你回复”。

## 5. 现有 adapter 参考

| runtime | 数据源 | 判据 |
| :--- | :--- | :--- |
| `claude` | `~/.claude/sessions/<pid>.json` | `status=busy/waiting/idle`，pid 必须还在跑 |
| `codex` | `$CODEX_HOME/sessions/**/rollout-*.jsonl` | 最后一条 turn 事件是 `task_started` → busy；`task_complete` / `turn_aborted` → idle；只看 10 分钟内、尾部 4MB |
| `opencode` | `$XDG_DATA_HOME/opencode/opencode.db` | 只读查询最近 assistant 消息；`time.completed` 缺失 → busy，已设 → idle；兼容 `message` / `session_message` 表 |

Codex 的 reader 只认：

```json
{"type":"event_msg","payload":{"type":"task_started"}}
{"type":"event_msg","payload":{"type":"task_complete"}}
{"type":"event_msg","payload":{"type":"turn_aborted"}}
```

OpenCode 的 SQL 固定为：

```sql
SELECT json_extract(data,'$.role') AS role,
       json_extract(data,'$.time.created') AS created,
       json_extract(data,'$.time.completed') AS completed,
       json_extract(data,'$.finish') AS finish
FROM message
WHERE json_valid(data) AND json_extract(data,'$.role')='assistant'
ORDER BY created DESC LIMIT 5;
```

`session_message` 表用同一语句换表名即可。

## 6. 排查清单

adapter 没生效时按这个顺序查：

1. Agent 是否已在 Hub 注册？未注册的探测候选不会出现在 `statusSnapshot().agents`；
2. `agent.runtime` 是否和 `runtimes["<id>"]` 完全一致？
3. 状态文件是否存在、时间戳是否落在新鲜度窗口内？
4. 有 pid 的 adapter，进程是否真的还活着？
5. reader 是否返回了 `false` 但测试里没覆盖该分支？
6. 线程里是否已有 `failed`？它的优先级高于 adapter 的 `waiting`；
7. 重建的是否是当前架构的二进制（arm64 / amd64）？壳是否重启？

## 7. 完成提醒怎么消费

状态服务会把 `agent.state_changed` 通过 SSE 推给壳，壳再以 `status:event` 发给 renderer。
`web/app/App.jsx` 订阅这些事件：

- `from=busy|waiting` 且 `to=idle|done|waiting|failed` 时触发提醒；
- OMB 在前台：Astryx `Toast`，显示「本轮完成 / 需要你确认 / 本轮失败」；
- OMB 不在前台（常见：终端在最前）：走 `shell.notify()` 的 macOS 系统通知；
- 侧栏 Agent 行右侧保留 60 秒「完成 · 已用时 Ns」，重新进入该 Agent 或下一轮开始时清除。

这样既不抢焦点，也能覆盖“用户正在终端里等回复”的场景。

## 8. 不要做的事

- 不要直接改 `DeriveAgents` 的五态优先级来迁就某个 adapter；
- 不要把 CLI 的 prompt / 回复正文塞进 `StatusEvent.detail`；
- 不要用 adapter 反写 Hub 线程，状态服务只读上游；
- 不要让 adapter 抛出的错误阻断整个快照推导：失败时返回 `false`，服务继续运行。
