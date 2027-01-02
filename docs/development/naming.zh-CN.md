# 命名规范

[English](naming.md) | **简体中文** · [开发指南](README.zh-CN.md)

在 TypeScript 工作区新增或修改名称时，遵循本指南。让名称说明操作会读取、返回或修改什么。名称一旦被模块外部使用，也要遵循相应的兼容契约。

<a id="files-and-directories"></a>

## 文件与目录

- 把新代码放在负责对应行为的目录内。普通源码目录和 TypeScript 文件名使用小写单词和连字符，如 `editor-usability` 和 `source-manager.ts`。核对路径在大小写不敏感的文件系统上也能使用。[工作区布局](architecture.zh-CN.md#typescript-迁移-workspace)
- 测试模块使用 `<主题>.test.ts`，放在所属项目的测试目录。Core 使用 `test/`，Native 使用 `tests/`。新增 Node 测试目录时，将其纳入所属 TypeScript 项目。按职责为辅助模块和夹具命名，例如 `render-support.ts`。[测试发现](testing.zh-CN.md#source-test-discovery) · [Native 宿主测试](../../tools/acceptance/official-tests.ts)
- 语言资源和生成的语言测试保留 `zh-CN`、`pt-BR` 等地区语言代码。通过语言注册表和生成器更新这些文件。`package.json`、`SKILL.md` 和 `.claude-plugin` 等名称遵守各自的格式要求。[翻译资源](i18n.zh-CN.md#资源归属) · [技能资源](skill-workflows.zh-CN.md#canonical-resource-skeleton)
- 新开发指南使用小写连字符文件名，并配套维护 `.zh-CN.md` 页面。分支和 PR 命名遵循贡献指南。[新增文档](README.zh-CN.md#新增现行文档页面) · [分支命名](../../CONTRIBUTING.zh-CN.md#分支命名)

<a id="typescript-identifiers"></a>

## TypeScript 标识符

| 类型 | 写法 | 示例 |
| --- | --- | --- |
| 函数、方法和普通变量 | `camelCase` | `readDisplaySnapshot`、`sessionId` |
| 类、接口和类型别名 | `PascalCase` | `ConfigurationService`、`StatusLineTakeoverEvidence` |
| 表示固定限制、键或选项的模块常量 | `UPPER_SNAKE_CASE` | `LAUNCH_TIMEOUT_MS`、`SCHEMA_VERSION` |
| 单位会影响用法的数值 | 在名称中带上单位 | `startedAtMs`、`elapsedMs`、`intervalSeconds`、`durationNs`、`maxBytes`、`maxColumns` |

缩略词按单词拼写，例如 `decodeUtf8`、`parseJson`、`CliEnvironment` 和 `repositoryUrl`。沿用有明确含义的既有写法，例如 `runtimeIO`、`RuntimeIO`、`MiB` 和 `KiB`。外部 API 的名称及 Native 组件名 `StatuslineClient` 保留原大小写。

动词应让调用者能够预判行为。

| 作用 | 动词与示例 |
| --- | --- |
| 读取文件或存储值 | 使用 `read`。`readDisplaySnapshot` 返回配置，并在源文件存在时同时返回原始字节。 |
| 按优先级和默认规则求得有效值 | 使用 `resolve`。`resolveExternalEditorEnabled` 读取已保存偏好，缺失时使用默认值。 |
| 解析或校验输入 | 用 `parse` 解析数据格式，用 `validate` 校验约束，用 `assert` 表示条件不成立时抛错。 |
| 计划、预览或执行操作 | 用 `plan` 或 `preview` 表示拟议结果。实际应用、写入或移除时分别使用 `apply`、`write` 或 `remove`。 |

布尔结果使用 `isInstalled`、`hasBackup`、`requiresRestart` 等判断式名称。让调用处能辨认回退行为和未知状态。例如，`readRenderDisplayOrDefault` 表明渲染存在默认值回退，`processAlive` 在无法确认进程是否存活时返回 `null`。将未知与已确认退出分开处理。[配置快照](../../packages/cli/src/config/storage.ts) · [渲染配置](../../packages/cli/src/rendering/main.ts) · [进程存活判断](../../packages/platform/src/processes.ts)

<a id="interface-names"></a>

## 接口名称

| 范围 | 写法 |
| --- | --- |
| CLI 命令、长选项和组件目录 ID | 使用小写单词和连字符，例如 `render-subagents`、`--expected-revision` 和 `current-dir`。 |
| 环境变量和 npm 脚本 | 新环境变量使用 `UPPER_SNAKE_CASE`，例如 `CLAUDE_STATUSLINE_RUNTIME_DIR`。npm 脚本使用小写名称，分组使用冒号，例如 `test:installed`。 |
| 产品 JSON 和编辑器操作 | 遵循对应的 schema。新增 JSON 字段用 `snake_case`，例如 `schema_version`。同类操作沿用既有写法，例如 `source_refresh`。 |
| 宿主字段和记录 | 保留宿主接口的拼写。例如，适配器将 Claude 的 `statusLine.refreshInterval` 映射到编辑器草稿的 `refresh_interval`。 |
| 翻译键 | 按功能和语义命名，例如 `composition.configured_title`。变化的值使用命名占位符。翻译文案时保留命令和标识符的拼写。 |

命令帮助、两种编辑器和指南采用同一套术语。组件类型表示组件显示的内容，实例决定组件如何出现，并有独立的 ID 和选项。预设提供起始值，命名方案保存带名称的显示配置，草稿包含正在编辑的内容。[组件](../COMPOSITION.zh-CN.md) · [命名方案](../PROFILES.zh-CN.md)

`config` 用于命令行配置操作，`configure` 打开交互式终端编辑器。原生编辑器是 Claude 会话内的 Client 面板。Runtime Mod 采集可用于显示的观测数据。[编辑器](../EDITORS.zh-CN.md) · [CLI 参考](../reference/cli.zh-CN.md)

<a id="verify-a-rename"></a>

## 验证重命名

1. 确认有哪些调用方。除 TypeScript 导入外，同时检查字面量查找、测试选择、源码扫描、生成副本、清单项和自动化使用的命令路径。已安装回调、持久化数据、公开命令和协议应保留调用方所需的拼写和行为。若确需调整公开契约，遵循对应迁移流程。[共享契约](contracts.zh-CN.md#兼容与迁移)
2. 同步更新规范来源和受影响的使用方。重新生成由其维护的副本，新增或改变翻译键时执行翻译流程，历史记录保留原始命名。移动文件时检查导入、登记项和链接，并在重新构建前清理过时产物。[翻译流程](i18n.zh-CN.md#增量维护) · [清理编译输出](README.zh-CN.md#清理编译输出)
3. 改动测试文件名或标题时，对照前后选中的文件或用例，包括串行分组、定向诊断、场景 ID 和安装版检查。例如，移除文件名中的 `agent-row` 可能使子代理行诊断漏掉该文件。核对所选测试环境使用的固定执行入口。[测试分组](../../tools/checks/test-responsibilities.ts) · [诊断选择](../../tools/checks/diagnostic-source.ts) · [安装文件检查](testing.zh-CN.md#installation-file-checks)

改动根命令帮助时，逐行对比新旧英文输出。[迁移回放](../../tools/migration/ts-03/test/replay.test.ts)会核验完整输出。文案调整获准后，只更新[比对文件](../../tools/migration/ts-03/differences.json)中 `cli-help` 的候选摘要和原因，保留冻结输入及其余比对项。

<a id="automated-checks"></a>

## 自动检查

[源码扫描](../../tools/checks/naming.ts)检查现行源码根目录内的 TypeScript 路径，包括 `packages/`、`mods/`、`tools/` 和发现的项目及工作区路径，以及手写的顶层函数、类、接口、枚举、类型别名和简单变量声明。解构绑定可保留原字段的拼写。

扫描检查直接注册测试的文件是否使用正确后缀，并根据项目图和实际产物核验 Node 测试。启用 source map 的项目还会核对源码映射。Mod 测试在官方宿主中直接使用源码。[测试清单实现](../../tools/checks/test-inventory.ts)

`npm run check` 在执行测试前检查工作区路径，核对测试源码和编译产物，并检查本地新增文件。需要构建工作区的定向维护任务扫描计划中指定提交的路径。完整套件和 `checks` 测试族还会运行[命名测试](../../tools/checks/test/naming.test.ts)，覆盖上述规则、公开的配置和数据源动作名、显示选项和组件目录 ID，以及编辑器操作名。

代码审查负责命名含义、副作用和兼容性。依据影响计划和实际检查结果确认变更覆盖。[影响检查](impact-checks.zh-CN.md) · [测试与验收](testing.zh-CN.md)
