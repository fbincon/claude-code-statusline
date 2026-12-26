# 条件显示、图标、颜色与 Powerline

[English](APPEARANCE.md) | **简体中文**

编辑器完整键位、预览与保存操作见[配置编辑器](EDITORS.zh-CN.md)。安装后，这些控件作用于当前显示草稿，并在任一编辑器保存后生效。

共享撤销／重做、当前文件比较、对齐修复审阅及样式／整组复用见[草稿历史与复用](DRAFT_HISTORY.zh-CN.md)。

## 配置外观

在**设置 → 外观**中选择状态栏主题或分隔符样式。按 Ctrl+E 打开显示项详情，编辑颜色及适用的条件规则。两个编辑器均用固定样例预览未保存的草稿。保存后改动生效，取消则保留已保存的配置。这些设置独立于 Claude 宿主主题、界面语言和 Client 预览背景。[设置分组](EDITORS.zh-CN.md#settings-groups)

<a id="main-session-label"></a>

## 主会话标签

在任一编辑器打开**设置 → 外观**。用**作用域标签**设置[显示时机](DISPLAY_ITEMS.zh-CN.md#display-scopes)。选中下方的字段并按 Enter，即可在当前显示草稿中调整样式。[设置分组](EDITORS.zh-CN.md#settings-groups)

| 字段 | 行为 |
| --- | --- |
| 主会话标签文字 | 最多 64 个 Unicode 码点。清空字段并按 Enter 后，使用状态栏语言的默认文案，例如简体中文的「主会话」。 |
| 主会话标签前景色 | 标签的文字颜色。在配色页选择**继承**以使用主题颜色。 |
| 主会话标签 Powerline 背景色 | 启用颜色的 Powerline 中，标签色块的背景。显式背景优先于连续行渐变。选择**继承**后使用当前 Powerline 外观。 |

先将配色候选应用到显示草稿，再保存。调整单个组件时，在组件列表按 Ctrl+E。主会话标签沿用全局分隔符、留白和装饰，不占用 Powerline 轮换色位。空间不足时优先保留主栏正文，省略标签。主栏没有正文时不显示标签。

在 CLI 中，将任一字段设为 `inherit` 可恢复继承。[标签选项与示例](reference/cli.zh-CN.md#main-session-label-options)

<a id="component-icons"></a>

## 组件图标

在**设置 → 格式 → 图标**中设置主栏和自定义子代理行共用的风格，也可在**快速配置 → 外观**中试用。图标风格独立于主题、分隔符及 Powerline 边界字形。[快速配置](SCHEMES.zh-CN.md#editor-quick-setup)

| 风格 | 显示效果 |
| --- | --- |
| 精选 `featured` | 在模型、工作目录和 Git 项上添加精选图标，例如 `🤖 claude-opus high`、`📂 src`。首次接入时如需初始化显示配置，默认使用此风格。 |
| 丰富 `rich` | 为每个有候选图标的组件使用首选字形。 |
| 简约 `compact` | 为适用组件使用一列符号，例如模型与推理强度使用 `✦`，Git 使用 `↗`。 |
| `legacy`、`unicode`、`ascii`、`off` | 原有的传统、Unicode、ASCII 和关闭模式。内置回退采用 `legacy`。 |

精选、丰富和简约风格根据现有行布局的余量添加自动图标。空间不足时，渲染器可以收起装饰图标，尽量保留正文。组件标签、数值、单位及生命周期状态保留各自含义。例如，任务耗时和子代理状态继续区分运行、完成及失败。终端变宽或变窄时，保存的风格保持原样。

在组件详情中，**图标预设**可覆盖该实例的全局风格。主栏和子代理行分开计数，共有 77 项支持**选择图标**，每项提供三个候选。点选的字形和**自定义图标**中输入的文字都是固定覆盖，继承的风格切到 ASCII 或关闭时仍会显示。将该覆盖设为 `inherit` 可跟随风格，清空并确认可隐藏图标。静态文字可手动设定图标，弹性留白没有图标控件。主栏任务总耗时及子代理两项状态组件在新风格中使用随状态变化的符号。[编辑器操作](EDITORS.zh-CN.md#formats-and-layouts)

组件图标使用 Unicode 字符，无需专用图标字体。具体字形和 Emoji 颜色取决于终端和字体。Emoji 本身通常占两列，后面再加一个空格。遇到缺字可换一个字形或切换到 ASCII 风格。要让已固定图标的实例也跟随 ASCII，可清除各自的覆盖。[CLI 命令](reference/cli.zh-CN.md#component-icons)

## 普通分隔符

**分隔符样式**同时作用于主栏和自定义子代理行。默认的 `classic` 在语义相同的相邻显示项之间用中点，组间或独立项之间用竖线。`compact` 在顶层单元之间统一使用中点。两种样式都保留显式组件组内部的空格。

下面的同一条英文子代理样例依次使用 `classic` 和 `compact`。

```text
⏱ 1m 18s · Explore | sonnet-5/high | Context 58% left | searching auth flow
⏱ 1m 18s · Explore · sonnet-5/high · Context 58% left · searching auth flow
```

升级后，已有的 `classic` 设置也会让子代理行在组间显示竖线。渲染器可以直接读取原有设置。要让主栏和子代理行的顶层单元都使用中点，请选择 `compact`。[分隔符和语义分组](reference/cli.zh-CN.md#分隔符和语义分组)

## 主题与逐项颜色

主题保留项目选择、顺序、格式、布局和采集偏好，切换主题也保留逐项覆盖。八种主题 ID 为 `classic`（既有外观）、`dark`（深色）、`light`（浅色）、`terminal`（终端 ANSI 色槽）、`ocean`、`ember`、`slate` 和 `blossom`；ocean、ember、slate 适合深色终端背景，blossom 适合浅色背景，分别提供普通显示和 Powerline 颜色角色。主题不会修改终端背景或安装字体。

```text
claude-statusline config set theme light
claude-statusline config item main model foreground '#205727'
claude-statusline config item main model background 'ansi:254'
claude-statusline config item subagent name foreground default
claude-statusline config item main model foreground inherit
claude-statusline config item main model background inherit
```

颜色支持 `inherit`、`default`、`ansi:N`（0–255）和六位 `#RRGGBB`；在 shell 中为十六进制颜色加引号。`inherit` 继承显示项的主题／语义色，`default` 明确恢复终端前景／背景，包括 Powerline 色块内部。JSON 用 `null` 保存继承，其余值为字符串；RGB 文本统一转成小写。

启用阈值变色时，警告／危险前景色覆盖逐项前景色，逐项背景保持。沿用 `threshold-colors`、`warning-threshold` 和 `critical-threshold` 控制这一行为。关闭颜色会同时关闭前景与背景；`palette ansi` 将自定义 RGB／扩展色量化为基础 ANSI 色槽，实际色槽颜色由终端决定。终端编辑器按终端报告的颜色能力适配预览。

启用颜色时，主栏标签和图标继承组件的字重和前景色，包括阈值颜色。数据源项（`external-value`、`github-pr`、`github-ci`）使用主题配色，覆盖前景色或使用渐变时仍保持加粗。

<a id="terminal-color-capability"></a>

## 终端颜色能力

setup、独立 `configure` 和 slash 打开的 TUI 使用同一能力策略，在打开输出终端后判断一次。`NO_COLOR` 和单色 `TERM` 优先，显式 `TERM`／`COLORTERM` 设置继续生效。没有显式选择时，已确认 VT 输出模式的 Windows TTY 使用 256 色序列；仅继承 `WT_SESSION`／`WT_PROFILE_ID` 不足以证明能力。未知能力回退到 16 色，非 TTY 输出无色；退出时恢复原始控制台模式。`doctor` 报告当前输出能力及原因。

以上描述发送的调色板，不保证每个控制台呈现 256 种不同颜色。原生编辑器主题和生产状态栏 RGB 输出保持不变。

终端编辑器使用终端默认前景与背景，页面、面板及分组标题使用终端 ANSI 青色加粗，快捷键加粗，说明保持普通字重。活动页签和选中项的可见内容反转默认颜色，并保留选择标记。界面随浅色或深色终端配置显示，独立于 Claude 已应用的主题。分组文字及左右横线使用相同的颜色与粗体。通知和行内快捷键保持加粗。无颜色输出省略颜色控制序列，8 色终端的亮色样例保留加粗强度。

样例预览使用当前终端背景和所选 `Palette`，标题显示当前选择。无色文字、颜色重置、空行和行尾空格使用终端默认色。渲染器按终端能力量化 RGB 样例，ANSI 样例使用终端配置的 ANSI 颜色。浅色终端中若 `Palette: default` 显得过淡，可在 Settings 比较 `Palette: ansi`；修改立即更新预览，保存后应用到实际状态栏。预览保留原有配色，使比较反映终端实际显示效果。默认色不支持、无色终端以及样例颜色不受支持时回退到默认文字。

## 条件显示

逐项设置不会自动启用显示项。请通过勾选或 `config enable context-used` 将它加入实际显示。

默认 `always` 不增加过滤，显示项仍沿用原来的数据缺失处理。条件在格式化和布局之前使用原始观测判断，因此百分比四舍五入、中文标签和数字缩写不会改变结果。隐藏后不残留分隔符或空行。

| 规则 | 支持的显示项 | 含义 |
| --- | --- | --- |
| `git-dirty` | 主状态栏 `git`、`git-changes` | 暂存、未暂存、冲突和未跟踪计数均确认是零时隐藏；复合 `git` 还要求领先／落后均为零且无上游丢失提示。Git 错误保留。 |
| `nonzero` | 主状态栏 `active-agents`、`task-progress` | 仅在完整有效观测确认零代理或空列表时隐藏；非空但全部完成的任务列表仍显示。 |
| `used-at-least` | 主状态栏 `context-used`、`context-remaining`、`five-hour-limit`、`weekly-limit`、`spend-limit`；子代理 `context-used`、`context-remaining` | 原始**已用**比例达到 `visibility-threshold` 时显示；阈值为 0–100 整数，初始值 70，不受显示“已用／剩余”的格式影响。 |

未知、过期、部分或不可用观测保留原来的表现，不视为零；到期额度仍沿用原来的省略规则。条件不会启用实时采集或增加采集器。可见性阈值与警告／危险颜色阈值相互独立。

主栏上下文数字、短条、可见性阈值和告警颜色跟随宿主使用的上下文比例。从 Claude Code 2.1.336 起，开启自动压缩且压缩窗口较小时，可能在较低的令牌数达到同一个**已用**阈值。子代理上下文和各项额度用各自的数据计算阈值。[上下文比例和完整容量](DISPLAY_ITEMS.zh-CN.md#context-percentages-and-capacity)

```text
claude-statusline config item main git visibility git-dirty
claude-statusline config item main active-agents visibility nonzero
claude-statusline config item main task-progress visibility nonzero
claude-statusline config item main context-used visibility-threshold 80
claude-statusline config item main context-used visibility used-at-least
claude-statusline config item subagent context-remaining visibility used-at-least
claude-statusline config item main git visibility always
```

## 图形指标

在任一编辑器的指标详情中，可为上下文和额度实例选择**指标显示方式**、**短条宽度**和**短条字符**。默认仍为数字；短条宽度为 4–20 格，默认 8 格。自动字符随 ASCII 图标设置使用 ASCII，否则使用 Unicode；不支持方块字符的终端可明确选择 `ascii`，无需颜色。

```bash
claude-statusline config instance main set context-remaining presentation bar
claude-statusline config instance main set context-remaining bar-width 8
claude-statusline config instance main set context-remaining bar-style ascii
```

使用 `config instance main list` 查询已有实例 ID；`subagent` 同样支持这些选项。适用类型为 `context-used`、`context-remaining`，以及仅主行支持的 `five-hour-limit`、`weekly-limit`、`spend-limit`。额度遵循实例的已用/剩余选项。隐藏普通标签时仍保留方向和百分比；短条表示观测水平，不表示经过时间或预测。缺失、无效或过期输入不会伪造为零；仅填充限制在 100%，有效超限额度保留数值。宽度适配可能裁剪或省略整个表示。

复制、配置方案和导入导出保留显示选项，不启用任何采集或来源。保存并重开后恢复选项，取消保留原配置。参阅[交付与兼容记录](development/history/deliveries/m4-m7-delivery.zh-CN.md)。

### 自适应指标

选择 `presentation adaptive` 时，固定行先缩短内置标签，再将短条缩至四格，随后退回数字，最后才按原有优先级省略。自适应额度开启标签时，即使只显示数字，也会保留五小时、每周等窗口的短标签。仍放不下时省略整个指标。自定义标签和图标保持完整，已手动关闭的标签继续隐藏。逐项 `max_width`、组件组和两个作用域使用相同规则。自动布局保留正常换行，仅对超出完整行宽的单位进行自适应。

自适应进度条及其数字回退沿用普通进度条的配色和警告／危险颜色。

```sh
claude-statusline config instance main set context-remaining presentation adaptive
```

样例解释与输入诊断会报告表示方式的缩减，保持“已用／剩余”和百分比的含义。[实现与验证](development/adaptive-row-scenarios.zh-CN.md#共享表示与最终着色)。

## 基础 Powerline

Powerline 默认关闭，启用后默认用 ASCII `>` 作为箭头分隔符。要显示实心箭头，请在运行 Claude Code 的终端配置中选择支持 Powerline 字形的字体，例如 **JetBrainsMono Nerd Font Mono**。[Nerd Fonts 下载](https://www.nerdfonts.com/font-downloads)。

```sh
claude-statusline config set separator-style powerline
claude-statusline config set colors on
claude-statusline config set powerline-separator arrow
claude-statusline config set powerline-glyph powerline
```

选择 `powerline` 字形时，前一色块有背景色且相邻背景色不同时使用 U+E0B0。开启首端装饰时，实心箭头方向相反（U+E0B2）。相邻背景同色、箭头所用的色块没有背景色或关闭颜色时，使用对应的 ASCII 箭头。如果终端显示方框或其他符号，请检查字体，或用 `claude-statusline config set powerline-glyph ascii` 切回 ASCII。也可以在[快速配置预览](SCHEMES.zh-CN.md#quick-setup-powerline)中试用两种字形。

每个可见显示项形成一个色块，复合项目保留内部内容。已开启的内边距及分隔字符计入行宽。主状态栏和子代理行适配宽度后，空间足够时保留相同的色块外观。自动行按整块换行，过长色块在完整字素边界拆分。行尾恢复终端样式。

## 色块控制与跨行配色

在任一编辑器中打开**设置 → Powerline**，或使用以下 CLI 选项。这些全局选项控制 Powerline 色块。Claude 的宿主选项 `padding` 控制主状态栏外围的留白。

| CLI 选项 | 可选值 | 默认 |
| --- | --- | --- |
| `powerline-padding` | `none`、`left`、`right`、`both`；选中侧各一个空格 | `both` |
| `powerline-separator` | `arrow`、`slash`、`bar`、`none` | `arrow` |
| `powerline-start-cap` | `on`、`off` | `off` |
| `powerline-end-cap` | `on`、`off` | `on` |
| `powerline-color-mode` | `semantic`、`continuous`、`restart` | `semantic` |

```sh
claude-statusline config set separator-style powerline
claude-statusline config set powerline-padding left
claude-statusline config set powerline-separator slash
claude-statusline config set powerline-start-cap on
claude-statusline config set powerline-end-cap off
claude-statusline config set powerline-color-mode continuous
```

`semantic` 保留按组件含义配色；`continuous` 将主题的六种颜色按可见色块跨实际输出行连续轮换；`restart` 每个实际输出行从第一种颜色重新开始。主栏与子代理栏独立计算。隐藏组件、范围标签和 spacer 不占颜色位置，重复实例各自算一个色块；spacer 两侧共享同一行序列。更改主题保留逐项颜色覆盖及阈值颜色优先级。如果轮换的继承背景与保留的前景相同（例如 ANSI 警告色碰到黄色背景），改用中性背景以保证文字可见；显式背景不变。

首尾装饰跟随分隔形状，首端反向。ASCII 使用 `>`／`<`、`/`／`\`、`|` 或无字形；Powerline 仅在合适的彩色边界使用箭头／斜线字形，否则用对应 ASCII。无色输出使用 ASCII 且不包含 ANSI 转义。字体支持由用户明确选择，不自动检测。

行宽变窄时，先缩减色块之间的空格。随后可缩短自适应指标、省略低优先级组件，或在完整字素边界裁剪过长文本。每段保留的色块在空间足够时绘制已开启的首尾装饰和外侧留白。相同缩进且未设显式对齐的各行，首个可见图标或文字从同一列开始。

窗口极窄时优先保证内容可读，必要时先减少外侧留白，再减少首尾装饰。选择 `powerline-separator none` 时没有边界字形。空行不画装饰。Claude Code 还会在主状态栏外部的两侧预留空间。实时主栏使用 Powerline 时，拟合会扣除这部分空间和宿主配置的 `padding`。[Claude Code 终端宽度](https://code.claude.com/docs/en/statusline#size-output-to-the-terminal)

## 静态组件渐变

在任一编辑器中打开组件外观字段，选择**前景渐变**或 **Powerline 背景渐变**。左右键轮换十一种预设与 `off`；Enter 打开可视色带及候选编辑页，支持逐色标修改，也可输入 2～5 个逗号分隔的 `#RRGGBB` 颜色。预设保存为展开后的颜色，导出配置不依赖后续预设变化。启用或关闭渐变都保留原有纯色配置。

```sh
claude-statusline config instance main set context-remaining foreground-gradient ocean
claude-statusline config instance main set context-remaining background-gradient '#112233,#445566,#778899'
claude-statusline config instance main set context-remaining foreground-gradient off
```

子代理实例与固定文本使用相同字段；spacer 不支持渐变。背景渐变在 Powerline 模式生效，不改变采集或外部来源权限。

使用等距色点进行 sRGB 通道线性插值。前景覆盖最终可见图标、标签和正文，背景覆盖拟合后的色块及 padding。裁剪或换行后，每个可见片段独立重新展开渐变；首末字素取端点色，只有一个字素时使用首色。按终端单元格定位，保持字素完整并保留链接。ANSI 调色板转换为可用颜色；无色输出保留纯文本。

告警与严重阈值前景优先于前景渐变。渐变背景采样色与文字色相同时使用中性背景。共享 Powerline 组由主实例决定整组背景，各成员前景独立，并保留成员未生效的背景设置。分隔符和端帽使用相邻色块最终边缘色，spacer 间隙保持终端默认背景。现有 semantic／continuous／restart 模式继续排列继承色，显式渐变在组件或色块内重新开始。

渐变背景与 RGB 告警／严重前景的对比度低于 3:1 时，背景改用中性色，保留告警前景；ANSI 颜色由终端主题定义，槽位相同时同样保护。

## 连续行背景

连续行背景为启用颜色的 Powerline 行绘制一条渐变，覆盖色块继承的背景色，包括 `powerline-color-mode continuous` 轮换得到的颜色。关闭行渐变即可看到轮换的色块。显式组件配色和逐项渐变仍会生效。

```sh
claude-statusline config set powerline-row-background-gradient lagoon
claude-statusline config set powerline-row-background-gradient off
```

该选项接受预设名称，或 2–5 个逗号分隔的 `#RRGGBB` 色标。

背景在可见性、宽度适配、分组和换行之后绘制。共享背景组作为一个色块；显式组件／主实例背景及独立背景渐变覆盖行渐变并打断连续区间。spacer 同样打断区间，对齐留白保持终端默认背景且不占渐变单元格。分隔符和端饰使用最终边缘颜色，告警前景与对比度保护继续有效。链接与完整字素保留。

在快速配置中，已启用的内置行渐变会随选择的主题更新。**实心箭头 + 连续配色**关闭行渐变，以显示轮换的色块。选择**恢复方案外观**可还原方案的设置。关闭颜色或改用非 Powerline 分隔符会暂停显示渐变。普通设置和 CLI 中的主题与行背景仍分开设置。参见[预览 Powerline 实心箭头](SCHEMES.zh-CN.md#quick-setup-powerline)。

## 可视选色与样例场景

在主题、前景、背景或渐变字段按 Enter 打开配色页。编辑组件时，先看标题中的字段名和实例，即使前景和背景都是“继承”，也能辨认正在修改哪种颜色。页面标明已保存值、显示草稿值和当前样例所用的候选。移动光标浏览色块，按 Enter 选定候选。按页脚显示的**应用到显示草稿**键（默认 Ctrl+S），再用显示**保存**键持久化。Ctrl+G 取消候选，外部编辑器也支持 Esc。

自定义颜色支持 `inherit`、`default`、`ansi:N` 和 RGB。渐变支持 2–5 个 RGB 色标、逐色修改、反转、增删色标及关闭，关闭时保留已存纯色。

新增主题为适合深底的 `ocean`、`ember`、`slate` 和适合浅底的 `blossom`；新增渐变为 `glacier`、`lagoon`、`flame`、`copper`、`steel`、`sage`、`petal`、`twilight`。终端背景继续独立设置。

设置页提供样例场景和预览宽度。Ctrl+V 切换场景，Ctrl+W 切换可用／40／80／120 列，Ctrl+N 推进预览行。选择**子代理已全部结束**，可预览最后一个子代理结束后的条件主标签。标题显示场景和实际宽度。这些选择仅保留在当前编辑会话，同样应用于候选预览和样例解释。样例不启动采集、命令或网络查询。

参见[可视选色与样例场景](#可视选色与样例场景)的当前行为及[历史实施与验证记录](development/history/deliveries/appearance-preview-diagnosis.zh-CN.md)。

## 实际终端捕获示例

[使用演示](SHOWCASE.zh-CN.md)提供当前不使用 Powerline 的场景变体。下方旧示例保留原安装包身份和固定样例数据，见[图片索引](images/README.zh-CN.md#conditional-appearance-captures)。它们是终端输出重建，不代表人工平台验收。

![Powerline](images/archive/python-era/appearance/native-dark-en.png)

![Item colors](images/archive/python-era/appearance/external-light-zh-CN.png)

逐项外观设置作用于实例，复制后可独立修改。文本与留白的规则见[组件组合](COMPOSITION.zh-CN.md)。

## 配置兼容与恢复

显示配置包含组件图标风格、Powerline 色块控制、可选的连续行背景及自适应呈现（`presentation: adaptive`）。编辑器协议传输完整草稿，须使用同一软件包的资源。运行时、生命周期、可移植封装、界面偏好与方案集合及导出版本分别独立演进。[协议与 schema 版本](reference/cli.zh-CN.md#协议与-schema-版本)

读取、预览、`setup --dry-run` 和 `install --dry-run` 保留原始字节。明确写入时会备份有改动的文件，并根据保存的图标风格选择所需的显示 schema。缺失的 Powerline 控制默认为两侧留白、箭头分隔、不启用起始端帽、有尾端帽和语义配色。省略的渐变与对齐保持关闭。校验会拒绝非法控制值与未来 schema，导入审阅可查看这些设置的变化。ASCII 风格对已知任务和代理状态使用不同的文字标记。

降级前先备份或导出当前显示设置，再使用当前软件包准备兼容的显示和 Profile 文件。具体步骤见[配置恢复与图标兼容](PACKAGE_MANAGEMENT.zh-CN.md#单独恢复配置)。

渐变从显示 schema 14 和编辑器协议 23 引入，新增主题从 schema 16 引入。选择性导入主栏或子代理区时会一并导入对应实例的渐变。方案复制与导出保留渐变。

## 相关指南

- [组件与布局](COMPOSITION.zh-CN.md)
- [内置显示方案](SCHEMES.zh-CN.md)
- [配置编辑器](EDITORS.zh-CN.md)
