# 包升级、回退与恢复

[English](PACKAGE_MANAGEMENT.md) | **简体中文**

版本管理由 CLI 或两个编辑器显式发起。渲染及双编辑器不会检查新包。请使用持久 npm 全局安装；[首次入口](SETUP.zh-CN.md#首次入口与-npm-持久安装)可审核并创建该安装。源码仓库和工程候选包使用显式开发命令。

## 在两个编辑器中审核

在任一编辑器打开 **设置 → 版本与安装**。首页读取本机状态，显示已装版本、安装渠道和未完成事务。打开**安装详情**可查看安装前缀、可执行入口、配置目录、前次成功版本和兼容性诊断。有多个可能的安装位置时，请在安装详情中编辑前缀。留空可重新识别安装位置。

页面用横线分隔**版本选项**、**检查与变更**和**安装与恢复**。方向键在可用操作之间移动，跳过分组标题。

选中**目标版本**按 Enter，可输入精确版本。留空时，检查和升级按所选渠道解析版本，回退使用前次成功版本。选中**渠道**按 Enter，可选择**沿用安装渠道**、**latest** 或 **beta**。该选择用于当前页面发起的自动检查和升级，精确版本优先。

选择**检查版本元数据**会连接已配置的 npm registry。审核先展示结果和可执行的下一步，再列出技术详情。升级、软件包回退和未完成事务恢复审核使用 dry-run，在临时目录暂存并禁用生命周期脚本。打开**恢复与历史**可检查保留记录，也可选择已验证的备份审阅配置还原。有未完成事务且确认没有正在运行的执行器时，才会提供包事务恢复。执行器状态不明时暂停恢复。

等待、失败或取消时，审核页保留本次请求的动作、版本或渠道和安装目录。完成后也显示实际审核结果。在**恢复与历史**中，先核对未完成的事务和已知的目标版本，再继续操作。

升级审核已完成且兼容性检查通过时，如果安装版本与目标相同，页面会说明已是目标版本，可直接返回编辑。需要更换版本时，选择操作行打开确认页。在审核页和清理页中，Enter 提示随当前选中行变化。光标停在说明行时，可按方向键移到操作行。

升级和回退时核对动作、目标版本与安装前缀，还原时核对备份、配置目录与已审核文件。历史清理会注明选中的记录和即将删除的保留材料。确认页默认选中取消。方向键选择动作，长详情可用 Page Up/Down 翻阅。

按当前返回键（默认 Q）返回上一级，选中条会回到原条目。外部编辑器也支持 Esc。两个编辑器都支持 Ctrl+G 返回或取消文字输入。内部窗格的 Esc 由 Claude Code 管理。

首页的**当前审核**和**执行进度**可重新打开对应报告。两个编辑器都会跟踪当前可见的审核或执行进度。暂停或继续默认用 U，立即重读默认用 R，以当页提示为准。页面提示 L 时可重读本机安装状态，C 在执行前取消本视图审核。字母键以当前快捷键设置为准。详见[跟踪任务与作业进度](EDITORS.zh-CN.md#follow-task-and-job-progress)。

审核绑定所选安装身份、已保存配置修订、精确目标版本及完整性，变化后需重新审核。退出首页时取消本视图的临时审核或分离执行查看。审核依据已保存配置，保留未保存显示草稿及来源授权。执行和历史清理各自需要显式审核，均以当前用户的权限运行。

普通 npm 清单支持 `0600`、`0644`、`0664`，恢复日志和快照仍要求私有权限，修复 [#173](https://github.com/fbincon/claude-code-statusline/issues/173) 的误报。

## 检查与审核

```text
claude-statusline update --check --json
claude-statusline update --dry-run
claude-statusline update
claude-statusline rollback --check --json
claude-statusline rollback
```

检查使用 npm 配置的 scoped registry，未指定时使用默认 registry。稳定版默认选择 `latest`，有记录的渠道沿用原渠道；未记录安装渠道的预发布安装须指定 `--version 精确版本` 或 `--channel latest|beta`。渠道先解析为精确版本，再进行审核。`update --version` 拒绝降级；降级使用 `rollback`。回退未指定版本时，选择该 prefix 与配置目录记录的上一成功产物，并核对已记录的完整性或清单身份。

审核列出当前／目标版本、registry、prefix、绝对 Node/JS 入口、Node／宿主兼容性、配置格式及产物完整性。`--check` 只报告元数据兼容性，不下载压缩包，其 JSON 明确显示 `artifact_verified: false`。`--dry-run` 还会下载包并在临时 staging prefix 中验证；若安装已是最新，也可能不下载而直接返回 `unchanged: true` 与 `artifact_verified: false`。两者都不写目标安装或配置；临时文件及正常 npm 缓存活动与目标目录分开。

存在多套安装时指定 `--prefix 路径`，并使用拥有集成的同一 `--config-dir 路径`。目标须位于 npm 缓存之外。权限不足时选择或修复可写 prefix，产品不会运行 sudo 或弹出提权提示。没有 Claude 集成的安装只更换包；已有集成则要求可识别的兼容宿主，并刷新其自有资源。

已接入 Claude 的安装变更版本时，如遇[偏好权限问题](reference/cli.zh-CN.md#repair-preferences)，请先修复再重新审核。确认变更后，命令会在已有的运行和缓存目录创建并移除临时文件，验证可写后才会替换软件包。探测失败时停止替换。预演或取消操作时跳过这些探测。

### 回退前检查快捷键

用 `rollback --check --json` 检查元数据，或用 `rollback --dry-run` 在临时目录校验安装。两者选其一。出现 `shortcut_schema` 表示目标编辑器无法读取已保存的快捷键。分端改绑、强制本端预设、扩展按键和新保存的进度按键需要[当前快捷键格式](reference/cli.zh-CN.md#editor-shortcut-preferences)。旧格式中的进度按键也可能阻止回退。检查会保留文件原样。

如果仍需使用旧版，请先用 [`config shortcuts export`](reference/cli.zh-CN.md#shortcut-commands) 另存一份。用 `config shortcuts reset ACTION --scope SCOPE --dry-run` 预览清除不兼容改绑的结果，只移除已审阅的设置，再重新检查目标包。快捷键变化会让原审核失效。包备份与 `recover --restore-config` 均不包含快捷键。日后换回兼容的编辑器时，可先预览导入这份独立副本，再决定是否替换现用按键。

若编辑器提示已跳过旧改绑，导出和局部重置暂不可用。请先单独复制原始 `statusline-shortcuts.json`，在编辑器核对可用键，选择**保存快捷键**写入核对后的映射，再重新检查目标包。原始副本保留旧条目，可能无法通过严格的导入校验。

若包替换中断，原安装已缺失、残缺，或精确目标已安装，`recover --package` 可完成已验证目标的恢复并原样保留快捷键文件。若目标无法读取该文件，审核结果的 `configuration_conflicts` 仍会列出 `statusline-shortcuts.json`。恢复到兼容的编辑器之前，旧版可能使用预设键。

<a id="包操作诊断"></a>

## 包操作诊断

`update --check --json` 报告元数据兼容性，`update --dry-run` 进一步验证包产物。`recover --package --dry-run --prefix PATH --config-dir PATH` 检查保留的包事务。`recover --restore-config BACKUP_ID` 单独处理配置恢复。精确命令见[脚本操作](#脚本操作)和[包事务恢复](#包事务恢复)。

## 执行、脱离和重新连接

版本页完成兼容且已验证的审核后，单独确认执行。未保存草稿必须选择：保存成功并重新审核、导出到新文件、明确放弃，或取消并保留草稿。导出不标记为已保存。保存结果未知时先只读对账；已保存配置变化后重新审核。执行前再次检查安装身份、配置修订、准确目标及完整性。

交接返回持久执行 ID 和被替换包之外的独立 Node/JS 控制入口，旧编辑器进入只读状态。外部编辑器跟踪执行阶段和包、集成、配置各自的结果，直到取得明确终态。执行器状态未知时降低查询频率，按刷新键可立即查看。

关闭页面仅脱离执行，未完成时重新打开可查看或审核恢复。外部编辑器会核验保留的执行程序，并用当前编辑器自身的 Node 运行其 JS 入口，因此换用另一套受支持的 Node 安装也可重新连接。回退至旧编辑器协议后仍使用保留入口读取进度。完成后重新打开外部编辑器或重启 Claude。包成功但集成失败仍属未完成，可恢复。

## 脚本操作

以下为 v3.7.0 → v3.8.0 的历史迁移示例。在更新版本的安装上，`update --version 3.8.0` 属于降级并会被拒绝，旧版本还有各自的配置兼容限制。

```text
claude-statusline update --version 3.8.0 --prefix /chosen/prefix --config-dir /chosen/claude --yes
claude-statusline rollback --version 3.7.0 --prefix /chosen/prefix --config-dir /chosen/claude --yes
```

非交互包变更必须同时指定精确 `--version`、明确 `--prefix` 和 `--yes`。`--config-dir` 可选，但隔离安装建议明确填写。使用带引号的本机路径；Windows 可运行 `claude-statusline.cmd`。普通交互变更展示审核并要求输入 `yes`，除非已经显式提供 `--yes`。两个编辑器提供相同的审核后执行规则。

自动转换从真实已发布 v3.7.0 产物起验收。该历史兼容记录固定 SHA-256 `b1afec4a234368ab0ef2e23f728b8204122c86e17213af32738b6f3d84363e95`，registry 元数据不能替换成另一份旧包。新包提供版本化 `statuslineCompatibility` 声明；当前版本与读取范围见 [CLI 参考](reference/cli.zh-CN.md#协议与-schema-版本)。声明缺失／未知、运行时／宿主不支持或配置不可读时，阻止替换。

v3.7.0 本身没有包管理命令。从它升级时，可运行较新的公开管理器：`npx @fbincon/claude-code-statusline@3.8.0 update --version 3.8.0 --prefix PATH --config-dir PATH`，或使用之前事务输出的保留恢复入口。初次 npx 下载由 npm 控制；管理器另行审核持久安装变更。

## 包事务恢复

普通 `recover` 如果提示插件仍需包恢复，待处理的事务会继续保留。请用原安装前缀和配置目录预演包恢复，核对目标后通过已验证的包继续处理。

```text
claude-statusline recover --package --prefix /chosen/prefix --config-dir /chosen/claude --dry-run
claude-statusline recover --package --version 3.8.0 --prefix /chosen/prefix --config-dir /chosen/claude --yes
```

每次操作在 `<CLAUDE_CONFIG_DIR>/statusline_runtime/package-management/transactions/pkg-ID/` 记录 prefix、原／目标身份、已验证压缩包、配置原始快照及阶段。prefix 锁阻止不同配置目录对同一安装并发变更；prefix 标记指向未完成记录。格式独立于旧文件／插件日志，旧版本配置恢复不会误读新记录。

执行器在 npm 替换前复制到包目录之外。保留的 `recovery-runner/bin/claude-statusline.js` 属于事务恢复材料，不是另一套受管理安装，Claude 也不会绑定到它。已安装版本缺少恢复命令或入口损坏时，以 Node 运行此入口；完成恢复及所需配置还原前，请保留它所属的事务目录。

恢复先检查磁盘上的实际包。目标已有效安装时，验证后接续集成，不重复全局 npm 替换；记录中的旧包／不完整包可在审核后通过已验证的保留压缩包修复。发现其他包、目标变化或无效记录时停止。普通 `recover --dry-run` 处理独立文件／插件事务，须先解决这些记录再恢复包操作。

如果未完成的包事务负责恢复 AgentRow 刷新，普通 `recover` 和 `recover --dry-run` 会提示使用 `recover --package`。通过 macOS 的 `/var` 等系统路径别名选择配置目录时也能识别该事务。恢复包事务时，请使用相同的 npm 安装前缀与配置目录。

如果诊断指出某份偏好损坏或权限不符，请单独审阅该文件的修复。恢复包事务和还原备份各有专用命令。[修复偏好文件](reference/cli.zh-CN.md#repair-preferences)

对已有接入的安装执行版本替换时，审阅会检查三份安装偏好的权限和实际运行、缓存目录。即使文件内容不变，审阅后替换了文件或修改了权限也需要重新审阅。仅检查版本元数据的 `--check` 不会修复或重写这些文件。

包替换与集成是不同持久阶段。npm 成功不等于升级完成。集成失败、中断或 npm 执行期间发生配置修改，均保留未完成记录；重新审核实际状态后再恢复，不宣称 npm 与配置整体原子。完成的转换保留方案、项目绑定、执行授权及独立关闭选项。集成验证成功后重启 Claude，加载匹配资源。

### 在 Claude Code 2.1.330 上恢复 3.16.4 升级

如果未完成事务的目标是 3.16.4，且 Claude Code 2.1.330 拒绝了内置插件目录校验，请在独立的 npm 环境启动 v3.16.5 管理器。指定原来的持久安装前缀和 Claude 配置目录。审核目标仍为 3.16.4。

```text
npx --yes --package @fbincon/claude-code-statusline@3.16.5 -- claude-statusline recover --package --version 3.16.4 --prefix PATH --config-dir PATH --dry-run
npx --yes --package @fbincon/claude-code-statusline@3.16.5 -- claude-statusline recover --package --version 3.16.4 --prefix PATH --config-dir PATH --yes
```

恢复完成后，先用 `claude-statusline doctor` 核对集成，再从原前缀正常执行 `update --version 3.16.5`。恢复使用已保留的归档，并核验自有插件缓存及后端绑定。 [Issue #292](https://github.com/fbincon/claude-code-statusline/issues/292)

## 受保护历史清理

历史按所选安装前缀分页。显式清理仅接受选中的已完成、无引用且归属明确的记录，在安装／配置锁内重新审核。运行或无法确认退出的执行器、未完成事务、仍连接的控制入口、当前／上一版本回退材料及必要快照受到保护。引用或归属无法读取时拒绝删除。配置还原始终独立审核，不会隐式恢复来源执行许可。

## 单独恢复配置

```text
claude-statusline recover --restore-config pkg-BACKUP_ID --prefix /chosen/prefix --config-dir /chosen/claude --dry-run
claude-statusline recover --restore-config pkg-BACKUP_ID --prefix /chosen/prefix --config-dir /chosen/claude --yes
```

用操作输出的完整 UUID 备份 ID 替换 `pkg-BACKUP_ID`。审核列出文件及修订。明确提供 prefix 时，此配置恢复无需 npm。恢复范围包括显示配置、方案集合及项目绑定。调整子代理行接入时遵循当前安装的渲染器偏好与归属规则。保留当前来源执行授权、编辑器与采集器选择、界面偏好及 Claude 无关设置。

降级到尚未提供 AgentRow Mod 的软件包时，较新版本的恢复程序先撤下本工具的子代理行插件，取消待完成的交接，再运行旧安装器。如果宿主支持已验证的命令回调，已启用的自定义行可以恢复到旧命令。此过程保留第三方子代理行设置和手动禁用的插件状态。

恢复先校验快照哈希，在配置锁内重查当前修订，并通过既有文件事务备份被替换内容。快照缺失、变化或并发编辑会阻止操作。兼容性检查不通过时，回退会在替换包前停止。可单独恢复适用快照或保存兼容的显示设置，再重新审核回退。

为回退调整显示配置前，先导出以后还想使用的显示配置及 Profile。审核报告 `scope_label_schema` 时，将用户默认及所有受影响方案的三个主会话标签字段恢复为继承并保存。如果还报告 `icon_schema`，将全局图标风格改为 `legacy`、`unicode`、`ascii` 或 `off`，并清除或更换主栏、子代理行中的逐项新风格，包括禁用实例上的风格。旧版渲染器仍可使用固定字形。受影响的方案即使未绑定项目也需要保存。运行 `claude-statusline rollback --check` 确认目标版本可读取全部已保存的显示配置后再继续。[存储规则](reference/cli.zh-CN.md#显示配置)

## 更早版本及手动安装

v3.7.0 之前的版本需手动恢复：停止 Claude，按需导出当前显示选项，保留可用的 Node／包入口及兼容的变更前配置备份，再用 npm 将精确旧版本安装到选定 prefix。只恢复适用产品配置，保留无关设置和当前关闭选项，运行该版本的 `install` 与 `doctor` 后重启 Claude。Python 时代的恢复见[用户指南](USER_GUIDE.zh-CN.md#升级)。npm 失败且结果不明时，先检查实际状态再安装。

参阅 [CLI 参考](reference/cli.zh-CN.md)、[npm 安装规则](https://docs.npmjs.com/cli/v11/commands/npm-install/)及[实现／验收记录](development/history/deliveries/m8-m9-delivery.zh-CN.md)。

## 相关指南

- [首次设置](SETUP.zh-CN.md)
- [用户指南](USER_GUIDE.zh-CN.md)
- [输入诊断](DIAGNOSTICS.zh-CN.md)
