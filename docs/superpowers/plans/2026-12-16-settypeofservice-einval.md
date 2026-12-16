# 修复主进程 setTypeOfService EINVAL 崩溃弹窗

日期：2026-12-16

## 现象

Electron 弹窗：`A JavaScript error occurred in the main process`
`Uncaught Exception: Error: setTypeOfService EINVAL at Socket.setTypeOfService (node:net:913:13) at writeH1 (undici:8021:16) ...`

## 原因

macOS Electron 44 (Node 24) 的已知 undici 问题：写 H1 请求时给 socket 调 `setTypeOfService`，部分网络环境会抛 EINVAL，未被捕获就让主进程弹错误框。
这是已知旧 bug（DeepSeek Harness 发布说明里也提到「macOS 桌面 setTypeOfService EINVAL 崩溃继续挂账」）。

## 修复

在 `shell/src/main/index.ts` 顶部包装 `net.Socket.prototype.setTypeOfService`：只有返回 `EINVAL` 时静默忽略，其它错误继续抛出。
不影响正常 TOS 设置，也不吞其它异常。

## 验证

- `npm --prefix shell run build`（tsc）通过；`shell/dist-electron/main/index.js` 已含该补丁
- `omb-react-smoke` 161/161、`astryx doctor` 0 失败、`npm run verify` rc=0