# create-quorum-plugin

生成 Quorum Agent 插件脚手架。

## 用法

```bash
npx create-quorum-plugin my-agent-plugin --id my-agent --runtime my-agent
# Tier 1 只读探针模板（无代码）
npx create-quorum-plugin my-agent-probe --template probe
```

## 生成物

- `status`（默认）：Node sidecar + `@quorum/plugin-sdk` + `plugin.json`
- `probe`：只有 `plugin.json`，不生成代码，由状态服务只读轮询

生成后：

```bash
cd my-agent-plugin
npm install
agent-hub plugin add .
```

插件协议、权限和 Tier 1 探针字段见 Quorum 的 `docs/PLUGIN-ARCHITECTURE.md`。
