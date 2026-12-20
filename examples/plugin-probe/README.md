# Probe Demo（Tier 1 声明式探针）

零代码状态插件：不启动 sidecar，状态服务直接只读 `~/.probe-demo/session.json`。

## 安装

```bash
agent-hub plugin add ./examples/plugin-probe
mkdir -p ~/.probe-demo
echo '{"status":"busy","since":"2026-12-06T05:00:00Z"}' > ~/.probe-demo/session.json
```

状态服务每 2 秒重读一次；把 `status` 改成 `idle` 即恢复空闲。

## 支持的探针

- `kind: json`：读一个 JSON 文件，用 `fields` 提取状态
- `kind: jsonl`：读尾部事件行，取最后一条有效 JSON
- `kind: sqlite`：用 `sqlite3 -readonly` 执行固定模板 `SELECT * FROM <table> [LIMIT 1]`

所有路径必须在 `permissions.fs` 声明范围内。

详见 [docs/PLUGIN-ARCHITECTURE.md](../../docs/PLUGIN-ARCHITECTURE.md)。
