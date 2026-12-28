# 显示项与指标定义

[English](DISPLAY_ITEMS.md) | **简体中文**

目录包含 65 个主栏指标和 15 个子代理指标。下表记录默认选择和常用定义，完整 ID 可通过 `config list-items --json` 与 `config subagents list-items --json` 查看。`prompt-timer` 是 `task-timer` 的兼容别名。组合项可以与独立项同时显示。[配置显示项](USER_GUIDE.zh-CN.md#可配置显示项)

下列样例以英文输出为主，中文短语展示 `statusline-language=zh-CN` 的本地化效果。反引号中的样例表示示意显示值；定义／来源和不可用行为列解释含义与前提，说明文字不代表原样输出。`statusline-language=zh-CN` 翻译内置短语和已知值，不改变指标定义、ID、原始观测、数字或技术单位。用户文字和未知值保留原文。见[状态栏语言](USER_GUIDE.zh-CN.md#状态栏语言)。

## 文档导航

- [主栏、会话和子 Agent 的作用域](#主栏会话和子-agent-的作用域)
- [可用性与新鲜度](#可用性与新鲜度)
- [主栏显示项](#主栏显示项)
  - [默认主栏条目](#默认主栏条目)
  - [常用可选主栏条目](#常用可选主栏条目)
  - [模型、上下文与额度条目](#模型上下文与额度条目)
  - [上下文比例和完整容量](#context-percentages-and-capacity)
  - [会话用量条目](#会话用量条目)
  - [会话身份、仓库与 Git 条目](#会话身份仓库与-git-条目)
  - [实时执行状态条目](#实时执行状态条目)
  - [请求指标](#请求指标)
- [子 Agent 显示项](#子-agent-显示项)
- [布局组件](#布局组件)
- [可选外部组件](#可选外部组件)
- [Git 标记](#git-标记)
- [已提交分支比较](#已提交分支比较)
- [Token 含义](#token-含义)
- [额度、重置与缓存](#额度重置与缓存)
- [任务时钟与标记](#任务时钟与标记)
- [会话费用速率](#会话费用速率)
- [实时状态项](#实时状态项)
- [请求覆盖与 SDK 回退](#请求覆盖与-sdk-回退)
- [配置与降级](#配置与降级)
- [定义与历史参考](#定义与历史参考)

<a id="display-scopes"></a>

## 主栏、会话和子 Agent 的作用域

默认子代理行示例。

```text
⏱ 1m 18s · Explore · sonnet-5/high · Context 58% left · searching auth flow
```

| 作用域 | 数据含义 |
| --- | --- |
| 主栏 | 全局底栏显示主会话。与子代理行同时出现时，可用 `Main/Session` 或「主会话」等标签标识主栏。 |
| 会话用量 | 主栏 `tokens` 为当前会话累计 API 用量，包含可发现的主和子代理 transcript。 |
| 单个子代理 | 该行的宿主字段来自 `tasks[]` 中对应的任务。`tokens` 取该任务的 `tokenCount`，表示当前上下文占用。 |

查看子代理 transcript 时，宿主 payload 缺少 `focused_agent` 和 `viewing_task_id`。渲染使用已提供的会话与任务身份。各字段和默认状态见[子代理显示项](#子-agent-显示项)，终态耗时见[已结束代理](#分支基准与已结束代理)。

使用 `scope-labels=when-subagents` 时，当前会话至少观测到一个活动子代理才会显示主标签。后台子代理跨轮运行时可继续保留标签。最后一个结束后，下次刷新主状态栏时隐藏标签。关闭原生计时和实时指标后，仍可通过生命周期事件判断活动状态。

本工具接管自定义子代理行且行数上限为零时，条件标签也会隐藏。关闭自定义子代理行后，Claude Code 可能恢复显示默认行。宿主控制刷新时机和各行的折叠。可选择 `always` 忽略子代理活动状态，或用 `off` 隐藏标签。标签仍需主栏有正文和足够空间。[主会话标签外观](APPEARANCE.zh-CN.md#main-session-label)

<a id="时钟可用性与作用域"></a>

## 可用性与新鲜度

- 缺失或格式错误的值视为不可用，不伪装成零；已观测的零费用、零耗时和零行数照常显示。
  各数值项使用自己的范围校验：新 token 数需为非负整数，窗口容量需大于零。

- 文本按各显示项的渲染契约处理。新项和固定样例预览沿用现有配色、分隔符、作用域标签及宽度处理。

已观测零值、缺失、部分覆盖、过期和错误是不同状态，不能相互替代。具体标记及采集要求见各类指标说明。

## 主栏显示项

### 默认主栏条目

默认按下表顺序启用。额度项可显示已用或剩余百分比，默认显示剩余。可用窗口取决于宿主、账号和当次输入。`spend-limit`、`prompt-cache`、`cache-state`、`cache-expires`、`cache-misses` 和 `api-requests` 需要 Claude Code 2.1.251+。`cache-miss-reason` 需要 2.1.260+。

| ID | 显示内容 | 数据不可用时的行为 |
| --- | --- | --- |
| `model-with-effort` | 当前模型 ID（缺失时使用 display name）；存在 effort 时追加 effort level | 没有模型字段时省略 |
| `current-dir` | Claude Code 当前实时工作目录 | 没有目录字段时省略 |
| `git` | `Git ` 前缀 + 分支、上游差异和工作树变更，如原生 Linux/macOS 的 `Git main ↑1● 2` 或 Windows/WSL 的 `Git main ↑1●2` | 非 Git 目录时省略；Git 查询异常时显示 `Git!` |
| `context-remaining` | 根据 `context_window.remaining_percentage` 显示 `Context N% left` | 缺少 `0–100` 范围内的有效比例时省略 |
| `context-window-size` | 模型的完整上下文容量，例如 `1M window` | Claude Code 未提供窗口大小时省略 |
| `five-hour-limit` | 5 小时额度的已用或剩余百分比 | 未提供该窗口时省略 |
| `weekly-limit` | 7 天额度的已用或剩余百分比，显示为 `weekly` | 未提供该窗口时省略 |
| `spend-limit` | 网关消费限额的已用或剩余百分比 | 未提供该窗口时省略 |
| `tokens` | 当前会话累计的 `hit · miss · out` | 没有 session/transcript 信息时省略 |
| `task-timer` | 最近一次人类任务的总耗时与结果，包含排队、用户等待、所属 Agent 与收尾 | 尚无可识别任务时省略 |

### 常用可选主栏条目

以下条目默认未选中。主栏 `context-used` 与 `context-remaining` 可分别选择，相邻的上下文条目按配置顺序用内部圆点连接。费用项显示 Claude Code 的会话估算，可能与服务商账单不同。`/clear` 开启新会话时重新累计。[宿主费用字段](https://code.claude.com/docs/en/statusline#available-data)

| ID | 显示内容 | 数据不可用时的行为 |
| --- | --- | --- |
| `version` | Claude Code 版本，例如 `v2.1.258` | 未提供版本时省略 |
| `session` | 优先使用 `session_name`，否则使用 `session_id` 前八个字符 | 两者均不可用时省略 |
| `cost` | 会话金额、运行时间和增删行，例如 `Total $0.12 · 12m 30s · +156/-23` | `cost.total_cost_usd` 缺失或无效时省略整项。已观测的零金额显示为零。时长为正或增删行至少一项非零时显示对应部分。 |
| `prompt-cache` | 主对话缓存命中率及写入量，需 Claude Code 2.1.251+ | 命中率须在 0–1 之间，写入量非零时才显示。两者均无可用显示值时省略。 |
| `fast-mode` | fast mode 开启时显示 `fast` | 未开启时省略 |
| `agent` | `--agent` 会话的 agent 名称，例如 `Agent orchestrator` | 没有 agent 字段时省略 |
| `vim-mode` | vim mode 开启时的当前模式，例如 `vim NORMAL` | 没有 vim 字段时省略 |
| `thinking` | 扩展思考启用时显示 `thinking` | 未启用时省略 |
| `pr` | 宿主 `pr.number` 和可选的 `pr.review_state`。GitLab 合并请求显示为 `MR !1234` | 没有有效编号时省略 |
| `repo` | 宿主的 `workspace.repo.owner` 和 `workspace.repo.name`，如 `Repo acme/widget` | 缺少任一字段时省略 |

| ID | 显示内容 | 数据来源 | 数据不可用时的行为 |
| --- | --- | --- | --- |
| `context-used` | `Context N% used`，使用 `round()` 取整 | Claude 官方 statusline payload 的 `context_window.used_percentage` | 字段缺失、bool、非数字、非有限数或超出闭区间 `0–100` 时省略 |
| `project-name` | `Project NAME` | Claude 启动目录 `workspace.project_dir` 按当前平台路径语义取得的末级目录名；只处理字符串，不访问文件系统 | 字段无效、为空、清理后为空或表示根目录时省略；不回退到 `workspace.repo.name` 或 `current-dir` |
| `hostname` | `Host NAME` | 本机 Node 的 `os.hostname()`；由本机运行时提供 | 本机名称查询失败，或清理换行、控制字符和 ANSI 注入后为空时省略；不执行外部命令、不访问网络 |

<a id="独立指标与实时主栏条目"></a>

其余可选主栏条目按目录中的相关分组归类。每行注明来源；下方章节解释计时、Token、额度、Git、实时状态和请求行为。

### 模型、上下文与额度条目

模型标识、上下文用量与剩余额度。重置窗口和缓存观测见[额度、重置与缓存](#额度重置与缓存)。

| ID | 示例 | 定义与来源 |
| --- | --- | --- |
| `model` | `claude-opus` | 优先使用 `model.id`，缺失时使用 `model.display_name`。 |
| `effort` | `high` | 取支持该设置的模型提供的会话推理强度 `effort.level`。技能、子代理和单独某轮请求的推理强度可能不同。 |
| `context-tokens` | `Context 54K / 200K` | 显示当前输入令牌数（含缓存读写）和模型的完整上下文容量。 |
| `five-hour-reset` | `5h reset 2h 13m` | 按 `rate_limits.five_hour.resets_at` 倒计时。 |
| `weekly-reset` | `weekly reset 6d 2h` | 按 `rate_limits.seven_day.resets_at` 倒计时。 |
| `spend-amount` | `Spend $31.50 / $350.00` | 网关可选估算金额 `used_usd`／`limit_usd`，两者均须可用。 |
| `spend-period` | `Spend monthly` | 网关可选 `period`：daily、weekly 或 monthly。 |

<a id="context-percentages-and-capacity"></a>

### 上下文比例和完整容量

本地会话使用 Claude Code 2.1.336 或更新版本时，开启自动压缩后，宿主按自动压缩窗口计算主栏百分比，与 `/context` 口径一致。旧版本或关闭自动压缩的会话按模型完整窗口计算。例如模型容量为 200K，自动压缩窗口为 100K，当前输入为 50K 时，可同时显示 `Context 50K / 200K`、`Context 50% used` 和 `Context 50% left`。关闭自动压缩后，同样的输入对应已用 25%、剩余 75%。[Claude Code 上下文字段](https://code.claude.com/docs/en/statusline#context-window-fields)

数字与短条分别使用宿主提供的已用或剩余比例。可见性和告警阈值使用未取整的已用比例。已用字段缺失或无效时，可从有效的剩余比例推得阈值所需数据。缺少有效比例的显示项仍省略数字和短条。

`context-tokens` 相加 `current_usage` 中的三类输入令牌，排除输出，并显示 `context_window_size` 作为容量。宿主省略整个 `current_usage` 字段时，读取 `total_input_tokens`。压缩后的显式 `null` 或全零分项表示当前用量不可用，等待下一次 API 响应。[图形指标](APPEARANCE.zh-CN.md#图形指标)

### 会话用量条目

会话执行时间、官方费用字段、缓存计数和累计 Token 计数。见[任务时钟与标记](#任务时钟与标记)、[Token 含义](#token-含义)、[会话费用速率](#会话费用速率)和[额度、重置与缓存](#额度重置与缓存)。

| ID | 示例 | 定义与来源 |
| --- | --- | --- |
| `task-active-timer` | `Active 1m 30s` | 可选执行耗时；原生用户等待覆盖不完整时隐藏。 |
| `session-cost-rate` | `费用速率 ~$0.58/会话小时`（zh-CN） | 官方费用与所选会话／API 时长推导的每小时估算速率，详见下文。 |
| `session-cost` | `Cost $0.12` | 宿主 `cost.total_cost_usd` 提供的会话费用估算。 |
| `session-duration` | `Session 12m 30s` | 官方会话累计运行时间 `cost.total_duration_ms`。 |
| `api-duration` | `API 1m 15s` | 官方累计 API 请求耗时 `cost.total_api_duration_ms`。 |
| `lines-changed` | `+156/-23` | `cost.total_lines_added` 与 `cost.total_lines_removed`，两者均须已观测。这是 Claude 的会话编辑统计，与 Git 文件数不同。 |
| `cache-state` | `Cache warm` | 主对话官方 `prompt_cache.warm`、`caching_observed`、`expires_at`：只有期限内显示 warm，过期为 cold，未观测缓存单独表示。 |
| `cache-expires` | `Cache TTL 4m 20s` | 仅在已观测主对话缓存仍 warm 时显示 TTL，需有效的未来 `expires_at`。 |
| `cache-misses` | `Cache miss 2` | 官方 `prompt_cache.misses`，不把压缩或清理后的 `expected_rebuilds` 当成 miss。 |
| `cache-miss-reason` | `缓存可能原因 工具变化`（zh-CN） | 默认关闭；读取 `prompt_cache.last_miss_cause.causes`，表示宿主判断的最近一次主会话缓存未命中的可能原因。需要 2.1.260+；未知原因码安全保留，详细数量和时间见[诊断](DIAGNOSTICS.zh-CN.md)。 |
| `api-requests` | `API requests 14` | 官方主对话 `prompt_cache.requests`，不包含子代理请求。 |
| `input-tokens` | `in 1.29M` | 累计已记录的普通输入＋缓存写入＋缓存读取，从现有 `tokens` 同一主／子代理会话统计读取原始整数。 |
| `output-tokens` | `out 22.4K` | 同一完整会话统计中累计已记录的输出。 |

### 会话身份、仓库与 Git 条目

会话身份、输出样式与仓库状态。见 [Git 标记](#git-标记)和[已提交分支比较](#已提交分支比较)。

| ID | 示例 | 定义与来源 |
| --- | --- | --- |
| `session-name` | `Session demo-session` | 已观测的 `session_name`，不以 ID 兜底。 |
| `session-id` | `ID demo-session` | 完整的 `session_id`。 |
| `session-id-short` | `ID demo-ses` | `session_id` 前八位；原有 `session` 仍优先名称，否则显示短 ID。 |
| `output-style` | `Style Default` | 官方 `output_style.name`。 |
| `worktree` | `工作树 feature-x`（存在 `worktree.name`）或 `Git 工作树 feature-x`（linked Git worktree） | 优先 `worktree.name`（Claude 工作树会话）；缺失时取 `workspace.git_worktree`（当前 linked Git worktree）。 |
| `git-branch` | `Git main` | 复用本地 Git 分支采集，游离 HEAD 显示 `HEAD@<hash>`。 |
| `git-changes` | `Git ~2 ?1` | 已暂存、未暂存、冲突及未跟踪文件数；确认干净时显示 `Git clean`。 |
| `git-ahead-behind` | `Git ↑1 ↓0` | 相对已配置上游的提交差距；同步时显示零，无上游时隐藏，上游已移除时显示 `[gone]`。 |
| `branch-diff` | `Diff 3 files +42/-7` | 从 `merge-base(base, HEAD)` 到 HEAD 的已提交文件数、增加行和删除行；二进制文件只计文件数。自动基准依次 origin/HEAD、本地 main、master。不 fetch；总超时 2 秒，缓存按仓库、HEAD 和基准提交隔离。 |

### 实时执行状态条目

当前主线程执行中已验证的任务与代理状态。见[实时状态项](#实时状态项)。

| ID | 示例 | 定义与来源 |
| --- | --- | --- |
| `run-state` | `State waiting agents` | 用户任务的主线程执行、排队、等待代理、收尾及终止状态；来源失效或归属不明显示 `—`。 |
| `permission-mode` | `Mode plan*` | 事件实际观测的权限模式。运行时心跳有效时，即使宿主跳过 Mod 的 classic hook，主会话的 `UserPromptSubmit` 设置 hook 也可提供模式。hook 快照附 `*`，15 秒后过期。 |
| `active-agents` | `Agents 2` | 本任务已验证的活跃代理数，包含嵌套代理并按 ID 去重；不统计后台 shell/server/workflow，归属不确定时标记已知小计 `*`。 |
| `task-progress` | `Tasks 3/5` | 成功的结构化 Task/Todo 操作维护的完成数/总数，完整快照优先；不是耗时百分比。有限覆盖附 `*`。 |
| `last-tool` | `Tool Read success` | 主线程最近开始的工具及成功、失败、拒绝或中断结果；已开始但未完成的工具显示 `started`。 |

### 请求指标

请求派生的时延、吞吐和归属提示词总量。见[请求覆盖与 SDK 回退](#请求覆盖与-sdk-回退)。

| ID | 示例 | 定义与来源 |
| --- | --- | --- |
| `ttft` | `TTFT(host) 0.420s` | 最新主线程请求，从进入 turn.step 到首个真实文本、思考或工具内容块的宿主观测时长。缺失或合成流、异常时钟保持不可用。 |
| `output-rate` | `Rate 36.5 tok/s` | 官方输出 token 除以最新主请求的完整观测耗时，包含首内容等待；不是纯生成速率。 |
| `prompt-input-tokens` | `Prompt in 48K*` | 同一用户任务去重请求的普通输入＋缓存写入＋缓存读取，包含可靠归属的嵌套代理和主线程收尾。 |
| `prompt-output-tokens` | `Prompt out 2K*` | 同一完整任务去重请求的官方输出 token；turn 总量只用于核对，不重复相加。 |
| `prompt-cost` | `Prompt cost $0.0123*` | 仅使用可靠归属的官方 api_request 费用估算。不启用或重定向遥测；缺失费用不可用，缺少请求关联的已观测小计附部分标记。 |

## 子 Agent 显示项

命令回调和 AgentRow Mod 共用组件、顺序、颜色及过滤规则。每行显示各自任务的数据，所有行使用会话目录选中的方案，也可按下文读取已启用的本地观测。[宿主兼容性](USER_GUIDE.zh-CN.md#子-agent-行不显示或发生所有权冲突)

| ID | 默认 | 内容 |
| --- | --- | --- |
| `status-elapsed` | 开 | 状态图标和用时，如 `⏱ 1m 18s`。可与 `status`、`elapsed` 同时显示。 |
| `status` | 关 | 状态图标：`…` 表示 pending、`⏱` running、`✓` completed、`✗` failed、`■` killed、`⏳` paused/waiting；未知状态为 `?` |
| `name` | 开 | 依次使用显式 `name`、格式化的 `agentType`（2.1.293+）、格式化的 `type`、本地化的“代理” |
| `model-with-effort` | 开 | 移除 `claude-` 前缀的模型 ID。显式强度显示为 `/effort`，会话回退值显示为 `/~effort`。 |
| `context-remaining` | 开 | `Context N% left`，按 `100 − 已用百分比`（先四舍五入）计算并截断到 0–100 |
| `context-used` | 关 | `Context N% used`，`tokenCount / contextWindowSize` 四舍五入为百分比 |
| `elapsed` | 关 | 从 task 的 epoch 毫秒 `startTime` 计算；未来时间按 0 秒 |
| `task` | 开 | 优先 `label`，否则 `description`；与名称重复时省略 |
| `tokens` | 关 | 当前 task 的紧凑 token 数 |
| `current-dir` | 关 | 任务的 `cwd`，按选中的目录样式显示 |
| `model` | 关 | 已解析的 `tasks.model`，沿用去除 `claude-` 前缀的子代理格式。 |
| `effort` | 关 | 配置的强度等级或数值预算。会话回退值显示为 `~effort`。 |
| `context-tokens` | 关 | `tasks.tokenCount`／`tasks.contextWindowSize`。 |
| `context-window-size` | 关 | 已解析的 `tasks.contextWindowSize`。 |

子代理百分比根据该任务自己的令牌数和窗口容量计算，与主会话的自动压缩窗口无关。

Unicode 图标模式下，`status` 和 `status-elapsed` 用 `⏸` 表示暂停，用 `⏳` 表示等待，其余状态使用上表对应的图标。Legacy 和 ASCII 模式对暂停和等待使用同一种表示。自定义图标和隐藏图标选项适用于这两个显示项。

子代理目录使用与主状态栏相同的目录样式。Mod 提供当前会话的项目根目录。启用 `project-relative` 后，位于项目根的任务显示 `.`。任务在项目根之外或旧式回调未提供项目根时，显示完整路径。目录名中的连续空格会保留。启用 OSC 8 链接时，目标仍是原始绝对目录。[目录格式](reference/cli.zh-CN.md#目录格式)

<a id="可选的会话推理强度"></a>

### 会话强度回退

子代理 `model-with-effort` 和 `effort` 的**会话强度回退**都默认为**使用会话强度**。在任一编辑器中将某个实例设为**关闭**，即可只显示该实例的显式强度。缺省 `effort_fallback` 字段的旧实例也采用新默认，包括旧版保存 `off` 时省略字段的实例。[CLI 设置](reference/cli.zh-CN.md#实例管理)

显式 `tasks.effort` 优先。Claude Code 从 2.1.214 起提供该字段，配置值可能与实际生效的强度不同。字段缺失或为空白时，渲染可使用同一会话、模型 ID 完全一致且不超过 15 秒的主栏 `effort.level` 观测。`~` 标记近期会话观测，子代理启动时的实际强度仍未知。主栏仅按事件刷新时，观测可能在两次回调间过期，此时组合项只显示模型，独立强度项省略。

### 已结束代理的时长

运行中的子代理从原始任务开始时间累加时长。任务结束后，以最近一次执行的可信结束时间冻结时长。同一任务 ID 恢复运行后可以显示更长的结束时长。如果新一轮任务已报告结束，但缺少可信结束记录，渲染器只显示状态。传统 hook 可用不同的当前用户 prompt 确认恢复运行，开始和停止事件都须标明该 prompt。关闭实时采集时仍可用结束证据。[计时契约](development/timer.zh-CN.md)

## 布局组件

两个作用域均新增 `text`（用户原文）和 `spacer`（填充剩余行宽），目录因此包含
67 种主状态栏类型和 17 种子代理类型；65／15 种指标及默认展示保持不变。
可在实例编辑器中添加，或执行 `config instance main add text --text "项目"`。
主状态栏留白需要显式分行；每个主行和子代理模板最多一个留白。

## 可选外部组件

按照[扩展指南](EXTENSIONS.zh-CN.md)在本机注册并启用数据源。新增项默认不选中。

| ID | 范围 | 含义 |
| --- | --- | --- |
| `external-value` | 主状态栏 / 子代理| 明确绑定的 JSON 或命令数据源标量，包含新鲜度与失败标记。 |
| `github-pr` | 主状态栏 | 显式刷新的 GitHub PR，与宿主 `pr` 分开。 |
| `github-ci` | 主状态栏 | GitHub 检查摘要；无检查或结果未知不表示通过。 |

<a id="git-markers"></a>

## Git 标记

`git` 条目使用以下紧凑标记：

| 标记 | 含义 |
| --- | --- |
| `↑N` | 当前分支领先 upstream N 个提交 |
| `↓N` | 当前分支落后 upstream N 个提交 |
| `[gone]` | 已配置的 upstream 不再存在 |
| `● N` / `●N` | staged 文件数；原生 Linux/macOS 使用前者，Windows/WSL 使用后者 |
| `~N` | unstaged 文件数 |
| `!N` | 冲突文件数 |
| `?N` | untracked 文件数 |
| `Git!` | 工作树状态不可用，例如 Git 命令缺失、超时、结果无法解析或采集策略拒绝 |

干净且与 upstream 同步的仓库只显示分支名。detached HEAD 显示为 `HEAD@` 加 7 位 commit ID。

同时显示 `git`、`git-branch`、`git-changes`、`git-ahead-behind` 时，它们共用工作树观测。`branch-diff` 单独查询已提交分支差异。这五项中若只启用 `git-branch`，有提交的本地分支通常只需查询分支名。处于分离头指针状态、分支尚无提交或 Git 版本不支持组合查询时，仍采集完整状态。排查策略拒绝时查看 `doctor` 的过滤器说明。[Git 采集策略](DIAGNOSTICS.zh-CN.md#git-采集策略)

<a id="分支基准与已结束代理"></a>

## 已提交分支比较

使用 `config set branch-diff-base auto` 或 `config set branch-diff-base REF`。两个编辑器都提供可留空的 Metrics 字段。ref 或 merge-base 缺失、浅克隆缺少历史以及超时时显示 `Diff —`。

已结束代理的冻结时长见[子代理时长](#已结束代理的时长)。

<a id="token-fields"></a>

## Token 含义

`tokens` 将[会话作用域](#display-scopes)内的累计 API 用量分成三项。

- `hit`：cache read input tokens。
- `miss`：普通 input tokens 与 cache creation input tokens 之和。
- `out`：output tokens。

数值使用紧凑格式，例如 `950`、`12.4K`、`1.05M`。上下文占用和限额用量由各自条目显示。

`prompt-cache` 的命中率和写入量来自宿主提供的主对话 payload。

累计输入／输出复用现有 cost-state 快照及 transcript 增量、消息 ID 去重、主与嵌套子代理作用域；先相加整数再缩写，当前上下文字段不充当累计计数器。没有有效 usage 记录时不可用；已观测的全零响应显示零。原有格式化采集接口不变，原始整数快照不增加 I/O。

输入与输出的可用性独立判断：只观测到输出时，不推定输入为零。不完整的累计快照保留另一项的已知总量，各计数器从自己的快照位置继续叠加主／子代理增量。旧会话缓存仅从可用 transcript 恢复一次可用性，不重复累计消息 ID。

## 额度、重置与缓存

### 额度与重置窗口

网关已用比例可以超过 100%。超过限额后，剩余比例显示为零。金额及周期为可选字段，要求 Claude Code 和网关同时为 2.1.284+。在 Claude Code 2.1.295 以前，`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` 可使这些字段不返回。金额由独立请求估算，可能比比例晚约五分钟更新。各项在对应数据可用时显示。窗口过期后隐藏其所属字段。[Claude 网关消费字段](https://code.claude.com/docs/en/statusline#spend-limit-fields)

- 重置时间戳为 Unix **秒**。每次刷新共用一个时钟；不足一秒的未来期限向上取整，依次使用秒、
  分钟／秒、小时／分钟、天／小时显示。过期时旧额度及倒计时同时隐藏；没有时间戳的旧比例输入仍可读取。

- 倒计时遵循现有宿主刷新间隔；`event` 只在事件触发时更新，启用显示项不会修改刷新设置。

### 缓存观测

主对话缓存统计包含请求次数和未命中数。`prompt-cache` 显示缓存读取令牌占输入的比例和写入缓存的令牌数。`cache-misses` 统计宿主诊断的未命中请求，`tokens` 中的 `miss` 则统计会话范围内的输入令牌数。缓存是否仍热反映观测到的过期时间，下一次请求是否命中由服务端决定。宿主从 2.1.260 起可提供详细未命中原因。Claude Code 2.1.347 修复了调用顾问后误报未命中的问题。[缓存字段](https://code.claude.com/docs/en/statusline#prompt-cache-fields) · [Claude Code 2.1.347](https://code.claude.com/docs/en/changelog#2-1-347)

<a id="timer-definitions"></a>

## 任务时钟与标记

`task-timer` 默认启用，显示最近一次人类任务的总耗时和结果。下表列出可能的状态标记。

| 标记 | 含义 |
| --- | --- |
| `⏱` | 任务正在运行，时间持续增长 |
| `✓` | 任务已可靠确认完成 |
| `■` | 任务被中断或会话结束 |
| `✗` | Claude Code 报告执行失败 |
| `? <elapsed>+` | Stop 候选尚未确认，或历史结束证据不完整；显示已知耗时下界 |

下例包含所属代理运行和主 Agent 收尾两个阶段。

```text
⏱ 4m 12s
⏳ 2 agents · 4m 12s
⏳ main wrap-up · 4m 12s
? 4m 35s+
✓ 4m 35s
```

`task-timer` 从最早可信用户提交开始，包含排队、用户等待、所属代理、必要报告和主 Agent 收尾。传统 `Stop` 是结束候选，可信继续活动取消候选并沿用原时钟。完成需要可归属的原生完成或已核验的 transcript／进程 idle 结束证据，以及代理、报告和收尾均已处理；超时或心跳过期不会推定完成。后台 shell、server、monitor、workflow 和 agent-team 账本不阻塞完成。

可靠失败或用户中断冻结已接受的终态值，重复 hook 和后续刷新不延长结果。原生单轮耗时独立保存，不校准任务时钟；无可靠归属的事件不会关联到更新的任务。配置命令和导入仍接受 `prompt-timer` 别名，保存后的配置使用 `task-timer`。

| 时间指标 | 含义与来源 |
| --- | --- |
| 任务总耗时 | `task-timer`：最早可信提交至已确认完成、失败或中断，包含排队、等待、代理及收尾 |
| 任务执行耗时 | `task-active-timer` 累计开始执行后的耗时，排除已核实的用户等待，并行工作只累计一次。 |
| 原生单轮耗时 | transcript 的 `turn_duration.durationMs` 或所属原生完成报告；独立记录，不能替代任务总耗时 |
| 会话运行时间 | `cost.total_duration_ms`；CLI 会话累计运行时间，不包含两次运行／恢复之间的间隔 |
| API 等待时间 | `cost.total_api_duration_ms`；累计等待 API 响应的时间，由独立 `api-duration` 项显示 |

`task-active-timer` 默认未选中，需要 Claude Code 2.1.289+ 和显式启用的原生计时。新安装默认关闭原生计时，重装保留已有偏好，高级实时指标独立设置。启用步骤见[使用指南](USER_GUIDE.zh-CN.md#任务总耗时与执行耗时)。

任务或等待观测不完整、等待边界未知、状态过期或时钟不可信时隐藏执行耗时。[主栏定时刷新](development/rendering.zh-CN.md#windows-main-refresh)时，如果会话记录已确认停止、原生执行时钟尚待结算，该项可短暂显示省略号（英文为 `Active …`）以保留位置，不显示估算时长。详见[计时契约](development/timer.zh-CN.md)与[官方会话和 API 字段](https://code.claude.com/docs/en/statusline)。

一秒刷新时，回调时间的微小波动可能使读数先跳一秒再重复显示。如果在 Windows 上使用 x64 Node 并复用渲染进程，某帧刚跨过整秒边界时可以显示中间那一秒。若回调确实中断较久，下次刷新仍会直接显示实际耗时。这项调整只影响运行中的画面。

后台代理报告可能具有不同宿主 prompt ID，明确所属关系使其继续属于原人类任务。本地 `/statusline-config show` 等快捷命令不启动新计时任务；隐藏 `tokens` 后仍可保留任务计时。

## 会话费用速率

`session-cost-rate` 默认不选中。在任一编辑器的详情中选择“费用速率分母”：会话时长（默认）或累计 API 时长。CLI 示例：

```bash
claude-statusline config enable session-cost-rate
claude-statusline config instance main set session-cost-rate cost-rate-basis api
```

通过新增／复制创建的实例使用实际返回的实例 ID；每个副本独立保存分母。公式为 `total_cost_usd / (duration_ms / 3600000)`，时长分别取 `cost.total_duration_ms` 或 `cost.total_api_duration_ms`。所选时长至少达到 60,000 ms 才显示。缺失、负数、非有限值、零时长或不足一分钟均隐藏速率；足够时长内已观测的零费用显示零，另一种时长无需存在。

费用 $2、会话一小时、API 十分钟，分别得到 `~$2.00/会话小时` 和 `~$12.00/API 小时`。关闭标签后，估算标记与分母仍保留在值中。API 时长为累计请求耗时，与 `task-active-timer` 独立。这是由会话字段推导的估算值，不是账单或未来消费预测，无需新增采集器、价目表或网络来源。预览使用固定样例；保存、复制、方案及便携导出均保留所选分母。

## 实时状态项

`run-state`、`permission-mode`、`active-agents`、`task-progress` 和 `last-tool` 默认不选中，采集使用独立的 `install --live-metrics` 开关，支持已验证的 Claude Code 2.1.289。缺少观测显示 `—`，真实零值显示 `0`，有限覆盖附 `*`。运行协议 `read` 返回来源、时间和具体原因。原生快照滞后时，`State` 可显示当前任务已确认的阶段。`Tool` 需要归属当前任务且仍有效的观测。会话空闲时，最近完成任务仍可显示终态和工具结果。预览使用确定性样例，不读取实时状态。参见[运行契约](development/live.zh-CN.md)。

## 请求覆盖与 SDK 回退

请求项默认不选中。无观测显示 `—`，真实零值可见，不完整任务覆盖附 `*`。带宿主 ref 的真实内容块提供 TTFT，成功请求须具有官方 stop 用量；无宿主引用的合成流不能提供计数器。只有任务结束、序列覆盖及每个 turn 总量核对都成立时才去除部分标记。

Claude Code 2.1.289 headless 路径可能缺失 prompt 身份事件。只有唯一已完成的已有生命周期区间包含主 turn 起点时才关联；重叠或未结束区间保持无归属。再通过启动身份解析嵌套 loop，不写计时状态、不匹配 prompt 文本。SDK 实时状态可能在证据到达前不可用。没有已有 collector 遥测时，prompt-cost 保持不可用；不使用模型价格或会话费用差值兜底。

## 配置与降级

使用独立指标替换主栏选择的示例：

```text
claude-statusline config set-items model effort current-dir context-tokens five-hour-reset session-cost api-duration task-timer
```

CLI 列表和 JSON `describe` 返回共享目录。最低版本描述已验证的宿主门槛，字段可用性取决于实际输入。降级前检查目标包的显示项和格式支持，并准备兼容备份。[配置文件格式](reference/cli.zh-CN.md#配置文件) · [版本兼容](USER_GUIDE.zh-CN.md#版本兼容)

## 定义与历史参考

字段定义依据 [Claude Code 官方状态栏说明](https://code.claude.com/docs/en/statusline)。
独立模型项与组合项的选择方式也参考 [Codex 官方状态栏配置](https://learn.chatgpt.com/docs/developer-commands?surface=cli#configure-footer-items-with-statusline)。

当前计时证据、转录替换、精确重放去重及旧缓存可用性见[迁移后修复](development/history/migration/post-migration-fixes.zh-CN.md)。

## 相关指南

- [配置显示项](USER_GUIDE.zh-CN.md#可配置显示项)
- [输入诊断](DIAGNOSTICS.zh-CN.md)
- [本地数据源与 GitHub 检查](EXTENSIONS.zh-CN.md)
