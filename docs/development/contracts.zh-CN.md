# 共享目录与 JSON 配置协议

[English](contracts.md) | **简体中文**

本页说明当前编辑器／后端接口及持久化边界。查找功能行为时使用下方当前契约；功能引入版本集中在末尾。规范类型和操作清单位于 [core 契约](../../packages/core/src/contracts/ui.ts)，请求校验位于 [CLI 协议服务](../../packages/cli/src/ui/protocol.ts)。

## 文档导航

- [当前版本](#当前版本)
- [传输与响应封装](#传输与响应封装)
- [操作清单](#操作清单)
- [配置数据模型](#配置数据模型)
- [Revision 与事务](#revision-与事务)
- [文件职责](#file-responsibilities)
- [功能域契约](#功能域契约)
- [错误与响应处理](#错误与响应处理)
- [兼容与迁移](#兼容与迁移)
- [外部测试调度器契约](#test-scheduler-contract)
- [协议与格式演进索引](#协议与格式演进索引)
- [深入参考](#深入参考)

## 当前版本

当前接口与格式版本、读取范围及包兼容记录集中在 [CLI 参考](../reference/cli.zh-CN.md#协议与-schema-版本)。本页负责封装、操作、数据模型、事务、功能域契约及错误行为。

协议版本与磁盘 schema 不相互代替。下面的“兼容与迁移”说明读取、保存和降级规则。

<a id="传输与操作"></a>

## 传输与响应封装

执行 `claude-statusline ui --config-dir PATH`（Windows npm 入口使用 `claude-statusline.cmd`）。单进程从 stdin 读取一个 UTF-8 JSON 对象直到 EOF，stdout 只输出一个 JSON 响应及换行；意外故障诊断写 stderr。成功退出码为 0，拒绝请求为 2。

<!-- docs-example: editor-read -->
```json
{"protocol_version":37,"operation":"read","payload":{}}
```

响应带有相同的协议版本，以及 `result` 或 `error`。错误包含 `code`、`message` 和 `localization`。后端校验请求封装和 payload 字段，拒绝重复 JSON 键、非有限常量、错误版本或类型、未知操作及非法草稿。

## 操作清单

以下清单覆盖当前 `OPERATIONS` 的全部 47 项。各功能域说明其事务和副作用边界。完整请求与结果类型以规范源码为准。

| 功能域 | 操作 |
| --- | --- |
| 描述与显示事务 | `describe`, `read`, `preview`, `apply` |
| 界面偏好 | `read_ui_preferences`, `set_ui_language`, `read_editor_shortcuts`, `set_editor_shortcuts` |
| 候选与文件传输 | `preset`, `import`, `review_import`, `review_reuse`, `export` |
| 解释与诊断 | `explain`, `diagnose`, `diagnose_file` |
| 方案与项目 | `profiles_read`, `profiles_apply`, `profile_import`, `profile_export` |
| 任务 | `task_details` |
| 来源 | `sources_read`, `sources_apply`, `source_review`, `source_context`, `source_refresh`, `source_status`, `source_release`, `source_cancel`, `source_diagnose`, `source_inspect`, `source_bindings_review`, `source_bindings_cleanup`, `source_draft` |
| 包审核 | `package_status`, `package_review_start`, `package_review_status`, `package_review_cancel` |
| 包执行与清理 | `package_execute_start`, `package_execute_status`, `package_execute_detach`, `package_cleanup_review`, `package_cleanup_apply` |
| 备份与存储管理 | `storage_inventory`, `storage_cleanup`, `backup_review`, `backup_restore` |

### 基本请求示例

| 操作 | Payload | 结果 |
| --- | --- | --- |
| `describe` | `{}` | 目录、配置选项及范围、能力、后端版本和支持的操作 |
| `read` | `{target?,active_project?}` | `draft`、`revision`、`installed`、`installation`、能力及后端版本。传入 `active_project` 时附带 `target_summary`。 |
| `preview` | `{"draft": {...}, "width": 80, "scenario": "normal"}` | `sample: true`，以及由可绘制 spans 组成的 `main` 和 `subagents` 行 |
| `apply` | `{draft,expected_revision,target?,active_project?}` | 保存后的读取快照、`changed` 和 `backup_dir`（路径或 `null`）。传入 `active_project` 时附带 `target_summary`。 |
| `read_ui_preferences` | `{}` | `{schema_version:1,ui_language,warning}` |
| `set_ui_language` | `{ui_language}` | `{schema_version:1,ui_language,warning:null}` |
| `preset` | `{draft,preset}` | 校验并展开后的 `{draft}` |
| `import` | `{draft,path,selection?}` | 校验导入后的 `{draft}` |
| `export` | `{draft,path,overwrite}` | 导出目标 `{path}` |
| `review_import` | `{draft,path,selection?}` | 校验后的候选草稿与逐字段差异，不保存 |
| `explain` | `{draft,scope,width,scenario?}` | 配置原因与逐实例样例结果，`actual_availability:"not_observed"` |
| `diagnose` | `{draft,input,scope,width,source?,observed_at?,include_local?}` | 真实输入、证据来源及逐实例拟合结果；`sample:false`，无写入或采集 |

| 操作 | Payload | 结果 |
| --- | --- | --- |
| `profiles_read` | `{}` | 版本 1 方案集合及不透明修订 |
| `profiles_apply` | `{action,expected_revision,...}` | 已保存集合、修订、变更标记及备份路径 |
| `profile_import` | `{path}` 或 `{path,draft,selection}` | 已验证的命名显示候选，不写盘 |
| `profile_export` | `{name,display,path,overwrite}` | 版本 1 命名方案导出路径 |
| `task_details` | `{session_id,prompt_id?,host_agents?}` | 只读版本 1 任务投影，逐来源证据及限制 |

## 配置数据模型

`draft` 仅包含 `display` 和 `host`（`padding`、`refresh_interval`、`hide_vim_mode_indicator`），所有字段均为必填。内边距支持 0–32 的整数，刷新间隔支持 1–3600 的整数或 `"event"`，`hide_vim_mode_indicator` 为布尔值。读取受支持的显示文件时在内存中规范化，保留原始字节。预览也接受完整的 v1 显示对象。`apply` 要求使用 `read` 返回的完整当前草稿，避免旧输入覆盖较新的设置。预览宽度为 2–10000 的整数。

### 结构化格式

`formatting` 包含共享格式与阈值。每个 `instances` 条目记录作用域内的覆盖、标签、图标、优先级和最大列宽。`layout` 包含自动或显式行。子代理草稿另含显示条件、隐藏完成行、行数与任务宽度限制。`describe.formatting_options` 和生成前端常量采用同一 Core 定义。后端拒绝旧编辑器协议和字段不完整的当前草稿。协议不匹配时重新安装配套的前后端资源。

主栏显式行顺序展平后等于实例顺序。所有已配置实例（含禁用项）在行数组中各出现一次。编辑器和 CLI 调整顺序后按保留的行首实例或分组重建各行。分组对应候选顺序中的第一个成员，结果仍保存在行数组中。接受变更沿用现有草稿历史、配置事务和对齐审阅。[换行示例与边界](../COMPOSITION.zh-CN.md#explicit-row-boundaries)

### 实例身份与草稿

显示草稿保存有序的 `instances`。每项包含 `id`、`type_id`、`enabled`、`options`、`text` 及可选的本机 `source` 引用。ID 在作用域内唯一，新增或复制时分配新 ID。布局引用所有实例（含禁用项），每行至多一个弹性留白。编辑器实例行从目录的类型定义取得元数据。完整规则见[组件组合](../COMPOSITION.zh-CN.md)。

读取 v1–v7 时，按规范类型 ID 映射历史 `items` 和 `item_options`，保留禁用项的覆盖值。导入审阅按实例 ID 比较新增、删除、启用状态、保留项顺序、选项和文本。`apply` 从当前草稿直接保存实例列表。

配置服务使用安装锁、语义修订版本 1 和独立偏好文件。JSON／UTF-8 诊断与整数形式对象键的顺序按 Python 3.14.4 对照。两个编辑器使用生产渲染流程预览。显式安装记录选定的 Node／JS 绑定，编辑器协议读取保留原有绑定。

### 状态栏语言

当前草稿要求提供 `statusline_language`，支持 `en`、`zh-CN`、`zh-TW`、`zh-HK`、`ja`、`ko`、`es`、`fr`、`de`、`pt-BR`、`ru` 和 `id`。读取或导入 v1–v5 时补为英文。语言参与修订计算、预览和便携导出。预设保留语言，重置显示时恢复英文，省略 `config apply --statusline-language` 时保留当前值。

<a id="main-session-label-contract"></a>

### 主会话标签契约

`scope_labels` 存储显示条件。当前显示草稿的 `scope_label_style` 包含 `text`、`foreground` 和 `background`，各值为字符串或 `null`。文字为 null 时使用状态栏语言的默认文案，颜色为 null 时继承当前外观。显式背景在启用颜色的 Powerline 中生效。旧显示格式读取后在内存中将这三个字段补为 null。修订、预览和保存使用同一草稿字段。选择性导入以 `scope_label_style` 整组导入三个字段，审阅时分别比较。[存储与降级](#display-storage-and-downgrade) · [标签外观](../APPEARANCE.zh-CN.md#main-session-label)

<a id="phase-5-指标迁移"></a>

### 分支基准与运行兼容

完整草稿在两个编辑器、冲突审阅、预览和便携文件中保留可空的 `metrics.branch_diff_base_ref`。运行协议 v3 继续支持 v1 和 v2 的观测与读取。v1 响应的执行覆盖范围为未知。已提交分支差异和已结束代理时长冻结见[指标定义](../DISPLAY_ITEMS.zh-CN.md)。

<a id="revision-与前端生成"></a>

## Revision 与事务

不透明 SHA-256 revision 覆盖规范化的有效显示/宿主配置，以及 `statusLine`、`subagentStatusLine` 的 type、命令身份和归属分类。数组顺序有意义；JSON 空白/键顺序与无关设置不触发冲突。命令只解析和规范化，不执行。

存在 Mod 安装或显式子代理渲染器偏好时，编辑还会绑定已审阅的接入方式、偏好与安装身份。草稿打开期间，会话验证时间戳可以继续更新。自动交接会在撤下旧设置前重新核对原来的命令与安装身份。

apply 在取得共享安装锁之前校验完整草稿和 64 位小写十六进制 revision。配置服务取得锁后重读两个文件，比较 revision、检查归属，再复用现有备份、原子写入和回滚事务。外部 TUI 将打开时的快照传给同一服务，使用同一 revision 检查。返回 revision 在锁内根据提交后的快照计算，不另做无锁读取。

显式设置的 renderer 绝对路径必须与选定后端匹配；保留 Windows 和旧安装使用的规范 PATH 命令兼容性，解析后的命令身份参与 revision。通过绑定的 console-script 路径调用 JSON 接口时，使用该入口的身份，即使 PATH 中存在另一安装。拒绝外部主或子代理 renderer，包括其他目录下的同名可执行文件和非 command 类型设置；允许子代理 renderer 尚未安装。apply 只编辑显示选择和本工具主 renderer 的宿主选项，不安装 renderer、不接管外部归属。

服务从最新的锁内快照合并无关设置。写入失败会恢复两个文件的原始内容，并报告回滚失败。首次保存可能创建显示文件，也可能按[存储规则](#显示配置存储与降级)写入合适的格式。持久化文件已经相同时，用返回的草稿和修订值重复保存不会写入或备份。事务改变文件时才返回 `backup_dir`。保存无需调用模型。

`read` 与 `apply` 还接受可选 `target`：`{kind:"user"}`、`{kind:"profile",id}` 或 `{kind:"project",path}`。定向读取使用有界只读快照，并返回 `configuration` 选择信息；修订覆盖集合、目标、解析出的绑定及基础配置。写入在原有锁内重读，并保留渲染器归属检查。未指定目标的请求沿用原契约。两个编辑器默认打开当前项目，在草稿期间固定编辑目标。详见[方案与项目契约](profiles-projects-tasks.zh-CN.md)。

`read` 和 `apply` 可传入 `active_project` 项目路径以获取 `target_summary`。显式传 `null` 时，摘要中的项目上下文为未知。`target` 决定编辑目标。`target_summary` 给出用户默认文件、编辑位置、项目解析结果、共享宿主字段和显示生效时机。保存时需传入同样的上下文和先前返回的 `revision`。修订覆盖所选编辑目标和另行观察的项目解析结果。即使配置文件字节不变，移动绑定目录也可能改变生效方案。省略 `active_project` 的请求沿用原有修订规则。

CLI 的多步保存由 `config show --target-summary --json` 返回独立的 `review_revision`，绑定规范化的用户默认显示、相关的宿主与安装状态、配置目录以及包含方案和绑定的项目解析上下文。`config apply --expected-revision` 应用所选值前，在配置锁内复核这些审阅输入。设置向导用已审阅资源和配置的指纹，核对独立的显示与接入提交。参见 [CLI 审阅保存](../reference/cli.zh-CN.md#config-target-review)。

共享保存状态分类将 `profile_conflict` 与 `configuration_conflict` 都视为已知拒绝。双编辑器的普通 Save 使用明确编辑目标打开现有变更审阅。审阅读取失败时保留已知拒绝和草稿，不能生成未知写入结果。其他方案错误保留既有分类；方案切换和包管理中的保存继续使用各自管理器流程。

<a id="file-responsibilities"></a>

## 文件职责

core 定义每类文件的归属、生命周期、格式、写入方式和单文件大小上限。platform 解析实际路径，按职责核验文件类型、链接、归属和大小。CLI 依据清单保护导出目标、选择编辑器监控项和诊断存储。事务目标还须符合恢复日志对具体文件或随包资源的允许清单。[core 文件规则](../../packages/core/src/config/file-rules.ts) · [platform 路径解析](../../packages/platform/src/file-locations.ts)

`transaction` 使用配置事务。`atomic` 暂存文件后原子发布。`snapshot` 保存备份数据。`lock` 协调访问，`read-only` 为读取器提供输入。

| 角色 | 根 | 旧布局路径 | 当前布局路径 | 写入方式 | 职责 |
| --- | --- | --- | --- | --- | --- |
| `layout` | `config` | `claude-statusline/layout.json` | `claude-statusline/layout.json` | `atomic` | 生效布局及最近迁移时记录的文件修订。 |
| `migration` | `config` | `claude-statusline/recovery/migration.json` | `claude-statusline/recovery/migration.json` | `atomic` | 用于接续或还原中断迁移的私有日志。 |
| `runtime-locks` | `config` | `claude-statusline/run/locks` | `claude-statusline/run/locks` | `lock` | 协调产品根目录下运行记录的写入。 |
| `settings` | `config` | `settings.json` | `settings.json` | `transaction` | 由 Claude 管理，状态栏合并本产品拥有的接入和宿主字段。 |
| `display` | `config` | `claude-statusline.json` | `claude-statusline/config/display.json` | `transaction` | 用户默认显示配置。 |
| `profiles` | `config` | `claude-statusline-profiles.json` | `claude-statusline/config/profiles.json` | `transaction` | 方案库和项目绑定。 |
| `sources` | `config` | `claude-statusline-sources.json` | `claude-statusline/config/sources.json` | `transaction` | 来源定义、权限和绑定。 |
| `external-editor` | `config` | `claude-statusline-features.json` | `claude-statusline/config/external-editor.json` | `transaction` | 外部编辑器偏好。 |
| `native-editor` | `config` | `claude-statusline-native.json` | `claude-statusline/config/native-editor.json` | `transaction` | 原生编辑器偏好。 |
| `collection` | `config` | `claude-statusline-runtime.json` | `claude-statusline/config/collection.json` | `transaction` | 任务计时和实时采集偏好。 |
| `ui-language` | `config` | `statusline-ui.json` | `claude-statusline/config/ui-language.json` | `transaction` | 界面语言偏好。 |
| `shortcuts` | `config` | `statusline-shortcuts.json` | `claude-statusline/config/shortcuts.json` | `transaction` | 共享及各编辑器的快捷键偏好。 |
| `config-skill` | `config` | `skills/statusline-config` | `skills/statusline-config` | `transaction` | 随包配置技能和归属标记。 |
| `editor-skill` | `config` | `skills/statusline-configure` | `skills/statusline-configure` | `transaction` | 随包编辑器入口和归属标记。 |
| `native-mod` | `config` | `statusline-native` | `claude-statusline/marketplaces/statusline-native` | `transaction` | 本产品拥有的原生编辑器市场源。 |
| `runtime-mod` | `config` | `statusline-runtime` | `claude-statusline/marketplaces/statusline-runtime` | `transaction` | 本产品拥有的 Runtime 市场源。 |
| `agent-rows-mod` | `config` | `statusline-agent-rows` | `claude-statusline/marketplaces/statusline-agent-rows` | `transaction` | 本产品拥有的 AgentRow 市场源。 |
| `native-cache` | `config` | `plugins/cache/claude-statusline-local/statusline-native` | `plugins/cache/claude-statusline-local/statusline-native` | `read-only` | Claude 管理的原生编辑器已安装缓存。 |
| `runtime-cache` | `config` | `plugins/cache/claude-statusline-runtime-local/statusline-runtime` | `plugins/cache/claude-statusline-runtime-local/statusline-runtime` | `read-only` | Claude 管理的已安装 Runtime 缓存。 |
| `agent-rows-cache` | `config` | `plugins/cache/claude-statusline-agent-rows-local/statusline-agent-rows` | `plugins/cache/claude-statusline-agent-rows-local/statusline-agent-rows` | `read-only` | Claude 管理的已安装 AgentRow 缓存。 |
| `plugin-registry` | `config` | `plugins/installed_plugins.json` | `plugins/installed_plugins.json` | `read-only` | 宿主维护的插件登记文件，禁止导出覆盖。 |
| `marketplace-registry` | `config` | `plugins/known_marketplaces.json` | `plugins/known_marketplaces.json` | `read-only` | 宿主维护的市场登记文件，禁止导出覆盖。 |
| `binding` | `config` | `statusline_runtime/installation.json` | `claude-statusline/state/integration/binding.json` | `transaction` | 安装身份、后端绑定和保留的刷新意图。 |
| `statusline-takeover` | `config` | `statusline_runtime/statusline-takeover.json` | `claude-statusline/state/integration/statusline-takeover.json` | `transaction` | 强制接管 `statusLine` 的生效证明与原设置备份引用。 |
| `plugin-preferences` | `config` | `statusline_runtime/plugin-preferences.json` | `claude-statusline/state/integration/plugin-preferences.json` | `transaction` | 持久保存用户在宿主中明确作出的插件选择。 |
| `plugin-evidence` | `config` | `statusline_runtime/plugin-evidence.json` | `claude-statusline/state/integration/plugin-evidence.json` | `atomic` | Native 和 Runtime 插件近期加载与使用的证据。 |
| `agent-route` | `config` | `statusline_runtime/agent-row-route.json` | `claude-statusline/state/integration/agent-row-route.json` | `transaction` | 选定的 AgentRow 接入方式和路由偏好。 |
| `agent-evidence` | `config` | `statusline_runtime/agent-row-evidence.json` | `claude-statusline/state/integration/agent-row-evidence.json` | `atomic` | 该接入方式的近期会话证据。 |
| `config-lock` | `config` | `statusline_runtime/install.lock` | `claude-statusline/run/locks/install.lock` | `lock` | 协调配置写入。 |
| `admin-lock` | `config` | `statusline_runtime/admin.lock` | `claude-statusline/run/locks/admin.lock` | `lock` | 协调安装、修复和恢复。 |
| `editor-bridge` | `config` | `statusline_runtime/slash_tui` | `claude-statusline/run/external-editor` | `atomic` | 外部编辑器的私有交接与结果。 |
| `source-state` | `config` | `statusline_runtime/sources` | `claude-statusline/state/sources` | `atomic` | 来源协调与自动刷新状态。 |
| `source-observations` | `config` | `statusline_runtime/sources/observations` | `claude-statusline/state/sources/observations` | `atomic` | 按来源身份与上下文保存的有界观测。 |
| `source-jobs` | `config` | `statusline_runtime/sources/jobs` | `claude-statusline/state/sources/jobs` | `atomic` | 来源执行与作业状态。 |
| `transactions` | `config` | `statusline_runtime/transactions` | `claude-statusline/recovery/transactions` | `atomic` | 文件和官方接入操作的恢复日志。 |
| `backups` | `config` | `backups/statusline` | `claude-statusline/recovery/backups` | `snapshot` | 不可变的原始快照和备份元数据。 |
| `package-state` | `config` | `statusline_runtime/package-management` | `claude-statusline/recovery/packages` | `atomic` | 包历史、执行状态和恢复资料。 |
| `turns` | `runtime` | `statusline_runtime/turns` | `claude-statusline/state/sessions/turns` | `atomic` | 会话回合计时。 |
| `submissions` | `runtime` | `statusline_runtime/submission-index` | `claude-statusline/state/sessions/submission-index` | `atomic` | 已索引的提示提交证据。 |
| `active-subagents` | `runtime` | `statusline_runtime/active-subagents` | `claude-statusline/state/sessions/active-subagents` | `atomic` | 子代理生命周期状态。 |
| `session-effort` | `runtime` | `statusline_runtime/session-effort` | `claude-statusline/state/sessions/session-effort` | `atomic` | 近期会话强度观测。 |
| `live` | `runtime` | `statusline_runtime/live` | `claude-statusline/state/live-observations` | `atomic` | 实时会话观测。 |
| `agent-durations` | `runtime` | `statusline_runtime/agent-durations` | `claude-statusline/state/sessions/agent-durations` | `atomic` | 已记录的子代理时长。 |
| `usage` | `cache` | `statusline_usage_v2` | `claude-statusline/state/usage` | `atomic` | 用量账本、去重分页和派生视图。 |
| `legacy-usage` | `cache` | `statusline_state.json` | `claude-statusline/state/usage/legacy-state.json` | `read-only` | 用量账本的兼容输入。 |
| `git-cache` | `cache` | `git_cache` | `claude-statusline/cache/git` | `atomic` | Git 观测缓存。 |
| `prefix-lock` | `prefix` | `.claude-statusline-install.lock` | `.claude-statusline-install.lock` | `lock` | 协调选定 npm prefix 下的写入。 |
| `prefix-bindings` | `prefix` | `.claude-statusline-bindings` | `.claude-statusline-bindings` | `atomic` | 已知与此 npm 安装绑定的 Claude 配置根。 |
| `package-reservation` | `prefix` | `.claude-statusline-operation.json` | `.claude-statusline-operation.json` | `atomic` | 标识未完成的包操作。 |
| `editor-reservation` | `prefix` | `.claude-statusline-editor-operation.json` | `.claude-statusline-editor-operation.json` | `atomic` | 标识由编辑器发起的包执行。 |
| `npm-manifest` | `package` | `package.json` | `package.json` | `read-only` | npm 管理的包身份和元数据。 |

### 根目录与命名

`config` 由 `--config-dir`、`CLAUDE_CONFIG_DIR` 或默认的 `~/.claude` 选定。管理命令拒绝显式空路径和纯空白路径，环境变量为空白时按未设置处理。表中的 `config`、`runtime` 和 `cache` 默认路径均相对于所选 Claude 目录。`CLAUDE_STATUSLINE_RUNTIME_DIR` 指定独立目录时，`runtime` 和 `cache` 角色继续在该目录使用原有名称，用量账本仍为 `state.json`。`config` 根下的角色仍使用表中位置。`prefix` 和 `package` 路径分别相对于选定的 npm prefix 和已安装的产品包根目录。[运行目录选择](../../packages/cli/src/runtime/context.ts) · [CLI 配置文件](../reference/cli.zh-CN.md#配置文件)

Claude 会话与转录文件是单独读取的输入，包括 `CLAUDE_STATUSLINE_SESSIONS_DIR` 选定的会话目录和宿主输入指定的转录文件。会话目录覆盖项不会授予其内容的归属权。[会话注册表](../../packages/cli/src/runtime/registry.ts)

已有安装在显式迁移前继续使用旧布局。全新安装使用 `claude-statusline/` 下的当前布局。Claude 设置、技能目录、插件登记和已安装插件缓存沿用宿主位置。当前默认布局中的用量账本为产品根下的 `state/usage/ledger.json`，与去重分页保存在同一目录。内部名称在格式允许时使用小写英文与连字符。公开命令、技能名称、地区语言代码、不透明 ID 及 `SKILL.md`、`package.json` 等宿主约定沿用各自的拼写。

来源观测文件名由来源 ID 的原始拼写和上下文生成。当前文件缺失时，读取器可在核对身份、修订和上下文后使用旧条目。兼容读取保留旧字节，不执行提供方。[观测存储](../../packages/cli/src/sources/observations.ts)

### 格式与权限

配置写入使用 UTF-8 JSON，末尾为 LF。配置和 UTF-8 运行记录的时间戳遵循各自 schema。运行记录的换行约定也由其 schema 决定。文件恢复日志以 LF 结尾，创建时间使用 ISO 8601。随包资源和备份快照保留原始字节，包括换行与时间戳的写法。锁文件用于协调操作，无配置字段。各格式的读取器按自身规则校验字段、类型、重复键和版本。现行版本及支持的读取范围见 CLI 参考。[格式规则](../../packages/core/src/config/file-rules.ts) · [协议与 schema 版本](../reference/cli.zh-CN.md#协议与-schema-版本)

新建的产品私有文件和目录在 POSIX 上分别使用 `0600` 和 `0700`，Windows 使用适用的文件系统 ACL。普通读取和获取锁保留已有权限。私有偏好读取可报告 POSIX 权限差异供用户审阅。恢复日志和备份快照使用更严格的私有恢复读取器。共享设置由 Claude 管理。已安装的 npm 清单走普通有界读取，接受常规包文件权限。原子发布在目标目录内暂存替换文件。[平台读取和文件检查](../../packages/platform/src/file-access.ts) · [恢复读取器](../../packages/cli/src/recovery/journal.ts)

### 检查与修复

普通读取保留原始字节，在配置锁文件已存在时可以获取共享锁。`doctor` 检查偏好，探测已有的运行或缓存目录时可以创建并移除临时文件。对已接入的安装，确认升级或回退后会在替换软件包前探测这些目录。设置检查、偏好修复预览和软件包预演都跳过这些探测。[诊断](../../packages/cli/src/integration/doctor.ts) · [包管理](../PACKAGE_MANAGEMENT.zh-CN.md#检查与审核)

在 POSIX 上，暂存私有配置、快照或导出文件时，先核对空文件的实际权限再写入内容。处于 `prepared` 阶段的事务尚未发布任何改动。恢复流程在核验后清除该日志，保留用户可能已自行修复的偏好。

通过独立的偏好修复预览，审阅目标、替换内容或权限变更以及备份计划。应用时在配置锁内复核已审阅的目标、字节和权限。无法读取的未来 schema 会阻止替换。修复通过文件事务发布，中断后可按事务恢复字节和权限。使用普通恢复入口审阅未完成的事务。[偏好修复](../reference/cli.zh-CN.md#repair-preferences) · [安装与恢复](#候选安装与恢复)

<a id="layout-migration"></a>

### 布局迁移

迁移预演盘点两种布局，将审阅结果绑定到选定的配置目录及盘点时的修订。应用需要匹配的修订及明确确认。发布和回退核验已审阅的字节、权限和文件是否存在。迁移通过安装锁协调已有写入者。从旧布局迁来的安装继续用旧路径的配置锁和管理锁协调写入。私有日志用于接续或回退中断的操作。市场源迁移通过宿主官方操作重新注册。历史恢复资料保留原位置和原有读取器。[迁移设计与验收](development-plan.zh-CN.md#install-03)

迁移后旧路径发生变动时，读取仍采用已选布局。冲突涉及的写入需要审阅。切回旧布局时先审阅当前值，再写入旧包可以打开的位置。

显式迁移外置运行目录时，在目标卷上逐个暂存并核验已审阅的文件。迁移后由用户通过 `CLAUDE_STATUSLINE_RUNTIME_DIR` 选用新目录。当前后端以只读方式访问原目录，原文件留作恢复资料。新目录的写入者沿用原有锁，在对应的旧副本发生变动时停止写入。

## 功能域契约

### 共享目录

`packages/core/src/config/catalog.ts` 以 `(scope, id)` 定义 67 个主栏类型和 17 个子代理类型（分别为 65／15 个指标及文本、留白），提供名称、说明、分类、来源、示例、默认位置、格式选项、互斥关系和不可用原因。原有目录字典和默认元组是派生视图，保留项目 ID、说明、默认选择与顺序。CLI JSON 列表增加元数据，保留 enabled/position 字段；外部 TUI 和安装后的向导使用同一份定义及互斥关系。新增独立项默认关闭，可与组合项并存；见[显示项定义](../DISPLAY_ITEMS.zh-CN.md)。

命令回调和 AgentRow Mod 共用子代理目录，各自适用的宿主版本不同。显式 `tasks.effort` 字段从 2.1.214 起提供，这也是独立子代理强度项声明的最低版本。两个子代理强度组件也可使用近期匹配的会话观测。独立指标由用户选择，可与组合项并存。[宿主版本要求](../USER_GUIDE.zh-CN.md#运行要求) · [显示项定义](../DISPLAY_ITEMS.zh-CN.md#会话强度回退)

缓存指标声明最低 2.1.251；网关金额／周期要求宿主和网关均至少 2.1.284。尚未证实的主字段最低版本使用 `null`/`unknown`，不猜测日期。`not_observed` 表示接口尚未观察实时数据，`unsupported_host` 表示已证实的版本边界，`unknown_host_version` 表示版本检测失败，`source_unavailable` 表示来源无法读取，`condition_not_met` 涵盖非 Git 仓库或未启用 fast mode 等条件。这些是可能原因的定义；打开配置不采集实时字段，也不因尚未观察到数据而禁用选择。

目录项目同时提供 `guidance` 对象，包含来源类型代码、统计范围、启用条件代码和设置／诊断命令。
这些静态定义由 `packages/core` 维护，共用多语言消息和生成的 TypeScript 词汇表。查看项目的“来源与启用条件”页
不查询实时数据、不开启采集、不改变选择。已知最低宿主版本与实际数据观测分开；未知最低版本继续保持未知。
不可用原因说明的是可能情况，不是当前会话诊断。`config list-items --json` 提供相同的增补元数据。

能力将宿主版本与实际 Mod 加载情况区分开。`native_mod` 为 `unsupported`、`unknown` 或 `unverified`；`native_mod_loaded` 为 `null`，后端进程无法证明当前会话加载了什么。实际 Mod 回调及 PTY 交互提供加载证据。

### 共享编辑表单与宿主偏好

`packages/core/src/config/editor-fields.ts` 定义全局与逐项字段的类型、选项、范围及空值行为，生成 `describe.editor_fields` 和 TypeScript `EDITOR_FIELDS`。Client 本地验证后调用生产预览／保存，后端最终验证；外部 TUI 使用同一描述及纯编辑函数。Import／Preset 只替换草稿，Export 可包含未保存修改，都不改变打开时的 revision 或应用 Claude 偏好。

文件操作由宿主 hooks 通过参数数组／JSON stdin 调用 Node 后端，Client 不访问文件。传输／保存期间阻止编辑与普通关闭，epoch 拒绝迟到结果；文本输入保留普通快捷键字符。Ctrl+G 取消输入或返回项目列表，外部 TUI 使用 raw 输入模式确保 Ctrl+S 不被终端流控吞掉。

`lib/preferences.ts` 将偏好映射到实际菜单行，例如 `turnDuration`、`reduceMotion`、`tips`、`progressBar`、`notifChannel`。值、类型、选项、提供方和锁来自 `$.config.list()`。独立 Apply 逐项重读后调用 `$.config.set()`，对应行保留部分成功／拒绝等结果；类型／提供方／值变化或选项失效时不写入。缺失／锁定／不支持行给出官方入口，模型／effort／thinking／fast 行为与工具显示格式分组。不得直接写 Claude 持久化键。

### 界面偏好与消息操作

`read_ui_preferences` 接受 `{}`，返回 `schema_version:1`、`ui_language`（注册表中的受支持代码）及 `warning`（`null` 或语义消息）。缺失／无效读取回退英文，不修复文件字节。`set_ui_language` 仅接受包含支持代码的 `{ui_language}`，使用现有锁、备份和原子写入保存，返回相同形状及空 warning。未来偏好 schema 拒绝覆盖。这两个操作不改变显示／宿主草稿、revision 或接入。

`read_editor_shortcuts` 接受 `{}`，返回 `{schema_version,bindings,revision,warning}`。结果中的 schema 可以是 1 或 2，`bindings` 只包含可用的改绑项。已确认的读取使用原始偏好文件的 SHA-256 作为修订，文件缺失时修订为 `null`。无效偏好回退到预设并返回警告。兼容读取 schema 1 时，可跳过不可用的改绑及与恢复后的预设冲突的改绑。偏好缺失及回退结果使用 schema 1。前端校验匹配协议的响应时应用相同的兼容规则。读取保留原文件与显式清理保存所需的修订。

快捷键读取使用既有安装锁的只读方式。读取不会创建锁。正在写入或事务无法核实时，读取返回 `shortcuts.read-failed`、空映射和空修订。已打开的面板保留上一次确认的绑定和暂存修改，直到读到可确认的结果。

`set_editor_shortcuts` 接受 `{bindings,expected_revision}`，返回与读取相同的结果字段。顶层动作绑定由两端共享。`terminal` 或 `native` 下的动作绑定在对应编辑器覆盖共享键，显式 `null` 使用该端预设。前后端根据同一场景表校验各端的生效键和冲突。Claude 保留的组合键仅可用作外部编辑器的生效键。

后端在配置锁内重读修订、选择所需的文件 schema，再通过既有备份和文件事务发布。显式保存带兼容警告的映射也会替换原文件内容。空映射恢复预设并移除文件。修订不符时返回 `configuration_conflict`。未知保存结果通过只读回读核对。快捷键独立于显示草稿、界面语言和 Profile。[文件与版本](../reference/cli.zh-CN.md#editor-shortcut-preferences)

### 方案、项目与任务

`profiles_apply.action` 支持 `save`、`rename`、`delete`、`activate`、`bind`、`unbind`。覆盖需显式 `overwrite:true`；被引用方案不可删除；保存与 `bind_path` 属于同一事务。`activate` 将显示快照复制为独立默认配置，方案不含宿主及运行偏好。编辑器中的启用操作则先加载默认目标草稿，等待普通保存。任务详情要求明确会话，不采集或修复，也不声称跨文件快照原子一致。

`task_details` 保持版本 1 响应及显式会话／任务语义。两种编辑器和 `task view` 都使用此操作跟踪当前可见的报告。手动读取时另请求 `read_ui_preferences`。读取失败后保留上次报告及其读取时间。搜索、过滤、树展开、证据显示和行锚点只属于当前视图。

### 配置与示例解释协议

`explain` 接受 `{draft, scope, width}`，范围为 `main` 或 `subagent`，宽度为 2–10000 的整数。返回 `sample:true`、范围、宽度、`actual_availability:"not_observed"`、与 preview 一致的 `preview`，以及按实例 ID 对应的 `instances`。每个实例包含类型、开关、附带来源的原因和逐示例行结果；`truncated` 单独记录裁剪，最终结果可为可见、条件隐藏、优先级省略、宽度省略、空值、隐藏代理行或间隔。示例结果的来源固定为示例，不是实时观察。

`reasons.origin` 区分草稿配置、本地配置、已知宿主能力和未知证据。安装归属和运行偏好读取失败时返回未知；正常读取缺失的偏好使用既有默认关闭语义。`explain` 不获取安装锁、不创建目录或修复文件，不读取转录、任务/用量缓存或 Git。既有 `read` 仍使用安装锁保护快照，可能创建锁目录；`preview` 继续完全不读取配置或检测宿主。

`describe.presets` 包含 `purpose_key`、`requirements_key` 和 `example`。注册顺序与编辑器的分组浏览顺序相互独立。编辑器通过 `preset` 获取高亮项的候选，再交给 `preview` 生成样例。前端资源须与当前编辑器协议匹配。

`read` 使用现有安装锁获取一致快照，可能创建运行锁目录；`describe` 不创建配置文件。`preview` 不读取设置、检测宿主、采集 Git/transcript 或写缓存/锁，只使用生产格式和布局及固定样例。尚未观察到的数据不是零。每个 span 包含 `text`、`bold`、`foreground`、`background`，两个颜色通道分别为 `null`、`{"kind":"rgb","value":"#rrggbb"}` 或 `{"kind":"ansi","value":0..255}`，没有原始 ANSI 转义。返回主行和子代理行；空选择和关闭子代理显示仍返回空行列表。

`preview` 和 `explain` 接受可选的 `scenario`，默认 `normal`。生产预览返回场景元数据。有效标识为 `normal`、`warning`、`critical`、`zero`、`missing`、`source-stale`、`source-failed`、`long-content`、`git-clean`、`git-modified`、`git-conflicted`、`no-agents`、`few-agents`、`many-agents` 和 `completed-agents`。场景只改变注入观测。宽度与预览行浏览是临时界面状态。

`diagnose_file` 接受 `{draft,path,scope,width,observed_at?,include_local?}`，通过与 CLI 相同的 UTF-8／BOM／32 MiB／严格 JSON 校验读取指定路径，返回 `DiagnoseResult`，默认 `include_local:false`。相对路径基于后端工作目录。现有 `diagnose` 保留输入 JSON 及原默认值。作用域不符、输入／时间无效及文件不可读均为结构化失败。操作不采集、不写显示或运行状态。

<a id="structured-diagnostic-reports"></a>

### 结构化 CLI 诊断报告

CLI 的 `doctor` 和 `diagnose` JSON 报告包含 `diagnostics`，由 [core 诊断模型](../../packages/core/src/diagnostics/report.ts) 定义。诊断项包含 `code`、`severity`、`target`、`evidence.state` 和 `next_action`。脚本可使用稳定的代码、状态和操作值。本机报告可包含路径、ID、证据详情及本地化消息。探针记录目标、影响和结果。影响包括 `read_local`、`local_process`、`temporary_file` 和 `temporary_terminal_mode`，结果包括 `completed`、`failed` 和 `skipped`。

命令失败时同样附带诊断封装。`doctor` 返回完整报告且含错误项时退出 1。参数或命令失败时退出 2，并提供 `error`。`diagnose` 成功时用 `presentation` 标记已保存设置及所提供的输入。编辑器在展示层标明草稿和输入来源。`--redact` 始终输出 JSON，仅取允许分享的字段与内置标识，去除路径、ID、原始证据、含用户输入的本地化错误详情和渲染文本。参见 [CLI 诊断语法与版本](../reference/cli.zh-CN.md#诊断与任务查看)。

### 外观契约

`ItemOptions` 与作用域可见性表定义[外观指南](../APPEARANCE.zh-CN.md)中的字段。Native 编辑器使用生成的默认值、类型和共享验证样例。CLI 与两个编辑器拒绝不适用的作用域规则。生产渲染和固定预览使用相同的条件、样式及色块组合规则，观测来源各自独立。

传输使用独立的前景和背景通道。相应值为 `null` 时，使用终端或预览表面的默认值。渲染按完整字素簇应用样式和裁剪。切换预览底色保留磁盘上的显示文件。见[渲染契约](rendering.zh-CN.md)。

样例及诊断行可包含 `style_reasons:[{code,owner_id}]`。原因码为 `colors_disabled`、`background_gradient_requires_powerline`、`group_background_owned`、`threshold_warning`、`threshold_critical`、`color_quantized`、`contrast_protected`，适用时携带主实例身份。原因来自生产渲染，与缺少观测证据独立。原生展示分别检查 props、Pane 和 Client 树，只传输报告／选择器的可见内容。

样式原因还包括 `adaptive_label_shortened`、`adaptive_bar_shortened`、`adaptive_numeric`、`row_background_gradient`、`row_gradient_overridden`。它们反映最终拟合与绘制，不改变观测的可用性。

<a id="icon-presets"></a>

### 组件图标契约

`formatting.icons` 选择全局风格。支持逐项格式的实例可以通过 `options.formatting.icons` 覆盖风格。`options.icon` 为 `null` 时使用实例的有效风格，空字符串隐藏该实例的图标，非空文本保存固定图标。候选选择和手动输入保存相同的原始字符，因此切换继承风格为 `ascii` 或 `off` 时，个人图标仍会保留。

`featured`、`rich` 和 `compact` 按作用域和类型选择图标，在终端列宽内为已有内容加入继承的装饰。继承的生命周期符号属于用于拟合的正文。显式图标覆盖仍可主动替换或隐藏组件原来的状态符号。来源失败标记独立于图标覆盖。见[组件图标拟合](rendering.zh-CN.md#component-icons)和[显示配置存储](#显示配置存储与降级)。

### 图形指标契约

适用实例支持可选 `presentation`、`bar_width`、`bar_style`。省略时为数字、8 格、自动字符。后端与双编辑器共用能力与校验，不支持的类型拒绝这些字段。版本 1–10 只读迁移，实际保存沿用备份及修订事务。[交付记录](history/deliveries/m4-m7-delivery.zh-CN.md)。

当前 `presentation` 接受 `numeric`、`bar`、`adaptive`。自适应候选保留百分比／方向及完整自定义标签和图标，最终省略遵循原有宽度及优先级规则。

### 分组契约

主显示与子代理模板支持 `groups`。每组包含 `id`、有序 `member_ids`、`primary_id`、`link_visibility`、`shared_powerline`。旧格式只读迁移为空组。共用规则拒绝重叠、spacer、不连续引用及跨显式行。复制重新映射成员，删除主指标解除分组。`group_hidden` 为明确的布局/样例原因；其他接口版本不变。

<a id="metrics-01"></a>

### 费用速率契约

可选主栏 `session-cost-rate` 类型支持实例选项 `cost_rate_basis: session|api`（省略为 session）。核心计算要求有限非负费用及至少 60,000 ms 的所选官方时长；关闭标签仍保留分母和估算标记，输入证据只列所选分母。旧显示文件只读迁移，不启用新类型或改写文件。其他接口版本见 [CLI 参考](../reference/cli.zh-CN.md#协议与-schema-版本)。

### 渐变契约

实例选项支持可选 `foreground_gradient`、`background_gradient` 数组；null 表示关闭，否则包含 2～5 个 RGB 颜色；CLI 的 `off` 会规范化为 null。省略时关闭，较低源 schema 不接受新增字段，预设保存前展开。内部着色回调经过拟合与语义换行后执行，不进入传输格式，既有预览 span 结构不变。

`PowerlineDraft.row_background_gradient` 可省略、为 null 或包含 2–5 个规范 RGB 色点，使用相同渐变解析器和命名预设。全局外观导入包含该字段；行背景绘制排除无色对齐补白，尊重显式背景归属。[实现](adaptive-row-scenarios.zh-CN.md)。

### 显式行对齐 / COMPOSITION-03

主栏显式布局支持可选 `layout.alignments`：
`[{"id":"summary","columns":[[{"kind":"instance","id":"a"},{"kind":"group","id":"g"}]]}]`。
引用按当前显式主行中的完整单位解析，保存前检查 ID、行唯一性、spacer 侧别、顺序及关系重叠。旧 schema 拒绝该字段。两阶段布局先测量、保留隐藏列位，再使用共享颜色游标及观察缓存绘制。宽度回退保持原有拟合路径；解释／诊断新增 `alignment_active`／`alignment_collapsed` 原因码，响应外层不变。双编辑器的 Layout 管理由 core 生成，原生 Client 端口传递尚未保存的管理器状态。

### 草稿传输操作

`review_import` 接收 `{draft,path,selection?}`，读取文件一次并复用严格的便携／旧显示格式校验，返回完整候选 `{draft,changes}`，
不加配置锁、不备份、不采集、不写盘。每条差异包含 `section`、`kind`、`(scope,item_id)`、规范 `path`、`before`、`after`
和可本地化 `label`。分区覆盖主栏／子代理选择、格式／逐项覆盖、布局、输出语言及三个宿主状态栏设置。
顺序差异只比较保留 ID，单纯增删造成的位置偏移不算重排；仅显示配置的导入保留传入草稿的宿主值。

两个编辑器显示可展开分区和候选样例预览。Enter 展开详情，方向键选择分区，Page Up/Down 滚动，Tab 切换预览范围。
A 将内存候选接受到草稿；取消保留原草稿。接受不重新读取文件，也不改变打开时的 revision；保存仍是独立的冲突检查事务。
界面偏好、独立宿主偏好及采集开关不属于便携文件。分区选择保留明确的全局白名单及完整主区／子代理区；当前协议还通过 `review_reuse` 提供经审阅的视觉样式与整组复用，见[草稿复用](../DRAFT_HISTORY.zh-CN.md)。未选状态及本地来源绑定保留，参见[选择性导入](#选择性导入契约)。
原有 `import` 操作继续供匹配协议的客户端使用。编辑器协议变更后需重新安装配套的前后端资源。

`preset` 接收 `{draft,preset}`，返回共享 core 展开的 `{draft}`；`import` 接收 `{draft,path,selection?}`，返回验证后的 `{draft}`，不保存，仅显示文件从当前草稿保留刷新选项；`export` 接收 `{draft,path,overwrite}`，写入可移植文件并返回 `{path}`。导出是独立于设置 Save 的显式文件操作。三者不改变安装或打开时 revision，随后 apply 仍使用原 revision。`describe.presets` 由 core 唯一预设定义生成。

### 选择性导入契约

`import` 与 `review_import` 在 `draft`、`path` 外接受可选 `selection` 数组；`profile_import` 可同时提供 `draft` 与 `selection`。省略选择时沿用完整导入，空选择产生不变草稿。未知或重复选择以及源文件无效引用被拒绝。对应格式解析先于共享选择逻辑，后续写入仍使用原有版本校验事务。选择与差异由 core 实现并生成到原生编辑器。

### 设置与完整外观契约

`display.powerline` 对象使用固定选项与兼容默认值。`describe.options` 与 `editor_fields` 从共享描述生成色块控制及连续行背景。快速配置使用同一预设注册表，图标风格可独立于 Powerline 调整。设置向导的配置检查、保存审阅后的显示以及应用接入由独立服务处理。见[设置实现](setup-appearance.zh-CN.md)。

### 数据源协议

`sources_read`, `sources_apply`, `source_review`, `source_context`, `source_refresh`, `source_status`, `source_release`, `source_cancel`, `source_diagnose` 提供注册管理、独立审查与可取消刷新；`sources_apply` 使用注册表修订检查并单独提交。`source_refresh` 返回任务而不等待命令执行。显示引用不包含程序或文件路径，便携导出清除绑定 ID；选择性导入仅清除被导入分区的绑定。

`source_release` 接受 `{id,owner}` 并返回任务，幂等释放单个消费者；`source_cancel` 仍明确取消整项任务。任务保留初始 owner／trigger，并包含 `consumers:[{owner,expires_at}]`。适用自动租约独立提供需求；无任何需求才取消执行。v1／v2 任务只读兼容，运行中的旧任务不被加入。双编辑器共享未确定保存的草稿守卫和提交快照，外部 TUI 使用 Ctrl+K 只读核对。详细接口及验收见[正确性修复记录](history/deliveries/correctness-maintenance.zh-CN.md)。

来源检查与包管理还提供 `source_inspect`、`source_bindings_review/cleanup`、`source_draft`、`package_execute_start/status/detach` 和 `package_cleanup_review/apply`。Core 定义有界摘要／分页及共享交互状态，CLI 实施修订、身份、许可和引用规则，平台层承担文件、进程及删除效果；Mod 资源由规范契约生成。

来源注册表 v4 接受 GitHub 来源的 `settings.branch: null`，使用当前检出的分支。GitHub 范围仍指定一个项目或工作树。保存跟随来源时在既有锁及备份事务中升级注册表。已登记的分支字符串继续按字面匹配，v3 及后续版本支持经审核的命令自动策略。读取保留原始字节和授权。任务 4 包含有界执行结果，任务 1–3 缺失的结果显示为未知。当前观测、命令与运行时版本见 [CLI 参考](../reference/cli.zh-CN.md#协议与-schema-版本)。

当来源任务历史较长时，持有配置锁的写操作可在 `statusline_runtime/sources/terminal-jobs.json` 中维护[可重建的排序索引](../../packages/cli/src/sources/job-directory.ts)。每轮仍列出实际任务文件。只有文件指纹相符，才会复用终态任务的身份和启动时间。调度器重新打开选中的结果，逐条读取仍在运行的任务，包括已经对外显示超时的任务。索引缺失或无效时通过原有读取器恢复。较慢的首次扫描可分多次心跳完成。每次心跳都会保留已核验的租约，记录新核验的终态条目，等完整扫描结束后再处理反馈和启动任务。扫描超出本次时间预算时，Runtime 可启动[单次索引进程](../../packages/cli/src/sources/job-index-worker.ts)。该进程检查有效租约，使用独立的非阻塞锁，只整理终态提示。发布索引时才获取配置锁，不执行来源命令或更改租约。诊断不改动索引。授权和执行决策仍以任务、租约和当前许可为准。

GitHub 自动刷新租约及观测身份包含实际分支和提交。每个适用的新检出身份拥有独立调度。在途任务发现检出已改变时，以 `context_changed` 结束，保留该身份原有观测和调度。固定来源遇到分支不符时返回 `mismatch`，原因为 `branch_mismatch`，两个分支名称位于 `view.fields`。检查缓存前即可从检出和来源定义得出该状态。

共享来源摘要说明访问许可、自动刷新许可、尝试、完成结果、可用值、值的来源及新鲜度。检查范围时先核对批准的项目，再报告缺少会话或租约。CLI 的 `source diagnose --redact` 选取稳定的来源状态和原因，去除私有上下文、精确时间、数值及进程输出。参见[来源诊断与分享](../EXTENSIONS.zh-CN.md#可读状态与已保存检查详情)。

<a id="workflow-02-automatic-policy"></a>

### 自动策略与生命周期

来源注册表保存本机 `automatic` 策略：`{source_id,enabled,review_revision,interval_seconds,auth_revision}`；v1 只读迁移为空策略列表，不改写文件。任务包含 `trigger` 与 `identity`，v1 任务按手动读取；观测仍为 schema 1。Runtime v3 提供 `source_lifecycle`，payload 为 `{session_id,epoch,seq,project,host_version,event}`（`tick|end`），继续支持 v1/v2 observe/read。生命周期独立于指标偏好，拒绝旧版协议调用新操作。策略使用既有修订锁保存，渲染不能续租或派发任务；`source_diagnose.automatic` 返回调度状态和时间。

### 包审核、执行与清理

包审核提供 `package_status`（`prefix: string|null`、非负整数 `offset`）、`package_review_start`（`owner`、`request`）及 `package_review_status`／`package_review_cancel`（`id`、`owner`）。request 包含 `action`（`check`、`update`、`rollback`、`recover-package`、`restore-config`）、`prefix`、`expected_revision` 和可空的 `target`、`channel`、`backup_id`、`expected_integrity`。元数据检查与已验证 dry-run 分开；配置还原返回独立文件审核，不宣称产物验证。

状态返回当前后端版本、安装身份、兼容原因、未完成事务及每页最多 16 条历史记录。作业版本为 1，状态为 running／complete／failed／cancelled，临时文件与安装 journal 独立。两种编辑器都使用 `package_review_status` 读取已知审核作业的进度。交接后通过该执行保留的控制入口请求 `package_execute_status`。取消按所有者核对，身份或修订变化会使审核失效。前后端资源需匹配。其他接口版本见 [CLI 参考](../reference/cli.zh-CN.md#协议与-schema-版本)。

从 36 过渡到 37 时，唯一可跨版本的操作是通过原保留执行器读取 `package_execute_status`。仅当该执行器明确以 `unsupported_protocol` 拒绝当前请求时，编辑器才会重新核验执行 ID、配置目录和控制入口，按前一版本再读一次。新版保留执行器仅接受对它自己负责的执行记录的旧版进度读取。普通后端拒绝版本不匹配的请求。写入操作不会重试。

包执行记录独立版本为 1，持有保留控制入口。进度读取不改写记录，进程身份区分已停止与无法确认。包历史／未完成事务的 `running` 为 `true`、`false` 或 `null`（无法确认）；未知执行器保留记录，并阻止恢复／替换，直到确认退出或身份不同。清理绑定修订并保守保护。回退审核在替换前核对每个已存格式是否落在目标包的读取范围内，包括来源注册表 v4。需要恢复旧格式字节时，使用经审核的配置恢复流程。

<a id="storage-review-and-restore"></a>

### 存储审阅和还原

CLI 与两个编辑器共用存储服务和结果类型。ID 选择所解析 Claude 目录中的记录，包记录清理使用可选的安装前缀。普通备份还原依据配置身份和当前布局。参见[规范存储结果类型](../../packages/core/src/contracts/storage.ts)及[存储命令语法](../reference/cli.zh-CN.md#storage-management)。

| 操作 | Payload | 结果 |
| --- | --- | --- |
| `storage_inventory` | `{prefix,offset,id?}` | 清单、已知总逻辑字节数、可释放逻辑字节数、待恢复指引和每页最多 16 个条目。前缀为路径或 `null`，偏移为非负整数。指定 ID 时，偏移须为 0，仅查询该项。 |
| `backup_review` | `{id}` | 普通备份审阅，包含目标配置目录、拟议文件变更与审阅修订。 |
| `backup_restore` | `{id,revision}` | 应用明确审阅的普通备份还原，返回结果及新备份路径（若有）。 |
| `storage_cleanup` | `{prefix,id,revision}` | 删除已审阅且符合条件的条目并核实结果。使用所选条目的修订。 |

盘点和还原预演为只读。`incomplete` 表示存在未知或未计入的数据，单项大小不可用时为 `null`。已知容量按文件长度计算，重叠路径只计一次。清理时，条目修订绑定所选项和保护依据。包记录清理先获取前缀锁，再获取配置锁。其他清理使用相关配置和发布锁。删除前在锁内复核归属与引用。删除普通备份或包历史时，每次尝试都检查路径中的链接和重解析点，反向复核父目录，再核验待删条目的身份和元数据。无法核实状态的执行器、仍连接的控制入口、活动或结果未定的事务、回退材料、必要的卸载证据和未知文件会受到保护。无法验证实际删除时，CLI 会报告拒绝或失败。

清单限制单次读取量。预计可释放容量只统计按固定规则核验过的条目，切换页面不改变估算范围。标记为 `review_required` 的备份需要按 ID 单独查询。先核对完整内容和引用，再开放操作。清理时使用该条目返回的修订。即使已达到读取上限，归属不明的内容仍受保护。

普通备份的 `metadata.json` 记录操作及原目标路径。私有的 `.before` 文件保存变更前的原始字节，空的私有 `.absent` 标记表示原文件不存在。新元数据保留历史文件条目，另按同一顺序记录快照摘要、可获取的原权限，以及可选的变更后摘要。可核验的旧备份继续可读，证据以原记录为准。读取及映射历史目标时，快照字节原样保留。当前备份元数据版本见 [CLI 参考](../reference/cli.zh-CN.md#协议与-schema-版本)。

还原时，先核对原文件职责和目标，再将支持还原的文件职责映射到可写的生效布局。审阅绑定备份、目标内容、文件身份与权限及相关绑定证据。提交时在锁内复核审阅，并备份发生变化的目标。支持的职责包括用户显示、Profile、数据源、编辑器与采集偏好、界面语言和快捷键。共用的 `settings.json` 仅合并自有显示选项字段，并复核适用的子代理行绑定。还原的来源定义与现行定义相同时沿用现行授权。重新引入或变更的定义使用新修订，执行与自动刷新须各自重新审阅授权。数据源的回读指纹保留定义、绑定、授权和策略语义，仅忽略生成的修订标识。内部接入文件仍使用对应的安装及恢复流程。

编辑器中的存储操作独立于显示撤销。关闭或取消审阅会保留原有数据。如果还原影响编辑目标，无未保存修改时可重新读取，存在待保存修改时保留草稿并与已保存修订比较。未收到应用结果时，对提交的 ID 及目标进行只读核对。参见[编辑器存储流程](task-version-review.zh-CN.md#审核与失败行为)。

### TypeScript 后端绑定

随包编译的 ESM 后端实现[当前编辑器操作](#操作清单)及预览样式片段，也支持 runtime v3 及 v1/v2 observe/read 兼容操作，以及 `config`、`render`、`render-subagents`、`hook`、`slash-hook`。UI 预览和 dry-run 保留已保存的文件。直接 slash 修改调用同一加锁配置服务，并按已保存的界面语言呈现最终 block 决策。

`/statusline-configure` 将 `{configDir, backend: LaunchSpec, cwd}` 传入可注入的编辑器启动器。结果涵盖 updated、already-current、cancelled、interrupted、timed-out、error；识别出的命令始终阻止模型扩展，结果文字按 Unicode 字符数限长。集成选择原生终端启动器，将私有结果租约与父进程身份、后端 argv、配置及 nonce 绑定；等待配置锁后在锁内再次检查保存许可。测试同时覆盖隔离的真实 PTY、tmux 弹窗、Windows 控制台与注入启动器。

保存已提交但编辑器无法确认结果时，终端会话通过私有结果文件和启动器把未确认状态传给 Hook。不能根据退出码、超时或本地化文字推断是否已写入。启动后收不到确认也需要核对。编辑器仍打开时使用只读的保存状态检查。退出后先重新打开原目标核对，再决定是否重新保存。

配置帮助及参数诊断在显示前解析界面偏好，包括显式配置目录。`--` 之后的字面值不能触发帮助或重定向存储。机器 JSON 目录及输出语言选择独立于界面语言；人类文案例外在迁移对照器中逐字段精确登记。

规范协议类型、目录与资源生成位于 `packages/core` 和 `tools/generation/resources.ts`。运行 `npm run generate` 重新生成，以 `npm run generate:check` 检查漂移。Python 声明与生成器作为冻结对照证据保留在 `archive/python`；不维护另一份目录，不手改生成的 Mod 类型。Mod 使用 `$.process.run` 参数数组与 JSON stdin；PATH 不合适时通过 `CLAUDE_STATUSLINE_NATIVE_EXECUTABLE` 指定后端绝对路径，存在 `CLAUDE_CONFIG_DIR` 时显式传递。不会进行 shell 插值。

TypeScript 后端通过 `node packages/cli/dist/src/entry.js runtime --config-dir PATH` 提供运行协议 3，并兼容 v1/v2 observe/read。整批观察在写入前完整校验，stdout 只输出一个 JSON 响应，非法观察或状态不可用时返回 2。1 MiB 输入上限、重复字段／非有限数值拒绝及偏好语义与 Python 边界一致；`hook` 保持静默成功。运行读取不持久化身份修复，任务／live schema 保持现状；TS-04 安装通过共享 executable／argv 契约绑定两个 Mod。

Client 编辑器首次打开时读取目录和配置，保留完整草稿及数值缓冲。预览请求跟随当前显示的草稿或候选、场景和实际列宽。普通重绘复用预览。保存使用基线修订，成功后更新已提交快照。冲突审阅保留草稿，保存结果不明时读取原提交目标进行核对。确认关闭后，旧响应失效，待保存修改丢弃。宿主偏好应用和重读调用当前宿主字段，反馈独立于显示保存。生成描述覆盖目录、选项、边界和能力。桥接拒绝不完整或重复目录、未知选项和不安全显示文本。

## 错误与响应处理

| 错误码 | 含义与恢复 |
| --- | --- |
| `invalid_json`、`invalid_request`、`invalid_configuration` | 修正封装、payload 或草稿；非法 apply 输入不会写配置 |
| `unsupported_protocol`、`unsupported_operation` | 使用匹配的前后端协议及支持的操作 |
| `configuration_conflict`、`profile_conflict` | 配置或明确的用户／方案／项目目标发生修改，保存被明确拒绝；保留草稿，审阅同一目标后再重试 |
| `not_installed` | 主 renderer 不存在，保存前安装选定后端 |
| `ownership_mismatch` | renderer 属于其他安装或所有者，保存前解决归属 |
| `io_error` | 文件操作失败，检查消息及回滚诊断 |
| `internal_error` | 意外后端故障，检查 stderr |

错误保留稳定的 `code` 与英文 `message`。`localization` 为 `null` 或 `{key,params,fallback}`。参数可以包含嵌套消息对象及标量值。前端校验结构，再按当前语言呈现，并保留外部程序详情。判断使用稳定的错误码和消息键。`describe` 与机器可读目录保留英文基准元数据。

见[翻译架构与贡献规则](i18n.zh-CN.md)。

桥接拒绝非法或截断响应、协议版本不匹配及非零退出，保留冲突等结构化后端错误。进程启动/拒绝错误使用 `backend_process`，超时错误使用 `backend_timeout`；宿主进程调用的超时为 30 秒。验证入口显示故障并提供预览重试；打开失败后重新打开会重读配置。

## 兼容与迁移

支持的旧显示文件只在内存规范化。读取、预览和导入审阅保留原始字节，显式保存才执行归属与修订检查、备份和原子事务。`apply` 要求 `read` 返回的完整当前草稿。旧来源注册表不产生新的命令或自动许可，旧任务缺失执行结果时保留未知。

<a id="display-storage-and-downgrade"></a>

### 显示配置存储与降级

编辑器草稿使用当前显示格式。标签存在自定义文字或颜色时，`storageDisplay` 写入 v19。三个标签字段均继承时，磁盘格式省略 `scope_label_style`。使用 `featured`、`rich` 或 `compact` 图标风格时写入 v18，其余写入 v17。图标检查涵盖全局选项和两个作用域的逐项覆盖，包括禁用实例。固定字形在这些格式中均可使用。用户默认、各 Profile 和导出中的显示对象采用相同规则。

包审核按目标包的读取范围检查用户默认配置与每个 Profile，包括未绑定项目的条目。目标无法读取 v19 时，需要清除标签覆盖并保存。目标为 v17 时，还需将新版图标风格切换为兼容选项并保存。也可通过审核恢复已有兼容备份的原始字节。降级时需匹配文件格式、后端和 Mod 资源。[版本管理](../PACKAGE_MANAGEMENT.zh-CN.md) · [CLI 版本参考](../reference/cli.zh-CN.md#协议与-schema-版本)

<a id="候选安装与恢复"></a>

### 安装与恢复

安装检查和包审阅依据实际发现的 npm prefix、Node 与 CLI 路径、版本、文件清单和登记的来源。共享检查区分已核验一致、尚未核验和记录冲突。版本相同的构建在替换前比对已有的来源证据，暂存后再核对实际的产物清单。审阅列出其他已知绑定同一 prefix 的 Claude 配置根，接入写入限于选定目录。[包审阅](../PACKAGE_MANAGEMENT.zh-CN.md#检查与审核)

接入预演列出受影响的字段和文件，包括受管技能改动、备份范围、插件操作和重启要求。提交前重新核对审阅时的依据。宿主操作失败时报告已经完成的阶段。有证据时，插件诊断分别说明产品偏好、用户在宿主内主动禁用、兼容性暂挂、注册、会话加载和实际使用。

Native 和 Runtime 的证据绑定到已核验的资源构建和后端启动方式。与该接入匹配的会话回调分别记录加载和首次使用。过期回调或来自未核验安装的回调保留原有证据。

后端提供 `install`、`uninstall`、`doctor` 诊断及显式
`recover [--config-dir PATH] [--dry-run]`。文件阶段使用版本 1 journal 和绑定哈希的
原始快照；中断待恢复状态阻止新的配置写入，渲染／runtime 观察仍可使用。恢复先核验
全部目标，再还原字节／缺失状态／模式，或保留已确认提交的阶段。推进日志前，恢复流程读取实际登记清单、缓存哈希及 argv 绑定，确认宿主操作结果。绑定中的刷新意图用于处理替换中断。独立的插件偏好记录在解除接入及重装之间保留用户在宿主内作出的明确选择。这些日志独立于显示、UI 和 runtime 协议 schema。
原有行为见 [TS-04 历史候选恢复证据](typescript-migration/ts-04/recovery.zh-CN.md)。当前恢复入口见 [CLI 参考](../reference/cli.zh-CN.md#包管理与恢复)。

强制接管时，文件事务记录原主状态栏的 `settings.json` 快照，并将接管证明与自有 `statusLine` 绑定。布局变化后，接管证明仍指向原备份。经审阅解除接入时，先核对原始证据及当前绑定，再单独还原该字段。字段被第三方改动或快照无法核验时，拒绝还原。普通解除接入和移除 npm 包各按原有范围处理。参见[安装与卸载参数](../reference/cli.zh-CN.md#安装与诊断)。

<a id="test-scheduler-contract"></a>

## 外部测试调度器契约

产品负责测试发现、分类、运行器和断言。外部调度器读取指定产品提交，编排检查依赖、分配资源并独立核验实际覆盖。贡献者可直接运行产品的 npm 命令。[源码测试发现](testing.zh-CN.md#source-test-discovery) · [开发测试格式](../reference/cli.zh-CN.md#development-test-schemas)

| 记录 | 含义 |
| --- | --- |
| 产品能力声明 | `tools/testing/scheduler-capabilities.json` 描述受支持的检查、运行器、依赖、默认参与范围、适用平台、进度和资源授权。声明可引用由产品维护的测试组、固定样本和安装版旅程。 |
| 构建清单 | `dist/typescript/test-inventory.json` 记录构建输出路径，并把发现的测试源码对应到编译文件和分组。源码与产物路径相对检出根目录，使用正斜杠。结合源码与产物路径，可对照所选提交和实际输出核对新增、移动或重命名的测试。 |
| 执行证据 | 运行器记录实际执行范围。源码检查可报告逐用例事件，官方 Native 检查报告宿主批次，安装版旅程记录针对所选候选的检查和终端证据。消费方将证据绑定到产品提交、工具链、准备清单及适用的候选和宿主。 |

声明的 `schema` 决定读取方式。`required` 和 `optional` 列出能力，`checks` 列出可选检查 ID。运行器决定所需的源码或候选准备，`after` 增加检查依赖，`platforms` 可限制适用平台。遇到尚未支持的可选扩展时，读取器可以使用已知检查。历史提交若无声明，按相应旧运行器和报告格式读取。必需能力无法识别、声明损坏或清单与执行不符时，受影响范围保持未核实，能够独立核验的检查继续执行。历史回执保留其原有覆盖范围。

使用受支持运行器的新测试可进入既有分组。新增检查可用 `focused-test` 运行器选择已登记的 `group`。在 `groups` 中用源码路径列表定义分组，由检查的 `default` 字段决定是否进入默认计划。改变运行器、授权、宿主或结果语义时，须具备对应实现后才能报告为已核验。同步维护声明及执行、核验回归。

需要自动分组时使用 `selectors`。每条规则按仓库相对目录 `under` 递归匹配测试，可以用 `prefix` 指定文件名前缀。显式成员和规则匹配结果合并去重。未纳入 Git 的生成测试可在 `generated` 中指向受 Git 跟踪的生成程序。

实时授权通过 `STATUSLINE_PRODUCT_GRANT` 或 `STATUSLINE_CI_GRANT` 传给源码及影响检查运行器。授权包含 `generation` 和 `workers`。运行器在 `workers-state.json` 中原子发布已读取的授权、已占用的 `running` 槽位和待派发的 `remaining` 文件数。提供 `work` 时，它单独记录当前阶段及正在执行、已完成的文件数。调低授权会限制新启动，已经派发的工作按原执行过程完成。[授权与进度实现](../../tools/checks/test-workers.ts)

在受监督的 Node 源码测试中，`STATUSLINE_TEST_EVENTS` 指定逐行 JSON 输出位置。记录对应编译文件，包含启动、实际用例结果和最终计数。用例 ID 的范围是单个文件的一次执行。区分实际执行的用例、跳过和套件，并对照运行器汇总。动态条件下未注册的用例超出本次证据范围。将缺失、不完整或矛盾的证据明确记录。[Node 源码运行器](../../tools/typescript/test.mjs)

产品在源码检查之外声明适用的官方窗口样本与安装版旅程。样本、定向、本机影响、源码全量和宿主检查各有覆盖范围。能力声明不授予模型调用权限。[发布流程](../RELEASING.zh-CN.md#绑定源码的-ci-证据晋级)约定证据的晋升条件。

<a id="功能契约演进"></a>

## 协议与格式演进索引

本表记录引入版本，不改变前文的当前契约；完整设计、原始源码与验收结果继续由交付记录维护。旧版本章节链接在此保留，并指向当前规则。

| 编辑器协议 | 显示 schema | 引入内容／当前契约 |
| --- | --- | --- |
| 18 | 11 | [图形指标契约](#图形指标契约) |
| 19 | 12 | [分组契约](#分组契约) |
| 20 | 12 | [自动策略与 Runtime 3](#自动策略与生命周期) |
| 21 | 13 | [费用速率](#费用速率契约) |
| 22 | 13 | [选择性导入](#选择性导入契约) |
| 23 | 14 | [组件渐变](#渐变契约) |
| 24 | 15 | [显式行对齐](#显式行对齐--composition-03) |
| 25 | 15 | [编辑器、来源与诊断正确性（v3.9.2）](history/deliveries/correctness-maintenance.zh-CN.md) |
| 26 | 16 | <a id="外观与诊断协议-26"></a>[主题、场景与文件诊断](#配置与示例解释协议) |
| 27 | 16 | <a id="任务浏览与包审核协议-27"></a>[任务浏览与包审核](#包审核执行与清理) |
| 28 | 16 | <a id="来源操作与包执行协议-28"></a>[来源维护与包执行](#数据源协议) |
| 29 | 16 | [草稿历史、结构审阅与复用](draft-history-and-reuse.zh-CN.md) |
| 30 | 17 | <a id="schema-17-与编辑器协议-30"></a>[自适应指标与连续行背景](#外观契约) |
| 31 | 17 | [十二种语言及原始验收](history/deliveries/language-expansion.zh-CN.md#final-release) |
| 32 | 17 | [跟随当前分支的 GitHub 来源](#数据源协议) |
| 33 | 17 | [共享快捷键偏好](#界面偏好与消息操作) |
| 34 | 18 | [组件图标预设与自适应装饰](#icon-presets) |
| 35 | 18 | [分编辑器快捷键覆盖](#界面偏好与消息操作) |
| 36 | 19 | [主会话标签样式](#main-session-label-contract) |
| 37 | 19 | [备份与存储审阅](#storage-review-and-restore)及生效配置目标 |

### v1.3.0 历史端口

v1.3.0 保持 JSON 协议 v1 与显示 schema。外部 curses 与 Client 使用打开时 revision 保存。Mod 与 Client 的内部端口使用 epoch、严格递增 seq、累计待确认按键及 ack；一帧合并不会丢掉先前按键，保存按顺序处理。端口快照深复制，generation 拒绝迟到 props。该端口不是新的 CLI/public API。

## 深入参考

[架构](architecture.zh-CN.md) · [原生验收](native.zh-CN.md) · [容量与恢复](native-capacity.zh-CN.md) · [测试](testing.zh-CN.md) · [扩展实现与验收](extensions.zh-CN.md)

[首次设置](../SETUP.zh-CN.md) · [完整方案](../SCHEMES.zh-CN.md) · [方案管理](../PROFILES.zh-CN.md) · [任务详情](../TASK_DETAILS.zh-CN.md)
