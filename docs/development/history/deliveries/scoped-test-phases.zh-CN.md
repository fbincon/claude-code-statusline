# 隔离专项测试的阶段事件

[English](scoped-test-phases.md) | **简体中文**

本次 2027-01-01 交付隔离维护检查的文件监督事件。仅更改测试工具。未创建产品版本、标签、Release 或 npm 发布。

## 变更

| 领域 | 结果 |
| --- | --- |
| 文件事件 | [专项测试包装器](../../../../tools/acceptance/scoped-test-files.ts)负责报告文件开始、结束和失败。实际测试文件不再继承包装器的事件路径。嵌套源码运行器可以单独采集自己的分组，避免向外层文件追加另一个阶段。 |
| 回归 | [串行](../../../../tools/checks/test/impact-plan.test.ts)与[并行](../../../../tools/checks/test/impact-local-files.test.ts)回归均核对子进程环境和原有回执要求。 |

## 源码身份

- Windows 在检查维护提交 `b5fe186ed220fc850878cd7bc3550e7c38b1da1c` 时发现了嵌套事件。修复基于 `34367e4258fe1aa5f52286a8c6df7b5b2e07b863`。
- 实现提交 `4ff0d7db59495616ae4afb445cc2a7f6eb735b4d` 与定向检查时的草稿一致。定向检查使用编译后的测试文件，没有产生发行产物。最终提交的检查结果记入合并请求。

## 验证与限制

| 检查 | 实际结果 |
| --- | --- |
| 原维护检查 | 包比较成功。随后 checks 组在监督源码 worker 测试时拒绝了嵌套的 `parallel` 开始事件。 |
| Windows x64 和 Node 24.21.0 | 新增断言在旧包装器上发现事件路径被继承。修复后重新构建，串行、并行两项检查均通过，保留了子文件故意失败的断言。 |

各文件的限时与监督器严格匹配阶段的规则都继续生效。[issue #96 的六项缺口](https://github.com/fbincon/claude-code-statusline/issues/96)仍未验证。
