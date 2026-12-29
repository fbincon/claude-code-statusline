# Diagnose supplied statusline input

**English** | [简体中文](DIAGNOSTICS.zh-CN.md)

`doctor` checks the selected installation. `diagnose` uses the statusline JSON you supply, the saved display resolved for its project and, by default, matching existing local observations. For sample input and unsaved changes, use either editor's **Configuration and sample explanation** panel.

## Run a diagnosis

Use a JSON payload that you already captured from Claude Code's statusline stdin:

```bash
claude-statusline diagnose --input statusline-input.json
claude-statusline diagnose --input statusline-input.json --width 80 --json
cat statusline-input.json | claude-statusline diagnose --input - --input-only
claude-statusline --language zh-CN diagnose --input statusline-input.json
claude-statusline diagnose --input subagent-input.json --scope subagent --width 40
```

The file must contain one JSON object. Only the root object shape is validated; an editor draft, diagnostic report or runtime event envelope can still produce a report. For subagent diagnosis, supply the host's object containing `tasks`. UTF-8 and a leading BOM are supported. Duplicate keys, non-finite JSON constants, non-object roots and inputs over 32 MiB are refused. Unknown host fields are allowed; missing fields remain unknown and invalid known fields are identified in the report.

| Option | Meaning |
| --- | --- |
| `--input FILE` / `--input -` | Required: a file or stdin. The command never discovers a recent payload automatically. |
| `--scope main\|subagent` | Defaults to `main`. |
| `--width N` | Defaults to 120; integer 2–10000. Main output applies saved host padding within this width; subagent output uses this width instead of payload `columns`. |
| `--json` | Machine-readable result with stable reason codes, styled text spans and `presentation`. Command failures include an `error` member. |
| `--redact` | Emits JSON with the findings and probe information suitable for sharing. |
| `--input-only` | Excludes local observation stores and local hostname. Still reads display, installation and collector settings to explain configuration. |
| `--observed-at ISO_TIME` | Optional known input capture time, including timezone, for example `2026-10-19T20:00:00+08:00`. Never inferred from file modification time. |
| `--config-dir PATH` | Uses the selected Claude configuration directory; ordinary environment selection still applies. |

Exit code `0` means a report was produced, including reports with unavailable or stale evidence. Invalid arguments/input and unreadable files return `2`. A successful report does not certify a healthy installation or complete live observation.

If a save is in progress, `diagnose` can return `configuration_conflict` with exit code `2`. Retry after the save finishes. This prevents a report from combining display and host settings from different revisions.

<a id="diagnostic-report-and-sharing"></a>

## Diagnostic report and sharing

Use `doctor --json` or `diagnose --json` when a script needs stable findings. Read `diagnostics.checks` for each finding's code, severity, target, evidence state and suggested action. For example, if `CLAUDE_STATUSLINE_RUNTIME_DIR` points at a regular file, `doctor --json` reports `storage_not_directory` for that path and suggests checking the directory setting.

Look at `diagnostics.probes` to see which local reads, local process checks and temporary effects ran. `doctor` may launch local checks and create then remove a private test file in an existing directory. The text-mode terminal check can temporarily test Windows console modes. `doctor --json` and `doctor --redact` skip that interactive mode test. `diagnose` reads supplied input, configuration and any selected existing observations.

Use `--redact` to share a report. The shareable form keeps diagnostic codes, severity, roles, states and next steps. It omits paths, private identities, raw details and the fitted statusline text. Review anything you attach separately, including screenshots and captured inputs, before sharing. [CLI syntax and exit codes](reference/cli.md#diagnosis-and-task-inspection)

## Diagnose a file from either editor

Open **Diagnose input file** in Settings or an item's form, or press Ctrl+L. Enter the required path, select main or subagent scope, optionally supply an ISO capture time with timezone, and choose **Read and diagnose file**. The default uses the supplied input. You can include matching existing local observations. The editor uses the current display draft and its editing target.

The report identifies the supplied snapshot, the draft's target at request time, the width and the applied padding. Use these labels when comparing the result with a CLI diagnosis or a synthetic sample. The details include the file, scope, input and diagnosis times and evidence range. Missing time stays unknown. Style reasons can explain disabled colors, inactive gradients, shared primary backgrounds, threshold overrides, ANSI conversion and contrast protection for an instance or agent row.

The report opens with the result, the evidence scope and the first visible output row. Its count includes only rows with visible output. For example, with completed subagents hidden, two completed tasks yield zero visible rows. One completed task and one visible running task yield one row. The JSON output still includes an entry for each task ID, including hidden tasks. Tab switches between the report details and multi-line output. The active section shows its position. Use the arrow keys, Page Up/Down and Home/End to move through that section.

Press **R** in a report to reread its file at the current preview width. The read uses the original target, draft, scope, supplied capture time and evidence options. If it fails, the report shows the error and keeps the last successful output and its original diagnosis time. To select another file or change those inputs, return to the form.

Use Ctrl+G to return to the form, then to the editor. A path input containing a line break or another control character, or exceeding 4,096 Unicode code points, is rejected at the field. The original value and focus are retained. Correct the input and submit the form when ready. A file-read failure also preserves the path and displays the cause. Choose **View previous successful report** to revisit an earlier result and its original file and diagnosis time. [Implementation](development/appearance-preview-diagnosis.md)

## Read the report

The report separates configuration, supplied fields, local observations and layout outcomes. Every instance keeps its own ID, so repeated metrics can have different conditions, priorities and widths. Results distinguish configured-off, hidden rows/conditions, missing/invalid fields, unavailable sources, identity mismatch, zero, partial coverage, stale data, unknown freshness, clipping and width omission.

The input evidence for a main context percentage checks the field needed by its number or bar. Thresholds can still use a valid remaining percentage when the used field is unavailable. The token-count item checks its selected input source and the full window capacity. An all-zero usage breakdown after compaction is treated as unobserved. Field evidence and layout omission appear separately. [Context percentages and capacity](DISPLAY_ITEMS.md#context-percentages-and-capacity)

For the main statusline with `scope-labels=when-subagents`, JSON includes `scope_label_condition`. It reports `active` or `inactive` for observed session activity, `unknown` for unavailable evidence, and `rows_hidden` when this tool handles the custom rows and their limit is zero. This field reports eligibility before layout. Even when it says `active`, the label needs main content and enough width. [Scope behavior](DISPLAY_ITEMS.md#display-scopes)

`output` is the fitted output from **this input and available evidence**, not a recording of what a live terminal displayed. JSON results use `sample:false`; sample-only `explain` results continue to use `sample:true`. The input's `version` supplies host capability evidence. Installation and collector settings describe this local configuration independently.

## Time and historical evidence

Input capture time, diagnosis time and each source's known observation time are separate. Without capture time, freshness of supplied fields is unknown. A timestamp alone does not establish a freshness rule. Runtime and Git caches retain their existing freshness rules; terminal task evidence can describe history. Observations newer than a supplied capture time are excluded. The tool does not reconstruct an earlier state from newer stores.

Historical extension diagnosis filters current and last-good observations before selection and evaluates expiration at input time. Later or untimestamped values and auxiliary PR/check fields do not enter historical output; missing times stay unknown. Live rendering is unchanged. Evidence retains every agent for each component instance. Diagnosis does not execute Git to infer an old input identity; unavailable associations remain unavailable.

## Existing local observations

- Session usage is read only from the existing usage cache for the exact session and recorded transcript path. The transcript itself is not read. Legacy cache entries do not record their capture time, so their freshness is unknown; they cannot reconstruct a historical `--observed-at` instant.
- Task/request data requires matching session and prompt identity, or a previously stored unambiguous alias. Missing prompt identity never selects the latest task. Existing task evidence can be inspected without collecting usage first.
- Runtime metrics use already-published bindings and request/cost joins. Diagnosis does not reconcile them. Incomplete joins remain partial or unavailable.
- With local observations enabled, subagent ends require matching session, prompt and agent identity. A Native turn must also agree with the supplied task start. For historical input, diagnosis checks the latest saved turn that began by `--observed-at`. A frozen duration requires that execution to have a verified end by the capture time.
- For subagent `model-with-effort` and `effort`, diagnosis reports `configured`, `inherited_session`, or `unavailable` for each task and instance. With session fallback active by default, diagnosis can read the latest saved main observation from the same session and exact model ID. Its timestamp must be within the 15 seconds preceding the input or diagnosis time. With `effort-fallback off` on the instance or `--input-only` on the command, diagnosis uses the supplied task fields for effort. [Session effort](DISPLAY_ITEMS.md#session-effort-fallback)
- The ordinary Git cache requires matching session key, directory and age. [Periodic display snapshots](development/rendering.md#windows-main-refresh) also allow a recent worktree observation shared across sessions with the same configuration directory, Git environment and query. Diagnosis requires a session ID, honors the input cutoff and never runs Git or starts a refresh. Commit-diff cache association remains unavailable without a verified commit pair.

There is no network query, model call, transcript scan, background snapshot, lock creation, repair, cache update or pruning. Configuration files are read without the normal management transaction lock; they are individually valid snapshots, not a claim of a globally atomic snapshot across concurrent writers. Corrupt or inaccessible stores are reported without being repaired.

## Worktrees and cache misses

The `worktree` component preserves `worktree.name` precedence for Claude worktree sessions. Without it, `workspace.git_worktree` displays the current linked Git worktree as `Git worktree NAME`. Diagnostics show both names and the selected source. Missing metadata does not trigger Git collection.

Enable the optional cache cause component through either editor or:

```bash
claude-statusline config enable cache-miss-reason
```

`cache-miss-reason` is off by default. It shows the host's **likely** cause of the latest main-conversation cache miss. Known causes are localized; unknown codes remain readable and control characters are removed. Diagnosis also reports `last_miss_at`, `tools_added`, `tools_removed` and signed `system_char_delta` when supplied. Zero diagnosed misses, no cause identified and a missing cause field are distinct. Several causes can coexist.

The source is the [official statusline contract](https://code.claude.com/docs/en/statusline): cache causes require Claude Code 2.1.260+. Existing `prompt-cache` still uses the official main-conversation ratio, with all input tokens in its denominator, excluding subagent traffic. PR/MR behavior is unchanged.

Current interface versions and read ranges are in the [CLI reference](reference/cli.md#protocol-and-schema-versions). Use matching backend and editor resources. Before downgrading, restore a configuration backup compatible with the selected older package; removing one component does not make a newer schema compatible. No automatic migration or configuration rewrite occurs during diagnosis.

See [backend contracts](development/contracts.md#configuration-and-sample-explanation-protocol), [metric definitions](DISPLAY_ITEMS.md), this page's [report rules](#read-the-report) and the [historical implementation and acceptance record](development/history/deliveries/real-input-diagnostics.md).

## Git collection policy

Run `claude-statusline doctor` from the project directory to inspect the active Git policy. The four status fields can share a worktree observation. The committed `branch-diff` field has its own query. When only `git-branch` is enabled among these items, an ordinary branch lookup can succeed even if `doctor` reports a filter restriction for full status. A visible branch name alone says nothing about uncommitted changes. [Git items and markers](DISPLAY_ITEMS.md#git-markers)

`Git!` with cached `git_policy.filter_blocked` or `git_policy.policy_unavailable` means collection could not safely preserve filter semantics; it never means a clean worktree. `doctor` inspects filter definitions in the current directory without running their commands. See the [compatibility table](development/history/deliveries/m8-m9-delivery.md#git-invocation-policy). Deliberately correct configuration in your own Git workflow; this product never rewrites it. Cached diagnosis never retries Git.

## Related guides

For external source registration, authorization, refresh, diagnosis and sharing boundaries, see the [extensions guide](EXTENSIONS.md).

For package operation diagnosis, see [version management](PACKAGE_MANAGEMENT.md#package-operation-diagnosis).

For named display schemes, user-side project bindings and read-only task inspection, see [profiles](PROFILES.md) and [task details](TASK_DETAILS.md).
