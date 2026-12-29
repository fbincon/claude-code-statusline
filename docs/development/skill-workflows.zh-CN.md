# 内置配置技能工作流

[English](skill-workflows.md) | **简体中文**

`packages/cli/resources` 中的两份规范 skill 模板是已安装产品的执行指令。虽然源码格式为 Markdown，变更仍需适用的产品检查及发布证据；Python 归档继续作为历史参考。原始 v3.16.3 修复与发布证据见[交付记录](history/deliveries/skill-workflows.zh-CN.md#内置配置技能工作流)。

## 范围与命令边界

`statusline-config/SKILL.md` 描述模型问答的用户默认配置流程，以及带参数命令的回退。兼容宿主上的本地 `UserPromptExpansion` hook 处理受支持的参数调用，无参数向导交给模型。`parseSlashArguments` 委托 `parseConfig`，支持十九项顶层动作：`show`、`list-items`、`set-items`、`enable`、`disable`、`order`、`subagents`、`set`、`apply`、`item`、`instance`、`group`、`alignment`、`layout`、`preset`、`import`、`export`、`language`、`reset`。受支持参数保留共享解析器的行为。请使用终端或编辑器管理 `profile`、`project` 和 [`shortcuts`](../reference/cli.zh-CN.md#shortcut-commands)。本地 Hook 和技能回退会引导用户前往编辑器或查看终端帮助，不会转发快捷键请求的其余参数。

两份技能在本地 Hook 未拦截时，也要求对单独的 `help`、`-h` 或 `--help` 只回复用法，不调用工具。问答技能转交命令前必须确认首个字面参数是上方列出的操作，拒绝前导选项和配置目录选择器。模板用 `statusline-argument-help` 注释标出这段说明。问答技能中嵌套的 `statusline-shortcut-help` 块提供快捷键指引。安装器去掉标记。诊断上一版多语言模板时排除嵌套段，诊断更早的英文模板时排除整段参数帮助，然后按安装入口展开模板、逐字节比较。

模型回退必须解析字面参数，并按所选 shell 对每个值分别引用，不能插入原始调用文本。保留值内的空格、Unicode、空值和 shell 元字符，不执行命令替换、变量、通配符、管道、重定向或命令串联。只让已安装配置命令验证一次动作，并报告精确结果。

每次 shell 调用都仅限该已安装配置命令。Claude Code 将较大的目录结果保存到文件时，技能允许只读的 `Read` 工具查看该命令的输出文件。不得为处理输出而运行工具程序、辅助脚本或读取无关文件；必需数据仍无法获得时，停止流程且不写入。

向导修改活动 Claude 配置目录中的用户默认显示。命名方案的项目绑定可以选择其他显示配置，宿主设置仍是该目录内共用的用户级设置。向导不得声称所有项目显示都会改变，不得静默选择其他目标或修改方案绑定。

`statusline-configure/SKILL.md` 是本地拦截未处理调用时显示的简短回退。外部编辑器是稳定的 Node 终端 TUI，历史 `--experimental-slash-tui` 偏好名因兼容性保留。回退说明未能启动而不推断原因，建议使用终端 `configure` 或问答向导，Windows 使用 `.cmd`。保留 `disable-model-invocation: true`、Bash／PowerShell 排除项，以及禁止通过任何模型工具启动终端界面的约束。

## 命令菜单说明

安装程序读取目标配置目录中已保存的界面语言。临时语言参数和状态栏输出语言均不影响菜单。简体中文示例如下。

- `/statusline-config` — 通过问答配置状态栏，或用参数查看和调整配置。
- `/statusline-configure` — 在受支持的外部终端打开状态栏编辑器。

只有 YAML 中的 `description` 随此偏好变化。切换语言保留两份已安装文件。在同一配置目录重新运行 `install` 并重启 Claude Code 即可刷新。归属标记有效时，`doctor` 能识别其他语言的完整生成文件、上一版多语言模板，以及与更早英文说明和正文完整匹配的文件。仍需核对完整命令、工具权限和正文。仅匹配菜单说明无法通过正文校验。

## 向导问答契约

提问前先读取界面语言、`config show --target-summary --json` 和两份实时条目目录。已保存值决定初始选项。摘要标明用户默认编辑目标、项目实际使用的显示和共用的宿主字段。技能保留 `review_revision` 和 `target_summary.project.path` 供最后一次提交使用。

预检检查两个范围的实例列表和分组列表，以及主布局的对齐。重复指标类型、text／spacer、分组或对齐存在时，基于类型的表单在任何写入前停止，指向支持实例的编辑器或明确的结构命令。不得通过简化结构使其适配表单。

未安装接入或子代理 renderer 归属其他工具时也停止预检。不得替换或关闭其他 renderer 以继续向导。

每个生成的指标页最多包含三个指标 ID，再添加一个本地化且互斥的“本页全不选”选项，使每问具有二到四个选项。该答案只清空本页，矛盾答案仍视为未解决。主栏／子代理流程中的每个指标页只问一次，合并所有分页选择，保留已有条目的相对顺序，再按目录顺序追加新启用项。一次 `AskUserQuestion` 调用不超过四问。

语言选择按每页最多三个语言代码连续分组，再显示所选页的原生语言名称及明确的“保留当前值”选项。十二种语言因此可以使用四页选择器。标量选项同样以已保存值为起点。主题选项由规范主题注册表生成；向导保存保留主题及表单以外的其他外观设置。

用户完成全部问答后，只提交一次。将最初的项目路径及 `review_revision` 作为 `config apply --project PROJECT_PATH --expected-revision REV` 的实参，并传入已选选项。CLI 在配置锁内核对审阅输入。发生冲突时，保留原选择供再次审阅。应用成功后，用 `config show --target-summary --project PROJECT_PATH --json` 核对保存结果。直接报告应用或核对失败，下次写入前先重新审阅。参见[用户流程](../USER_GUIDE.zh-CN.md#statusline-config-问答向导)及 [CLI 审阅](../reference/cli.zh-CN.md#config-target-review)。

<a id="canonical-resource-skeleton"></a>

## 规范资源骨架

`packages/cli/resources/*/SKILL.md` 下的内置技能资源共享同一结构。现有 `statusline-config` 与 `statusline-configure` 文件是当前原型。

- **Frontmatter。** 使用单个 YAML 映射；`name` 与目录名一致，`description` 非空，`argument-hint` 为字符串（无动作时为空串），`disable-model-invocation: true`，并且 `allowed-tools` 或 `disallowed-tools` 恰好一个、为非空字符串数组。
- **正文。** 只保留一个 H1 和非空指令正文。保留命令边界、字面参数与引用规则、引导工作流或外部回退，以及渲染器使用的资源占位符。
- **占位符。** 安装器替换已知 token（`ALLOWED_RULES`、`COMMAND`、`ITEM_GROUPS`、`LANGUAGES`、`LANGUAGE_CHOICES`、`THEME_CHOICES`）。内部 `statusline-config` 技能可以包含独立的已知 token（如 `__CLAUDE_STATUSLINE_ALLOWED_RULES__`）；外部 `statusline-configure` 技能不得包含占位符。结构检查在解析 YAML 前校验这一点。
- **检查边界。** `checkSkillResources` 在 `docs:check` 中校验该结构。它是开发契约检查；`packages/cli/resources` 仍是产品执行输入，变更时执行本地完整产品检查。

## 源码维护与回归覆盖

CLI 安装器针对已安装的精确可执行文件渲染规范模板，保留路径和参数的字面内容。条目分组、语言及主题选项来自共享注册表，不手工维护副本。同步更新规范资源和生成器，再执行生成和影响计划选中的检查。不要编辑已安装技能，也不要重新生成 Python 归档资源。

回归覆盖需检查生成页大小、指标完整且唯一覆盖、语言／外观注册表一致、当前值指引、复杂组合拒绝、取消及单次保存指令、受支持 slash 动作，以及外部回退的工具限制。模板检查证明指令契约，不能证明付费模型遵守了全部问题，也不能证明物理终端表现。[测试与验收](testing.zh-CN.md) · [影响检查](impact-checks.zh-CN.md)

完整的[交付记录](history/deliveries/skill-workflows.zh-CN.md#内置配置技能工作流)已归入开发历史。下方链接直达迁移章节。

- <a id="final-release"></a><a id="验证与发布证据"></a>[验证与发布证据](history/deliveries/skill-workflows.zh-CN.md#验证与发布证据)
- <a id="原始检查与证据晋级"></a>[原始检查与证据晋级](history/deliveries/skill-workflows.zh-CN.md#原始检查与证据晋级)
- <a id="实际安装后的技能调用"></a>[实际安装后的技能调用](history/deliveries/skill-workflows.zh-CN.md#实际安装后的技能调用)
- <a id="发布字节与-npm-来源证明"></a>[发布字节与 npm 来源证明](history/deliveries/skill-workflows.zh-CN.md#发布字节与-npm-来源证明)
- <a id="本机核验与预算"></a>[本机核验与预算](history/deliveries/skill-workflows.zh-CN.md#本机核验与预算)
