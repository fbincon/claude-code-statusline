# Shared catalog and JSON configuration protocol

**English** | [简体中文](contracts.zh-CN.md)

This page defines the current editor/backend interface and persistence boundaries. Use the current contracts below for feature behavior; introduction versions are indexed at the end. Canonical types and operations live in the [core contracts](../../packages/core/src/contracts/ui.ts), with request validation in the [CLI protocol service](../../packages/cli/src/ui/protocol.ts).

## Contents

- [Current versions](#current-versions)
- [Transport and response envelopes](#transport-and-response-envelopes)
- [Operation inventory](#operation-inventory)
- [Configuration data model](#configuration-data-model)
- [Revision and transactions](#revision-and-transactions)
- [File responsibilities](#file-responsibilities)
- [Feature contracts](#feature-contracts)
- [Errors and response handling](#errors-and-response-handling)
- [Compatibility and migration](#compatibility-and-migration)
- [External test scheduler contract](#test-scheduler-contract)
- [Protocol and schema history](#protocol-and-schema-history)
- [Further references](#further-references)

## Current versions

Current interface and format versions, read ranges and package compatibility are maintained in the [CLI reference](../reference/cli.md#protocol-and-schema-versions). This page owns the envelope, operations, data model, transactions, feature contracts and error behavior.

Protocol versions do not substitute for disk schemas. Compatibility and migration below distinguishes reads, saves and downgrades.

<a id="transport-and-operations"></a>

## Transport and response envelopes

Run `claude-statusline ui --config-dir PATH` (Windows npm shim: `claude-statusline.cmd`). One process reads one UTF-8 JSON object to EOF and writes exactly one JSON response and a newline. Stdout is reserved for the envelope; unexpected failures are diagnosed on stderr. Success exits 0 and rejected requests exit 2.

<!-- docs-example: editor-read -->
```json
{"protocol_version":37,"operation":"read","payload":{}}
```

The response echoes the protocol version and contains either `result` or `error`. An error carries `code`, `message` and `localization`. The backend checks envelope and payload keys and rejects duplicate JSON keys, non-finite constants, mismatched versions or types, unknown operations and invalid drafts.

## Operation inventory

This inventory covers all 47 current `OPERATIONS`. Feature sections define transaction and effect boundaries. Canonical source defines complete request and result types.

| Domain | Operations |
| --- | --- |
| Description and display transactions | `describe`, `read`, `preview`, `apply` |
| Interface preferences | `read_ui_preferences`, `set_ui_language`, `read_editor_shortcuts`, `set_editor_shortcuts` |
| Candidates and file transfer | `preset`, `import`, `review_import`, `review_reuse`, `export` |
| Explanation and diagnosis | `explain`, `diagnose`, `diagnose_file` |
| Profiles and projects | `profiles_read`, `profiles_apply`, `profile_import`, `profile_export` |
| Tasks | `task_details` |
| Sources | `sources_read`, `sources_apply`, `source_review`, `source_context`, `source_refresh`, `source_status`, `source_release`, `source_cancel`, `source_diagnose`, `source_inspect`, `source_bindings_review`, `source_bindings_cleanup`, `source_draft` |
| Package review | `package_status`, `package_review_start`, `package_review_status`, `package_review_cancel` |
| Package execution and cleanup | `package_execute_start`, `package_execute_status`, `package_execute_detach`, `package_cleanup_review`, `package_cleanup_apply` |
| Backup and storage management | `storage_inventory`, `storage_cleanup`, `backup_review`, `backup_restore` |

### Basic request examples

| Operation | Payload | Result |
| --- | --- | --- |
| `describe` | `{}` | Catalog, option choices/ranges, formatting choices, editor field descriptors, presets, capabilities, backend version and supported operations |
| `read` | `{target?,active_project?}` | `draft`, `revision`, `installed`, `installation`, capabilities and backend version. With `active_project`, also `target_summary`. |
| `preview` | `{"draft": {...}, "width": 80, "scenario": "normal"}` | `sample: true`, `main` and `subagents` rows of drawable spans |
| `apply` | `{draft,expected_revision,target?,active_project?}` | Saved read snapshot, `changed` and `backup_dir` (a path or `null`). With `active_project`, also `target_summary`. |
| `read_ui_preferences` | `{}` | `{schema_version:1,ui_language,warning}` |
| `set_ui_language` | `{ui_language}` | `{schema_version:1,ui_language,warning:null}` |
| `preset` | `{draft,preset}` | Validated expanded `{draft}` |
| `import` | `{draft,path,selection?}` | Validated imported `{draft}` |
| `review_import` | `{draft,path,selection?}` | Validated candidate `{draft,changes}` compared with the supplied unsaved draft |
| `export` | `{draft,path,overwrite}` | Export destination `{path}` |
| `explain` | `{draft,scope,width,scenario?}` | Configuration reasons and per-instance sample outcomes, with `actual_availability:"not_observed"` |
| `diagnose` | `{draft,input,scope,width,source?,observed_at?,include_local?}` | Real input, attributable evidence and fitted per-instance outcomes; `sample:false`, no writes or collection |

| Operation | Payload | Result |
| --- | --- | --- |
| `profiles_read` | `{}` | Version-1 collection and opaque revision |
| `profiles_apply` | `{action,expected_revision,...}` | Saved collection, revision, changed flag and backup path |
| `profile_import` | `{path}` or `{path,draft,selection}` | Validated named display candidate; no writes |
| `profile_export` | `{name,display,path,overwrite}` | Version-1 named scheme export destination |
| `task_details` | `{session_id,prompt_id?,host_agents?}` | Read-only version-1 task projection with per-source evidence and limitations |

## Configuration data model

`draft` has exactly `display` and `host` (`padding`, `refresh_interval`, `hide_vim_mode_indicator`). Every field is required. Padding is an integer from 0 to 32, refresh is an integer from 1 to 3600 or `"event"`, and `hide_vim_mode_indicator` is a boolean. Reads normalize supported display files in memory and preserve the disk bytes. Preview also accepts a complete v1 display object. Apply requires the complete current draft returned by read, so legacy input cannot silently replace newer settings. Preview width is an integer from 2 to 10000.

### Structured formatting

`formatting` contains shared choices and thresholds. Each `instances` entry owns its scoped overrides, label, icon, priority and maximum width. `layout` contains auto or explicit rows. Subagent drafts include visibility, completed hiding, row limit and task width. The core definition of `describe.formatting_options` also drives the generated frontend constants. Older editor protocols and incomplete current drafts are refused. Reinstall matching frontend and backend resources after a protocol mismatch.

Explicit main order is the row array flattened. Every configured instance is referenced once, including disabled instances. Editors and CLI rebuild explicit rows after ordering changes using the surviving row-start instances or groups. Group starts resolve to the first member in the candidate order. The row array is sufficient to store the result. Accepted changes use the existing draft history or configuration transaction and alignment review. [Examples and boundaries](../COMPOSITION.md#explicit-row-boundaries)

### Instance identities and drafts

The display draft stores ordered `instances`. Each entry has `id`, `type_id`, `enabled`, `options`, and `text`, plus optional local `source` references. IDs are unique per scope, and add or copy allocates a new ID. Layout rows reference all instances, including disabled ones, with at most one spacer per row. Editor rows derive their metadata from catalog types. See [composition](../COMPOSITION.md).

Reading v1–v7 maps the historical `items` and `item_options` by canonical type ID and retains disabled overrides. Import review compares instance IDs for additions, removals, enablement, retained ordering, options and text. Apply saves the instance list directly from the current draft.

Configuration services use the installation lock, semantic revision version 1 and independent preference files. JSON/UTF-8 diagnostics and integer-like object member ordering are compared with Python 3.14.4. Both editors use the production preview pipeline. Explicit installation records the selected Node/JS binding. Editor protocol reads preserve the binding.

### Statusline language

`statusline_language` is required in current drafts. It accepts `en`, `zh-CN`, `zh-TW`, `zh-HK`, `ja`, `ko`, `es`, `fr`, `de`, `pt-BR`, `ru` and `id`. Reads or imports of v1–v5 default to English. The language participates in revisions, previews and portable exports. Presets retain it, reset restores English and omitting `config apply --statusline-language` preserves the current value.

### Main session label contract

`scope_labels` stores visibility. `scope_label_style` in a current display draft contains `text`, `foreground` and `background`, each a string or `null`. Null text resolves to the statusline language. Null colors inherit the current appearance. An explicit background affects colored Powerline output. Older displays receive null values in memory. The fields participate in revisions, previews and saves. Selective import includes all three fields when `scope_label_style` is selected and compares them separately for review. [Storage and downgrade](#display-storage-and-downgrade) · [Appearance](../APPEARANCE.md#main-session-label)

<a id="phase-5-metric-migration"></a>

### Branch base and runtime compatibility

The complete draft preserves nullable `metrics.branch_diff_base_ref` across both editors, conflict review, previews and portable files. Runtime protocol v3 retains v1 and v2 observe/read. The v1 replies leave execution coverage unknown. See [metric definitions](../DISPLAY_ITEMS.md) for committed branch comparisons and frozen ended-agent durations.

<a id="revision-and-frontend-generation"></a>

## Revision and transactions

The opaque SHA-256 revision covers canonical effective display and host configuration plus normalized `type`/command identities and ownership classifications of `statusLine` and `subagentStatusLine`. Array order is meaningful. Whitespace/key order and unrelated settings do not conflict. Installation commands are tokenized/normalized, never executed while computing the revision.

When a Mod installation or an explicit subagent renderer preference exists, edits also bind to the reviewed rendering mode, preference and installation identity. Session verification timestamps may advance while a draft is open. An automatic handover rechecks the previous command and installation before releasing the legacy setting.

Apply validates the full draft and a 64-character lowercase hexadecimal revision before acquiring the shared installation lock. Under the lock, the configuration service rereads both files, compares the revision, checks ownership, then uses the existing backup, atomic-write and rollback transaction. The external TUI passes its opening snapshot to the same service and uses the same revision check. The returned revision is computed from the committed snapshot within the lock; apply does not perform a separate unlocked read.

An explicitly configured absolute renderer path must match the selected backend. Canonical PATH commands remain compatible with Windows and older installations; the resolved command identity participates in the revision. JSON invocation through a bound console-script path uses that entry's identity even if PATH contains another installation. A foreign main or subagent renderer is refused, including a same-named executable in another directory or a non-command setting. An absent subagent renderer is permitted. Apply edits display selections and the owned main renderer's host options; it does not install a renderer or take over a foreign one.

The service merges unrelated settings from the latest locked snapshot. A write failure restores both original files and reports any rollback failure. The first save may create a missing display file or publish it in the schema selected by the [storage rules](#display-storage-and-downgrade). Repeating the saved draft with its returned revision is a no-op once the files match. `backup_dir` is present only when files change. Saving requires no model call.

`read` and `apply` also accept an optional `target`: `{kind:"user"}`, `{kind:"profile",id}` or `{kind:"project",path}`. Scoped reads use bounded read-only snapshots and return `configuration` selection metadata. Scoped revisions cover the collection, target, resolved binding and base configuration; writes re-read these under the existing lock and preserve renderer ownership checks. Unscoped requests retain their existing contract. Both editors open the current project and pin the selected target for the draft. See [scheme and project contracts](profiles-projects-tasks.md).

The optional `active_project` on `read` and `apply` adds a `target_summary` for a project path. Explicit `null` requests the summary with unknown project context. `target` controls the edit destination. `target_summary` carries the user-default path, edit destination, observed project resolution, shared host fields and display activation timing. Send the same context and the returned `revision` when saving. The revision covers the selected editing target and any separately observed project resolution. Moving a binding can change the effective profile even when the stored configuration bytes stay the same. Requests that omit `active_project` retain the previous revision rules.

For a multi-step CLI save, `config show --target-summary --json` returns a separate `review_revision`. It binds the normalized user display, relevant host and installation state, configuration directory and project-resolution context, including profiles and bindings. `config apply --expected-revision` compares the reviewed state under the configuration lock before applying the selected values. The setup service uses its reviewed resource and configuration fingerprints around its independent display and integration commits. [Reviewed CLI saves](../reference/cli.md#config-target-review)

The shared save-state classifier treats `profile_conflict` and
`configuration_conflict` as known refusals. Ordinary Save in both editors opens
the existing changes review with the explicit editing target. A failed read in
that review keeps the known refusal and retained draft; it cannot create an
unknown write outcome. Other profile errors keep their existing classifications.
Profile-switch and package-manager saves retain their manager-specific flows.

<a id="file-responsibilities"></a>

## File responsibilities

Core defines each storage role with its owner, lifetime, format, publication method and per-file size bound. Platform resolves those paths and applies the role's type, link, ownership and size checks. The CLI uses the inventory to protect export targets, select editor watches and diagnose storage. Transaction targets also pass the recovery allowlist for their file or bundled resource. [Core file rules](../../packages/core/src/config/file-rules.ts) · [Platform path resolution](../../packages/platform/src/file-locations.ts)

`transaction` uses the configuration transaction. `atomic` publishes a staged file. `snapshot` stores backup data. `lock` coordinates access, and `read-only` supplies input to a reader.

| Role | Root | Legacy layout path | Current layout path | Write policy | Responsibility |
| --- | --- | --- | --- | --- | --- |
| `layout` | `config` | `claude-statusline/layout.json` | `claude-statusline/layout.json` | `atomic` | Active layout and file revisions recorded at the last migration. |
| `migration` | `config` | `claude-statusline/recovery/migration.json` | `claude-statusline/recovery/migration.json` | `atomic` | Private journal for an interrupted layout migration. |
| `runtime-locks` | `config` | `claude-statusline/run/locks` | `claude-statusline/run/locks` | `lock` | Locks for runtime writers under the product root. |
| `settings` | `config` | `settings.json` | `settings.json` | `transaction` | Claude manages this file. Statusline merges its owned integration and host fields. |
| `display` | `config` | `claude-statusline.json` | `claude-statusline/config/display.json` | `transaction` | User-default display configuration. |
| `profiles` | `config` | `claude-statusline-profiles.json` | `claude-statusline/config/profiles.json` | `transaction` | Profile library and project bindings. |
| `sources` | `config` | `claude-statusline-sources.json` | `claude-statusline/config/sources.json` | `transaction` | Source definitions, permissions and bindings. |
| `external-editor` | `config` | `claude-statusline-features.json` | `claude-statusline/config/external-editor.json` | `transaction` | External editor preference. |
| `native-editor` | `config` | `claude-statusline-native.json` | `claude-statusline/config/native-editor.json` | `transaction` | Native editor preference. |
| `collection` | `config` | `claude-statusline-runtime.json` | `claude-statusline/config/collection.json` | `transaction` | Task timing and live collection preferences. |
| `ui-language` | `config` | `statusline-ui.json` | `claude-statusline/config/ui-language.json` | `transaction` | Interface language preference. |
| `shortcuts` | `config` | `statusline-shortcuts.json` | `claude-statusline/config/shortcuts.json` | `transaction` | Shared and editor-specific shortcut preferences. |
| `config-skill` | `config` | `skills/statusline-config` | `skills/statusline-config` | `transaction` | Bundled configuration skill and ownership marker. |
| `editor-skill` | `config` | `skills/statusline-configure` | `skills/statusline-configure` | `transaction` | Bundled editor entry and ownership marker. |
| `native-mod` | `config` | `statusline-native` | `claude-statusline/marketplaces/statusline-native` | `transaction` | Owned Native editor marketplace source. |
| `runtime-mod` | `config` | `statusline-runtime` | `claude-statusline/marketplaces/statusline-runtime` | `transaction` | Owned Runtime marketplace source. |
| `agent-rows-mod` | `config` | `statusline-agent-rows` | `claude-statusline/marketplaces/statusline-agent-rows` | `transaction` | Owned AgentRow marketplace source. |
| `native-cache` | `config` | `plugins/cache/claude-statusline-local/statusline-native` | `plugins/cache/claude-statusline-local/statusline-native` | `read-only` | Claude-managed cache of the installed Native editor. |
| `runtime-cache` | `config` | `plugins/cache/claude-statusline-runtime-local/statusline-runtime` | `plugins/cache/claude-statusline-runtime-local/statusline-runtime` | `read-only` | Claude-managed cache of the installed Runtime plugin. |
| `agent-rows-cache` | `config` | `plugins/cache/claude-statusline-agent-rows-local/statusline-agent-rows` | `plugins/cache/claude-statusline-agent-rows-local/statusline-agent-rows` | `read-only` | Claude-managed cache of the installed AgentRow plugin. |
| `plugin-registry` | `config` | `plugins/installed_plugins.json` | `plugins/installed_plugins.json` | `read-only` | Host plugin registrations, protected from exports. |
| `marketplace-registry` | `config` | `plugins/known_marketplaces.json` | `plugins/known_marketplaces.json` | `read-only` | Host marketplace registrations, protected from exports. |
| `binding` | `config` | `statusline_runtime/installation.json` | `claude-statusline/state/integration/binding.json` | `transaction` | Installation identity, backend binding and retained refresh intents. |
| `statusline-takeover` | `config` | `statusline_runtime/statusline-takeover.json` | `claude-statusline/state/integration/statusline-takeover.json` | `transaction` | Active proof of a forced `statusLine` takeover and its original settings backup. |
| `plugin-preferences` | `config` | `statusline_runtime/plugin-preferences.json` | `claude-statusline/state/integration/plugin-preferences.json` | `transaction` | Persistent records of explicit host plugin choices. |
| `plugin-evidence` | `config` | `statusline_runtime/plugin-evidence.json` | `claude-statusline/state/integration/plugin-evidence.json` | `atomic` | Recent evidence of Native and Runtime plugin loading and use. |
| `agent-route` | `config` | `statusline_runtime/agent-row-route.json` | `claude-statusline/state/integration/agent-row-route.json` | `transaction` | Selected AgentRow integration and routing preference. |
| `agent-evidence` | `config` | `statusline_runtime/agent-row-evidence.json` | `claude-statusline/state/integration/agent-row-evidence.json` | `atomic` | Recent session evidence for that integration. |
| `config-lock` | `config` | `statusline_runtime/install.lock` | `claude-statusline/run/locks/install.lock` | `lock` | Coordinates configuration publication. |
| `admin-lock` | `config` | `statusline_runtime/admin.lock` | `claude-statusline/run/locks/admin.lock` | `lock` | Coordinates installation, repair and recovery. |
| `editor-bridge` | `config` | `statusline_runtime/slash_tui` | `claude-statusline/run/external-editor` | `atomic` | Private external editor handoff and results. |
| `source-state` | `config` | `statusline_runtime/sources` | `claude-statusline/state/sources` | `atomic` | Source coordination and automatic refresh state. |
| `source-observations` | `config` | `statusline_runtime/sources/observations` | `claude-statusline/state/sources/observations` | `atomic` | Bounded source observations by identity and context. |
| `source-jobs` | `config` | `statusline_runtime/sources/jobs` | `claude-statusline/state/sources/jobs` | `atomic` | Source execution and job state. |
| `transactions` | `config` | `statusline_runtime/transactions` | `claude-statusline/recovery/transactions` | `atomic` | File and official integration recovery journals. |
| `backups` | `config` | `backups/statusline` | `claude-statusline/recovery/backups` | `snapshot` | Immutable originals and backup metadata. |
| `package-state` | `config` | `statusline_runtime/package-management` | `claude-statusline/recovery/packages` | `atomic` | Package history, execution state and recovery material. |
| `turns` | `runtime` | `statusline_runtime/turns` | `claude-statusline/state/sessions/turns` | `atomic` | Session turn timing. |
| `submissions` | `runtime` | `statusline_runtime/submission-index` | `claude-statusline/state/sessions/submission-index` | `atomic` | Indexed prompt submission evidence. |
| `active-subagents` | `runtime` | `statusline_runtime/active-subagents` | `claude-statusline/state/sessions/active-subagents` | `atomic` | Subagent lifecycle state. |
| `session-effort` | `runtime` | `statusline_runtime/session-effort` | `claude-statusline/state/sessions/session-effort` | `atomic` | Recent session effort observations. |
| `live` | `runtime` | `statusline_runtime/live` | `claude-statusline/state/live-observations` | `atomic` | Live session observations. |
| `agent-durations` | `runtime` | `statusline_runtime/agent-durations` | `claude-statusline/state/sessions/agent-durations` | `atomic` | Recorded subagent durations. |
| `usage` | `cache` | `statusline_usage_v2` | `claude-statusline/state/usage` | `atomic` | Usage ledger, deduplication pages and derived views. |
| `legacy-usage` | `cache` | `statusline_state.json` | `claude-statusline/state/usage/legacy-state.json` | `read-only` | Compatibility input for the usage ledger. |
| `git-cache` | `cache` | `git_cache` | `claude-statusline/cache/git` | `atomic` | Cached Git observations. |
| `prefix-lock` | `prefix` | `.claude-statusline-install.lock` | `.claude-statusline-install.lock` | `lock` | Coordinates writes at the selected npm prefix. |
| `prefix-bindings` | `prefix` | `.claude-statusline-bindings` | `.claude-statusline-bindings` | `atomic` | Known Claude configuration roots bound to this npm installation. |
| `package-reservation` | `prefix` | `.claude-statusline-operation.json` | `.claude-statusline-operation.json` | `atomic` | Identifies an unfinished package operation. |
| `editor-reservation` | `prefix` | `.claude-statusline-editor-operation.json` | `.claude-statusline-editor-operation.json` | `atomic` | Identifies an editor-owned package execution. |
| `npm-manifest` | `package` | `package.json` | `package.json` | `read-only` | npm-managed identity and metadata. |

### Roots and names

`config` is the directory selected by `--config-dir`, `CLAUDE_CONFIG_DIR` or the default `~/.claude`. Management commands refuse an explicit empty or whitespace-only path. A blank environment value leaves the default available. The table lists the default `config`, `runtime` and `cache` paths relative to the selected Claude directory. When `CLAUDE_STATUSLINE_RUNTIME_DIR` sets a separate directory, the `runtime` and `cache` roles use their original names there, including the legacy usage ledger filename `state.json`. Roles with `config` roots keep their listed locations. The `prefix` and `package` paths are relative to the selected npm prefix and installed product root. [Runtime path selection](../../packages/cli/src/runtime/context.ts) · [CLI configuration files](../reference/cli.md#configuration-files)

Claude session and transcript files are inputs with separate readers. This includes the session directory selected by `CLAUDE_STATUSLINE_SESSIONS_DIR` and transcripts identified by a host payload. A session override grants no ownership over its contents. [Session registry](../../packages/cli/src/runtime/registry.ts)

Existing installations keep their legacy paths until an explicit migration. Fresh installations use the current layout under `claude-statusline/`. Claude settings, skill directories, plugin registries and installed plugin caches keep their host locations. The usage ledger in the current default layout is `state/usage/ledger.json` under the product root, alongside its deduplication pages. Internal names use lowercase English and hyphens where the format permits. Public commands, skill names, locale tags, opaque identifiers and host conventions such as `SKILL.md` and `package.json` keep their own spelling.

Source observation filenames derive from the exact source ID and context. If the current file is absent, the reader can use an older entry after matching its recorded identity, revision and context. Compatibility reads preserve the older bytes and avoid invoking providers. [Observation storage](../../packages/cli/src/sources/observations.ts)

### Formats and permissions

Configuration writers emit UTF-8 JSON followed by LF. Configuration timestamps and UTF-8 runtime record timestamps follow their respective schemas. Runtime records also use schema-specific newline conventions. File recovery journals end with LF and use an ISO 8601 creation timestamp. Bundled resources and backup snapshots preserve original bytes, including newline and timestamp representations. Lock files coordinate access and carry no configuration fields. Each format's reader validates the fields, types, duplicate keys and versions according to its own rules. Current read ranges and version numbers are maintained in the CLI reference. [Format rules](../../packages/core/src/config/file-rules.ts) · [Protocol and schema versions](../reference/cli.md#protocol-and-schema-versions)

New product-private files and directories use `0600` and `0700` modes on POSIX and the applicable filesystem ACLs on Windows. Ordinary reads and lock acquisition preserve existing modes. A private preference reader may report a POSIX mode difference for review. Recovery journals and backup snapshots use the stricter private recovery reader. Claude continues to own shared settings. The installed npm manifest uses the ordinary bounded reader, which accepts normal package permissions. Atomic publication stages the replacement in the target directory. [Platform readers and file checks](../../packages/platform/src/file-access.ts) · [Recovery reader](../../packages/cli/src/recovery/journal.ts)

### Inspection and repair

Ordinary reads keep the original bytes. A read may use the shared configuration lock when the lock file already exists. `doctor` checks preferences and may create and remove a temporary file in an existing runtime or cache directory. A confirmed integrated package update or rollback probes those directories before replacement. Setup inspection and repair or package previews skip those probes. [Diagnostics](../../packages/cli/src/integration/doctor.ts) · [Package management](../PACKAGE_MANAGEMENT.md#check-and-review)

On POSIX, staging checks the actual mode of the empty file before writing private configuration, snapshots or exports. A transaction in the `prepared` phase has published nothing. After verification, recovery clears that journal without rewriting a preference the user may have repaired independently.

Use the separate preference repair preview to review the target, replacement or mode, and backup plan. Applying it rechecks the reviewed target, bytes and mode under the configuration lock. An unsupported future schema blocks replacement. The repair publishes through the file transaction, which can recover bytes and modes after interruption. Use ordinary recovery to review a pending transaction. [Preference repair](../reference/cli.md#repair-preferences) · [Installation and recovery](#candidate-installation-and-recovery)

<a id="layout-migration"></a>

### Layout migration

The migration preview inventories both layouts and binds the review to the selected configuration directory and observed revisions. Applying the review requires the matching revision and explicit confirmation. Publication and rollback verify the reviewed bytes, permissions and file presence. The migration coordinates with existing writers through the installation locks. An installation that has moved from the legacy layout still uses its legacy configuration and administration locks for coordination. A private journal supports resuming or rolling back an interrupted operation. Marketplace relocation uses official host operations. Historical recovery files retain their original paths and readers. [Migration design and acceptance](development-plan.md#install-03)

When the old paths change after migration, the selected layout stays authoritative for reads. Conflicting writes require review. Moving back to the legacy layout reviews the current values before writing them to paths the older package can open.

An explicit external runtime move stages and verifies each reviewed file on the destination volume. The user then selects the new directory through `CLAUDE_STATUSLINE_RUNTIME_DIR`. The current backend treats the previous directory as read-only and retains its files for recovery. Writers using the new directory share the previous locks and stop if the prior copy has changed.

## Feature contracts

### Catalog

`packages/core/src/config/catalog.ts` defines the 67 main and 17 subagent types (65/15 data items plus text and spacer in each scope) by `(scope, id)`. Definitions carry labels, descriptions, groups, sources, examples, default positions, format options, exclusions and unavailable-reason codes. Legacy catalog dictionaries and default tuples are derived views; existing IDs, descriptions, default selections and ordering are preserved. CLI JSON listings add metadata without removing their existing enabled/position fields. The external TUI and the installed wizard consume the same definitions and exclusions.

The command callback and the AgentRow Mod share the subagent catalog. Their host support ranges differ. The explicit `tasks.effort` field starts at 2.1.214, the declared minimum for standalone agent effort. Both agent effort components can also use a recent matching session observation. Standalone metrics are opt-in and can coexist with compound items. [Host requirements](../USER_GUIDE.md#requirements) · [Display definitions](../DISPLAY_ITEMS.md#session-effort-fallback)

Cache metrics declare 2.1.251; optional gateway dollar/period metrics declare 2.1.284 on both host and gateway. Unverified main-field minima remain `null`/`unknown` instead of guessed dates. `not_observed` means the interface has not inspected live data, `unsupported_host` means a verified version boundary, `unknown_host_version` means detection failed, `source_unavailable` means a source cannot be read, and `condition_not_met` covers items such as Git outside a repository or fast mode while inactive. These are definitions of possible reasons; opening configuration does not collect live field availability or disable selections for missing observations.

Catalog entries also expose a `guidance` object containing source-kind codes,
measurement scope, requirement codes and setup/diagnostic commands. These are
static definitions from `packages/core`, with shared multilingual messages and generated
TypeScript vocabulary. Inspecting an item's Sources and requirements page does
not query live data, enable collectors or change its selection. Known minimum
host versions remain separate from actual observations; unknown minima stay
unknown. Possible unavailable reasons are explanations, not diagnoses of the
current session. `config list-items --json` exposes the same additive metadata.

Capabilities report the detected host version separately from observed Mod loading. `native_mod` is `unsupported`, `unknown` or `unverified`; `native_mod_loaded` is `null` because a backend process cannot prove what a session loaded. Successful actual Mod callbacks/PTY interactions provide that evidence.

### Shared editor forms and host preferences

`packages/core/src/config/editor-fields.ts` defines global and scoped form descriptors, including kind, choices, bounds and nullable behavior. `describe.editor_fields` and generated `EDITOR_FIELDS` share these definitions. Client changes are validated locally before production preview/apply; the backend remains the final validator. The external TUI uses the same descriptors and pure edits. Import/preset replaces only the draft; export can include unsaved edits. Neither changes the opening revision or applies Claude preferences.

Native file operations are effects handled by the hooks module through the Node backend, with argument arrays and JSON stdin. Client modules do not access files. Pending transfer/apply blocks edits and ordinary close; epochs reject late results. Text input reserves printable shortcuts. Ctrl+G cancels an input or leaves the item form; the external TUI uses raw terminal input so Ctrl+S reaches its save handler.

`lib/preferences.ts` maps supported preference concepts to actual menu row IDs, such as `turnDuration`, `reduceMotion`, `tips`, `progressBar` and `notifChannel`. Runtime values, kinds, choices, providers and locks come from `$.config.list()`. Separate Apply rechecks each row before calling `$.config.set()`, retains partial results beside the corresponding row and refuses changed kinds/owners/values or invalid choices. Missing/locked/unsupported rows show official entry guidance. Model/effort/thinking/fast behavior is grouped separately from tool display formats. No persisted Claude key is written directly.

### UI preference and message operations

`read_ui_preferences` accepts `{}` and returns `schema_version:1`, `ui_language` (a registered language code) and `warning` (`null` or a localized message). Missing/invalid reads fall back to English without repairing bytes. `set_ui_language` accepts exactly `{ui_language}` with a supported code, saves under the existing lock with backup/atomic write and returns the same shape with a null warning. Future preference schemas refuse overwrite. These operations do not change display/host drafts, revisions or installation.

`read_editor_shortcuts` accepts `{}` and returns `{schema_version,bindings,revision,warning}`. The result can carry schema 1 or 2, and the map contains only usable overrides. A confirmed read uses the original file's SHA-256 as its revision, or a null revision when the file is absent. Invalid preferences use the presets and return a warning. Compatible schema 1 reads can skip unavailable bindings and overrides that conflict with restored presets. Missing preferences and fallback results use schema 1. The frontend applies the same compatibility rules when validating a matching protocol reply. Reads preserve the original file and the revision needed for an explicit cleanup save.

The shortcut reader uses the existing installation lock in read-only mode. A read does not create the lock. If an in-flight write or an unverified transaction makes the saved state uncertain, the reader returns `shortcuts.read-failed` with an empty map and a null revision. An open panel keeps its last confirmed bindings and staged edits until it can read a confirmed result.

`set_editor_shortcuts` accepts `{bindings,expected_revision}` and returns the same result fields as a read. Top-level action bindings are shared. A `terminal` or `native` entry for an action overrides the shared binding in that editor. An explicit `null` uses that editor's preset. Both clients and the backend use the shared context registry to validate the effective keys and conflicts in each editor. A Claude-reserved key can be assigned only where it will apply exclusively in the external editor.

The backend reads the revision under the configuration lock, selects the required file schema and publishes through the existing backup and file transaction. Explicitly saving a map returned with a compatibility warning also replaces its original bytes. An empty map restores presets and removes the file. A stale revision returns `configuration_conflict`. An unknown save outcome uses readback. Shortcut writes are independent of display drafts, language preferences and profiles. [File format and version](../reference/cli.md#editor-shortcut-preferences)

### Profiles, projects and tasks

`profiles_apply.action` is `save`, `rename`, `delete`, `activate`, `bind` or `unbind`; destructive replacement requires explicit `overwrite:true`, referenced schemes cannot be deleted, and save plus `bind_path` is a single transaction. `activate` copies a display snapshot to the independent default. Schemes exclude host and runtime preferences. The editor activation workflow instead loads a default-target draft for ordinary Save. Task details require an explicit session, never collect or repair, and do not imply an atomic cross-file snapshot.

`task_details` keeps its version-1 response and explicit session/prompt semantics. Both editors and `task view` use it to follow the visible report. A manual read also requests `read_ui_preferences`. A read failure retains the last report and its capture time. Search, filters, tree expansion, evidence visibility and row anchors belong to the view.

### Configuration and sample explanation protocol

`explain` accepts `{draft, scope, width}`; scope is `main` or `subagent` and width is an integer from 2 through 10000. It returns `sample:true`, scope, width, `actual_availability:"not_observed"`, the same `preview` as the preview operation, and `instances` keyed by instance ID. Each instance has its type, enablement, reasons with origins and per-sample-row outcomes. `truncated` records clipping separately; final outcomes distinguish visible, condition-hidden, priority-omitted, width-omitted, empty, hidden-agent-row and spacer. Sample outcomes are always synthetic evidence, never live observations.

`reasons.origin` distinguishes draft configuration, local configuration, known host capability and unknown evidence. Unreadable ownership/runtime preferences remain unknown; normally absent runtime preferences retain their existing disabled default. `explain` takes no installation lock, creates no directories and repairs no files. It never reads transcripts, task/usage caches or Git. Existing `read` still locks its coherent snapshot and may create the lock directory; `preview` remains independent of settings and host detection.

`describe.presets` includes `purpose_key`, `requirements_key` and `example`. Its registry order is independent of the editor's group and browse order. The editor obtains the highlighted candidate with `preset` and sends it to `preview` for the sample. Frontends must match the current editor protocol.

Unscoped `read` acquires the existing installation lock for a coherent snapshot and may create its runtime lock directory. `describe` does not create configuration files. `preview` never reads settings, detects the host, collects Git/transcripts or writes caches/locks; it uses production formatting/layout and fixed samples. Missing observations are not zero. Each span has `text`, `bold`, `foreground` and `background` (`null`, `{"kind":"rgb","value":"#rrggbb"}` or `{"kind":"ansi","value":0..255}`). There are no raw ANSI escapes. Both main and subagent rows are returned; an empty selection/disabled subagent display stays empty.

`preview` and `explain` accept optional `scenario`, which defaults to `normal`. Production previews return `scenario` metadata. Valid IDs are `normal`, `warning`, `critical`, `zero`, `missing`, `source-stale`, `source-failed`, `long-content`, `git-clean`, `git-modified`, `git-conflicted`, `no-agents`, `few-agents`, `many-agents` and `completed-agents`. Scenario selection changes only injected observations. Width selection and row browsing are session-only UI state.

`diagnose_file` accepts `{draft,path,scope,width,observed_at?,include_local?}`. It reads the explicit path through the same UTF-8/BOM/32-MiB/strict-JSON validation as CLI diagnosis and returns `DiagnoseResult`; `include_local` defaults to false. Relative paths resolve against the backend working directory. Existing `diagnose` retains supplied JSON and its existing defaults. Scope mismatch, invalid input/time and unreadable files remain structured failures. No operation collects or writes display/runtime state.

<a id="structured-diagnostic-reports"></a>

### Structured CLI diagnostic reports

The CLI's `doctor` and `diagnose` JSON reports include a `diagnostics` member defined in [core diagnostics](../../packages/core/src/diagnostics/report.ts). A finding includes `code`, `severity`, `target`, `evidence.state` and `next_action`. Use stable codes, states and actions for scripts. Local reports can include paths, IDs, evidence details and localized messages. A probe records its target, effect and outcome. Probe effects are `read_local`, `local_process`, `temporary_file` and `temporary_terminal_mode`. Outcomes are `completed`, `failed` and `skipped`.

The diagnostic envelope accompanies command failures. Error findings in an otherwise completed `doctor` report use exit 1. Argument or command failures use exit 2 and provide the `error` member. `diagnose` success includes `presentation` for the saved configuration and supplied input. Editors label their draft and supplied-input views at the presentation layer. `--redact` always emits JSON and selects an allowlist of fields and built-in identifiers. Paths, IDs, raw evidence, localized error details with user inputs and rendered text are excluded. [Diagnostic syntax and version registry](../reference/cli.md#diagnosis-and-task-inspection)

### Appearance contract

`ItemOptions` and the scoped visibility registry define the fields documented in [appearance](../APPEARANCE.md). Generated defaults, types and shared validation fixtures drive the Native editor. CLI and both editors reject unsupported scoped rules. Production and fixed previews use the same visibility, style and block composition with different observations.

The transport has independent foreground and background channels. Null values restore the respective terminal or preview-surface defaults. The renderer styles and clips complete graphemes. Changing the preview surface leaves the stored display file untouched. See [rendering contracts](rendering.md).

Sample and diagnosis rows can include `style_reasons:[{code,owner_id}]`. Codes are `colors_disabled`, `background_gradient_requires_powerline`, `group_background_owned`, `threshold_warning`, `threshold_critical`, `color_quantized`, `contrast_protected`. Owners identify the primary instance where applicable. Reasons are traced from production rendering and remain separate from missing-observation evidence. Native presentation budgets props, Pane and Client tree independently and transports only visible report/selector content.

Style reasons also include `adaptive_label_shortened`, `adaptive_bar_shortened`, `adaptive_numeric`, `row_background_gradient` and `row_gradient_overridden`. They describe final fitting and painting rather than observation availability.

<a id="icon-presets"></a>

### Component icon contract

`formatting.icons` selects a global style. `options.formatting.icons` can override the style on a supported instance. When `options.icon` is null, the instance uses its effective style. An empty string suppresses that instance's icon, and a nonempty string supplies a fixed icon. The chooser stores the same literal string as manual input. This also preserves personal choices when the inherited style changes to `ascii` or `off`.

The `featured`, `rich` and `compact` styles resolve by scope and component type. They use terminal-cell budgets to fit inherited decoration around the existing content. Inherited lifecycle symbols participate in the baseline content. An explicit icon override can still replace or suppress the component's own state symbol. Source failure markers are independent of icon overrides. See [icon fitting](rendering.md#component-icons) and [display storage](#display-storage-and-downgrade).

### Indicator contract

Eligible instances support optional `presentation`, `bar_width`, and `bar_style`. Omission means numeric, 8 cells and auto. Backend and both editors share eligibility and validation; unsupported types reject these fields. Versions 1–10 read without rewriting files; the next save uses the existing backup/revision transaction. [Delivery record](history/deliveries/m4-m7-delivery.md).

Current `presentation` accepts `numeric`, `bar` and `adaptive`. Adaptive alternatives retain percentage/direction and complete custom labels and icons; final omission follows existing width and priority rules.

### Group contract

The main display and subagent template support `groups`. Each group has `id`, ordered `member_ids`, `primary_id`, `link_visibility` and `shared_powerline`. Old schemas migrate to empty groups without writes. Shared rules reject overlaps, spacers, noncontinuous references and explicit-row crossings. Copy remaps members; deleting a primary dissolves its group. `group_hidden` is an explicit layout/sample reason. Other interface versions remain unchanged.

<a id="metrics-01"></a>

### Cost rate contract

The optional main `session-cost-rate` type supports optional instance `cost_rate_basis: session|api` (session by omission). Core calculation requires finite nonnegative cost and at least 60,000 ms of the chosen official duration. Units and the estimate marker remain with labels off; source evidence names only the selected denominator. Old display files migrate without enabling this type or rewriting bytes. Other interface versions are in the [CLI reference](../reference/cli.md#protocol-and-schema-versions).

### Gradient contract

Instance options support optional `foreground_gradient` and `background_gradient` arrays. Each is null or 2–5 RGB colors; the CLI's `off` value normalizes to null. Missing fields remain disabled; lower source schemas cannot claim these new fields. Presets expand before persistence. Rendering carries internal paint callbacks through fitting and semantic wrapping; these callbacks never enter the wire format. Existing preview spans remain unchanged.

`PowerlineDraft.row_background_gradient` is optional/null or 2–5 normalized RGB stops, using the same gradient parser and named presets. Global appearance import includes it. Row painting excludes uncolored alignment padding and respects explicit background owners. [Implementation](adaptive-row-scenarios.md).

### Explicit-row alignment / COMPOSITION-03

Main explicit layout supports optional `layout.alignments`:
`[{"id":"summary","columns":[[{"kind":"instance","id":"a"},{"kind":"group","id":"g"}]]}]`.
References resolve to complete main units in current explicit rows; IDs, row uniqueness,
side, ordering and non-overlap are validated before persistence. Older schemas reject
this field. Two-phase layout measures once, retains hidden slots, then draws with
one shared color cursor and observation cache. Width fallback keeps the original
fitting path; explain/diagnose adds `alignment_active` / `alignment_collapsed`
reason codes without changing response envelopes. The Layout manager is generated
from core for both editors; pending manager state crosses the native Client port.

### Draft transfer operations

`review_import` reads the file once, uses the same strict portable/legacy parser,
and returns a complete candidate without locks, backups, collection or writes.
Each change includes `section`, `kind`, `(scope,item_id)`, a canonical `path`,
`before`, `after` and a localized `label`. Sections cover main/subagent selection,
formatting/overrides, layout, output language and the three statusline host
settings. Reordering compares retained IDs, so insertions/deletions alone are not
reported as moves. Display-only imports preserve the supplied draft's host values.

Both editors show expandable sections and candidate sample previews. Enter expands
details, arrows select sections, Page Up/Down scrolls, and Tab switches the preview
scope. A accepts the in-memory candidate into the draft; cancelling keeps the
previous draft. Acceptance does not reread the file or change the opening revision.
Saving remains a separate revision-checked transaction. Interface preferences,
independent host preferences and collection switches are outside portable files.
Section selection retains its explicit global whitelist and complete main/subagent sections. The protocol also provides reviewed visual-style and complete-group reuse through `review_reuse`; see [draft reuse](../DRAFT_HISTORY.md). Unselected state and local source bindings remain intact. See [selective import](#selective-import-contract). The original `import`
operation remains available to matching protocol clients. Reinstall matching
frontend and backend resources after an editor protocol change.

`preset`: payload `{draft,preset}` returns `{draft}` expanded by the shared core. `import`: payload `{draft,path,selection?}` returns a validated `{draft}` without saving; current host options supply defaults for display-only files. `export`: payload `{draft,path,overwrite}` writes a portable file and returns `{path}`. Export is an explicit file action independent of settings Save. These operations do not change installation or the opening revision; subsequent apply uses the original revision. `describe.presets` is generated from the canonical core presets.

### Selective import contract

`import` and `review_import` accept an optional `selection` array alongside `draft` and `path`; `profile_import` accepts optional `draft` and `selection` together. An omitted selection retains the original full-import contract. An empty selection produces an unchanged draft. Unknown/duplicate selections and invalid source references are refused. The existing matching envelope parser runs before the shared selector; no target write occurs until the existing revision-checked apply transaction. Selection and differences share core implementations generated into the native editor.

### Setup and complete appearance contracts

The `display.powerline` object has closed choices and legacy defaults. `describe.options` and `editor_fields` expose block controls and the continuous row background from shared descriptors. The Quick setup browser uses the same preset registry and can change the icon style independently of Powerline. Setup inspects configuration, saves the reviewed display and applies integration through separate services. See [setup implementation](setup-appearance.md).

### Source operations

`sources_read`, `sources_apply`, `source_review`, `source_context`, `source_refresh`, `source_status`, `source_release`, `source_cancel`, `source_diagnose` expose registry management, independent review and cancellable refresh. `sources_apply` checks the registry revision and commits independently. `source_refresh` returns a job without waiting for execution. Display references contain no executable or file path; portable exports clear binding IDs, and selective imports clear them only in imported sections.

`source_release` accepts `{id,owner}` and returns the job after an idempotent single-consumer release; `source_cancel` remains an explicit whole-job cancellation. Jobs preserve origin owner/trigger and carry `consumers:[{owner,expires_at}]`. Applicable automatic leases supply independent interest; only an execution with no interest is cancelled. Jobs v1/v2 remain read-only compatible and running legacy jobs cannot be joined. Both editors share the unresolved-save guard and submitted snapshot; the external TUI uses Ctrl+K for read-only reconciliation. See [correctness interfaces and validation](history/deliveries/correctness-maintenance.md).

Additional source inspection and package operations are `source_inspect`, `source_bindings_review/cleanup`, `source_draft`, `package_execute_start/status/detach` and `package_cleanup_review/apply`. Core defines bounded summaries/pages and shared interaction states; CLI enforces revision, identity, permission and reference rules; platform owns file/process/delete effects. Mod resources are generated from these canonical contracts.

Source registry v4 accepts `settings.branch: null` for GitHub sources, which uses the attached checkout's branch. The GitHub scope still specifies one project or worktree. Saving a following source upgrades the registry under the existing lock and backup transaction. Existing registered strings keep their literal branch semantics, and v3 and later support reviewed command automation. Reads preserve original registry bytes and grants. Job 4 carries bounded execution results, with missing results in jobs 1–3 represented as unknown. The observation, command and runtime versions are listed in the [CLI reference](../reference/cli.md#protocol-and-schema-versions).

For long source histories, mutations under the configuration lock can maintain a [disposable ordering index](../../packages/cli/src/sources/job-directory.ts) in `statusline_runtime/sources/terminal-jobs.json`. Each scan lists the actual job files. A terminal entry can supply its identity and start time only while the file fingerprint matches. The scheduler reopens the selected result and reads each running job, including those shown as timed out. A missing or invalid index falls back to the normal job reader. A slow first scan can span multiple heartbeats. Each heartbeat preserves verified leases and checkpoints any newly verified terminal rows. The scheduler waits for a complete scan before acting on feedback or starting work. If a scan runs out of time, the Runtime can start a [one-shot index reader](../../packages/cli/src/sources/job-index-worker.ts). It checks for a live lease, takes a separate nonblocking lock and proposes only terminal hints. It takes the configuration lock for publication, without executing providers or changing leases. Diagnosis leaves the index untouched. Jobs, leases and current approvals remain authoritative.

GitHub automatic lease and observation identities include the actual branch and commit. Each new applicable checkout has its own schedule. When an in-flight job discovers that its checkout moved, it settles as `context_changed` without publishing an observation or pausing that identity. Fixed-branch mismatches return `mismatch` with reason `branch_mismatch` and the two branch names in `view.fields`. This view is derived from the checkout and source definition before looking for a successful observation.

The shared source summary distinguishes access and automatic permission, attempts, outcomes, usable values, value origin and freshness. Scope inspection checks the approved project before reporting a missing session or lease. CLI `source diagnose --redact` uses a separate projection with stable source states and reasons, omitting private contexts, precise times, values and process output. [Source diagnosis and sharing](../EXTENSIONS.md#readable-operations-and-saved-check-details)
<a id="workflow-02-automatic-policy"></a>

### Automatic policy and lifecycle

The source registry stores local `automatic` policies: `{source_id,enabled,review_revision,interval_seconds,auth_revision}`; v1 reads as an empty policy list without rewriting. Jobs carry `trigger` and `identity`; v1 jobs read as manual. Observation schema remains 1. Runtime v3 provides `source_lifecycle` with `{session_id,epoch,seq,project,host_version,event}` (`tick|end`); v1/v2 observe/read remain supported. Lifecycle dispatch is independent of metric preferences and refuses older lifecycle protocol versions. Policy writes use the existing revision lock; rendering cannot renew leases or start jobs. `source_diagnose.automatic` reports scheduling state and timestamps.

### Package review, execution and cleanup

Package review provides `package_status` (`prefix: string|null`, `offset: nonnegative integer`), `package_review_start` (`owner`, `request`), and `package_review_status` / `package_review_cancel` (`id`, `owner`). A request contains `action` (`check`, `update`, `rollback`, `recover-package`, `restore-config`), `prefix`, `expected_revision`, and nullable `target`, `channel`, `backup_id`, `expected_integrity`. Metadata checks and verified dry runs are distinct. Restoration returns its own file review and does not claim artifact verification.

Status includes the current backend version, installed identity, compatibility reasons, pending operation and at most 16 history records per page. Jobs have version 1 and running/complete/failed/cancelled states. Their temporary files are separate from installation journals. Both editors read progress for a known job with `package_review_status`. After handoff, they use `package_execute_status` through the execution’s retained control entry. Cancellation is owner-bound, and identity or revision changes invalidate review results. Matching frontend/backend resources are required. Other interface versions are in the [CLI reference](../reference/cli.md#protocol-and-schema-versions).

The only cross-version operation during the 36 to 37 transition is a read of `package_execute_status` through the original retained runner. If that runner explicitly rejects the current envelope with `unsupported_protocol`, the editor verifies the execution ID, configuration directory and control entry again before trying the preceding version once. A newer retained runner accepts a previous-version progress read only for its own execution. The ordinary backend rejects mismatched versions. No mutation is retried.

Package execution records have independent version 1 and retained controls. Progress reads never rewrite records; verified process identity distinguishes stopped from unknown. Package-history/pending `running` is `true`, `false` or `null` (unverifiable). Unknown executors retain their records and block recovery/replacement until exit or a different identity is confirmed. Cleanup is revision-bound and conservative. Rollback review compares each stored format, including source registry v4, with the target package's read range before replacement. Use the reviewed configuration recovery flow to restore older bytes when needed.

### Storage review and restore

CLI and both editors share the storage services and result types. IDs identify entries within the resolved Claude directory. The optional prefix selects the installation for package cleanup. Ordinary backup restoration uses the configuration identity and current layout. See the [canonical storage result types](../../packages/core/src/contracts/storage.ts) and [storage command syntax](../reference/cli.md#storage-management).

| Operation | Payload | Result |
| --- | --- | --- |
| `storage_inventory` | `{prefix,offset,id?}` | Inventory, known total and reclaimable logical bytes, pending recovery guidance and up to 16 rows. Prefix is a path or `null`. Offset is a nonnegative integer. With an ID, use offset 0 to read only that row. |
| `backup_review` | `{id}` | Ordinary backup review with the target configuration directory, proposed file changes and a review revision. |
| `backup_restore` | `{id,revision}` | Apply the explicit ordinary backup review and return the outcome and the path of any new backup. |
| `storage_cleanup` | `{prefix,id,revision}` | Remove a reviewed eligible entry and verify removal. Use the row's revision. |

Inventory and restore review are read-only. `incomplete` marks unknown or omitted data and `null` represents an unavailable per-item size. Known totals count overlapping paths once and measure file lengths. For cleanup, the row revision binds the selected item and its protection evidence. Package cleanup acquires the prefix lock before the configuration lock. Other cleanup uses the applicable configuration and publication locks. Recompute ownership and references under those locks immediately before removal.For each attempt to remove a backup or package history entry, check for links and reparse points along its path, recheck the parents in reverse order and verify the entry’s identity and metadata again. Unverified executors, attached controls, active or unresolved transactions, rollback material, required uninstall evidence and unknown files remain protected. The CLI reports a refusal or failed result if it cannot verify the requested removal.

Inventory work is bounded. The estimate covers a deterministic set of verified entries, independent of the current page. A backup marked `review_required` needs a separate lookup by ID. Check its full contents and references before offering an action, then use the returned item revision for cleanup. Unknown data must never turn into a deletion candidate because a read budget ran out.

Each ordinary backup records its action and original target paths in `metadata.json`. A private `.before` holds the exact preceding file bytes. A private, empty `.absent` marker records that the file was absent. New metadata keeps the historical artifact entries and adds a same-order evidence list with snapshot digests, captured file modes when available and optional post-change digests. Verified older backups are readable with their original evidence limits. Neither reading nor mapping a historical target rewrites its snapshot. Current backup metadata versions are in the [CLI reference](../reference/cli.md#protocol-and-schema-versions).

Restore validates the original role and target, then resolves the approved roles to the writable active layout. It binds the review to the backup, the target's content, identity and mode, and relevant binding evidence. The locked commit checks the review again and backs up changed targets. Supported roles cover the user display, Profiles, sources, editor and collector preferences, interface language and shortcuts. Shared `settings.json` changes use a field merge for owned display options and recheck the applicable subagent binding. Source definitions may be restored with current authorization for identical definitions. Newly restored or changed definitions receive a fresh revision and need independent approval for execution and automatic refresh. Their readback fingerprints retain definition, binding, authorization and policy semantics while ignoring only the generated revision identifiers. Internal integration files require their own installation and recovery flows.

An editor keeps storage effects outside display undo. Closing or cancelling a review leaves saved data alone. After a restore that affects the editing target, a clean editor can reload it, and a dirty editor retains its draft and compares against the saved revision. A missing apply response requires read-only reconciliation with the submitted ID and target. See [the editor storage workflow](task-version-review.md#review-and-failure-behavior).

### TypeScript backend binding

The bundled compiled ESM backend implements the [current editor operations](#operation-inventory), including preview spans, plus runtime v3 with v1/v2 observe/read compatibility, `config`, `render`, `render-subagents`, `hook` and `slash-hook`. UI previews and dry-runs preserve the saved files. Direct slash mutations use the same locked configuration service and localize the final block decision in the stored interface language.

For `/statusline-configure`, the application passes `{configDir, backend: LaunchSpec, cwd}` to an injected editor launcher. Results cover updated, already-current, cancelled, interrupted, timed-out and error; recognized commands always block model expansion. Result text is bounded by Unicode characters. The integration selects the native terminal launcher and binds a private result lease to the parent identity, backend argv, configuration and nonce. The save guard is rechecked under the configuration lock after waiting. Tests cover real isolated PTYs, tmux popups and Windows consoles as well as injected launchers.

When a save has been submitted and the editor cannot confirm its result, the terminal session forwards that state through the private result file and launcher to the hook. Do not infer persistence from an exit code, timeout or localized text. A missing confirmation after launch also requires readback. While the editor remains open, use its read-only saved-state check. After exit, reopen the original target before attempting a new save.

Configuration help and parser diagnostics resolve the interface preference before display, including an explicit configuration directory. Literal values after `--` cannot act as help or redirect storage. Machine JSON catalogues and output-language selection remain independent of the interface language. Exact human-wording exceptions are recorded per field in the migration comparator.

Canonical protocol types, catalog and resource generation live in `packages/core` and `tools/generation/resources.ts`. Run `npm run generate` to regenerate and `npm run generate:check` to reject drift. The Python declarations and generator remain frozen comparison evidence under `archive/python`. Do not maintain another catalog or edit generated Mod types. The Mod uses `$.process.run` with argument arrays and JSON stdin; set `CLAUDE_STATUSLINE_NATIVE_EXECUTABLE` to an absolute backend executable if PATH is unsuitable. `CLAUDE_CONFIG_DIR` is passed explicitly when present. No shell interpolation is used.

The TypeScript backend serves runtime protocol 3 with v1/v2 observe/read compatibility through `node packages/cli/dist/src/entry.js runtime --config-dir PATH`. It validates a whole observation batch before writing and emits one JSON response on stdout, with status 2 for invalid observations or unavailable state. Its 1 MiB input limit, duplicate-field rejection, non-finite rejection and preference semantics match the Python boundary. `hook` keeps silent success semantics. Runtime reads never persist binding repair; task/live schemas remain unchanged. TS-04 installation binds both Mods through the shared executable/argv contract.

The Client editor reads descriptions and configuration on its first opening and retains a complete draft and numeric buffers. Preview requests follow the displayed draft or candidate, scenario and effective width. Ordinary redraws reuse preview. Saving sends the baseline revision and updates the committed snapshot on success. The editor preserves the draft during conflict review and checks ambiguous outcomes by reading the submitted target. Confirmed closure invalidates outstanding responses and discards pending edits. Host preference Apply and preference reload use the actual host rows and keep their results independent of display saving. Generated descriptions cover catalog, choices, ranges and capabilities. The bridge rejects incomplete or duplicate catalog entries, unsupported choices and unsafe display text.

## Errors and response handling

| Error code | Meaning and recovery |
| --- | --- |
| `invalid_json`, `invalid_request`, `invalid_configuration` | Fix the malformed envelope, payload or draft; invalid apply input makes no configuration writes |
| `unsupported_protocol`, `unsupported_operation` | Use a matching frontend/backend protocol and supported operation |
| `configuration_conflict`, `profile_conflict` | Definitive save refusal because the configuration or explicit user/profile/project target changed; retain the draft and review the same target before retrying |
| `not_installed` | The main renderer is absent; install the selected backend before saving |
| `ownership_mismatch` | A renderer belongs to another installation or owner; resolve ownership before saving |
| `io_error` | A file operation failed; examine the message and any rollback diagnostic |
| `internal_error` | An unexpected backend failure; inspect stderr |

Errors retain stable `code` and English `message`. `localization` is null or `{key,params,fallback}`. Parameters can contain nested message objects as well as scalar values. Frontends validate this shape and render in their current language while preserving external program details. Decisions use stable codes and keys. `describe` and the machine-readable catalogs retain English baseline metadata.

See [translation architecture and contribution rules](i18n.md).

The bridge rejects malformed or truncated responses, protocol mismatches and nonzero exits, preserving structured backend errors such as conflicts. Process start/refusal errors use `backend_process`; timeout errors use `backend_timeout`. The host process call has a 30-second timeout. The editor displays failures and offers a preview retry; reopening reloads configuration after an opening failure.

## Compatibility and migration

Supported older display files normalize in memory. Reads, previews and import review preserve disk bytes. Explicit saves use ownership and revision checks, backups and atomic transactions. Apply requires the complete current draft returned by read. Old source registries grant no new command or automatic permission, and absent execution results in old jobs remain unknown.

<a id="display-storage-and-downgrade"></a>

### Display storage and downgrade

The editor draft uses the current display format. On disk, `storageDisplay` writes v19 if the label has any custom text or color. With all label fields inherited, the disk format omits `scope_label_style`. It uses v18 for `featured`, `rich` or `compact` icon styles and v17 for the compatible styles. The icon check includes the global option and overrides on every instance in both scopes, including disabled instances. Literal glyphs work in each format. The same rules apply to the user default, each Profile display and the nested display in an export.

Package review checks the target's read range against the stored user display and all Profile displays, including unbound entries. A target that cannot read v19 requires the label overrides to be cleared and saved. For v17, also switch newer icon styles to compatible modes and save. A reviewed restoration can use the original bytes of an available compatible backup. Keep the serialized schema and matching backend and Mod resources together when downgrading. [Package management](../PACKAGE_MANAGEMENT.md) · [CLI version reference](../reference/cli.md#protocol-and-schema-versions)

<a id="candidate-installation-and-recovery"></a>

### Installation and recovery

Installation and package review use the observed npm prefix, Node and CLI paths, version, file inventory and recorded provenance. The shared inspection distinguishes verified identity, missing verification and conflicting records. If two builds have the same version, the review compares the available provenance and, when staged, the actual artifact inventory before replacement. It lists other known Claude configuration roots bound to the same prefix and limits integration writes to the selected root. [Package review](../PACKAGE_MANAGEMENT.md#check-and-review)

Integration preview reports the affected fields and files, including managed skill changes, backup scope, plugin operations and restart requirements. Commit rechecks the reviewed facts before applying file changes and reports completed stages if a host operation fails. Plugin diagnostics distinguish the requested product preference, an explicit host disable, compatibility suspension, registration, session loading and verified use where available.

Native and Runtime evidence is bound to the confirmed resource build and backend launch. A session callback for that integration records loading and first use separately. A stale callback or a callback for an unverified installation leaves the evidence unchanged.

The backend provides `install`, `uninstall`, `doctor` diagnostics and explicit
`recover [--config-dir PATH] [--dry-run]`. File phases use version-1 journals and
hash-bound before-images; interrupted work blocks new configuration writes while
rendering/runtime observations remain available. Recovery validates every target
before restoring bytes/absence/modes, or retains a confirmed committed phase.
Recovery confirms official operation outcomes by observing the actual inventory,
cache hashes and argv binding before advancing the journal.
The binding's refresh intent covers interrupted replacement. The separate plugin preference record preserves explicit host choices across removal and reinstall. These journals are independent of display, UI and runtime wire schemas. For the prior behavior, see the [historical TS-04 candidate recovery evidence](typescript-migration/ts-04/recovery.md). The current recovery entry points are in the [CLI reference](../reference/cli.md#package-management-and-recovery).

A forced takeover records the original main `settings.json` snapshot and binds the takeover proof to the owned `statusLine` in the file transaction. The proof and original backup remain linked when layout changes. A reviewed disconnection can restore only that field after verifying both the original and current binding evidence. A later foreign edit or an unverified snapshot blocks restoration. Normal disconnection and npm package removal follow their own scopes. See [install and uninstall options](../reference/cli.md#installation-and-diagnostics).

<a id="test-scheduler-contract"></a>

## External test scheduler contract

The product owns test discovery, classification, runners and assertions. An external scheduler reads the selected product commit, plans check dependencies, grants resources and independently verifies the executed coverage. Contributors can run the product's npm commands directly. [Source test discovery](testing.md#source-test-discovery) · [Development test schemas](../reference/cli.md#development-test-schemas)

| Record | Meaning |
| --- | --- |
| Product capability declaration | `tools/testing/scheduler-capabilities.json` describes the supported checks, their runners and dependencies, default participation, applicable platforms, progress and resource grants. It can refer to product-owned groups, fixed samples and installed journeys. |
| Build inventory | `dist/typescript/test-inventory.json` records build output paths and maps discovered test sources to compiled files and groups. Source and output paths are relative to the checkout and use forward slashes. Keeping both paths lets a consumer verify new, moved or renamed tests against the selected source and the actual output. |
| Execution evidence | Runners report what actually ran. Source checks can report events for individual cases, official Native checks report host batches, and installed journeys report checks and terminal evidence for the selected candidate. Consumers bind this evidence to the product commit, toolchain, prepared inventory and candidate or host when applicable. |

The declaration's `schema` selects the reader. `required` and `optional` name capabilities, and `checks` lists selectable check IDs. The runner determines the source or candidate prerequisite. `after` adds check dependencies, and `platforms` restricts applicability when supplied. Supported readers can use known checks when an optional extension is unavailable. Missing historical declarations use the corresponding older runner and report format. An unrecognized required capability, malformed declaration or disagreement between the inventory and actual execution leaves the affected scope unresolved. Independently verifiable checks can still finish. Preserve historical receipts with the coverage they certify.

New tests using a supported runner can grow the existing groups. A new check can name a registered `group` with the `focused-test` runner. Define the group as a list of source paths in `groups` and set the check's `default` field if it belongs in the default plan. Changes that alter runner, grant, host or result semantics require matching support before that check can be reported as verified. Maintain the declaration and its execution and verification regressions together.

Use `selectors` for automatic groups. Each rule matches files recursively under its repository-relative `under` directory. An optional `prefix` matches the start of the filename. Explicit members and matching rules are combined without duplicate files. An untracked generated test can identify its tracked generator in the `generated` map.

For live grants, the source and impact runners read `STATUSLINE_PRODUCT_GRANT` or `STATUSLINE_CI_GRANT`. The grant carries `generation` and `workers`. The runner atomically publishes the grant it has read with `running` slots and `remaining` files in `workers-state.json`. Where provided, `work` identifies the phase and counts active and completed files separately. A lower grant limits new starts while work already in flight finishes. [Grant and progress implementation](../../tools/checks/test-workers.ts)

For a supervised Node source run, `STATUSLINE_TEST_EVENTS` identifies a destination for newline-delimited JSON. The records identify the compiled file and report its start, actual case outcomes and final counts. Case IDs are local to the file's execution. Distinguish executed tests from skipped tests and suites, and compare the recorded count with the runner's summary. Dynamically unregistered cases are outside the evidence available from that run. Record absent, incomplete or inconsistent evidence explicitly. [Node source runner](../../tools/typescript/test.mjs)

The product declares the applicable official window sample and installed journeys alongside the source checks. Sample, targeted, local impact, full source and host checks each have their own scope. The capability declaration does not authorize model calls. The [release process](../RELEASING.md#source-bound-ci-evidence-promotion) defines which evidence can be promoted.

<a id="feature-contract-evolution"></a>

## Protocol and schema history

These are introduction versions, rather than replacements for the current contracts above. Delivery records retain complete designs, original sources and acceptance results. Former version-section links remain here and lead to current rules.

| Editor protocol | Display schema | Introduction / current contract |
| --- | --- | --- |
| 18 | 11 | [Indicator contract](#indicator-contract) |
| 19 | 12 | [Group contract](#group-contract) |
| 20 | 12 | [Automatic policy and runtime 3](#automatic-policy-and-lifecycle) |
| 21 | 13 | [Cost rate](#cost-rate-contract) |
| 22 | 13 | [Selective import](#selective-import-contract) |
| 23 | 14 | [Component gradients](#gradient-contract) |
| 24 | 15 | [Explicit-row alignment](#explicit-row-alignment--composition-03) |
| 25 | 15 | [Editor, source and diagnosis correctness (v3.9.2)](history/deliveries/correctness-maintenance.md) |
| 26 | 16 | <a id="appearance-and-diagnosis-protocol-26"></a>[Themes, scenarios and file diagnosis](#configuration-and-sample-explanation-protocol) |
| 27 | 16 | <a id="task-browsing-and-package-review-protocol-27"></a>[Task browsing and package review](#package-review-execution-and-cleanup) |
| 28 | 16 | <a id="source-operations-and-package-execution-protocol-28"></a>[Source maintenance and package execution](#source-operations) |
| 29 | 16 | [Draft history, structural review and reuse](draft-history-and-reuse.md) |
| 30 | 17 | <a id="schema-17-and-editor-protocol-30"></a>[Adaptive indicators and continuous row backgrounds](#appearance-contract) |
| 31 | 17 | [Twelve languages and original acceptance](history/deliveries/language-expansion.md#final-release) |
| 32 | 17 | [Following GitHub sources](#source-operations) |
| 33 | 17 | [Shared shortcut preferences](#ui-preference-and-message-operations) |
| 34 | 18 | [Component icon presets and adaptive decoration](#icon-presets) |
| 35 | 18 | [Per-editor shortcut overrides](#ui-preference-and-message-operations) |
| 36 | 19 | [Main session label style](#main-session-label-contract) |
| 37 | 19 | [Backup and storage review](#storage-review-and-restore) and effective configuration targets |

### Historical v1.3.0 port

v1.3.0 retains JSON protocol v1 and the display schema. External curses and Client save their opening revisions. The internal Mod/Client port uses epochs, increasing sequences, cumulative pending keys and acknowledgements: coalesced frames retain earlier keys and saves execute in order. Snapshots are deep copies; generation numbers reject stale props. This port is not a new CLI/public API.

## Further references

[Architecture](architecture.md) · [Native validation](native.md) · [Capacity and recovery](native-capacity.md) · [Testing](testing.md) · [Extension implementation and validation](extensions.md)

[First-use setup](../SETUP.md) · [Complete schemes](../SCHEMES.md) · [Profiles](../PROFILES.md) · [Task details](../TASK_DETAILS.md)
