# Live observation contracts

**English** | [简体中文](live.zh-CN.md)

Current timing provenance, exact replay deduplication and cache compatibility are documented in [post-migration repairs](history/migration/post-migration-fixes.md).

The bundled `statusline-runtime` Mod supports verified Claude Code 2.1.289+ hosts. Native task timing and advanced live metrics both require explicit opt-in. These preferences are independent of the editor and of the visible item selection.

The active installation layout selects the collector preference file. Both `native_timing` and `live_metrics` default to false. An explicit false in the old single-switch format keeps both disabled, while true enables both. Reinstall retains saved choices. `install --native-timing` and `--no-native-timing` control timing. `--live-metrics` enables full collection, and `--no-live-metrics` keeps the legacy all-off behavior. An explicit timing switch in the same command controls timing separately. Unsupported or unknown hosts suspend the requested integration while preserving preferences. [Collector preference formats](../reference/cli.md#live-collection-preference)

## Runtime transport

`claude-statusline runtime --config-dir PATH` receives one UTF-8 JSON object and
returns one JSON response. Runtime protocol **3** evolves independently from the
configuration protocol; `observe` and `read` retain compatible v1/v2 readers. Stdout contains only `{protocol_version,result}` or
`{protocol_version,error}`; success exits 0, refused requests exit 2. Duplicate
fields, unsafe identities, nonfinite/negative numbers, unknown fields and requests
larger than 1 MiB are rejected. `observe` validates the complete batch before writes.

| Operation | Payload | Behavior |
| --- | --- | --- |
| `observe` | `{observations:[...]}` | At most 256 strict records; accepted/ignored counts and backend version. Disabled collection has no persistence effects. |
| `read` | `{session_id,prompt_id}` | Session-isolated state, current prompt, freshness and unavailability reason; no repair or persistence. `prompt_id` may be null. |

Runtime v3 also provides `source_lifecycle` for explicitly authorized automatic source refresh. It validates session/epoch/sequence, project and host identity before updating leases or scheduling; this operation requires v3 and does not change `observe`/`read` into refresh entry points. See [source scheduling](../EXTENSIONS.md#automatic-github-refresh).

Every observation includes `session_id`, `epoch`, `seq`, `observed_at_ms`, `source`,
`kind`, nullable `prompt_id`, `turn_id`, `agent_id`, `parent_agent_id`, `request_id`,
and a kind-specific `payload`. `packages/core/src/contracts/runtime.ts` owns the
wire types, and `packages/core/src/runtime/live` owns validation and pure state.
`tools/generation/resources.ts` produces matching Mod copies; frontend bindings
do not maintain a separate contract. Foundation kinds are heartbeat, invalidation, prompt,
permission snapshot and agent start/end. Only a verified change feed can claim a
live permission value. A hook snapshot is explicitly an observation, not settings
`defaultMode` or proof that the mode has remained unchanged.

With advanced live metrics enabled, the existing settings `UserPromptSubmit`
hook can record the main session's `permission_mode` as a `classic_hook`
snapshot. It updates the permission record under the existing session lock
when the native epoch and heartbeat are current. The newest snapshot wins,
and a verified live observation has priority. The snapshot expires after 15
seconds and follows the same invalidation rules as the Mod's classic snapshot.
Claude Code's managed policy determines whether the settings hook can run.

The observer preserves `turn.start.agentId` in `turn_start.agent_id` and tracks
the active turn separately for each agent. An agent turn cannot replace the
active main turn. Start, request/step, usage and completion therefore refer to
the same agent-scoped lifecycle entry; an absent agent ID retains main-turn
semantics. This producer rule does not infer completion or repair incomplete
historical observations. Restart Claude Code after updating the runtime Mod.

Pending terminal observations are reconciled by observed completion time rather
than turn start time, preserving completed agents before later main wrap-up in a
delayed batch. Delivery delay cannot establish a missing monotonic interval:
active time remains unavailable when its clock evidence is abnormal.

## Ownership and persistence

Each session has a hashed filename below `claude-statusline/state/live-observations` in the current layout or `statusline_runtime/live` in the legacy layout. An explicit `CLAUDE_STATUSLINE_RUNTIME_DIR` uses `live` under that directory. The per-session lock covers read, merge and atomic publication. A migrated installation continues to coordinate with the original lock identity. Files are private on POSIX. [File responsibilities](contracts.md#file-responsibilities)

Stores retain up to 100 sessions, 32 epochs,
32 prompts, 256 agents, 256 turns, 1,024 tools, 1,000 tasks and 2,048 requests (the
`MAX_TURNS`, `MAX_TOOLS`, `MAX_TASKS` and `MAX_REQUESTS` bounds). Each epoch retains a
4096-sequence deduplication window
and rejects older sequences below its retained floor. Sequence gaps mark incomplete
coverage. Missing or ambiguous ownership is not attached to the current prompt.

A native heartbeat bootstraps an epoch and updates every 5 seconds. It becomes
stale after 15 seconds, and backward clocks are unavailable. A newer load resets
live bindings and invalidates unfinished coverage; old epochs can retain attributed
history but cannot replace current observations. Resume/clear/end invalidate live
state. The Mod refreshes its session binding after these boundaries.

Observation hooks pass their input and results through unchanged. Prompt, turn and tool events start a background drain of the bounded queue. One write runs at a time, and an acknowledgement lets the drain continue through pending batches. A timeout or refusal retains the original sequence identities for a later event or periodic retry. Periodic queue refresh and the heartbeat are registered independently. Overflow preserves the bootstrap heartbeat. Advanced metric views read task outcomes. Native timing observations update them through the canonical task reducer under the live-before-task lock order.
The installer does not enable or redirect telemetry exporters or retain prompts,
answers or arbitrary tool arguments in this store.

## Validation

Current validation uses core runtime tests, CLI store/integration tests, `generate:check`, matching installed-package checks and official Mod validation/tests with available exact-host declarations. Use [impact checks](impact-checks.md) to select the applicable tasks; [candidate acceptance](testing.md#candidate-build-and-isolated-installation) describes `test:installed` and `test:mods`. These run in temporary configuration without model calls. Installation and a mocked heartbeat do not establish real-session loading or human interaction acceptance. The retired Python smoke tool remains historical archive material.

See [architecture](architecture.md), [testing](testing.md),
[official Mods events](https://code.claude.com/docs/en/plugins/mods/reference), and
[official telemetry](https://code.claude.com/docs/en/monitoring-usage).

## State views

Turn IDs bind main tools and agent spawns to the executing task, independently of a newly queued prompt. Native spawn results establish parent/child ownership. Unknown loop IDs remain unavailable. Task/Todo snapshots and updates are kept per prompt and reset on reload. Successful empty snapshots represent 0/0. The newest started main tool wins even if an older parallel tool finishes later.

The footer updates lifecycle evidence before reading live metrics. When the native snapshot is late, a verified current task can supply its execution phase. The tool display requires a fresh observation owned by that task. If neither source establishes a value, the item shows `—`. A heartbeat updates the session's liveness. Ownership and task activity determine which state is current. Finished tasks retain their attributed terminal state and tool results for idle display and historical reads.

## Requests

Current runtime protocol v3 retains the v1/v2 request_start/first/end, turn_usage and request_cost observations. Local request IDs include turn/agent/step, and official cost IDs deduplicate server requests independently. Typed usage requires all four nonnegative integer counters. Engine references distinguish real and synthetic stream content. Iterator next/return/throw, chunks and results are passed through unchanged; observation failure is isolated.

The TypeScript runtime retains unbound turns/requests/spawns/tools and reconciles only unique completed lifecycle intervals with explicit spawn parents. No advanced metric writes lifecycle state. Unowned workflows/forks are excluded; task token sums include verified nested agents and main wrap-up, and turn.complete totals only check coverage. Conflicting duplicates invalidate their request; missing usage is unknown, zero is real. TTFT and output-rate refer to the latest main request and reject backward/zero duration clocks. Existing api_request collector records may provide an attributed estimated-cost subtotal; unjoined coverage remains partial.

Official user_prompt telemetry links prompt.id to message.uuid explicitly; differing UUIDs and delayed cost records never use text or token-count matching. Unbound costs remain unavailable until the linked message belongs to a verified executing/completed task.

## v1.6.0 stable acceptance

See the [historical acceptance record](history/acceptance-records.md#v160-stable-acceptance) for the runtime protocol and live collection defaults of that release.

## Task timing integration

Protocol v2 introduced native reported duration, wait start/end and explicit coverage metadata, retained in v3. V1 requests remain readable but cannot establish complete execution-time coverage. Timing-only mode suppresses advanced persistence while still tracking sequence continuity. The live observation lock precedes the task lock; task writers never acquire a live lock. Retries preserve identities and remain idempotent.

A real human transcript row or an official telemetry event can establish the prompt-ID/message-UUID link. When several eligible prompt IDs were present at turn start, that turn can bind if all the recorded candidates resolve to one prompt. Print/SDK runs with no prompt identity event can still bind through a unique completed lifecycle window. Completion recorded before session exit remains completed when its batch arrives late. See [task clocks](timer.md).

`runtime read` includes `task-active-timer`; unavailable reasons include `native_timing_disabled`, `wait_coverage_missing`, `incomplete`, `stale` and `abnormal_clock`. The current host conservatively hides execution time for permission/question/MCP waiting whose exact boundaries cannot be proved.
