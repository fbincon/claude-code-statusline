# 安装与运行管理开发规划

[English](installation-management-plan.md) | **简体中文**

本次 2026-12-28 文档交付将七个已选工作包正式列入双语开发计划和路线图。产品行为和安装文件保持不变。本次不创建版本或标签，不发布 Release 或 npm 包。

## 变更

| 领域 | 结果 |
| --- | --- |
| [路线图](../../roadmap.zh-CN.md#installation-management) | INSTALL-01 至 INSTALL-07 进入主线，明确优先级和依赖，初始状态均为 `NOT_STARTED`。此前交付和未选候选的范围保持不变。 |
| [开发计划](../../development-plan.zh-CN.md#installation-management) | 覆盖数据保护、文件规则、迁移、安装身份、恢复、跨入口反馈与回归检查。现有文件与目标路径的映射供后续实施使用。 |
| 导航 | 中英文文档中心和开发指南都可直达对应语言的路线图与实施细节。 |

## 源码身份

- 审查基线为 [`e9a7453c`](https://github.com/fbincon/claude-code-statusline/commit/e9a7453c5329430a6ea2f7065c9465c6d7e476a1)。前期 Linux 隔离实验使用该提交构建的本地包，SHA-256 为 `5791c875c9f9f5530bb201fc5fb20157f29242fa964b5ae1b2371284395677f0`。
- 规划正文和导航提交为 `c9c3739b58fc0553089b4e3ceb508c89106c4926`。包含本记录的最终审阅提交见 PR 描述。

## 验证与限制

| 检查 | 实际结果 |
| --- | --- |
| `npm run docs:check` 与 `git diff --check` | 在 `c9c3739b` 的干净检出中通过，检查了 8,291 个链接，无空白错误。 |
| 构建与文档测试 | 初始工作区缺少锁文件指定的 esbuild。执行 `npm ci --ignore-scripts --no-audit --no-fund` 后，Linux 上的 `npm run build` 和 50 项内容与示例测试全部通过。 |
| 双语核对 | 七个工作包的编号、优先级、顺序、依赖、初始状态、导航和八份配置映射均一致。 |
| `ci:plan` 与 `ci:check` | 从基线至 `c9c3739b` 的 `maintenance` 路线选中 `actions`、`checks`、`docs`，本地 Linux 任务通过，无需软件包比较。 |

前期实验使用了不区分大小写的 Linux 目录、模拟的未来版本偏好文件和离线软件包元数据。Claude Code 2.1.332 和 2.1.358 已验证同一父目录下的插件源注册。这些观察记录基线行为，为后续测试提供用例，尚未验证拟议迁移的兼容性。

本次交付仅涉及文档。本地文档验证未运行 Windows 和 macOS 定向检查、产品验收、物理检查或付费模型调用。[Issue #96 的六项既有缺口](../../testing.zh-CN.md#known-validation-gaps)保持未验证。冻结记录、产品代码和发布材料均未变动。
