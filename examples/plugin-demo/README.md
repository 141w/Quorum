# Demo Agent 插件

最小可运行的 Quorum 状态插件，用来验证插件链路。

## 安装

```bash
mkdir -p ~/.agent-hub/plugins/demo-agent
cp plugin.json adapter ~/.agent-hub/plugins/demo-agent/
chmod +x ~/.agent-hub/plugins/demo-agent/adapter
agent-hub plugin trust demo-agent
```

## 制造状态

```bash
mkdir -p ~/.demo-agent
echo '{"status":"busy","since":"2026-12-06T05:00:00Z"}' > ~/.demo-agent/session.json
```

状态服务每 2 秒轮询一次，侧栏对应 Agent 会变成「进行中」。

把 `busy` 改成 `idle` 即可恢复空闲。

## 协议

`initialize` → `status`（每 2s）→ `shutdown`，stdio + JSON Lines。
`status` 只允许返回 `busy` / `waiting` / `idle`，无法判断时返回 `null`。

详见 [docs/PLUGIN-ARCHITECTURE.md](../../docs/PLUGIN-ARCHITECTURE.md)。
