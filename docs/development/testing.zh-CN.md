# 测试与验收

[English](testing.md) | **简体中文**

按实际变更选择验证，并保留各结果的源码和产物身份。普通 PR 使用本地检查，特定平台、运行时或宿主需要补充证据时再选择定向诊断。[影响检查](impact-checks.zh-CN.md) · [CI 诊断与发版门禁](ci-maintenance.zh-CN.md) · [开发环境](README.zh-CN.md)

| 工作 | 所需证据 |
| --- | --- |
| 文档／模板 | 当前行为准确、中英文一致、链接／锚点／导航有效，执行 `docs:check` 及空白检查 |
| 图片、录制与使用演示 | 计划选定的媒体检查、可读输出、匹配的已安装包、输入／配置来源及可复现操作；[SHOWCASE-01](showcase.zh-CN.md)与文档验收分开记录 |
| 工具、测试、呈现数据或 CI 策略 | 适用的本地 `ci:plan`／`ci:check` 任务，涉及包内容的改动须进行实际比较 |
| 核心行为／运行依赖 | 本地完整产品检查及按需定向诊断 |
| 终端、实机或付费工作 | 范围明确的采集、源码绑定报告及实际限制；付费调用需要获批预算和共用账本 |

<a id="known-validation-gaps"></a>

普通测试使用隔离的配置和安装目录。[候选包验收](#candidate-build-and-isolated-installation)介绍安装与宿主检查，交互终端、实机和付费场景有独立入口。分别记录 PTY 重建、操作者观察和实机结果。[Issue #96](https://github.com/fbincon/claude-code-statusline/issues/96)的六项既有缺口继续标为未验证。包括 [v3.1.0](../releases/approvals/v3.1.0.json) 在内的历史发布决定保留原有范围，不代表新包验收通过，也不豁免新增失败。

当前 Native 容量规则与适用宿主检查见[容量与恢复](native-capacity.zh-CN.md)。[交付索引](history/README.zh-CN.md#delivery-records)链接各功能证据；历史记录中的数量描述其指定版本，不代表对当前 main 新执行了一轮检查。

## 当前 TypeScript 检查

[CI 执行与晋级规则](ci-maintenance.zh-CN.md#候选包在-prmain-与-tag-之间晋级)定义发布路线。发版 PR 冒烟覆盖 Linux x64、Windows x64、Windows ARM 上的 x64 Node、macOS Apple Silicon 与 Intel。所有目标运行 Node 22.0.0，Linux 另跑 24.0.0。Linux、Windows 和 macOS 在 Claude 2.1.310 上验证 Native 与 Runtime Mod，另在 2.1.326、2.1.332 上验证包括 AgentRow 在内的三个 Mod。各适用 Mod 均检查官方测试、精确构建类型和原包安装集成。main 在三个系统验证原包。

历史 v2 覆盖清单包括 7 个安装目标、28 个 Node 用例及 22 个固定宿主用例。早期回执按对应源码的覆盖清单核验。[历史覆盖规则](../../tools/checks/ci-coverage.ts)

选择与改动相关的检查。安装冒烟覆盖安装、配置、渲染和卸载。官方宿主检查覆盖插件校验、官方测试、可用的精确类型声明及已安装候选包的联调。需要容量或历史证据时，选择对应的 Native 容量或历史检查。[目标选择](ci-maintenance.zh-CN.md) · [Native 容量](native-capacity.zh-CN.md)

新增 Native 测试时，将文件放在所属 Mod 的测试目录。官方宿主运行器会发现符合命名的测试文件，并执行文件中已注册的用例。官方窗口样本使用 `native_short` 指定的夹具、许可摘要和预期数量。样本调整时同步更新这些条目，验证 Native 新增覆盖时运行官方全量检查。

执行 `npm run test:agent-rows -- --artifact TGZ --commit FULL_SHA --hosts DIR --output NEW_DIR`，在 `DIR` 放置按精确版本命名的 Linux 官方可执行文件。PTY 探针使用本地回环模拟服务启动真实子代理，对照旧回调、空窗和 Mod 版本的可见行。托管 AgentRow 目标（例如 `agent-rows/windows-2025/2.1.332`）在所选 runner 上运行 CLI、渲染和恢复专项测试，以及已安装候选包的官方 Mod 检查。两类检查的付费模型调用均为零。

Linux 上的 AgentRow PTY 探针包含 2.1.332 的五代理刷新场景。可使用 `--case refresh-natural-332`、`--case refresh-slow-332`、`--case refresh-token-332` 或 `--case refresh-hidden-332` 单跑一项。这些场景记录首次自定义绘制，在预期行全部就绪后继续观察至少 20 秒，跨过至少三个刷新周期。检查自定义绘制后是否退回原生正文、是否混排、已隐藏行是否重新出现及活动行是否消失。慢批和 token 场景通过时间线验证实际时序。token 场景要求一次小于 150 ms 的批次在开始和结束之间收到新指标。将原始 ANSI、单调时间和可重放偏移随候选回执保存。

在 2.1.326 和 2.1.332 上，AgentRow 运行严格插件校验。Native 和 Runtime 的运行时校验会把显式 `.ts` 导入标为 TS5097，并可能在 Native 容量测试中漏看测试用版本文件。检查器仅接纳这两种已复现的诊断，核验实际版本文件后再使用宿主导出的精确声明运行 TypeScript。

维护改动执行 `npm run ci:plan`，再运行适用的本地 `ci:check` 任务。核心改动执行 `npm run check`，并验证受影响的已安装或宿主行为。记录实际测试的环境和用例。[影响检查](impact-checks.zh-CN.md)

直接用 npm 执行源码测试时，运行器使用独立组和串行组。独立组默认使用两个 worker。`STATUSLINE_TEST_WORKERS` 可设为正整数，上限由 Node 可用的 CPU 并行度决定。Node 只有一个可用 CPU 时也可设为 2。串行组每次执行一个文件，两组均完整执行各自选中的用例。[源码测试入口](../../tools/typescript/test.mjs) · [测试分组](../../tools/checks/test-responsibilities.ts)

本机调度器为 `full-product` 提供实时 worker 配额时，源码运行器按可用资源启动测试文件。每个文件使用独立的进程、主目录和临时目录。调度器对照所选源码核对已执行文件，并核验该运行器提供的用例事件。[执行证据契约](contracts.zh-CN.md#test-scheduler-contract)

在 Windows 上，[真实控制台测试](../../tools/migration/ts-04/test/native-launch.test.ts)在打开控制台前把测试进程加入私有 Job。进程退出时，最后一个 Job 句柄随之关闭，Job 内仍在运行的辅助进程也会终止。[并行源码运行器](../../tools/typescript/parallel-source-tests.mjs)在测试进程退出时释放 worker 配额。若测试目录被占用，运行器会在夹具清理预算内重试，其他文件可以继续执行。报告成功前须核实每个私有目录已删除。持续清理失败时会保留相关文件名、原因和同时发生的断言错误。

默认流程不启动 Python；固定参考保留全部 161 案例和原有三项文本差异，真实 Node 并发、原子写入、终止与终端恢复仍执行。2.1.296 类型声明不可用不计为类型通过。完整 D06 测量归 PERF-01，历史 FAIL 保留。

清理命令的回归测试在隔离临时目录中验证预览、完整删除、重复执行、符号链接边界，以及源码和历史资料的保留。重建检查前可运行 `npm run clean -- --dry-run` 和 `npm run clean`；命令范围见[开发指南](README.zh-CN.md#清理编译输出)。

<a id="source-test-discovery"></a>

### 源码测试发现

普通 Node 测试放在负责相应行为的 TypeScript 项目内，命名为 `<主题>.test.ts`。新增 npm 工作区时，按需更新根工作区配置和锁文件，同时把 TypeScript 项目加入构建引用，将测试目录纳入项目配置。既有项目按配置的输入发现新增文件。

在检出目录执行 `npm run build` 后，检查 `dist/typescript/test-inventory.json`，核对测试源码、编译路径和分组。通过 `unmapped` 区分项目未引用、编译产物缺失或产物对应关系不明确等问题。`orphan_outputs` 列出当前输出目录中源码已移除的编译测试。将运行器选集与清单比对，核对是否遗漏产物。删除或移动测试后，先按[清理编译输出](README.zh-CN.md#清理编译输出)操作并重建，再比对清单或复用产物。

| 预期检查 | 核对范围 |
| --- | --- |
| 源码全量 | 在 `source` 组找到该文件，运行适用的源码套件，并从输出核对新增用例。 |
| 运行时或文档测试 | 检查 `runtime` 或 `docs` 组。文档测试可使用 `tools/checks/` 下的 `docs.test.ts` 或 `docs-*.test.ts` 命名、`tools/checks/test/docs/` 目录，也可在 `groups.docs` 明确登记。 |
| 固定样本或定向检查 | 核对明确选择的源码或产物。移动或删除样本时检查引用。 |
| 官方 Native 与安装版验收 | 按平台、宿主和候选包选取[官方宿主清单](../../tools/acceptance/official-tests.ts)或[安装版旅程配置](#installed-terminal-journey-selection)。 |

例如，在新增工作区下创建 `packages/renderer/test/layout.test.ts`，将文件纳入被引用的项目。构建后确认 `source` 组含实际编译路径，并从 `npm run test` 的输出核对用例。若工作区另设输出目录，清单会显示该项目的路径。

普通源码测试文件和用例随构建发现与现有运行器扩展。新独立检查可登记测试分组并指定受支持的运行器。新增运行器、终端或证据语义时，应补上相应集成。参阅[外部调度器契约](contracts.zh-CN.md#test-scheduler-contract)和[命名检查](naming.zh-CN.md#automated-checks)。

<a id="installation-file-checks"></a>

### 安装文件检查

[文件职责规则](contracts.zh-CN.md#file-responsibilities)维护存储清单。新增职责时，同步更新两版契约表格和受影响的读取、写入、监控与恢复检查。文档内容测试将两版指南的旧布局与当前布局路径同 core 核对。

[维护测试](../../tools/checks/test/installation-coverage.test.ts)检查 CLI 持久化模块和 platform 布局、迁移、容量统计与编辑器交接模块中的直接文件操作。删除自有目录树和调用共用配置提交事务都要登记。容量统计只读。每个已登记的拒绝、兼容和迁移场景都须有实际参与执行的测试。在测试标题开头用方括号标出用例 ID，并将其文件登记到[安装覆盖清单](../../tools/checks/installation-coverage.ts)。维护检查发现漏登记的用例，产品行为由测试实际执行后核验。

[普通备份](../../packages/cli/test/ordinary-backups.test.ts)和[还原](../../packages/cli/test/backup-restore.test.ts)检查覆盖旧格式、原目录身份、缺失标记、权限、来源授权、删除重试和发布中断。[接管测试](../../packages/cli/test/statusline-takeover.test.ts)区分第三方改动与本产品保存的共享字段。迁移、重装或接续后，核对还原操作仅改动经审阅的字段。

[空间清单](../../packages/cli/test/storage-inventory.test.ts)、[软件包历史](../../packages/cli/test/package-storage.test.ts)与[缓存](../../packages/cli/test/storage-cache.test.ts)测试需核对清理前后的实际目录。加入新引用、无法确认退出的执行器或陌生文件，确认受保护内容仍在。对可重建数据执行清理，再用原写入入口重建。[CLI 和编辑器协议测试](../../packages/cli/test/storage-command.test.ts)使用同一审阅验证两个入口都拒绝过期的修订。

[生效目标](../../packages/cli/test/configuration-target-summary.test.ts)、[诊断报告](../../packages/cli/test/diagnostic-report.test.ts)和[数据源](../../packages/cli/test/source-diagnostics.test.ts)检查覆盖绑定方案后编辑用户默认、运行目录无效、缺值与零值、超出项目范围和等待会话。对成功和失败的分享报告分别验证只包含允许公开的字段。

构建后，在两类存储上分别运行[导出](../../packages/cli/test/export-target.test.ts)、[观测](../../packages/cli/test/source-observation-storage.test.ts)、[备份根](../../packages/cli/test/ordinary-backups.test.ts)和[运行目录别名](../../packages/cli/test/storage-cache.test.ts)测试。将 `STATUSLINE_TEST_STORAGE_ROOT` 指向隔离的可写测试目录。将 `STATUSLINE_TEST_STORAGE_CASE` 设为 `sensitive` 或 `insensitive`，要求文件查找分别区分或不区分大小写。测试会核实各自目录的真实行为。省略这两个变量时使用临时目录并报告实际结果。

```bash
node --test packages/cli/dist/test/export-target.test.js packages/cli/dist/test/source-observation-storage.test.js \
  packages/cli/dist/test/ordinary-backups.test.js packages/cli/dist/test/storage-cache.test.js
```

[修复测试](../../packages/cli/test/preference-repair.test.ts)覆盖审阅修订、并发编辑、进程退出与恢复。除状态和原因外，还要比较原始字节、权限及文件是否存在。拒绝检查应纳入锁文件、探针和备份目录。安装套件会使用候选包复测主要拒绝与修复流程，并检查实际安装的 npm 启动脚本是否受保护。

[布局测试](../../packages/cli/test/migration-layout.test.ts)覆盖新旧副本冲突、中断恢复、重复迁移和切回旧布局。该文件启动 CLI 子进程并在检查点中断它们。手动源码检查和受监督的验收将该文件归入串行组。核对预演与拒绝操作是否保留选定配置和外置运行目录。比较原始字节、权限和文件缺失状态，并在接续或回退后确认生效布局和日志状态。重放同一份转录后，核对保留的用量账本与去重分页是否一致。[日志测试](../../packages/cli/test/layout-recovery.test.ts)核验新旧事务，并根据实际观察到的状态确认宿主操作结果。

在首个插件市场目录或外置运行目录的子目录刚创建、尚未创建暂存文件时中断。回退后须保留源文件，目标目录可再次使用。插入无关文件，确认恢复不会删除它。

[包身份测试](../../packages/cli/test/package-identity.test.ts)覆盖在非默认 prefix 下运行的安装、版本相同但清单不同的构建，以及多个 Claude 目录共用同一 prefix。[接入审阅测试](../../tools/migration/ts-04/test/install-review.test.ts)验证仅修复一个受管技能的预演、用户主动禁用插件的处理，以及加载和首次使用各自的证据。通过实际宿主会话验证，用户主动禁用的插件在原地重装、解除接入后重装以及重启后仍保持禁用。核对接入改动只发生在选定的 Claude 目录。分别记录模拟宿主、已安装 PTY 和实际宿主的结果。[安装验收](development-plan.zh-CN.md#install-07)

在安装前缀的锁被占用或包事务未完成时，尝试接入第二个 Claude 配置根。核对未新增登记或创建配置目录。只有匹配事务中记录的接入进程可以沿用已持有的锁。再以 Node 可执行文件缺失、已绑定包仍完整的情形复测构建比对。[终端检查](../../tools/migration/ts-04/test/editor-pty.test.ts)依次验证按默认选项取消迁移、在确认期间修改原文件，以及重新审阅后确认迁移。

禁用恢复用例模拟 Claude 尚未恢复禁用状态时中断。核对 Runtime 不写入观测或安排自动刷新，Native 不新增会话证据，Agent Rows 保留宿主自己的行。恢复禁用后，Runtime 仍须拒绝迟到的观测。其他插件刷新时，Runtime 仍应可用。

[软件包切换测试](../../tools/migration/ts-04/test/mod-transition.test.ts)使用版本相同、支持两套布局但缺少 Runtime 禁用保护的目标。覆盖缓存匹配、缓存过期、注册缺失和审阅后宿主状态变化。离线拒绝时核对文件和权限保持原状，缓存匹配时核对已禁用的注册原样保留且不触发重装。

[接入审阅测试](../../tools/migration/ts-04/test/install-review.test.ts)使用 Claude Code 的 v2 登记格式，插件 ID 来自 `plugins` 的键。覆盖行内省略 ID、重复同一个 ID、行内标识冲突、重复行和其他安装范围。对[实际宿主](../../tools/migration/ts-04/test/installed-driver.ts)写出的 v2 登记，在首次安装后再次预演。核对登记、来源和缓存，确认未安排替换插件或更新会话证据，并验证登记、设置和证据的字节与权限不变。

[首次入口测试](../../packages/cli/test/first-entry.test.ts)使用包含 Unicode 长路径、大小超过一个解析分块的可移植归档。核对清单与条目顺序，拒绝重复条目及同版本构建变更，并确认取消后下载目录已删除。进入确认流程后改写归档也必须阻止安装。测试残留会话时，使用已记录进程身份并确认退出的子进程。Windows 持锁期间禁止读取对应字节范围，应在获取锁前与释放锁后比对锁文件内容。

[已安装宿主探测](../../tools/migration/ts-04/host-smoke.ts)根据终端当前显示的单元格定位控件。在隔离的 Claude 会话中，打开并取消来源权限审阅，保存完整显示方案，再读取一条合成任务。来源登记表和任务文件的字节与权限必须保持不变。该探测无需付费模型调用。

<a id="candidate-build-and-isolated-installation"></a>

### 候选包构建与隔离安装

使用[固定开发工具链](README.zh-CN.md#准备开发环境)，选定完整提交 SHA，并在仓库根目录运行。输出目录必须是新目录。

```bash
SOURCE_COMMIT=$(git rev-parse HEAD)
CHECK_ROOT=$(mktemp -d)
npm run candidate:build -- --commit "$SOURCE_COMMIT" --output "$CHECK_ROOT/candidate"
```

构建先导出选定的 Git tree，核验文件清单及 blob 身份，再在两个独立目录中使用锁定依赖和空 npm 缓存分别构建。两个软件包压缩档必须逐字节一致。获取构建依赖需要联网。保留候选 tgz、源码归档、`build-manifest.json` 和 `SHA256SUMS` 的原始文件名，并放在同一目录。字段级发布资产 schema 见[发布指南](../RELEASING.zh-CN.md#release-asset-schemas)。将 `CANDIDATE_TGZ` 设为生成的候选软件包绝对路径。

依赖仓库的连接中断时，[打包器](../../tools/build/pack.ts)可以在原定时限内从头下载，沿用锁定的网址，并按锁文件校验完整压缩档。证书验证失败、重定向、HTTP 错误或完整性不符都会中止打包。保留失败尝试的独立记录，重新构建时换用新输出目录。

[候选包验证器](../../tools/build/verify.ts)按归档对应的[源码模块](../../tools/build/model.ts)和编译文件核对安装能力声明。分别检查不支持新布局的旧包、支持新布局的中间构建，以及声明 Runtime 回调保护的当前构建。移除必需的模块或声明后，即使同时更新包清单，也应验证失败。

```bash
CANDIDATE_TGZ="/absolute/path/to/the/generated-candidate.tgz"
npm run candidate:verify -- --artifact "$CANDIDATE_TGZ" --commit "$SOURCE_COMMIT"
```

工程包名为 `@fbincon/statusline-ts05-candidate`，版本为 `0.0.0-ts05.g<12 位提交哈希>`。应用版本单独记录在 `candidate.json`。手动检查使用临时 prefix、空 npm 缓存和明确的 Claude 配置目录。

```bash
npm install --prefix "$CHECK_ROOT/prefix" --cache "$CHECK_ROOT/npm-cache" \
  --offline --ignore-scripts --no-audit --no-fund "$CANDIDATE_TGZ"
CANDIDATE_JS="$CHECK_ROOT/prefix/node_modules/@fbincon/statusline-ts05-candidate/bin/claude-statusline.js"
node "$CANDIDATE_JS" --version
node "$CANDIDATE_JS" install --config-dir "$CHECK_ROOT/claude-config" --dry-run
```

在 PowerShell 中为对应变量设置绝对路径，并使用 `node` 调用已安装的 JavaScript 入口。测试接入时绑定匹配的 Node 可执行文件和 JavaScript 入口。使用 `doctor` 和 `recover --dry-run` 在同一测试配置下查看待处理事务。参见[安装与恢复](contracts.zh-CN.md#候选安装与恢复)。

新候选产物带有 `dependency_manifests: "sanitized"` 标记。两个验证器都拒绝带标记产物的十个内置依赖清单中的脚本。未带标记的历史包沿用原验证规则。发布 smoke 使用经过校验的 tarball，在启用生命周期脚本、缓存与前缀均为空的环境中运行真实的 `npx`。测试确认首次启动审阅，进入 setup 后取消，检查用户设置文件未写入，删除缓存并用持久入口渲染。在 Windows 上，PowerShell 5.1 在真实控制台中调用所选运行时的 npx CLI。已发布带标记产物的精确版本和渠道检查也在启用脚本时运行只读的 `npx` 审阅。

完整安装验收需要在本地按产品包名构建，首次通过 npm 进入和从历史版本升级都依赖这一身份。`public` 选项只决定本地归档的包名和版本，不会执行发布。

```bash
npm run candidate:build -- --channel public --commit "$SOURCE_COMMIT" --output "$CHECK_ROOT/product"
CANDIDATE_TGZ=$(find "$CHECK_ROOT/product" -name '*.tgz' -type f)
npm run candidate:verify -- --artifact "$CANDIDATE_TGZ" --commit "$SOURCE_COMMIT"
```

验收时向各执行器提供同一产物和提交，每个平台和固定宿主使用新的报告路径。将示例宿主路径替换为选定的 Claude 可执行文件。安装验收使用隔离 prefix 和配置，并禁用生命周期脚本。官方宿主检查记录准确宿主和对应声明的可用性。

```bash
npm run test:installed -- --artifact "$CANDIDATE_TGZ" --commit "$SOURCE_COMMIT" \
  --report "$CHECK_ROOT/installed.json"
CLAUDE_HOST="/absolute/path/to/fixed-claude"
npm run test:mods -- --artifact "$CANDIDATE_TGZ" --commit "$SOURCE_COMMIT" \
  --report "$CHECK_ROOT/mods.json" --claude "$CLAUDE_HOST"
```

在 Linux 上，以下操作会用英文和简体中文验证安装后的两个编辑器，涵盖调整预览宽度、放入草稿、撤销、另存副本，以及保存后重开目标。

```bash
npm run capture:native-capacity -- --editor-usability presets --artifact "$CANDIDATE_TGZ" \
  --commit "$SOURCE_COMMIT" --claude "$CLAUDE_HOST" --output "$CHECK_ROOT/presets"
```

图标预设流程在安装后的两个编辑器中用英文和简体中文检查首次安装的风格、取消预览、保存个人图标、重开与恢复继承。

```bash
npm run capture:native-capacity -- --editor-usability icon-presets --artifact "$CANDIDATE_TGZ" \
  --commit "$SOURCE_COMMIT" --claude "$CLAUDE_HOST" --output "$CHECK_ROOT/icon-presets"
```

主会话标签样式流程使用同一宿主和产物，在已安装的两个编辑器中检查文字与两种颜色。覆盖预览、取消、保存、重开，以及恢复继承值和兼容存储格式。流程使用隔离配置，无需调用模型。

```bash
npm run capture:native-capacity -- --editor-usability scope-label-style --artifact "$CANDIDATE_TGZ" \
  --commit "$SOURCE_COMMIT" --claude "$CLAUDE_HOST" --output "$CHECK_ROOT/scope-label-style"
```

分别运行备份还原与清理、输入诊断两套已安装编辑器流程。Linux 上使用同一候选包和真实 Claude 宿主，分别检查 Native 和外部 TUI 的英文与简中界面。先取消，用第二个进程更改目标，重新审阅后执行并核对文件。按捕获内容核对输入来源、草稿和内边距。

```bash
for journey in storage-recovery diagnosis; do
  npm run capture:native-capacity -- --editor-usability "$journey" --artifact "$CANDIDATE_TGZ" \
    --commit "$SOURCE_COMMIT" --claude "$CLAUDE_HOST" --output "$CHECK_ROOT/$journey"
done
```

需要其他平台或固定宿主时，选择定向诊断。记录实际检查、平台与运行时身份、软件包摘要、限制及有意跳过的项目。本地候选报告证明其自身的执行结果。[诊断与发布证据规则](ci-maintenance.zh-CN.md)

<a id="installed-terminal-journey-selection"></a>

### 选择安装版终端旅程

[安装版旅程声明](../../tools/testing/installed-journeys.json)列出套件 ID、适用编辑器和语言、平台与默认用例。沿用已有动作新增用例时，更新套件及平台选集，再用匹配的候选和宿主执行。`--editor-usability` 选择套件，`--only-case` 选择单个用例。扩展动作时，用实际采集器核对行为。

按选中的旅程核对已报告的检查点 ID 和顺序。随用例结果保留终端输出、候选与宿主身份、退出状态及清理证据。自动化 PTY 或 ConPTY 证据与实机观察分别记录。

<a id="installed-native-task-journey-on-windows"></a>

### Windows 安装后的 Native 任务流程

Windows x64 的 PTY 采集器使用 Windows 伪控制台（ConPTY）运行英文 `native-en-tasks` 用例。采集器在隔离的安装目录和 Claude 配置中安装候选包，通过指定的 Claude 可执行文件打开 `/statusline-task`，验证自动和手动刷新、任务和子代理选择及来源查看。该采集器的其他流程继续在 Linux 上运行。

使用 `$SOURCE_COMMIT` 对应的已编译检出目录、匹配的 `$CANDIDATE_TGZ`、`$CLAUDE_HOST` 指定的固定 Claude 可执行文件绝对路径，以及 `$PTY_OUTPUT` 指定的新输出目录。已配置本地测试调度器的环境通过调度器提交此命令。

```powershell
node dist/typescript/tools/acceptance/native-capacity-pty.js --artifact "$CANDIDATE_TGZ" --commit "$SOURCE_COMMIT" --claude "$CLAUDE_HOST" --output "$PTY_OUTPUT" --editor-usability tasks --only-case native-en-tasks
```

保留原始终端捕获、原始报告、源码提交、候选包和宿主摘要。核对报告中的模型调用次数为零，并确认 ConPTY 进程组和输出管道已清理。该结果是所选用例的自动化终端证据。实机和人工验收结果单独记录。

Windows 任务检查分别等待界面偏好和任务报告读取成功，沿用每次后端调用的 30 秒限额。随后验证重绘完成、加载提示消失。即使数据稍后到达，只要 Claude 调试日志出现 Native 回调超时，此次旅程就会判为失败。保留原始失败回执和终端捕获以供对照。

### 终端、实机及付费验收

- 使用 `acceptance:terminal` 运行明确选定的交互场景，使用隔离设置并生成绑定源码的报告。将操作者的观察与自动 PTY 检查分别记录。[终端执行器](../../tools/acceptance/terminal.ts)
- 在操作者发起的真实休眠或重启前后运行 `acceptance:power`，记录事件、宿主和观测结果。[电源执行器](../../tools/acceptance/power.ts)
- 付费场景需要明确范围、获批预算及共用账本。新增模型请求需要 `--run-real-calls`。保留失败、重试和结果不明的请求及其预算预留。[付费执行器](../../tools/acceptance/paid.ts)
- 使用独立的 `reference:verify` 流程复现历史 Python 基线。[冻结 Python 归档](../../archive/python/README.zh-CN.md)

### 安装后的语言组合

候选包逐一验证所有已注册的界面和输出语言组合。每种界面语言有一个驱动，调用已安装 CLI 的入口函数。对每种输出语言，驱动核对预览前后文件字节，使用原 revision 应用草稿，再从新进程重开配置并按 120 列渲染。每行保留一对组合，六个操作全部经过真实 CLI 管道；这些冷启动组合覆盖每种界面和输出语言。十二种语言共 144 对，验收最多启动 231 个候选 Node 进程。

在驱动所在分支选择语言对照目标，例如 `language/windows-11-arm/22.0.0`。从派发所指的提交构建一次，供所选目标共用。复测历史 #198 时，在独立检出目录中使用[原 v3.16.1 驱动与固定输入](https://github.com/fbincon/claude-code-statusline/blob/6912addf3b0b7001118805b1c674014637a23e7d/.github/workflows/ci.yml#L738-L846)，确保包与编辑器协议相符。各所选 runner 交错运行三组旧驱动与当前驱动，保留每次测量、包与驱动身份、进程启动数和语义结果。所得报告覆盖已安装语言用例。[目标选择](ci-maintenance.zh-CN.md) · [v3.16.1 交付记录](history/deliveries/runtime-source-save-fixes.zh-CN.md#final-release)

## 发布批准与 CI 分流

发布及 CI 回归覆盖只增加数据完成版本登记、全部历史登记迁移、不可变源码中的登记／决定摘要、无效或缺失批准，以及过期／不匹配证据。重跑排序还覆盖较晚上传获得更小 ID、创建时间缺失／相同及阻断无效最新附件。隔离的 Git 合并／tag 夹具与模拟 Actions 归档执行真实 PR → main → tag 选择器，核对原始产物身份及三个冒烟的汇总。批准校验、构建、验收及信任规则修改仍改变源码绑定摘要，但已验收的等价合并复用矩阵。回归覆盖产品／生成输入、新验收／截图工具、CI 观察、发布说明、依赖、工作流／构建／校验器变化、批量祖先关系、改写提交、head／base／tree 不一致及最新运行失败。独立校验夹具把 HEAD 校验器替换为空实现，冻结 base 仍拒绝篡改字节；工作流断言要求交叉核验早于恢复和晋级。原始 job ID、名称、时间和 attempt 向 Actions 回查。手动诊断以各自执行身份记录工程结果。夹具不创建本仓库版本／tag，不发网络或模型请求。`npm run check` 包含这些回归；发版 PR 矩阵和 main 三平台冒烟提供发布的实际平台验收，main/tag/npm 专项回归与矩阵分别记录。见 [CI 分流](ci-maintenance.zh-CN.md#发布数据与验收策略)。

## Git、终端与包事务

v3.15.0 及之后的安装验收契约要求 27 类检查（更早版本为 26 类），包含 Git 策略、共享终端能力、持久首次入口、显式版本管理及 i18n 工作流。Windows 回执包含十五项环境场景与九种真实 shell／入口组合；模拟环境本身不能证明实际 shell 启动通过。详见[实现与诊断证据](history/deliveries/m8-m9-delivery.zh-CN.md)。

Windows [Shell 测试](../../tools/acceptance/editor-shells.ts)优先使用 `TS04_GIT_BASH` 指定的程序。未设置该变量时，先检查 Git for Windows 的默认安装位置，再查找 `PATH` 中 Git 的 `bin` 或 `cmd` 目录。自定义安装需要包含 Git Bash 和 `usr/bin/cygpath.exe`。

包测试使用临时 prefix、配置目录、受控 loopback registry 和禁用生命周期脚本的真实 npm。往返、中断及独立恢复前，先核验公开 v3.7.0 归档摘要；可用 `TS06_LEGACY_370_ARTIFACT` 指向已下载副本，仍执行相同摘要检查。runtime 与官方宿主回执必须包含每项操作结果。测试不更改开发者日常 Claude 配置，也不调用模型。当前发布要求见[发布指南](../RELEASING.zh-CN.md#current-typescript-publication)。

本地内存有限时，设置 `STATUSLINE_TEST_WORKERS=1`，依次执行 3.7.0 和 3.8.0 两条独立的历史安装流程。完整历史仍覆盖两份归档，沿用原有超时限制。Windows 本来就按顺序执行。GitHub Actions 继续使用各平台原有的调度方式。

在 Claude Code 2.1.326 和 2.1.332 上，[历史安装流程](../../tools/acceptance/version-management/legacy-bootstrap.ts)要求用未经修改的 3.7.0 和 3.8.0 安装器复现本地插件被拒绝的问题。短程只用 3.8.0。测试记录原始退出码 2，严格验证两个市场根目录，再逐个比较内置插件的严格和普通校验报告。只接受已核对的 TS5097 位置和目录元数据问题。候选包的目标安装程序在同一宿主上预览首次集成并安装这两个插件。此准备步骤不执行包降级。测试核对已安装的归档内容，并从宿主读回两个插件的实际绑定，之后继续原有升级和回退。通过的 `legacy_bootstrap` 表示恢复成功。这两个旧版 CLI 在上述宿主上直接安装仍不兼容。其他固定宿主仍要求原安装器成功。

在发版源码上运行 `plugin-recovery` CI 诊断，在 Windows x64 重放未完成的 3.16.4 升级。先在 Claude Code 2.1.322 上安装固定摘要的 3.16.3 包，再用 2.1.330 验证升级失败、由独立安装的候选包恢复、完成升级及全新安装。引用结果前，将报告里的源码和包摘要与发版候选核对。

版本化证据测试在临时 Git 仓库重建覆盖清单，分别让 v1 和 v2 产品来源经过维护提交、tag 核验和 npm 证据读取。测试修改源码契约版本、历史深度、原始 attempt 或单个阶段回执，要求验证器拒绝。分片须标识实际执行断言的 runner、候选包、Node、npm 和适用的 Claude 可执行文件。

在 Windows ARM 上，选择 x64 Node 对应的安装、安装语言或历史检查。验证官方宿主历史时，选择固定 Claude 构建及历史深度。核对报告及各阶段耗时。定向重跑失败作业时保留其他作业的原始执行身份，并记录诊断实际覆盖的检查。[定向诊断](ci-maintenance.zh-CN.md)

在本地运行固定官方宿主诊断时，每个宿主使用独立的干净 checkout。先前宿主可能在插件的 `.claude-plugin/types` 留下被 Git 忽略的声明。验收类型或测试结果前应核对实际宿主与声明头。[实测样本](ci-efficiency.zh-CN.md)

<a id="acceptance-receipt-envelope"></a>

## 验收回执

可提升且与 CI 绑定的证据可以携带共享验收 envelope。envelope 是增量字段：`ci-fragment` schema 2、`impact-product` schema 1 和发布绑定等既有格式仍是权威，不被包装或替换。本地诊断和草稿报告可保留自身格式，且不得晋升。

```json
{
  "schema_version": 1,
  "kind": "acceptance-envelope",
  "status": "pass",
  "producer": { "kind": "showcase fixed samples" },
  "source": { "commit": "<40-hex>", "files_sha256": "<64-hex>", "tree": "<40-hex>" },
  "artifact": { "sha256": "<64-hex>", "filename": "...", "version": "..." },
  "runtime": { "node": "...", "node_sha256": "<64-hex>", "platform": "...", "arch": "...", "os_release": "...", "host": null },
  "checks": [{ "name": "...", "status": "pass", "detail": "..." }],
  "limitations": ["..."]
}
```

`source.commit` 与 `source.files_sha256` 标识被接受的源码；`tree` 可选。没有打包产物时 `artifact` 可以为 `null`。`checks` 必须非空、名称唯一，状态为 `pass` 或 `skip`，且至少有一个 `pass`。每条 `limitations` 必须非空，且数组至少包含一条。允许未知扩展键，`produced_at` 可选。

`createAcceptanceEnvelope` 与 `validateAcceptanceEnvelope` 位于 `tools/checks/receipt.ts`。`mods`、`showcase` 与 `editor-capture` 在符合要求的成功路径中，把 envelope 作为字段加入既有回执。`official-tests` 仍是具有独立 schema 与校验器的 CI 绑定回执；在那里采用 envelope 属于后续增量变更，并需要兼容测试。

<a id="acceptance-receipt-producers"></a>

## 验收回执生产者

`tools/acceptance` 下每个非测试顶层 TypeScript 模块都有一个登记角色。权威登记是 `tools/checks/acceptance-producers.ts` 中的 `ACCEPTANCE_PRODUCERS` 常量；下方两张表是受检查的投影。新增、删除或重分类模块时，必须同时更新常量与两语言表。

新/改的 release-promotable producer 必须在成功报告中加入 [验收回执](#acceptance-receipt-envelope) 中的嵌套 `AcceptanceEnvelope`。失败、诊断、手动、付费与物理路径不得携带 pass envelope；演示 producer 只有在其登记为 `adopted` 时才可以携带，如 `showcase` 与 `editor-capture`。既有 `planned` 条目在下一次实质变更前保持 grandfather；新 producer 不得使用 `planned`。`physical` 保持 `blocked-reader-first`，直到晋升 reader 接受新的 fragment schema。改变固定例外的重分类还必须更新 `validateKnownExceptions`；涉及 `planned` 时还要更新 `PLANNED_ALLOWED`。

严格 CI 证据格式仍保持权威，且不在本 registry 范围内：`ci-fragment` schema 2 的精确顶层键与 `PhysicalIdentity`、`ci-section-evidence` 的精确 report sections、release 与 evidence 的精确 receipt 集合、嵌入 `mods.json` 的 `official-tests` schema、`integration-smoke` schema 1 报告以及 legacy `runtime.json` reader。Registry 只分类源码文件，不重复 coverage-plan 义务、producer 或 job 身份、receipt 文件集合或 release binding。

角色：`producer` 拥有主回执；`diagnostic` 写入不可晋升诊断报告；`helper` 提供共享内存逻辑；`wrapper` 适配进程或 section；`driver` 准备 fixture 或采集数据。

证据类别：`complete-acceptance` 是完整 PR candidate 证据；`additional-smoke` 是集成或发布 smoke，不是完整 PR acceptance；`official-host` 是固定宿主证据；`demonstration` 是文档或演示证据；`diagnostic` 是不可晋升诊断；`manual`、`paid`、`physical` 是操作员、付费与物理证据；`legacy` 是旧版 v1 证据；`none` 表示没有验收证据。

Envelope 状态：`adopted` 已写入嵌套 envelope；`planned` 是尚未接入的 grandfather promotable producer；`embedded-via-parent` 是由父报告持久化的内存回执；`blocked-reader-first` 被精确键 reader 阻塞；`diagnostic-opt-out`、`manual-opt-out`、`not-applicable` 是明确的未采用状态。

验证路径：`ci` 是 CI 矩阵或 worker；`official-host` 是固定官方宿主；`local` 是本地或离线运行；`manual` 是手动或 PTY 采集；`paid` 是付费运行；`physical` 是操作员物理证据；`none` 表示没有验收输出。

主要输出是持久化回执或报告的稳定标识；日志、fixture 与媒体不逐一枚举。

Registry 为阻断式：`npm run docs:check` 与 `npm run check` 在漂移时失败，`tools/acceptance/test/acceptance-producers.test.ts` 覆盖 acceptance 家族的 scoped route。两语言的机器列必须一致；`Notes` 可以翻译。表格单元格内不得使用 `|`。

<!-- acceptance-producers:start -->
| 文件 | 角色 | 主要输出 | 可晋升 | 证据类别 | Envelope | 校验 | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `agent-rows.ts` | `diagnostic` | `receipt.json` | no | `diagnostic` | `diagnostic-opt-out` | `manual` | 在固定版本的官方 Linux 宿主中，以已安装的包和本地模拟服务验证 PTY 子代理行。 |
| `artifact.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 内存 artifact 身份绑定；不是验收回执。 |
| `budget.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 付费调用 ledger 预留与结算 helper；不是验收回执。 |
| `budgets.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 截止时间与阶段预算常量。 |
| `diagnostics.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 有界脱敏日志写入器。 |
| `editor-capture.ts` | `producer` | `editor-capture.json` | no | `demonstration` | `adopted` | `manual` | 手动 PTY 编辑器单元格重建；嵌套 envelope；仅演示证据。 |
| `editor-shells.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Windows 编辑器 shell 命令与环境构造器。 |
| `first-entry.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 子程序 first-entry journey helper。 |
| `fixture-processes.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 进程所有权与终止 helper。 |
| `git-policy.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 子程序 Git 策略 helper。 |
| `historical-inputs.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 校验和固定的历史 tarball 准备；CI 输入，不是回执。 |
| `historical-releases.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 归档发布摘要登记。 |
| `install.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 隔离安装 fixture。 |
| `installed-admission.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 安装预算准入 helper。 |
| `installed-case.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 安装版 node:test 用例注册。 |
| `installed-commands.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 安装版命令 fixture。 |
| `installed-language-process.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | fork 与 IPC worker supervisor。 |
| `installed-language-worker.ts` | `wrapper` | none | no | `none` | `not-applicable` | `none` | 复制的 installed-language worker。 |
| `installed-language.ts` | `diagnostic` | `installed-language-sample` | no | `diagnostic` | `diagnostic-opt-out` | `ci` | 可选的不可晋升语言 journey 报告。 |
| `installed-plan.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 安装阶段与选择计划。 |
| `installed-supervisor.ts` | `diagnostic` | `events.jsonl` | no | `diagnostic` | `diagnostic-opt-out` | `local` | 看门狗与 supervisor；写入 promotable:false 阶段事件。 |
| `installed.ts` | `producer` | `installed.json` | yes | `complete-acceptance` | `planned` | `ci` | 正常模式可晋升；diagnostic-pattern 模式写入失败且不可晋升。 |
| `integration-smoke.ts` | `producer` | `smoke.json` | yes | `additional-smoke` | `planned` | `ci` | 主分支必需的三平台附加 smoke；不是完整 PR acceptance。 |
| `language-budget.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 语言截止时间与准入。 |
| `language-comparison.ts` | `diagnostic` | `installed-language-comparison` | no | `diagnostic` | `diagnostic-opt-out` | `ci` | CI 语言诊断；promotable:false。 |
| `mod-types.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 宿主声明准备；写入元数据，不是回执。 |
| `mods.ts` | `producer` | `mods.json` | yes | `official-host` | `adopted` | `official-host` | v1 mods 证据与 v2 官方宿主 section。 |
| `native-capacity-pty.ts` | `producer` | `pty-reports` | no | `manual` | `manual-opt-out` | `manual` | 手动 PTY 容量采集；文档证据。 |
| `native-capacity.ts` | `producer` | `mods.json:capacity` | yes | `official-host` | `embedded-via-parent` | `official-host` | 内存容量回执，持久化到 mods.json。 |
| `native-stability.ts` | `producer` | `native-stability.json` | yes | `official-host` | `embedded-via-parent` | `official-host` | 临时稳定性报告，嵌入 physical fragment。 |
| `official-tests.ts` | `producer` | `mods.json:official_tests` | yes | `official-host` | `embedded-via-parent` | `official-host` | 内存中的 official-test batches，持久化到 mods.json；自身 schema 仍权威。 |
| `paid-evidence.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 付费证据校验器。 |
| `paid.ts` | `producer` | `paid-ledger` | no | `paid` | `manual-opt-out` | `paid` | 操作员付费验收；需要预算与共享 ledger。 |
| `phase-budget.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 内存阶段回执构造器。 |
| `physical-budgets.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 物理预算计算与预检。 |
| `physical-sections.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 内存 section 编排器；由 physical.ts 持久化。 |
| `physical.ts` | `producer` | `fragment.json` | yes | `complete-acceptance` | `blocked-reader-first` | `physical` | 精确键 fragment；采用 envelope 前需 reader-first schema 迁移。 |
| `power-evidence.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 操作系统电源证据校验器。 |
| `power.ts` | `producer` | `power-observation` | no | `physical` | `manual-opt-out` | `physical` | 操作员 suspend/reboot 证据；无法自动化。 |
| `render-capture.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | PNG 与 JSON 采集 sidecar；不是验收回执。 |
| `runtime-shared.ts` | `producer` | `runtime.json` | no | `legacy` | `not-applicable` | `local` | 旧版 v1 shared-runtime 生产者；当前无 in-repo caller；legacy reader 仍接受 runtime.json。 |
| `runtime.ts` | `producer` | `runtime.json` | no | `legacy` | `not-applicable` | `local` | 旧版 v1 runtime 生产者；当前无 in-repo caller；legacy reader 仍接受 runtime.json。 |
| `scoped-test-files.ts` | `wrapper` | none | no | `none` | `not-applicable` | `none` | supervisor 内的 scoped 测试文件 worker。 |
| `setup-appearance-capture.ts` | `producer` | `samples.json` | no | `manual` | `manual-opt-out` | `manual` | 手动 setup 与外观采集；文档证据。 |
| `setup-appearance-driver.ts` | `driver` | none | no | `none` | `not-applicable` | `none` | 安装版渲染器样例 driver；写入 fixture，不是回执。 |
| `short-history.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 短历史观察器。 |
| `showcase-driver.ts` | `driver` | none | no | `none` | `not-applicable` | `none` | showcase 样例数据 driver；写入 fixture 数据，不是回执。 |
| `showcase-journeys.ts` | `producer` | `journey-receipt.json` | no | `manual` | `manual-opt-out` | `local` | 手动 journey 记录；可能写入进行中和失败状态。 |
| `showcase-operations.ts` | `producer` | `summary.json` | no | `manual` | `manual-opt-out` | `manual` | 手动操作演示；失败时写入失败摘要。 |
| `showcase-paid.ts` | `producer` | `receipt.json` | no | `paid` | `manual-opt-out` | `paid` | 付费 showcase 采集；不在 CI 运行。 |
| `showcase-replay.ts` | `producer` | `replay-receipt.json` | no | `manual` | `manual-opt-out` | `local` | 离线回放；结束时仅写入通过结果。 |
| `showcase.ts` | `producer` | `receipt.json` | no | `demonstration` | `adopted` | `manual` | 固定样例演示；嵌套 envelope；不是 CI 或发布证据。 |
| `supervised-node.ts` | `wrapper` | none | no | `none` | `not-applicable` | `none` | stdout 与 stderr 文件跟踪进程包装器。 |
| `task-fixture.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 任务存储 fixture 写入器。 |
| `task-input-pty.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | PTY 任务输入 journey。 |
| `terminal-evidence.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 终端证据评估器。 |
| `terminal.ts` | `producer` | `interaction.json` | no | `physical` | `manual-opt-out` | `physical` | 操作员真实终端证据；无法自动化。 |
| `trace-process.ts` | `wrapper` | none | no | `none` | `not-applicable` | `none` | 可选诊断预加载。 |
| `version-management-official.ts` | `producer` | `version-history` | yes | `official-host` | `embedded-via-parent` | `official-host` | 临时历史与版本报告，嵌入 physical fragment。 |
| `version-management.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 内存版本与历史构造器；仅临时 trace。 |
| `windows-shell.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | 内存 PowerShell 就绪回执。 |
<!-- acceptance-producers:end -->

## 安装包性能尝试

[PERF-01](history/performance/perf-01.zh-CN.md)维护具有独立身份的已安装 TS→TS 测量方法。
使用安装包模式的 `benchmark`／`benchmark:compare`；旧工作区 worker 仅为描述性诊断，
不能作为安装命令耗时。采集次数与计时分离；冷读／追加准备恢复完整用量索引。
Linux GNU time 记录新子进程峰值 RSS。功能正确是硬门槛，该记录不以最低提速或通过 Python 预算为结论条件。

<a id="render-performance"></a>

### 状态栏连续回调

在待审分支选择性能目标，例如 `performance/macos-15`。工作流分别为固定基线和所选提交构建公开格式的包。所选 runner 使用相同的 Node 和 Git，按正反两种顺序比较两个包。[目标选择](ci-maintenance.zh-CN.md) · [基线源码](https://github.com/fbincon/claude-code-statusline/commit/09ceaca6cb2c530f6f6e58e90ef3b4f68ae0000d)

[测量入口](../../tools/benchmarks/render-refresh.ts)使用合成输入运行已安装命令，覆盖单次事件与 1、2、3、5 秒的定时回调。在两个阶段之间切换分支并追加会话记录。每个阶段核对实际分支、工作树变更、提交差异和准确 Token 数。比较命令耗时、首个完整画面的等待时间和当前字段齐全的比例。最后一帧必须匹配预期，两个包的完整输出必须一致。

定时测试中，基线先运行的一轮在回调返回后立即变更样本。候选先运行的一轮在距离下一次回调的剩余时间过半时变更。两轮应分别比较。前一帧启动的后台采集可能在变更前完成，也可能在变更后才完成。报告把等到首次回调的时间与命令耗时分开，逐字段统计新旧值的出现次数和新值首次出现的回调序号。Git 缓存时间来自变更或回调后的独立读取，不能用来证明画面实际采用了哪份样本。

各运行器保存 `report.json`。单独的跟踪测试统计 Node 进程的启动、退出、CPU 时间与峰值常驻内存，并记录 Git 启动和退出。Node 的 CPU 时间不含 Git、Claude Code 或终端。用安装后的实际终端会话另测可见计时变化和宿主取消。速度差异用于诊断，提速后仍须核对数据与清理结果。

### 后续性能报告

新的性能报告使用以下结构。[性能索引](history/README.zh-CN.md#performance-reports)中链接的五份历史报告保持冻结，不回填。

```markdown
# <报告标题>

- **状态：** 拟议、运行中、已完成或失败。
- **基线来源：** 精确源码 commit/tree 及已接受基线身份。
- **产物身份：** 包与源码哈希、Node／运行时及宿主身份。
- **方法：** benchmark 命令、场景、采样次数及冷／热准备；已安装方法链接 PERF-01。
- **结果：** 计时样本与计数器分开；记录实际值与原始报告路径。
- **限制：** 缺失宿主、跳过用例、测量不确定度及不可比数据。
```

## 外部 TUI 产品回归

TUI 包维护不依赖 CLI 的纯绘制／状态回归测试，检查完整分组线样式、字段名称与用户原始值、上下文按键提示、Unicode 截断和待确认修改标记，覆盖全部注册语言、七种尺寸及四种色阶。既有迁移命名的后端／PTY 测试保留职责台账；当前协议与保存边界见[传输与响应封装](contracts.zh-CN.md#传输与响应封装)及[修订与事务](contracts.zh-CN.md#revision-与事务)；安装包捕获及交付证据保存在[外部 TUI 对等记录](history/migration/external-tui-parity.zh-CN.md)和[回归记录](history/migration/external-tui-regressions.zh-CN.md)中。终端单元重建不等同于人工桌面或电源验收。

## 历史 Python 与迁移阶段记录

早期命令、阶段结论和验证限制见[历史验收记录](history/acceptance-records.zh-CN.md)。原章节入口如下。

- <a id="i18n-02-验收"></a>[I18N-02 原始验收范围](history/acceptance-records.zh-CN.md#i18n-02-验收)随 v3.15.0 记录。
- <a id="本地检查"></a>[本地检查](history/acceptance-records.zh-CN.md#本地检查)
- <a id="安装包检查"></a>[安装包检查](history/acceptance-records.zh-CN.md#安装包检查)
- <a id="真实计时验收"></a>[真实计时验收](history/acceptance-records.zh-CN.md#真实计时验收)
- <a id="client-与外部入口检查"></a>[Client 与外部入口检查](history/acceptance-records.zh-CN.md#client-与外部入口检查)
- <a id="显示指标检查与性能"></a>[显示指标检查与性能](history/acceptance-records.zh-CN.md#显示指标检查与性能)
- <a id="phase-4-验证"></a>[Phase 4 验证](history/acceptance-records.zh-CN.md#phase-4-验证)
- <a id="v150a1-候选验证记录"></a>[v1.5.0a1 候选验证记录](history/acceptance-records.zh-CN.md#v150a1-候选验证记录)
- <a id="v150-正式验收"></a>[v1.5.0 正式验收](history/acceptance-records.zh-CN.md#v150-正式验收)
- <a id="独立运行检查"></a>[独立运行检查](history/acceptance-records.zh-CN.md#独立运行检查)
- <a id="phase-5-指标迁移"></a>[Phase 5 指标迁移](history/acceptance-records.zh-CN.md#phase-5-指标迁移)
- <a id="phase-5-真实验收"></a>[Phase 5 真实验收](history/acceptance-records.zh-CN.md#phase-5-真实验收)
- <a id="v160-正式版验收"></a>[v1.6.0 正式版验收](history/acceptance-records.zh-CN.md#v160-正式版验收)
- <a id="v161-外部-tui-分组验证"></a>[v1.6.1 外部 TUI 分组验证](history/acceptance-records.zh-CN.md#v161-外部-tui-分组验证)
- <a id="任务计时预览验证"></a>[任务计时预览验证](history/acceptance-records.zh-CN.md#任务计时预览验证)
- <a id="v170-正式验收"></a>[v1.7.0 正式验收](history/acceptance-records.zh-CN.md#v170-正式验收)
- <a id="tui-优化验收"></a>[TUI 优化验收](history/acceptance-records.zh-CN.md#tui-优化验收)
- <a id="client-底部快捷键与大小写"></a>[Client 底部快捷键与大小写](history/acceptance-records.zh-CN.md#client-底部快捷键与大小写)
- <a id="原生主题验收"></a>[原生主题验收](history/acceptance-records.zh-CN.md#原生主题验收)
- <a id="外部终端配色验收"></a>[外部终端配色验收](history/acceptance-records.zh-CN.md#外部终端配色验收)
- <a id="双语界面验收"></a>[双语界面验收](history/acceptance-records.zh-CN.md#双语界面验收)
- <a id="状态栏本地化验收"></a>[状态栏本地化验收](history/acceptance-records.zh-CN.md#状态栏本地化验收)
- <a id="项目查找与导入审阅验收"></a>[项目查找与导入审阅验收](history/acceptance-records.zh-CN.md#项目查找与导入审阅验收)
- <a id="代表性渲染性能基准"></a>[代表性渲染性能基准](history/acceptance-records.zh-CN.md#代表性渲染性能基准)
- <a id="字符簇与预览样式验收"></a>[字符簇与预览样式验收](history/acceptance-records.zh-CN.md#字符簇与预览样式验收)
- <a id="条件显示与外观验收"></a>[条件显示与外观验收](history/acceptance-records.zh-CN.md#条件显示与外观验收)
- <a id="组件组合验收"></a>[组件组合验收](history/acceptance-records.zh-CN.md#组件组合验收)
- <a id="ts-03-e-渲染验收"></a>[TS-03 E 渲染验收](history/acceptance-records.zh-CN.md#ts-03-e-渲染验收)
- <a id="ts-04-安装验收"></a>[TS-04 安装验收](history/acceptance-records.zh-CN.md#ts-04-安装验收)

v3.12.0 来源与包执行检查涵盖命令独立许可、保留入口和受保护清理。参见[验收与交付](source-command-package-management.zh-CN.md#验收与交付)。
