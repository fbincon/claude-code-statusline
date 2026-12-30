# Windows 并行验证

[English](windows-validation-paths.md) | **简体中文**

本次 2026-12-31 的工具交付统一 Windows 验证与 Git 文件清单中的路径表示，并隔离并行测试文件的设置。本次未创建产品版本或标签，未发布 Release 或 npm 包。

## 变更

| 领域 | 结果 |
| --- | --- |
| 完整源码测试 | 源码测试入口使用正斜线分隔的仓库相对路径筛选和排序测试文件，并写入测试报告。安装包测试保留独立监督入口。[源码测试入口](../../../../tools/typescript/test.mjs) |
| 本机专项检查 | 测试 worker 使用影响计划中的同一份文件清单，逐文件回执使用一致的路径。[专项检查运行器](../../../../tools/checks/impact-runner.ts) |
| 嵌套 worker | 派发器用两种路径分隔符都能识别冻结回放文件，并将其 worker 计入共享配额。回归覆盖两种路径表示，并通过源码测试入口验证实时配额。[Worker 回归](../../../../tools/checks/test/parallel-source-tests.test.ts) |
| Worker 私有设置 | Windows worker 使用各自的主目录、AppData 和 npm 配置路径，继承可执行文件搜索路径。被替换的环境变量只保留一种大小写写法。[Worker 环境](../../../../tools/checks/test-workers.ts) |

## 源码身份

- 基线 `b42ad7de6b41c57badbcb5c3d47d64a7f7903936`。
- 路径统一提交 `01cb6fa1f2b59ef44d702f8e31d03ec6ce61325a`，Windows worker 隔离提交 `fd8e51d7ecd2480d3ecbd792a7ca7da68483092c`。PR 记录最终审核提交。

## 验证与限制

以下首轮检查基于 `fd8e51d7ecd2480d3ecbd792a7ca7da68483092c`，使用 Windows、Node 24.21.0 和 npm 11.19.0。

| 检查 | 实际结果 |
| --- | --- |
| `product-small` | Windows 尝试 `0a401462d6be551b8f7ff5d007e73013` 的 34 个文件共通过 456 项测试。 |
| `docs-check` | Windows 尝试 `6b692e2a4a0759b0aea291ffe8b2049a` 通过文档结构检查、空白检查，以及全部 69 项源码对照内容与示例测试。 |
| `candidate-build` | Windows 尝试 `9fd3129962d8576e8eafbb30d777b81f` 核验两轮构建产物逐字节一致，实际重叠 196.044 秒。候选包 SHA-256 为 `0329be8b5c54e9b84c39f16a20f4d028650654d34d4f2fb49e8812c480dbb82b`。 |

记录撰写时，首轮 `full-product` 尝试 `2ba1d884d9a7555391c4675eaa6560c9` 仍在执行，已有自动刷新测试报告失败。最终审核提交的全量复验结果由 PR 记录。

Windows 冻结回放回归验证两种路径格式下的 worker 分配。161 项历史用例继续在 Linux 上按原有时限执行。[回放交付记录](parallel-fixture-replay.zh-CN.md)
