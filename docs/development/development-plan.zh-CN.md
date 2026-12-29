# 开发计划

[English](development-plan.md) | **简体中文** · [路线总览](roadmap.zh-CN.md) · [开发指南](README.zh-CN.md)

本计划说明如何定义工作包的范围、依赖、实施切片和功能验收。[路线图](roadmap.zh-CN.md)维护优先级与状态，[历史索引](history/README.zh-CN.md#delivery-records)汇集实现、发布和验证证据。现行用法见[使用指南](../USER_GUIDE.zh-CN.md)，语言维护见[翻译指南](i18n.zh-CN.md)。

<a id="work-index"></a>

## 工作包索引

- **已选工作** · [安装与运行管理](#installation-management) · [优先级与依赖](roadmap.zh-CN.md#installation-management)
- **现行规划** · [未选候选与进入条件](roadmap.zh-CN.md#candidates) · [共同设计约定](#design-rules) · [验收矩阵](#acceptance-matrix) · [交接](#handoff)
- **已交付工作** · [原始设计](history/work-package-designs.zh-CN.md#completed-designs) · [交付与验证记录](history/README.zh-CN.md#delivery-records)

<a id="installation-management"></a>

## 安装与运行管理

用户升级、迁移配置或重装时，应能确认**哪一套安装会改变、哪些内容会保留，以及变更失败后如何恢复**。七个已选工作包的依赖、优先级和状态见[路线图](roadmap.zh-CN.md#installation-management)。[文件职责表](contracts.zh-CN.md#file-responsibilities)和 [CLI 参考](../reference/cli.zh-CN.md#配置文件)记录现行布局。

[保护写入](#install-01) · [定义文件规则](#install-02) · [合并目录和命名迁移](#install-03) · [核验安装](#install-04) · [恢复与清理](#install-05) · [解释操作结果](#install-06) · [维护验收覆盖](#install-07)

审查使用源码提交 [`e9a7453c`](https://github.com/fbincon/claude-code-statusline/commit/e9a7453c5329430a6ea2f7065c9465c6d7e476a1) 和 Linux 隔离安装。仅安装 npm 包时，Claude 目录没有变动。在 Claude Code 2.1.358 上直接接入后，产品新增四个专用顶层条目。保存方案、来源及可选偏好，启用计时和实时采集选项，并渲染 Git 与用量样例后，专用顶层条目增至八个文件和六个目录。该计数不含宿主共享位置和用户脚本。这些场景是回归输入。实施分支从主分支 [`521a3849`](https://github.com/fbincon/claude-code-statusline/commit/521a3849b9aa8ed96616d1702e8b39b62005b2ad) 起步，在隔离环境中复核了下表中的四项问题及私有偏好的权限差异。

<a id="install-01"></a>

### INSTALL-01 · 迁移前保护已有数据

该阶段保留了原有布局，先统一目录选择和导出保护，再处理偏好文件和观测缓存。兼容读取保留原始字节，正式写入复用[配置事务](../../packages/cli/src/recovery/files.ts)。以下场景描述修复前的基线。INSTALL-01、INSTALL-02 及配套 INSTALL-07 检查的结果见[交付记录](history/deliveries/installation-file-protection.zh-CN.md)。

| 已复现场景 | 首步改动与责任代码 | 验收证据 |
| --- | --- | --- |
| 环境变量已选定配置目录时，空的 `--config-dir` 仍将界面语言写入主目录的默认位置。快捷键命令会拒绝该参数。 | 管理命令、渲染和钩子共享目标选择规则。显式空路径或纯空白路径在写入前拒绝，空白环境变量按未设置处理。见[管理入口](../../packages/cli/src/main.ts)。 | 分别使用独立的主目录、环境变量目标和工作目录。验证省略参数、不同的空值形式、合法的空格及 Unicode 路径。被拒绝的调用不改动三个目录。保持静默的入口也使用同一生效目录。 |
| 显示和方案导出可覆盖测试备份副本，快捷键导出会拒绝。 | 让所有导出共用同一套目标保护规则。即使指定覆盖，也要保护现用配置、自有资源、状态与恢复资料。见[导出目标保护](../../packages/cli/src/config/transfer.ts)。 | 在隔离的备份目录中尝试导出到新文件、已有快照及两者的路径别名。验证操作被拒、原有字节和权限模式保留，以及导出到独立目标可成功。 |
| 显式指定编辑器或采集开关时，安装会先备份再替换模拟的未来版偏好。界面语言和快捷键写入会拒绝覆盖。 | core 的解析器和安装器区分文件缺失、损坏、旧版可读和新版尚不支持。替换文件的修复须单独审阅。见[安装逻辑](../../packages/cli/src/integration/install.ts)。 | 默认写入和带显式参数的写入均保留未来版文件的原始字节及未知字段。修复损坏文件前展示替换内容和备份计划。读取期间不迁移文件。 |
| 在不区分大小写的 Linux 目录中使用同一上下文，`Build` 和 `build` 的观测结果在有效与缺失之间交替。 | 保留两个逻辑 ID。由 ID 的原始拼写和上下文生成稳定摘要，用于观测文件名。同步更新查找、前缀扫描和裁剪。见[观测文件命名](../../packages/cli/src/sources/observations.ts)。 | 在区分和不区分大小写的文件系统上交替刷新两个不同的值，重新打开后两值均保留。核验 ID、修订和上下文后才读取旧条目。归属不明的观测保持不可用，等到已获授权的定时或手动刷新再取值。迁移不得执行命令或访问外部服务。 |

<a id="install-02"></a>

### INSTALL-02 · 定义文件归属与访问规则

[文件职责规则](contracts.zh-CN.md#file-responsibilities)覆盖选定的配置、运行、缓存和安装位置。普通重装会提示用户单独[审阅修复](../reference/cli.zh-CN.md#repair-preferences)。修复确认绑定目标、文件身份、原始字节、权限和替换内容。保持现有偏好格式、编辑器协议和旧备份的读取范围。

1. **统一定义各类文件。** core 为每类文件定义稳定职责、格式、生命周期和允许的操作。platform 解析实际路径并检查归属、链接、权限和大小限制。CLI 在读写、导出保护、编辑器监控、诊断和恢复中使用同一套规则。纳入运行状态和缓存目录的覆盖选项。实际路径清单与 Claude 会话输入分别维护。
2. **按职责应用规则。** 产品目录内采用小写英文和连字符命名。保留公开命令、技能名称、地区语言代码、不透明 ID、包清单和宿主约定。分别规定各格式的 UTF-8、字段校验、换行和时间戳规则。保留独立的版本读取范围与现有读取器。读取须保留原始字节。
3. **区分检查和修复。** 报告各类私有偏好文件的权限偏差，审阅后才修改。POSIX 私有文件和目录分别使用 `0600` 和 `0700`，Windows 遵循适用的 ACL。沿用普通包文件的权限规则，共享文件仍由 Claude 管理。在目标目录内写入临时文件并原子替换。

**验收。** 在隔离环境中将三份偏好文件均设为 `0644`。基线测试中，普通重装修复了另外两份，原生编辑器偏好仍为 `0644`。验收要求三者诊断一致，检查时不修改文件，修复后权限符合预期，无关文件原字节保留。单独测试正常可读的公开 npm 清单文件。区分无落盘读取、获取锁的读取和临时写入探针。

<a id="install-03"></a>

### INSTALL-03 · 一次完成目录和命名迁移

[交付记录](history/deliveries/installation-layout-and-identity.zh-CN.md)涵盖 INSTALL-03、INSTALL-04 及其配套的 INSTALL-07 检查。

以下用 `C` 表示所选 Claude 配置目录。全新默认安装先核验归属，再占用唯一的产品专属顶层目录 `C/claude-statusline/`。已有安装继续沿用原路径，用户明确审阅并确认[迁移](../reference/cli.zh-CN.md#migrate-layout)后才切换。设置向导、安装和升级仅提示迁移命令。用户自建的 `C/statusline/`、无关文件、npm 安装目录与前缀锁、Claude 的 `settings.json`、`skills/`、插件注册表和缓存留在原位。

| `C` 下的旧位置 | 产品根下的当前位置 | 须保留的内容 |
| --- | --- | --- |
| `claude-statusline.json`、`claude-statusline-profiles.json` | `config/display.json`、`config/profiles.json` | 显示配置、实例 ID、方案和项目绑定 |
| `claude-statusline-sources.json` | `config/sources.json` | 定义、绑定和已有授权决定，不授予新权限 |
| `claude-statusline-features.json`、`claude-statusline-native.json` | `config/external-editor.json`、`config/native-editor.json` | 用户明确关闭编辑器的选择，包括已暂挂的选择 |
| `claude-statusline-runtime.json` | `config/collection.json` | 计时及实时指标的选择 |
| `statusline-ui.json`、`statusline-shortcuts.json` | `config/ui-language.json`、`config/shortcuts.json` | 界面语言和各编辑器的快捷键绑定 |
| `statusline-native/`、`statusline-runtime/`、`statusline-agent-rows/` | `marketplaces/` 下保留三个原名 | 市场与插件 ID、后端绑定和禁用状态 |
| `statusline_runtime/installation.json` 和同目录的 `agent-row-*.json` | `state/integration/binding.json` 和同目录的子代理行文件 | 后端绑定、接入方式和会话证据 |
| `statusline_runtime/plugin-preferences.json` 和 `plugin-evidence.json` | `state/integration/` 下保留原名 | 宿主内主动禁用的选择和与安装构建绑定的使用证据 |
| `statusline_runtime/` 中的会话、实时采集和来源记录 | `state/sessions/`、`state/live-observations/`、`state/sources/` | 回合、子代理时长、观测和作业 |
| `statusline_usage_v2/`、`git_cache/` | `state/usage/`（`state.json` 更名为 `ledger.json`）、`cache/git/` | 用量账本和去重分页一并保留。重建派生视图与 Git 样本。 |
| `statusline_runtime/slash_tui/` 和锁 | `run/external-editor/`、`run/locks/` | 进行中的交接和整个过渡期间共享的锁身份 |
| `backups/statusline/`、`statusline_runtime/transactions/`、`statusline_runtime/package-management/` | 新记录使用 `recovery/backups/`、`recovery/transactions/`、`recovery/packages/` | 历史路径、备份元数据、恢复执行器与引用在原处保持可读 |

保留[运行目录覆盖规则](../../packages/cli/src/runtime/context.ts)。若 `CLAUDE_STATUSLINE_RUNTIME_DIR` 指向 `C` 以外的位置，单独盘点该目录，默认保留原位。经审阅跨卷迁移时，在目标卷上逐文件暂存、核验和发布，具备恢复条件前保留原件。软件包的安装记录、执行记录和事务仍分置于 `recovery/packages/` 的独立子目录。

**为何需要按顺序迁移。** 带连字符的 `statusline-runtime/` 存放插件源，带下划线的 `statusline_runtime/` 存放状态。[文件职责规则](../../packages/core/src/config/file-rules.ts)分别映射两者，避免重名。每次渲染从一个经过核验的布局标记选择本次使用的路径。

1. **先读取并预演。** 在不创建文件或目录的情况下盘点两种布局。为每个逻辑角色列明归属、修订、目标位置和处理方式。已有安装在显式迁移前继续使用旧路径。遇到内容不同的新旧副本、归属未确认的目标、内部链接或未解决的事务时停止。展示冲突，由用户审阅，避免按修改时间自动选择。
2. **协调写入进程。** 识别共用此配置根的旧 CLI 绑定与会话，暂停写入并等交接和回放结束。无法独占或无法确认执行器已退出时停止。持有现有锁后复核已审阅的修订，保存原始字节、权限和文件缺失状态的快照，并逐项记录发布情况。核验整套文件后再持久记录生效布局。每个资源在过渡期间共用同一把锁。
3. **重新绑定并支持恢复。** 通过宿主的官方操作重新注册已迁移的插件源，核对已安装的缓存、身份和偏好。保留旧事务日志读取器及[卸载历史证据](../../packages/cli/src/integration/ownership.ts)。中断后接续操作，或还原已核验的快照。准备降级时，审阅并将当前值写回旧版可读路径。无法保证旧版可读时拒绝降级。单独启动旧程序仍可能重新创建旧文件。如出现分歧，按已选布局读取，停止受影响的写入并要求核对冲突。

**验收。** 覆盖全新和旧版安装、新旧副本一致或冲突、发布与注册中断、重复迁移、切换后重启旧写入进程、外部运行根及降级。回放同一份会话转录后，核对设置、权限、禁用选择、来源授权及累计结果。通过[安装及官方宿主测试](testing.zh-CN.md#installation-file-checks)在支持的平台核验迁移和插件注册。

<a id="install-04"></a>

### INSTALL-04 · 核实安装身份，预演实际影响

1. **定位安装。** CLI 与编辑器复用[软件包检查](../../packages/cli/src/management/inspection.ts)，比对显式指定的前缀、npm 默认前缀、当前运行入口、PATH 和 Claude 绑定。替换前列明冲突。临时 npx 入口可将接入工作交给已核验的持久安装。独立恢复程序仍可在被替换的软件包之外运行。
2. **区分同版本构建。** 核对 Node 和 CLI 路径、版本、文件清单摘要及已登记的来源。安装检查和[更新审阅](../../packages/cli/src/management/service.ts)都要区分已核验一致、目标尚未核验和记录冲突。接管或替换同版本的另一份构建前，要求用户明确选择。
3. **预演并复核。** 列出受影响的字段、技能文件、备份范围、插件操作和重启要求。即使 `settings.json` 不变，也要列出实际[计划变更的文件](../../packages/cli/src/integration/install.ts)。标明预演无法核验的宿主操作。若两个 Claude 配置根共用安装前缀，说明其他已知接入的刷新需求，只修改所选配置根的宿主设置。审阅时纳入数据源自动刷新策略。持锁后如发现目标或修订已改变，停止提交。文件写入后若注册失败，逐项报告已完成的阶段。
4. **保留用户意愿。** 三个插件分别记录产品偏好、宿主内主动禁用、兼容性暂挂、注册、加载和实际使用证据。把当前包内资源与插件源和缓存比对。用户主动禁用后，重装时保留该选择，直至用户明确改变。历史选项同时改变计时和实时指标时，预演展示两项结果。

**验收。** 使用可正常运行的非默认前缀，并将 npm 默认前缀指向空目录。模拟版本相同、登记摘要不同的安装，检查所有入口是否都说明冲突。只修复一份改过的受管技能，对照预演、实际文件字节和备份。将两个配置根绑定到同一前缀，比较升级前后两处配置。在 Claude 中禁用三个插件，重新执行 `install`，再解除接入、重装并检查重启后的会话。原先的 Linux 失败样例中，`install` 保留了三项禁用意愿，但原产品偏好仍开启时，卸载后重装重新启用了 Native 和 Runtime。

<a id="install-05"></a>

### INSTALL-05 · 明确恢复与清理的边界

[交付记录](history/deliveries/installation-recovery-and-diagnostics.zh-CN.md)涵盖从 [`4265edb8`](https://github.com/fbincon/claude-code-statusline/commit/4265edb8600f6f0037b01b917cab080dcea2f178) 开始实施的 INSTALL-05、INSTALL-06 及其配套的 INSTALL-07 检查。此次交付将[普通备份证据](../../packages/cli/src/recovery/backups.ts)、[受保护的包历史](../../packages/cli/src/management/history.ts)与[缓存归属](../../packages/cli/src/recovery/cache.ts)汇入同一份[只读清单](../../packages/cli/src/recovery/inventory.ts)。

[存储管理命令](../reference/cli.zh-CN.md#storage-management)和[两个编辑器](../PACKAGE_MANAGEMENT.zh-CN.md#backups-and-storage)提供相同的还原与清理操作。逐项显示大小、归属、保留时长、引用和保留原因。按原位置统计恢复程序和归档，包括运行目录中的副本。区分逻辑大小、大小未知和预计可释放容量。

| 操作 | 审阅范围 | 中断或冲突时的验收 |
| --- | --- | --- |
| 接续操作 | 识别未完成的文件、插件或包事务日志，指向对应恢复入口。 | 执行器存活情况不明或引用不可读时停止。接续已核验的操作，避免重复执行已完成的替换。 |
| 还原设置 | 分别预演选中的普通备份（含 `.before` 和 `.absent`）与显示、方案的包快照。 | 核对原目标与当前修订。保留无关的 Claude 改动，复核绑定，恢复命令或网络权限必须另行审阅。 |
| 释放空间 | 区分可重建缓存和保留备份。删除前持有相关锁并复核归属与引用。 | 保护活动操作、当前与上一版回退材料、必要的卸载证据和未知文件。先核对失败执行记录和引用，再决定是否清理。核对实际删除结果，重复操作不产生额外变动。 |
| 解除接入或重装 | 区分移除接入、卸载 npm 包、保留数据与可选的原状态栏恢复审阅。 | 强制接管后核对原始备份，只还原已审阅的 `statusLine` 字段。若第三方后来修改了该字段，须阻止还原。保留其他设置与用户文件。 |

保留[现有恢复流程](../PACKAGE_MANAGEMENT.zh-CN.md)。覆盖没有未完成事务、普通备份仍有多页的场景。即使无关缓存有变化，仍须在锁内复核选中条目。在两个编辑器中核对取消操作没有写入，再用另一个进程修改审阅目标，确认旧审阅无法应用。若执行后没有收到回复，先回读实际状态，再提供新审阅。

<a id="install-06"></a>

### INSTALL-06 · 解释生效目标与操作结果

[配置目标摘要](../../packages/cli/src/config/target-summary.ts)、[预览来源](../../packages/core/src/editor/preview-evidence.ts)和[诊断报告](../../packages/core/src/diagnostics/report.ts)说明工具如何得到各项结果。[共享契约](contracts.zh-CN.md#传输与操作)规定编辑器请求。[CLI 参考](../reference/cli.zh-CN.md#协议与-schema-版本)分别登记接口版本和显示配置格式。

1. **说明改动范围。** CLI 服务解析目标并通过共享编辑器协议提供结果。首次设置、CLI、问答向导和两个编辑器共用目标摘要，注明用户默认、解析出的方案与项目根目录、共享宿主字段及生效时间。多步保存时带上已审阅的修订，冲突时保留草稿。界面语言、显示和 Claude 偏好仍各自提交。
2. **标明证据来源。** 区分样例与捕获输入、草稿与已保存设置，标注终端宽度和内边距。[数据源状态](../../packages/cli/src/sources/automatic-state.ts)先核对项目范围，再判断是否缺少会话。说明仅启用自动刷新也可能需要 Runtime 插件。分别说明授权、执行尝试、是否完成、是否有可用值、数值来源与新鲜度。
3. **便于脚本诊断。** [安装检查](../../packages/cli/src/integration/doctor.ts)与输入诊断共用稳定的原因代码、严重程度、目标、证据和下一步操作。除安装目录外，还要覆盖实际运行和缓存根目录。注明探针的影响。保留现有退出码、本地化文字、机器协议专用输出，以及渲染和钩子的静默容错。分享诊断结果前对路径与私有值脱敏。

**验收。** 绑定项目方案后修改用户默认，说明渲染仍采用项目方案的原因。在审阅与保存之间改变修订。分别核对 JSON 缺值与真实零值、来源超出适用范围与等待会话。将运行根目录指向普通文件，即使默认目录可写也要给出准确诊断。验证机器可读的失败结果、本地化指引和各终端特有的按键处理。

<a id="install-07"></a>

### INSTALL-07 · 持续验证各项保证

每个受影响的实施步骤都配套最小失败样例。[安装文件检查](testing.zh-CN.md#installation-file-checks)覆盖路径、偏好、迁移、回退、写入入口登记、安装身份和经审阅的清理。CLI 与编辑器共用的流程按[功能验收矩阵](#acceptance-matrix)验证。

- **核心与平台测试**覆盖目标选择、身份、文件职责和无效输入。并发编辑、写入失败与中断后核对字节、权限、锁与恢复。覆盖区分和不区分大小写的存储、Unicode、空格与 Shell 特殊字符。
- **安装与宿主测试**从全新安装开始，覆盖升级、迁移、取消、重启、降级与卸载。验证受支持的 Node 与操作系统组合、两个编辑器及适用的 Claude 宿主。实际观测、模拟、PTY 与物理检查分别记录。
- **维护检查**识别未归类的新文件或写入入口、缺少迁移或拒绝场景覆盖、双语指南不一致。刻意漏掉一项，确认对应检查能发现问题。产品使用文档与发布证据跟随实际交付的实现。

**完成依据。** 每条变更流程记录源码和产物身份、平台、检查、实际结果及剩余限制。既有缺口沿用[测试指南](testing.zh-CN.md#known-validation-gaps)的记录。文档检查只证明规划一致性。核验产品行为后才可将工作包标为完成。

<a id="design-rules"></a>

## 共同设计约定

- **保持定位：**状态栏负责清楚呈现任务、代理、项目和用量；详情与解释使用既有按需入口。保留真实零值及缺失、过期、部分、不支持等不同状态，不推断没有证据的任务结果。
- **共享实现：**core 保存纯配置、目录、Unicode、布局与解释规则；platform 负责文件、进程和终端；cli 编排服务；tui 与原生 Mod 适配交互。复用既有事务和任务存储。[当前架构](architecture.zh-CN.md)。
- **配置边界：**界面语言立即保存，显示语言和外观随显示 Save 保存，Claude 宿主偏好独立 Apply。预览、导入审阅和方案选择只产生候选草稿。用户级默认、命名方案和项目编辑目标始终可辨认。[方案语义](../PROFILES.zh-CN.md)。
- **兼容：**各接口独立演进，当前版本与读取范围见 [CLI 参考](../reference/cli.zh-CN.md#协议与-schema-版本)，行为见[共享契约](contracts.zh-CN.md)。先列明新增字段和旧数据解释，再决定具体版本。旧文件只读加载，实际迁移沿用备份和恢复机制。
- **扩展授权：**默认使用宿主输入及本地状态。外部文件源、联网提供方和命令分别启用，按用户配置登记。显示方案可以引用来源，但导入、预设选择和项目绑定不能授予执行或联网能力。
- **范围界限：**从路线图选定具体工作包，再确定其实施范围。既有 setup、选择性导入、静态组件渐变、显式行对齐、GitHub 自动刷新及 CLI 版本管理保持已交付。其他提供方、数据及较远方向按[候选池](roadmap.zh-CN.md#candidates)进入条件另行决定。全局外观复用沿用既有导入，组件样式与组复用归 IMPORT-02。
- **未来接口：**先写清配置意图、数据流与兼容，再分配未来 schema／协议版本或公开命令名称。复用组件能力目录及生成的编辑器资源；新增选项须贯穿预览、保存／重开、方案选择、导入导出与冲突处理，读取旧配置不会开启新行为。
- **本地化：**遵循[状态、发布及复用规则](i18n-workflow.zh-CN.md)：开发保持 A 完整，B 可安全回退当前英文，公开发布 A/B 全部完成。保留绑定译文的验收、共享消息来源、独立界面／输出持久化及 Native 边界。
- **Native 展示：**保留 v3.9.1 的宿主持有完整状态及有界可见帧。新管理器、任务详情、历史和预览分别约束输出 props、外层 Pane 与 Client 树，包括直接使用 Pane 的路径。保留分页、选中内容、完整字素和彩色预览，缩减展示而不裁剪存储配置。恢复入口位于可能被拒绝的树之外，保留草稿并区分保存成功、进行中和未知结果。沿用既有[容量与恢复](native-capacity.zh-CN.md)规则及适用的实际宿主覆盖。
- **两端能力：**双编辑器共享业务规则和主要能力，布局与控件按平台适配。长列表／详情分页，库、候选草稿和撤销历史留在宿主。只读页面和审阅保留各自的无副作用边界。
- **针对性验证：**按受影响规则选择变更用户流程与相邻组合，扩充现有套件，不要求每个切片新增完整流程、独立 PR 或笛卡尔积矩阵。Ready 产品 PR 与候选晋级沿用当前 [CI 要求](ci-maintenance.zh-CN.md)，本次规划不修改验收策略。

<a id="acceptance-matrix"></a>

## 功能验收矩阵

| 验收面 | 适用范围 | 完成依据 |
| --- | --- | --- |
| 用户流程 | 受影响的用户可见流程 | 相关入口／操作／结果及取消／错误路径，涉及保存／重开或恢复时补充对应检查，复用既有流程 |
| 双编辑器与 CLI | 配置和组件工作 | 同一输入和配置得到一致的规则、选项与解释 |
| 注册语言与终端 | 界面、显示与说明 | `en/zh-CN/zh-TW/zh-HK/ja/ko/es/fr/de/pt-BR/ru/id`；主栏／子代理 40／80／120 列；原生最小 32×12、外部最小 64×18 及尺寸不足处理 |
| 翻译生命周期 | I18N-02 | 四类源变更、绑定译文的接受、安全确定回退及真实搜索；全部官方语言的严格发布就绪及兼容的原证据复用 |
| 数据来源 | 扩展、任务与诊断 | 样例／真实、来源／作用域、零／缺失／过期／部分／错误分别可辨 |
| 保存与恢复 | 安装和持久配置 | 旧配置、实例身份、项目绑定、并发 revision、迁移备份、取消及故障恢复 |
| 外部能力 | EXTENSIONS-01／WORKFLOW-01／COMMAND-01 | 默认关闭、显式启用、可独立停用；导入与预览不会执行或联网 |
| 图形／分组／速率 | APPEARANCE-03／COMPOSITION-02／METRICS-01 | 默认不变、逐实例明确选择、数据含义可信、联动隐藏及有效配置往返 |
| 自动生命周期 | FIX-03／COMMAND-02／SOURCES-01；既有 WORKFLOW-02 | 使用者独立释放、显式整任务取消、自动许可分离、活跃续租、修订／上下文隔离及迟到结果拒绝 |
| Windows 预览一致性 | TERMINAL-01 及相关外观／演示 | 同一产物／配置覆盖 setup、configure 和 slash 路径，包含真实控制台证据、显式能力覆盖及终端恢复 |
| 持久安装与版本切换 | SETUP-02／UPDATE-01 | 审阅精确版本／prefix、持久绑定、不自动提权、明确各阶段结果，分别恢复包与配置 |
| 选择性复用 | IMPORT-01 及后续显示选项 | 两片均通过，未选状态保留，引用闭包／ID 映射有效，不导入来源授权，预览／保存／重开一致 |
| 渐变与对齐 | APPEARANCE-04／COMPOSITION-03 | 前景和背景均验证，警告及分组边缘正确，显式主栏行关系、窄行拟合和终端回退正确 |
| 平台与宿主 | 有平台／宿主影响的功能 | 沿用 Node 22／24、既有支持平台和适用宿主验证；缺口按原状态披露 |
| 成品与展示 | 功能交付和 SHOWCASE-01 | 原十八个正式后续工作包及全部切片验收后再演示，匹配安装包可复现，版本／输入／出处明确 |
| Native 容量／恢复 | 所有新增或修改的 Native 页面，含任务详情 | 独立约束 props、Pane 和 Client 树，使用生产规模数据、大／高面板、分页／缩放及草稿／保存结果恢复，纳入适用实际宿主套件 |
| 针对性组合 | 相关受影响规则 | 条形 × 标签／图标；渐变 × 分组／隐藏／spacer／对齐；来源执行 × 使用者／取消／修订；升级 × 未存草稿／中断／旧资源；导入 × 绑定／引用／冲突；任务 × 身份／陈旧／刷新／阅读位置 |

在现有套件选择上方针对性组合，不将全部维度展开为笛卡尔积，也不要求每个切片额外运行完整验收。既有 Ready PR 门禁与已验证 main／tag 晋级继续遵守 [CI 维护](ci-maintenance.zh-CN.md)。

功能测试使用隔离目录与合成或已脱敏输入，不读写使用者真实配置；联网验证及实际工具执行遵循对应开发任务的明确范围。采用当时适用的[测试指南](testing.zh-CN.md)与[发布流程](../RELEASING.zh-CN.md)。自动检查、PTY 重建、代理画面观察和真人验收分别记录。#96 的六项既有缺口继续保留，包括 v3.7.0 在内的限定接受不视为未来版本已验证。

<a id="handoff"></a>

## 实施交接与文档维护

开始具体工作包时记录：当时 main、选定范围、涉及模块、配置／协议决定和首个可交付切片。每个工作包保留用户问题、预期流程、首版边界、模块职责、接口／兼容影响、切片及完成证据。实施中的范围变化回写本计划和路线图的中英两版；新功能的使用文档与实现同步维护，不提前宣称可用。

交接记录至少包含：工作包及状态、已完成切片、剩余问题、源码／PR 身份、验证命令和结果、下一步。状态顺序为 `NOT_STARTED` → `IN_PROGRESS` → `VALIDATING` → `DONE`；工作包完成与版本发布分别记录，已合并的小切片不代表整包完成。版本发布时再附产物及渠道证据。

[路线图](roadmap.zh-CN.md)维护优先级与状态，本计划维护范围与验收。两者均为公开仓库文档，并维护完整中英对照；本地历史快照与原始校验记录分别保留，公开导航不能依赖这些文件。迁移阶段状态继续由[重构计划](history/migration/typescript-migration.zh-CN.md)维护，功能交付证据由对应的实现记录维护。

文档验收核对双语规划／索引文件及所链接翻译指南／工作流的任务 ID、顺序、依赖、路线图维护的状态、切片覆盖及导航，核对已交付事实、链接与锚点。早期 I18N-02 设计文档更新涵盖五组文件，将拟议行为与当时指南分开；实现和发布现已有独立链接证据。执行 `npm run docs:check` 和 `git diff --check`，并在仅含已提交文件的检出目录执行文档检查。文档检查不建立功能验收；后续纯文档维护继续与运行时修改分开。

<a id="completed-designs"></a>

## 已交付设计

原始设计、排期和验收要求收录于[工作包设计档案](history/work-package-designs.zh-CN.md#completed-designs)。下方链接直达各节。

| 原章节 | 原始设计 |
| --- | --- |
| <a id="review-baseline"></a><a id="审查基线与证据边界"></a>审查基线与证据边界 | [归档章节](history/work-package-designs.zh-CN.md#review-baseline) |
| <a id="原工作包排期"></a>原工作包排期 | [归档章节](history/work-package-designs.zh-CN.md#原工作包排期) |
| <a id="candidate-boundaries"></a><a id="候选边界"></a>候选边界 | [归档章节](history/work-package-designs.zh-CN.md#candidate-boundaries) |
| <a id="future-work"></a><a id="主线产品与维护工作包"></a><a id="已交付后续工作包"></a>已交付后续工作包 | [归档章节](history/work-package-designs.zh-CN.md#主线产品与维护工作包) |
| <a id="delivered-mainline"></a><a id="已交付主线设计"></a>已交付主线设计 | [归档章节](history/work-package-designs.zh-CN.md#delivered-mainline) |
| <a id="delivered-designs"></a><a id="既有设计与保留的演示工作包"></a>既有设计与保留的演示工作包 | [归档章节](history/work-package-designs.zh-CN.md#delivered-designs) |

<details>
<summary>展开兼容旧链接的工作包索引</summary>

| 工作包／入口 | 归档 |
| --- | --- |
| <a id="后续工作"></a><a id="后续工作包排期"></a>后续工作包排期 | [原始设计](history/work-package-designs.zh-CN.md#后续工作) |
| <a id="已交付工作"></a><a id="早期里程碑和维护排期"></a>早期里程碑和维护排期 | [原始设计](history/work-package-designs.zh-CN.md#已交付工作) |
| <a id="i18n-02"></a><a id="i18n-02-增量多语言开发与发布就绪"></a>I18N-02 增量多语言开发与发布就绪 | [原始设计](history/work-package-designs.zh-CN.md#i18n-02) |
| <a id="fix-01"></a><a id="fix-01-保存未知态的草稿保护"></a>FIX-01 | [原始设计](history/work-package-designs.zh-CN.md#fix-01) |
| <a id="fix-02"></a><a id="fix-02-进度条与标签统一组合"></a>FIX-02 | [原始设计](history/work-package-designs.zh-CN.md#fix-02) |
| <a id="fix-03"></a><a id="fix-03-刷新执行与等待使用者分离"></a>FIX-03 | [原始设计](history/work-package-designs.zh-CN.md#fix-03) |
| <a id="fix-04"></a><a id="fix-04-扩展诊断的时间与代理适用性"></a>FIX-04 | [原始设计](history/work-package-designs.zh-CN.md#fix-04) |
| <a id="i18n-01"></a><a id="i18n-01-独立初始化任务详情语言"></a>I18N-01 独立初始化任务详情语言 | [原始设计](history/work-package-designs.zh-CN.md#i18n-01) |
| <a id="appearance-05"></a><a id="appearance-05-扩充主题与渐变选择"></a>APPEARANCE-05 | [原始设计](history/work-package-designs.zh-CN.md#appearance-05) |
| <a id="preview-01"></a><a id="preview-01-可选择的样例场景"></a>PREVIEW-01 | [原始设计](history/work-package-designs.zh-CN.md#preview-01) |
| <a id="explain-02"></a><a id="explain-02-解释未生效配置与显式输入"></a>EXPLAIN-02 | [原始设计](history/work-package-designs.zh-CN.md#explain-02) |
| <a id="task-02"></a><a id="task-02-外部只读交互任务详情"></a>TASK-02 | [原始设计](history/work-package-designs.zh-CN.md#task-02) |
| <a id="update-02"></a><a id="update-02-版本审核执行与受保护历史"></a>UPDATE-02 | [原始设计](history/work-package-designs.zh-CN.md#update-02) |
| <a id="sources-01"></a><a id="sources-01-可读来源操作与绑定维护"></a>SOURCES-01 | [原始设计](history/work-package-designs.zh-CN.md#sources-01) |
| <a id="command-02"></a><a id="command-02-活跃会话内的命令定时执行"></a>COMMAND-02 | [原始设计](history/work-package-designs.zh-CN.md#command-02) |
| <a id="appearance-06"></a><a id="appearance-06-行内跨色块连续背景"></a>APPEARANCE-06 | [原始设计](history/work-package-designs.zh-CN.md#appearance-06) |
| <a id="appearance-07"></a><a id="appearance-07-保留数字含义的自适应进度条"></a>APPEARANCE-07 | [原始设计](history/work-package-designs.zh-CN.md#appearance-07) |
| <a id="ux-03"></a><a id="ux-03-共享草稿历史与外部恢复"></a>UX-03 | [原始设计](history/work-package-designs.zh-CN.md#ux-03) |
| <a id="import-02"></a><a id="import-02-样式与完整组复用"></a>IMPORT-02 | [原始设计](history/work-package-designs.zh-CN.md#import-02) |
| <a id="composition-04"></a><a id="composition-04-审阅结构编辑中的对齐调整"></a>COMPOSITION-04 | [原始设计](history/work-package-designs.zh-CN.md#composition-04) |
| <a id="profile-02"></a><a id="profile-02-使用已交付能力的场景方案"></a>PROFILE-02 | [原始设计](history/work-package-designs.zh-CN.md#profile-02) |
| <a id="git-01"></a><a id="git-01-git-调用核查与必要防护"></a>GIT-01 | [原始设计](history/work-package-designs.zh-CN.md#git-01) |
| <a id="terminal-01"></a><a id="terminal-01-windows-预览一致性"></a>TERMINAL-01 | [原始设计](history/work-package-designs.zh-CN.md#terminal-01) |
| <a id="setup-02"></a><a id="setup-02-首次入口与持久安装"></a>SETUP-02 | [原始设计](history/work-package-designs.zh-CN.md#setup-02) |
| <a id="update-01"></a><a id="update-01-显式升级与回滚"></a>UPDATE-01 | [原始设计](history/work-package-designs.zh-CN.md#update-01) |
| <a id="import-01"></a><a id="import-01-选择性配置复用"></a>IMPORT-01 | [原始设计](history/work-package-designs.zh-CN.md#import-01) |
| <a id="appearance-04"></a><a id="appearance-04-静态前景与-powerline-背景渐变"></a>APPEARANCE-04 | [原始设计](history/work-package-designs.zh-CN.md#appearance-04) |
| <a id="composition-03"></a><a id="composition-03-主栏显式多行对齐"></a>COMPOSITION-03 | [原始设计](history/work-package-designs.zh-CN.md#composition-03) |
| <a id="appearance-03"></a><a id="appearance-03-上下文与额度图形指标"></a>APPEARANCE-03 | [原始设计](history/work-package-designs.zh-CN.md#appearance-03) |
| <a id="composition-02"></a><a id="composition-02-组件分组与联动隐藏"></a>COMPOSITION-02 | [原始设计](history/work-package-designs.zh-CN.md#composition-02) |
| <a id="workflow-02"></a><a id="workflow-02-可选-github-prci-自动刷新"></a>WORKFLOW-02 | [原始设计](history/work-package-designs.zh-CN.md#workflow-02) |
| <a id="metrics-01"></a><a id="metrics-01-会话费用速率"></a>METRICS-01 | [原始设计](history/work-package-designs.zh-CN.md#metrics-01) |
| <a id="setup-01"></a><a id="setup-01-首次使用与配置入口"></a>SETUP-01 | [原始设计](history/work-package-designs.zh-CN.md#setup-01) |
| <a id="appearance-01"></a><a id="appearance-01-成套显示方案"></a>APPEARANCE-01 | [原始设计](history/work-package-designs.zh-CN.md#appearance-01) |
| <a id="appearance-02"></a><a id="appearance-02-外观控制与边界处理"></a>APPEARANCE-02 | [原始设计](history/work-package-designs.zh-CN.md#appearance-02) |
| <a id="showcase-01"></a><a id="showcase-01-首页与使用演示"></a>SHOWCASE-01 | [原始设计](history/work-package-designs.zh-CN.md#showcase-01) |
| <a id="extensions-01"></a><a id="extensions-01-本地-json-数据基础"></a>EXTENSIONS-01 | [原始设计](history/work-package-designs.zh-CN.md#extensions-01) |
| <a id="links-01"></a><a id="links-01-可点击文本"></a>LINKS-01 | [原始设计](history/work-package-designs.zh-CN.md#links-01) |
| <a id="workflow-01"></a><a id="workflow-01-可选-github-pr-与-ci-查询"></a>WORKFLOW-01 | [原始设计](history/work-package-designs.zh-CN.md#workflow-01) |
| <a id="command-01"></a><a id="command-01-用户显式配置的命令组件"></a>COMMAND-01 | [原始设计](history/work-package-designs.zh-CN.md#command-01) |
| <a id="capabilities-01"></a><a id="capabilities-01-组件能力说明"></a>CAPABILITIES-01 | [原始设计](history/work-package-designs.zh-CN.md#capabilities-01) |
| <a id="ci-01"></a><a id="ci-01-actions-引用固定"></a>CI-01 | [原始设计](history/work-package-designs.zh-CN.md#ci-01) |

</details>
