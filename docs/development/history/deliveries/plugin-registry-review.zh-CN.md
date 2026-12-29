# 安装预演中的插件登记

[English](plugin-registry-review.md) | **简体中文**

本次 2026-12-30 的功能交付修正了[恢复与诊断工作](installation-recovery-and-diagnostics.zh-CN.md)中的接入审阅，覆盖 CLI 及两个编辑器共用的安装详情。本次未创建版本或标签，未发布 Release 或 npm 包。

## 变更

| 领域 | 结果 |
| --- | --- |
| [安装详情](../../../PACKAGE_MANAGEMENT.zh-CN.md#在两个编辑器中审核) | Claude Code 2.1.358 将插件 ID 存在 v2 登记文件的 `plugins` 键下。行内没有 ID 时，预演误报三个插件均未登记，并计划替换会话证据。宿主清单确认三个插件均已登记。 |
| [登记读取](../../../../packages/cli/src/integration/plugin-review.ts) | 读取每行对应的插件 ID 键。行内 ID 一致时兼容读取，标识冲突时拒绝采信。保留用户范围、唯一性、归属及缓存核验。登记及缓存匹配不能单独证明当前会话已加载插件。 |
| [已安装宿主检查](../../../../tools/migration/ts-04/test/installed-driver.ts) | 宿主写入 v2 登记后，在重复安装前先对同一安装执行预演。检查预演识别出的插件，并确认保留设置、登记和会话证据。 |

## 源码身份

- 基线 `bd18fc9ab00baa2ba7c11239e2a4825e4df26a57`，未发布的 3.18.0 候选包 SHA-256 为 `0a8f402b2e6258f313497d2d735b91982aa1e127f0a106615ba1da6f4027abf8`。
- 实现提交 `4fb2349fe19b948ab351e5b11b12ff85bfa1e8fd`。两次独立构建的包 SHA-256 均为 `acb455db7c19fd375cf7ac424e29ef9ecb1b341712d755f67676aa899e0ddb5b`，源码归档 SHA-256 均为 `eab65e33b824500bf42270f1d162847f615b63d1b2f2427c2f479c89955dcc54`。
- 包内共 1,613 个文件。与基线对比，仅 `candidate.json`、编译后的插件审阅模块及其源码映射发生变化。[PR #355](https://github.com/fbincon/claude-code-statusline/pull/355)记录审阅提交和最终本机检查。

## 验证与限制

| 检查 | 实际结果 |
| --- | --- |
| [回归](../../../../tools/migration/ts-04/test/install-review.test.ts) | 修正前读取已登记插件得到 `absent`。修正后 42 项定向测试通过，覆盖行内 ID 缺失、一致或冲突、重复行、项目范围登记、Runtime 禁用选择及重复读取时的修订稳定性。 |
| 本机登记 | 只读检查原有 v2 记录时，软件包检查和安装预演都能识别三个插件及其缓存。未执行宿主命令，预演列出的文件改动为零。六个受检文件的字节与权限均保持原样。 |
| Claude Code | Linux 上的 2.1.332 与 2.1.358 各自通过安装联调及七个布局检查点。验证重复安装、绑定、禁用选择、新会话、解除接入、重新接入与回退。会话使用本机回环服务。 |
| 已安装 CLI | Linux 上的 Node 22.23.2 与 24.21.0 各通过 28 项安装测试。离线 npx 启动及七项集成检查通过。 |
| 维护 | 七个文件的影响计划在 Linux 选择 Actions、维护规则、文档和迁移四类检查，全部通过。另有 76 项文档、示例及维护检查通过。 |

没有付费模型调用。补充检查在本机运行，本次修正未另开跨平台完整矩阵。[Issue #96 六项既有缺口](../../testing.zh-CN.md#known-validation-gaps)仍未验证。以往交付记录、版本说明和 Python 归档保持原样。
