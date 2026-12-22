<a id="完整显示方案"></a>

# 内置显示方案

[English](SCHEMES.md) | **简体中文**

在任一编辑器打开快速配置，按用途浏览内置方案，用同一份样例数据比较效果。查看改动后，可以放入草稿、保存到编辑目标，或者另存为命名方案。

## 区分方案、预设与 Profile

| 概念 | 用途与关系 |
| --- | --- |
| 内置完整方案 | 同时设置布局和全局外观的八套起点；展开为可编辑显示配置 |
| 原始预设 | 六种兼容起点；保留当前全局主题与分隔样式 |
| 命名显示方案（Profile） | 你保存的具名显示配置，可从上述任一起点建立，再用于分享或项目绑定 |
| 用户默认配置 | 独立保存的默认显示快照，项目没有匹配绑定时使用；Profile 后续编辑不会自动修改它 |
| 项目绑定 | 用户侧项目根目录到 Profile 的关联；不是另一份显示配置，也不授予来源权限 |

编辑器标题显示当前保存目标。参见[编辑目标、默认激活和项目匹配规则](PROFILES.zh-CN.md#选择编辑目标)。

<a id="editor-quick-setup"></a>

## 在编辑器中使用快速配置

在 `/statusline-configure-native` 或 `claude-statusline configure` 的设置页选择**内置方案 · 快速配置**，也可以按默认快捷键 **Ctrl+P**。上下键逐项浏览，左右键切换分组。高亮方案会加载只读样例。Tab 切换主栏与子代理，PgUp/PgDn 滚动详情。样例场景、宽度和翻行使用页脚显示的快捷键，默认分别是 Ctrl+V、Ctrl+W 和 Ctrl+N。

浏览时请看页脚的按键提示。默认按 **C** 对照进入前的草稿，再按一次或按 Enter 回到候选。按 **A** 打开**外观**，用左右键调整主题、颜色开关、调色板、分隔符或图标风格。完成后选择**返回浏览**。本次浏览中，手动调整随方案切换继续生效。选择**恢复方案外观**可清除手动调整，让各方案按各自的初始值显示。已启用的内置 Powerline 行渐变会随手动选择的主题更新。[组件图标](APPEARANCE.zh-CN.md#component-icons) · [连续行背景](APPEARANCE.zh-CN.md#连续行背景)

在候选上按 Enter 打开**查看改动**。审阅页标明显示配置将保存到哪里、原草稿是否还有待存改动，以及候选会替换哪些设置。选中保存一项后，可以滚动详情，查看受影响的绑定项目和将一并保存的待处理共享宿主设置。

在审阅页选择操作。

- **放入草稿**用候选更新显示草稿，有变化时可撤销。结果会提示是否还需保存，以及要按哪个键。
- 内置编辑器中的**保存并继续**、外部编辑器中的**保存并退出**，都会检查版本并写入上方显示的目标。原目标失效时，**放入草稿** → **选择保存目标**会先暂存候选，再打开目标选择器。取消选择后草稿仍待保存，可撤销以恢复原有修改。
- **另存为命名方案**使用新名称时，编辑器保留原目标和原草稿。结果会显示副本名和原草稿是否仍需保存。使用已有名称时，需核对受影响项目并确认覆盖。若覆盖正在编辑的方案，无改动的草稿会更新为刚保存的内容，有差异的未保存修改则保留在草稿中。

在外观页和审阅页按 Backspace 返回浏览。Ctrl+G 取消并保留进入快速配置前的草稿，外部编辑器也可按 Esc 取消。需要审阅和应用 Claude 接入时，使用独立的[首次设置向导](SETUP.zh-CN.md)。

<a id="quick-setup-powerline"></a>

### 预览 Powerline 实心箭头

选中**海洋双行**并打开**外观**，可以试用组合，也可以分别调整字形和配色。按 Tab 在主栏和子代理行之间切换样例。

- **实心箭头 + 连续配色**。开启颜色和 Powerline 箭头分隔符后，选中此操作并按 Enter。候选改用实心箭头，按可见色块轮换主题颜色，并关闭整行背景渐变。主题、色块布局和组件外观覆盖保持原样，包括逐项渐变。
- **字形与色块配色**。用左右键在 ASCII 和 Powerline 字形之间切换，或选择按组件含义配色、跨行连续配色或逐行重置。单独调整任一设置会保留当前行背景。

在同一次浏览中切换内置 Powerline 方案时，组合继续生效，更换主题也会保持行渐变关闭。原有预设会保留继承的自定义行渐变。选择**恢复方案外观**可恢复高亮方案的原始字形、配色和渐变。

在支持 Powerline 字形的终端中检查预览，再决定是否保存。下次重新套用完整方案时，从该方案的默认外观开始，内置 Powerline 方案默认使用 ASCII。重启 Claude Code 会继续使用已保存的显示配置。需要复用调整后的方案时，可选择**另存为命名方案**。参见[字体设置与 ASCII 回退](APPEARANCE.zh-CN.md#基础-powerline)。

## 内置方案

下方八套完整方案会展开为可编辑的实例、布局和外观设置。表中行数是配置的行数，包含已禁用的条目。实际显示的行取决于数据与可用宽度，以预览为准。

| 分组 | 方案 | ID／可分享 JSON | 主栏布局 | 适合查看 |
| --- | --- | --- | --- | --- |
| 日常与窄屏 | **日常紧凑** | [`daily-development`](../examples/schemes/daily-development.json) | 2 行 | 将模型、目录、Git、上下文和任务耗时放在紧凑的一行。第二行的会话费用默认关闭。 |
| 日常与窄屏 | **海洋双行** | [`powerline-daily`](../examples/schemes/powerline-daily.json) | 2 行 | 上行显示项目，下行显示上下文、任务耗时及观测到的费用。使用海洋主题和 Powerline 行渐变。 |
| 日常与窄屏 | **浅色双行** | [`light-readable`](../examples/schemes/light-readable.json) | 2 行 | 同样的双行布局，改用浅色主题与柔和渐变。适合浅色终端背景。 |
| 日常与窄屏 | **窄屏自适应** | [`narrow-terminal`](../examples/schemes/narrow-terminal.json) | 自动 | 显示短目录、自适应上下文及任务耗时。子代理行显示状态、名称、上下文和耗时。 |
| 多代理 | **代理速览** | [`agent-focus`](../examples/schemes/agent-focus.json) | 2 行 | 显示任务耗时、上下文、Git，以及观测到的运行状态、进度和代理数量。隐藏已完成项，保留失败项。 |
| 多代理 | **代理工作台** | [`agent-workbench`](../examples/schemes/agent-workbench.json) | 2 行 | 使用联动活动组和岩灰主题，最多六条代理行。窄屏优先保留代理状态、名称、耗时和任务。 |
| 额度与费用 | **额度速览** | [`quota-watch`](../examples/schemes/quota-watch.json) | 3 行 | 显示五小时与每周额度、重置时间，以及有观测的费用或缓存数据。缺失或过期额度会省略。 |
| 额度与费用 | **额度与费率** | [`quota-cost`](../examples/schemes/quota-cost.json) | 4 行 | 额度与重置时间分列，另设上下文及支出、费用及费率两行。使用余烬主题和 Powerline 行渐变。 |

内置方案保留输出语言、子代理启用状态和 Git 比较基线，按选中方案重建子代理行条目。实时活动需要单独启用采集。预览使用固定样例，无需授权数据来源或调整 Claude 偏好。内置方案更新后，下次选择时会使用新定义，已经保存的副本仍使用各自的显示设置。

如果想使用方案的组件和颜色，同时采用紧凑分隔符，可以在保存前调整分隔符。这会暂停显示 Powerline 背景，普通前景色及适用的前景渐变仍然生效。[使用演示](SHOWCASE.zh-CN.md)也提供不使用 Powerline 的变体。

<a id="原有预设"></a>

### 原有预设

这六种预设沿用当前主题、分隔符、颜色和目录样式，并重建所选组件、布局和逐项选项。可以通过预览判断当前宽度能显示哪些信息。

| 分组 | 预设 | ID | 主栏布局 | 适合查看 |
| --- | --- | --- | --- | --- |
| 沿用主题 | **极简四项** | `minimal` | 自动 | 模型、目录、剩余上下文和任务耗时。 |
| 沿用主题 | **开发明细** | `developer` | 2 行 | 上行显示模型、目录、Git，下行显示上下文、累计用量、耗时和费用。 |
| 沿用主题 | **多代理简表** | `multi-agent` | 2 行 | 主栏显示开发信息和上下文，子代理行最多六条，隐藏已完成项。 |
| 沿用主题 | **会话统计** | `monitoring` | 3 行 | 额度和重置时间、缓存详情、会话和 API 统计。 |
| 布局示例 | **左右分栏** | `left-right` | 1 行 | 模型与 Git 靠左，上下文靠右。子代理的状态与名称靠左，耗时靠右。 |
| 布局示例 | **数字对照** | `repeated-metrics` | 1 行 | 使用完整和紧凑两种格式显示同一份输入 token 观测。 |

## CLI 与分享

```sh
claude-statusline config preset daily-development --dry-run
claude-statusline config preset daily-development
claude-statusline config set theme dark
claude-statusline config set separator-style compact
claude-statusline config enable session-cost
```

CLI 预设应用修改用户默认，并要求当前程序已接入且拥有 Claude 配置。接入前保存请使用 `setup`。编辑器保存遵循页面显示的用户／方案／项目目标。

下载上表链接的 JSON 文件，审阅后使用单方案导入／导出命令：

```sh
claude-statusline config profile import daily-development.json --dry-run
claude-statusline config profile import daily-development.json
claude-statusline config profile activate daily-development
claude-statusline config profile export daily-development my-scheme.json
```

生成的文件使用单方案格式和各自保存设置所需的显示 schema，不包含项目绑定、采集开关、宿主偏好或外部能力授权。导入会保存为命名方案，之后可单独激活或绑定。旧采集所用的方案文件保有原始格式及产物身份。[协议与 schema 版本](reference/cli.zh-CN.md#协议与-schema-版本) · [首次设置图库](images/setup-appearance/README.zh-CN.md) · [自适应场景图库](images/adaptive-row-scenarios/README.zh-CN.md)

## 相关指南

- [命名方案与项目绑定](PROFILES.zh-CN.md)
- [外观](APPEARANCE.zh-CN.md)
- [配置编辑器](EDITORS.zh-CN.md)
