# 退出码吞掉问题排查（2026-12-15）

## 背景

本轮改 UI 时我两次用 `npm run build:web 2>&1 | tail -3` 判断构建结果，管道让失败的退出码消失，
结果拿着旧 `dist/app.js` 当新产物继续跑（截图看起来“没生效”）。用户要求顺手排查同类问题。

## 排查范围与结论

| 范围 | 结论 |
| :--- | :--- |
| `package.json` / `shell/package.json` 的 scripts | 无 `\| tail/head` 管道，全部直接串 `&&`，退出码有效 |
| `scripts/**`、`shell/scripts/**` 的 `.mjs/.cjs/.js` | 无 shell 管道吞码；`execFileSync` 失败即抛（fail-fast） |
| `.github/workflows/*.yml` | 2 处 `dpkg-deb \| grep \| head \|\| true`，是纯调试输出且后面有独立 `check:installer` 校验，属有意放行 |
| `spawnSync` 未校验 status | 1 处（`quorum-smoke.mjs` 的「无凭据」负向用例），按输出内容判定，合理 |
| `catch { check(..., true) }` 假通过 | **1 处真问题**：`shell/scripts/omb-accept.cjs` 的 `assertNoOrphanStatus` |

## 修复

1. `assertNoOrphanStatus`：改用 `execFileSync('ps', [...])`，不再用 `ps \| grep \|\| true`；
   探测失败时判定为**失败**（无法证明干净不等于干净）。
2. 新增 `scripts/guard-exit-code.mjs`：扫描 `scripts/`、`shell/scripts/`、`.github/workflows/`，
   发现「shell 管道接 tail/head」或「catch 内无条件 check(..., true)」即失败；
   以 `|| true` 结尾的纯展示命令放行；扫描到 0 个文件也报错（防止路径错误静默通过）。
3. 接入 `npm run verify`：`npm run build && npm run guard:exit-code && ...`。

## 验证

- `node scripts/guard-exit-code.mjs`：OK；故意注入坏样例时返回 1
- `npm --prefix shell run omb-accept`：12/12 通过（孤儿进程检查现在真实探测）
- `node scripts/omb-react-smoke.mjs`：156/156