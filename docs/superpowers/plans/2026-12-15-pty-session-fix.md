# PTY 会话与 verify 阻塞修复（2026-12-15）

## 背景

`npm run verify` 长期卡在 `test:pty`（`PTY 会话不可连接`），所以此前每次只能单独跑 smoke/doctor/accept。
本轮定位并修掉 5 个叠加问题，verify 已首次全绿。

## 根因与修复

| # | 问题 | 修复 |
| :- | :--- | :--- |
| 1 | supervisor 刚拉起时 socket 还没 listen，daemon 立刻判「不可连接」 | `command()` 增加最多 ~1.5s 的就绪等待 |
| 2 | daemon 只等 `end` 才 resolve，而 supervisor 回完一行不关连接 → 必然超时 | 收到整行响应即 resolve 并 destroy |
| 3 | `RESIZE` / `WRITE` 没有回包 | supervisor 对这两条命令回 `OK` |
| 4 | 客户端 destroy 后 supervisor 侧 socket 触发 EPIPE，无 `error` 监听导致整个 supervisor 崩溃、socket 文件消失 | server 端 socket 补 `error` 处理 |
| 5 | 空 prompt 也发一个裸 `\r` 到子进程 stdin；测试 probe 源码里写了真实换行 | supervisor 空 prompt 不发；测试改为转义 `\\n` 并等 READY 再输入 |

## 验证

- `node scripts/pty-test.mjs`：`PASS node-pty 真 TTY：isTTY=true，输入与 resize 可用`
- `npm run verify`：**rc=0，首次全绿**