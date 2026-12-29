# 诊断指定的状态栏输入

[English](DIAGNOSTICS.md) | **简体中文**

`doctor` 检查所选安装。`diagnose` 使用所提供的状态栏 JSON、输入项目解析出的已保存显示，并默认纳入匹配的已有本地观测。使用样例输入检查未保存的修改时，请打开任一编辑器的**配置与示例说明**。

## 运行诊断

使用你已经从 Claude Code 状态栏 stdin 捕获的 JSON：

```bash
claude-statusline diagnose --input statusline-input.json
claude-statusline diagnose --input statusline-input.json --width 80 --json
cat statusline-input.json | claude-statusline diagnose --input - --input-only
claude-statusline --language zh-CN diagnose --input statusline-input.json
claude-statusline diagnose --input subagent-input.json --scope subagent --width 40
```

文件必须包含一个 JSON 对象。命令只校验根节点为对象；编辑器草稿、诊断报告或运行时事件封装仍可能生成报告。子代理诊断使用宿主包含 `tasks` 的输入对象。支持 UTF-8 和开头的 BOM；拒绝重复键、非有限 JSON 常量、非对象根节点及超过 32 MiB 的输入。未知宿主字段允许存在；缺失字段保持未知，无效的已知字段在报告中标出。

| 参数 | 含义 |
| --- | --- |
| `--input FILE` / `--input -` | 必填：文件或标准输入，不自动寻找最近一次输入。 |
| `--scope main\|subagent` | 默认 `main`。 |
| `--width N` | 默认 120，整数范围 2–10000。主栏在此宽度内应用已保存的 host padding；子代理使用该宽度代替输入的 `columns`。 |
| `--json` | 输出含稳定原因码、样式文本片段和 `presentation` 的结构化结果。命令失败时包含 `error`。 |
| `--redact` | 输出适合分享的 JSON，仅保留脱敏后的诊断项与探针信息。 |
| `--input-only` | 排除本地观测存储和本机主机名；仍读取显示、安装和采集器设置以解释配置。 |
| `--observed-at ISO_TIME` | 可选的已知输入采集时间，须含时区，例如 `2026-10-19T20:00:00+08:00`；绝不从文件修改时间推断。 |
| `--config-dir PATH` | 选择 Claude 配置目录，仍支持既有环境变量规则。 |

退出码 `0` 表示已生成报告，包括证据不可用或陈旧的报告；参数、输入或文件读取错误返回 `2`。成功生成报告不代表安装健康或实时观测完整。

保存配置期间，`diagnose` 可能报告 `configuration_conflict` 并返回退出码 `2`。请在保存完成后重试，避免报告混用不同修订的显示配置和宿主设置。

<a id="diagnostic-report-and-sharing"></a>

## 诊断报告与分享

脚本可用 `doctor --json` 或 `diagnose --json` 读取稳定的诊断项。`diagnostics.checks` 给出原因码、严重程度、目标、证据状态和下一步操作，本地化提示帮助人工排查。例如，若 `CLAUDE_STATUSLINE_RUNTIME_DIR` 指向普通文件，`doctor --json` 会针对实际运行位置报告 `storage_not_directory`，并提示检查目录设置。默认位置可写也会报告此问题。

`diagnostics.probes` 说明执行了哪些本地读取、本机程序检查和临时探测。`doctor` 可能运行本机检查，并在已有目录内创建和删除私有测试文件。文本模式可临时探测 Windows 控制台模式。`doctor --json` 和 `doctor --redact` 跳过这项交互探测。`diagnose` 读取所提供的输入、配置和选定的已有观测。

分享时请使用 `--redact`。此格式保留诊断代码、严重程度、文件职责、证据状态和处理建议，移除路径、私有身份、原始详情及拟合后的状态栏文本。单独附上的截图和捕获输入也需要检查。参见 [CLI 用法与退出码](reference/cli.zh-CN.md#诊断与任务查看)。

## 在双编辑器中诊断文件

从设置页或组件表单打开“诊断输入文件”，或按 Ctrl+L。填写必填路径、选择主栏或子代理作用域，可选填写含时区的 ISO 采集时间，然后选择“读取并诊断文件”。默认使用提供的输入。需要时可以纳入匹配的已有本地观测。编辑器使用当前显示草稿及其编辑目标。

报告注明所提供的快照、发起请求时草稿的目标、排版宽度和内边距。与 CLI 诊断或合成样例对照时，可以先检查这些标签。详情包含文件、作用域、输入时间、诊断时间与证据范围。缺少时间保持未知。各实例或代理行的样式原因可说明关闭颜色、渐变不适用、共享块主实例背景、阈值覆盖、ANSI 转换和对比度保护。

报告打开时显示结果、证据范围和首条可见输出，只统计有可见内容的行。例如，开启隐藏已完成子代理后，两个已完成任务产生零条可见输出；一个已完成任务与一个可见的运行中任务产生一条。JSON 输出仍按任务 ID 保留记录，包含已隐藏的任务。输出有多行时按 Tab 在报告详情和输出之间切换。当前区域会显示阅读位置。方向键、Page Up／Down 和 Home／End 可在当前区域内移动。

在报告中按 **R**，以当前预览宽度重读该报告对应的文件。重读沿用原目标、草稿、作用域、填写的采集时间和证据选项。读取失败时，报告显示错误，并保留上次成功的输出及其诊断时间。要选择其他文件或修改这些输入，请返回表单。

按 Ctrl+G 返回表单，再按一次返回编辑器。路径输入含换行或其他控制字符，或超过 4,096 个 Unicode 码点时，原因显示在字段旁，原值和焦点保留。更正后再提交。文件读取失败时，表单也会保留路径并显示原因。选择“查看上次成功报告”可以重看此前结果及其原始文件和诊断时间。[实施说明](development/appearance-preview-diagnosis.zh-CN.md)

## 阅读报告

报告分别说明配置、输入字段、本地观测和布局结果。每个实例保留自己的 ID，因此相同指标的重复实例可有不同条件、优先级及宽度。区分配置关闭、行或条件隐藏、字段缺失／无效、来源不可用、身份不符、零值、部分覆盖、陈旧、新鲜度未知、截断及宽度省略。

主栏上下文比例的输入证据检查该数字或短条所需的字段。即使已用字段不可用，阈值仍可根据有效的剩余比例判断。令牌数一项检查实际使用的输入来源和完整窗口容量。压缩后的全零用量分项视为未观测。字段证据与布局省略分别呈现。[上下文比例和完整容量](DISPLAY_ITEMS.zh-CN.md#context-percentages-and-capacity)

使用 `scope-labels=when-subagents` 诊断主栏时，JSON 包含 `scope_label_condition`。`active` 和 `inactive` 表示已观测到的会话活动状态，`unknown` 表示证据不可用，`rows_hidden` 表示由本工具接管的自定义子代理行上限为零。该字段报告布局前的显示条件。即使结果为 `active`，标签也需要主栏有正文和足够宽度。[作用域行为](DISPLAY_ITEMS.zh-CN.md#display-scopes)

`output` 是**给定输入与可用证据下的拟合输出**，不是实时终端录制。真实诊断的 JSON 为 `sample:false`，示例解释 `explain` 仍为 `sample:true`。宿主能力以输入的 `version` 为依据，本机安装和采集器设置独立呈现。

## 时间与历史证据

输入采集时间、诊断时间和各来源的已知观测时间分别记录。没有采集时间时，输入字段的新鲜度未知；仅有时间戳也不能证明数据仍新鲜。运行时和 Git 缓存沿用已有时效规则，终态任务证据可以描述历史。晚于指定输入时间的观测被排除，不使用较新的存储重建过去状态。

扩展历史诊断同时过滤 current／last-good，按输入时刻计算有效期，排除之后或无时间戳的值及 PR／检查等附属字段。无时间戳保持未知，不参与历史重建；实时渲染行为不变。每个组件实例的全部代理证据分别保留。诊断不执行 Git 来推测旧输入身份，无法确认关联时保持不可用。

## 已有本地观测

- 会话用量只读取既有用量缓存，严格匹配会话和缓存中记录的转录路径，不读取转录本身。旧缓存没有采集时间，因此新鲜度未知，也不能用于重建指定 `--observed-at` 时刻的历史。
- 任务和请求数据要求匹配 session、prompt 或既有无歧义别名。缺少 prompt 时绝不选择最近任务。已有任务证据不要求先采集用量。
- 运行时指标只使用已保存的绑定和请求／费用关联，诊断不执行协调；关联不完整时保持部分覆盖或不可用。
- 启用本地观测后，子代理结束证据须匹配会话、prompt 和代理身份。Native turn 还须与输入的任务开始时间相符。诊断历史输入时，检查 `--observed-at` 前已经开始的最新已保存 turn。冻结时长需要该轮执行在采集时间前已有可信的结束证据。
- 诊断为子代理 `model-with-effort` 和 `effort` 的每个任务及实例报告 `configured`、`inherited_session` 或 `unavailable`。会话回退默认开启，诊断可读取主栏最近保存的同会话且模型 ID 完全一致的观测。观测须位于输入时刻或诊断时刻之前的 15 秒内。实例设置 `effort-fallback off` 或命令带 `--input-only` 时，诊断直接使用提供的任务强度字段。[会话强度](DISPLAY_ITEMS.zh-CN.md#会话强度回退)
- 普通 Git 状态缓存匹配会话键、目录和有效期。[定时刷新快照](development/rendering.zh-CN.md#windows-main-refresh)还允许配置目录、Git 环境和查询条件相同的会话共享近期工作树观测。诊断要求提供会话 ID，遵守输入时间上限，不运行 Git，也不发起刷新。没有经核实的提交对时，提交差异缓存仍不可用。

诊断不执行网络查询、模型调用、转录扫描、后台快照、建锁、修复、缓存更新或清理。配置文件绕过管理事务锁读取；各文件是独立有效快照，不保证并发写入时跨文件全局原子一致。损坏或不可读的存储只报告问题，不修复。

## 工作树和缓存未命中

`worktree` 保留 Claude 工作树会话 `worktree.name` 的优先级；缺失时使用 `workspace.git_worktree`，显示 `Git 工作树 NAME`。诊断列出两个名称及实际采用的来源，字段缺失不会触发 Git 采集。

可在任一编辑器启用可选原因组件，也可运行：

```bash
claude-statusline config enable cache-miss-reason
```

`cache-miss-reason` 默认关闭，显示宿主判断的主会话最近一次缓存未命中的**可能原因**。已知原因本地化，未知原因码保持可读并移除控制字符。诊断还展示存在的 `last_miss_at`、`tools_added`、`tools_removed` 和可为负数的 `system_char_delta`。已诊断未命中次数为零、宿主未识别原因及字段缺失分别处理；多个原因可同时存在。

来源为[官方状态栏契约](https://code.claude.com/docs/en/statusline)，缓存原因需要 Claude Code 2.1.260+。既有 `prompt-cache` 保持官方主会话命中率：分母含全部输入 token，不含子代理流量；PR/MR 行为不变。

当前接口版本与读取范围见 [CLI 参考](reference/cli.zh-CN.md#协议与-schema-版本)，后端与编辑器资源须匹配。降级前恢复与目标旧包兼容的配置备份；仅移除一个组件不能让较新 schema 兼容旧包。诊断不自动迁移或改写配置。

另见[后端契约](development/contracts.zh-CN.md#配置与示例解释协议)、[指标定义](DISPLAY_ITEMS.zh-CN.md)、本页[报告规则](#阅读报告)及[历史实现与验收记录](development/history/deliveries/real-input-diagnostics.zh-CN.md)。

## Git 采集策略

从项目目录运行 `claude-statusline doctor` 检查当前 Git 策略。四个状态项可共用工作树观测，已提交分支差异 `branch-diff` 单独查询。上述项目中若只启用 `git-branch`，即使 `doctor` 报告完整状态查询受到过滤器策略限制，普通分支名也可能正常显示。仅凭分支名无法判断工作树有无未提交的改动。[Git 条目和标记](DISPLAY_ITEMS.zh-CN.md#git-markers)

`Git!` 及缓存中的 `git_policy.filter_blocked`／`git_policy.policy_unavailable` 表示无法安全保留过滤器语义，不表示工作区干净。`doctor` 检查当前目录的过滤器定义，不运行这些命令。详见[兼容表](development/history/deliveries/m8-m9-delivery.zh-CN.md#git-调用策略)。请在自己的 Git 工作流中明确修改配置；本产品不会改写配置，缓存诊断也不会重试 Git。

## 相关指南

外部数据源的注册、授权、刷新、诊断及分享边界见[扩展指南](EXTENSIONS.zh-CN.md)。

包操作诊断见[版本管理](PACKAGE_MANAGEMENT.zh-CN.md#包操作诊断)。

命名显示方案、用户侧项目绑定和只读任务详情，分别参见[方案管理](PROFILES.zh-CN.md)和[任务详情](TASK_DETAILS.zh-CN.md)。
