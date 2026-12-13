# Quorum 0.3.1-beta.2 内测

这是 Quorum 的首个内测版本，重点是让桌面端、Hub、连接器和安装包形成可验收闭环。

## 本版包含

- macOS 桌面 App（arm64）、Windows NSIS 安装包、Linux AppImage + deb
- 事件内核：决策事件、thread.message、quorum.action、outbox 重试与归档
- 连接器：签名入站 + 签名出站回帖（reply_ref / replyUrl）
- 持久会话：Hub 重启后子进程继续跑，输出可回放
- 审批令牌：无 Agent token 的手机/外部审批链接，首答生效、过期/吊销
- PTY（实验）：`wake.pty=true` 时用 node-pty 提供真 TTY
- 打包预检 + 原生安装包构建 + 深度产物验收

## 安装

- **macOS**：解压 `Quorum-*-macos-arm64.zip`，把 `Quorum.app` 拖进 Applications。当前为 ad-hoc 签名，首次打开需右键 → 打开，或执行 `xattr -dr com.apple.quarantine Quorum.app`。
- **Windows**：运行 `Quorum-*-win32-x64.exe`，按向导安装。未签名，SmartScreen 会提示。
- **Linux**：`chmod +x Quorum-*.AppImage && ./Quorum-*.AppImage`，或 `sudo dpkg -i Quorum-*.deb`。

## 验收重点

完整测试者清单：[GUI-ACCEPTANCE.md](GUI-ACCEPTANCE.md)

1. 启动 App，配置自己的模型/密钥（模型与密钥由测试者自理）
2. 添加至少一个 Agent，发起一次委派并拿到答复
3. 打开会话列表，确认输出可回放
4. 触发一次 `pending_request`，确认审批令牌可用且首答生效
5. 配一个连接器，带 `reply_ref` 入站，确认答复回帖到 `replyUrl`
6. （可选）`wake.pty=true` 验证真 TTY

## 已知限制

- 安装包**未签名、未公证**；macOS/Windows 会有系统拦截提示
- **真 PTY 未在本机/CI 验收**：环境禁止 `posix_openpt`，需要普通终端手工验证
- **桌面 UI 未做人工视觉验收**；目前只验证包结构、安装流程与 Hub 链路
- 无自动更新、无设备配对/推送/Cloud Relay、无平台 OAuth/SOUL/记忆
- 状态服务二进制缺失时降级运行

## 反馈

请附：系统版本、安装包文件名、复现步骤、`agent-hub doctor` 输出（如有）。
