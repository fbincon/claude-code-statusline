# Claude Code Statusline 使用指南

[English](USER_GUIDE.md) | **简体中文** · [文档中心](README.zh-CN.md)

本指南说明安装、编辑器操作、日常配置、可选实时指标及恢复。 新安装从[快速开始](#快速开始)进入；完整键位与编辑流程见[配置编辑器](EDITORS.zh-CN.md)。[使用演示](SHOWCASE.zh-CN.md)提供完整操作流程；准确命令语法与文件格式见 [CLI 参考](reference/cli.zh-CN.md)。

| 任务 | 专题指南 |
| --- | --- |
| 安装并接入 Claude Code | [安装与接入](#安装与接入) · [首次设置](SETUP.zh-CN.md) |
| 首次运行 | [快速开始](#快速开始) · [首次设置](SETUP.zh-CN.md) |
| 选择配置方式 | [编辑器、向导与 CLI](#选择配置入口) |
| 从方案或配方开始 | [完整方案](SCHEMES.zh-CN.md) · [常用配置配方](#常用配置配方) |
| 布局、颜色与草稿复用 | [组件与布局](COMPOSITION.zh-CN.md) · [外观](APPEARANCE.zh-CN.md) · [草稿历史与复用](DRAFT_HISTORY.zh-CN.md) |
| 跨项目分享设置 | [方案与项目绑定](PROFILES.zh-CN.md) |
| 理解任务和测量值 | [任务详情](TASK_DETAILS.zh-CN.md) · [指标定义](DISPLAY_ITEMS.zh-CN.md) |
| 添加来源 | [扩展](EXTENSIONS.zh-CN.md) |
| 诊断接入或输出问题 | [故障排查](#故障排查) · [输入诊断](DIAGNOSTICS.zh-CN.md) |
| 升级、回退或恢复 | [版本管理](PACKAGE_MANAGEMENT.zh-CN.md) |

配置保存在当前用户目录，项目绑定可选择命名显示方案。渲染读取 Claude 输入、本地 Git、transcript 和状态，不发网络请求或使用模型 token；明确的来源刷新单独执行。问答向导使用模型回合。

通用单行 CLI 示例适用于 Bash、Zsh 和 PowerShell。Windows 使用 `claude-statusline.cmd`，或用 Node 调用已安装的 JavaScript 入口绝对路径。`<CLAUDE_CONFIG_DIR>` 是所选配置目录的占位符。省略显式参数时，使用 `CLAUDE_CONFIG_DIR`。环境变量未设置、为空或仅含空白字符时，使用 `~/.claude`。

当前使用 TypeScript npm 分发；已有 Python 环境可保留用于显式回退，见[升级](#升级)。开发与构建步骤见[开发指南](development/README.zh-CN.md)。

## 文档导航

- **开始使用**
  - [快速开始](#快速开始)
  - [功能概览](#功能概览)
  - [运行要求](#运行要求)
  - [安装与接入](#安装与接入)
  - [选择配置入口](#选择配置入口)
  - [语言与保存行为](#语言与保存行为)
- **配置**
  - [常用配置配方](#常用配置配方)
  - [终端编辑器](#终端编辑器)
  - [会话内编辑器（Client）](#原生配置编辑器)
  - [`/statusline-config` 问答向导](#statusline-config-问答向导)
  - [查找显示项与审阅导入](#查找显示项与审阅导入)
  - [组件组合](#组件组合)
  - [格式、布局与预设](#格式布局与预设)
  - [快速配置、文本编辑与说明](#快速配置文本编辑与说明)
  - [Unicode 文本与终端列宽](#unicode-文本与终端列宽)
  - [设置与配置文件](#设置与配置文件)
- **理解与诊断**
  - [理解显示数据](#理解显示数据)
  - [`doctor` 诊断](#doctor-诊断)
  - [故障排查](#故障排查)
  - [修复接入偏好](#repair-installation-preferences)
  - [退出码](#退出码)
  - [当前边界](#当前边界)
- **维护**
  - [升级](#升级)
  - [迁移安装布局](#migrate-installation-layout)
  - [卸载](#卸载)
  - [备份与回滚](#备份与回滚)
- **附录**
  - [相关文档](#相关文档)

## 快速开始

准备 Node 22 或 24、npm 和 Claude Code CLI，在交互式终端运行。Windows 将下列 `claude-statusline` 命令改为 `claude-statusline.cmd`；完整平台与宿主条件见[运行要求](#运行要求)。

```text
npm install --global --ignore-scripts @fbincon/claude-code-statusline
claude-statusline setup --dry-run
claude-statusline setup
```

<a id="在受信任终端重启-claude-code然后"></a>

确认 setup 的接入结果后，**在受信任终端重启 Claude Code**，再运行：

```text
claude-statusline doctor
```

后续调整显示时，在 Claude 中打开 `/statusline-configure-native`，或在终端运行 `claude-statusline configure`。按 Ctrl+P 浏览内置方案，高亮即可查看样例，再按 Enter 查看改动并选择保存方式。详见[编辑器操作](EDITORS.zh-CN.md)。

首次设置的 TTY 条件、预演、分阶段保存与恢复见[首次设置](SETUP.zh-CN.md)；离线安装、直接 `install` 及已有接入冲突见[安装与接入](#安装与接入)。

## 功能概览

[条件显示、逐项颜色、主题与 Powerline](APPEARANCE.zh-CN.md)说明共享设置、原始观测规则和迁移恢复。

主栏支持 65 个主栏指标，子代理行支持 15 个子代理指标，两个作用域均支持文本和弹性留白，默认启用 10 个主栏条目和 5 个子代理条目。两个编辑器均按 Main、Subagents、Layout、Settings 的顺序显示四页，并提供固定样例预览、格式设置、八套完整显示方案与六种原有预设，以及可移植 JSON 文件。

主栏显示主会话数据，各子代理行显示自己的任务数据；任务计时包含子代理工作和主代理收尾。[显示项与指标定义](DISPLAY_ITEMS.zh-CN.md)说明数据来源、作用域、缺失观测和指标边界。

## 运行要求

| 平台 | 环境 |
| --- | --- |
| Linux | Node 22.x 或 24.x，x64 |
| Windows 10/11 | Node 22.x 或 24.x，x64 |
| macOS 14+ | Node 22.x 或 24.x，Intel / Apple Silicon |

准备 Claude Code CLI 和 npm，验证工具链固定为 npm 11.19.0。Git 字段和源码构建需要 Git。Windows ARM 设备使用模拟 x64 Node；原生 Windows ARM64 与 32 位运行时暂不在支持范围。安装包已包含原生依赖，无需 Python 或编译器。

六项既有验证缺口仍未验证；接受范围与历史发布决策见[测试与验收](development/testing.zh-CN.md#known-validation-gaps)。

| 功能 | Claude Code 版本条件 |
| --- | --- |
| 主栏、CLI、终端编辑器、问答向导 | 旧版或未知版本仍可使用，缺失数据省略 |
| 通过命令回调自定义子代理行 | 2.1.205–2.1.322、2.1.326–2.1.332 |
| 通过 AgentRow Mod 自定义子代理行 | 2.1.326+ |
| 子代理生命周期 hooks | 2.1.205+ |
| 自定义子代理行中的显式强度 | 2.1.214–2.1.322、2.1.326+ |
| 带参数 slash 命令的本地执行、外部入口 | 2.1.258+ |
| 会话内 Client 编辑器 | 2.1.287+ |
| 原生计时及高级实时指标采集 | 2.1.289+ |

外部启动器在 Linux 使用 tmux 或 GNOME Terminal，在 macOS 使用 tmux 或 Terminal.app，在 Windows 使用系统新控制台。其他终端环境可直接运行终端编辑器。升级或降级跨过功能门槛后，重新运行 `install` 和 `doctor`。

## 安装与接入

### 安装 npm 包

```text
npm install --global --ignore-scripts @fbincon/claude-code-statusline
```

如需从 npm 安装指定正式版，在包名后加 `@VERSION`，版本取所选标签去掉开头的 `v`。安装软件包与接入 Claude 分两步。确认 npm 命令目录位于 PATH。Windows 的 npm 包装入口为 `.cmd` 和 `.ps1`，Claude 接入绑定绝对 Node 可执行文件及 JavaScript 入口。

### 离线安装

从发行列表选定准确的正式版标签，将该标签的四件发布文件下载到同一目录。它们包括 `fbincon-claude-code-statusline-VERSION.tgz`、可重建的 `claude-code-statusline-VERSION-source.tar.gz`、`build-manifest.json` 和 `SHA256SUMS`。当前 TypeScript 版本的包和源码归档从固定版本的 GitHub Release 下载；`build-manifest.json` 和 `SHA256SUMS` 可从 GitHub 或 Gitee Release 获取。Python 时代版本仍在 GitHub 与 Gitee 两端保留全部附件。安装前核验 `SHA256SUMS` 列出的三个文件。[GitHub 发行列表](https://github.com/fbincon/claude-code-statusline/releases) · [Gitee 发行列表](https://gitee.com/fbincon/claude-code-statusline/releases)

在 Linux 的示例中，将 `VERSION` 替换为所选标签的版本号。

```bash
sha256sum -c SHA256SUMS &&
  npm install --global --offline --ignore-scripts "./fbincon-claude-code-statusline-VERSION.tgz"
```

macOS 使用 `shasum -a 256 -c SHA256SUMS` 校验。PowerShell 用 `Get-FileHash -Algorithm SHA256 -LiteralPath FILE` 逐项与 `SHA256SUMS` 比较。摘要一致后用相同的 npm 参数安装已验证的本地 tgz。从源码构建时，使用 Release 的可重建源码附件。[源码构建](development/README.zh-CN.md#从源码构建与安装)

### 接入 Claude Code

确认 npm 命令目录位于 PATH。新安装建议先按[快速开始](#快速开始)运行引导式设置，完整过程见[首次设置](SETUP.zh-CN.md)。直接接入可用以下命令：

```text
claude-statusline --version
claude-statusline install --dry-run
claude-statusline install
claude-statusline doctor
```

Windows 使用 `claude-statusline.cmd`，或明确的 Node/JavaScript 入口。随后在受信任终端重启 Claude Code，加载安装的插件和命令。如需引导式预览和接入审核，使用[首次设置](SETUP.zh-CN.md)。

### `install` 会做什么

安装器将本工具拥有的状态栏命令、计时及子代理 hooks、配置 skills 和兼容的编辑器接入合并到用户配置中，保留无关设置与 hooks。实际修改前创建备份，并通过原子写入保存；重复安装是幂等的。

全新安装将产品文件集中存放到所选 Claude 目录中的 `claude-statusline/`。Claude 继续管理自己的设置、技能目录、插件注册表和缓存。既有安装在显式迁移前继续使用当前布局。参见[配置路径](reference/cli.zh-CN.md#配置文件)。

所选目录没有显示文件、Profile 库、安装绑定、本工具的技能归属标记或可核验的卸载备份，且 Claude 的主栏和子代理行均未设置状态栏命令时，直接安装会保存**精选**图标风格。清除全部接入痕迹后，该目录可能会被视为首次安装。重装和升级会保留已有图标设置，包括没有显示文件的老安装所用的传统风格。已有安装可以在**设置 → 格式 → 图标**中试用其他风格，也可以运行 `claude-statusline config set icons featured`。[组件图标](APPEARANCE.zh-CN.md#component-icons)

没有保存偏好时，两个编辑器入口默认启用。显式参数优先于已保存偏好，已保存偏好优先于默认值。不兼容的接入会暂挂，保留偏好。全新安装默认关闭原生计时和高级实时采集。用 `install --native-timing` 单独开启原生计时，或用 `install --live-metrics` 默认同时开启两项。已有的有效内边距、刷新间隔和 Vim 指示器选项会保留。首次安装默认每秒刷新。[采集选项](#可选实时状态)

### 安装前预览

`claude-statusline install --dry-run` 列出将改动的文件、受影响的 Claude 设置、备份范围、计划执行的插件操作以及重启要求。例如只有一个自有技能需要刷新时，即使 `settings.json` 无需修改，预演也会列出技能文件。预演还会展示生效的计时、实时采集和数据源自动刷新选项，标出仍待宿主核验的操作，保留文件原样。

应用已审阅的变更时，以相同选项再次执行 `install`，将 `--dry-run` 替换为预演给出的 `--expected-revision REV`。目标变化后须重新预演。参见[安装与卸载参数](reference/cli.zh-CN.md#安装与诊断)。

如果所选 Claude 目录绑定的是同版本的另一份构建，请在重新接入前核对登记的安装和当前文件清单，安装器会要求提供这次审核的修订值。另有资源归属冲突时，仍须按对应情况明确使用 `--force`。

预览如报告偏好文件损坏、schema 较新或权限不符，请先处理所提示的文件。显式安装参数及 `--force` 都会保留该文件。参见[修复接入偏好](#repair-installation-preferences)。

### 处理已有 statusline 或同名 skill

第三方状态栏设置或同名 skill 冲突会在写入前阻止安装。请先检查具体冲突，确实要替换这些资源时才使用 `claude-statusline install --force`。Native 命令及插件身份冲突需要解决归属。强制接管时登记的原主状态栏可以在解除接入时另行审阅还原。参见[卸载](#卸载)。

保留第三方子代理 renderer 时，先运行 `claude-statusline config set subagent-statusline off`，再运行普通 `install`。安装参数与归属规则见 [CLI 参考](reference/cli.zh-CN.md#安装与诊断)。

### macOS 安装与验证边界

macOS 使用相同 npm 包和安装流程，包内包含 Intel 与 Apple Silicon 原生依赖。外部桌面启动器支持 Terminal.app，有可用 tmux 时优先使用 popup。SSH 或无图形桌面的会话使用终端编辑器或 CLI。

当前示例见[使用演示](SHOWCASE.zh-CN.md)，[图片索引](images/README.zh-CN.md)按软件包与平台区分当前及历史捕获。已有会话内 Client 输入限制与主栏、终端编辑器分别记录，见[焦点检查](#macos-鼠标报告与-client-焦点)。

## 选择配置入口

| 入口 | 适用场景 |
| --- | --- |
| `claude-statusline setup [--dry-run]` | [引导式显示预览与接入审核](SETUP.zh-CN.md) |
| `/statusline-configure-native` | [在当前 Claude 会话内配置](#原生配置编辑器) |
| `/statusline-configure` | [从 Claude 启动受支持的外部终端](#外部终端入口-statusline-configure) |
| `claude-statusline configure` | [直接在当前终端配置，包括 SSH](#独立交互式-tui) |
| `/statusline-config` | [使用 Claude 模型回合进行问答配置](#statusline-config-问答向导) |
| `claude-statusline config ...` | [精确设置或自动化配置](reference/cli.zh-CN.md#配置命令详解) |

各入口共享用户配置。两个编辑器同时打开时分别保留草稿，旧草稿无法覆盖已保存的新 revision。

## 语言与保存行为

| 设置 | 影响范围 | 保存时机 | 随显示草稿取消？ |
| --- | --- | --- | --- |
| 界面语言 | CLI、编辑器和向导提示 | 设置中立即保存；`--language` 仅覆盖当前调用 | 否 |
| 状态栏语言 | 内置输出标签、已知状态和样例 | 编辑器随显示保存；CLI 明确写入 | 是，仅限尚未保存的显示修改 |
| Claude 宿主偏好 | Claude 自身外观与行为 | 单独 Apply | 否 |

<a id="native-editor-preview"></a>

<a id="原生编辑器预览"></a>

<a id="会话内编辑器预览"></a>

<a id="v130a2外部-tui-与会话内-client"></a>

### 界面语言

语言代码为 `en`（英文）、`zh-CN`（简体中文）、`zh-TW`（繁体中文，台湾）、`zh-HK`（繁体中文，香港）、`ja`（日语）、`ko`（韩语）、`es`（西班牙语）、`fr`（法语）、`de`（德语）、`pt-BR`（巴西葡萄牙语）、`ru`（俄语）、`id`（印度尼西亚语）。语言由用户明确选择，不跟随系统区域设置；代码区分大小写，支持 `pt-BR`，`pt` 和 `pt-br` 不是别名；左右方向键按此顺序循环切换。旧 `zh-Hant` 参数及配置继续接受并映射到台湾；读取不改写文件，显式保存与导出使用 `zh-TW`。

成品运行范围为 `^22.0.0 || ^24.0.0`；源码开发与可复现发布构建仍固定 Node 24.21.0/npm 11.19.0。升级后重新运行 `claude-statusline install` 并重启 Claude Code，以更新编辑器协议及配套资源；当前版本见 [CLI 参考](reference/cli.zh-CN.md#协议与-schema-版本)。降级前通过当前软件包的恢复流程还原升级前的兼容显示备份；若旧版不支持所选语言，先将界面语言和状态栏语言设为英文，再恢复该备份。

CLI、终端编辑器和会话内 Client 默认英文。在设置页选择**界面语言（立即保存）** → **English / 简体中文 / 繁體中文（台灣） / 繁體中文（香港） / 日本語 / 한국어 / Español / Français / Deutsch / Português (Brasil) / Русский / Bahasa Indonesia**。两个编辑器与 CLI 共用此偏好，与 Claude 自身的主题和语言设置独立。

```text
claude-statusline config language show
claude-statusline config language show --json
claude-statusline config language set zh-CN
claude-statusline config language set en
claude-statusline config language reset
claude-statusline --language zh-CN configure
claude-statusline --language en config --help
```

前两行读取已保存偏好；`--json` 输出稳定的偏好对象。`reset` 保存英文。可选的 `--language` 放在子命令前，仅在当前调用中覆盖已保存偏好，不写入文件；使用该参数打开的编辑器仍可在设置页保存新的语言。独立配置目录示例：`claude-statusline config --config-dir /path/to/config language set zh-CN`。

切换立即保存，保留当前页面、选中字段、搜索、输入内容和显示草稿，重新计算终端布局并绘制翻译文字。保存／取消继续只控制显示修改；语言写入失败时保留上一次语言并显示错误。其他窗口在重开或执行现有重新加载操作时读取新偏好。任一语言下均可搜索稳定 ID、全部十二种语言的名称与说明，以及自定义标签。

`/statusline-config` 和 `/statusline-configure` 的菜单说明采用安装技能时已保存的界面语言。切换语言后，在同一配置目录运行 `claude-statusline install` 并重启 Claude Code，即可刷新这两条说明。保留原语言的说明也不影响命令使用。会话内编辑器和任务查看器在注册命令时读取界面语言。

界面语言在当前布局中使用独立的偏好文件。缺失或无效偏好回退英文。显式 set/reset 会备份并修复程序支持的损坏文件。重装、升级、普通卸载、显示 reset、预设及可移植导入／导出均保留此独立偏好。参见[界面语言文件](reference/cli.zh-CN.md#共享界面偏好)。

界面语言不改变实际状态栏样例／输出。模型名称、路径、分支、命令、ID、配置值和自定义标签保留原值。模型问答向导每次读取界面偏好，并使用 CLI 提供的翻译说明；机器可读目录保留英文基准元数据及稳定 ID。

### 状态栏语言

独立的显示选项默认 `en`。在任一编辑器选择**状态栏语言（随显示设置保存）**，选项始终为 **English / 简体中文 / 繁體中文（台灣） / 繁體中文（香港） / 日本語 / 한국어 / Español / Français / Deutsch / Português (Brasil) / Русский / Bahasa Indonesia**。预览立即采用草稿语言；保存时与其他显示设置一起持久化，取消则放弃修改。实际输出在下次刷新时生效，无需重启 Claude。

例如，界面使用西班牙语、输出使用巴西葡萄牙语。以下显式 CLI 写入分别保存两个设置：

<!-- docs-example: guide-language -->

```text
claude-statusline config language set es
claude-statusline config set statusline-language pt-BR
claude-statusline config show --json
```

同时控制主栏和全部自定义子代理行。翻译内置短语及已知生命周期／权限／强度／缓存／审核值；未知值、用户标签／图标、模型名称、路径、分支及任务／工具名称保留原文。数字、货币、`K/M`、`d/h/m/s`、`tok/s`、Git、PR 等技术单位保持原样。null 标签继承翻译后的默认标签，空标签隐藏标签，自定义标签优先。

`statusline_language` 属于当前显示 schema，参与 revision、预览及可移植导出。读取或导入历史 v1–v5 默认英文，不改写源文件；显式保存先备份再迁移。预设保留语言，完整导入采用文件语言；选择性导入仅在勾选显示语言时修改它，显示 reset 恢复英文。`--statusline-language` 仅是完整 `config apply` 调用中的可选参数；完整调用还需提供条目选择，并要求本工具接管已安装状态栏。省略该参数保留当前值。单独修改语言请使用 `claude-statusline config set statusline-language <代码>`（见 [状态栏语言参考](reference/cli.zh-CN.md#状态栏语言)）。界面偏好和运行观测继续独立。

降级到不支持所选语言的版本前，先运行 `config language reset` 和 `config set statusline-language en`，将两种语言恢复为英文，并重新安装匹配的原生资源。当前显示 schema 与界面偏好 schema 独立演进；当前编辑器协议会拒绝新旧前后端混用。当前版本见[协议与 schema 版本](reference/cli.zh-CN.md#协议与-schema-版本)。

<a id="常用配置配方"></a>

## 常用配置配方

`config set-items` 替换完整的启用集合；`config enable`／`config disable` 只增删单个条目，不改动其他条目。简单自动布局中重新启用原已禁用条目会追加到末尾；需要精确顺序时使用 `order` 或 `set-items`。

### 精简开发视图

<!-- docs-example: guide-recipes -->

```bash
claude-statusline config set-items model-with-effort current-dir git context-remaining task-timer
claude-statusline config set directory-style home
claude-statusline config set separator-style compact
```

### 只保留限额与 token

```bash
claude-statusline config set-items five-hour-limit weekly-limit spend-limit tokens
```

### 显示项目、本机和两种上下文百分比

<!-- docs-example: guide-context -->

```bash
claude-statusline config enable project-name hostname context-used
```

保留默认上下文条目时会同时显示 `Context N% left`、`Context N% used` 和模型的完整窗口大小。本地会话使用 Claude Code 2.1.336 或更新版本时，开启自动压缩后按自动压缩窗口计算百分比。只显示一个比例时，可用 `disable context-remaining` 或 `disable context-used`。[上下文比例和完整容量](DISPLAY_ITEMS.zh-CN.md#context-percentages-and-capacity)

### 关闭颜色，适配基础终端或日志录制

```bash
claude-statusline config set colors off
```

### 使用标准 ANSI 色而不是 24 位 RGB

```bash
claude-statusline config set colors on
claude-statusline config set palette ansi
```

### 临时隐藏一个条目，之后追加恢复

```bash
claude-statusline config disable tokens
claude-statusline config enable tokens
```

注意第二条命令会把 `tokens` 追加到末尾，而不是恢复它之前的位置。需要恢复精确位置时使用 `order` 或重新运行 `set-items`。

<a id="恢复出厂显示配置但保留安装"></a>
<a id="reset-display-defaults-while-keeping-the-installation"></a>

### 恢复显示与宿主默认值但保留安装

`config reset` 恢复内置显示默认值，包括传统图标。本工具接管安装时，还会恢复默认的宿主 padding、刷新间隔和 Vim 指示器。已绑定项目继续使用各自的 Profile。

```bash
claude-statusline config reset
claude-statusline config show
```

<a id="terminal-editor"></a>

## 终端编辑器

`claude-statusline configure` 与 `/statusline-configure` 打开相同的终端 TUI，共享配置、键位与保存行为。完整操作见[配置编辑器](EDITORS.zh-CN.md)。

<a id="独立交互式-tui"></a>

### 独立入口：`claude-statusline configure`

在 Claude Code 外的真实终端中运行：

```text
claude-statusline configure
```

Windows 使用 `claude-statusline.cmd configure`。要求当前 CLI 接管安装、配置有效、stdin/stdout 为 TTY，最低 64×18。详见[打开条件](EDITORS.zh-CN.md#open-an-editor)与[完整键位](EDITORS.zh-CN.md#keyboard-controls)。

<a id="外部终端入口-statusline-configure"></a>

### 外部入口：`/statusline-configure`

在 Claude Code 中无参数运行 `/statusline-configure`，需 2.1.258+ 和受支持的启动器。它与会话内入口独立启用，见[安装组合](#编辑器安装组合与兼容性)。保存、取消或错误会返回原会话中的简短结果；启动器及超时条件见[打开编辑器](EDITORS.zh-CN.md#open-an-editor)。启动失败时可直接在终端运行 `claude-statusline configure`。

在任一编辑器打开「设置 → 界面 → 快捷键」。在列表里用左右方向键选择共用或单独为某一端改键。按 `?` 查看按键适用的页面或处理冲突。也可以直接运行 `claude-statusline config shortcuts show save` 查看各页的保存键。[自定义快捷键](EDITORS.zh-CN.md#customize-keyboard-shortcuts) · [预览或迁移快捷键](reference/cli.zh-CN.md#shortcut-commands)

<a id="external-tui-sections"></a>
<a id="外部-tui-的分组与页面层级"></a>

### 终端编辑器的分组与页面层级

内容和固定样例预览分区显示，底部提示随当前操作变化。详见[终端页面区域与底部提示](EDITORS.zh-CN.md#terminal-page-regions-and-footer)。

<a id="外部终端配色"></a>

### 终端编辑器配色

界面跟随终端默认前景／背景；预览采用所选显示调色板。详见[终端颜色](EDITORS.zh-CN.md#terminal-colors)与[颜色能力](APPEARANCE.zh-CN.md#terminal-color-capability)。

<a id="原生配置编辑器"></a>

## 会话内编辑器（Client）

`/statusline-configure-native` 在当前 Claude Code session 内打开 Client TUI，不另开终端。它与外部 `/statusline-configure` 共用配置、目录、catalog、互斥规则和原子保存服务，各自保留草稿。正式版默认启用两者；安装完成后在受信任终端重启 Claude Code。

### 打开、导航与编辑

```text
/statusline-configure-native
```

先点击 Client 正文再用键盘。Esc 由宿主管理，取消字段用 Ctrl+G。详见[打开条件](EDITORS.zh-CN.md#open-an-editor)与[完整键位](EDITORS.zh-CN.md#keyboard-controls)。

### 保存、冲突与恢复

保存拒绝旧 revision，冲突时保留草稿。详见[保存、取消与恢复](EDITORS.zh-CN.md#save-cancel-and-recover)。macOS Client 交互仍未验证，见[焦点检查](#macos-鼠标报告与-client-焦点)。

### 页面层级与分页

页面、字段分页和底部提示随面板尺寸及输入状态变化。详见[Client 分页与底部提示](EDITORS.zh-CN.md#client-pagination-and-footer)。

### 预览背景与颜色

Client 跟随 Claude 已应用主题，预览底色是独立界面偏好。详见[Client 预览底色](EDITORS.zh-CN.md#client-preview-background)。

### 编辑器安装组合与兼容性

没有已保存偏好时，`claude-statusline install` 默认启用两个入口。要明确选择组合：

| 安装组合 | 命令 |
| --- | --- |
| 两个入口 | `claude-statusline install --native-editor --experimental-slash-tui` |
| 仅会话内 Client | `claude-statusline install --native-editor --no-experimental-slash-tui` |
| 仅终端编辑器 | `claude-statusline install --no-native-editor --experimental-slash-tui` |
| 基础接入，不安装两个 TUI 入口 | `claude-statusline install --no-native-editor --no-experimental-slash-tui` |

稳定入口 `/statusline-configure` 为兼容已有脚本保留 `--experimental-slash-tui` 参数名。Windows 使用 `claude-statusline.cmd`，也可用 Node 调用安装后 JavaScript 入口的绝对路径。两个编辑器各有独立偏好。显式编辑器参数优先于已保存的偏好，已保存偏好优先于默认值。在 Claude 中主动禁用的原生插件在重装后继续保持禁用。需要更改时，使用单独的宿主插件选项。参见[插件启用设置](reference/cli.zh-CN.md#plugin-enablement)。

| Claude Code 版本 | 外部 `/statusline-configure` | 会话内 `/statusline-configure-native` |
| --- | --- | --- |
| 2.1.287+ | 默认启用 | 默认启用 |
| 2.1.258–2.1.286 | 默认启用 | 暂挂 |
| 更低或版本无法识别 | 暂挂 | 暂挂 |

表中默认仅适用于未明确关闭的入口。不兼容的入口不阻止基础安装或另一入口，显式启用也保留偏好并暂挂。升级或降级宿主后重新运行 `install` 和 `doctor`；支持恢复后按偏好重新接入，只有工具记录的暂挂才自动恢复。暂挂期间使用 `claude-statusline configure`、`claude-statusline config ...` 或 `/statusline-config` 向导；向导使用模型回合。

## `/statusline-config` 问答向导

无参数运行 `/statusline-config`，按问答选择主栏、子代理条目和显示选项。向导使用 Claude 模型回合，保留仍启用条目的相对顺序，将新条目追加到末尾；全部选择完成后调用一次原子 `config apply`，中途取消不保存。

升级后，请针对所选 Claude 配置目录重新运行 `claude-statusline install`，再重启 Claude Code 加载匹配的技能。

向导修改所选 Claude 配置目录中的用户默认配置。绑定命名方案的项目继续使用各自显示配置，宿主设置仍在该目录内共用。管理方案及项目绑定时，使用编辑器的目标选择器或终端 `config profile`／`config project` 命令。向导先读取已保存的界面语言、当前设置和两份条目目录，以当前值为起点，将较多选项拆成有界问答页，并在翻页时保留已有答案。某页的“本页全不选”仅清空该页条目，明确的“保留当前值”选项保留已保存值；取消或仍有未解决答案时不执行最终保存。

重复指标、text／spacer 实例、分组或主行对齐规则需要使用支持实例的编辑器，或明确的 instance／group／alignment 命令。向导在提问前检测这些结构，停止且不修改它们；接入尚未安装或其他工具拥有子代理 renderer 时也停止。向导表单以外的外观设置保持不变；当前主题及高级外观选项以命令帮助或编辑器为准。

提问前，向导读取目标摘要，并为最后一次 `config apply` 保留审阅修订。后端在锁内复核该修订，检查已保存显示、共用宿主字段、安装归属和项目绑定。审阅过期时，原选择仍可在对话中查看，便于和新快照核对。保存成功后，向导读回设置，报告已保存的显示及当前项目采用的方案。参见 [CLI 审阅与保存](reference/cli.zh-CN.md#config-target-review)。

支持的带参数操作为 `show`、`list-items`、`set-items`、`enable`、`disable`、`order`、`subagents`、`set`、`apply`、`item`、`instance`、`group`、`alignment`、`layout`、`preset`、`import`、`export`、`language`、`reset`：

```text
/statusline-config set-items model-with-effort current-dir git context-remaining task-timer
/statusline-config show
```

在 2.1.258+ 且 hooks 启用时，由本地 hook 执行以上操作，不进入模型回合；旧版、未知版本或 hook 被禁用时，通过 skill 使用模型回合。slash 与终端 CLI 共用这些操作的解析，包括受支持的 dry-run 和结构审阅参数。`profile`／`project` 管理仍使用终端 CLI 或编辑器；slash 不接受任意终端命令，也不接受前置 `--config-dir`。详见 [slash 执行范围](reference/cli.zh-CN.md#slash-命令支持范围)。

配置本工具请使用本工具的命令；Claude 内建 `/statusline` 可能将 `statusLine.command` 替换为其他实现。

<a id="item-discovery-import-review"></a>

<a id="查找项目与审阅导入"></a>

## 查找显示项与审阅导入

Main/Subagents 用 `/` 搜索、选择分类筛选并查看逐项详情。筛选时可勾选或设置格式，排序需先清除筛选。完整搜索规则与只读条件说明见[查找显示项](EDITORS.zh-CN.md#find-items-and-inspect-requirements)。

Settings 导入先与未保存草稿比较，接受只写入草稿，随后单独保存。取消保留原草稿；详见[导入审阅与导出](EDITORS.zh-CN.md#presets-import-review-and-export)。CLI 导入的安装前提与预演示例见[预设与可移植配置](#预设与可移植配置)。

## 组件组合

Main 和 Subagents 显示已配置实例；每个副本独立设置格式、颜色和显示条件。文本与弹性留白用于符号及左右布局，默认显示不变。详见[组件与布局](COMPOSITION.zh-CN.md)，包含完整快捷键、实例 CLI、迁移与降级恢复。

<a id="formatting-layout-presets"></a>

<a id="格式布局与预设v160"></a>

## 格式、布局与预设

设置页可调整模型名、数字、标签、图标、剩余额度或使用比例、重置时间样式及风险颜色。可统一设置格式，也可按 Ctrl+E 单独调整一个实例。保存前请检查预览。[显示选项参考](reference/cli.zh-CN.md#显示与宿主选项)

精选、丰富和简约图标风格按行宽余量显示。你也可以给某个实例选定字形，例如为模型选 `🤖`，或输入自己的图标。[图标风格与预设](APPEARANCE.zh-CN.md#component-icons)

阈值默认关闭，warning-threshold 默认 70、critical-threshold 默认 90，警告必须低于严重阈值。

```bash
claude-statusline config set model-name short
claude-statusline config set number-format grouped
claude-statusline config set threshold-colors on
```

风险颜色默认关闭，警告 70%、严重 90%，始终按实际使用比例判断，包括显示剩余额度时。缺失观测保持不可用，零值保留，过期额度及重置数据会隐藏。

<a id="显式布局与子-agent-显示条件"></a>

### 显式布局与子代理显示条件

`config layout auto` 按可用宽度折行。`config layout explicit` 按组件顺序接收以逗号分隔的行。排序时换行随原实例或分组保留，显式布局在已分配的行内适配内容。用 `config item main|subagent TYPE_ID OPTION VALUE` 按显示项类型设置。要修改指定副本，用 `config instance main|subagent set ID OPTION VALUE`。可设置标签、图标、优先级（0–100）、最大宽度（2–10000 或 `none`）和格式。输入 `inherit` 可清除文字或格式覆盖。[换行与 CLI 布局](COMPOSITION.zh-CN.md#explicit-row-boundaries)

```bash
claude-statusline config set-items model current-dir context-used
claude-statusline config layout explicit model,current-dir context-used
claude-statusline config item main model priority 100
claude-statusline config item main current-dir max-width 32
claude-statusline config set subagent-hide-completed on
claude-statusline config set subagent-row-limit 6
claude-statusline config set subagent-task-max-width 48
```

`subagent-visibility` 接受 `all` 或 `running`。行数和任务宽度设为 `none` 时恢复默认值。行数上限为 `0` 时隐藏 Claude Statusline 管理的全部自定义行。

设置正整数上限后，AgentRow Mod 先为符合条件的顶层任务分配名额，再为嵌套任务分配。`subagent-hide-completed` 关闭时，成功完成的任务可以使用其他合格行剩下的名额。选中的行仍按宿主顺序显示。顶层行占满名额时，打开父代理也可能看不到子行。[子代理行规则](reference/cli.zh-CN.md#子-agent-行与三种作用域)

### 预设与可移植配置

[方案目录](SCHEMES.zh-CN.md)收录八套完整方案和六种原有预设。两者都会重建显示组件、布局和逐项覆盖，并按用途优先保留关键信息。完整方案还会设置全局外观，原有预设沿用当前主题、颜色、调色板、目录和分隔符设置。

所有预设都保留输出语言、界面语言、宿主设置和采集选择，保存前可继续编辑。`--dry-run` 只输出已验证的草稿。导入接受可移植文件和兼容的仅显示配置文件。仅显示文件会保留当前刷新选项。

实际的 `config preset` 与 `config import` 写入会随草稿保存宿主设置，因此要求本工具接管已安装状态栏；请先运行 `claude-statusline install`。`--dry-run` 与 `config export` 不需要归属。

<!-- docs-example: guide-preset-import -->

```bash
claude-statusline config preset developer --dry-run
claude-statusline config export statusline.json
claude-statusline config import statusline.json --dry-run
```

`install` 建立归属后，省略 `--dry-run` 即可保存预设或导入：

```bash
claude-statusline config preset developer
claude-statusline config import statusline.json
```

可移植文件用于共享显示设置及工具管理的 padding、刷新和 Vim 选项。先导出到独立文件，用 `--dry-run` 校验导入，再执行导入。`--overwrite` 只允许替换符合条件的导出目标。显示设置、Profile 和快捷键导出遵循相同的目标检查。[传输格式](reference/cli.zh-CN.md#portable-import-export) · [受保护的导出目标](reference/cli.zh-CN.md#export-destinations)

### 两种编辑器中的格式与布局操作

Main/Subagents 用 Ctrl+E 设置逐项格式，Layout 设置自动／显式分行及行边界。完整操作见[格式与布局](EDITORS.zh-CN.md#formats-and-layouts)，组件、分组和对齐规则见[组件与布局](COMPOSITION.zh-CN.md)。保存、取消和结果核对见[保存与恢复](EDITORS.zh-CN.md#save-cancel-and-recover)。

### Claude 宿主偏好独立应用

Client Settings 中 Claude 偏好独立 Apply；显示 Save/Finish 不隐式应用这些偏好。详见[Claude 偏好独立应用](EDITORS.zh-CN.md#claude-preferences-apply-separately)。

<a id="phase-5-预览安装"></a>
<a id="phase-5-正式版安装"></a>

<a id="quick-setup-and-explanation"></a>

## 快速配置、文本编辑与说明

### 快速配置

在 `/statusline-configure-native` 或 `claude-statusline configure` 的设置页选择**内置方案 · 快速配置**，也可按默认快捷键 **Ctrl+P**。预览随高亮方案更新，选择保存方式前可以对照进入前的草稿。参见[快速配置](SCHEMES.zh-CN.md#editor-quick-setup)。

### 文本输入

Client 的 Esc 由宿主管理。光标编辑、长度限制和粘贴注意事项见[文本输入](EDITORS.zh-CN.md#text-input)。

### 示例说明

Ctrl+E 后选择“配置与示例说明”，查看草稿设置如何影响固定样例；它不读取真实会话或启用采集。详见[样例预览与说明](EDITORS.zh-CN.md#sample-preview-and-colors)。

## Unicode 文本与终端列宽

换行、截断和文本删除保留完整字素，实际字形取决于终端和字体。详细列宽与截断规则见[组件与布局](COMPOSITION.zh-CN.md#unicode-text-and-terminal-widths)。

## 设置与配置文件

### 显示与宿主选项

通过 Settings 或 `config set OPTION VALUE` 调整外观、目录、分隔符、作用域标签、刷新和子代理可见性。宿主选项 `padding`、`refresh-interval`、`hide-vim-mode-indicator` 要求当前接入归属本工具。完整值域与默认值见[选项参考](reference/cli.zh-CN.md#显示与宿主选项)。

在**设置 → 外观**中可选择主会话标签的显示时机，并调整文字和颜色。默认在当前会话有活动子代理时显示，最后一个结束后在下次刷新时隐藏。[主会话标签](APPEARANCE.zh-CN.md#main-session-label)

`refresh-interval event` 只随 Claude 事件刷新。使用 `claude-statusline config set refresh-interval 1` 可以请求每秒刷新。Claude Code 可能合并事件或取消尚未完成的命令，因此屏幕读数仍可能跳秒。[宿主刷新机制](https://code.claude.com/docs/en/statusline#when-the-status-line-updates)

### 配置文件

使用 CLI 或编辑器修改当前配置。显示、方案、来源许可和编辑器偏好在各布局中都有独立文件。例如，原生编辑器偏好保存在 `claude-statusline/config/native-editor.json`，旧布局使用 `claude-statusline-native.json`。查找文件前先核对当前布局，恢复旧备份前核对版本兼容性。参见[配置文件](reference/cli.zh-CN.md#配置文件)和[版本兼容步骤](#版本兼容)。

### 自定义配置目录与环境变量

管理命令使用 `--config-dir`；对于 `config`，该参数位于操作前：

```text
claude-statusline config --config-dir /path/to/claude-config show
claude-statusline configure --config-dir /path/to/claude-config
```

显式目录优先于 `CLAUDE_CONFIG_DIR`。省略参数时使用环境变量，环境变量未设置、为空或仅含空白字符时使用 `~/.claude`。显式传入空值或纯空白值会报错。启动 Claude Code 和管理接入时，请使用同一目录。[环境变量及 shell 示例](reference/cli.zh-CN.md#自定义配置目录与环境变量)

## 理解显示数据

### 可配置显示项

查询受支持的 ID 和当前启用状态：

```text
claude-statusline config list-items
claude-statusline config subagents list-items
```

在编辑器中选择条目或按 ID 启用。下表列出常用的可选主栏条目。

| 分组 | 可选 ID |
| --- | --- |
| 身份与会话 | `project-name`、`hostname`、`version`、`session`、`agent` |
| 运行模式 | `fast-mode`、`thinking`、`vim-mode` |
| 仓库 | `pr`、`repo`、`worktree` |
| 上下文与用量 | `context-used`、`cost`、`prompt-cache` |

完整目录、宿主要求和缺值处理见[常用可选主栏条目](DISPLAY_ITEMS.zh-CN.md#常用可选主栏条目)、[主栏显示项](DISPLAY_ITEMS.zh-CN.md#主栏显示项)和[子代理显示项](DISPLAY_ITEMS.zh-CN.md#子-agent-显示项)。脚本查询见[目录命令](reference/cli.zh-CN.md#可配置显示项)。

### 主状态栏显示含义

[Git 标记](DISPLAY_ITEMS.zh-CN.md#git-markers)与 [Token 字段](DISPLAY_ITEMS.zh-CN.md#token-fields)解释主栏各项含义。排查 `Git!` 时，见 [Git 故障排查](#git-信息缺失或显示-git)。

<a id="任务计时预览"></a>
<a id="任务计时"></a>
<a id="prompt-计时标记"></a>

#### 任务总耗时与执行耗时

`task-timer` 显示任务总耗时，`task-active-timer` 显示执行耗时。详见[计时定义、标记与可用性](DISPLAY_ITEMS.zh-CN.md#timer-definitions)。

如需显示执行耗时，在 Claude Code 2.1.289+ 上执行以下命令。

```text
claude-statusline install --native-timing
claude-statusline config enable task-active-timer
claude-statusline doctor
```

改变采集器接入后重启 Claude Code。执行耗时仍未显示时，先检查 `doctor` 的接入结果，再按[执行耗时的观测要求](DISPLAY_ITEMS.zh-CN.md#timer-definitions)核对覆盖情况。

<a id="子-agent-行与三种作用域"></a>

### 子代理行与三种作用域

子代理行显示单个任务。理解主栏和代理行上的同名字段时，见[显示作用域](DISPLAY_ITEMS.zh-CN.md#display-scopes)。行缺失或被第三方接管时，见[子代理行排查](#子-agent-行不显示或发生所有权冲突)。

任务未提供显式强度时，子代理 `model-with-effort` 和 `effort` 默认用 `~` 标记符合条件的会话观测。将实例的**会话强度回退**设为**关闭**，即可只显示该实例的显式强度。[强度来源及有效期](DISPLAY_ITEMS.zh-CN.md#会话强度回退)

### 可选实时状态

采集与显示选择是两个步骤。先开启高级实时采集和原生计时，再选择需要的字段。

```text
claude-statusline install --live-metrics
claude-statusline config enable run-state permission-mode active-agents task-progress last-tool
claude-statusline doctor
```

重启 Claude Code 加载采集器。其他采集条目为 `ttft`、`output-rate`、`prompt-input-tokens`、`prompt-output-tokens`、`prompt-cost`，通过任一编辑器或 `config enable` 选择。它们都不在默认启用集合中，实时采集需 Claude Code 2.1.289+，只启用编辑器不会开启采集。

`install --live-metrics` 默认同时开启高级实时采集和原生计时。加上 `--no-native-timing` 可关闭计时。`install --no-live-metrics` 默认同时关闭两项。加上 `--native-timing` 可保持计时开启。普通重装保留已保存的选择。缺失实时观测时显示 `—`，有限覆盖或最近观测可附 `*`。采集口径和请求覆盖见[指标定义](DISPLAY_ITEMS.zh-CN.md#实时状态项)，采集问题见[运行诊断](development/live.zh-CN.md)。

`branch-diff` 是独立的默认未选中项，数据来自本地 Git，无需原生采集器。使用 `claude-statusline config enable branch-diff` 选择，再通过 `claude-statusline config set branch-diff-base auto` 或安全的本地 Git ref 设置已提交分支比较。它不包含未提交工作树修改，也不 fetch 远程，详见[分支与已结束代理定义](DISPLAY_ITEMS.zh-CN.md#分支基准与已结束代理)。

## `doctor` 诊断

```text
claude-statusline doctor
```

Doctor 检查 Node、PATH、命令和资源归属、Hooks、宿主兼容性、启动条件及配置。技能检查对比已安装正文与内置模板。宿主检查校验 padding、刷新间隔和 Vim 指示器选项。

检查受管插件时，请分别查看产品偏好、Claude 内的禁用选择、兼容性、注册及资源核验。注册和缓存说明磁盘上的安装情况，会话加载和使用则需要实际 Claude 会话的证据。

Doctor 会报告私有偏好文件的权限问题，并检查实际生效的运行和缓存目录，包括外置位置。探测写入能力时，在已有目录中创建并删除私有临时文件。缺失的目录只报告，原有设置和偏好文件保持原样。请在实际 Claude 会话中打开编辑器，检查 GUI 焦点和交互。

脚本可使用 `claude-statusline doctor --json`。分享故障报告时使用 `claude-statusline doctor --redact`。报告给出每项诊断的原因、下一步操作与探针影响。若已有需要检查的状态栏输入，请运行 `diagnose`。参见[诊断报告与分享](DIAGNOSTICS.zh-CN.md#diagnostic-report-and-sharing)。

`[OK]` 表示通过，`[WARN]` 仍可能返回 0，存在 `[ERROR]` 时返回 1。接入过时先运行 `install`，再运行 `doctor` 并重启 Claude Code。归属冲突先检查具体目标，再决定是否使用 `--force`。偏好问题请按[独立修复流程](#repair-installation-preferences)处理。

已有显示配置文件时，schema 检查报告程序支持的版本，例如 `[OK] display config schema: v17`。有效旧文件改为提示，例如：

```text
[WARN] display config schema v4 is valid and will migrate to v17 on the next configuration save
```

此警告不会迁移文件：诊断与读取保留原字节，实际配置保存才备份并迁移。显示 schema、编辑器协议与运行协议分别管理版本；当前版本见[协议与 schema 版本](reference/cli.zh-CN.md#协议与-schema-版本)。

## 故障排查

### 状态栏不显示

1. 运行 `claude-statusline doctor`。
2. 确认 `claude-statusline` 位于 PATH。
3. 确认没有通过 `config set-items` 把 `items` 设为空。
4. 查看 `settings.json` 中是否存在指向本工具的 `statusLine.command`。
5. 如果 Claude Code 提示 statusline 因 trust 被跳过，重启 Claude Code 并接受对应信任提示。
6. 检查是否启用了会统一禁用 hooks/statusline 的 Claude Code 设置。

<a id="子-agent-行不显示或发生所有权冲突"></a>

### 子代理行不显示或发生所有权冲突

先运行 `claude --version` 和 `claude-statusline doctor`。Claude Code 2.1.323–2.1.325 的面板始终显示内置行，即使 `settings.json` 还保留着旧命令。从 2.1.326 起，终端提供 `AgentRow` 绘制接口。命令回调也在弃用宽限期内恢复，已验证到 2.1.332。[Claude Code 2.1.323 发布说明](https://github.com/anthropics/claude-code/releases/tag/v2.1.323) · [官方 Mod 绘制接口](https://code.claude.com/docs/en/plugins/mods/reference#render-sites)

默认安装偏好 `auto` 在兼容宿主上优先使用 Mod。手动指定过接入方式后，运行 `claude-statusline install --subagent-renderer auto` 可恢复自动选择。设置 `legacy` 可在兼容宿主上指定命令回调，`mod` 则要求使用 Mod。渲染器偏好与编辑器及采集设置分别管理。

可运行 `config set subagent-statusline on` 或在任一编辑器保存显示设置来开启自定义行。如果宿主和所选接入方式支持 legacy，已安装的状态栏可以写入旧回调。如果安装时所有生效的配置都关闭了自定义行，开启后请运行 `install` 配置 Mod。

迁移本工具拥有的命令时，请打开一个新的受信任 Claude Code 终端会话并启动子代理。Mod 成功算出首批适用行之前，旧命令继续绘制。验证通过后，安装器自动移除本工具的旧命令。运行 `doctor` 可分别检查磁盘安装、会话加载和首批行验证。Mod 不可用时，若已知宿主兼容旧回调且策略允许，`auto` 可以采用旧回调。如果 `doctor` 报告已有第三方命令，可按归属选择下面的操作。

<a id="明确接管第三方子-agent-行"></a>

```bash
# 在已确认支持回调的宿主上，明确替换第三方命令
claude-statusline install --subagent-renderer legacy --force

# 保留第三方实现，只关闭本工具的自定义行目标
claude-statusline config set subagent-statusline off
claude-statusline install
```

关闭自定义行时由宿主或原渲染器继续绘制。启用自定义行时，空模板或显式行过滤会隐藏相应行。进入子代理 transcript 后，底部状态栏仍显示主会话。

#### 恢复 AgentRow 私有会话证据

如果 `doctor` 报告会话证据的权限不安全或内容无效，请关闭使用该配置的 Claude Code 会话，检查诊断给出的确切路径。如果证据是可信配置目录中由当前用户拥有的普通文件，请将其移到私有目录。如果证据是链接、重解析点或属于其他用户，请先核查路径和归属。

Linux 和 macOS 上，请将 `evidence_file` 设为 `doctor` 指出的确切绝对路径。移动前确认目录及其父目录可信，并用 `ls` 确认目标是当前用户拥有的普通文件。

```bash
evidence_file="$HOME/.claude/claude-statusline/state/integration/agent-row-evidence.json"
ls -ld "${evidence_file%/*}" "$evidence_file"
```

```bash
evidence_backup=$(mktemp -d "${TMPDIR:-/tmp}/statusline-agent-row.XXXXXXXX") &&
  mv "$evidence_file" "$evidence_backup/agent-row-evidence.json"
```

Windows 上请使用仅当前账户可访问的目录。打开新的 Claude Code 会话，启动一个子代理，再针对同一配置运行 `doctor`。Mod 会生成新证据，随原文件移走的确认票据立即失效。

### `/statusline-config` 不可见

```bash
claude-statusline install
claude-statusline doctor
```

确认 doctor 中 `/statusline-config skill` 为 OK。若安装是在当前 Claude Code 会话启动后完成，可新开一个会话再次检查命令发现情况。

### `/statusline-configure-native` 缺失、无键盘输入或保存失败

1. 运行 `claude-statusline doctor`，核实宿主 2.1.287+、插件资源及后端绑定；低版本暂挂属于兼容处理。
2. 确认没有明确关闭 Native、宿主主动禁用插件、safe/bare 或策略限制；按需要运行 `install --native-editor` 后在受信任终端重启 Claude Code。
3. 面板打开后先点击 Client 区域；macOS 参照[鼠标报告与 Client 焦点检查](#macos-鼠标报告与-client-焦点)，最新反馈中的有效配置仍未验证。取消输入用 Ctrl+G；Esc 仍由宿主处理。
4. 保存冲突时草稿保留，确认后用 `R` 放弃草稿并重新加载。保存结果不明时用 `K` 核对，失败时使用 Retry／Close。
5. 版本或资源不匹配时，在同一 prefix 重装匹配的 npm 包。通过该入口运行 `claude-statusline install` 和 `claude-statusline doctor`，再重启 Claude Code。[安装已验证软件包](#离线安装)

### `/statusline-configure` 不可见或显示 suspended

先检查宿主版本与已保存偏好；正式版默认启用，可用以下命令显式恢复：

```bash
claude --version
claude-statusline install --experimental-slash-tui
claude-statusline doctor
```

版本低于 2.1.258 或无法识别时，显式启用保留偏好并暂挂，不阻止基础安装。已启用后发生降级时，普通 `install` 保留偏好但暂挂并移除活动 skill/hook，所以 slash 菜单中不会显示该命令。升级到兼容版本后重新运行普通 `install`，再新开 Claude Code 会话。

<a id="实验入口无法打开新终端"></a>

### 外部入口无法打开新终端

tmux 路径要求 hook 环境中同时存在有效的 `TMUX`、形如 `%<数字>` 的 `TMUX_PANE`，且 2 秒预检查能访问目标 server/pane。Linux 目标失效时会尝试 GNOME；macOS 改为检查本地图形会话和 Terminal.app；缺少条件时提示独立命令。若已成功选择 tmux，popup 内失败不会二次启动其他终端。

macOS Terminal 路径要求本地图形会话、系统 Terminal.app、`/usr/bin/open` 和可用的进程启动标识。启动后 30 秒内没有握手会返回错误；先检查窗口是否打开，以及安装后的 Node 入口能否在该终端运行 `configure`。`doctor` 只检查条件，不打开窗口。SSH 中改用独立命令；Terminal 窗口在结束后仍保留时，按 Terminal 的窗口关闭偏好处理。

GNOME 路径要求 `DISPLAY` 或 `WAYLAND_DISPLAY`、可执行的 `gnome-terminal` 和可用的用户 D-Bus/图形会话。D-Bus 启动错误会作为短错误返回原 Claude 对话。Linux 两种启动器都不可用，或 macOS 没有有效 tmux 及本地 Terminal.app 条件时，直接在终端运行：

```bash
claude-statusline configure
```

Windows 使用系统默认终端承载 `CREATE_NEW_CONSOLE`。若关窗、子进程异常退出或未生成可信结果，原对话会立即收到错误；直接排查时在 PowerShell 中运行 `claude-statusline.cmd configure`。编辑器使用 Node raw TTY／VT 输入输出。检查已安装入口是否运行在真实控制台，以及 `doctor` 报告的资源、绑定和运行目录写入能力；当前不会输出已退役的 curses 诊断行。

Claude Code hook 为编辑器启动、编辑和清理共预留 31 分钟。手动通过 npm 升级后如果仍使用原来的 hook 超时时间，请重新运行 `claude-statusline install` 并重启 Claude Code。当前布局的交接目录为 `claude-statusline/run/external-editor/`，旧布局使用 `statusline_runtime/slash_tui/`。工具只自动清理超过 24 小时、符合自身命名前缀且不含符号链接的残留。遇到不熟悉的链接时请先核实归属。

若启用了 `disableAllHooks`，本地启动器不会运行。本地拦截不可用时，回退 skill 会说明未能启动编辑器，建议在终端运行 `claude-statusline configure`（Windows 使用 `claude-statusline.cmd configure`）或使用 `/statusline-config`。它禁止通过 Bash／PowerShell 或其他模型工具启动终端界面；该例外可能产生一个极短模型回合。检查 hooks 设置后新开会话再试。

### 带参数的 slash 命令仍进入模型

这通常表示 Claude Code 版本低于 2.1.258、版本无法识别，或本地快捷 hook 未同步。检查：

```bash
claude --version
claude-statusline doctor
claude-statusline install
```

旧版由模型回合执行配置命令是预期的兼容行为，不会改变命令语义。

### 配置命令提示 statusLine 不属于本工具

`padding`、`refresh-interval`、`hide-vim-mode-indicator`、完整 `apply`，以及实际 `preset`／`import` 写入会保存 Claude Code 宿主设置。为保护其他 statusline，这些操作要求当前 `statusLine.command` 指向当前可执行文件；否则会报告未安装或归属其他工具。`config preset --dry-run` 和 `config import --dry-run` 仅预览，不写入；`config apply` 与 `config set` 不支持 `--dry-run`。

先检查：

```bash
claude-statusline config show
claude-statusline doctor
```

如果确实要让本工具接管 statusline，再运行 `claude-statusline install`。显示项、颜色、palette、目录和分隔符则可以在安装前配置。

### JSON 配置损坏

用户默认显示文件无效时，渲染先使用内建用户默认设置，之后仍可选择有效的项目 Profile；诊断和普通写命令会报告文件错误。以下操作恢复用户默认，保留 Profile 及项目绑定：

```bash
claude-statusline config reset
claude-statusline doctor
```

如需保留手工配置内容，先从最近的备份中恢复或修正 JSON，再运行 doctor。

<a id="repair-installation-preferences"></a>

### 修复接入偏好

如果 `install` 因偏好文件损坏或权限不符而停止，请针对同一配置目录运行 `claude-statusline doctor`。找到对应文件，按诊断给出的命令预览。以下命令预览如何修复原生编辑器偏好。

```text
claude-statusline recover --repair-preference native-editor --dry-run
```

核对目标、拟议改动和备份位置。更换损坏的内容会关闭该文件中的所有选项。如果只需修复权限，预览会列出权限变更，执行修复会保留原内容。确认后执行预览给出的命令，其中包含 `--expected-revision` 和 `--yes`。

如果文件在预览后有变化，请先重新审阅。使用较新 schema 的文件请用兼容的软件包读取。要将修复后的接入选项应用到 Claude，请针对同一目录运行 `install`。参见[偏好名称和修复参数](reference/cli.zh-CN.md#repair-preferences)。

### Git 信息缺失或显示 `Git!`

Windows、Linux 和 macOS 上设置每 1 至 5 秒刷新时，短时后台进程检查仓库期间可能先显示 `Git …` 和 `Diff —`，后续刷新再补齐读数。切换分支或修改文件后，Git 字段可能需要几秒才能反映变化。计时器在此期间可以继续走动。[主栏刷新机制](development/rendering.zh-CN.md#windows-main-refresh)

Linux 或 macOS 上用 `command -v git` 检查 PATH，PowerShell 中用 `Get-Command git`。非 Git 目录会省略工作树状态项。`Git!` 表示未取得工作树状态，也可能是采集策略拒绝。从项目目录运行 `claude-statusline doctor` 查看过滤器策略。[Git 采集策略](DIAGNOSTICS.zh-CN.md#git-采集策略)

停用渲染器的内置 Git 查询，需要关闭组合项、独立状态项和已提交分支比较。对于按类型配置的用户默认显示，执行以下命令。

```bash
claude-statusline config disable git git-branch git-changes git-ahead-behind branch-diff
```

如果项目选用了命名方案，或显示中有重复实例，在编辑器中选择对应目标并关闭上述条目的所有启用实例。

### Token 或计时器暂时不显示

恢复长会话时，Token 合计可能晚于主栏首帧出现。用量统计尚未完成时，计时器可以读取当前任务已经核实的记录。在取得任务证据之前或执行特殊本地命令期间，部分字段可能暂时省略。[任务总耗时与执行耗时](DISPLAY_ITEMS.zh-CN.md#timer-definitions)

若计时器存在但运行中数字不连续变化，检查是否使用了事件刷新：

```bash
claude-statusline config show
claude-statusline config set refresh-interval 1
```

如果整栏持续空白，用 `claude --debug` 检查工作区信任状态及首次命令的退出状态。如果只在大仓库中更新变慢，先临时关闭上文的 Git 项，再在同一会话里对比启用和停用项目绑定来源的表现。若能接受更少的更新，可延长刷新间隔以减轻负载。

在 Windows 上频繁刷新时，本地 Node 进程可以在两次回调之间保持运行，省去反复加载渲染器的开销。回调停止后，进程会自行退出。如需对比关闭复用时的表现，请在新开的 PowerShell 窗口里先执行 `$env:CLAUDE_STATUSLINE_RENDER_WORKER = '0'`，再启动 Claude Code。关闭该窗口即可丢弃这次临时设置。[Windows 刷新细节](development/rendering.zh-CN.md#windows-main-refresh)

### 输出在窄终端中换成多行

自动布局会按宽度折行；显式布局则按最大宽度截短并按优先级隐藏条目，不增加续行。增大终端宽度、使用 `compact` 分隔符、选择更短的目录样式，或隐藏次要条目可以减少换行。

### macOS 鼠标报告与 Client 焦点

macOS 上会话内 Client 可能打开但鼠标或键盘焦点不可靠；该问题仍未验证。主状态栏与终端编辑器仍可使用。见[验收记录](development/native.zh-CN.md#claude-code-21289-交互反馈)。

Terminal.app 用户可按以下步骤检查：

1. 在运行 Claude Code 的终端窗口中选择**显示 → 允许鼠标报告**（View → Allow Mouse Reporting），确认菜单项旁有勾号。Apple 说明新窗口默认勾选此项，因此应检查当前窗口的实际状态。见 [Apple 官方鼠标报告说明](https://support.apple.com/zh-cn/guide/terminal/trmlc69728a5/mac)。
2. 运行 `/statusline-configure-native`，用鼠标点击 **Client 正文区域**一次，再检查 Tab 是否切页、方向键是否移动选择、Space 是否勾选条目。若按键仍进入会话输入框，说明 Client 尚未获得焦点。检查完毕后，按 `Q`，再选择 **放弃并关闭** 丢弃测试修改。
3. 若仍不能正常操作，记录 macOS 版本、终端名称与版本、`claude --version` 输出、是否经过 tmux 或 SSH，以及哪些点击或按键无效。运行 `claude-statusline doctor` 检查接入与后端绑定；诊断结果不代表鼠标事件或 Client 焦点已验证。排查期间可在独立终端运行 `claude-statusline configure`，或使用 `claude-statusline config ...` 配置。

**以上是检查建议，尚未在维护者反馈的 macOS 环境验证有效。** Apple 说明“允许鼠标报告”只允许事件传递给应用，应用本身还须启用鼠标报告；仅勾选菜单不能启用应用的鼠标报告行为，也不保证 Client 获得焦点。Apple 还列出 Command+R 为[切换此选项的快捷键](https://support.apple.com/zh-cn/guide/terminal/trmlshtcts/mac)，使用后应确认菜单实际状态。

若使用 **iTerm2**，检查 **Settings → Profiles → Terminal → Enable mouse reporting** 和 **Report mouse clicks & drags**；后者需允许点击传递给应用，才能检查点击聚焦。按住 Option 会临时绕过鼠标报告，测试时应直接点击。见 [iTerm2 官方终端配置说明](https://iterm2.com/documentation-preferences-profiles-terminal.html)。这些 iTerm2 检查项同样尚未针对维护者反馈的问题验证。

## 退出码

管理命令通常成功返回 0，参数、配置或归属错误返回 2；`doctor` 错误及受阻的设置检查返回 1。详见[各命令的退出码参考](reference/cli.zh-CN.md#退出码)。TUI 中断使用 130 或 `128 + signal`，恢复终端且不保存草稿。

## 当前边界

- 配置和项目绑定保存在用户目录。[项目绑定](PROFILES.zh-CN.md)可选择命名显示方案。仓库文件不提供可执行配置。两个编辑器都支持[自定义快捷键](EDITORS.zh-CN.md#customize-keyboard-shortcuts)。
- macOS 会话内 Client 交互问题仍有记录，可使用终端编辑器或 CLI。
- 外部桌面启动器支持列明的平台终端；其他终端可使用独立 `configure` 或 tmux。IDE、print 模式、Web 会话和全局禁用 hooks 不保证能打开终端编辑器。
- 可选实时字段需独立采集和有效观测，不推定缺失测量或当前焦点代理。
- 子代理行提供当前任务字段，不提供历史账本、逐代理 Git、缓存或会话聚合。
- 完成判定要求确认结束证据、代理任务与报告已处理、主代理收尾完成；超时或心跳过期不会推定完成。详见[计时定义](DISPLAY_ITEMS.zh-CN.md#timer-definitions)。
- 状态栏输出使用所选显示配色；会话内编辑器的文字和控件跟随 Claude 已应用主题。

## 升级

### 审核包变更

在任一编辑器中打开 **设置 → 版本与安装**，或用 `claude-statusline update --check` 开始 CLI 元数据审核。软件包回退和配置还原分别审核。[升级、回退与恢复步骤](PACKAGE_MANAGEMENT.zh-CN.md)

### 手动 npm 替换

使用相同的全局或显式 prefix，按[npm 安装](#安装-npm-包)或[离线安装](#离线安装)步骤安装所需版本，再同步接入。

### 同步 Claude Code 接入

```text
claude-statusline --version
claude-statusline install
claude-statusline doctor
claude-statusline config show
```

随后重启 Claude Code。安装器会同步所选 Claude 目录的命令路径、技能模板、hooks、插件和兼容设置，并保留显示配置、已保存的偏好、状态和当前布局。历史外部入口关闭操作可能删除偏好文件。缺失偏好时，如需继续关闭该入口，请明确传入 `--no-experimental-slash-tui`。

<a id="migrate-installation-layout"></a>

### 迁移安装布局

准备将旧安装集中到 `claude-statusline/` 时，请运行独立迁移命令。先关闭使用所选目录的 Claude 会话和编辑器，再等待数据源作业和用量回放结束。

```text
claude-statusline migrate --dry-run
claude-statusline migrate --apply
```

如使用自定义配置目录，两条命令都传入相同的 `--config-dir PATH`。预演只读取并列出路径、冲突和计划执行的插件操作。第二条命令会重新展示审阅并请求确认。脚本可用 `--config-dir PATH --expected-revision REV --yes` 应用指定预演。参见[迁移参数与 JSON 输出](reference/cli.zh-CN.md#migrate-layout)。

目标归属不明、新旧副本分歧、仍有写入者活动或另有事务等待恢复时，迁移可能停止。请解决报告中的问题后重新预演。历史备份可按其原路径读取。

迁移中断时，先用 `migrate --resume --dry-run` 预演继续操作，或用 `migrate --rollback --dry-run` 预演还原迁移前状态。针对同一目录审阅后再确认执行。迁移结束后，如果旧程序写入了保留路径，读取仍使用当前布局，受影响的写入会在冲突解决前停止。核对报告时请保留两份文件。

逐项核对并使两份副本的内容与权限一致后，针对当前生效布局运行 `migrate --to current --dry-run` 或 `migrate --to legacy --dry-run`。确认预演中的 `reconcile` 条目后，工具会记下两份副本的一致状态，保持生效布局和文件内容不变。

已设置的 `CLAUDE_STATUSLINE_RUNTIME_DIR` 默认保留在原位置。通过 `--runtime-dir TARGET` 搬迁时，请选择独立的空目录或尚未占用的路径，其父目录须已存在。搬迁成功后，让新启动的 Claude 和状态栏进程到目标目录读写运行数据。

原目录保留原数据以及与旧写入程序共用的锁。跨卷搬迁后，旧卷须保持挂载并可写，以便使用这些锁。无法核验原目录时，程序会暂停运行数据写入。针对所选目录运行 `doctor`，再重启 Claude Code 以加载已经核验的插件注册。

### 版本兼容

当前显示 schema 使用实例 ID 记录顺序和行边界。读取兼容的旧格式时在内存转换，实际保存或安装执行迁移前会备份原字节。使用匹配的编辑器资源和后端，切换版本前核对目标包支持的格式与条目。[配置格式](reference/cli.zh-CN.md#配置文件) · [协议与 schema 版本](reference/cli.zh-CN.md#协议与-schema-版本) · [组合迁移与恢复](COMPOSITION.zh-CN.md#迁移导入导出与恢复)

降级前使用新版准备兼容的显示及 Profile 文件，并关闭旧版无法管理的接入。如果目标只支持旧路径，请在更换软件包前用新版 CLI 审阅并执行 `migrate --to legacy`。如需保留显示布局，可把全局及逐项图标风格切回旧版支持的值，并保存每份受影响的显示配置。也可以恢复兼容备份。先审核目标版本，更换后运行该版本的 `install` 和 `doctor`，再重启 Claude Code。参见[为旧版准备安装布局](PACKAGE_MANAGEMENT.zh-CN.md#downgrade-layout)。

Claude 宿主版本跨过功能门槛时，各接入独立按偏好暂挂或恢复；明确关闭及宿主中主动禁用的插件保持关闭。历史变化见[变更记录](../CHANGELOG.zh-CN.md)。

<a id="迁移旧分发名称"></a>

### 从 Python 迁移

切换写入实现前停止活动 Claude 会话并备份配置目录。记录原 Python 命令的绝对路径和版本，保留其环境以便回退。选定正式版并按[离线安装步骤](#离线安装)核验同版附件。从准备长期保留的目录把已核验的 tgz 安装到独立 prefix，再用其 Node 入口。将 `VERSION` 替换为已核验版本。

```text
npm install --prefix ./statusline-node --offline --ignore-scripts "./fbincon-claude-code-statusline-VERSION.tgz"
node ./statusline-node/node_modules/@fbincon/claude-code-statusline/bin/claude-statusline.js --version
node ./statusline-node/node_modules/@fbincon/claude-code-statusline/bin/claude-statusline.js install --dry-run
node ./statusline-node/node_modules/@fbincon/claude-code-statusline/bin/claude-statusline.js install
node ./statusline-node/node_modules/@fbincon/claude-code-statusline/bin/claude-statusline.js doctor
```

接入期间保留安装目录与 Node 可执行文件。隔离测试时给接入和检查命令传入相同的 `--config-dir`。接入保留已有显示、明确的采集和编辑器偏好及无关设置。未保存采集偏好时两种采集默认关闭。保留原 PATH 入口的归属，继续通过绝对 Node/JS 入口调用新的包。历史分发名见 [v2.0.0 指南](https://github.com/fbincon/claude-code-statusline/blob/v2.0.0/docs/USER_GUIDE.zh-CN.md)。

回退时停止 Claude，使用 Node 入口执行 `install --no-native-timing --no-live-metrics` 和 `uninstall`，从切换前的备份恢复兼容配置或原本不存在的状态。再用保留的 Python 入口执行 `install` 与 `doctor`，按原记录恢复 PATH。

## 卸载

请在 CLI 仍可用时先解除 Claude 接入。如果接入的是独立 Claude 目录，应在预演与解除接入时传入相同的 `--config-dir PATH`。

```text
claude-statusline uninstall --dry-run
claude-statusline uninstall
```

曾强制接管主状态栏时，可按以下步骤审阅解除接入并恢复原状态栏。请用预演返回的修订值替换 `REV`。

```text
claude-statusline uninstall --restore-statusline --dry-run
claude-statusline uninstall --restore-statusline --expected-revision REV
```

还原时仅合并原接管备份中已审阅的 `statusLine` 字段。缺少接管证据、备份变动或之后有第三方改写该字段时，工具会阻止自动还原。旧备份没有接管证明时，可人工核对原设置与当前设置，再单独恢复 `statusLine` 字段。请保留当前文件的其他设置。参见[安装与卸载参数](reference/cli.zh-CN.md#安装与诊断)。

如果还要移除 npm 软件包，请在解除接入后使用 npm，并选中安装该包的同一 npm 前缀。

```text
npm uninstall --global @fbincon/claude-code-statusline
```

Windows 使用 `claude-statusline.cmd`，也可用 Node 调用安装后 JavaScript 入口的绝对路径。解除接入会保留第三方设置、显示文件、编辑器与采集偏好、已记录的 Claude 插件禁用选择、缓存、任务状态和备份，以便重装复用。清理空间需单独审阅，请在 CLI 可用时进行。参见[备份与空间](PACKAGE_MANAGEMENT.zh-CN.md#backups-and-storage)。

## 备份与回滚

查看普通备份可运行 `claude-statusline storage`，或在任一编辑器中打开**设置 → 版本与安装 → 备份与空间**。选择备份后，先核对将应用的变化，再确认还原。同一界面可查看占用情况并审阅清理符合条件的条目。参见[备份与空间](PACKAGE_MANAGEMENT.zh-CN.md#backups-and-storage)。

安装、解除接入、偏好修复及其他配置写入会报告备份位置。当前布局使用 `<CLAUDE_CONFIG_DIR>/claude-statusline/recovery/backups/`，旧布局使用 `<CLAUDE_CONFIG_DIR>/backups/statusline/`。迁移后仍可使用历史备份的原路径。

```text
cli-<action>-<timestamp>/
```

`metadata.json` 记录操作、时间、原绝对路径及原文件是否存在。`.before` 保存修改前的字节，`.absent` 标明原文件不存在。新备份还记录核验快照所需的证据。强制接管备份的目录名含有标识符，审阅解除接入时可由此定位原设置。

布局迁移中断时，请按迁移日志使用恢复命令。包操作留下的显示和 Profile 快照需单独审阅还原。参见[布局恢复](#migrate-installation-layout)和[单独恢复包配置](PACKAGE_MANAGEMENT.zh-CN.md#单独恢复配置)。

## 相关文档

- [项目 README](../README.zh-CN.md)与[图片索引](images/README.zh-CN.md)。
- [CLI 参考](reference/cli.zh-CN.md)与[显示项及指标定义](DISPLAY_ITEMS.zh-CN.md)。
- [开发指南](development/README.zh-CN.md)、[测试](development/testing.zh-CN.md)与[发布指南](RELEASING.zh-CN.md)。
- [Claude Code 状态栏文档](https://code.claude.com/docs/en/statusline)与 [hooks 参考](https://code.claude.com/docs/en/hooks)。

<details>
<summary>原章节链接与详细参考</summary>

<a id="cli-总览"></a>

[CLI 总览](reference/cli.zh-CN.md#cli-总览)

<a id="config-apply"></a>
<a id="config-disable-item"></a>
<a id="config-enable-item"></a>
<a id="config-list-items"></a>
<a id="config-order-item"></a>
<a id="config-reset"></a>
<a id="config-set-items-item"></a>
<a id="config-set-option-value"></a>
<a id="config-show"></a>
<a id="config-subagents-"></a>
<a id="配置命令详解"></a>
<a id="错误clock-不是受支持的条目"></a>
<a id="错误git-重复出现"></a>

[配置命令详解](reference/cli.zh-CN.md#配置命令详解)

<a id="git-标记"></a>
<a id="token-含义"></a>

[主状态栏显示含义](reference/cli.zh-CN.md#主状态栏显示含义)

<a id="分隔符和语义分组"></a>
<a id="刷新间隔"></a>
<a id="只在-claude-code-事件发生时刷新"></a>
<a id="目录格式"></a>
<a id="降低刷新频率"></a>
<a id="颜色"></a>
<a id="默认每秒刷新"></a>

[显示与宿主选项](reference/cli.zh-CN.md#显示与宿主选项)

<a id="claude-code-宿主配置"></a>
<a id="实验功能偏好"></a>
<a id="显示配置"></a>
<a id="编辑器启用偏好"></a>

[配置文件](reference/cli.zh-CN.md#配置文件)

<a id="从源码构建与安装"></a>
<a id="准备开发环境"></a>
<a id="运行检查"></a>
<a id="附录开发与测试"></a>
<a id="隔离测试与人工验收"></a>

[附录：开发与测试](development/README.zh-CN.md#附录开发与测试)

<a id="hook"></a>
<a id="render"></a>
<a id="render-subagents"></a>
<a id="slash-hook"></a>
<a id="附录内部命令"></a>

[附录：内部命令](development/README.zh-CN.md#附录内部命令)

<a id="外部启动器与结果回传"></a>
<a id="实验启动器与结果回传"></a>
<a id="平台执行与文件安全"></a>
<a id="配置写入与并发"></a>
<a id="附录实现说明"></a>

[附录：实现说明](development/README.zh-CN.md#附录实现说明)

<a id="statusline-config-的执行方式"></a>
<a id="使用方式"></a>
<a id="启用与关闭"></a>
<a id="外部-tui-的分组与页面层级v161"></a>
<a id="实验入口-statusline-configure"></a>
<a id="格式布局与预设v161"></a>

[当前配置与兼容说明](#版本兼容)。

</details>
