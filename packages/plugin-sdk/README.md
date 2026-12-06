# @quorum/plugin-sdk

Quorum 插件协议 v1 的 TypeScript SDK（stdio + JSON Lines + JSON-RPC 2.0）。

## 安装

```bash
npm install @quorum/plugin-sdk
```

## 最小插件

```js
import { runPlugin } from '@quorum/plugin-sdk';

runPlugin({
  runtime: 'my-agent',
  async status({ agents }) {
    // 无法判断时返回 null，不要猜 busy。
    return null;
  },
});
```

SDK 自动处理：

- `initialize`：校验 protocol / runtime，返回 capabilities；
- `status`：调用你的处理函数，校验只允许 busy / waiting / idle；
- `shutdown` / stdin EOF / SIGTERM：退出，避免留下孤儿进程；
- 错误：返回标准 JSON-RPC error，不污染 stdout。

## 注意

- 只写 stdout 的 JSON-RPC；日志请用 `log` 或 stderr。
- 不要返回 `failed` / `done`，这两个状态属于 Hub 线程语义。
- 协议细节见 Quorum 的 `docs/PLUGIN-ARCHITECTURE.md`。
