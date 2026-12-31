# Windows 并行验证

[English](windows-validation-paths.md) | **简体中文**

本次 2026-12-31 的交付统一 Windows 验证与 Git 文件清单中的路径表示，隔离并行构建和测试，并减少 Native 存储确认页的重复布局计算。本次未创建产品版本或标签，未发布 Release 或 npm 包。

## 变更

| 领域 | 结果 |
| --- | --- |
| 完整源码测试 | 源码测试入口使用正斜线分隔的仓库相对路径筛选和排序测试文件，并写入测试报告。安装包测试保留独立监督入口。[源码测试入口](../../../../tools/typescript/test.mjs) |
| 本机专项检查 | 测试 worker 使用影响计划中的同一份文件清单，逐文件回执使用一致的路径。[专项检查运行器](../../../../tools/checks/impact-runner.ts) |
| 嵌套 worker | 派发器用两种路径分隔符都能识别冻结回放文件，并将其 worker 计入共享配额。回归覆盖两种路径表示，并通过源码测试入口验证实时配额。[Worker 回归](../../../../tools/checks/test/parallel-source-tests.test.ts) |
| Worker 私有设置 | Windows worker 使用各自的主目录、AppData 和 npm 配置路径，继承可执行文件搜索路径。被替换的环境变量只保留一种大小写写法。[Worker 环境](../../../../tools/checks/test-workers.ts) |
| Worker 进度 | 两个运行器遇到 Windows 暂时性文件共享冲突时，在现有文件 I/O 时限内按常规轮询间隔重试。进度仍通过原子替换发布，持续失败会反映在测试结果中。[进度写入](../../../../tools/checks/test-workers.ts) |
| 软件包核验 | 已验证的构建命令为每项选定的 npm 设置传入唯一的环境变量。Windows 使用两个独立子进程比较软件包，避免在同一进程的不同线程中启动构建时，因继承输出管道句柄而延迟抵达 EOF。父进程等两个子进程均退出后再清理。[构建环境](../../../../tools/build/files.ts) · [软件包比较](../../../../tools/checks/impact-comparison.ts) |
| Native 存储确认页 | 正文和快捷键栏复用当前存储页已经换行的详情，包含过长路径。页面、语言、宽度或详情内容变化后重新布局。每次渲染仍计算当前选择和可用快捷键。[共享布局](../../../../packages/core/src/editor/package-view.ts) |
| Windows 路径 | PTY 诊断能识别 TAP 文件名中转义的分隔符，并拒绝没有实际断言的文件级成功。Windows 文件检查对普通路径只查询一次当前属性，仍检查每个路径分量，拒绝重定向和非法输入。 |

## 源码身份

- 基线 `b42ad7de6b41c57badbcb5c3d47d64a7f7903936`。
- 路径统一提交 `01cb6fa1f2b59ef44d702f8e31d03ec6ce61325a`，Windows worker 隔离提交 `fd8e51d7ecd2480d3ecbd792a7ca7da68483092c`。
- npm 环境修复 `bee4cca384bd738bad81db27c7295d8ca96a84f8`，由 `06c05010dca60ae064d2f80e3e3d195dcd47c16e` 将适用范围限定为已验证的构建。软件包比较进程为 `7d61df664a96962dd1f0ba769b48c2afbd6876fa`，worker 进度重试为 `ff5f262bcd56761ad995ad07d66f08b242979e04`。
- Native 确认页布局为 `46ac2fcd6c5aefe3ca8f13c7e505592f382f5487`。[PR #364](https://github.com/fbincon/claude-code-statusline/pull/364) 记录最终审核提交及验证结果。
- PTY 诊断为 `cdada4b475b735040fb136b89f259ea98c367999`，Windows 文件检查为 `f61fc2862ba78fc27324d4849eba0895bb9ef690`。

## 验证与限制

以下首轮检查基于 `fd8e51d7ecd2480d3ecbd792a7ca7da68483092c`，使用 Windows、Node 24.21.0 和 npm 11.19.0。

| 检查 | 实际结果 |
| --- | --- |
| `product-small` | Windows 尝试 `0a401462d6be551b8f7ff5d007e73013` 的 34 个文件共通过 456 项测试。 |
| `docs-check` | Windows 尝试 `6b692e2a4a0759b0aea291ffe8b2049a` 通过文档结构检查、空白检查，以及全部 69 项源码对照内容与示例测试。 |
| `candidate-build` | Windows 尝试 `9fd3129962d8576e8eafbb30d777b81f` 核验两轮构建产物逐字节一致，实际重叠 196.044 秒。候选包 SHA-256 为 `0329be8b5c54e9b84c39f16a20f4d028650654d34d4f2fb49e8812c480dbb82b`。 |
| `full-product` | 首轮尝试 `2ba1d884d9a7555391c4675eaa6560c9` 报告自动刷新测试失败后由维护者取消。基于 `78ca1659` 的后续尝试 `3ce5b865d704544c851f8972b224ab3f` 在替换 `workers-state.json` 时遇到 `EPERM` 而失败。 |

基于 `78ca165974b35e6cd81f5484a8914872ec28dd0a` 的后续计划使用候选包 SHA-256 `b23b104457ed7a862de779530669778354cf416e2d66ca7ef4fdfca0d5cfb223`。Windows 维护检查 `41f63f64651d5f70b692f52f57bd9731` 确认软件包内容等效。随后的独立构建测试夹具误用真实 npm 入口，收到 `EUSAGE` 后失败。以下为 npm 环境和构建进程变更后的定向验证。

| 后续检查 | 实际结果 |
| --- | --- |
| 构建与 worker 测试 | 尝试 `192e3e523676462384709cc3e293c6ff` 和 `7c917ad2dc144b268793ae923c27da88` 通过选定的独立构建、软件包比较和实时配额检查。后一次定向验证了专项测试配额，以及其中一个文件失败时保留其他文件的回执。 |
| 自动刷新 | 尝试 `cd26794456124008a39d8debdf40b107` 在 `78ca1659` 上通过自动刷新文件的全部 41 项测试。 |
| Native 存储测试超时 | 在 Claude Code 2.1.358 下，同一个存储用例在完整测试 `5b040772fa3a56cc815c4abab086a703` 及单文件尝试 `a6d20e2309e24affa972e583dbae60da` 中均达到 40 秒时限。相同候选包的单文件尝试 `339fe8025ff14ff1ae6d8d52f629be8d` 通过全部 3 项测试，首个用例耗时 29.698 秒。 |
| Native 布局变更 | 布局草稿在同一宿主的隔离尝试 `1385850f0ce54b668b25df34e39d0c6b` 中通过该文件的全部 3 项。首个用例耗时 6.564 秒，沿用 40 秒时限。核心存储定向尝试 `978a7b609c6043c08fc1e85ed02e6fad` 通过全部 18 项，生成一致性检查 `a679fa83584d45568737afeb6d454a03` 核对了全部 155 项资源。 |
| Claude Code 真实任务 | 后续候选包在 Claude Code 2.1.358 的隔离会话中通过单任务检查，覆盖所选场景。 |

两次 Native 通过样本处于不同负载，用于诊断。最终审核提交的完整 Windows 验证由 PR 记录。

Windows 冻结回放回归验证两种路径格式下的 worker 分配。161 项历史用例继续在 Linux 上按原有时限执行。[回放交付记录](parallel-fixture-replay.zh-CN.md)

`7fac2351` 的安装版 ConPTY 和 Windows 软件包冒烟检查通过。并发下，源码套件出现 Git 身份读取、命令和恢复超时，以及 PTY 空输入误报。Native 存储检查通过，绘图测试达到时限。修复后的 PTY 定向诊断 3 项通过。文件与恢复检查 `f788923417fe491c8245487c87b4f505` 和 `8ecec132ac6e4c23bab7fea3035912d9` 覆盖目录联接、非法输入、缓存安装及原先超时的 4 个恢复用例，沿用原时限。
