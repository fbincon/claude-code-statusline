# 本地验证与 CI 定向诊断

[English](targeted-validation.md) | **简体中文**

本次 2026-12-30 的工具交付简化普通 PR 的验证流程。产品版本和发布策略保持不变。本次未创建版本或标签，未发布 Release 或 npm 包。

## 变更

| 领域 | 结果 |
| --- | --- |
| [普通合并](../../impact-checks.zh-CN.md) | 本机清单列出适用的任务 ID、前置条件和其他可选平台。涉及包比较的维护任务复用已核验的包。产品补测单列选中和省略的检查。文档与素材共用一次图库扫描。 |
| [手动诊断](../../ci-maintenance.zh-CN.md#开发与执行路径) | 按精确 ID 选择最多三项验证，留空不启动验证。撤下默认全量和固定分级入口，按目标准备包和所需的历史版本。诊断报告不能参与发布晋升。 |
| [作业统计](../../../../tools/checks/ci-watch.ts) | 区分真实执行、跳过、沿用与未分配 runner 就取消的作业，保留最初尝试的身份，按平台统计耗时。 |

## 源码身份

- 任务前基线为 `471b1f016ec173b1e370af874e530ba31f7b56bf`。
- [托管诊断](https://github.com/fbincon/claude-code-statusline/actions/runs/52589692421)使用 `4ba581b8c58e77150ed049b14625360088bafa9c`。本地两次独立构建一致，[共享候选](https://github.com/fbincon/claude-code-statusline/actions/runs/52589692421/job/162727680817)与本机包逐字节相同。未发布的 3.18.0 候选包 SHA-256 为 `e5909bd429aafac0dd5f0326342df310ea1f921ae34a1b3dc576da83f5eff6d5`，源码包 SHA-256 为 `f428afb0113c1fec21d912a7cc8f5058003f48d23fd06c3b63d32750b57944af`。
- CodeQL 对通过步骤输出检出性能基线的两处使用发出告警。`a61ab2ee` 将检出版本直接固定为已审核的提交，[复扫](https://github.com/fbincon/claude-code-statusline/actions/runs/52590866554)通过。`c1fe6f8b` 增加本机任务清单和未完成包比较的检查。[PR #356](https://github.com/fbincon/claude-code-statusline/pull/356)记录最终审核提交及检查结果。

## 验证与限制

| 检查 | 实际结果 |
| --- | --- |
| 托管选择 | 一个准备作业和两个选定作业均通过，历时 19 分 14 秒，三项无关作业跳过。已核对共享输入 `18173723518`、Windows `18173454104` 和 macOS `18174691428` 的 ZIP 摘要。两份报告均引用同一输入并保留 `promotable: false`。首次下载包时连接提前结束，重新获取同一制品成功。 |
| [macOS 15 ARM64](https://github.com/fbincon/claude-code-statusline/actions/runs/52589692421/job/162729253024) | Node 22.x 固定为 22.24.0，离线 npx 入口和全部七项包冒烟检查通过。 |
| [Windows 2025 x64](https://github.com/fbincon/claude-code-statusline/actions/runs/52589692421/job/162729252976) | Claude Code 2.1.332 通过 Native 536 项、Runtime 20 项、Agent Rows 25 项测试、精确类型检查及七项安装联调检查点。 |
| Linux | 同一候选包在 Claude Code 2.1.332 上通过三个插件的测试、313 项 Native 容量检查、安装联调及使用真实 npm 的 3.8.0 短历史往返。 |
| 性能输入 | Linux 上[固定基线](https://github.com/fbincon/claude-code-statusline/commit/09ceaca6cb2c530f6f6e58e90ef3b4f68ae0000d)的两次独立构建一致。包 SHA-256 为 `41c28b40f77feaf1a44fe52e49a76cd5b8448234fb2e4434d53502ecc612695d`。与 `4ba581b8` 的事件回调对照按两种顺序执行，均通过。本次样本未测量定时刷新模式。 |
| 包复用 | 在独立检出中仅修改描述性元数据并比较实际包。Linux 任务未传 `--artifact`，通过 Actions、构建和安装检查。所用包的摘要与比较过的 head 相符。传入基线包时按预期拒绝。 |
| 尝试统计 | 回放[两次尝试](https://github.com/fbincon/claude-code-statusline/actions/runs/52501006993)，统计到 54 次真实执行、一次沿用和 18 次获得 runner 前的取消。取消作业的 59,870 秒排队等待与实际执行的 98,163 秒分开。 |
| 本机任务清单 | 在 `c1fe6f8b` 上，`ci:plan --local` 完成 40 个变更路径的分类，列出一项 Linux 维护任务，保存的计划仍包含其他平台。`ci:watch` 核实托管诊断中 Linux 实际执行 152 秒、macOS 94 秒、Windows 995 秒。 |
| 本地回归 | 开发中的专项套件通过 150 项检查。Linux 真实 PTY、进程、文件与 Agent Rows 源码探针通过，保留平台限定跳过项。后续 50 项测试通过，覆盖本机清单、补测、工作流接线和包检查。将 YAML 条件别名改为显式依赖后，工作流通过 `actionlint`。 |

上述结果分别对应列出的输入。其他平台和版本组合未执行全量矩阵。未进行付费模型调用。[Issue #96](../../testing.zh-CN.md#known-validation-gaps) 的六项物理检查仍未验证。冻结记录及 Python 归档保持不变。
