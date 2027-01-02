# 开发历史

[English](README.md) | **简体中文**

按主题或版本查找原始设计、各版交付记录、迁移阶段和验证证据。现行流程见[开发指南](../README.zh-CN.md)、[测试与验收](../testing.zh-CN.md)及[发布指南](../../RELEASING.zh-CN.md#current-typescript-publication)。

<a id="completed-work-designs"></a>

## 已交付工作包设计

[工作包设计档案](work-package-designs.zh-CN.md#completed-designs)保留原始范围、切片及验收要求。[已交付阶段](roadmap-milestones.zh-CN.md#milestones)记录工作包状态和依赖。对应实现与验证结果见下方交付记录。

<a id="delivery-records"></a>

## 按主题查找交付记录

各记录保留功能引入版本、源码身份、检查结果与交付限制。

现行指南位于 [`docs/development`](../)。本目录保存冻结的交付记录；旧开发路径上的短文件是兼容存根，用于保留历史链接与章节锚点。

| 领域 | 交付记录 |
| --- | --- |
| 源码测试 | [测试发现与执行证据](deliveries/test-inventory.zh-CN.md) · [隔离专项测试的阶段事件](deliveries/scoped-test-phases.zh-CN.md) · [Windows 控制台测试清理](deliveries/windows-console-cleanup.zh-CN.md) · [Windows 并行验证](deliveries/windows-validation-paths.zh-CN.md) · [动态分配源码测试与并行构建候选包](deliveries/elastic-source-tests.zh-CN.md) · [并行回放冻结的迁移用例](deliveries/parallel-fixture-replay.zh-CN.md) · [源码测试并行度](deliveries/source-test-workers.zh-CN.md) |
| 目录搜索 | [复用预建的多语言字段](deliveries/catalog-search-reuse.zh-CN.md) |
| 命名与命令帮助 | [命名规范与命令帮助](deliveries/naming-and-cli-help.zh-CN.md) |
| 安装与运行管理 | [安装文件保护与偏好修复](deliveries/installation-file-protection.zh-CN.md) · [安装迁移与软件包身份核验](deliveries/installation-layout-and-identity.zh-CN.md) · [备份还原、空间清理与诊断](deliveries/installation-recovery-and-diagnostics.zh-CN.md) · [安装预演中的插件登记](deliveries/plugin-registry-review.zh-CN.md) |
| 主会话标签与快捷键 | [主会话标签与快捷键详情](deliveries/session-labels-and-shortcuts.zh-CN.md) |
| 布局与指标 | [状态栏分行、Powerline 外观与上下文口径](deliveries/stable-layout-and-context.zh-CN.md) |
| 组件图标 | [组件图标预设](deliveries/component-icon-presets.zh-CN.md) |
| 内置显示方案 | [在快速配置中选择 Powerline 实心箭头](deliveries/powerline-quick-appearance.zh-CN.md) · [双编辑器方案浏览与快速配置](deliveries/preset-browser.zh-CN.md) |
| 编辑器可用性 | [Native 编辑器连续导航提速](deliveries/native-navigation.zh-CN.md) · [两个编辑器的进度跟踪与预览更新](deliveries/editor-refresh.zh-CN.md) · [编辑器翻页、命令帮助与子代理行分隔符](deliveries/editor-experience.zh-CN.md) · [编辑器对象、保存范围与恢复](deliveries/editor-context-and-save-targets.zh-CN.md) · [编辑器的保存目标与操作反馈](deliveries/editor-save-targets.zh-CN.md) · [内置与外部编辑器可用性](deliveries/editor-usability.zh-CN.md) |
| v3.17.0 AgentRow 与编辑器 | [AgentRow 与编辑器交付](deliveries/v3-17-0.zh-CN.md#final-release) |
| v3.18.0 语言 | [发布语言就绪](deliveries/v3-18-0-language-readiness.zh-CN.md) |
| v3.18.0 编辑器与子代理 | [稳定版交付](deliveries/v3-18-0.zh-CN.md#final-release) |
| 子代理行兼容 | [AgentRow 与旧版子代理行兼容](deliveries/agent-row-compatibility.zh-CN.md) · [子代理行稳定性](deliveries/subagent-row-stability.zh-CN.md) · [会话确认期间的子代理行稳定性](deliveries/subagent-row-confirmation.zh-CN.md) |
| 编辑器快捷键 | [两端共用与分端快捷键](deliveries/scoped-editor-shortcuts.zh-CN.md) · [快捷键操作区与固定详情](deliveries/editor-shortcut-toolbar.zh-CN.md) · [版本与快捷键面板](deliveries/editor-panel-layout.zh-CN.md) · [项目格式与快捷键提示](deliveries/editor-hint-clarity.zh-CN.md) · [两种编辑器的自定义快捷键](deliveries/editor-shortcuts.zh-CN.md) · [快捷键可靠性](deliveries/editor-shortcut-reliability.zh-CN.md) · [组件列表快捷键](deliveries/editor-list-shortcuts.zh-CN.md) · [终端设置快捷键](deliveries/terminal-settings-shortcuts.zh-CN.md) · [快捷键修复与保存确认](deliveries/editor-shortcut-correctness.zh-CN.md) |
| 编辑器文本输入 | [两种编辑器的原位输入光标](deliveries/editor-input-caret.zh-CN.md) · [两种编辑器的搜索导航](deliveries/editor-search-navigation.zh-CN.md) |
| 外部编辑器刷新 | [任务报告、作业进度与列表重读](deliveries/external-editor-live-refresh.zh-CN.md) |
| 组件编辑 | [组件目录实例启停](deliveries/component-catalog-toggle.zh-CN.md) · [项目格式说明](deliveries/item-format-explanations.zh-CN.md) · [分组移动](deliveries/editor-group-movement.zh-CN.md) · [目录状态与连续添加](deliveries/component-catalog.zh-CN.md) |
| v3.16.5 宿主兼容 | [宿主兼容与恢复交付](deliveries/v3-16-5.zh-CN.md#final-release) |
| v3.16.4 npm 设置 | [安装与状态栏交付](deliveries/v3-16-4.zh-CN.md#final-release) |
| 实时提示词归属 | [任务计时与当前状态](deliveries/runtime-prompt-ownership.zh-CN.md) |
| v3.16.3 配置技能 | [问答分页、范围与回退流程](deliveries/skill-workflows.zh-CN.md#final-release) |
| v3.16.2 编辑器操控 | [快捷键、草稿保护与发布核验](deliveries/editor-input-delivery.zh-CN.md#final-release) |
| v3.16.1 正确性修复 | [运行身份、来源超时与保存冲突](deliveries/runtime-source-save-fixes.zh-CN.md#final-release) |
| 语言 | [十二语言扩展](deliveries/language-expansion.zh-CN.md) · [I18N-02 生命周期](deliveries/i18n-02-delivery.zh-CN.md) · [Node 与地区语言](deliveries/node-regional-languages.zh-CN.md) · [香港术语](deliveries/zh-hk-terminology.zh-CN.md) |
| CI 维护 | [本地验证与定向诊断](deliveries/targeted-validation.zh-CN.md) · [精简发布 CI](deliveries/release-ci-simplification.zh-CN.md) · [Actions 任务记录分页](deliveries/ci-attempt-pagination.zh-CN.md) · [macOS runner 迁移](deliveries/macos-runner-migration.zh-CN.md) · [Issue #157 实测](deliveries/ci-maintenance-delivery.zh-CN.md#ci-rollout) · [CI-01 固定 Actions](deliveries/ci-maintenance-delivery.zh-CN.md#ci-01) · [验收与构建工具依赖维护](deliveries/dependency-maintenance.zh-CN.md) |
| 外观、草稿与复用 | [权限快照与主栏样式](deliveries/permission-mode-and-render-styles.zh-CN.md) · [语义分隔符](deliveries/semantic-group-separators.zh-CN.md) · [自适应行与场景](deliveries/adaptive-row-scenarios.zh-CN.md) · [草稿历史与复用](deliveries/draft-history-and-reuse.zh-CN.md) · [外观／预览／诊断](deliveries/appearance-preview-diagnosis.zh-CN.md) · [context-remaining 范围](deliveries/context-remaining-range.zh-CN.md) |
| 任务、来源与软件包 | [原生窗格与终端的任务详情](deliveries/task-viewer.zh-CN.md) · [版本与安装导航](deliveries/version-installation-navigation.zh-CN.md) · [子代理会话强度](deliveries/subagent-session-effort.zh-CN.md) · [GitHub 跟随当前分支](deliveries/github-current-branch.zh-CN.md) · [子代理状态栏](deliveries/subagent-statusline.zh-CN.md) · [任务计时生命周期](deliveries/task-timer-lifecycle.zh-CN.md) · [任务／版本审阅](deliveries/task-version-review.zh-CN.md) · [来源／命令／包执行](deliveries/source-command-package-management.zh-CN.md) · [扩展交付](deliveries/extensions.zh-CN.md#已完成的验收与交付) · [npm 打包依赖脚本](deliveries/npm-bundled-dependency-scripts.zh-CN.md) |
| Windows 终端验收 | [Windows Native 任务查看器的 PTY 验证](deliveries/windows-native-tasks-pty.zh-CN.md) |
| 设置与配置 | [首次设置／完整方案](deliveries/setup-appearance.zh-CN.md) · [配置体验](deliveries/configuration-experience.zh-CN.md) · [方案／项目／任务](deliveries/profiles-projects-tasks.zh-CN.md) · [真实输入诊断](deliveries/real-input-diagnostics.zh-CN.md) · [原生标题与恢复控件](deliveries/native-header-recovery-controls.zh-CN.md) |
| 早期里程碑及修复 | [M4–M7](deliveries/m4-m7-delivery.zh-CN.md) · [M8–M9](deliveries/m8-m9-delivery.zh-CN.md) · [M10–M12](deliveries/m10-m12-delivery.zh-CN.md) · [正确性维护](deliveries/correctness-maintenance.zh-CN.md) |
| 迁移后审查 | [问题盘点](migration/post-migration-review.zh-CN.md) · [修复](migration/post-migration-fixes.zh-CN.md) · [外部 TUI 一致性](migration/external-tui-parity.zh-CN.md) · [外部 TUI 回归](migration/external-tui-regressions.zh-CN.md) |
| 性能 | [状态栏周期刷新性能](deliveries/periodic-statusline.zh-CN.md) · [Windows 渲染进程复用](deliveries/windows-renderer-reuse.zh-CN.md) · [Windows 任务执行期间的状态栏刷新](deliveries/windows-main-refresh.zh-CN.md) · [按版本查找报告](#performance-reports) |
| 展示交付 | [SHOWCASE-01](deliveries/showcase.zh-CN.md#delivery) |

<a id="documentation-maintenance-records"></a>

## 文档维护交付记录

这些记录保留文档组织、导航与检查维护交付；现行维护责任见[文档更新责任](../README.zh-CN.md#documentation-ownership)。

| 领域 | 交付记录 |
| --- | --- |
| 开发规划 | [安装与运行管理开发规划](deliveries/installation-management-plan.zh-CN.md) |
| 内容组织与准确性 | [按阅读顺序整理内容及双语核对](deliveries/documentation-content-organization.zh-CN.md) · [内容更正、完整来源流程及定向回归检查](deliveries/documentation-content-validation.zh-CN.md) · [CLI 参考覆盖、目标与回归检查](deliveries/cli-reference-maintenance.zh-CN.md) · [使用指南入门与编辑器操作](deliveries/user-guide-onboarding.zh-CN.md) · [根目录文档准确性与编排](deliveries/root-documentation-audit.zh-CN.md) · [根目录文档结构与版本归属](deliveries/root-docs-structure.zh-CN.md) · [开发文档事实修正与历史记录冻结](deliveries/development-docs-corrections.zh-CN.md) |
| 索引、归档与导航 | [开发文档归档与导航刷新](deliveries/development-docs-archive-refresh.zh-CN.md) · [图片索引整理与 Python 时代归档](deliveries/docs-images-organization.zh-CN.md) · [发布说明索引、导航与模板](deliveries/docs-releases-organization.zh-CN.md) |
| 检查与回归修复 | [开发文档内容检查与登记](deliveries/development-content-checks.zh-CN.md) · [文档内容回归校验修复](deliveries/docs-content-check-fixes.zh-CN.md) |
| CI 依赖 | [传输 action 依赖固定](deliveries/transfer-artifact-dependencies.zh-CN.md) |
| CodeQL | [默认配置与首轮告警分诊](deliveries/codeql-default-setup.zh-CN.md) |
| 针对性措辞与范围调整 | [文档评审针对性调整](deliveries/docs-review-targeted-adjustments.zh-CN.md) · [Linux 平台措辞统一](deliveries/linux-platform-wording.zh-CN.md) |
| 代理指南 | [项目级代理指南维护](deliveries/agents-guidance-maintenance.zh-CN.md) |
| 贡献者指南 | [贡献指南维护](deliveries/contributing-maintenance.zh-CN.md) |
| 社区政策 | [双语行为准则](deliveries/code-of-conduct.zh-CN.md) |
| 根目录文档 | [根目录文档维护](deliveries/root-docs-maintenance.zh-CN.md) |
| README 展示 | [README 徽章与行为准则链接](deliveries/readme-badges.zh-CN.md) |
| 变更日志 | [变更日志模板与格式检查](deliveries/changelog-template-maintenance.zh-CN.md) |
| 交付记录 | [交付记录模板与检查](deliveries/delivery-record-governance.zh-CN.md) |
| 发布物 | [发布物模板与检查](deliveries/release-artifact-governance.zh-CN.md) |
| 图片 | [图片图库模板与清单 schema](deliveries/image-gallery-governance.zh-CN.md) |
| 文档页面 | [文档页面与登记治理](deliveries/documentation-registration-governance.zh-CN.md) |
| 社区模板 | [PR 模板与 Issue 路由治理](deliveries/pr-issue-template-governance.zh-CN.md) · [功能建议表单](deliveries/feature-request-form.zh-CN.md) · [Bug 报告标签](deliveries/bug-report-label.zh-CN.md) |
| 验收 | [验收回执 envelope](deliveries/acceptance-receipt-envelope.zh-CN.md) · [验收生产者登记](deliveries/acceptance-producer-registry.zh-CN.md) |
| 技能资源 | [技能资源骨架与检查](deliveries/skill-resource-skeleton.zh-CN.md) |
| i18n | [i18n 维护输入示例](deliveries/i18n-authoring-examples.zh-CN.md) |
| 性能 | [后续性能报告模板](deliveries/performance-report-template.zh-CN.md) |
| 发布资产 | [发布资产 schema 文档](deliveries/release-asset-schema.zh-CN.md) · [Gitee 发布附件策略](deliveries/gitee-release-asset-policy.zh-CN.md) |
| 发布正文 | [公开发布正文清单](deliveries/release-body-checklist.zh-CN.md) |

<a id="交付记录模板"></a>

## 交付记录模板

此模板适用于引言日期为 `2026-11-14` 或之后的交付记录。更早的记录保持冻结和原有结构。记录可在必需结构之后追加章节。

```markdown
# <简短交付标题>

[English](<record>.md) | **简体中文**

本次 YYYY-MM-DD 的<文档／功能>交付<范围>。<产品行为与发布说明；如未创建版本、标签、Release 或 npm 发布，须明确说明。>

## 变更

| 领域 | 结果 |
| --- | --- |
| <领域> | <结果> |

## 源码身份

- 任务前基线：`<短 SHA>`。
- 实现提交与最终 head 在 CI 后记录于 PR 描述。

## 验证与限制

| 检查 | 实际结果 |
| --- | --- |
| `<命令>` | <实际结果> |

<限制说明：未执行哪些验收，以及哪些冻结内容未改动。>
```

当变更日志以 `#final-release` 引用本记录时，在最终发布证据章节前添加 `<a id="final-release"></a>`。源码 SHA、成本、原始运行 ID 和机器路径保留在交付记录中，不写入发布说明。

`checkDeliveryRecords` 对边界之后的记录检查带日期的引言、标题顺序、双语日期一致性及历史索引登记；它不改写更早的记录，也不校验正文质量。

<a id="delivery-by-version"></a>

## 按版本查找工作包

<details>
<summary>展开 v3.2.0 至 v3.16.0 的交付映射</summary>

| 版本 | 工作包 | 状态 | 实现与交付记录 |
| --- | --- | --- | --- |
| v3.2.0 | UX-01、UX-02、EXPLAIN-01 | DONE | [配置体验](deliveries/configuration-experience.zh-CN.md) |
| v3.3.0 | DIAG-01、INPUT-01 | DONE | [真实输入诊断](deliveries/real-input-diagnostics.zh-CN.md) |
| v3.4.0 | PROFILE-01、PROJECT-01、TASK-01 | DONE | [方案、项目与任务详情](deliveries/profiles-projects-tasks.zh-CN.md) |
| v3.5.0 | SETUP-01、APPEARANCE-01、APPEARANCE-02 | DONE | [首次设置与完整外观](deliveries/setup-appearance.zh-CN.md) |
| v3.6.0 | EXTENSIONS-01、LINKS-01、WORKFLOW-01、COMMAND-01、CAPABILITIES-01 | DONE | [扩展与工作流](deliveries/extensions.zh-CN.md) |
| v3.7.0 | APPEARANCE-03、COMPOSITION-02、WORKFLOW-02、METRICS-01 | DONE | [图形、分组、刷新与速率](deliveries/m4-m7-delivery.zh-CN.md) |
| v3.8.0 | GIT-01、TERMINAL-01、SETUP-02、UPDATE-01 | DONE | [Git、终端与 M8–M9](deliveries/m8-m9-delivery.zh-CN.md) |
| v3.9.0 | IMPORT-01、APPEARANCE-04、COMPOSITION-03 | DONE | [选择性导入、渐变与对齐](deliveries/m10-m12-delivery.zh-CN.md) |
| v3.9.1 | #154 传输容量、#155 绘制树容量及保存结果恢复 | DONE | [Native 容量交付](deliveries/native-capacity-v3.9.1.zh-CN.md#最终稳定版交付) |
| v3.9.2 | FIX-01～FIX-04、I18N-01：草稿、进度条、刷新消费者、历史诊断及任务语言 | DONE | [正确性修复与发布](deliveries/correctness-maintenance.zh-CN.md) |
| v3.10.0 | APPEARANCE-05、PREVIEW-01、EXPLAIN-02：主题、可视选色、样例场景及文件诊断 | DONE | [外观、预览与诊断交付](deliveries/appearance-preview-diagnosis.zh-CN.md) |
| v3.11.0 | TASK-02、UPDATE-02 第一片 | DONE | [任务浏览与版本审核](deliveries/task-version-review.zh-CN.md) |
| v3.12.0 | SOURCES-01、COMMAND-02、UPDATE-02 第二／三片；#173 | DONE | [v3.12.0 交付](deliveries/source-command-package-management.zh-CN.md#v3120-交付记录) |
| v3.13.0 | UX-03、COMPOSITION-04、IMPORT-02 全部切片 | DONE | [草稿历史、修复与复用交付](deliveries/draft-history-and-reuse.zh-CN.md) |
| v3.14.0 | APPEARANCE-07、APPEARANCE-06、PROFILE-02；#178／#180 | DONE | [自适应、连续背景与场景交付](deliveries/adaptive-row-scenarios.zh-CN.md) |
| v3.15.0 | I18N-02 三个切片；六语言增量维护 | DONE | [增量语言工作流交付](deliveries/i18n-02-delivery.zh-CN.md#final-release) |
| v3.16.0 | 新增六种界面／状态栏语言；编辑器协议 31 | DONE | [十二语言交付](deliveries/language-expansion.zh-CN.md#final-release) |

</details>

<a id="附有交付记录的技术参考"></a>

## 现行技术参考

[开发指南](../README.zh-CN.md)列出现行技术入口，包括[原生容量与恢复](../native-capacity.zh-CN.md#展示边界)、[CI 维护](../ci-maintenance.zh-CN.md)及[扩展职责与契约](../extensions.zh-CN.md#职责与契约)。

## TypeScript 迁移阶段

[TypeScript 迁移计划](migration/typescript-migration.zh-CN.md)链接已完成阶段：[TS-01 参考](../typescript-migration/ts-01/README.zh-CN.md)、[TS-02 探针](../typescript-migration/ts-02/README.zh-CN.md)、[TS-03 核心／后端](../typescript-migration/ts-03/README.zh-CN.md)、[TS-04 编辑器／恢复](../typescript-migration/ts-04/README.zh-CN.md)、[TS-05 候选](../typescript-migration/ts-05/README.zh-CN.md)、[TS-06 发布](../typescript-migration/ts-06/README.zh-CN.md)。原 [TS-04 候选](../typescript-migration/ts-04/candidate.zh-CN.md)、[恢复](../typescript-migration/ts-04/recovery.zh-CN.md)和 [Linux 实机／延期验收](../typescript-migration/ts-02/LINUX-20261014.zh-CN.md)保留为历史证据。

<a id="performance-reports"></a>

## 按版本查找性能报告

| 版本 | 实现 | 报告 |
| --- | --- | --- |
| [PR #340](https://github.com/fbincon/claude-code-statusline/pull/340) | TypeScript | [Native 编辑器连续按键响应](performance/native-navigation.zh-CN.md) |
| v3.1.4 | TypeScript | [PERF-01 迁移后性能](performance/perf-01.zh-CN.md) |
| v2.0.0 | Python | [组件实例渲染](performance/performance-v2.0.0.zh-CN.md) |
| v1.13.0 | Python | [多语言与搜索性能](performance/performance-v1.13.0.zh-CN.md) |
| v1.12.0 | Python | [渲染与可选功能开销](performance/performance-v1.12.0.zh-CN.md) |
| v1.11.0 | Python | [渲染性能对照](performance/performance-v1.11.0.zh-CN.md) |

## 历史流程与证据

- [发布流程](release-procedures.zh-CN.md)保留历次发布步骤、TS-06 首发和 Python/PyPI 发布。
- [验收记录](acceptance-records.zh-CN.md)保留 Python 与迁移阶段的命令、结果和限制。
- [Python 实现说明](python-implementation.zh-CN.md)保留[历史架构](python-implementation.zh-CN.md#python-architecture)、文件安全、启动器及组件布局。
- [冻结的 Python 归档](../../../archive/python/README.zh-CN.md)提供固定源码及独立验证流程。
