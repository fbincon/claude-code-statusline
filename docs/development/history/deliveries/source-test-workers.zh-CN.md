# 源码测试并行度

[English](source-test-workers.md) | **简体中文**

本次 2026-12-31 的工具交付让源码测试运行器利用可用的 CPU 并行度执行独立测试文件。本次未创建产品版本或标签，未发布 Release 或 npm 包。

## 变更

| 领域 | 结果 |
| --- | --- |
| 独立测试文件 | `STATUSLINE_TEST_WORKERS` 可设为从 1 到 Node 报告的 CPU 并行度之间的整数。默认值为 2，Node 只有一个可用 CPU 时也可使用 2。[源码测试入口](../../../../tools/typescript/test.mjs) |
| 串行文件与覆盖范围 | 对时序敏感或有其他串行要求的测试逐文件运行。源码测试回执仍要求两组均成功完成。[测试分组](../../../../tools/checks/test-responsibilities.ts) |

## 源码身份

- 任务前基线为 `68751e836c55fad633f9f11cc5fa7c5dd604af2e`。
- 实现与初次验证使用 `c0b1fa99489d5bb038c81b8ba709e6ddf1fbe94e`。本机调度器尝试编号为 `00a820afe0a049cf809797ceb978461d`。

## 验证与限制

| 检查 | 实际结果 |
| --- | --- |
| `npm run build` | 在 Linux x64 上通过，使用 Node 24.21.0 和 npm 11.19.0。 |
| `node --test dist/typescript/tools/checks/test/test-responsibilities.test.js` | 两项测试通过，覆盖超过 2 的 worker 数、无效值、单 CPU 兼容性和串行分组规则。 |
| `npm run docs:check` | 通过，错误数为零。 |
| 对基线和实现提交执行 `npm run ci:plan` | 完成全部五处路径的分类，选中包比较。 |

初次检查覆盖源码运行器和开发文档。包比较、完整套件并发和安装后宿主检查以各自的证据为准。
