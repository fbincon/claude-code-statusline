<a id="显示方案与项目绑定"></a>

# 命名方案（Profile）与项目绑定

[English](PROFILES.md) | **简体中文**

外部数据源的注册、授权、刷新、诊断及分享边界见[扩展指南](EXTENSIONS.zh-CN.md)。

保存完整的命名显示方案，并在多个项目间复用。打开任一配置编辑器，选择 **设置 → 显示方案与项目**，或按 **Ctrl+O**。示例预览不会修改已保存设置。

命名显示方案（Profile）保存你的显示配置；内置完整方案和原始预设提供起点，用户默认配置独立保存，项目绑定选择 Profile。[概念对照](SCHEMES.zh-CN.md#区分方案预设与-profile)。

## 选择编辑目标

编辑器默认打开工作目录匹配的方案，无绑定时使用用户默认。顶部显示编辑目标、匹配根目录和共享绑定数。方案列表初次打开时选中当前目标，并区分当前目标与光标高亮项。按高亮行提示执行操作。草稿有未保存修改时，切换前请核对当前和目标方案及各自的共享项目数，再选择保存、放弃或取消。默认选中取消。

进入方案列表、从子页返回或按刷新键时，两个编辑器都会读取已保存方案。另一编辑器重命名方案后，只要该方案仍存在，列表就会按 ID 保留选择。外部编辑器检测到当前列表有变化时会提示重读。填写表单或核对确认页时保留正在审阅的内容，保存时检查开始编辑时的修订。

选择方案列表中**用户默认**下方的**配置生效目标**，可以核对草稿保存位置与当前项目实际使用的已保存显示。例如，在绑定**开发**方案的项目中选中**用户默认**后，保存会更新默认显示，该项目继续使用**开发**方案。用方向键或 Page Up/Down 翻阅详情，按页面提示的刷新键重新核对已保存方案，再用 Ctrl+G 返回草稿。外部编辑器也可用 Esc 返回。参见[保存及并发改动比较](EDITORS.zh-CN.md#保存取消与恢复)。

项目路径被截断时，选中绑定后按 Tab，或从绑定的操作页打开**查看完整项目路径**。翻阅完整路径后用 Ctrl+G 返回。

```sh
claude-statusline configure
claude-statusline configure --user
claude-statusline configure --profile "日常开发"
claude-statusline configure --project "/work/project"
```

保存命名方案，会更新所有绑定项目使用的显示配置。需要独立副本时，选择**当前显示另存为并绑定**。确认前核对方案名和解析后的项目根目录，长路径可用 Page Up/Down 翻阅。确认后，显示副本和绑定一起保存。仍有共享宿主字段待存时，按编辑器的常规保存键写入。

如果另一个编辑器在本次读回前改了绑定，结果页会指出刚保存的副本和项目当前目标。你可以把草稿留在本次会话中，按稳定 ID 继续编辑刚保存的副本，或明确打开项目当前目标。选择其他目标时，会再次确认是否替换保留的显示草稿。尚未保存的宿主设置会保留。

普通绑定或解绑会写入项目关联。如果项目解析到不同目标，界面会指出已落盘的绑定和保留下来的显示草稿原属哪个方案。你可以继续编辑原方案，核对放弃范围后载入项目现有目标，或保留草稿稍后选择。延后选择时可再按保存键打开目标选择。解绑后，项目可能继承上级绑定或使用用户默认。即使两份显示内容相同，也应核对界面显示的解析根及方案。

通过**当前显示另存为**覆盖正在编辑的同名方案后，查看哪些显示改动已写入，以及哪些共享宿主字段仍待保存。如果写入的候选与保留的草稿不同，先复核其余显示差异。重命名保留方案 ID。新名称已存在时，请换一个名称。

删除前须先解除该方案的项目绑定。如果要删除正在编辑的方案，确认页默认选中取消。确认后，磁盘上的方案已删除，编辑器仍按原方案名标明草稿来源，此时尚无保存目标。你可以继续编辑并另存新名，也可以选择其他目标，再确认放弃保留的显示草稿。需要在关闭后保留这份内容时，请先另存副本。

**载入默认草稿**会复制方案供审阅，普通保存后才生效。用户默认是独立快照：以后修改命名方案不会自动改变默认设置。现有 `config set`、`config preset`、`config import` 和 `config reset` 继续操作用户默认；重置不会删除个人方案库。

方案包含输出语言、组件实例和选项、布局、颜色及子代理显示设置。界面语言、采集开关、两个编辑器的安装偏好及 Claude 宿主偏好不在其中。编辑器中的宿主字段仍属于用户级设置，复制或导入方案不会复制它们。

## CLI 方案管理

```sh
claude-statusline config profile list
claude-statusline config profile save "日常开发"
claude-statusline config profile preview "日常开发" --width 80
claude-statusline config profile rename "日常开发" "开发"
claude-statusline config profile activate "开发"
claude-statusline config profile export "开发" ./development.profile.json
claude-statusline config profile import ./development.profile.json --dry-run
claude-statusline config profile import ./development.profile.json --name "导入方案"
claude-statusline config profile delete "导入方案"
```

CLI `save` 复制已保存的用户默认，不读取编辑器未保存草稿。编辑器的**当前显示另存为**保存当前显示草稿。名称区分大小写，去除首尾空白并进行 NFC 规范化，允许 1–128 个 Unicode 码点，不允许控制字符；ID 与名称独立。

覆盖同名方案或符合条件的导出文件须指定 `--overwrite`。请选择独立的导出文件。[受保护的导出目标](reference/cli.zh-CN.md#export-destinations)

导入支持 `--name` 和 `--dry-run`。预演只验证并输出候选显示配置。检查及管理命令支持 `--json`。选择其他用户配置目录时，将 `--config-dir PATH` 放在 `config` 后面。

## 绑定项目根目录

```sh
claude-statusline config project bind "/work/project" "开发"
claude-statusline config project list --json
claude-statusline config project resolve "/work/project/src" --json
claude-statusline config profile save "独立方案" --bind "/work/other"
claude-statusline config project unbind "/work/project"
```

根目录已绑定其他方案时，须使用 `--overwrite` 明确替换。另存为和绑定在同一次事务中提交。绑定保存在用户配置中，不读取项目可执行配置。

解析选择当前目录最深的已注册祖先根目录，使用原生真实路径和目录身份，处理符号链接别名及大小写敏感卷。`/work/project-old` 不会误匹配 `/work/project`。Worktree 按独立根目录处理；位于已绑定根之外时需要显式绑定，无须查询 Git 或托管服务。

主状态栏及所有子代理行使用所属会话目录，不按各代理的工作目录选择不同方案。未绑定、目录不可用、路径别名冲突或方案缺失时回退用户默认；更深根目录的方案缺失时，不会悄悄改用父目录方案。`project resolve` 和[真实输入诊断](DIAGNOSTICS.zh-CN.md)会解释选择原因。

移动项目后，请解除旧路径并绑定新根目录。绑定的方案可以启用自定义子代理行并设置其外观。所有项目共享 `install --subagent-renderer` 选择的宿主接入方式。项目关闭自定义行时，由 Claude 或已有的渲染器继续绘制。数据采集由独立的安装偏好控制。

## 文件、冲突与恢复

保存命名方案或绑定项目时，程序按需创建方案集合文件。当前生效的布局决定方案集合以及独立的用户默认文件的位置。参见[配置文件](reference/cli.zh-CN.md#配置文件)。

每个保存目标分别记录标签选项、全局图标风格、逐项风格和固定字形。标签覆盖及图标风格决定各方案所需的显示格式，也会检查禁用实例的图标风格。集合限制为 128 个方案、512 个绑定和 32 MiB。参见[协议与 schema 版本](reference/cli.zh-CN.md#协议与-schema-版本)。

单方案导出格式为 `claude-code-statusline-profile`，采用当前单方案版本，包含名称和显示设置，不包含项目路径或内部方案 ID；导出会移除本机来源绑定（`source.binding`），仅保留 hint；传输大小上限为 1 MiB。它与现有还包含工具宿主设置的 `claude-code-statusline` portable 配置包不同，请使用对应导入命令。

写入复用安装锁、revision 检查、不可变备份和恢复日志。并发修改会拒绝旧草稿，请重新读取并核对。保存响应丢失时，先刷新已保存状态，再进行下一次写入。损坏方案库保留原文件并明确报错，渲染则安全回退。

早于 Profile 功能的版本读取用户默认配置。支持 Profile 的软件包回退时会核对所有已保存方案的显示格式，包括未绑定项目的方案。若有未完成事务，请先使用新版恢复，再准备兼容的显示文件。[配置恢复与回退](PACKAGE_MANAGEMENT.zh-CN.md#单独恢复配置)

## 选择性导入

在 portable 导入审阅中按 **S** 选择范围。初始为空；空格勾选，Enter 返回差异审阅，F 恢复完整导入，A 接受候选草稿，随后单独保存。在**显示方案与项目**中选择**选择导入到当前草稿**，可复用单方案文件。当前编辑目标及共享项目提示保持不变。

CLI 使用对应文件格式的入口：

```sh
claude-statusline config import display.json --select theme,palette --dry-run
claude-statusline config import display.json --select main --profile Work
claude-statusline config profile import scheme.json --select subagent,statusline_language --project /path/to/project --dry-run
```

`--select` 接受下列逗号分隔的键。

`main`、`subagent`、`use_colors`、`palette`、`theme`、`directory_style`、`separator_style`、`scope_labels`、`scope_label_style`、`powerline.row_background_gradient`、`powerline_glyph`、`powerline.padding`、`powerline.separator`、`powerline.start_cap`、`powerline.end_cap`、`powerline.color_mode`、`statusline_language`、`formatting.model_name`、`formatting.number_format`、`formatting.labels`、`formatting.icons`、`formatting.allowance`、`formatting.reset_format`、`formatting.reset_timezone` 和 `formatting.thresholds`。

选择 `scope_labels` 可导入主会话标签的显示时机。选择 `scope_label_style` 则整组导入文字和颜色，包括继承值。阈值也按完整一组选取。

主区选择完整替换实例、组、布局及指标设置；子代理选择完整替换模板和显示控制。ID 按作用域隔离：主区和子代理同名合法，整体替换作用域会保留内部引用，不与保留的另一作用域冲突。源文件中的重复 ID 和缺失引用在选择前即被拒绝，即使其所在部分未被选中。

实际应用选择性导入会写入目标，并要求本工具拥有已安装的状态栏；`--dry-run` 不要求。`--user`、`--profile NAME_OR_ID`、`--project PATH` 最多指定一个；省略时使用用户默认。项目目标沿用现有解析规则，包括回退到用户默认。命名目标保留名称、ID 与绑定，JSON 结果说明目标及共享项目。选择性方案导入更新该目标，不能与 `--name` 或 `--overwrite` 混用；原有完整方案导入仍创建命名副本。

未选择设置及其本地来源绑定保留；导入区域清除本地绑定，来源注册和权限始终不导入。选择性导入保留 host 设置、界面语言和告警阈值，只有显式选择显示阈值才会修改后者。预览、取消和无效输入不写入；并发保存导致旧版本事务被拒绝。

## 样例场景

`config profile preview NAME --scenario warning --width 80` 使用固定样例观测预览已保存方案。省略 `--scenario` 时用正常样例。JSON 包含场景、设置来源、宽度和所用内边距。参见[方案预览参数](reference/cli.zh-CN.md#方案与项目)。

## 自适应指标与连续背景

宽度适配规则、Powerline 背景及兼容方案参见[布局指南](COMPOSITION.zh-CN.md#自适应指标与连续背景)。

## 相关指南

- [内置显示方案](SCHEMES.zh-CN.md)
- [配置编辑器](EDITORS.zh-CN.md)
- [草稿历史与复用](DRAFT_HISTORY.zh-CN.md)
