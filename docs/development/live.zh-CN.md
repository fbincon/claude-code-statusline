# 实时观测契约

[English](live.md) | **简体中文**

当前计时证据、精确重放去重及缓存兼容见[迁移后修复](history/migration/post-migration-fixes.zh-CN.md)。

随包 `statusline-runtime` Mod 支持已核验的 Claude Code 2.1.289+ 宿主。原生任务计时与高级实时指标均需显式启用；偏好与编辑器及显示项选择独立。

采集偏好文件的位置由当前安装布局决定。`native_timing` 和 `live_metrics` 默认均为 false。旧单开关格式的 false 表示两者关闭，true 表示两者启用。重装保留已保存的选择。`install --native-timing`／`--no-native-timing` 控制原生计时，`--live-metrics` 开启完整采集，`--no-live-metrics` 沿用全部关闭的语义。同一命令明确给出的计时选项独立控制计时。不兼容或未知宿主会暂挂所请求的接入，同时保留偏好。参见[采集偏好格式](../reference/cli.zh-CN.md#实时采集偏好)。

## 运行传输

`claude-statusline runtime --config-dir PATH` 接收一个 UTF-8 JSON 对象并返回一个 JSON
响应。运行协议 **3** 与配置协议独立演进；`observe`／`read` 保留兼容的 v1／v2 读取。stdout 仅含 `{protocol_version,result}`
或 `{protocol_version,error}`，成功退出 0，拒绝退出 2。重复字段、不安全身份、非有限／
负数、未知字段及超过 1 MiB 的请求均被拒绝。`observe` 在写入前校验整批记录。

| 操作 | 载荷 | 行为 |
| --- | --- | --- |
| `observe` | `{observations:[...]}` | 最多 256 条严格记录；返回接收／忽略计数和后端版本。关闭采集时不持久化。 |
| `read` | `{session_id,prompt_id}` | 会话隔离状态、当前 prompt、时效与不可用原因；不修复或写入文件。`prompt_id` 可为 null。 |

运行协议 v3 另提供 `source_lifecycle`，用于已明确授权的来源自动刷新；更新租约或调度前校验会话／epoch／序号、项目及宿主身份。该操作只接受 v3，不把 `observe`／`read` 变为刷新入口。参见[来源调度](../EXTENSIONS.zh-CN.md#github-自动刷新)。

每条观测包含 `session_id`、`epoch`、`seq`、`observed_at_ms`、`source`、`kind`、
可空的 `prompt_id`／`turn_id`／`agent_id`／`parent_agent_id`／`request_id`，以及按 kind
定义的 `payload`。`packages/core/src/contracts/runtime.ts` 负责线协议类型，
`packages/core/src/runtime/live` 负责校验与纯状态；`tools/generation/resources.ts`
生成匹配的 Mod 副本，前端不手工维护另一份契约。基础观测包括心跳、失效、prompt、权限快照与代理起止。
只有验证的变更来源可声明实时权限值；hook 快照表示当时的观测，不代表设置中的
`defaultMode`，也不能证明模式此后没有变化。

启用高级实时指标后，已有的 `UserPromptSubmit` 设置 hook 可将主会话的
`permission_mode` 记为 `classic_hook` 快照。原生 epoch 与心跳有效时，
快照通过现有会话锁更新权限记录。快照取最新观测，已验证的实时观测优先。
快照在 15 秒后过期，并与 Mod 的 classic 快照使用相同的失效规则。
Claude Code 的托管策略决定是否执行设置 hook。

观测器将 `turn.start.agentId` 保留为 `turn_start.agent_id`，按代理分别跟踪活跃 turn；代理回合不能替换当前主线程回合。启动、请求／step、用量及完成因此指向同一代理作用域的生命周期记录，缺少代理 ID 时仍使用主线程语义。这条生产端规则不推断完成，也不修复不完整的历史观测。更新 runtime Mod 后重新启动 Claude Code。

待处理终态观测按已观测完成时间核对，不按 turn 启动时间排序，使迟到批次中的代理完成先于之后的主线程收尾。送达延迟不能证明缺失的单调时间区间；时钟证据异常时，活跃时间继续保持不可用。

## 归属与持久化

每个会话使用哈希文件名，当前布局存于 `claude-statusline/state/live-observations`，旧布局存于 `statusline_runtime/live`。显式设置 `CLAUDE_STATUSLINE_RUNTIME_DIR` 后使用覆盖目录下的 `live`。固定会话锁保护读取、归并和原子发布，迁移后的安装继续沿用原锁身份。POSIX 文件使用私有权限。参见[文件职责](contracts.zh-CN.md#file-responsibilities)。

最多保留 100 个会话、32 个 epoch、32 个 prompt、256 个代理、256 个 turn、1,024 个工具、1,000 个任务和 2,048 个请求（依次为 `MAX_TURNS`、`MAX_TOOLS`、`MAX_TASKS`、`MAX_REQUESTS` 上限）。每个 epoch 保留 4096 个序号的去重窗口，拒绝窗口下界以前的序号。
序号缺口标记覆盖不完整；缺失或含糊归属不会自动附加给当前 prompt。

native 心跳建立 epoch，每 5 秒更新，超过 15 秒失效，时钟倒退保持不可用。新的加载
重建实时绑定并将未完成覆盖标记不完整；旧 epoch 可保留明确归属的历史，不能覆盖当前
观测。恢复、清空和结束使实时状态失效；Mod 在这些边界后重新核实会话绑定。

观测 hook 原样传递输入和结果。提示词、turn 和工具事件触发后台批量发布。同一时间只运行一次写入，收到确认后继续处理积压。超时或拒绝时保留原序号，等待后续事件或周期任务重试。周期刷新与心跳独立注册。队列溢出时保留初始化心跳。高级指标读取任务结果，原生计时观测按实时观测锁、任务锁的顺序取得锁，再经同一状态机更新任务。安装器不会启用或重定向遥测导出，也不在状态文件中保留 prompt、回复或
任意工具参数。

## 验证

当前验证使用 core 运行时测试、CLI 存储／接入测试、`generate:check`、匹配安装包检查及具有可用精确宿主声明的官方 Mod 验证／测试。按[影响检查](impact-checks.zh-CN.md)选择适用任务；[候选验收](testing.zh-CN.md#candidate-build-and-isolated-installation)说明 `test:installed` 和 `test:mods`。它们使用临时配置，不调用模型；安装成功和模拟心跳不构成真实会话加载或人工交互验收。已退役 Python 冒烟工具保留为历史归档。

另见[架构](architecture.zh-CN.md)、[测试](testing.zh-CN.md)、
[官方 Mods 事件](https://code.claude.com/docs/en/plugins/mods/reference)和
[官方遥测](https://code.claude.com/docs/en/monitoring-usage)。

## 状态视图

Turn ID 将主线程工具及代理启动绑定到执行中的任务，排队提示词保持独立归属。原生启动结果建立父子归属，未知 loop ID 保持不可用。Task/Todo 快照和更新按 prompt 保存，重载时清空。成功的空快照表示 0/0。最近开始的主线程工具优先，即使更早的并行工具稍后才结束。

状态栏先更新生命周期证据，再读取实时指标。原生快照滞后时，可显示已确认的当前任务执行阶段。工具项需要归属当前任务且仍然有效的观测。缺少可信数据的项目显示 `—`。心跳表明会话仍有响应，当前状态由归属和任务活动决定。空闲显示和历史读取可以使用已结束任务的终态及归属明确的工具结果。

## 请求

当前运行协议 v3 保留 v1／v2 的 request_start/first/end、turn_usage 和 request_cost 观测。本地请求 ID 包含 turn、agent、step；官方费用使用独立服务端请求 ID 去重。用量要求四项非负整数。宿主引用区分真实与合成流，迭代器 next/return/throw、块和结果原样传递，观测失败独立降级。

TypeScript runtime 保存未归属的 turn、请求、启动和工具；只用唯一已结束生命周期区间和明确父级启动身份核对。高级指标不写生命周期状态。无归属 workflow/fork 排除；任务 token 包含已验证嵌套代理和主线程收尾，turn.complete 总量仅核对覆盖。冲突重复令请求不可用；缺失用量未知，零值是真实观测。TTFT 和输出率对应最新主请求，拒绝倒退或零耗时时钟。已有 api_request collector 记录可提供可靠归属费用估算小计，未关联覆盖仍标为部分。

官方 user_prompt 遥测以 prompt.id 和 message.uuid 明确关联；不同 UUID 或延迟费用不通过文本／token 数匹配。只有关联消息属于已验证的执行／结束任务后，未归属费用才可显示。

## v1.6.0 正式版验收

该版本的运行协议及实时采集默认设置见[历史验收记录](history/acceptance-records.zh-CN.md#v160-正式版验收)。

## 任务计时接入

运行协议 v2 引入原生报告耗时、等待起止和明确覆盖元数据，v3 继续保留。兼容接收 v1，但 v1 不证明精确执行耗时。仅计时模式抑制高级数据持久化，仍追踪序号连续性。锁顺序为运行观测锁后任务锁；任务写入不获取运行观测锁。重试保留身份并保持幂等。

真实用户的 transcript 消息或官方遥测事件均可建立 prompt ID／消息 UUID 关联。Turn 开始时若有多个候选 ID，只有记录的候选全部指向同一提示词时才建立归属。未发出提示词身份事件的 print／SDK 会话仍可通过唯一的已完成任务区间确认归属。发生于会话退出之前的原生完成在批次迟到时仍记为完成。详见[任务时钟](timer.zh-CN.md)。

`runtime read` 包含 `task-active-timer`；不可用原因包括 `native_timing_disabled`、`wait_coverage_missing`、`incomplete`、`stale`、`abnormal_clock`。当前宿主不能核验权限／问题／MCP 等待的准确起止时，保守隐藏执行耗时。
