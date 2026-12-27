# Display items and metric definitions

**English** | [简体中文](DISPLAY_ITEMS.zh-CN.md)

The catalog contains 65 main metrics and 15 subagent metrics. The tables list defaults and common definitions. Use `config list-items --json` and `config subagents list-items --json` for all IDs. `prompt-timer` is a compatibility alias for `task-timer`. Combined and individual components can appear together. [Configure display items](USER_GUIDE.md#configurable-display-items)

Examples below primarily use English output; Chinese phrases illustrate `statusline-language=zh-CN`. Backticked samples illustrate displayed values; definition/source and unavailable-data columns explain meaning and prerequisites. Descriptive text is not literal output. `statusline-language=zh-CN` localizes built-in phrases and known values without changing metric definitions, IDs, raw observations, numbers or technical units. User text and unknown values remain intact. See [output language](USER_GUIDE.md#statusline-language).

## Contents

- [Main, session and subagent scope](#main-session-and-subagent-scope)
- [Availability and freshness](#availability-and-freshness)
- [Main items](#main-items)
  - [Default main items](#default-main-items)
  - [Common optional main items](#common-optional-main-items)
  - [Model, context and allowance items](#model-context-and-allowance-items)
  - [Context percentages and capacity](#context-percentages-and-capacity)
  - [Session usage items](#session-usage-items)
  - [Session identity and repository items](#session-identity-and-repository-items)
  - [Live execution state items](#live-execution-state-items)
  - [Request metrics](#request-metrics)
- [Subagent items](#subagent-items)
- [Composition components](#composition-components)
- [Optional external components](#optional-external-components)
- [Git markers](#git-markers)
- [Committed branch comparison](#committed-branch-comparison)
- [Token fields](#token-fields)
- [Quotas, resets and cache](#quotas-resets-and-cache)
- [Task clocks and markers](#task-clocks-and-markers)
- [Session cost rate](#session-cost-rate)
- [Live state items](#live-state-items)
- [Request coverage and SDK fallback](#request-coverage-and-sdk-fallback)
- [Configuration and downgrade](#configuration-and-downgrade)
- [Definition and history references](#definition-and-history-references)

<a id="display-scopes"></a>

## Main, session and subagent scope

A default subagent row looks like this.

```text
⏱ 1m 18s · Explore · sonnet-5/high · Context 58% left · searching auth flow
```

| Scope | Data shown |
| --- | --- |
| Main line | The global bottom line shows the main session. A label such as `Main/Session` or `主会话` can identify it when subagent rows are nearby. |
| Session usage | Main-line `tokens` reports cumulative API usage for the session, including discoverable main and subagent transcripts. |
| Individual subagent | Host fields come from the corresponding task in `tasks[]`. The row's `tokens` uses that task's `tokenCount` and describes its current context occupancy. |

When you view a subagent transcript, the host payload omits `focused_agent` and `viewing_task_id`. Rendering uses the supplied session and task identities. See [subagent items](#subagent-items) for field defaults and [ended agents](#branch-base-and-ended-agents) for frozen durations.

With `scope-labels=when-subagents`, the main label appears when the current session has an observed active subagent. Background subagents can keep the label visible across prompts. When the last one ends, the label disappears on the next main statusline refresh. This uses lifecycle events even when native timing and live metrics are off.

If this tool handles the custom subagent rows and their row limit is zero, the conditional label also stays hidden. Turning off custom subagent rows can bring back Claude Code's default rows. The host controls when it redraws and which rows it collapses. Choose `always` to show the label regardless of subagent activity, or `off` to hide it. The label still needs a main row with room for it. [Main session label appearance](APPEARANCE.md#main-session-label)

<a id="clocks-availability-and-scope"></a>

## Availability and freshness

- Missing or malformed values are unavailable, not zero. Observed zero cost,
  duration or line counts render explicitly. Numeric items apply their own range
  validation: new token counts require nonnegative integers and window capacities
  must be positive.

- Text follows each item's rendering contract. Existing palettes, separators,
  scope labels and width handling apply to the new items and deterministic previews.

Observed zero, missing data, partial coverage, stale data and errors are distinct states. Per-metric sections explain their markers and collection requirements.

## Main items

### Default main items

Enabled in the order shown. Quota items can show used or remaining percentages. Remaining is the default. Available windows depend on the host, account and current payload. `spend-limit`, `prompt-cache`, `cache-state`, `cache-expires`, `cache-misses` and `api-requests` require Claude Code 2.1.251+. `cache-miss-reason` requires 2.1.260+.

| ID | Display | Behavior when data is unavailable |
| --- | --- | --- |
| `model-with-effort` | Current model ID, falling back to display name; appends effort level when present | Omitted without model fields |
| `current-dir` | Claude Code's current working directory | Omitted without a directory field |
| `git` | `Git ` plus branch, upstream differences, and working-tree changes, such as `Git main ↑1● 2` on native Linux/macOS or `Git main ↑1●2` on Windows/WSL | Omitted outside Git repositories; displays `Git!` on query errors |
| `context-remaining` | `Context N% left` from `context_window.remaining_percentage` | Omitted without a valid percentage in `0–100` |
| `context-window-size` | Full model capacity, such as `1M window` | Omitted when Claude Code provides no window size |
| `five-hour-limit` | Used or remaining percentage of the 5-hour quota | Omitted without this window |
| `weekly-limit` | Used or remaining percentage of the 7-day quota, labeled `weekly` | Omitted without this window |
| `spend-limit` | Used or remaining percentage of the gateway spend limit | Omitted without this window |
| `tokens` | Cumulative session `hit · miss · out` | Omitted without session/transcript information |
| `task-timer` | Elapsed time and outcome of the latest human task, including queueing, user waits, owned agents and wrap-up | Omitted until a task can be identified |

### Common optional main items

These items are optional. Select `context-used` and `context-remaining` independently. Adjacent context items follow the configured order and use internal dots. Cost items display Claude Code's session estimate, which may differ from the provider's bill. A new session started with `/clear` starts a new cost total. [Host cost fields](https://code.claude.com/docs/en/statusline#available-data)

| ID | Display | Behavior when data is unavailable |
| --- | --- | --- |
| `version` | Claude Code version, such as `v2.1.258` | Omitted without a version |
| `session` | Session name or the first eight characters of `session_id` | Omitted when both values are unavailable |
| `cost` | Session cost, runtime and line changes, for example `Total $0.12 · 12m 30s · +156/-23` | Omitted unless `cost.total_cost_usd` is finite. An observed zero amount displays as zero. The duration appears when positive and the line counts appear when at least one is nonzero. |
| `prompt-cache` | Main-conversation cache hit ratio and written tokens. Requires Claude Code 2.1.251+. | The ratio must be in 0–1 and the write count is shown when nonzero. The item is omitted when neither value can be shown. |
| `fast-mode` | `fast` when fast mode is enabled | Omitted when disabled |
| `agent` | Agent name in a `--agent` session, such as `Agent orchestrator` | Omitted without the agent field |
| `vim-mode` | Current mode when vim mode is enabled, such as `vim NORMAL` | Omitted without the vim field |
| `thinking` | `thinking` when extended thinking is enabled | Omitted when disabled |
| `pr` | Host `pr.number` and optional `pr.review_state`. A GitLab merge request appears as `MR !1234`. | Omitted without a valid number |
| `repo` | Host `workspace.repo.owner` and `workspace.repo.name`, for example `Repo acme/widget` | Omitted when either field is missing |

| ID | Display | Source | Behavior when data is unavailable |
| --- | --- | --- | --- |
| `context-used` | `Context N% used`, rounded with `round()` | `context_window.used_percentage` in Claude's official status-line payload | Omitted for missing, boolean, nonnumeric, nonfinite, or out-of-range values outside `0–100` |
| `project-name` | `Project NAME` | Final directory component of Claude's launch directory `workspace.project_dir`, using platform path semantics; string processing only, without filesystem access | Omitted for invalid, empty, sanitized-empty, or root-directory values; no fallback to `workspace.repo.name` or `current-dir` |
| `hostname` | `Host NAME` | Local Node `os.hostname()`; provided by the local runtime | Omitted if the local hostname lookup fails or returns an empty result after removing newlines, control characters, and ANSI injection; no external commands or network access |

<a id="independent-and-live-main-items"></a>

The remaining optional main items are grouped by catalog family. Each row identifies its source; the sections below explain timing, token, quota, Git, live-state and request behavior.

### Model, context and allowance items

Model identity, context usage and remaining allowances. Reset windows and cache observations are detailed in [quotas, resets and cache](#quotas-resets-and-cache).

| ID | Example | Definition and source |
| --- | --- | --- |
| `model` | `claude-opus` | `model.id`, falling back to `model.display_name`. |
| `effort` | `high` | Session-level reasoning effort from `effort.level`. Claude Code supplies it for supported models. Skills, subagents and individual turns can use a different level. |
| `context-tokens` | `Context 54K / 200K` | Current input tokens, including cache reads and writes, shown alongside the model's full context capacity. |
| `five-hour-reset` | `5h reset 2h 13m` | Countdown from `rate_limits.five_hour.resets_at`. |
| `weekly-reset` | `weekly reset 6d 2h` | Countdown from `rate_limits.seven_day.resets_at`. |
| `spend-amount` | `Spend $31.50 / $350.00` | Optional estimated gateway `used_usd` / `limit_usd`; both must be available. |
| `spend-period` | `Spend monthly` | Optional gateway `period`: daily, weekly or monthly. |

<a id="context-percentages-and-capacity"></a>

### Context percentages and capacity

In local sessions with Claude Code 2.1.336 or later, the host bases its main statusline percentages on the auto-compact window when automatic compaction is on, like `/context`. Older host versions and sessions with automatic compaction off use the model's full window. A model with a 200K window and a 100K auto-compact window can show `Context 50K / 200K`, `Context 50% used` and `Context 50% left` together. With compaction off, the same input would show 25% used and 75% left. [Claude Code context fields](https://code.claude.com/docs/en/statusline#context-window-fields)

Numbers and bars use the host's two percentage fields separately. For visibility and warning thresholds, the renderer uses the unrounded used percentage. If that field is missing or invalid, a valid remaining percentage can supply the used value for threshold decisions. A missing or invalid percentage still has no number or bar of its own.

`context-tokens` sums the three input counts in `current_usage`, excluding output, and shows `context_window_size` as the capacity. If the host omits `current_usage`, the item reads `total_input_tokens`. An explicit `null` or an all-zero breakdown after compaction means usage is unavailable until an API response. [Graphical indicators](APPEARANCE.md#graphical-indicators)

### Session usage items

Session execution time, official cost fields, cache counters and cumulative token counters. See [task clocks and markers](#task-clocks-and-markers), [token fields](#token-fields), [session cost rate](#session-cost-rate) and [quotas, resets and cache](#quotas-resets-and-cache).

| ID | Example | Definition and source |
| --- | --- | --- |
| `task-active-timer` | `Active 1m 30s` | Optional execution time; hidden when native user-wait coverage is incomplete. |
| `session-cost-rate` | `Rate ~$0.58/h (session)` | Derived hourly estimate from official cost and selected session/API time; details below. |
| `session-cost` | `Cost $0.12` | Estimated session cost from the host's `cost.total_cost_usd`. |
| `session-duration` | `Session 12m 30s` | Official `cost.total_duration_ms`, the cumulative session runtime. |
| `api-duration` | `API 1m 15s` | Official `cost.total_api_duration_ms`, the cumulative API request duration. |
| `lines-changed` | `+156/-23` | `cost.total_lines_added` and `cost.total_lines_removed`; both must be observed. This is Claude's session edit accounting, not Git file counts. |
| `cache-state` | `Cache warm` | Official main-conversation `prompt_cache.warm`, `caching_observed` and `expires_at`: warm only before expiry; cold after expiry; unobserved caching is distinct. |
| `cache-expires` | `Cache TTL 4m 20s` | Remaining TTL only while the observed main cache is warm. Requires a valid future `expires_at`. |
| `cache-misses` | `Cache miss 2` | Official `prompt_cache.misses`, excluding `expected_rebuilds` after compaction or clearing. |
| `cache-miss-reason` | `Cache cause? tools changed` | Off by default. Host-reported likely causes of the latest main-conversation miss, from `prompt_cache.last_miss_cause.causes`; requires 2.1.260+. Unknown codes remain readable. Counts and timing are in [diagnosis](DIAGNOSTICS.md). |
| `api-requests` | `API requests 14` | Official main-conversation `prompt_cache.requests`; excludes subagent calls. |
| `input-tokens` | `in 1.29M` | Recorded cumulative uncached input + cache writes + cache reads, using raw integers from the same main/subagent session statistics as `tokens`. |
| `output-tokens` | `out 22.4K` | Recorded cumulative output from the same all-session statistics. |

### Session identity and repository items

Session identity, output style and repository state. See [Git markers](#git-markers) and [committed branch comparison](#committed-branch-comparison).

| ID | Example | Definition and source |
| --- | --- | --- |
| `session-name` | `Session demo-session` | Observed `session_name`, without an ID fallback. |
| `session-id` | `ID demo-session` | Full observed `session_id`. |
| `session-id-short` | `ID demo-ses` | First eight characters of `session_id`. Existing `session` still prefers the name, otherwise the short ID. |
| `output-style` | `Style Default` | Official `output_style.name`. |
| `worktree` | `Worktree feature-x` or `Git worktree feature-x` | Prefers `worktree.name` for Claude worktree sessions, displayed as `Worktree feature-x`; otherwise `workspace.git_worktree` identifies the current linked Git worktree and displays `Git worktree feature-x`. |
| `git-branch` | `Git main` | Existing local Git branch collection, including `HEAD@<hash>` while detached. |
| `git-changes` | `Git ~2 ?1` | Staged, unstaged, conflicted and untracked file counts; a known clean worktree shows `Git clean`. |
| `git-ahead-behind` | `Git ↑1 ↓0` | Difference from configured upstream; synchronized upstream shows zeros, missing upstream hides the item and removed upstream shows `[gone]`. |
| `branch-diff` | `Diff 3 files +42/-7` | Committed files/additions/deletions from `merge-base(base, HEAD)` to HEAD; binary files only increment files. Auto base: origin/HEAD, local main, then master. No fetch; 2-second total timeout and cache by repository/HEAD/base commit. |

### Live execution state items

Verified task and agent state for the current main execution. See [live state items](#live-state-items).

| ID | Example | Definition and source |
| --- | --- | --- |
| `run-state` | `State waiting agents` | Verified main execution, queued, agent wait, wrap-up and terminal state of the user task. Reliable lifecycle evidence wins; expired or ambiguous sources render `—`. |
| `permission-mode` | `Mode plan*` | Actual event mode. With a fresh runtime heartbeat, the main session's `UserPromptSubmit` hook can supply the mode even when the host skips the Mod's classic hook. A hook snapshot carries `*` and expires after 15 seconds. |
| `active-agents` | `Agents 2` | Verified active agents owned by this task, nested agents included and IDs deduplicated. Excludes background shells/servers/workflows. Uncertain ownership marks the known subtotal `*`. |
| `task-progress` | `Tasks 3/5` | Completed/total entries from successful structured Task/Todo operations; complete snapshots win. This is not elapsed-task percentage. Partial coverage is marked `*`. |
| `last-tool` | `Tool Read success` | Most recently started main-thread tool and its observed success, error, denial or interruption. A started-but-unfinished tool renders `started`. |

### Request metrics

Request-derived latency, throughput and attributed prompt totals. See [request coverage and SDK fallback](#request-coverage-and-sdk-fallback).

| ID | Example | Definition and source |
| --- | --- | --- |
| `ttft` | `TTFT(host) 0.420s` | Latest main request: host observation from entry into turn.step to the first real text/thinking/tool block. Missing or synthetic streams and invalid clocks remain unavailable. |
| `output-rate` | `Rate 36.5 tok/s` | Official output tokens / complete observed latest main request duration, including first-content wait. This is not a generation-only rate. |
| `prompt-input-tokens` | `Prompt in 48K*` | Raw uncached input + cache creation + cache read from deduplicated requests owned by the human task, including verified nested agents and main wrap-up. |
| `prompt-output-tokens` | `Prompt out 2K*` | Deduplicated official output tokens of that same task. Turn totals are reconciliation evidence, not additional requests. |
| `prompt-cost` | `Prompt cost $0.0123*` | Attributed official api_request estimates only. Exporters are never enabled or redirected. Missing cost is unavailable; an unjoined official subtotal is marked partial. |

## Subagent items

The command callback and the AgentRow Mod use the same components, order, colors and filters. Each row draws from its own task. All rows use the Profile selected by the session directory and the optional local observations described below. [Host compatibility](USER_GUIDE.md#subagent-rows-are-missing-or-ownership-conflicts-occur)

| ID | Default | Content |
| --- | --- | --- |
| `status-elapsed` | On | Status icon plus duration, such as `⏱ 1m 18s`. It can appear alongside `status` and `elapsed`. |
| `status` | Off | Status icon: `…` pending, `⏱` running, `✓` completed, `✗` failed, `■` killed, `⏳` paused/waiting; unknown status uses `?` |
| `name` | On | Explicit `name`, then formatted `agentType` (2.1.293+), formatted `type`, and finally the localized `Agent` label |
| `model-with-effort` | On | Model ID without the `claude-` prefix, followed by `/effort` for a configured value or `/~effort` for session fallback. |
| `context-remaining` | On | `Context N% left`, calculated as 100 minus the rounded used percentage and clamped to 0–100 |
| `context-used` | Off | `Context N% used`, from `tokenCount / contextWindowSize` rounded to a percentage |
| `elapsed` | Off | Duration from the task's epoch-millisecond `startTime`; future timestamps count as 0 seconds |
| `task` | On | `label`, otherwise `description`; omitted when identical to the name |
| `tokens` | Off | Compact token count for the current task |
| `current-dir` | Off | Task `cwd`, formatted with the selected directory style |
| `model` | Off | Resolved `tasks.model`, using the existing agent format without the `claude-` prefix. |
| `effort` | Off | Configured effort level or numeric budget, with `~effort` for session fallback. |
| `context-tokens` | Off | `tasks.tokenCount` versus `tasks.contextWindowSize`. |
| `context-window-size` | Off | Resolved `tasks.contextWindowSize`. |

The subagent percentage comes from that task's token count and window. Main-session automatic compaction does not change how the subagent percentage is calculated.

In Unicode icon mode, `status` and `status-elapsed` distinguish paused (`⏸`) from waiting (`⏳`) and keep the other lifecycle glyphs above. Legacy and ASCII modes use a single representation for paused and waiting. Explicit icon overrides and the setting to hide icons apply to both items.

Subagent paths use the same directory styles as the main line. The Mod supplies the session's project root. With `project-relative`, a task at that root displays `.`. A path outside the root, or a legacy callback without a project root, displays the full path. Consecutive spaces in path names remain visible. An enabled OSC 8 link points to the original absolute directory. [Directory formats](reference/cli.md#directory-formats)

<a id="optional-session-effort"></a>

### Session effort fallback

**Session effort fallback** defaults to **Use session effort** for subagent `model-with-effort` and `effort`. In either editor, set it to **off** on an instance to show only its configured effort. Existing instances with an omitted `effort_fallback` also use the new default, including instances where an older version omitted the field when saving `off`. [CLI setting](reference/cli.md#instance-management)

A configured `tasks.effort` takes priority. Claude Code added this field in 2.1.214, and a configured value can differ from the effective effort. When the field is missing or blank, the renderer can use the main status line's latest `effort.level` from the same session and exact model ID, up to 15 seconds old. The `~` identifies a recent session observation. The subagent's launch-time effort remains unknown. With event-only main refreshes, the observation can expire between callbacks, leaving the model alone and the standalone effort absent.

### Ended-agent durations

A running subagent's elapsed value grows from its original task start. An ended row freezes at the verified end of its latest execution. A resumed agent can therefore show a later duration under the same task ID. If the newer execution has no reliable ending yet and the task reports an ended state, the renderer shows the status alone. Classic hooks can verify a resumed execution when its start identifies a distinct current user prompt and its stop identifies that same prompt. End history works with live collection disabled. [Timer evidence](development/timer.md)

## Composition components

Both scopes also offer `text` (literal user text) and `spacer` (remaining row width).
These two composition types bring the catalog to 67 main and 17 subagent types;
the 65 main and 15 subagent observation types and existing defaults are retained.
Add them with the instance controls or `config instance main add text --text "Project"`.
Main spacers require explicit rows; each main row and subagent template accepts one spacer.

## Optional external components

Register and enable sources locally using the [extensions guide](EXTENSIONS.md). None is selected by default.

| ID | Scope | Meaning |
| --- | --- | --- |
| `external-value` | Main / subagent | Scalar from an explicitly bound JSON or command source, with freshness and failure markers. |
| `github-pr` | Main | Explicitly refreshed GitHub PR; separate from host `pr`. |
| `github-ci` | Main | GitHub check summary; no checks or unknown results do not mean success. |

## Git markers

The `git` item uses these compact markers:

| Marker | Meaning |
| --- | --- |
| `↑N` | Current branch is N commits ahead of upstream |
| `↓N` | Current branch is N commits behind upstream |
| `[gone]` | Configured upstream no longer exists |
| `● N` / `●N` | Staged file count; native Linux/macOS use the former, Windows/WSL the latter |
| `~N` | Unstaged file count |
| `!N` | Conflicted file count |
| `?N` | Untracked file count |
| `Git!` | Worktree status unavailable, for example when Git is missing, times out, returns unparseable output or is blocked by collection policy |

A clean repository synchronized with upstream shows only its branch name. Detached HEAD appears as `HEAD@` followed by a 7-character commit ID.

When displayed together, `git`, `git-branch`, `git-changes` and `git-ahead-behind` share a worktree observation. `branch-diff` queries committed branch differences separately. If `git-branch` is the only one of these five items enabled, a local branch with a commit usually needs only a branch lookup. A detached HEAD, an unborn branch or a Git version without the combined lookup still requires full status. Inspect `doctor` for the filter-policy result when collection is blocked. [Git collection policy](DIAGNOSTICS.md#git-collection-policy)

<a id="branch-base-and-ended-agents"></a>

## Committed branch comparison

Use `config set branch-diff-base auto` or `config set branch-diff-base REF`. Both editors expose the same nullable Metrics field. Missing refs or merge-bases, unavailable shallow history and timeouts display `Diff —`.

For frozen completed-agent times, see [ended-agent durations](#ended-agent-durations).

## Token fields

`tokens` breaks cumulative API usage in the [session scope](#display-scopes) into three counts.

- `hit`: cache read input tokens.
- `miss`: ordinary input tokens plus cache creation input tokens.
- `out`: output tokens.

Counts use compact notation, such as `950`, `12.4K`, or `1.05M`. Separate items show context occupancy and rate-limit usage.

The host payload's `prompt-cache` hit ratio and write count describe the main conversation.

Cumulative input/output use the existing cost-state snapshot plus transcript deltas, message-ID deduplication and main/nested-agent scope. They sum integers before abbreviation; current-context fields are not cumulative counters. No valid recorded usage means unavailable; an observed all-zero response shows zero. The formatted collector interface remains unchanged; raw snapshots require no additional I/O.

Input and output availability are independent: an output-only observation does not imply zero input. Partial cumulative snapshots retain the other counter's known total and apply each counter's subsequent main/subagent delta from its own snapshot. Older cached sessions recover availability once from available transcripts without recounting message IDs.

## Quotas, resets and cache

### Quota and reset windows

Gateway utilization can exceed 100%. The remaining allowance reaches zero at the limit, and the used display can show the reported overage. Optional amount and period fields require both Claude Code and gateway 2.1.284+. Before Claude Code 2.1.295, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` can suppress those fields. Amounts are estimates from a separate request and can be about five minutes behind percentage updates. Each field is displayed when its own data is available. Expired windows hide all their fields. [Claude gateway spend fields](https://code.claude.com/docs/en/statusline#spend-limit-fields)

- Reset timestamps are Unix epoch **seconds**. A refresh captures one clock for
  all countdowns. Future fractions round up to a second; displays use seconds,
  minutes/seconds, hours/minutes or days/hours. At expiry the old allowance and
  its countdown disappear. Legacy percentage payloads without timestamps remain readable.

- Countdown updates follow the host's existing refresh interval. `event` refresh
  updates on events rather than continuously; enabling an item does not change that setting.

### Cache observations

Main-conversation cache statistics include requests and misses. `prompt-cache` shows the share of input tokens read from cache and the number of tokens written to it. `cache-misses` counts requests diagnosed by the host, while the `miss` value in `tokens` counts input tokens across the session. Cache warmth describes the observed time to expiry. The server determines whether the next request hits. Hosts from 2.1.260 can provide detailed miss reasons. Claude Code 2.1.347 fixed false misses reported after an advisor call. [Prompt cache fields](https://code.claude.com/docs/en/statusline#prompt-cache-fields) · [Claude Code 2.1.347](https://code.claude.com/docs/en/changelog#2-1-347)

<a id="timer-definitions"></a>

## Task clocks and markers

`task-timer` is enabled by default and shows the latest human task’s total time and outcome. These markers describe the available states.

| Marker | Meaning |
| --- | --- |
| `⏱` | Task is running; time continues increasing |
| `✓` | Task completion is reliably confirmed |
| `■` | Task was interrupted or the session ended |
| `✗` | Claude Code reported execution failure |
| `? <elapsed>+` | A Stop candidate is unconfirmed or historical ending evidence is incomplete; shows the known elapsed lower bound |

The examples include two running phases for owned agents and main-agent wrap-up.

```text
⏱ 4m 12s
⏳ 2 agents · 4m 12s
⏳ main wrap-up · 4m 12s
? 4m 35s+
✓ 4m 35s
```

`task-timer` starts at the earliest trusted user submission and includes queueing, user waits, owned agents, required reports and main-agent wrap-up. A classic `Stop` is an ending candidate; verified continuation clears it without resetting the clock. Completion needs an attributed native ending or verified transcript/process-idle evidence, plus resolved agents, reports and wrap-up. No timeout or expired heartbeat fabricates completion. Background shell, server, monitor, workflow and agent-team ledgers do not block completion.

Reliable failures and user interruptions freeze the accepted terminal value; duplicate hooks and later refreshes do not extend it. Native single-turn duration is recorded independently and never calibrates task clocks. Events without reliable ownership do not attach to a newer task. Configuration commands and imports accept the `prompt-timer` alias, and saved configuration uses `task-timer`.

| Time metric | Meaning and source |
| --- | --- |
| Task total time | `task-timer`: earliest trusted submission to confirmed completion, failure or interruption, including queueing, waits, agents and wrap-up |
| Task execution time | `task-active-timer` accumulates time after execution starts. It excludes verified user waits and counts overlapping work once. |
| Native turn duration | Transcript `turn_duration.durationMs` or an attributed native completion report; recorded separately and cannot replace task total time |
| Session runtime | `cost.total_duration_ms`; cumulative time the CLI session runs, excluding time between runs/resumes |
| API wait time | `cost.total_api_duration_ms`; cumulative waiting for API responses, shown by the independent `api-duration` item |

`task-active-timer` starts unselected and requires Claude Code 2.1.289 or later with native timing enabled. New installations default to native timing off. Reinstalling respects saved choices, and advanced live metrics are independent. See [enabling task clocks](USER_GUIDE.md#task-total-and-execution-time).

Execution time is omitted when task or wait observations are incomplete, wait boundaries are unknown, the state is stale or the clock is untrusted. During [periodic main-line refreshes](development/rendering.md#windows-main-refresh), `Active …` can briefly hold the item's place when the transcript confirms a stop just before the native execution clock settles. It supplies no estimated duration. See the [timing contract](development/timer.md) and the [official session and API fields](https://code.claude.com/docs/en/statusline).

At a one-second interval, small variations in callback timing can produce a jump followed by a repeated value. On Windows with x64 Node, a reused renderer can show the intervening second when a frame arrives just past the boundary. Longer gaps still show the actual elapsed time on the next update. This affects only the running display.

Background-agent reports can have different host prompt IDs; explicit ownership retains the original human task. Local shortcuts such as `/statusline-config show` do not start a new timed task. Hiding `tokens` still permits task timing.

## Session cost rate

`session-cost-rate` is optional and unselected by default. Choose its **Cost rate denominator** in either editor: session time (default) or cumulative API time. The CLI uses:

```bash
claude-statusline config enable session-cost-rate
claude-statusline config instance main set session-cost-rate cost-rate-basis api
```

For an instance created with Add/Copy, substitute its returned instance ID. Each copy retains its own denominator. The formula is `total_cost_usd / (duration_ms / 3600000)`, using `cost.total_duration_ms` or `cost.total_api_duration_ms`. The chosen duration must be at least 60,000 ms. Missing, negative, nonfinite values, zero duration and shorter windows hide the rate; zero observed cost over sufficient time displays zero. Only the chosen duration is required.

For $2 over one session hour or ten API minutes, the respective estimates are `~$2.00/h (session)` and `~$12.00/h (API)`. The estimate marker and denominator remain in the value when labels are disabled. API time is cumulative request duration, independent of `task-active-timer`. This is a derived session estimate, not an invoice or prediction. It needs no additional collector, price table or network source. Preview uses fixed observations; saves, copies, profiles and portable exports retain the selected basis.

## Live state items

`run-state`, `permission-mode`, `active-agents`, `task-progress` and `last-tool` default unselected. Collection uses the independent `install --live-metrics` switch on verified Claude Code 2.1.289 hosts. Missing observations render `—`, observed zero renders `0`, and partial coverage adds `*`. Runtime `read` returns source, time and specific reasons. When native data lags, `State` can show the current task's verified phase. `Tool` needs a fresh observation owned by that task. The last completed task can still show its terminal state and tool when the session is idle. Previews use deterministic fixtures without live I/O. See [runtime contracts](development/live.md).

## Request coverage and SDK fallback

All request items default unselected. Missing observations render `—`; exact zero remains visible and incomplete task coverage adds `*`. A native ref-bearing content block supplies TTFT. Successful requests require official stop usage; synthesized chunks without engine references cannot supply counters. Running totals are partial until completion, sequence coverage and each turn reconciliation agree.

Claude Code 2.1.289 headless paths may omit prompt identity events. Only one completed existing lifecycle interval containing a main turn start can bind it; overlapping or unfinished windows remain unowned. Spawn identities then resolve nested loops, without writing timer state or matching prompt text. SDK live state may stay unavailable until this evidence arrives. Without existing collector telemetry, prompt-cost remains unavailable; no model-price or session-cost delta fallback is used.

## Configuration and downgrade

For example, replace the main selection with independent metrics:

```text
claude-statusline config set-items model effort current-dir context-tokens five-hour-reset session-cost api-duration task-timer
```

CLI listings and JSON `describe` return the shared catalog. Minimum-version metadata records verified host boundaries. Field availability also depends on the payload. Before downgrading, check the target package's item and format support and prepare a compatible backup. [Configuration formats](reference/cli.md#configuration-files) · [Version compatibility](USER_GUIDE.md#version-compatibility)

## Definition and history references

Definitions follow the [official Claude Code statusline fields](https://code.claude.com/docs/en/statusline).
Independent and compound model selections also follow the useful selection pattern
documented in [Codex's status-line picker](https://learn.chatgpt.com/docs/developer-commands?surface=cli#configure-footer-items-with-statusline).

Current timing provenance, transcript replacement, exact replay deduplication and legacy-cache availability are documented in [post-migration repairs](development/history/migration/post-migration-fixes.md).

## Related guides

- [Configure display items](USER_GUIDE.md#configurable-display-items)
- [Input diagnosis](DIAGNOSTICS.md)
- [Local sources and GitHub checks](EXTENSIONS.md)
