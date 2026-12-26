# 配置体验：共享编辑、快速配置与说明

[English](configuration-experience.md) | **简体中文**

公开入口为 `configure` 和 `/statusline-configure-native`；见[用户流程](../USER_GUIDE.zh-CN.md#quick-setup-and-explanation)及[协议](contracts.zh-CN.md#配置与示例解释协议)。原始实现与发布证据见[交付记录](history/deliveries/configuration-experience.zh-CN.md#配置体验共享编辑快速配置与说明)。

## 职责与行为

- `core/editor/text-input` 管理原始文本、字素边界、插入删除和可见光标窗口；TUI 与 Client 负责输入适配和绘制。含非法控制字符或超过字段上限的整段插入被拒绝。
- `core/config/presets` 定义预设展开规则。`core/editor/quick-catalog` 按用途编排同一组 ID，并提供本地化展示信息。`core/editor/quick-setup` 分别管理原草稿、当前候选和临时外观调整。两套编辑器共用菜单、对照和审阅逻辑，再调用既有草稿与保存流程。
- 编辑器适配层在选中方案时加载候选，并通过只读样例操作渲染。只有符合当前浏览会话、选中项与样例设置的结果才会进入预览。Native hooks 将候选数据保留在宿主，仅向面板传送可见行。取消后保留原草稿。接受有变化的候选时只记一笔历史，另存沿用既有方案流程。
- 两个编辑器在组件详情共用 Core 图标目录和本地化名称。预览根据当前实例和草稿呈现选中的字形。浏览或取消保留历史。接受变更后的字形与手动输入写入相同的逐项文本字段，并共用历史记录操作。保存将草稿应用到选中的编辑目标。见[图标优先级](contracts.zh-CN.md#icon-presets)。
- `core/rendering/trace` 在既有主行、子代理、组件和 Powerline 渲染中记录决策，普通路径不构造记录；`core/rendering/explain` 将示例判断与明确配置事实组合。
- `cli/ui/explain` 无锁、只读地检查安装归属和采集偏好。宿主能力与真实字段观察分开，不可读来源保持未知。解释不读取转录、运行时存储，不查询 Git 或网络。
- `core/editor/explanation` 将目录参考示例与选中实例 ID 的样例结果配对。说明请求完成前，两端先从草稿显示实例身份和状态。异步结果须对应当前作用域、实例、草稿、场景及宽度。原生副作用由 hooks 执行，外部副作用由 Session 执行。
- `core/editor/guidance` 从目录读取来源、统计范围和启用条件。Core 为详情生成共享可见区，注明类型或草稿实例，并保留从已配置实例或目录进入的来路。编辑器各自应用标题和正文样式，按实际可见正文行数翻页。
- 来源、文件及确认页在 Core 共用状态与可用操作。两端按需把编辑器正文留给这些页面，并让绘制和按键处理使用相同的可见范围。阅读报告详情时按完整字素翻页，保留当前操作与目标。
- 快捷键面板由 Core 解析不同编辑器和页面的键位、分组冲突并计算详情可见区。两端用同一可见区处理绘制和按键，以选中样式和标记突出当前范围。打开详情、翻页及跳到冲突动作都在快捷键草稿中完成。[快捷键详情](../EDITORS.zh-CN.md#read-shortcut-details)

新共享模块生成到自包含的原生 Mod，不独立维护生成副本。测试按业务包归属组织，端到端 PTY 用例放在既有 acceptance 工具目录。

## 兼容性与限制

编辑器协议与显示 schema 承载 `explain` 和预设用途元数据；当前接口版本见 [CLI 参考](../reference/cli.zh-CN.md#协议与-schema-版本)。保存继续执行版本、归属、备份和回滚检查；外部保存失败时保留终端和草稿。界面语言持久化与 Claude 偏好 Apply 继续独立。

原生 Client 的单键 API 不提供粘贴来源标记。可识别的多字符输入作为整段文本处理，输入队列溢出会提示；宿主已拆成单字符的粘贴无法可靠识别。原生 Escape 仍用于交还焦点。这些限制如实披露，不列为已经解决的改进。

示例结果区分关闭实例、条件隐藏、裁剪、优先级/传统宽度省略、空值、间隔以及隐藏代理示例行。自动换行保留内容，预览面板可容纳的行数是独立界面限制。本功能不宣称诊断真实数据可用性。

完整的[交付记录](history/deliveries/configuration-experience.zh-CN.md#配置体验共享编辑快速配置与说明)已归入开发历史。下方链接直达迁移章节。

- <a id="验收与发布证据"></a>[验收与发布证据](history/deliveries/configuration-experience.zh-CN.md#验收与发布证据)
- <a id="发布验收--2026-10-19"></a>[发布验收 — 2026-10-19](history/deliveries/configuration-experience.zh-CN.md#发布验收--2026-10-19)
- <a id="已发布交付"></a>[已发布交付](history/deliveries/configuration-experience.zh-CN.md#已发布交付)
