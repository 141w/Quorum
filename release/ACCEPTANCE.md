# 内测验收清单

> GUI 人工验收请使用 [GUI-ACCEPTANCE.md](GUI-ACCEPTANCE.md)，可直接转发给测试者。

## A. 安装与启动
- [ ] macOS：解压 zip → 放入 Applications → 右键打开成功
- [ ] Windows：NSIS 安装完成，开始菜单/桌面快捷方式可用
- [ ] Linux：AppImage 可直接执行；deb 安装后 `/opt/Quorum` 存在
- [ ] 首启不崩溃，能看到主界面

## B. 基础链路（每项都要截图/录屏）
- [ ] 设置页配置模型/密钥后保存成功
- [ ] 添加 Agent 成功（列表可见、token 可显示一次）
- [ ] 发起委派，拿到答复
- [ ] 线程列表可见，输出回放不重复
- [ ] `pending_request` 审批：令牌打开、提交后任务继续

## C. 进阶链路（可选但建议）
- [ ] 连接器入站 ask 成功
- [ ] 连接器出站回帖到 replyUrl，签名可被接收端校验
- [ ] `wake.pty=true` 时子进程 `process.stdin.isTTY === true`
- [ ] Hub 重启后持久会话仍能接管/回放

## D. 记录模板

```
平台/版本：
安装包：
步骤：
期望：
实际：
日志/截图：
```
