# Windows Native 任务查看器的 PTY 验证

[English](windows-native-tasks-pty.md) | **简体中文**

本次 2026-12-27 的测试工具交付为安装后的 Native 任务查看器增加 Windows x64 验证。本次不改版本，不创建标签，不发布 Release 或 npm 包。

## 变更

| 领域 | 结果 |
| --- | --- |
| [安装后的任务查看器](../../testing.zh-CN.md#installed-native-task-journey-on-windows) | 编译后的验收采集器在隔离目录安装候选包，并在 ConPTY 中启动固定 Claude 可执行文件，运行英文 `native-en-tasks` 用例。该流程沿用任务查看器的既有断言。 |
| 终端与清理 | Windows 驱动捕获终端输出，并核验受管进程组已清空、输出管道已关闭。 |

## 源码身份

- 基线为 `3cb46f8c3043187a29ef02504515d43415ebeef3`。
- 首次 Windows 安装验证使用实现提交 `d3366347e576ed0438c8a1ca12bb45f0608946f7`。最终评审提交的检查结果记录在 PR 中，包含后续对启动失败清理逻辑的改动。
- 两次独立构建的候选包 SHA-256 均为 `1979370ed94a56381e6d99974095e55dc294b136eac6a0fcf23a5d28d39728dd`。源码归档 SHA-256 为 `43f9b1328930e46a8ed1a191dcf1332ded127ba25c1a8642615e95375621020b`。

## 验证与限制

| 检查 | 实际结果 |
| --- | --- |
| Windows x64 终端传输 | 修正标准句柄继承后两项测试通过，覆盖字面参数、UTF-8 输入输出、尺寸变化、退出码及子孙进程清理。 |
| Windows 安装后的任务查看器 | Claude Code 2.1.358 完成 79 个记录步骤，模型调用为零。暂停期间无自动读取，手动读取一次。偏好设置保持不变，结束时进程组活动进程为零，输出管道已关闭。 |
| 文档 | 本地 `docs:check` 检查了 8,101 个链接，未发现错误。 |
| POSIX PTY | 本机 Windows 验证只覆盖 ConPTY 路径。跨平台结果在 PR 中单独记录。 |

原始任务回执、终端捕获和宿主摘要与本机证据一并保存。Windows PTY 在隔离设置中覆盖一个自动化用例。物理键盘、终端实机和人工验收各有相应证据。[issue #96](https://github.com/fbincon/claude-code-statusline/issues/96) 的六项既有缺口仍未验证。
