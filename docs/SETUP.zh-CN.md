# 首次设置向导

[English](SETUP.md) | **简体中文**

编辑器完整键位、预览与保存操作见[配置编辑器](EDITORS.zh-CN.md)。

引导流程需要 Node 22/24、npm 和交互式终端。软件包可以已经安装，也可以由[首次入口流程](#首次入口与-npm-持久安装)安装。手动安装细节见[用户指南](USER_GUIDE.zh-CN.md#安装与接入)；本页负责引导式首次设置。[使用演示](SHOWCASE.zh-CN.md)展示完整流程。

```sh
claude-statusline setup --dry-run
claude-statusline setup
```

向导会先检查环境。已有显示文件时，默认选中**保留已保存的显示**。没有显示文件时可**使用内置默认值**，也可以通过**选择并预览方案**浏览八套完整方案和六种原有预设。参见[方案目录](SCHEMES.zh-CN.md)。

安装器判定为首次接入时，内置默认值和方案的初始预览使用精选图标。在方案上按 **A** 可以切换图标风格并预览，确认后再保存。若已有接入一直使用隐式默认值，选择保留显示时仍沿用传统风格。参见[安装何时初始化显示](USER_GUIDE.zh-CN.md#install-会做什么)。

高亮方案就能查看样例。上下键逐项浏览，左右键切换分组，Tab 切换主栏与子代理行。浏览时按 C 对照进入前的草稿，或按 A 调整外观。手动调整随本次向导的方案选择继续生效。候选就绪后，按 Enter 审阅改动和可用的设置操作。用 Page Up/Down 滚动详情，Backspace 返回，Esc 取消。调整窗口尺寸会保留草稿。终端至少需要 64 列 × 18 行。

应用 Powerline 方案前，可以打开候选的**外观**，在当前终端预览实心箭头。参见[快速配置中的 Powerline 选项](SCHEMES.zh-CN.md#quick-setup-powerline)。

可用 `claude-statusline --language zh-CN setup` 临时指定界面语言；向导中的 L 键会明确切换并立即保存界面语言。状态栏输出语言仍随显示草稿保存。全部十二种语言均可使用，见[语言选项](USER_GUIDE.zh-CN.md#界面语言)。

## 首次入口与 npm 持久安装

在交互终端运行 `npx @fbincon/claude-code-statusline`，或无子命令运行已安装的 `claude-statusline`。入口检查公开包身份、Node/npm、实际 registry 和全局 prefix，展示精确版本及位置，输入 `yes` 后才安装。最初 npx 下载有 npm 自己的确认步骤。

同版本持久安装会复用，包括只读的系统安装。遇到其他版本、PATH／集成 prefix 冲突或未完成的包操作时停止。使用 `--prefix PATH` 明确位置，目标必须位于 npm 缓存之外。不会提权或登录账户；源码检出和工程候选包继续使用明确命令。

验证后，由全局 Node/JS 入口运行既有 setup。流程退出后删除临时 npx 缓存，不会移除持久入口及 Claude 绑定。包安装、显示保存和 Claude 集成仍是独立阶段；取消 setup 会保留已完成的包安装。npm 失败或结果不确定会保留操作记录，不能盲目重试。

无参数非 TTY 入口直接退出 2，不改变安装或配置。明确使用 `--dry-run` 可检查 npm 位置并打印审核内容，不改变目标。`--config-dir PATH` 为后续 setup 选择相同的隔离配置目录。

## 检查与编辑目标

`setup --dry-run` 无需 TTY。它检查 Node、检测到的 Claude 版本、配置可读性／权限、资源归属与待恢复事务，然后打印步骤。它不会选择方案、创建配置目录或锁文件、写入探针、安装插件或恢复事务。普通非 TTY `setup` 以退出码 2 结束，并打印现有分步命令；dry-run 可接入时退出码为 0，检查阻止接入时为 1；接入被阻止时，审阅仍可能允许**仅保存显示**。

```sh
claude-statusline setup --config-dir '/包含空格的路径/claude'
```

Windows PowerShell 使用 npm 的 `.cmd` 入口。含空格或中文的自定义目录需要引号，预演与设置使用同一目录：

<!-- docs-example: setup-powershell -->
```powershell
claude-statusline.cmd setup --dry-run --config-dir 'C:\Users\Example\Claude Config'
claude-statusline.cmd setup --config-dir 'C:\Users\Example\Claude Config'
```

将示例路径替换为目标 Claude 配置目录。`--config-dir` 优先于 `CLAUDE_CONFIG_DIR`；省略则使用通常目录。

编辑目标固定为**用户默认**。向导显示已有方案和绑定的数量，以及当前项目绑定的名称；不替换绑定。之后可用 `configure --profile NAME`、`configure --project PATH` 或编辑器中的方案管理修改这些目标。

向导接入需要检测到至少 2.1.205 的 Claude。这是基础接入门槛，不表示该宿主支持所有可选字段或编辑器；既有能力检查仍会暂停不支持的功能。缺少／未知／过旧的 Claude 或第三方接入冲突时，仍可能允许**仅保存显示**。显示、设置或方案文件损坏，以及存在待恢复事务时，会阻止保存。请检查报告的文件，或先运行 `claude-statusline recover --dry-run` 再明确执行恢复；向导不重置损坏文件、不强制接管资源。

只读权限检查不能保证之后的磁盘写入一定成功。提交前还会再次检查修订与资源归属。

编辑器或采集偏好阻止接入时，请使用独立修复命令审阅报告的文件。确认并应用修改后，再对同一目录运行设置向导。[修复偏好文件](reference/cli.zh-CN.md#repair-preferences)

## 应用与恢复

最终审阅先列出可执行的操作。接入检查通过时提供**保存显示并接入 Claude**。接入受阻但可保存显示时，默认选择**仅保存显示**，并展示阻止接入的检查结果。用 PgUp/PgDn 查看显示变更以及所选操作涉及的资源。Backspace 返回上一步，Esc 取消。

如果已有第三方状态栏，**仅保存显示**会保留原接入。要查看替换会影响哪些文件，请执行向导显示的预览命令。它指向当前安装和本次选择的 Claude 配置目录。以下示例使用 PATH 中的 CLI 和一个含空格的目录。

<!-- docs-example: setup-replacement-preview -->
```sh
claude-statusline install --force --dry-run --config-dir '/path with spaces/claude'
```

核对列出的更改后，如果决定替换，可从同一条安装命令中移除 `--dry-run` 再执行。

显示保存与接入是两个独立的持久化提交，各自保留备份。安装前也可以仅保存显示，该操作不应用 Claude 宿主偏好。接入复用现有安装器与插件恢复日志。选择方案不会启用原生计时或实时指标；已保存的关闭选项继续有效。

选择**仅保存显示**后，结果会说明显示文件已写入还是原值已是当前值。Claude 已接入本安装时，结果给出继续编辑和 `doctor` 的入口。尚无状态栏时，准备接入后再运行 `setup`。第三方状态栏保留原接入，结果给出替换预览命令。

应用前取消不改变显示与接入；明确保存的界面语言仍然保留。如果后续阶段失败，结果说明显示是否已保存，打印可用备份位置，并提供 `doctor`／`recover` 指引，不承诺整个流程自动回滚。重试前应检查待恢复事务；并发变化需要重新审阅。

检查成功只确认写入资源。请重启 Claude 并观察实际状态栏，以确认会话加载。固定预览不能证明已观测到真实数据，也不能证明重启成功。之后可用 `/statusline-config` 或 `claude-statusline configure --user` 继续编辑，用 `doctor` 检查安装。

`install`、`doctor`、`configure` 和配置 CLI 保持可用。向导不下载／升级包、不安装字体、不登录账号、不改变独立的 Claude 偏好。参见[安装与回退](USER_GUIDE.zh-CN.md)及[外观兼容说明](APPEARANCE.zh-CN.md#配置兼容与恢复)。

既有安装使用[版本管理与包恢复](PACKAGE_MANAGEMENT.zh-CN.md)；显式 `setup` 继续负责显示配置与集成。

## 相关指南

- [用户指南](USER_GUIDE.zh-CN.md)
- [配置编辑器](EDITORS.zh-CN.md)
- [包升级、回退与恢复](PACKAGE_MANAGEMENT.zh-CN.md)
