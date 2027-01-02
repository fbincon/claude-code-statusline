# CLI 参考

[English](cli.md) | **简体中文**

本页说明命令语法、选项、显示字段、配置格式及当前接口版本。操作流程见[使用指南](../USER_GUIDE.zh-CN.md)和[使用演示](../SHOWCASE.zh-CN.md)。下列值域描述当前软件包，历史交付记录保留原始版本。

无子命令的交互调用打开经审阅的[持久安装流程](../SETUP.zh-CN.md#首次入口与-npm-持久安装)，支持 `--prefix`、`--config-dir`、`--dry-run`；普通非 TTY 入口不进行变更。

## 文档导航

- [CLI 总览](#cli-总览)
- [语言设置](#语言设置)
- [安装与诊断](#安装与诊断)
  - [存储管理](#storage-management)
  - [迁移安装布局](#migrate-layout)
  - [修复偏好文件](#repair-preferences)
- [配置命令详解](#配置命令详解)
- [编辑器快捷键命令](#shortcut-commands)
- [方案与项目](#方案与项目)
- [导入、导出与复用](#导入导出与复用)
  - [受保护的导出目标](#export-destinations)
- [数据源管理](#数据源管理)
- [诊断与任务查看](#诊断与任务查看)
- [外观与显示选项](#外观与显示选项)
- [显示项与数据作用域](#显示项与数据作用域)
- [配置文件](#配置文件)
- [协议与 schema 版本](#协议与-schema-版本) · [开发测试格式](#development-test-schemas)
- [自定义配置目录与环境变量](#自定义配置目录与环境变量)
- [退出码](#退出码)

[方案与项目](../PROFILES.zh-CN.md) · [完整方案](../SCHEMES.zh-CN.md) · [草稿历史与复用](../DRAFT_HISTORY.zh-CN.md) · [输入诊断](../DIAGNOSTICS.zh-CN.md) · [版本管理](../PACKAGE_MANAGEMENT.zh-CN.md)

## CLI 总览

方括号表示可选参数，`A|B` 表示从中选择一项，`...` 表示重复；`PATH`、`ITEM`、`ID`、`LANGUAGE` 等大写名称是占位符。含空格的路径和文本需加引号，不要原样输入语法记号。

```text
claude-statusline [--language LANGUAGE] COMMAND ...
claude-statusline [--language LANGUAGE] [--prefix PATH] [--config-dir PATH] [--dry-run]
claude-statusline --help
claude-statusline --version
```

Windows PowerShell 使用 `claude-statusline.cmd`，命令参数和输出格式相同。根选项 `--language` 放在命令前。无子命令形式用于审阅持久安装；普通非 TTY 入口退出码为 2，不修改安装或配置。

### 命令索引

| 命令 | 参考 | 用途 |
| --- | --- | --- |
| `setup` | [首次设置](#首次设置与完整方案) | 按向导预览显示并审阅 Claude Code 接入 |
| `install / uninstall` | [安装与诊断](#安装与诊断) | 配置或移除 Claude Code 接入 |
| `configure` | [安装与诊断](#安装与诊断) | 在当前终端打开交互式编辑器 |
| `migrate` | [迁移安装布局](#migrate-layout) | 预演并应用布局切换，或恢复中断的布局迁移 |
| `update / rollback / recover` | [包管理与恢复](#包管理与恢复) | 包审阅、替换及恢复 |
| `storage` | [存储管理](#storage-management) | 查看占用和待恢复操作，还原普通备份或清理符合条件的条目 |
| `config show / list-items / set-items / enable / disable / order / subagents / set / apply / preset / reset` | [配置命令详解](#配置命令详解) | 用户默认显示及宿主设置 |
| `config item / instance / group / layout / alignment` | [配置命令详解](#配置命令详解) | 按类型设置、管理实例及布局 |
| `config shortcuts` | [编辑器快捷键命令](#shortcut-commands) | 检查、改绑和迁移快捷键 |
| `config profile / project` | [方案与项目](#方案与项目) | 命名显示方案及项目绑定 |
| `config import / export` | [导入导出与复用](#导入导出与复用) | 完整／选择性传输、样式及分组复用 |
| `source` | [数据源管理](#数据源管理) | 本机数据源许可、绑定及刷新 |
| `doctor / diagnose / task show / task view` | [诊断与任务查看](#诊断与任务查看) | 安装检查、输入诊断及已有任务证据 |
| `config language / --language` | [语言设置](#语言设置) | 界面与显示语言选择 |

内部 `render`、`render-subagents`、`hook`、`slash-hook`、`ui`、`runtime` 接口见[内部命令附录](../development/README.zh-CN.md#附录内部命令)。

### 配置目录与帮助

显式 `--config-dir PATH` 优先于 `CLAUDE_CONFIG_DIR`。省略该参数时，环境变量未设置、为空或全是空白字符，就使用 `~/.claude`。`--config-dir PATH` 和 `--config-dir=PATH` 均拒绝空值或纯空白值。路径中实际存在的空格应保留，传入时请加引号。

用户选定的配置目录可以是指向现有目录的符号链接或 Windows 联接点。管理命令、渲染和钩子使用解析后的同一配置根。产品内部路径仍会检查链接。使用 `CLAUDE_STATUSLINE_RUNTIME_DIR` 时，请指定本人拥有的普通目录。

按下表放置该参数。

| 命令族 | `--config-dir PATH` 的位置 |
| --- | --- |
| `config`, `source` | 紧跟命令，位于动作之前 |
| `configure` | 紧跟命令，位于目标选项之前 |
| `setup`, `install`, `uninstall`, `migrate`, `doctor`, `update`, `rollback`, `recover`, `storage`, `diagnose`, `task show/view` | 位于该命令的选项中 |

```text
claude-statusline config --config-dir "/path/to/claude config" show
claude-statusline source --config-dir "/path/to/claude config" list
claude-statusline configure --config-dir "/path/to/claude config" --user
```

`config --help` 和 `config set --help` 都会打开配置动作总览。`config shortcuts --help` 显示快捷键子命令。用 `source --help` 查看数据源及绑定维护动作。完整语法见本页对应章节。

### 操作目标、前置条件与效果

| 操作 | 目标与前置条件 |
| --- | --- |
| `config show / list-items` | 读取用户默认显示及安装归属。`config show` 可另行报告项目解析出的显示方案。 |
| `config set-items / enable / disable / order / item / instance / group / layout / alignment / set` | 编辑用户默认。显示修改不要求主栏安装归属，宿主字段要求归属；项目绑定还可能协调归属本工具的子代理接入，保留对第三方渲染器的保护。 |
| `config apply / preset / import` | 完整应用包含宿主设置并要求安装归属；受支持的 `--dry-run` 形式只预演，不保存。 |
| `configure` | 要求交互终端、有效配置及安装归属；默认编辑工作目录解析出的方案，可用 `--user`、`--profile`、`--project` 选择目标。 |
| `config import --select / --style-from / --groups` | 默认以用户配置为目标，可明确选择用户／Profile／项目；目标写入沿用已有归属与修订检查。 |
| `source` | 注册、启用、绑定、手动刷新及自动策略分别生效；显示保存／导入不能授予来源执行许可。 |
| `diagnose / task show` | 非交互报告使用明确输入或已有证据，不启动采集；缺少证据可以成功返回不可用报告。 |

不保存显示设置不等于完全没有文件系统活动：部分读取使用锁，包预演使用临时 staging／npm 缓存，已启用 JSON 源可以发布观测缓存。以各命令说明的边界为准。操作成功通常退出 0，已处理的参数／配置错误退出 2；doctor、setup 及信号另有[退出码](#退出码)。

## 语言设置

### 界面语言

兼容别名 `zh-Hant` 在所有语言参数与旧配置中映射为 `zh-TW`；读取不改写文件，显式保存／导出使用规范代码。地区选项为 `zh-TW`（台湾）和 `zh-HK`（香港）。

`config language show [--json]` 读取共享偏好；JSON 为 `{"schema_version":1,"ui_language":"en"}`，其中 `ui_language` 为所选受支持代码。`set en|zh-CN|zh-TW|zh-HK|ja|ko|es|fr|de|pt-BR|ru|id` 和 `reset` 显式保存，reset 选择英文。根选项 `--language en|zh-CN|zh-TW|zh-HK|ja|ko|es|fr|de|pt-BR|ru|id` 放在子命令前，优先用于本次调用，不修改文件；用于 `configure` 时控制初始界面语言。

帮助正文／分组、参数错误和管理输出使用所选语言。命令名称、参数值、退出码、目录 JSON 保持稳定；实际状态栏采用独立显示语言。支持的宿主上 `/statusline-config language show|set|reset` 也可本地执行。详见[语言行为与恢复](../USER_GUIDE.zh-CN.md#界面语言)。

### 状态栏语言

`config set statusline-language en|zh-CN|zh-TW|zh-HK|ja|ko|es|fr|de|pt-BR|ru|id` 保存显示语言。`config apply --statusline-language en|zh-CN|zh-TW|zh-HK|ja|ko|es|fr|de|pt-BR|ru|id` 与其他答案一起原子保存，省略时保留当前值。两个编辑器立即预览草稿语言，保存／取消控制实际输出。`config language` 及根参数 `--language` 仅控制界面。

当前显示 schema 必须包含 `statusline_language`；当前版本与读取范围见[协议与 schema 版本](#协议与-schema-版本)。读取／导入历史 v1–v5 补为英文，预设保留它，导出包含它，reset 恢复英文。旧版向导读取界面偏好，将翻译答案映射到稳定代码后一次 apply。见[用法与降级恢复](../USER_GUIDE.zh-CN.md#状态栏语言)。

## 安装与诊断

```text
claude-statusline setup [--config-dir PATH] [--dry-run]
claude-statusline install [--config-dir PATH] [--dry-run] [--expected-revision REV] [--force]
  [--subagent-renderer auto|mod|legacy]
  [--native-editor | --no-native-editor]
  [--experimental-slash-tui | --no-experimental-slash-tui]
  [--native-timing | --no-native-timing] [--live-metrics | --no-live-metrics]
  [--enable-host-plugin native|runtime|agent-rows] ...
claude-statusline uninstall [--config-dir PATH] [--dry-run] [--expected-revision REV]
claude-statusline uninstall [--config-dir PATH] --restore-statusline
  (--dry-run | --expected-revision REV)
claude-statusline configure [--config-dir PATH] [--user | --profile NAME_OR_ID | --project PATH]
```

安装 npm 软件包后，可通过 `setup` 向导预览显示并审阅 Claude Code 接入。`install` 用于直接配置接入。参见[首次设置](#首次设置与完整方案)。

| 命令 | 行为 |
| --- | --- |
| `install` | 合并归属本工具的 Claude 接入，实际修改前备份 |
| `install --dry-run` | 列出设置字段、实际变更文件、备份、计划执行的插件操作、采集选择和重启要求，保留文件原样，等到执行时再调用宿主操作 |
| `install --subagent-renderer auto\|mod\|legacy` | 保存本机安装的渲染器偏好。`auto` 优先选择可用的 AgentRow Mod，也可选择已验证的命令回调。`mod` 和 `legacy` 要求使用指定接入。 |
| `install --force` | 允许替换冲突的主栏命令或同名 skill。采用旧回调接入时也允许替换第三方子代理命令。插件身份发生冲突时需先解决归属。 |
| `install --enable-host-plugin NAME` | 明确清除指定受管插件的 Claude 禁用选择 |
| `uninstall [--dry-run]` | 移除或预览移除本工具接入，保留显示文件、偏好、状态和备份。 |
| `uninstall --restore-statusline` | 移除接入，并从已核验的强制接管备份中恢复已审阅的主栏 `statusLine`。先预演，再使用预演返回的修订值应用。 |
| `doctor` | 检查安装、偏好文件权限及实际生效的状态目录，并报告临时写入探针 |
| `configure` | 在当前终端打开 Node 终端编辑器，要求配置有效、接入归属正确、输入输出为 TTY、尺寸至少 64×18 |

本节各命令均可在命令名后使用 `--config-dir PATH`。`install` 的每组正反开关互斥。

- `--native-editor` 和 `--no-native-editor` 控制会话内 Client，需 Claude Code 2.1.287+。
- `--experimental-slash-tui` 和 `--no-experimental-slash-tui` 控制外部终端编辑器的稳定入口 `/statusline-configure`，需 2.1.258+。为兼容已有脚本，继续使用原参数名。
- `--native-timing` 和 `--no-native-timing` 显式控制原生计时元数据，需 2.1.289+。
- `--live-metrics` 同时开启高级实时采集和原生计时，需 2.1.289+。`--no-live-metrics` 同时关闭两者。同一命令中的显式计时选项优先。例如 `install --live-metrics --no-native-timing` 开启高级采集并关闭原生计时。

显式参数优先于已保存值，已保存值优先于默认值。编辑器默认启用，原生计时和高级实时采集默认关闭。不兼容或未知宿主会暂挂请求的接入，保留偏好。宿主中主动禁用的插件保持禁用。接入变化后重启 Claude Code。详见[安装](../USER_GUIDE.zh-CN.md#安装与接入)、[备份](../USER_GUIDE.zh-CN.md#备份与回滚)和[卸载](../USER_GUIDE.zh-CN.md#卸载)。

安装器会先检查已保存的外部编辑器、原生编辑器和采集偏好，再应用参数或修改接入。文件损坏或权限不符时，需单独预览修复。较新的 schema 须用能够读取该版本的程序处理。使用 `--dry-run`、显式开关或 `--force` 也会执行这些检查。参见[修复偏好文件](#repair-preferences)。

应用安装或解除接入的预演时，沿用同样的选项，并用打印的 `--expected-revision REV` 替换 `--dry-run`。命令会在锁内复核目标后再提交。审核失效时以退出码 2 结束。文件已写入但宿主操作失败时，结果会报告已完成的阶段，供后续恢复。参见[安装前预演](../USER_GUIDE.zh-CN.md#安装前预览)。

持久安装的预演会显示包版本、Node 和 CLI 路径、文件清单摘要以及已核实的登记来源。如果已存在同版本的构建冲突，`install` 会要求明确提供审核修订值。已有资源归属检查仍单独适用。

此前的接入已记录强制接管主状态栏时，解除接入可使用 `--restore-statusline`。预演会报告原备份位置，并显示待还原值或较长内容的摘录。应用时保留该参数和相同的 `--config-dir`，并提供 `--expected-revision REV`。卸载程序会复核有效接管记录、备份和当前 `statusLine`。字段已变更或原值无法核验时，操作被拒绝。无关的 Claude 设置会保留。移除软件包需要单独运行 npm。参见[卸载](../USER_GUIDE.zh-CN.md#卸载)。

<a id="plugin-enablement"></a>

### 插件启用设置

安装器会分别记录在 Claude 中主动禁用插件的选择、产品偏好和兼容性暂挂状态。普通重装、升级或解除接入都会保留禁用选择。注册状态、源与缓存匹配情况、实际会话证据需要分别核对。

执行 `install --enable-host-plugin native`、`install --enable-host-plugin runtime` 或 `install --enable-host-plugin agent-rows`，可清除对应的禁用选择。需要选择多个插件时，重复使用该选项并指定不同名称。安装器仍然根据产品偏好和宿主支持情况决定是否请求启用插件。已获许可的数据源自动刷新也可能需要 Runtime 插件。仍在 Claude 注册表中的插件也可在宿主中明确启用。

Claude Code 分步重新注册插件和恢复禁用状态。如果操作在两步之间中断，请针对同一配置目录先运行 `claude-statusline recover --dry-run`，再用 `claude-statusline recover` 完成恢复，然后重试安装。恢复禁用期间，当前后端会阻止受影响的 Runtime 观测与自动刷新、Native 会话证据或 Agent Rows 输出。历史软件包仍按其原有行为处理回调。

### 首次设置与完整方案

`setup` 提供检查、候选预览以及明确的显示保存和接入操作。`--dry-run` 为只读且无需 TTY，普通非 TTY 调用退出码为 2。首次接入时，向导从 `featured` 图标开始，保存前可试用其他风格。[设置向导](../SETUP.zh-CN.md)

八套完整方案定义布局及全局外观。原六种预设保留原有全局外观行为。[方案文件与分享](../SCHEMES.zh-CN.md)

### slash 命令支持范围

单独传入 `help`、`-h` 或 `--help` 可以查看用法。`/statusline-config` 和 `/statusline-configure` 的本地 Hook，以及已注册的 `/statusline-configure-native` 和 `/statusline-task` 都会直接返回帮助，不打开面板或修改配置。例如，`/statusline-config help` 列出可用操作。只有 `/statusline-config` 接受配置操作。

`/statusline-config` 参数解析委托给共享配置解析器，支持以下十九项顶层动作：

| 动作 | 范围 |
| --- | --- |
| `show`、`list-items`、`set-items`、`enable`、`disable`、`order` | 查看或修改用户默认主栏条目 |
| `subagents` | `list-items`、`set-items`、`enable`、`disable`、`order` |
| `set`、`apply`、`item` | 显示／宿主选项、一次组合保存或指定范围条目选项 |
| `instance`、`group`、`alignment`、`layout` | 明确的组合操作，包括受支持的结构 dry-run／审阅参数 |
| `preset`、`import`、`export` | 应用或传输配置，支持与对应终端动作相同的参数 |
| `language`、`reset` | 界面语言偏好或用户默认配置重置 |

Claude Code 2.1.258+ 且 hooks 启用时本地执行；旧版、未知版本或 hook 被禁用时，通过 skill 使用模型回合。无参数问答向导始终使用模型回合。传入单个动作的字面参数；shell 操作符和任意终端命令不是受支持的执行接口。前置 `--config-dir` 是终端选项，不是 slash 动作。

请用终端 CLI 或编辑器管理 `config profile`、`config project` 和 [`config shortcuts`](#shortcut-commands)。输入 `/statusline-config shortcuts reset` 等 slash 请求会收到操作指引，已有快捷键保持不变。普通 slash 显示修改和向导修改用户默认配置，项目绑定仍可能选择命名方案。详见[入口选择](../USER_GUIDE.zh-CN.md#选择配置入口)。

### 包管理与恢复

```text
claude-statusline update [--version EXACT | --channel latest|beta] [--check | --dry-run]
  [--prefix PATH] [--config-dir PATH] [--replace-build] [--yes] [--json]
claude-statusline rollback [--version EXACT] [--check | --dry-run]
  [--prefix PATH] [--config-dir PATH] [--replace-build] [--yes] [--json]
claude-statusline recover [--config-dir PATH] [--dry-run]
claude-statusline recover --package [--version EXACT] [--prefix PATH] [--config-dir PATH]
  [--dry-run] [--yes] [--json]
claude-statusline recover --restore-config BACKUP_ID [--prefix PATH] [--config-dir PATH]
  [--dry-run] [--yes] [--json]
claude-statusline recover --repair-preference KIND [--config-dir PATH] --dry-run
claude-statusline recover --repair-preference KIND [--config-dir PATH] --expected-revision REV --yes
```

| 形式 | 用途及限制 |
| --- | --- |
| `update` | 默认沿用记录的渠道或 `latest`；指定精确版本不能降级。`--check` 仅审阅元数据，`--dry-run` 还暂存并验证软件包。 |
| `rollback` | 省略版本时选择该前缀和配置目录的上一成功产物。可审阅更旧的版本，或同版本已记录的上一构建。`--check` 只审阅元数据，`--dry-run` 会暂存并验证软件包。 |
| `recover` | 恢复未完成的文件／插件事务，不接受包、版本或 JSON 选项；先预演再应用。 |
| `recover --package` | 审阅并继续保留的包事务，检查实际安装产物及执行器存活状态。 |
| `recover --restore-config` | 单独还原所选包备份的显示／Profile 配置；`BACKUP_ID` 使用实际返回的 `pkg-` 加 UUID 标识符。拒绝 `--version`，来源执行许可保持当前值。 |
| `recover --repair-preference` | 预览并修复一份偏好。应用修复时须提供预览给出的修订值及 `--yes`。参见[修复偏好文件](#repair-preferences)。 |

包管理的 `--json` 要求同时使用 `--check` 或 `--dry-run`。非交互包替换要求精确 `--version`、明确的 `--prefix` 和 `--yes`。审阅报告 `replace_build: true` 时，还须加上 `--replace-build`，明确确认替换不同或存在身份冲突的构建。配置还原须提供 `--prefix`、`--yes` 和备份 ID。交互写入展示审阅并要求确认，除非已传入 `--yes`。`--prefix` 独立于 `--config-dir`，用于选择持久 npm 安装。

包审阅用 `installation` 展示安装证据，用 `target_build` 展示目标构建证据，计划更新接入时用 `changes` 展示暂存审核结果。只有确认构建一致后才会返回 `unchanged: true`。同版本目标在仅检查元数据时仍可能为 `unverified`。参见[构建比对与共享前缀](../PACKAGE_MANAGEMENT.zh-CN.md#检查与审核)。

<!-- docs-example: cli-recover -->
```text
claude-statusline recover --dry-run
```

这一普通恢复预演报告保留的事务或“无未完成事务”，不应用恢复。包检查可能访问 registry／网络及普通 npm 缓存；预演不修改目标安装／配置。[完整审阅与恢复流程](../PACKAGE_MANAGEMENT.zh-CN.md)。

<a id="storage-management"></a>

### 存储管理

```text
claude-statusline storage [--config-dir PATH] [--prefix PATH] [--offset N | --id ID] [--json]
claude-statusline storage restore BACKUP_ID [--config-dir PATH] --dry-run [--json]
claude-statusline storage restore BACKUP_ID [--config-dir PATH] --apply --expected-revision REV [--json]
claude-statusline storage cleanup ID [--config-dir PATH] [--prefix PATH] --dry-run [--json]
claude-statusline storage cleanup ID [--config-dir PATH] [--prefix PATH] --apply --expected-revision REV [--json]
```

请使用清单返回的条目 ID，其中可能含有 `legacy:` 或 `current:` 等布局前缀。ID 用于选择指定 Claude 目录内的记录。默认偏移量为零，每页最多 16 条。`--id ID` 最多返回一条匹配记录，并同时保留全部容量汇总和恢复信息。预演与应用包记录清理时，传入相同的 `--prefix PATH`。普通备份还原和缓存清理可仅指定 Claude 目录。

还原普通备份时，先选择 `restorable: true` 的条目，用其 `id` 替换 `BACKUP_ID`，再用还原预演的 `revision` 替换 `STORAGE_REVISION`。

<!-- docs-example: cli-storage-restore -->
```text
claude-statusline storage --json
claude-statusline storage restore BACKUP_ID --dry-run --json
claude-statusline storage restore BACKUP_ID --apply --expected-revision STORAGE_REVISION --json
```

清理时，先用 `storage cleanup ID --dry-run` 预演并检查 `removable`，再用所选条目的修订值和 `--apply --expected-revision REV` 应用。清单顶层的修订值描述整体快照。审阅过期或条目受保护时拒绝操作。盘点与预演保留已保存的数据。

| JSON 形式 | 结果 |
| --- | --- |
| 清单 | `version`、`config_dir`、`prefix`、`revision`、`offset`、`total`、`total_bytes`、`reclaimable_bytes`、`incomplete`、`recovery` 和 `rows`。容量为已知逻辑字节数，`incomplete` 表示有数据无法计入或未完成核验。只有核实指定条目不存在时，才可能返回 `absent_id`。 |
| 清单条目或清理预演 | `id`、`revision`、`kind`、`name`、`owner`、`path`、`bytes`、`created_at`、`references`、`reasons`、`removable` 和 `restorable`。大小或时间不可用时为 `null`。 |
| 还原预演 | `version`、`id`、`revision`、`config_dir`、`legacy`、`preserved_count`、`files` 和 `warnings`。文件条目包含目标、职责、备份状态、拟议动作、当前与拟议状态的指纹，以及待合并字段。 |
| 已应用还原或清理 | `version`、`id`、`action`、`changed` 和 `backup_dir`。还原发生实际变更时返回新备份路径。 |

使用 `--json` 时，已处理的错误以退出码 2 结束，返回包含 `code`、`message` 和 `localization` 的 `error`。

清单分批核验大量备份。预计可释放容量仅包含已核实可删除的项目。遇到 `review_required` 时，运行 `storage --id ID --json` 对该条目做完整核验，然后按新的单项修订操作。

未收到清理结果时，请用原配置目录与前缀执行 `storage --id ID --json`。结果完整且无匹配条目，或无匹配行且 `absent_id` 与选中 ID 完全相同时，可确认该项已不在清单中。还原结果未确认时，重新执行同一还原预演，并将返回的文件指纹 `current` 与原预演的 `proposed` 比较。结果不完整时，先进一步核对再决定是否提交写入。

`recovery` 条目说明操作、原因及独立恢复预演的参数。包操作留下的显示和 Profile 快照使用 `recover --restore-config`。保护规则和编辑器流程见[备份与空间](../PACKAGE_MANAGEMENT.zh-CN.md#backups-and-storage)。

<a id="migrate-layout"></a>

### 迁移安装布局

```text
claude-statusline migrate [--config-dir PATH] [--to current|legacy] [--runtime-dir TARGET]
  [--dry-run | --apply | --expected-revision REV --yes] [--json]
claude-statusline migrate (--resume | --rollback) [--config-dir PATH]
  [--dry-run | --apply | --expected-revision REV --yes] [--json]
```

默认只预演迁移到 `current`，即 `claude-statusline/` 下的布局。`--to legacy` 使用当前数据准备旧路径。`--apply` 在终端展示审阅后请求确认。脚本应用某次预演时，沿用本次操作选项，并显式传入 `--config-dir PATH --expected-revision REV --yes`，即使使用默认目录也要明确提供路径。

<!-- docs-example: cli-migrate-layout -->
```text
claude-statusline migrate --dry-run --json
```

`--json` 为预演或明确确认修订值的执行输出机器可读结果。审阅成功时返回 `schema_version: 1`、`from`、`to`、`entries`、`conflicts` 和 `expected_revision`。预演受阻或选定内容已变化时，程序返回 `error` 与 `conflicts`，退出码为 2。迁移中断后还可能返回 `recovery` 命令和阶段。

用 `--resume` 继续中断的迁移，或用 `--rollback` 还原迁移前经核验的状态。请重新预演所选操作。迁移涉及插件时，使用实际绑定到该 Claude 目录的安装来核实现有接入。

命令默认保留现有外置运行目录。将 `CLAUDE_STATUSLINE_RUNTIME_DIR` 指向当前外置根，并传入 `--runtime-dir TARGET` 来审阅搬迁。目标父目录须已存在，目标须为空或尚未创建，并与源目录和 Claude 配置目录相互独立。

搬迁成功后，将后续启动的环境变量指向目标目录。源目录保留原始数据和共享锁。即使搬迁到另一个卷，也请保持源目录挂载并可读写，以便使用锁。源目录无法核验时，程序会暂停运行数据写入。参见[迁移操作步骤](../USER_GUIDE.zh-CN.md#migrate-installation-layout)。

<a id="repair-preferences"></a>

### 修复偏好文件

根据诊断给出的文件路径选择 `KIND`。

| `KIND` | 可修复问题 |
| --- | --- |
| `external-editor` | 内容损坏或权限不符 |
| `native-editor` | 内容损坏或权限不符 |
| `collection` | 内容损坏或权限不符 |
| `ui-language` | 受支持的偏好文件权限不符 |
| `shortcuts` | 受支持的偏好文件权限不符 |

请使用当前布局的文件路径。参见[配置文件](#配置文件)。

以下命令预览原生编辑器偏好的修复。使用自定义配置目录时，请加上 `--config-dir PATH`。

<!-- docs-example: cli-repair-preference -->
```text
claude-statusline recover --repair-preference native-editor --dry-run
```

请核对目标路径、拟写入的内容或权限变更以及备份位置。修复内容损坏的文件会将该文件内的所有选项设为关闭。仅修复权限时，在 Linux 和 macOS 上将权限设为 `0600` 并保留原始字节。Windows 使用继承的 ACL。

界面语言内容损坏时，使用 `config language set LANGUAGE` 或 `config language reset`。快捷键内容损坏时，可用 `config shortcuts reset` 重置整套映射，也可审阅后使用 `config shortcuts import PATH --overwrite`。

接受预览后，执行输出中带 `--expected-revision REV --yes` 的命令。写入前会复核目标、内容和权限，再备份并替换文件。如有变化，请重新预览。新版 schema、不安全的文件或未完成的文件事务会阻止修复。较新的 schema 要用兼容版本处理，未完成的事务可先用普通 `recover --dry-run` 审阅。

修复只处理所选偏好文件。要将修复后的编辑器或采集选项应用到 Claude，请针对同一配置目录运行 `install`。参见[安装故障排查](../USER_GUIDE.zh-CN.md#repair-installation-preferences)。

## 配置命令详解

[slash 命令支持范围](#slash-命令支持范围)列出的操作可在 Claude Code 中使用 `/statusline-config`。请用终端 CLI 或编辑器管理方案、项目和快捷键。以下示例关闭颜色。

```bash
claude-statusline config set colors off
```

等价于：

```text
/statusline-config set colors off
```

### `config show`

显示**用户默认显示**、Claude Code 宿主设置、配置路径、当前可执行文件是否拥有 `statusLine.command`，以及子代理行偏好和接入状态。文本输出还会显示当前工作目录解析出的已保存显示方案。目标摘要标明匹配的项目根、方案名称或回退原因，并说明共用宿主字段和显示修改的生效时间。

```text
claude-statusline config show [--target-summary] [--project PATH] [--json]
```

以下为英文界面中配置了五个显示项时的用户默认字段。

```text
Scope: user
Config: /home/user/.claude/claude-statusline.json
Installed: yes
Items: model-with-effort, current-dir, git, context-remaining, task-timer
Colors: on
Palette: default
Theme: classic
Powerline separator: ascii
Directory style: home
Separator style: classic
Scope labels: when-subagents
Statusline language: en
Subagent items: status-elapsed, name, model-with-effort, context-remaining, task
Custom subagent rows: on
Subagent statusline: owned
Padding: 0
Refresh interval: 1
Hide Vim mode indicator: no
```

“有效配置”不等于“磁盘上一定存在显示配置文件”：如果 `claude-statusline.json` 尚未创建，`show` 会展示内建默认值。

脚本或自动化应使用 JSON 输出：

```bash
claude-statusline config show --json
```

JSON 顶层的 `installed` 表示当前调用的后端是否拥有主栏的 `statusLine.command`。`subagent_statusline` 下的 `enabled` 是显示偏好，`installed` 和 `state` 描述子代理行的接入状态。`owned`、`absent`、`foreign` 和 `unsupported` 表示旧命令的归属或宿主可用性。`standby` 表示迁移期间仍由旧命令绘制。对于 Mod，`mod-pending` 表示等待会话，`mod-loaded` 表示会话已加载，`mod-verified` 表示已验证一批行。如果无法读取会话证据，`state` 为 `mod-unverified`，`doctor` 将报告错误。诊断还会说明宿主限制，并对当前宿主和安装分别列出最近一次会话加载与最近一次会话首批行验证的时间。

使用 `--target-summary` 或 `--project PATH` 时，JSON 快照附带 `target_summary` 和 `review_revision`。顶层显示字段对应用户默认，宿主字段在该配置目录内共用。`target_summary.project` 描述指定项目或当前工作目录解析出的已保存显示方案。根据快照做出选择后，可在提交时传入该修订值。参见[审阅并保存选择](#config-target-review)。

### `config list-items`

列出全部支持的显示项及当前启用状态：

```bash
claude-statusline config list-items
```

输出中的 `[x]` 表示已启用，`[ ]` 表示已禁用。列表按固定目录顺序显示，不代表当前渲染顺序；当前渲染顺序请看 `config show` 的 `Items`。

机器可读形式：

```bash
claude-statusline config list-items --json
```

每个 JSON 条目包含：

- `id`：传给其他命令的稳定标识符。
- `description`：显示项说明。
- `default_enabled`：主栏十个默认指标为 `true`，其他目录类型为 `false`，需主动选择。
- `enabled`：该类型是否至少有一个已启用实例。
- `position`：该类型恰有一个启用实例时，返回从 0 开始的位置；否则为 `null`。

共享目录还返回 `scope`、`label`、`group`、`sources`、`examples`、`default_position`、`minimum_version`、`minimum_version_status`、`format_options`、`excludes`、`unavailable_reasons`。版本元数据表示能力门槛，不代表数据已到达。子代理目录有 15 个指标及文本、留白两种类型，默认启用五个指标。

### `config set-items [ITEM...]`

一次性替换整个启用集合，同时把参数顺序保存为显示顺序：

```bash
claude-statusline config set-items model-with-effort current-dir git task-timer
```

执行后，未列出的所有条目都会被禁用。它适合从头定义一条精简状态栏。

对于按类型配置的显示，不传条目会清空主栏选择。

```bash
claude-statusline config set-items
```

接入、hooks 和子 Agent 选择均保留。需要清空子 Agent 选择时，使用 `config subagents set-items`。可用 `enable` 或新的 `set-items` 恢复主栏选择。

未知条目和重复条目都会被拒绝，且不会写入文件：

```bash
# 错误：clock 不是受支持的条目
claude-statusline config set-items model-with-effort clock

# 错误：git 重复出现
claude-statusline config set-items git git
```

### `config enable ITEM...`

启用一个或多个条目：

```bash
claude-statusline config enable tokens task-timer
```

简单自动布局按参数顺序将此前禁用的条目移到末尾。显式主栏布局原地启用已有条目。原本已启用的条目保持唯一和原有位置。

### `config disable ITEM...`

禁用一个或多个条目，其余条目的相对顺序保持不变：

```bash
claude-statusline config disable spend-limit tokens
```

禁用本来就未启用的合法条目是幂等操作，不会影响其他条目。

### `config order [ITEM...]`

只改变顺序，不改变启用集合：

<!-- docs-example: cli-order -->
```text
claude-statusline config set-items model-with-effort current-dir git task-timer
claude-statusline config order git current-dir model-with-effort task-timer
```

参数必须恰好包含当前已启用的每一个条目，并且每个条目只出现一次。少一个、多一个、加入尚未启用的条目或重复条目都会失败。

显式主栏排序时，换行跟随原行首实例或分组。`set-items` 和 `apply --items` 调整主栏启用项时也遵循此规则。[显式换行与脚本兼容性](../COMPOSITION.zh-CN.md#explicit-row-boundaries)

推荐先查看当前集合，再排序：

```bash
claude-statusline config set-items model-with-effort current-dir git context-remaining task-timer
claude-statusline config show
claude-statusline config order model-with-effort git current-dir context-remaining task-timer
```

如果当前启用集合为空，空参数的 `config order` 才是合法排序：

```bash
claude-statusline config order
```

### `config subagents ...`

子 Agent 行有一套独立的条目命令，语义与主栏的 `list-items`、`set-items`、`enable`、`disable`、`order` 相同：

```bash
claude-statusline config subagents list-items --json
claude-statusline config subagents set-items status-elapsed name model-with-effort context-remaining task
claude-statusline config subagents enable tokens current-dir
claude-statusline config subagents disable task
claude-statusline config subagents order status-elapsed name model-with-effort context-remaining tokens current-dir
```

子代理无启用实例时，`render-subagents` 仍为每个有效 task ID 输出合法 NDJSON，但 `content` 为空，Claude Code 因而隐藏相应自定义行。

`status-elapsed`、`status`、`elapsed` 可以同时显示。执行 `config subagents set-items status-elapsed status elapsed` 可按此顺序配置三项。

### 实例管理

`config instance main|subagent` 提供 `list [--json]`、`add TYPE_ID [--after ID] [--text TEXT]`、`copy ID`、`remove ID`、`enable ID`、`disable ID`、`move ID --before|--after ANCHOR` 和 `set ID OPTION VALUE`。新增与复制返回新 ID。`config layout --by-instance explicit ROW...` 以逗号分隔的实例 ID 指定行，包含全部已配置实例（含禁用项），顺序必须一致。

子代理 `model-with-effort` 和 `effort` 实例默认为 `effort-fallback session`。用下面的命令关闭默认 `model-with-effort` 实例的回退。

```text
claude-statusline config instance subagent set model-with-effort effort-fallback off
```

用 `config instance subagent list` 查询独立 `effort` 或复制实例的 ID。按实例设置 `off` 关闭回退，设置 `session` 可重新启用。[强度来源及有效期](../DISPLAY_ITEMS.zh-CN.md#会话强度回退)

用实例 ID 指定某个副本、文本或留白实例。按类型操作的 `item`、`enable` 和 `disable` 会拒绝存在多个匹配实例的类型。旧批量选择、排序及布局操作会拒绝重复类型、文本和留白。类型目录 JSON 包含 `instance_ids`、`enabled_instance_ids` 和 `instance_only`。完整示例见[组件与布局](../COMPOSITION.zh-CN.md)。

在显式布局或组件组合中切换唯一指标时，保留其位置及留白左右关系。简单自动布局的旧类型选择仍保留启用时追加到末尾的行为；使用 `config instance ... enable|disable` 可始终保留位置。

### 分组操作

`config group main|subagent list|create|set|copy|move|ungroup` 管理连续实例分组。创建要求 `ID --members ID,ID --primary ID`，可选 `--linked on|off` 与 `--powerline on|off`。移动要求 `--before ID` 或 `--after ID` 二选一。[示例与约束](../COMPOSITION.zh-CN.md#组件分组)。

```text
claude-statusline config group main|subagent list [--json]
claude-statusline config group main|subagent create ID --members ID,ID --primary ID
  [--linked on|off] [--powerline on|off]
claude-statusline config group main|subagent set ID members|primary|linked|powerline VALUE
claude-statusline config group main|subagent copy ID
claude-statusline config group main|subagent move ID (--before ID | --after ID)
claude-statusline config group main|subagent ungroup ID
```

`members` 使用逗号分隔实例 ID，`primary` 使用一个成员 ID，`linked`／`powerline` 使用 `on|off`。组成员必须连续。修改面向用户默认，受支持的结构审阅参数见对齐说明。

<a id="explicit-layout-command"></a>

### `config layout auto|explicit [ROW...]`

若只列出启用项，命令会优先沿用能满足指定分行的旧行首，包括禁用的实例。需要精确指定禁用项的归属时，使用 `--by-instance` 列出全部实例 ID。

自动模式沿用折行。保存的显式行按配置顺序包含全部实例 ID，包括禁用实例。输入也可仅按当前顺序列出全部启用实例，兼容路径按指定的行首分行，并保留禁用实例在原有顺序中的位置。指定组内第一个启用成员为行首时，在整组之前换行。要求拆分组时拒绝操作。下例选择三个类型后使用兼容输入。存在启用实例时，省略行参数会创建包含全部配置实例的单行。

<!-- docs-example: cli-layout -->
```text
claude-statusline config set-items model current-dir context-used
claude-statusline config layout explicit model,current-dir context-used
claude-statusline config layout auto
```

显式行按逐项宽度限制和优先级适配内容，不增加续行。使用本命令明确修改换行位置。移动实例或分组时，已有换行跟随原行首实例或分组。[组件组合规则](../COMPOSITION.zh-CN.md#explicit-row-boundaries) · [Powerline 宽度适配](../APPEARANCE.zh-CN.md#色块控制与跨行配色)

### 主行对应列对齐

使用 `config alignment list`、`config alignment set ID --columns 'instance:A,instance:B;group:C,group:D'` 和 `config alignment remove ID` 管理稳定引用。逗号连接同列成员，分号分隔列。实例／分组／布局结构命令默认拒绝未经接受的对齐修复。先使用 `--dry-run` 审阅有效候选，再携带其 `--expected-revision` 和准确的逗号分隔 `--accept-alignments` ID 重复操作。候选无效、修订变化或接受列表不匹配时，保留已保存配置。[示例](../COMPOSITION.zh-CN.md#显式主行的对应列对齐) · [编辑器审阅与取消](../DRAFT_HISTORY.zh-CN.md#结构调整与对齐)。

### `config set OPTION VALUE`

只修改一个显示选项或 Claude Code 宿主选项：

```bash
claude-statusline config set colors off
claude-statusline config set palette ansi
claude-statusline config set directory-style project-relative
claude-statusline config set separator-style compact
claude-statusline config set padding 2
claude-statusline config set refresh-interval 5
claude-statusline config set hide-vim-mode-indicator on
claude-statusline config set subagent-statusline off
claude-statusline config set scope-labels when-subagents
claude-statusline config set statusline-language zh-CN
```

显示选项可以在安装 statusline 之前预先配置。宿主选项 `padding`、`refresh-interval` 和 `hide-vim-mode-indicator` 会修改 `settings.json/statusLine`，因此只在当前 statusline 已由这个 `claude-statusline` 可执行文件接管时允许修改。否则命令会拒绝写入，避免误改其他 statusline。

`subagent-statusline` 保存该显示配置是否启用自定义行。关闭时由宿主或其他渲染器绘制。已绑定项目的方案仍可为该项目启用自定义行。如果安装时所有配置都关闭了自定义行，首次启用后请运行 `install` 配置 Mod。在已验证支持旧回调的宿主上，`auto` 在此期间可以先使用命令回调。用 `install --subagent-renderer` 选择本机安装的接入方式。

所有 `set` 的合法值见[显示与宿主选项](#显示与宿主选项)。

<a id="config-item-mainsubagent-id-option-value"></a>

### `config item main|subagent TYPE_ID OPTION VALUE`

传入所选作用域的显示项类型 ID。已知类型若尚无实例，命令会创建一个未启用的实例。同一类型有多个实例时，先运行 `config instance main|subagent list` 查找要操作的实例，再用 `config instance main|subagent set ID OPTION VALUE` 修改。

```text
claude-statusline config item main model label Model
claude-statusline config item main model priority 100
claude-statusline config item main current-dir max-width 32
claude-statusline config item subagent task max-width none
```

`label`、`icon` 接受不含控制字符的最多 256 码点文本，`inherit` 清除覆盖，空字符串隐藏标签或图标。`priority` 为 0–100，默认 50；`max-width` 为 2–10000 或 `none`。七种格式键仅对兼容组件类型接受取值或 `inherit`；详见[逐项选项表](#逐项实例选项)。宽度按终端列计算，包括 CJK 与组合字符。

`foreground`／`background` 接受 `inherit`、`default`、`ansi:0`–`ansi:255` 或加引号的 `#RRGGBB`。`visibility` 接受 `always` 及该作用域项目支持的规则；`visibility-threshold` 为 0–100 整数，默认 70，仅对用量规则生效。条件按原始已用比例判定，独立于告警颜色。详见[适用规则与颜色优先级](../APPEARANCE.zh-CN.md)。

### `config apply`

一次提交完整的显示配置和宿主配置。无参数向导在收集完全部答案后使用该命令；也可以用于脚本化部署：

Linux / macOS（Bash）：

```bash
claude-statusline config apply \
  --items model-with-effort current-dir git context-remaining task-timer \
  --subagent-items status-elapsed name model-with-effort context-remaining task \
  --subagent-statusline on \
  --scope-labels when-subagents \
  --statusline-language en \
  --colors on \
  --palette default \
  --directory-style home \
  --separator-style classic \
  --padding 0 \
  --refresh-interval 1 \
  --hide-vim-mode-indicator off
```

Windows PowerShell：

```powershell
claude-statusline.cmd config apply `
  --items model-with-effort current-dir git context-remaining task-timer `
  --subagent-items status-elapsed name model-with-effort context-remaining task `
  --subagent-statusline on `
  --scope-labels when-subagents `
  --statusline-language en `
  --colors on `
  --palette default `
  --directory-style home `
  --separator-style classic `
  --padding 0 `
  --refresh-interval 1 `
  --hide-vim-mode-indicator off
```

`--items` 以及颜色、调色板、目录、分隔符和三个宿主设置参数均为必填。`--subagent-items`、`--subagent-statusline`、`--scope-labels` 可选，省略时保留当前值；TUI 和配置向导会提交全部字段。`--items` 与 `--subagent-items` 的条目列表都可为空。命令会先完整验证所有值，再在同一个锁和同一份备份下更新 `claude-statusline.json` 与 `settings.json`；任一后续写入失败时会尝试事务回滚。

因为 `apply` 包含宿主设置，所以必须先运行 `claude-statusline install`。

<a id="config-target-review"></a>

分步选择后提交时，先读取目标摘要，再将其中的 `review_revision` 传给 `--expected-revision REV`。如果使用 `--project PATH`，读取与应用时须指定同一路径。省略时，请在同一工作目录运行两条命令，并始终使用同一 Claude 配置目录。应用时在配置锁内复核配置、项目解析结果和绑定。遇到冲突时，先把新的快照与原选项一起审阅，再决定是否提交。显示修改始终写入用户默认。已绑定命名方案的项目继续使用该方案。

将 `/absolute/project` 换成已有项目目录，用第一条命令返回的值替换 `REVIEW_REVISION`。此例将用户默认主栏设为一个显示项，关闭颜色，并显示目录末级名称。

<!-- docs-example: cli-config-target-review -->
```text
claude-statusline config show --target-summary --project /absolute/project --json
claude-statusline config apply --project /absolute/project --expected-revision REVIEW_REVISION --items model-with-effort --colors off --palette default --directory-style basename --separator-style classic --padding 0 --refresh-interval 1 --hide-vim-mode-indicator off
```

### `config preset NAME [--dry-run]`

六种原有预设名为 `minimal`、`developer`、`monitoring`、`multi-agent`、`left-right`、`repeated-metrics`。它们会替换当前显示条目、布局、子代理默认条目和逐项覆盖，使用模型简称和紧凑数字，并按用途优先保留关键信息。颜色、调色板、主题、Powerline 字形、目录及分隔符、作用域标签、宿主设置和子代理启用状态继续沿用。`multi-agent` 隐藏已完成的子代理行，自定义子代理最多六行，任务标签宽度上限为 48 格。

```text
claude-statusline config preset developer --dry-run
claude-statusline config preset developer
```

同一命令也接受八套[完整方案](../SCHEMES.zh-CN.md)，它们还会设置全局外观。所有选择均保留输出语言及独立的采集／来源授权。

`--dry-run` 校验并输出草稿，不保存。实际应用包含宿主设置，需要当前 CLI 拥有安装接入。

### `config reset`

恢复本工具的默认显示和宿主设置：

```bash
claude-statusline config reset
```

它会：

- 删除 `claude-statusline.json`，让渲染器使用内置默认显示配置，包括 `legacy` 图标。
- 如果本工具当前已安装，恢复 `padding=0`、`refreshInterval=1` 和 `hideVimModeIndicator=false`。值为默认值的可省略字段会从 `settings.json` 中移除。
- 保留 `statusLine.command`、所有本工具 hooks、personal skill、运行状态和缓存。

`reset` 也能处理损坏的 `claude-statusline.json`，因此它是配置文件 JSON 无法解析时最直接的恢复方法。

`reset` 仅修改用户默认显示及适用的宿主字段，保留 Profile 库、项目绑定和独立来源许可。因此，绑定项目在重置后仍可能渲染命名方案；可用 `config project resolve PATH --json` 核对。

<a id="shortcut-commands"></a>

## 编辑器快捷键命令

`config shortcuts` 操作所选 Claude 配置目录中的快捷键偏好。它可在未接入状态栏的终端使用，保留显示配置和 Profile。要选择目录，请把 `--config-dir PATH` 放在 `config` 与 `shortcuts` 之间。参见[文件格式](#editor-shortcut-preferences)与[界面改键步骤](../EDITORS.zh-CN.md#customize-keyboard-shortcuts)。

<!-- docs-example: cli-shortcuts-syntax -->
```text
claude-statusline config shortcuts show [ACTION] [--json]
claude-statusline config shortcuts check [PATH] [--json]
claude-statusline config shortcuts set ACTION KEY [--scope shared|terminal|native] [--dry-run] [--expected-revision REV] [--json]
claude-statusline config shortcuts reset [ACTION] [--scope shared|terminal|native] [--preset] [--dry-run] [--expected-revision REV] [--json]
claude-statusline config shortcuts import PATH [--overwrite] [--dry-run] [--expected-revision REV] [--source-revision REV] [--json]
claude-statusline config shortcuts export PATH [--overwrite] [--json]
```

| 子命令 | 操作 |
| --- | --- |
| `show [ACTION]` | 列出动作 ID 和生效键。指定 `save` 等动作 ID 时，按编辑器和页面显示该动作的按键。 |
| `check [PATH]` | 省略路径时检查当前已保存的偏好。提供路径时，按导入要求检查独立文件。 |
| `set ACTION KEY` | 添加或替换绑定。默认使用共享范围 `shared`。外部编辑器用 `terminal`，会话内 Client 用 `native`。 |
| `reset [ACTION]` | 移除匹配的改绑。仅指定动作时清除该动作在所有范围的改绑。仅指定范围时清除整个范围。同时指定两者时移除对应改绑，使它重新继承。两者均省略时恢复全部预设。 |
| `reset ACTION --scope SCOPE --preset` | 即使存在共享改绑，也强制使用该端的预设。需要指定动作以及 `terminal` 或 `native` 范围。 |
| `import PATH` | 替换整套快捷键映射。若会改变现有文件，提交时需要 `--overwrite`。 |
| `export PATH` | 读取无警告时，将已保存的改绑导出为独立偏好文件。覆盖已有导出文件需要 `--overwrite`。 |

字母及命名按键的写法不区分大小写。命令会校验受影响编辑器及页面中的按键。含空格或 shell 特殊字符的键名与路径需加引号。

### 校验与预览

`set`、`reset` 和 `import` 的 `--dry-run` 会校验整套候选并保留原文件。文本预览会显示按键变更和目标修订。JSON 输出包含拟写入的 `schema_version`、`bindings`、`dry_run: true`、`changed`、`requires_overwrite` 和 `expected_revision`。该修订值是目标文件原始字节的 SHA-256 小写十六进制编码，文件不存在时为 JSON `null`。提交时用 `--expected-revision REV` 带上该值，文件不存在时在命令行填写 `absent`。`show --json` 也会在 `revision` 字段给出当前修订。成功写入会同时报告写入后的 `revision` 和写入前的 `expected_revision`。

将示例目录换成一个已存在、尚无快捷键偏好文件的测试配置目录。完成最后一步后，外部终端用 `Z` 保存，Client 使用预设 `S`。

<!-- docs-example: cli-shortcuts-edit -->
```text
claude-statusline config --config-dir "/path/to/shortcut config" shortcuts show save --json
claude-statusline config --config-dir "/path/to/shortcut config" shortcuts check --json
claude-statusline config --config-dir "/path/to/shortcut config" shortcuts set save z --dry-run --expected-revision absent --json
claude-statusline config --config-dir "/path/to/shortcut config" shortcuts set save z --expected-revision absent --json
claude-statusline config --config-dir "/path/to/shortcut config" shortcuts reset save --scope native --preset --json
claude-statusline config --config-dir "/path/to/shortcut config" shortcuts show save --json
```

### 导出与审阅导入

传输时使用独立的 UTF-8 JSON 文件。导入和 `check PATH` 校验受支持的快捷键 schema，文件上限为 16 KiB。无效映射、重复字段及按键冲突会被拒绝，校验时不会清理旧映射。导入保护所选配置目录内的当前快捷键文件和 `backups` 目录。快捷键导出遵循[统一的导出目标检查](#export-destinations)，之后导入其他配置目录的文件也适用。

从上例导出，再导入另一个已有不同改绑的测试配置目录。请选择尚不存在的导出文件名。执行最后一行前，将 `TARGET_REV` 换成预览输出的 `expected_revision`，将 `SOURCE_REV` 换成 `source_revision`。目标文件不存在时填 `absent`。源修订是导入文件原始字节的 SHA-256，`check PATH --json` 也会返回它。普通文本的文件检查和导入预览会显示可传给 `--source-revision` 的值。源或目标修订变化后须重新审阅。

<!-- docs-example: cli-shortcuts-transfer -->
```text
claude-statusline config --config-dir "/path/to/shortcut config" shortcuts export "./shortcut backup.json" --json
claude-statusline config --config-dir "/path/to/target shortcut config" shortcuts check "./shortcut backup.json" --json
claude-statusline config --config-dir "/path/to/target shortcut config" shortcuts import "./shortcut backup.json" --dry-run --json
claude-statusline config --config-dir "/path/to/target shortcut config" shortcuts import "./shortcut backup.json" --overwrite --expected-revision TARGET_REV --source-revision SOURCE_REV --json
```

### JSON 结果与退出状态

使用 `--json` 时，快捷键命令在 stdout 输出一个 JSON 结果对象。`show` 的 `effective[ACTION][EDITOR][CONTEXT]` 是有效键数组，包含按页面选出的备用键。脚本需同时检查退出状态和 `warning`。`show` 显示兼容映射或预设并给出警告时可退出 0。读取结果待核实会退出 2。对当前偏好执行 `check` 时，任何警告都会返回 `valid: false` 并退出 2。偏好文件缺失是有效状态，使用预设。`check PATH` 成功时返回 `valid: true` 和通过校验的快捷键映射。

快捷键请求被拒时返回 `error`，包含 `code`、`message` 和 `localization`，退出码为 2。`localization` 可以为 `null`。带兼容警告的文件可在审阅后通过全部重置或显式导入替换。遇到较新的 schema 或未确认读取时，写入会被阻止，直至问题解决。预览报告 `requires_overwrite: true` 表示审阅成功且提交仍需明确使用 `--overwrite`。

## 方案与项目

`--config-dir PATH` 位于 `config` 后、`profile`／`project` 前。下列形式均支持 `--json`。`NAME_OR_ID` 解析已有 Profile；保存、重命名及新导入使用可读名称。

```text
claude-statusline config profile list [--json]
claude-statusline config profile save NAME [--overwrite] [--bind PATH] [--json]
claude-statusline config profile rename NAME_OR_ID NEW_NAME [--json]
claude-statusline config profile delete NAME_OR_ID [--json]
claude-statusline config profile preview NAME_OR_ID [--width N] [--scenario SCENARIO] [--json]
claude-statusline config profile activate NAME_OR_ID [--json]
claude-statusline config profile import PATH [--name NAME] [--overwrite] [--dry-run] [--json]
claude-statusline config profile export NAME_OR_ID PATH [--overwrite] [--json]
claude-statusline config project list [--json]
claude-statusline config project bind PATH NAME_OR_ID [--overwrite] [--json]
claude-statusline config project unbind PATH [--json]
claude-statusline config project resolve [PATH] [--json]
```

`save` 复制已保存的用户默认；`activate` 将 Profile 复制为用户默认，不创建项目绑定。名称区分大小写，去除首尾空白并作 NFC 规范化，允许 1–128 个 Unicode 码点且不含控制字符。覆盖同名方案、项目绑定或导出目标要求 `--overwrite`；已绑定方案不能删除。`resolve` 默认使用工作目录，选择最深匹配根并解释回退原因。修改保留锁、备份、修订及接入归属检查。

预览只读，宽度默认 120，范围 2–10000。场景默认 `normal`，可选 `normal`、`warning`、`critical`、`zero`、`missing`、`source-stale`、`source-failed`、`long-content`、`git-clean`、`git-modified`、`git-conflicted`、`no-agents`、`few-agents`、`many-agents` 和 `completed-agents`。完整 Profile 导入创建命名副本，选择性、样式和分组导入按下文规则修改所选目标。

命名方案预览 JSON 的 `presentation` 用 `input: "sample"` 标记合成样例，用 `settings: "saved"` 标记已保存的方案，同时给出排版宽度和 `padding: 0`。样例使用命名方案中的显示设置，宿主内边距按零列预演。

在新的示例方案库中，将 `/absolute/project` 替换为已有项目目录。以下示例展示用户默认修改及重置不会改变绑定的 Profile：

<!-- docs-example: cli-profile-target -->
```text
claude-statusline config set-items model
claude-statusline config profile save Work
claude-statusline config project bind /absolute/project Work
claude-statusline config set-items current-dir
claude-statusline config show --json
claude-statusline config project resolve /absolute/project --json
claude-statusline config reset
claude-statusline config project resolve /absolute/project --json
```

首次 `show` 的启用项为 `current-dir`；两次解析均选择 `Work`，其启用选择仍为 `model`。[编辑目标、共享与恢复](../PROFILES.zh-CN.md)。

## 导入、导出与复用

<a id="portable-import-export"></a>

### `config import PATH [--dry-run]` / `config export PATH [--overwrite]`

```text
claude-statusline config export ./statusline.json
claude-statusline config import ./statusline.json --dry-run
claude-statusline config import ./statusline.json
```

可移植格式恰好包含 `format: "claude-code-statusline"`、`version: 1` 和含 `display`、`host` 的 `draft`，不含安装、路径、revision、运行状态、编辑器及实时偏好、Claude 外观及行为偏好。导入也接受当前显示读取范围内的仅显示文件，此时保留现有宿主设置。实际导入要求安装归属，并原子保存已验证草稿。

文件采用 UTF-8，导入接受 BOM，上限 1 MiB。重复字段、非有限数字、错误字段及类型、不支持版本均拒绝。相对路径以当前工作目录为基准，`~` 会展开。编辑器导入只替换未保存草稿，导出包含当前未保存修改。

<a id="export-destinations"></a>

### 受保护的导出目标

显示设置、Profile 和快捷键导出遵循同一套检查。请在已有目录中选择独立文件。例如，`claude-statusline config export ./statusline.json` 会将可移植文件写入当前目录。

检查保护所选配置、产品技能和插件资源、运行状态、缓存、锁、备份及恢复记录。外置运行目录和缓存目录，以及指向受保护文件或目录的路径别名，也在保护范围内。检查同时覆盖这些目录下的新文件和已有文件。`--overwrite` 只允许替换符合条件的导出目标。拒绝导出时退出码为 2，受保护文件保持原样。

保护范围还包括 Claude 的插件与市场登记文件、本产品各插件的已安装缓存，以及当前命令和已绑定安装的包文件与 npm 启动脚本。本地离线安装也受保护。全局安装的锁和操作标记仍为保留目标。其他插件的目录不会仅因共用同一上层缓存目录而被占用。

### 选择性复用显示设置

`config import` 与 `config profile import` 支持 `--select FIELDS`、`--user | --profile NAME_OR_ID | --project PATH` 和 `--dry-run`。参见[选择键、目标规则与来源隔离](../PROFILES.zh-CN.md#选择性导入)。不传 `--select` 时保留原有完整导入行为。

### 样式与分组复用

```text
claude-statusline config import PATH --style-from SCOPE:ID --style-to SCOPE:ID[,SCOPE:ID...]
  --style-fields FIELD,... [--user | --profile NAME_OR_ID | --project PATH]
  [--profile-file] [--dry-run | --expected-revision TARGET_REV --source-revision SOURCE_REV]
claude-statusline config import PATH --groups SCOPE:ID[,SCOPE:ID...]
  [--references review|expand|exclude] [--explicit-layout]
  [--user | --profile NAME_OR_ID | --project PATH] [--profile-file]
  [--dry-run | --expected-revision TARGET_REV --source-revision SOURCE_REV]
```

`SCOPE` 为 `main` 或 `subagent`，样式目标须同作用域，所选分组也须同作用域。Profile 文件使用 `--profile-file`，或改用 `config profile import` 并省略该参数。复用不能与 `--select`、`--name`、`--overwrite` 混用。目标默认是用户配置，最多指定一个明确目标。

样式字段为 `foreground`、`background`、`foreground_gradient`、`background_gradient`、`label`、`icon` 及兼容的 `formatting.KEY` 覆盖；数据身份、来源绑定、内容、顺序、优先级、宽度和可见性保留。分组引用处理默认 `review`，`expand` 扩选依赖，`exclude` 排除组外对齐引用；需要由自动转显式布局时，另用 `--explicit-layout` 允许。

下例替换用户默认选择并创建新的 `source.json`；使用独立导出路径，开始时不要存在同名分组。先准备可移植来源，再审阅，并用返回的 `expected_revision`／`source_revision` 替换 `TARGET_REV`／`SOURCE_REV` 后重复同一选择。来源或目标修订变化、依赖未解决时拒绝保存。

<!-- docs-example: cli-style-reuse -->
```text
claude-statusline config set-items model current-dir
claude-statusline config item main model foreground '#123456'
claude-statusline config export source.json
claude-statusline config item main model foreground inherit
claude-statusline config import source.json --style-from main:model --style-to main:current-dir --style-fields foreground --dry-run
claude-statusline config import source.json --style-from main:model --style-to main:current-dir --style-fields foreground --expected-revision TARGET_REV --source-revision SOURCE_REV
```

目标目录实例仅取得来源模型实例导出的前景色。以下为独立的分组示例，若 `source.json` 已存在，请另选导出目标：

<!-- docs-example: cli-group-reuse -->
```text
claude-statusline config set-items model current-dir
claude-statusline config group main create context --members model,current-dir --primary model
claude-statusline config export source.json
claude-statusline config group main ungroup context
claude-statusline config import source.json --groups main:context --references expand --explicit-layout --dry-run
claude-statusline config import source.json --groups main:context --references expand --explicit-layout --expected-revision TARGET_REV --source-revision SOURCE_REV
```

分组复用追加新实例／分组身份并清除导入的本地来源绑定，不授予执行许可。审阅结果包含候选差异、引用及 ID 映射。[复用详细规则](../DRAFT_HISTORY.zh-CN.md)。

## 数据源管理

详细示例见[扩展指南](../EXTENSIONS.zh-CN.md)。

<!-- docs-example: cli-source-actions -->
```text
claude-statusline source list [--json]
claude-statusline source add ID --file DEFINITION.json [--json]
claude-statusline source edit ID --file DEFINITION.json [--json]
claude-statusline source review ID [--json]
claude-statusline source enable ID --review REVISION [--json]
claude-statusline source disable ID [--json]
claude-statusline source remove ID [--json]
claude-statusline source bind ID --instance INSTANCE_ID [--scope main|subagent] [--user | --profile NAME_OR_ID | --project PATH] [--json]
claude-statusline source unbind ID --binding BINDING_ID [--json]
claude-statusline source refresh ID [--project PATH] [--session ID [--agent ID]] [--no-wait] [--json]
claude-statusline source status JOB_ID [--json]
claude-statusline source cancel JOB_ID [--json]
claude-statusline source diagnose ID [--offset N] [--json] [--redact] [--project PATH] [--session ID [--agent ID]]
claude-statusline source auto-on ID --review REVISION [--interval SECONDS] [--json]
claude-statusline source auto-off ID [--json]
```

所有数据源动作的 `--config-dir PATH` 均紧跟 `source`。`bind` 默认作用于主栏的用户默认显示。用 `--user`、`--profile` 或 `--project` 可显式选择显示目标。绑定要求安装归属。数据源注册与执行许可分别管理。`list` 和 `diagnose` 默认输出可读文本，也可用 `--json` 输出 JSON。其余动作默认返回 JSON。`--json` 也要求已处理错误使用结构化结果。链接外观见[逐项实例选项](#逐项实例选项)。

刷新等待被中断时仅释放该 CLI 的消费者，其他消费者／适用自动租约继续执行。`--no-wait` 保留需求到完成或原 deadline；`source cancel JOB_ID` 明确取消整项任务。

创建与编辑均保存为停用状态；启用需要所审查的精确修订。刷新默认等待，失败或取消返回退出码 2。导入不能授权或自动绑定本机数据源。

`refresh` 和 `diagnose` 中使用 `--agent` 时，同时传入对应的 `--session`。项目和会话标识不得含有控制字符。

`source diagnose ID` 显示两种编辑器共用的摘要。用 `--json` 在本机查看检查详情，用 `--redact` 生成可分享的 JSON。分享版包含授权、适用的刷新及观测状态，并去除数据源值和私有标识。自动执行命令需要单独审阅。执行间隔默认 300 秒，允许 60–86400 秒，与 TTL 独立。[数据源操作](../EXTENSIONS.zh-CN.md#操作与故障排查) · [包执行](../PACKAGE_MANAGEMENT.zh-CN.md)

`source bind` 允许 `external-value` 绑定 JSON 或命令来源，允许 `github-pr` 和 `github-ci` 绑定 GitHub 来源。修复已有不兼容引用时，可在显示编辑器中解除组件绑定，或改绑兼容来源。[配置与修复来源](../EXTENSIONS.zh-CN.md#使用两个编辑器配置)

GitHub 定义中的 `settings.branch: null` 表示跟随指定工作树的当前检出分支。`source add` 省略 `branch` 时采用该默认值。`source edit` 要求显式填写 `branch`。字符串表示固定的 PR 源分支，按 `settings.pr` 编号选择 PR 时必填。分支不匹配时，`source diagnose --json` 的 `view.reason` 为 `branch_mismatch`，分支名称见 `view.fields.configured_branch` 和 `view.fields.current_branch`。

### 来源绑定维护

<!-- docs-example: cli-source-bindings -->
```text
claude-statusline source bindings [--offset N] [--json]
claude-statusline source cleanup-bindings BINDING_ID --review REVISION [--json]
claude-statusline source release-draft OWNER [--json]
```

用 `bindings` 查看绑定 ID、引用及当前修订值。`cleanup-bindings` 使用清单返回的修订值，在移除符合条件的绑定前再次检查引用。

确认草稿已放弃或恢复后，用 `release-draft` 释放该草稿持有的绑定引用。引用显示为 `draft:OWNER` 时，只传入 `draft:` 后面的部分。

## 诊断与任务查看

### `doctor` / `diagnose`

```text
claude-statusline doctor [--config-dir PATH] [--json] [--redact]
claude-statusline diagnose --input FILE|- [--scope main|subagent] [--width N]
  [--observed-at ISO_TIME] [--input-only] [--json] [--redact] [--config-dir PATH]
```

`doctor` 检查所选安装、本地策略、私有偏好，以及实际生效的配置、运行和缓存目录。探测写入能力时，在已有目录创建并删除一份私有临时文件。普通文本报告出现 ERROR 时退出 1。JSON 报告出现错误诊断项时使用同一退出码，参数或命令失败时退出 2。修复配置须[单独审阅](#repair-preferences)。

`diagnose` 必须明确提供状态栏 JSON（文件或表示 stdin 的 `-`）。作用域默认 `main`，宽度默认 120，范围 2–10000。`--observed-at` 必须是含时区的已知输入采集时间，不使用文件修改时间。输入接受 UTF-8／BOM，须为不超过 32 MiB 的单个对象，拒绝重复键及非有限常量。

诊断使用输入项目解析出的已保存显示及匹配的已有本地观测。使用 `--input-only` 时，观测只来自所提供的输入，诊断仍读取配置、接入及采集器选择。`--json` 的 `presentation` 标明输入类型、已保存设置、排版宽度和使用的内边距。退出 0 表示生成了报告，包括证据不可用或陈旧的报告。输入、参数或读取错误退出 2。

两条命令使用 `--json` 时输出单个 JSON 对象。`diagnostics.checks` 给出稳定的 `code`、`severity`、`target`、`evidence` 和 `next_action`。`diagnostics.probes` 记录执行或跳过的探针及其影响和结果。命令失败时报告包含 `error` 对象及诊断项。使用 `--redact` 生成可分享的 JSON，保留稳定的诊断项与探针信息，去除私有路径、标识、证据值和渲染内容。参见[诊断报告与分享](../DIAGNOSTICS.zh-CN.md#diagnostic-report-and-sharing)。

将 `input.json` 替换为已捕获的输入文件。

<!-- docs-example: cli-diagnose -->
```text
claude-statusline diagnose --input input.json --input-only --json
```

[输入格式、报告解读及限制](../DIAGNOSTICS.zh-CN.md)。

以下命令用于生成本机报告与分享版报告。将 `statusline-input.json` 替换为要诊断的文件。

<!-- docs-example: cli-diagnostic-redaction -->
```text
claude-statusline doctor --json
claude-statusline doctor --redact
claude-statusline diagnose --input statusline-input.json --input-only --width 80 --redact
```

### `task show`

使用实际会话 ID，省略 `--prompt-id` 时仅采用已发布的当前任务指针。读取已有有界证据，不扫描 transcript、不猜测其他会话、不采集、不初始化安装。JSON 为任务详情读取模型，缺失证据表示不可用。有效报告退出 0；无效身份／参数或已处理失败退出 2，`--json` 下提供 `error` 对象。

```text
claude-statusline task show --session-id SESSION_ID [--prompt-id PROMPT_ID] [--config-dir PATH] [--json]
```

<!-- docs-example: cli-task -->
```text
claude-statusline task show --session-id SESSION_ID --json
```

### 交互任务查看器

```sh
claude-statusline task view --session-id ID [--prompt-id ID] [--config-dir PATH]
```

要求交互终端和显式会话 ID，可通过全局 `--language` 选择界面语言。查看器在打开期间重读所选任务报告。省略 `--prompt-id` 时跟随已发布的当前任务指针。需要输出一次文本或 JSON 报告时，使用 `task show`。跟踪报告只读取已有状态。[控件与证据](../TASK_DETAILS.zh-CN.md)

## 外观与显示选项

### 显示与宿主选项

使用 `config set OPTION VALUE` 修改用户默认。三个宿主选项要求安装归属，其余为显示选项；Powerline 控制用于 Powerline 渲染。语言代码及预设 ID 等是稳定参数值。

<!-- cli-set-options:start -->
| OPTION | VALUE | 默认值 | 说明 |
| --- | --- | --- | --- |
| `statusline-language` | `en`、`zh-CN`、`zh-TW`、`zh-HK`、`ja`、`ko`、`es`、`fr`、`de`、`pt-BR`、`ru`、`id` | `en` | 独立控制主栏／子代理输出语言；预览立即更新，随显示设置保存 |
| `colors` | `on`、`off` | `on` | 是否输出 ANSI 颜色控制码 |
| `palette` | `default`、`ansi` | `default` | `default` 使用项目的 24 位 RGB 色值；`ansi` 使用标准终端色 |
| `directory-style` | `full`、`home`、`project-relative`、`basename` | `full` | 工作目录的缩写方式 |
| `separator-style` | `classic`、`compact`、`powerline` | `classic` | 主栏与自定义子代理行的分隔符样式 |
| `theme` | `classic`、`dark`、`light`、`terminal`、`ocean`、`ember`、`slate`、`blossom` | `classic` | 状态栏颜色角色；保留逐项覆盖与 Claude 宿主外观 |
| `powerline-glyph` | `ascii`、`powerline` | `ascii` | Powerline 边界使用 ASCII `>` 或可选的字体相关箭头 |
| `scope-labels` | `off`、`when-subagents`、`always` | `when-subagents` | 显示条件满足且主栏有足够空间时，前置主会话标签。 |
| `scope-label-text` | 最多 64 个 Unicode 码点的单行文字，或 `inherit` | `inherit` | 自定义标签或使用状态栏语言的默认文案。 |
| `scope-label-foreground` | `inherit`、`default`、`ansi:0`–`ansi:255`、`#RRGGBB` | `inherit` | 主会话标签文字颜色。 |
| `scope-label-background` | `inherit`、`default`、`ansi:0`–`ansi:255`、`#RRGGBB` | `inherit` | 启用颜色的 Powerline 中的主会话标签背景。 |
| `subagent-statusline` | `on`、`off` | `on` | 是否希望安装并渲染自定义子 Agent 行 |
| `padding` | `0`–`32` | `0` | Claude Code 在主状态栏左右各增加的空白格数 |
| `refresh-interval` | `event`、`1`–`3600` | `1` | 除事件刷新外，按指定秒数定时重跑 renderer；`event` 表示只按事件刷新 |
| `hide-vim-mode-indicator` | `on`、`off` | `off` | `on` 隐藏 Claude Code 内建的 Vim 模式文字 |
| `branch-diff-base` | `auto` 或安全的本地 Git ref | `auto` | 已提交分支比较基准，不 fetch |
| `model-name` | `original`、`short` | `original` | 原模型名或简称 |
| `number-format` | `legacy`、`compact`、`full`、`grouped` | `legacy` | 沿用字段默认、紧凑后缀、完整整数或分组数字 |
| `labels` | `legacy`、`short`、`off` | `legacy` | 语义标签样式 |
| `icons` | `legacy`、`unicode`、`ascii`、`off`、`featured`、`rich`、`compact` | `legacy` | 组件图标风格。首次接入时如果初始化显示配置，将保存 `featured`。 |
| `allowance` | `remaining`、`used` | `remaining` | 显示剩余额度或使用比例 |
| `reset-format` | `countdown`、`time`、`datetime` | `countdown` | 额度重置时间样式 |
| `reset-timezone` | `local`、`UTC` | `local` | 重置时间显示时区 |
| `threshold-colors` | `on`、`off` | `off` | 按实际使用比例着色，包括显示剩余额度时 |
| `warning-threshold` | `0`–`100`，低于严重值 | `70` | 警告使用百分比 |
| `critical-threshold` | `0`–`100`，高于警告值 | `90` | 严重使用百分比 |
| `subagent-visibility` | `all`、`running` | `all` | 代理可见性筛选 |
| `subagent-hide-completed` | `on`、`off` | `off` | 隐藏 completed，失败行仍受其他筛选控制 |
| `subagent-row-limit` | `none`、`0`–`10000` | `none` | 最大可见行数，零隐藏所有自定义行 |
| `subagent-task-max-width` | `none`、`2`–`10000` | `none` | 任务文字最大终端列数 |
| `powerline-padding` | `none`, `left`, `right`, `both` | `both` | 色块内边距，与宿主 padding 独立 |
| `powerline-separator` | `arrow`, `slash`, `bar`, `none` | `arrow` | Powerline 边界形状 |
| `powerline-start-cap` | `on`, `off` | `off` | Powerline 行首端帽 |
| `powerline-end-cap` | `on`, `off` | `on` | Powerline 行尾端帽 |
| `powerline-color-mode` | `semantic`, `continuous`, `restart` | `semantic` | 语义角色、连续序列或逐行重启 |
| `powerline-row-background-gradient` | `off`、PRESET 或 2–5 个逗号分隔的 `#RRGGBB` 颜色 | `off` | 连续 Powerline 行背景，与实例使用相同渐变预设 |
<!-- cli-set-options:end -->

#### 颜色

- `colors off` 会完全禁用本工具输出的 ANSI 颜色码。
- `palette` 在颜色关闭时仍会被保存，但暂时不影响输出；以后重新打开颜色会继续使用该 palette。
- `default` 需要终端支持 24 位颜色；兼容性优先时可使用 `ansi`。

<a id="main-session-label-options"></a>

#### 主会话标签选项

`when-subagents` 根据当前会话观测到的活动状态显示标签，包含跨轮运行的后台子代理。最后一个活动子代理结束后，标签在下次刷新主状态栏时隐藏。本工具接管自定义子代理行时，将行数上限设为零也会隐藏条件标签。[作用域与刷新行为](../DISPLAY_ITEMS.zh-CN.md#display-scopes)

```sh
claude-statusline config set scope-label-text '主会话'
claude-statusline config set scope-label-foreground '#f0f0f0'
claude-statusline config set scope-label-background '#1f4148'
claude-statusline config set scope-label-text inherit
```

将这三个选项中的任意一个设为 `inherit`，即可清除该项覆盖。颜色值 `default` 选择终端默认色。标签背景独立保存，在 Powerline 中优先于连续行渐变。标签文字限单行，拒绝控制字符及行或段落分隔符。全空白值恢复默认文案。[标签外观](../APPEARANCE.zh-CN.md#main-session-label)

#### 目录格式

假设用户 home 是 `/home/user`，项目根目录是 `/home/user/code/repo`，当前目录是 `/home/user/code/repo/src/api`：

| 样式 | 示例输出 |
| --- | --- |
| `full` | `/home/user/code/repo/src/api` |
| `home` | `~/code/repo/src/api` |
| `project-relative` | `src/api`；位于项目根时显示 `.` |
| `basename` | `api` |

`home` 只缩写真实位于当前用户 home 下的路径。主栏与子代理行的 `current-dir` 使用相同样式，并保留路径名称中的空格。`project-relative` 使用 Claude Code 提供的项目根。缺少项目根或目录在根目录之外时，显示完整路径。启用目录链接时仍使用原始绝对路径作为目标。

Windows drive path、含空格或中文的路径、UNC path 与大小写归一都使用原生 Windows 路径语义。`full` 始终保留 payload 原始的 `/` 或 `\`；`home` 与 `project-relative` 为紧凑显示统一输出 `/`。

#### 分隔符和语义分组

主栏与自定义子代理行共用 `separator-style`。使用 `classic` 时，属于同一语义组的相邻、可见且独立的条目用 ` · ` 连接，组间或独立的顶层单元之间用 ` | `。使用 `compact` 时，顶层单元之间统一用 ` · `。

两种普通样式都用空格连接显式组件组中的可见成员，整组作为一个顶层单元。子代理行中，可见且独立的 `status` 紧接可见且独立的 `name` 时，以一个空格连接。弹性留白两侧独立判断。启用列对齐的主栏保留列填充和隐藏成员的占位。数值、条形和自适应指标使用相同的语义组。

Powerline 为可见条目绘制独立色块，显式组可共享一个色块。内边距和边界计入宽度。[基础 Powerline](../APPEARANCE.zh-CN.md#基础-powerline)

在子代理行中，`status-elapsed`、`status`、`name`、`elapsed` 和 `task` 同属任务组。模型和推理强度为一组，上下文条目和 `tokens` 同属上下文组，`current-dir` 属于位置组。自定义文字和外部值作为独立的顶层单元。

以下是主栏中常见的同组条目，颜色以默认 classic 主题为例。

- `model`、`model-with-effort`、`effort`、`fast-mode` 与 `thinking`（模型组，象牙白）
- `current-dir`、`project-name` 与 `hostname`（位置组，绿色）
- `git`、`pr` 与 `repo`（仓库组，紫）
- `tokens`、`session-cost`、`prompt-cache`、`cache-state` 与 `cache-expires`（用量组）
- `context-tokens`、`context-remaining`、`context-used` 与 `context-window-size`（上下文组）
- `five-hour-limit`、`weekly-limit`、`spend-limit` 与 `five-hour-reset`（配额组）
- `run-state`、`last-tool`、`task-progress`、`output-rate` 与 `active-agents`（活动组）

下例使用 `classic`，显式组包含 `context-tokens` 和采用条形的 `context-used`。

<!-- docs-example: cli-semantic-separators -->
```text
Sonnet · 思考 · 快速 | 上下文 50K / 200K [██░░░░░░] 上下文 已用 25%
```

`version`、`session`、`cost`、`agent`、`vim-mode`、`worktree` 各自独立，不与相邻条目合并。条目目录按组排列（模型组 → 位置组 → 仓库组 → 上下文 → 限额 → 用量组 → 计时 → 独立项），但 `enable` 只按参数顺序把新条目追加到当前列表末尾。需要把同组条目放在一起时，使用 `order`、`set-items` 或 TUI 调整顺序。如果通过排序把同组条目分开，它们会恢复为独立顶层条目。`tokens` 内部的 `hit`、`miss`、`out`，`cost` 内部的金额、时长、增删行，以及 `prompt-cache` 内部的命中率、写入 token 始终使用 ` · `。

#### 刷新间隔

Claude Code 会在相关 UI 或会话事件发生时重跑 statusline。`refresh-interval N` 会在此基础上每 N 秒额外刷新，适合持续更新 `task-timer`，或在主会话空闲时观察后台产生的变化。

```bash
# 默认：每秒刷新
claude-statusline config set refresh-interval 1

# 降低刷新频率
claude-statusline config set refresh-interval 5

# 只在 Claude Code 事件发生时刷新
claude-statusline config set refresh-interval event
```

使用 `event` 时，运行中的 `task-timer` 不会按秒连续变化，只会在下一个状态事件触发后更新。

刷新间隔控制调用频率，Claude Code 决定何时显示结果。在 Windows、Linux 或 macOS 上将主栏设为每 1 至 5 秒刷新时，Git 字段可以先显示等待状态，大量会话记录可以交给后台读取并在后续帧补齐。仅事件刷新、更长刷新间隔和独立命令仍同步采集这些数据。[主栏定时刷新](../development/rendering.zh-CN.md#windows-main-refresh)

### 条件显示与外观

使用 `config set theme classic|dark|light|terminal|ocean|ember|slate|blossom`、`config set separator-style classic|compact|powerline` 和 `config set powerline-glyph ascii|powerline`。作用域 `config item` 新增 `foreground`、`background`、`visibility`、`visibility-threshold`。详见[语法、适用项目及恢复](../APPEARANCE.zh-CN.md)。

`config set powerline-padding none|left|right|both`、`powerline-separator arrow|slash|bar|none`、`powerline-start-cap on|off`、`powerline-end-cap on|off`、`powerline-color-mode semantic|continuous|restart` 共用校验规则，控制 Powerline 色块，与宿主 padding 独立。[外观控制](../APPEARANCE.zh-CN.md)。

<a id="component-icons"></a>

### 组件图标

用 `config set icons STYLE` 调整主栏和子代理行的用户默认风格。支持的实例可单独设置 `icons` 风格。独立的 `icon` 字段保存固定文字，其优先级高于风格。

<!-- docs-example: cli-icons -->
```text
claude-statusline config set icons featured
claude-statusline config instance main set model-with-effort icons compact
claude-statusline config instance main set model-with-effort icon '🤖'
claude-statusline config instance main set model-with-effort icon inherit
claude-statusline config instance main set model-with-effort icons inherit
```

用 `config instance main list` 或 `config instance subagent list` 查询实例 ID。要隐藏某个实例的图标，可给 `icon` 传入空字符串。在编辑器中点选的具体字形也保存于这个字段。参见[图标风格与宽度适配](../APPEARANCE.zh-CN.md#component-icons)。

### 图形指标

对支持的实例使用 `config instance main|subagent set ID presentation numeric|bar|adaptive`、`bar-width 4..20`、`bar-style auto|unicode|ascii`。[指南](../APPEARANCE.zh-CN.md#图形指标)。

### 渐变

`config instance main|subagent set ID foreground-gradient|background-gradient VALUE` 接受 `off`、十一种预设（`ocean`、`sunset`、`aurora`、`glacier`、`lagoon`、`flame`、`copper`、`steel`、`sage`、`petal`、`twilight`），或 2–5 个逗号分隔的 `#RRGGBB` 颜色。预设在保存前展开为颜色。[静态渐变](../APPEARANCE.zh-CN.md#静态组件渐变)。

### 自适应指标与连续背景

```text
claude-statusline config instance main set context-remaining presentation adaptive
claude-statusline config set powerline-row-background-gradient lagoon
claude-statusline config set powerline-row-background-gradient off
```

渲染规则与兼容方案参见[布局指南](../COMPOSITION.zh-CN.md#自适应指标与连续背景)。

### 会话费用速率

可选 `session-cost-rate` 组件支持 `config instance main set INSTANCE cost-rate-basis session|api`。省略使用会话时长，两种分母均至少要求一分钟。详见[费用速率定义](../DISPLAY_ITEMS.zh-CN.md#会话费用速率)。

### 逐项实例选项

已有实例使用 `config instance main|subagent set INSTANCE OPTION VALUE`。旧 `config item main|subagent TYPE OPTION VALUE` 解析唯一类型，也可配置禁用／尚未放置的指标；重复类型须用实例形式。`text`、`spacer` 仅用于实例，留白不提供逐项外观字段。不支持的组合会拒绝且不保存。

| OPTION | 取值／默认值 | 适用范围 |
| --- | --- | --- |
| `label / icon` | `inherit`、空文本或不含控制字符的最多 256 码点文本；默认继承 | 指标及文本 |
| `foreground / background` | `inherit`、`default`、`ansi:0`–`ansi:255`、加引号的 `#RRGGBB`；默认继承 | 指标及文本 |
| `foreground-gradient / background-gradient` | `off`、十一种预设或 2–5 个颜色；默认关闭 | 指标及文本 |
| `priority / max-width` | 0–100（50）／2–10000 或 `none`（`none`） | 指标及文本；宽度为终端列 |
| `model-name` | `original`、`short`、`inherit`；默认继承 | 模型相关指标 |
| `number-format` | `legacy`、`compact`、`full`、`grouped`、`inherit`；默认继承 | 兼容的数值指标，不适用于 `current-dir` |
| `labels / icons` | 全局取值或 `inherit`；默认继承 | 兼容指标 |
| `allowance` | `remaining`、`used`、`inherit`；默认继承 | 主栏额度限制指标 |
| `reset-format / reset-timezone` | 全局取值或 `inherit`；默认继承 | 主栏重置时间指标 |
| `visibility / visibility-threshold` | `always` 或支持的规则／0–100（70） | 规则依作用域／类型，阈值仅用于用量规则 |
| `presentation / bar-width / bar-style` | 默认 `numeric`／4–20（8）／`auto`；值域见图形指标 | 支持的用量／上下文指标 |
| `cost-rate-basis` | `session`、`api`；默认 `session` | 主栏 `session-cost-rate` |
| `link` | `off`、`auto`、`on`；默认 `off` | 仅支持链接的组件 |
| `text` | 最多 256 码点的字面文本；新增时默认空，除非指定 `--text` | 文本实例，仅实例形式 |

目录 JSON 提供类型的 `capabilities` 和支持的 `format_options`，脚本设置覆盖前应先查询。例如 `config item main current-dir number-format compact` 会被拒绝。[外观指南](../APPEARANCE.zh-CN.md)维护具体可见性／链接适用范围、颜色优先级及渲染规则。

## 显示项与数据作用域

### 可配置显示项

使用 `config list-items --json` 和 `config subagents list-items --json` 查询各作用域的完整 ID。用 `config enable` 启用主栏 ID，或用 `config subagents enable` 启用子 Agent ID。

```bash
claude-statusline config enable project-name hostname context-used
```

默认条目、宿主版本和缺值规则见[指标定义](../DISPLAY_ITEMS.zh-CN.md)。

### 主状态栏显示含义

#### Git 标记

参见指标定义中的 [Git 标记及采集范围](../DISPLAY_ITEMS.zh-CN.md#git-markers)。

#### Token 含义

参见指标定义中的 [Token 字段及作用域](../DISPLAY_ITEMS.zh-CN.md#token-fields)。

<a id="prompt-计时标记"></a>

#### 任务计时标记

任务总耗时、执行耗时和显示标记见[指标定义](../DISPLAY_ITEMS.zh-CN.md#timer-definitions)。启用步骤见[使用指南](../USER_GUIDE.zh-CN.md#任务总耗时与执行耗时)。

### 子 Agent 行与三种作用域

在支持 `subagentStatusLine` 命令的宿主上，Claude Code 将官方 payload 交给 `claude-statusline render-subagents`。渲染器保持 `tasks` 输入顺序，忽略重复 ID 的后续项，并为每个有效非空字符串 ID 输出一行 `{"id":"...","content":"..."}` NDJSON。AgentRow Mod 将有序的任务列表交给同一渲染器，按 ID 设置每行的正文。关闭自定义行时继续使用宿主行。启用后，过滤规则或空模板通过空正文隐藏相应行。

行数上限为正整数时，按符合条件的顶层行、符合条件的嵌套行、允许显示的成功完成行依次分配名额。各组按输入顺序处理，正文能适配宽度才占用名额。失败和停止的任务沿用原有可见性规则。旧式回调提供任务状态。回调缺少树形关系时，渲染器按完成状态划分优先级，各组间仍保持各自的输入顺序。

对 Mod 来说，传入时带隐藏标志或空正文的行释放名额。可见的第三方非空正文可以预留名额，并保留原文。第三方的覆盖可以独立改变可见行数。宿主可以在父任务折叠时仍请求子行，由宿主决定实际何时绘制。[宿主兼容性](../USER_GUIDE.zh-CN.md#子-agent-行不显示或发生所有权冲突)

普通 payload 指标不扫描 transcript 或查询网络。已完成代理计时可以读取已有本地结束证据。已启用的强度实例采用 `session` 且需要回退值时，可读取主栏渲染发布的私有观测。启用并绑定的外部值可以读取选定 JSON 文件、检查本地 Git 身份并发布观测缓存。命令／GitHub 值在渲染时读取已发布结果，不执行 provider。

命令回调使用 payload 中的正整数 `columns`，无效时回退 80 列。Mod 按扣除嵌套树连接符后的可用列数排列每行正文。两种接入都清理输入文本中的换行、制表符和控制字符。

普通行拟合先截短任务文本，再按 `current-dir → tokens → context-window-size → context-tokens → context-used → context-remaining → model-with-effort → effort → model → task` 的顺序省略可选字段。启用的状态字段优先保留，极窄时 `status-elapsed` 可能只显示图标。使用组、自适应指标、Powerline 或自定义优先级时，拟合由对应的布局和优先级规则决定。各路径均按可见终端单元格限制单行宽度。

字段含义、默认选择与数据作用域见[指标定义](../DISPLAY_ITEMS.zh-CN.md#display-scopes)。

## 配置文件

下列路径相对于选定的 Claude 配置目录。全新安装使用当前布局，既有安装在显式迁移前使用生效布局。可移植导出保存所选配置值。参见[迁移安装布局](#migrate-layout)。

| 职责 | 当前布局 | 旧布局 |
| --- | --- | --- |
| 用户默认显示 | `claude-statusline/config/display.json` | `claude-statusline.json` |
| Profile 库及项目绑定 | `claude-statusline/config/profiles.json` | `claude-statusline-profiles.json` |
| 来源定义、许可及绑定 | `claude-statusline/config/sources.json` | `claude-statusline-sources.json` |
| 界面语言 | `claude-statusline/config/ui-language.json` | `statusline-ui.json` |
| 编辑器快捷键改绑 | `claude-statusline/config/shortcuts.json` | `statusline-shortcuts.json` |
| 外部编辑器偏好 | `claude-statusline/config/external-editor.json` | `claude-statusline-features.json` |
| 会话内编辑器偏好 | `claude-statusline/config/native-editor.json` | `claude-statusline-native.json` |
| 采集偏好 | `claude-statusline/config/collection.json` | `claude-statusline-runtime.json` |
| 安装绑定 | `claude-statusline/state/integration/binding.json` | `statusline_runtime/installation.json` |
| 强制接管状态栏的证据 | `claude-statusline/state/integration/statusline-takeover.json` | `statusline_runtime/statusline-takeover.json` |
| Claude 插件禁用选择 | `claude-statusline/state/integration/plugin-preferences.json` | `statusline_runtime/plugin-preferences.json` |
| 子代理渲染器偏好和接入方式 | `claude-statusline/state/integration/agent-row-route.json` | `statusline_runtime/agent-row-route.json` |
| 子代理渲染器会话证据 | `claude-statusline/state/integration/agent-row-evidence.json` | `statusline_runtime/agent-row-evidence.json` |
| Claude 管理的设置 | `settings.json` | `settings.json` |

当前版本数字与包读取范围见[协议与 schema 版本](#协议与-schema-版本)。

普通重置和卸载保留 Profile 库及来源注册。插件源、运行目录、锁及备份位置见文件职责表。参见[文件职责](../development/contracts.zh-CN.md#file-responsibilities)、[方案指南](../PROFILES.zh-CN.md#文件冲突与恢复)和[扩展指南](../EXTENSIONS.zh-CN.md)。

### 显示配置

普通显示命令写入当前布局的用户默认显示文件。参见[配置路径](#配置文件)。

下例使用 `featured` 图标，包含一个主栏模型实例和一个子代理名称实例。使用 `config export PATH` 获取自己的完整配置。内置显示默认启用十个主栏指标和五个子代理指标。

<!-- docs-example: display-config -->
```json
{
  "schema_version": 18,
  "groups": [],
  "use_colors": true,
  "palette": "default",
  "directory_style": "full",
  "separator_style": "classic",
  "scope_labels": "when-subagents",
  "statusline_language": "en",
  "theme": "classic",
  "powerline_glyph": "ascii",
  "powerline": {
    "padding": "both",
    "separator": "arrow",
    "start_cap": false,
    "end_cap": true,
    "color_mode": "semantic"
  },
  "subagents": {
    "enabled": true,
    "visibility": "all",
    "hide_completed": false,
    "row_limit": null,
    "task_max_width": null,
    "instances": [
      {
        "id": "name",
        "type_id": "name",
        "enabled": true,
        "options": {
          "label": null,
          "icon": null,
          "priority": 50,
          "max_width": null,
          "formatting": {},
          "foreground": null,
          "background": null,
          "visibility": "always",
          "visibility_threshold": 70
        },
        "text": null
      }
    ],
    "groups": []
  },
  "formatting": {
    "model_name": "original",
    "number_format": "legacy",
    "labels": "legacy",
    "icons": "featured",
    "allowance": "remaining",
    "reset_format": "countdown",
    "reset_timezone": "local",
    "thresholds": {
      "enabled": false,
      "warning": 70,
      "critical": 90
    }
  },
  "layout": {
    "mode": "auto",
    "rows": []
  },
  "metrics": {
    "branch_diff_base_ref": null
  },
  "instances": [
    {
      "id": "model-with-effort",
      "type_id": "model-with-effort",
      "enabled": true,
      "options": {
        "label": null,
        "icon": null,
        "priority": 50,
        "max_width": null,
        "formatting": {},
        "foreground": null,
        "background": null,
        "visibility": "always",
        "visibility_threshold": 70
      },
      "text": null
    }
  ]
}
```

以下完整示例在 Powerline 中显示自定义主会话标签。`scope_label_style` 中的 `null` 表示该字段使用继承值。

<!-- docs-example: scope-label-style-config -->
```json
{
  "schema_version": 19,
  "groups": [],
  "use_colors": true,
  "palette": "default",
  "directory_style": "full",
  "separator_style": "powerline",
  "scope_labels": "always",
  "scope_label_style": {
    "text": "Session",
    "foreground": "#f0f0f0",
    "background": "#1f4148"
  },
  "statusline_language": "en",
  "theme": "classic",
  "powerline_glyph": "ascii",
  "powerline": {
    "padding": "both",
    "separator": "arrow",
    "start_cap": false,
    "end_cap": true,
    "color_mode": "semantic"
  },
  "subagents": {
    "enabled": true,
    "visibility": "all",
    "hide_completed": false,
    "row_limit": null,
    "task_max_width": null,
    "instances": [],
    "groups": []
  },
  "formatting": {
    "model_name": "original",
    "number_format": "legacy",
    "labels": "legacy",
    "icons": "legacy",
    "allowance": "remaining",
    "reset_format": "countdown",
    "reset_timezone": "local",
    "thresholds": { "enabled": false, "warning": 70, "critical": 90 }
  },
  "layout": { "mode": "auto", "rows": [] },
  "metrics": { "branch_diff_base_ref": null },
  "instances": [
    {
      "id": "model-with-effort",
      "type_id": "model-with-effort",
      "enabled": true,
      "options": {
        "label": null,
        "icon": null,
        "priority": 50,
        "max_width": null,
        "formatting": {},
        "foreground": null,
        "background": null,
        "visibility": "always",
        "visibility_threshold": 70
      },
      "text": null
    }
  ]
}
```

这是严格 JSON：不接受注释、尾随逗号、未知字段、缺失字段、未知条目或重复条目。建议使用配置命令修改，而不是手工编辑。

目录提供类型定义；`instances` 保存已配置位置。禁用实例及其选项继续保留，直到明确移除。两个作用域分别管理实例身份。

配置更新会备份修改前的内容，并通过原子替换与文件锁保护写入；详见[备份与回滚](../USER_GUIDE.zh-CN.md#备份与回滚)及[当前架构](../development/architecture.zh-CN.md#当前-typescript-workspace)。

`config show --json` 以当前 schema 报告规范化的显示配置。输出包含 `scope_label_style`，继承值为 `null`。只要存在任一标签覆盖，保存或导出时就使用 schema 19。清除全部覆盖后，磁盘配置省略该对象，再按原图标规则选择格式。全局或任一主栏、子代理实例使用 `featured`、`rich` 或 `compact` 时写入 schema 18，其余使用 schema 17。禁用实例也参与判断，每份已保存或导出的 Profile 显示配置按同一规则处理。[协议与 schema 版本](#协议与-schema-版本) · [版本兼容](../USER_GUIDE.zh-CN.md#版本兼容)

如果显示配置损坏：

- 用户默认文件无效时，两个 renderer 静默使用内建用户默认设置；之后仍可选择有效的项目 Profile。
- `config show`、普通配置写命令和 `doctor` 会明确报告错误。
- `config reset` 可以删除损坏配置并恢复默认值。

`instances: []` 是合法配置，表示主栏不输出内容；即使范围标签为 `always`，也不会单独制造空主栏。`subagents.instances: []` 同样合法，表示每个有效子任务返回空 content。

<a id="实验功能偏好"></a>

### 共享界面偏好

两种布局的界面语言偏好均使用独立 schema。

```json
{"schema_version": 1, "ui_language": "zh-CN"}
```

接受 `en`、`zh-CN`、`zh-TW`、`zh-HK`、`ja`、`ko`、`es`、`fr`、`de`、`pt-BR`、`ru` 和 `id`。缺失／无效读取返回英文，可能提示警告，但不修复。显式 set/reset 使用锁、备份及原子写入；未来 schema 拒绝覆盖，写入失败保留原有效选择。此文件与显示 revision、接入偏好、预设和可移植文件独立，普通卸载保留。

<a id="editor-shortcut-preferences"></a>

### 编辑器快捷键偏好

快捷键偏好保存同一配置目录下两种编辑器的改绑。Schema 1 保存共享的动作与按键映射。

<!-- docs-example: editor-shortcuts-shared -->
```json
{"schema_version": 1, "bindings": {"save": "Z"}}
```

在这个例子中，两种编辑器都用 `Z` 保存。

Schema 2 在 `bindings` 中还可包含非空的 `terminal`、`native` 或这两个分端映射。分端映射省略的动作继承共享改绑，若该动作没有共享改绑，则使用本端预设。显式设置 `null` 会强制使用本端预设。

<!-- docs-example: editor-shortcuts-scoped -->
```json
{"schema_version": 2, "bindings": {"save": "Z", "terminal": {"save": null}, "native": {"save": "J"}}}
```

这个例子保留共享绑定 `Z`。外部编辑器使用预设 `Ctrl+S` 保存，Client 使用 `J`。

显式保存时，含分端覆盖、`pause-progress` 改绑或使用 `Ctrl+/`、`Delete`、`F1`–`F12` 的映射写入 schema 2。其他受支持的共享绑定写入 schema 1。已经改绑 `pause-progress` 的有效 schema 1 文件仍可读取。两端均可在无控制键冲突的场景使用 `Ctrl+/` 和 `Delete`。`F1`–`F12` 仅可用作外部编辑器的绑定。来源表单的保存键须用 Ctrl+字母。

操作 ID 和场景由共享注册表定义。映射无效时，读取会返回预设和警告。旧映射受新增保留键影响时，兼容读取会保留可用改绑并提示跳过的键。读取保留原文件。保存空映射会备份并移除文件。编辑器拒绝覆盖超出自身支持范围的新版文件。读取遇到正在写入或影响快捷键文件且尚未解决的事务时，会返回警告。`doctor` 使用同一读取规则。[快捷键命令](#shortcut-commands) · [界面改绑](../EDITORS.zh-CN.md#customize-keyboard-shortcuts)

### 编辑器启用偏好

外部和会话内编辑器的两个独立偏好文件使用相同的 schema。

```json
{"schema_version": 1, "experimental_slash_tui": false}
```

```json
{"schema_version": 1, "native_editor": false}
```

布尔值分别控制外部入口和会话内 Client，当前包缺失文件时默认启用。显式启用或关闭保存 true/false，不兼容宿主只暂挂而不改写偏好。重装及卸载保留偏好；关闭外部入口保存 false，不删除文件。

读取时校验 schema、字段、类型及重复项。`install` 和 `doctor` 会报告无效文件。内容损坏或权限不符时，使用[偏好修复流程](#repair-preferences)。私有偏好文件在 Linux 和 macOS 上使用 `0600`，在 Windows 上使用继承的 ACL。

### 实时采集偏好

实时采集偏好使用独立 schema。

```json
{"schema_version": 2, "native_timing": false, "live_metrics": false}
```

文件缺失时原生计时和高级实时采集均默认关闭。两个偏好分别保存，开关的联动和优先级见[安装选项](#安装与诊断)。重装保留已保存的偏好。不兼容宿主会暂挂采集，保留偏好。详见[启用采集与显示](../USER_GUIDE.zh-CN.md#可选实时状态)。

旧版单开关格式仍可读取。读取时用 `live_metrics` 的值设置内存中的两项选项，原文件保持原样。显式安装可以在备份后保存为当前格式。

### Claude Code 宿主配置

以下字段位于用户级 `settings.json` 中由 Claude 管理的 `statusLine` 对象。

- `command`
- `padding`
- `refreshInterval`
- `hideVimModeIndicator`

其中 `command` 由安装器管理；后三项可以使用 `config set` 或向导修改。设置为默认行为时，某些字段会从 JSON 中省略，例如 `padding 0`、`refresh-interval event` 和 `hide-vim-mode-indicator off`。

旧接入在 `settings.json` 中使用独立的 `subagentStatusLine` 条目，包含 `type: "command"` 和指向 `render-subagents` 的命令。Mod 接入使用独立的 `statusline-agent-rows` 插件。迁移中，本工具的旧命令会继续工作，直至 Mod 成功验证首批适用行。安装器随后复核归属并移除旧命令。两种接入都可通过子代理生命周期 hooks 计时。[宿主兼容性与迁移](../USER_GUIDE.zh-CN.md#子-agent-行不显示或发生所有权冲突)

## 协议与 schema 版本

本章是接口与存储格式当前版本的唯一来源；根目录功能指南链接到本章，不再重复当前数字；开发文档保留行为细节，并通过本章查询版本。历史引入版本保留在[协议与格式演进索引](../development/contracts.zh-CN.md#协议与格式演进索引)。软件包版本、tag 和发布产物与这些接口版本相互独立。

### 当前接口版本

| 接口或格式 | 当前版本 | 读取与保存兼容性 | 规范 |
| --- | --- | --- | --- |
| 编辑器 UI 协议 | `编辑器协议 37` | 前后端资源必须来自同一软件包，不匹配时拒绝。 | [共享契约](../development/contracts.zh-CN.md#传输与操作) · `packages/core/src/contracts/ui.ts` |
| 外部编辑器私有结果文件 | 1 和 2 | 启动器可读取两种格式。仅保存结果待核实时使用版本 2，并带有 `save_unconfirmed: true`。请求和启动回执仍使用版本 1。 | `packages/platform/src/terminal/bridge.ts` |
| 显示配置 | `显示 schema 19` | 读取 1–19 时保留文件原样。显式保存会备份有改动的文件，有标签覆盖时写入 schema 19，其余按图标风格写入 schema 17 或 18。 | `packages/core/src/config/display.ts` · [显示配置](#显示配置) |
| 运行时观测协议 | 3 | 保留 v1/v2 `observe`/`read`；`source_lifecycle` 要求版本 3。 | [实时采集](../development/live.zh-CN.md)；`packages/core/src/contracts/runtime.ts` |
| AgentRow Mod 协议 | 1 | 配套的插件和后端交换与会话关联的有序批次及安装验证信息。 | [子代理渲染](../development/rendering.zh-CN.md) |
| 任务生命周期 | 4 | 保留 schema-1 兼容镜像。 | `packages/core/src/runtime/tasks/model.ts`；[计时契约](../development/timer.zh-CN.md) |
| 任务详情读取模型 | 1 | `task_details` 响应；缺失证据表示为不可用，不推测。 | [共享契约](../development/contracts.zh-CN.md#操作清单) |
| 可移植配置外层 | 1 | 导入也接受当前显示读取范围内的仅显示文件。 | `packages/core/src/config/transfer.ts`；[导入、导出与复用](#导入导出与复用) |
| Profile 集合与单方案导出 | 各 1 | 集合与导出独立演进。 | `packages/core/src/config/profiles.ts`；[方案与项目](../PROFILES.zh-CN.md#文件冲突与恢复) |
| UI 偏好 | 1 | 未来 schema 拒绝覆盖。 | [共享界面偏好](#共享界面偏好) |
| 编辑器快捷键偏好 | 2 | 读取 1–2 时保留文件原样。只使用兼容动作与按键的共享绑定仍写入 schema 1。未来 schema 拒绝覆盖。 | [编辑器快捷键偏好](#editor-shortcut-preferences) |
| 原生与外部编辑器偏好 | 各 1 | 独立文件；不支持的宿主暂停但不改写。 | [编辑器启用偏好](#编辑器启用偏好) |
| 运行时偏好 | 2 | 文件缺失时原生计时和实时指标均关闭。 | [实时采集偏好](#实时采集偏好) |
| 数据源注册表 | 默认 2，添加命令自动策略后为 3，保存跟随分支的 GitHub 来源后为 4 | 读取 1–4。读取保留已存字节，不授予新权限。 | `packages/core/src/extensions/model.ts`；[数据源管理](#数据源管理) |
| 数据源任务 | 4 | 读取 1–3；缺失执行诊断视为未知。 | [数据源管理](#数据源管理) |
| 数据源观测 | 1 | 可选 checks 与 execution 字段。 | [扩展指南](../EXTENSIONS.zh-CN.md#新鲜度分享与链接) |
| 安装与输入诊断报告 | 1 | `doctor` 与 `diagnose` 在本机和脱敏 JSON 中使用同一 `diagnostics` 封装。 | [结构化 CLI 诊断](../development/contracts.zh-CN.md#structured-diagnostic-reports) |
| 可分享的来源诊断 | 1 | `source diagnose --redact` 返回独立的分享版 JSON。 | [来源操作](../EXTENSIONS.zh-CN.md#可读状态与已保存检查详情) |
| 命令源输出协议 | 1 | JSON 对象，状态为 `valid`、`missing`、`partial`、`error` 或 `unsupported`。 | [命令数据源](../EXTENSIONS.zh-CN.md#命令数据源) |
| 包审核任务 | 1 | 资源匹配；取消绑定 owner。 | [版本管理](../PACKAGE_MANAGEMENT.zh-CN.md) |
| 包执行记录 | 1 | 与显示、UI 和运行时 wire schema 独立。 | [版本管理](../PACKAGE_MANAGEMENT.zh-CN.md) |
| 存储清单、还原审阅及操作结果 | 1 | 清理预演返回所选 ID 对应的清单条目。 | [存储管理](#storage-management) |
| 普通备份元数据 | 1 | 也可读取归属与内容可核验且未声明 schema 的旧记录。Schema 1 保留原文件条目并补充完整性与权限证据。 | [存储契约](../development/contracts.zh-CN.md#storage-review-and-restore) |
| 生效的状态栏接管记录 | 1 | 还原时需核对生效记录和首次接管备份中的证据。 | [安装与恢复](../development/contracts.zh-CN.md#候选安装与恢复) |
| 包兼容记录 | 1 | 声明读取范围及要求的编辑器／运行时协议。 | `packages/core/src/management/compatibility.ts`；[包操作诊断](../PACKAGE_MANAGEMENT.zh-CN.md#包操作诊断) |

调用 `package_status`、`package_execute_status` 或在 `package_review_start` 的请求对象中带上 `installation_details: true`，可读取补充的安装和审阅证据。执行已审核的构建替换时，`package_execute_start` 须包含 `confirm_replace_build: true`。沿用原请求结构的客户端会收到原有响应字段。参见[操作清单](../development/contracts.zh-CN.md#操作清单)。

<a id="development-test-schemas"></a>

### 开发测试格式

测试调度器依据所选产品提交的[能力声明](../../tools/testing/scheduler-capabilities.json)中的 `schema` 和该提交的[清单生成器](../../tools/checks/test-inventory.ts)所用格式运行。历史结果按当时的运行器和回执解释。[外部测试调度器契约](../development/contracts.zh-CN.md#test-scheduler-contract)

### 读取范围与包兼容记录

`statuslineCompatibility` 记录 schema 1 声明以下配置读取范围：

| 配置格式 | `read` 范围 |
| --- | --- |
| 显示配置（`display`） | `[1, 19]` |
| Profile 集合（`profiles`） | `[1, 1]` |
| 数据源注册表（`sources`） | `[1, 4]` |
| 运行时偏好（`runtime_preferences`） | `[1, 2]` |
| 原生偏好（`native_preferences`） | `[1, 1]` |
| 外部偏好（`external_preferences`） | `[1, 1]` |
| UI 偏好（`ui_preferences`） | `[1, 1]` |

该记录还声明 `editor_protocol` 37、`runtime_protocol` 3、`minimum_host` 2.1.205、支持的 Node 主版本及目标。包含 AgentRow Mod 的包声明 `agent_rows_protocol` 1。早期包记录省略该可选字段，仍使用各自原有的插件要求。协议值与上表当前版本一致。权威声明位于 `packages/core/src/management/compatibility.ts`。[包操作诊断](../PACKAGE_MANAGEMENT.zh-CN.md#包操作诊断)

`installation_layout` 2 表示软件包支持两种安装布局。省略该可选字段的包需要旧路径。替换软件包前会检查所选配置目录和已核实的共享绑定。参见[为旧版准备安装布局](../PACKAGE_MANAGEMENT.zh-CN.md#downgrade-layout)。

`runtime_disabled_refresh` 1 表示 Claude 恢复用户的禁用选择前，后端会阻止 Runtime 写入观测或自动刷新数据源。布局支持与该能力分别核验。目标包省略此字段时，[软件包验证预演](../PACKAGE_MANAGEMENT.zh-CN.md#downgrade-layout)会检查能否原样保留已禁用的注册。

包替换会依据目标软件包的协议校验已保存的快捷键偏好。Schema 2 要求协议 35 或更新版本。改绑了 `pause-progress` 的旧 schema 1 文件要求协议 34 或更新版本。审阅后若快捷键文件有变化，需要重新审阅。

### 未版本化与宿主所有的接口

| 接口 | 归属与契约 |
| --- | --- |
| 状态栏输入 payload（`statusLine`） | schema 由 Claude Code 拥有；本包读取提供的字段，不为 payload 定义版本。 |
| 子代理状态栏输入与 NDJSON 输出 | 输入由 Claude Code 拥有；本包为每个有效非空 ID 输出一行 `{"id","content"}`，不定义 NDJSON 版本。 |
| Hook payload | 由 Claude Code 拥有；hook 处理器防御性读取已观测字段，不写入版本化 hook 契约。 |
| `settings.json` 宿主配置 | Claude 拥有的 schema；本包只编辑自有字段并合并无关设置。 |
| CLI 人类可读输出与退出码 | 软件包行为，不是版本化 wire 协议；各命令的 JSON 结构随命令文档记录。 |
| 私有运行时状态和缓存 | 布局迁移保留用量账本和去重分页。派生用量视图和 Git 样本可以重建。 |

### 规范来源

权威类型与校验位于上表链接的源文件。封装、操作、事务与错误行为见[共享契约](../development/contracts.zh-CN.md)；字段语义见[指标定义](../DISPLAY_ITEMS.zh-CN.md)、[组合](../COMPOSITION.zh-CN.md)和[外观](../APPEARANCE.zh-CN.md)。本章拥有版本数字；功能指南链接到本章，不再重复。

## 自定义配置目录与环境变量

可通过 Claude Code 的 `CLAUDE_CONFIG_DIR` 选择自定义配置目录。

```bash
CLAUDE_CONFIG_DIR=/path/to/claude-config claude-statusline install
CLAUDE_CONFIG_DIR=/path/to/claude-config claude-statusline configure
CLAUDE_CONFIG_DIR=/path/to/claude-config claude-statusline config show
```

Windows PowerShell：

```powershell
$env:CLAUDE_CONFIG_DIR = 'C:\Path With Spaces\Claude 配置'
claude-statusline.cmd install
claude-statusline.cmd configure
claude-statusline.cmd config show
```

管理命令也支持显式 `--config-dir PATH`，并与渲染和 Hook 共用同一套目录选择规则。参见[配置目录与帮助](#配置目录与帮助)。

还支持以下运行状态位置覆盖：

- `CLAUDE_STATUSLINE_RUNTIME_DIR` 为用量、Git 样本及逐轮状态选择独立运行目录。布局迁移默认保留该目录，使用 `--runtime-dir TARGET` 可以另行审阅搬迁。
- `CLAUDE_STATUSLINE_SESSIONS_DIR`：覆盖 Claude Code 会话注册信息目录。
- 设置 `CLAUDE_STATUSLINE_RENDER_WORKER=0` 可为当前进程及子进程关闭 [Windows 渲染进程复用](../development/rendering.zh-CN.md#windows-main-refresh)。刷新间隔和独立的 Git、会话记录采集进程保持不变。

位置覆盖变量为空或仅含空白字符时，按未设置处理。切换运行目录或会话目录可能会暂时看不到既有会话状态。启动 Claude Code、安装和配置时，请使用相同的位置。

## 退出码

管理命令遵循以下约定：

- `0`：命令成功；`doctor` 没有 ERROR。
- `1`：`doctor` 至少发现一个 ERROR，或设置预检阻止了所请求的接入。
- `2`：参数解析失败，或已捕获的配置、所有权、安装操作校验失败。
- `130`：交互式 TUI 收到 Ctrl+C/SIGINT，终端已恢复且配置未保存。
- `128 + signal`：交互式 TUI 收到当前平台实际提供的终止信号，终端已恢复且配置未保存。

高频内部命令 `render`、`render-subagents`、`hook` 和 `slash-hook` 对损坏或无关输入采用静默容错，避免自身错误阻塞 Claude Code。
