# Windows 控制台测试清理

[English](windows-console-cleanup.md) | **简体中文**

本次 2027-01-01 交付修复了控制台辅助进程占用日志时 Windows 私有测试主目录的清理问题。改动仅涉及测试工具。未创建产品版本、标签、Release 或 npm 发布。

## 变更

| 领域 | 结果 |
| --- | --- |
| 控制台生命周期 | [真实控制台测试](../../../../tools/migration/ts-04/test/native-launch.test.ts)在创建控制台前加入私有 Job。测试进程退出时关闭最后一个句柄，系统随之清理其后代进程，无需按名称操作桌面应用。 |
| worker 复用 | [源码运行器](../../../../tools/typescript/parallel-source-tests.mjs)可在等待清理被占用的目录时启动下一个符合条件的文件。它在返回成功报告前核实删除结果，并同时保留文件测试和清理错误。 |
| 回归 | [Windows 回归用例](../../../../tools/checks/test/parallel-source-tests.test.ts)持有文件句柄直至 worker 退出，核实所属辅助进程已终止，并检查下一文件是否在释放文件锁之前启动。 |

## 源码身份

- 参照提交为 `7ed1fe1ffa1e4a22fb251dd5620b1333584d9317`。其 Windows 候选包 SHA-256 为 `b6ac28c7206f63ebde1e5939c983cb73bcd701d162fdfc0f94a6e711733df6e0`。
- 实现提交 `841463ed5b770fb21741e25eb644a7c4e9e51f59` 与复核过的四个草稿文件一致。PR 记录最终审核提交及其候选的验证结果。

## 验证与限制

| 检查 | 实际结果 |
| --- | --- |
| Windows x64 参照 | 日常桌面的两次原失败均在控制台断言通过后报告 `EBUSY`。使用 Node 24.21.0 与 npm 11.19.0 重新执行时 11 项全部通过，当轮没有产生被占用的日志。 |
| 可控持锁 | 新增回归用例在原运行器上以 `EBUSY` 失败。修复后三项 worker 测试全部通过。独立夹具在 worker 退出后继续持锁 1.5 秒，随后核实运行器已删除工作区。 |
| 输入法 | 独立私有进程触发了真实输入法辅助进程。Windows Restart Manager 确认它持有日志文件。该辅助进程自然存活约 181 秒。使用私有 Job 后，辅助进程随所属测试退出，日志已删除。 |
| 原控制台文件 | 两项 Windows 用例均在原限时内通过。POSIX tmux 用例保留原平台跳过条件。 |

历史失败缺少句柄轨迹。输入法实验确认了本机桌面上可以复现的原因，无法确认历史进程身份。终端自动化观测仍保留 [issue #96 的六项既有缺口](https://github.com/fbincon/claude-code-statusline/issues/96)。
