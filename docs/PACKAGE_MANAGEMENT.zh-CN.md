# 包升级、回退与恢复

[English](PACKAGE_MANAGEMENT.md) | **简体中文**

版本管理由 CLI 或两个编辑器显式发起。渲染及双编辑器不会检查新包。请使用持久 npm 全局安装；[首次入口](SETUP.zh-CN.md#首次入口与-npm-持久安装)可审核并创建该安装。源码仓库和工程候选包使用显式开发命令。

## 在两个编辑器中审核

在任一编辑器打开 **设置 → 版本与安装**。首页显示已装版本、安装渠道和未完成事务。**安装详情**会列出所选前缀、配置目录、Node 和 CLI 入口、文件清单摘要与已记录来源，以及 PATH、npm 默认前缀和 Claude 绑定等证据。有多个可能的安装位置时，请在此填写前缀。留空可重新识别安装位置。

详情会显示哪些已登记的 Claude 目录仍共用同一个包。插件条目分别展示产品是否请求启用、用户是否在 Claude 主动禁用、兼容性暂挂、注册状态、源与缓存匹配情况，以及会话加载或使用证据。

安装预演会读取 Claude 保存在本机的插件登记。登记存在且缓存匹配时，预演仍可能列出配置和验证步骤。是否已在当前会话加载，需要单独核对。

页面用横线分隔**版本选项**、**检查与变更**和**安装与恢复**。方向键在可用操作之间移动，跳过分组标题。

选中**目标版本**按 Enter，可输入精确版本。留空时，检查和升级按所选渠道解析版本，回退使用前次成功版本。选中**渠道**按 Enter，可选择**沿用安装渠道**、**latest** 或 **beta**。该选择用于当前页面发起的自动检查和升级，精确版本优先。

选择**检查版本元数据**会连接已配置的 npm registry。审核先展示结果和可执行的下一步，再列出技术详情。升级、软件包回退和未完成事务恢复审核使用 dry-run，在临时目录暂存并禁用生命周期脚本。打开**恢复与历史**可检查包事务并审阅包配置快照。有未完成事务且确认没有正在运行的执行器时，才会提供包事务恢复。执行器状态不明时暂停恢复。查看普通配置备份、占用和清理选项，请打开[**备份与空间**](#backups-and-storage)。

等待、失败或取消时，审核页保留本次请求的动作、版本或渠道和安装目录。完成后也显示实际审核结果。在**恢复与历史**中，先核对未完成的事务和已知的目标版本，再继续操作。

审核确认已装构建与目标一致后，可直接返回编辑。如果版本相同但构建不同，或登记的安装身份存在冲突，请核对证据，再选择**替换此构建**。确认页默认选中取消。在审核页和清理页中，Enter 提示随当前选中行变化。光标停在说明行时，可按方向键移到操作行。

升级和回退时核对动作、目标版本与安装前缀，还原时核对备份、配置目录与已审核文件。历史清理会注明选中的记录和即将删除的保留材料。确认页默认选中取消。方向键选择动作，长详情可用 Page Up/Down 翻阅。

按当前返回键（默认 Q）返回上一级，选中条会回到原条目。外部编辑器也支持 Esc。两个编辑器都支持 Ctrl+G 返回或取消文字输入。内部窗格的 Esc 由 Claude Code 管理。

首页的**当前审核**和**执行进度**可重新打开对应报告。两个编辑器都会跟踪当前可见的审核或执行进度。暂停或继续默认用 U，立即重读默认用 R，以当页提示为准。页面提示 L 时可重读本机安装状态，C 在执行前取消本视图审核。字母键以当前快捷键设置为准。详见[跟踪任务与作业进度](EDITORS.zh-CN.md#follow-task-and-job-progress)。

审核绑定安装身份、已保存配置、来源刷新策略、精确目标及完整性。审核会列出受影响的设置和文件、备份范围、插件操作及重启要求。例如仅刷新自有技能时，即使 `settings.json` 无需编辑，报告也会列出技能文件。确认后才能执行的宿主操作会单独标明。审核输入变化后须重新审核。

退出首页时取消本视图的临时审核或分离执行查看。审核依据已保存配置，保留未保存显示草稿及来源授权。执行和历史清理各自需要显式审核，均以当前用户的权限运行。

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

审核比对所选软件包与已登记的安装身份，报告已验证一致、证据未经核实或身份冲突。`--check` 读取 registry 元数据，报告 `artifact_verified: false`。即使版本号相同，目标构建也可能待核验。`--dry-run` 会按需暂存并验证产物。已记录的完整性和清单证据足以验证同一构建时，可直接返回 `unchanged: true`，节省一次下载。编辑器明确要求按 registry 摘要验证时，仍会核对归档。两种命令都保留目标安装和配置，暂存和 npm 可使用临时文件及普通缓存。

存在多套安装时指定 `--prefix PATH`，并用 `--config-dir PATH` 选中拥有接入的 Claude 目录。npm 默认前缀没有产品包时，可以选择已核验的非默认安装。请选择 npm 缓存之外、当前账户可写的前缀。没有 Claude 接入的安装只更换包，已有接入则要求可识别的兼容宿主，并刷新其自有资源。

如果两个 Claude 目录绑定到同一前缀，更换包会影响共用的可执行入口。审核会列出其他已核实的绑定，指出需要刷新接入的目录。变更接入只写所选的 Claude 目录。准备好刷新其他目录时，分别运行 `install` 并重启对应的 Claude 会话。绑定记录缺失或无法核实时，共用情况仍待确认。

前缀可写时，`install` 会在持有软件包锁的情况下先登记所选目录，再接入 Claude。若软件包变更正在执行或等待恢复，请先完成该操作，再接入其他目录。只读的系统安装可能允许接入但无法登记。遇到这种情况，更换软件包前请自行核对其他 Claude 目录。

已接入 Claude 的安装变更版本时，如遇[偏好权限问题](reference/cli.zh-CN.md#repair-preferences)，请先修复再重新审核。确认变更后，命令会在已有的运行和缓存目录创建并移除临时文件，验证可写后才会替换软件包。探测失败时停止替换。预演或取消操作时跳过这些探测。

<a id="downgrade-layout"></a>

### 降级前准备旧路径

包审核报告 `installation_layout` 时，目标包需要旧路径，且至少一个受影响的 Claude 目录使用当前布局。保留当前 CLI，先关闭受影响的 Claude 会话和编辑器，再准备旧布局。

```text
claude-statusline migrate --to legacy --config-dir "/chosen/claude" --dry-run
claude-statusline migrate --to legacy --config-dir "/chosen/claude" --apply
claude-statusline rollback --config-dir "/chosen/claude" --dry-run
```

如果有多套 npm 安装，请在包审核中指定匹配的前缀。其他受影响的目录如果也共用此套软件包，必须分别准备旧布局后再审核降级。迁移会按审核将当前保存值写入旧路径，并重新绑定归属本工具的插件源。再次更换包前，先解决路径冲突或中断的迁移。目标包的配置格式与宿主兼容检查仍然适用。参见[迁移与恢复](USER_GUIDE.zh-CN.md#migrate-installation-layout)。

如果你在 Claude 中禁用了 Runtime，请用 `rollback --dry-run` 核验目标包的实际插件文件。目标包缺少[禁用保护](reference/cli.zh-CN.md#协议与-schema-版本)时，若已核验的缓存与目标一致，可以沿用已禁用的注册。若必须重装插件或无法确认禁用状态，审阅会报告 `runtime_disabled_refresh`，在替换软件包前停止。请保留当前软件包或选择兼容构建。更换同版本的其他构建时也会进行这项检查。

### 回退前检查快捷键

用 `rollback --check --json` 检查元数据，或用 `rollback --dry-run` 在临时目录校验安装。两者选其一。出现 `shortcut_schema` 表示目标编辑器无法读取已保存的快捷键。分端改绑、强制本端预设、扩展按键和新保存的进度按键需要[当前快捷键格式](reference/cli.zh-CN.md#editor-shortcut-preferences)。旧格式中的进度按键也可能阻止回退。检查会保留文件原样。

如果仍需使用旧版，请先用 [`config shortcuts export`](reference/cli.zh-CN.md#shortcut-commands) 另存一份。用 `config shortcuts reset ACTION --scope SCOPE --dry-run` 预览清除不兼容改绑的结果，只移除已审阅的设置，再重新检查目标包。快捷键变化会让原审核失效。包备份与 `recover --restore-config` 均不包含快捷键。日后换回兼容的编辑器时，可先预览导入这份独立副本，再决定是否替换现用按键。

若编辑器提示已跳过旧改绑，导出和局部重置暂不可用。请先单独复制当前布局的快捷键文件，在编辑器核对可用键，选择**保存快捷键**写入核对后的映射，再重新检查目标包。原始副本保留旧条目，可能无法通过严格的导入校验。参见[快捷键文件路径](reference/cli.zh-CN.md#配置文件)。

若包替换中断，原安装已缺失、残缺，或精确目标已安装，`recover --package` 可完成已验证目标的恢复并原样保留快捷键文件。若目标无法读取该文件，审核结果的 `configuration_conflicts` 仍会列出 `statusline-shortcuts.json`。恢复到兼容的编辑器之前，旧版可能使用预设键。

<a id="包操作诊断"></a>

## 包操作诊断

`update --check --json` 报告元数据兼容性，`update --dry-run` 进一步验证包产物。`recover --package --dry-run --prefix PATH --config-dir PATH` 检查保留的包事务。`recover --restore-config BACKUP_ID` 单独处理配置恢复。精确命令见[脚本操作](#脚本操作)和[包事务恢复](#包事务恢复)。

## 执行、脱离和重新连接

版本页完成兼容且已验证的审核后，单独确认执行。未保存草稿必须选择：保存成功并重新审核、导出到新文件、明确放弃，或取消并保留草稿。导出不标记为已保存。保存结果未知时先只读对账；已保存配置变化后重新审核。执行前再次检查安装身份、配置修订、准确目标及完整性。

交接返回持久执行 ID 和被替换包之外的独立 Node/JS 控制入口，旧编辑器进入只读状态。外部编辑器跟踪执行阶段和包、集成、配置各自的结果，直到取得明确终态。执行器状态未知时降低查询频率，按刷新键可立即查看。

关闭页面仅脱离执行，未完成时重新打开可查看或审核恢复。外部编辑器会核验保留的执行程序，并用当前编辑器自身的 Node 运行其 JS 入口，因此换用另一套受支持的 Node 安装也可重新连接。回退至旧编辑器协议后仍使用保留入口读取进度。完成后重新打开外部编辑器或重启 Claude。包成功但集成失败仍属未完成，可恢复。

在两个相邻版本间读取进度时，仅限已核验的原保留入口。若执行器不接受当前请求，编辑器会先核对执行 ID、配置目录与控制入口，再按[保留入口的只读兼容规则](development/contracts.zh-CN.md#传输与操作)查询。遇到版本冲突时，写入操作不会自动重试。

## 脚本操作

以下为 v3.7.0 → v3.8.0 的历史迁移示例。在更新版本的安装上，`update --version 3.8.0` 属于降级并会被拒绝，旧版本还有各自的配置兼容限制。

```text
claude-statusline update --version 3.8.0 --prefix /chosen/prefix --config-dir /chosen/claude --yes
claude-statusline rollback --version 3.7.0 --prefix /chosen/prefix --config-dir /chosen/claude --yes
```

非交互包变更必须同时指定精确 `--version`、明确的 `--prefix` 和 `--yes`。预演要求明确确认构建替换时，还须添加 `--replace-build`。回退到同版本的上一构建时，会核对记录中的清单摘要。无法核验上一构建时停止。隔离安装请指定 `--config-dir`。本机路径按需要加引号，Windows 可运行 `claude-statusline.cmd`。

自动转换从真实已发布 v3.7.0 产物起验收。该历史兼容记录固定 SHA-256 `b1afec4a234368ab0ef2e23f728b8204122c86e17213af32738b6f3d84363e95`，registry 元数据不能替换成另一份旧包。新包提供版本化 `statuslineCompatibility` 声明；当前版本与读取范围见 [CLI 参考](reference/cli.zh-CN.md#协议与-schema-版本)。声明缺失／未知、运行时／宿主不支持或配置不可读时，阻止替换。

v3.7.0 本身没有包管理命令。从它升级时，可运行较新的公开管理器：`npx @fbincon/claude-code-statusline@3.8.0 update --version 3.8.0 --prefix PATH --config-dir PATH`，或使用之前事务输出的保留恢复入口。初次 npx 下载由 npm 控制；管理器另行审核持久安装变更。

## 包事务恢复

普通 `recover` 如果提示插件仍需包恢复，待处理的事务会继续保留。请用原安装前缀和配置目录预演包恢复，核对目标后通过已验证的包继续处理。

```text
claude-statusline recover --package --prefix /chosen/prefix --config-dir /chosen/claude --dry-run
claude-statusline recover --package --version 3.8.0 --prefix /chosen/prefix --config-dir /chosen/claude --yes
```

每次操作都会记录前缀、原安装与目标身份、已验证的压缩包、配置原始快照及阶段。当前布局将这些记录写入 `<CLAUDE_CONFIG_DIR>/claude-statusline/recovery/packages/transactions/pkg-ID/`，旧布局使用 `<CLAUDE_CONFIG_DIR>/statusline_runtime/package-management/transactions/pkg-ID/`。前缀锁协调来自不同配置目录的操作，前缀标记指向未完成记录，历史记录保留在原路径。

执行器在 npm 替换前复制到包目录之外。保留的 `recovery-runner/bin/claude-statusline.js` 属于事务恢复材料，不是另一套受管理安装，Claude 也不会绑定到它。已安装版本缺少恢复命令或入口损坏时，以 Node 运行此入口；完成恢复及所需配置还原前，请保留它所属的事务目录。

恢复先检查磁盘上的实际包。目标已有效安装时，验证后接续集成，不重复全局 npm 替换；记录中的旧包／不完整包可在审核后通过已验证的保留压缩包修复。发现其他包、目标变化或无效记录时停止。普通 `recover --dry-run` 处理独立文件／插件事务，须先解决这些记录再恢复包操作。

如果未完成的包事务负责恢复 AgentRow 刷新，普通 `recover` 和 `recover --dry-run` 会提示使用 `recover --package`。通过 macOS 的 `/var` 等系统路径别名选择配置目录时也能识别该事务。恢复包事务时，请使用相同的 npm 安装前缀与配置目录。

如果诊断指出某份偏好损坏或权限不符，请单独审阅该文件的修复。恢复包事务和还原备份各有专用命令。[修复偏好文件](reference/cli.zh-CN.md#repair-preferences)

对已有接入的安装执行版本替换时，审阅会检查三份安装偏好的权限和实际运行、缓存目录。即使文件内容不变，审阅后替换了文件或修改了权限也需要重新审阅。仅检查版本元数据的 `--check` 不会修复或重写这些文件。

包替换和接入分别记录。执行结果会列出已应用的文件变更和已完成的插件操作。集成失败、中断或 npm 执行期间发生配置修改时，程序会保留未完成记录。请重新审核实际状态再恢复。完成的转换保留方案、项目绑定、执行授权和已保存的禁用选择。接入验证成功后重启 Claude，加载匹配资源。

### 在 Claude Code 2.1.330 上恢复 3.16.4 升级

如果未完成事务的目标是 3.16.4，且 Claude Code 2.1.330 拒绝了内置插件目录校验，请在独立的 npm 环境启动 v3.16.5 管理器。指定原来的持久安装前缀和 Claude 配置目录。审核目标仍为 3.16.4。

```text
npx --yes --package @fbincon/claude-code-statusline@3.16.5 -- claude-statusline recover --package --version 3.16.4 --prefix PATH --config-dir PATH --dry-run
npx --yes --package @fbincon/claude-code-statusline@3.16.5 -- claude-statusline recover --package --version 3.16.4 --prefix PATH --config-dir PATH --yes
```

恢复完成后，先用 `claude-statusline doctor` 核对集成，再从原前缀正常执行 `update --version 3.16.5`。恢复使用已保留的归档，并核验自有插件缓存及后端绑定。 [Issue #292](https://github.com/fbincon/claude-code-statusline/issues/292)

<a id="backups-and-storage"></a>

## 备份与空间

在任一编辑器中打开**设置 → 版本与安装 → 备份与空间**，或运行 `claude-statusline storage`。清单显示选定的 Claude 目录、已知总占用与预计可释放容量，包含普通配置备份、保留的包归档和恢复程序。清单不完整时，会指出无法核验的证据。容量按文件逻辑字节数统计，实际释放的磁盘空间可能不同。

备份很多时，清单会先核验其中一部分。预计可释放容量仅计入已核验且允许清理的条目。选中待核验的备份可读取完整内容。若删除期间出现新文件、文件被占用或进程中断，请重新查看清单。工具会保留无法核验的残余内容，已删除的条目不能通过撤销恢复。

选中一项后按 Enter，查看归属、路径、大小、保留时长、引用和保护原因。请选择拥有这些数据的 Claude 目录。清理包记录时，还需选择对应的 npm 前缀。管理普通备份与符合条件的缓存时，可以省略前缀。文件、插件、包事务或布局迁移未完成时，按清单中的指引接续，先处理未完成的操作，再变更受影响的数据。无法确认执行器已退出时，工具会保留记录。

### 还原普通备份

选中备份后选择**审阅还原**。审阅将备份的原目标映射到生效布局，并列出已保存设置会发生的变化。可从 `.before` 快照还原兼容文件或支持的字段。`.absent` 标记可移除符合条件的产品文件。对 Claude 共用的 `settings.json`，工具核查归属后仅合并支持的字段。旧备份缺少历史摘要或权限记录时，审阅会说明证据边界。

核对文件和字段变化后再确认还原。确认页默认选中取消。成功变更时，会为替换前的状态创建新备份。还原新增或变更的数据源定义后，需重新审核授权。与当前定义相同的数据源沿用当前授权。审阅提示需要刷新接入时，请另行审阅 `install`。

重新打开编辑器后，还原的界面语言或快捷键才会生效。当前会话继续使用原有语言和按键。

还原影响未保存草稿时，可以保留或导出草稿，也可先保存草稿，再重新审阅还原。要继续保存保留的草稿，先将其与已保存的修订比较。确认后未收到结果时，先选择**核对保存状态**，再决定后续操作。参见[编辑器保存与恢复](EDITORS.zh-CN.md#save-cancel-and-recover)。

### 释放空间

选中可移除的条目后选择**审阅清理**。确认前核对范围和预计可释放容量。工具只处理已审阅的条目，在对应锁内复核其身份与引用，并在磁盘上核实删除结果。条目变化或出现新引用时，须重新审阅。取消会保留文件及其权限。

清单保护活动中的恢复材料、当前版与上一版回退产物、必要的卸载和接管证据，以及归属未知的文件。已核验的 Git 状态、分支、差异和显示样本，以及派生的用量显示快照，通过相应的写入锁和活动状态检查后可以清理。用量账本、去重分页、来源观测历史和活动会话状态会保留。清理失败的包执行记录前，必须核实执行器退出、实际结果和引用状态。

脚本所需的盘点、预演与修订确认语法见[存储管理命令](reference/cli.zh-CN.md#storage-management)。包快照使用[单独恢复配置](#单独恢复配置)。强制接管后要恢复原状态栏，请[审阅解除接入](USER_GUIDE.zh-CN.md#卸载)。

## 受保护历史清理

反复安装同一构建可能留下多个事务。要识别较早的副本，清理流程会核对已安装文件清单的摘要是否与安装记录及其对应事务一致。证据不足时，所有可能对应当前安装的记录均受保护。若清理中断，请核对保存状态并审阅剩余文件。工具会保留无法识别的残留文件。

包历史页继续提供所选前缀下已完成且无引用记录的清理。包历史审阅和空间清单都执行上述保护规则。包配置快照仍需单独审阅。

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
