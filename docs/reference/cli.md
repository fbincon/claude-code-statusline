# CLI reference

**English** | [简体中文](cli.zh-CN.md)

Use this page for command syntax, options, display fields, configuration formats and current interface versions. Step-by-step workflows are in the [user guide](../USER_GUIDE.md) and [usage demonstrations](../SHOWCASE.md). Values below describe the current package; historical delivery records retain their original versions.

With no subcommand, an interactive invocation opens the reviewed [persistent-installation flow](../SETUP.md#first-entry-and-persistent-npm-installation). It accepts `--prefix`, `--config-dir` and `--dry-run`; ordinary non-TTY entry exits without mutation.

## Contents

- [CLI overview](#cli-overview)
- [Languages](#languages)
- [Installation and diagnostics](#installation-and-diagnostics)
  - [Storage management](#storage-management)
  - [Migrate the installation layout](#migrate-layout)
  - [Repair a preference file](#repair-preferences)
- [Configuration command reference](#configuration-command-reference)
- [Editor shortcut commands](#shortcut-commands)
- [Profiles and projects](#profiles-and-projects)
- [Import, export and reuse](#import-export-and-reuse)
  - [Protected export destinations](#export-destinations)
- [Source management](#source-management)
- [Diagnosis and task inspection](#diagnosis-and-task-inspection)
- [Appearance and display options](#appearance-and-display-options)
- [Display items and scopes](#display-items-and-scopes)
- [Configuration files](#configuration-files)
- [Protocol and schema versions](#protocol-and-schema-versions) · [Development test schemas](#development-test-schemas)
- [Custom configuration directory and environment variables](#custom-configuration-directory-and-environment-variables)
- [Exit codes](#exit-codes)

[Profiles and projects](../PROFILES.md) · [Complete schemes](../SCHEMES.md) · [Draft history and reuse](../DRAFT_HISTORY.md) · [Input diagnosis](../DIAGNOSTICS.md) · [Package management](../PACKAGE_MANAGEMENT.md)

<a id="cli-总览"></a>

## CLI overview

Brackets mark optional arguments; `A|B` means choose one alternative, and `...` means repetition. Uppercase words such as `PATH`, `ITEM`, `ID` and `LANGUAGE` are placeholders. Quote paths and text containing spaces; do not type the syntax markers literally.

```text
claude-statusline [--language LANGUAGE] COMMAND ...
claude-statusline [--language LANGUAGE] [--prefix PATH] [--config-dir PATH] [--dry-run]
claude-statusline --help
claude-statusline --version
```

In Windows PowerShell use `claude-statusline.cmd`; command arguments and output formats are the same. Root `--language` precedes the command. The no-subcommand form reviews persistent installation; ordinary non-TTY entry exits 2 without changing installation or configuration.

### Command index

| Commands | Reference | Purpose |
| --- | --- | --- |
| `setup` | [First-use setup](#first-use-setup-and-complete-schemes) | Preview a display and review Claude Code integration in a guided flow |
| `install / uninstall` | [Installation and diagnostics](#installation-and-diagnostics) | Set up or remove Claude Code integration |
| `configure` | [Installation and diagnostics](#installation-and-diagnostics) | Open the interactive editor in the current terminal |
| `migrate` | [Migrate the installation layout](#migrate-layout) | Preview a layout change, apply it or recover an interrupted migration |
| `update / rollback / recover` | [Package management and recovery](#package-management-and-recovery) | Package review, replacement and recovery |
| `storage` | [Storage management](#storage-management) | Inspect storage and pending recovery, restore an ordinary backup or clear an eligible item |
| `config show / list-items / set-items / enable / disable / order / subagents / set / apply / preset / reset` | [Configuration command reference](#configuration-command-reference) | User-default display and host settings |
| `config item / instance / group / layout / alignment` | [Configuration command reference](#configuration-command-reference) | Type-based options, instance management and layout |
| `config shortcuts` | [Editor shortcut commands](#shortcut-commands) | Inspect, customize and transfer keyboard bindings |
| `config profile / project` | [Profiles and projects](#profiles-and-projects) | Named displays and project bindings |
| `config import / export` | [Import, export and reuse](#import-export-and-reuse) | Full/selective transfer, styles and groups |
| `source` | [Source management](#source-management) | Local source permissions, bindings and refreshes |
| `doctor / diagnose / task show / task view` | [Diagnosis and task inspection](#diagnosis-and-task-inspection) | Installation checks, input diagnosis and saved task evidence |
| `config language / --language` | [Languages](#languages) | Interface and display language choices |

Internal `render`, `render-subagents`, `hook`, `slash-hook`, `ui` and `runtime` interfaces are documented in the [internal commands appendix](../development/README.md#appendix-internal-commands).

### Directory selection and help

An explicit `--config-dir PATH` takes precedence over `CLAUDE_CONFIG_DIR`. With no explicit option, an unset or all-whitespace environment value selects `~/.claude`. An empty or all-whitespace explicit path is an argument error in both `--config-dir PATH` and `--config-dir=PATH` forms. Quote paths containing spaces and preserve any spaces that are part of the actual name.

The selected configuration root may be a symbolic link or Windows junction to an existing directory. Management commands, rendering and hooks use the same resolved root. Link checks still apply within product storage. For `CLAUDE_STATUSLINE_RUNTIME_DIR`, choose a regular directory you own.

Place the option according to the command.
| Command family | Position of `--config-dir PATH` |
| --- | --- |
| `config`, `source` | Immediately after the command, before its action |
| `configure` | Immediately after the command, before target options |
| `setup`, `install`, `uninstall`, `migrate`, `doctor`, `update`, `rollback`, `recover`, `storage`, `diagnose`, `task show/view` | Among that command's options |

```text
claude-statusline config --config-dir "/path/to/claude config" show
claude-statusline source --config-dir "/path/to/claude config" list
claude-statusline configure --config-dir "/path/to/claude config" --user
```

`config --help` lists configuration actions. `config set --help` opens that same overview, and `config shortcuts --help` describes the shortcut subcommands. Use `source --help` to find source and binding maintenance actions. The command reference below gives the full syntax.

### Targets, prerequisites and effects

| Operations | Target and prerequisites |
| --- | --- |
| `config show / list-items` | Read the user-default display and installation identity. `config show` can report the display resolved for a project separately. |
| `config set-items / enable / disable / order / item / instance / group / layout / alignment / set` | Edit the user default. Display edits need no owned main installation; host fields require ownership. Project bindings can also coordinate owned subagent integration, protecting foreign renderers. |
| `config apply / preset / import` | Full application includes host settings and requires owned installation. Supported `--dry-run` forms preview without saving. |
| `configure` | Requires an interactive terminal, valid configuration and owned installation. Defaults to the working directory's resolved Profile; `--user`, `--profile` or `--project` selects the target. |
| `config import --select / --style-from / --groups` | Defaults to the user target; supports explicit user/Profile/project targets. Target writes use the existing ownership and revision rules. |
| `source` | Registration, enablement, binding, manual refresh and automatic policy are separate effects. Display saves/imports cannot grant source execution permissions. |
| `diagnose / task show` | Noninteractive reports use supplied input or existing saved evidence; they do not start collection. Missing evidence can be a successful unavailable report. |

A command that does not save display settings is not a promise of zero filesystem activity: some reads use locks, package dry-runs use temporary staging/npm caches, and enabled JSON sources can publish observation caches. See each command's boundary. Successful operations normally exit 0; handled argument/configuration errors exit 2. Doctor/setup and signals have [specific exit codes](#exit-codes).

## Languages

### Interface language

The compatibility alias `zh-Hant` resolves to `zh-TW` in every language argument and old configuration. Reads do not rewrite files; explicit saves/exports use canonical codes. Regional choices are `zh-TW` (Taiwan) and `zh-HK` (Hong Kong).

`config language show [--json]` reads the shared preference; JSON is `{"schema_version":1,"ui_language":"en"}`, with `ui_language` set to a supported code. `set en|zh-CN|zh-TW|zh-HK|ja|ko|es|fr|de|pt-BR|ru|id` and `reset` save explicitly; reset selects English. The root `--language en|zh-CN|zh-TW|zh-HK|ja|ko|es|fr|de|pt-BR|ru|id` option goes before the command and takes precedence for that invocation without changing storage. With `configure` it controls the initial editor language.

Help text/groups, argument errors and administrative output use the selected language. Command names, argument values, exit codes, catalog JSON remain stable; actual output uses the separate display language. `/statusline-config language show|set|reset` also executes locally on supported hosts. See [language behavior and recovery](../USER_GUIDE.md#interface-language).

### Statusline language

`config set statusline-language en|zh-CN|zh-TW|zh-HK|ja|ko|es|fr|de|pt-BR|ru|id` persists the display language. `config apply --statusline-language en|zh-CN|zh-TW|zh-HK|ja|ko|es|fr|de|pt-BR|ru|id` saves it atomically with other answers, preserving the current value when omitted. Both editors preview draft changes immediately; Save/Cancel governs output language. `config language` and root `--language` control interfaces only.

The current display schema includes required `statusline_language`; current versions and read ranges are in [protocol and schema versions](#protocol-and-schema-versions). Historical v1–v5 reads/imports default to English; presets retain it, export includes it, reset selects English. The legacy wizard reads the current UI preference and maps localized answers to stable codes before one apply. See [usage and downgrade recovery](../USER_GUIDE.md#statusline-language).

## Installation and diagnostics

```text
claude-statusline setup [--config-dir PATH] [--dry-run]
claude-statusline install [--config-dir PATH] [--dry-run] [--expected-revision REV] [--force]
  [--subagent-renderer auto|mod|legacy]
  [--native-editor | --no-native-editor]
  [--experimental-slash-tui | --no-experimental-slash-tui]
  [--native-timing | --no-native-timing] [--live-metrics | --no-live-metrics]
  [--enable-host-plugin native|runtime|agent-rows] ...
claude-statusline uninstall [--config-dir PATH] [--dry-run] [--expected-revision REV]
claude-statusline uninstall [--config-dir PATH] --restore-statusline
  (--dry-run | --expected-revision REV)
claude-statusline configure [--config-dir PATH] [--user | --profile NAME_OR_ID | --project PATH]
```

After installing the npm package, use `setup` to preview a display and review Claude Code integration in a guided flow. Use `install` to configure that integration directly. [First-use setup](#first-use-setup-and-complete-schemes).

| Command | Behavior |
| --- | --- |
| `install` | Merge owned integration into Claude settings; back up actual changes |
| `install --dry-run` | List settings fields, changed files, backups, planned plugin operations, collection choices and restart requirements without writing files or running those host operations |
| `install --subagent-renderer auto\|mod\|legacy` | Save the renderer preference for this installation. `auto` selects the AgentRow Mod where available or the verified command callback. `mod` and `legacy` require the requested integration. |
| `install --force` | Permit replacement of a conflicting main command or same-name skill. With legacy row integration it also permits replacing a third-party subagent command. Plugin identity conflicts require resolving ownership. |
| `install --enable-host-plugin NAME` | Explicitly clear the saved Claude disablement choice for a managed plugin |
| `uninstall [--dry-run]` | Remove or preview removal of owned integration. Retain display settings, preferences, state and backups. |
| `uninstall --restore-statusline` | Remove the integration and restore the reviewed main `statusLine` from a verified forced-takeover backup. Preview first and apply with the printed revision. |
| `doctor` | Check installation, preference permissions and the effective state directories. Report any temporary writability probes. |
| `configure` | Open the Node terminal editor in the current terminal; requires valid settings, installation ownership, TTY input/output, and at least 64×18 |

All commands in this section accept `--config-dir PATH` after the command name. Each pair of `install` preference flags is mutually exclusive.

- `--native-editor` and `--no-native-editor` control the in-session Client on Claude Code 2.1.287+.
- `--experimental-slash-tui` and `--no-experimental-slash-tui` control the stable `/statusline-configure` entry for the external terminal editor on 2.1.258+. The flag names are retained for compatibility.
- `--native-timing` and `--no-native-timing` explicitly control native timing metadata on 2.1.289+.
- `--live-metrics` enables advanced live collection and native timing on 2.1.289+. `--no-live-metrics` turns both off. An explicit timing flag in the same command overrides the timing setting. For example, `install --live-metrics --no-native-timing` enables advanced collection with native timing off.

Explicit flags override saved values, which override defaults. Editors default on. Native timing and advanced live metrics default off. Incompatible or unknown hosts suspend requested integration without discarding its preference. Host-disabled plugins remain disabled. Restart Claude Code after changing integration. See [installation](../USER_GUIDE.md#installation-and-integration), [backups](../USER_GUIDE.md#backups-and-rollback), and [uninstalling](../USER_GUIDE.md#uninstalling).

Installation checks the saved external editor, native editor and collection preferences before applying flags or changing integration. Damaged content or a permission mismatch needs a separate review. A future schema must be read by a compatible version before it can be changed. This applies to `install` with `--dry-run`, explicit switches or `--force`. See [preference repair](#repair-preferences).

To apply an installation or removal preview, keep the same options and replace `--dry-run` with `--expected-revision REV` using the printed revision. The command rechecks the target before committing under lock. A stale review exits 2. If a host operation fails after files were written, the result reports completed stages for recovery. [Installation preview workflow](../USER_GUIDE.md#preview-installation)

For a persistent installation, preview reports the package version, Node and CLI paths, the inventory digest, and recorded source when verified. An existing same-version build conflict requires an explicit reviewed revision for `install`. The existing ownership checks apply separately.

Use `--restore-statusline` only when disconnecting an integration that recorded a forced takeover of the main status line. The preview reports the original backup location and displays the selected value or an excerpt for long values. When applying, keep this flag and the same `--config-dir` and supply `--expected-revision REV`. The uninstaller rechecks the active record, backup and current `statusLine`. A changed field or unverifiable original blocks the operation. Unrelated Claude settings are preserved. Use npm separately to remove the package. See [uninstalling](../USER_GUIDE.md#uninstalling).

<a id="plugin-enablement"></a>

### Plugin enablement

The installer records an explicit Claude plugin disablement separately from product preferences and compatibility suspension. The choice survives ordinary reinstall, upgrade and removal of the integration. Registration, matching source and cache, and evidence from a running session are separate checks.

Use `install --enable-host-plugin native`, `install --enable-host-plugin runtime` or `install --enable-host-plugin agent-rows` to clear the corresponding saved disablement. Repeat the option for different plugins when needed. The product preference and host support still determine whether the installer requests each plugin. The Runtime plugin can also be requested by an approved data source's automatic refresh policy. An explicit enable in Claude takes effect for an already registered plugin.

Claude Code registers a replacement plugin and restores its disabled status in separate operations. If the process stops between them, run `claude-statusline recover --dry-run` and then `claude-statusline recover` for the same configuration directory before retrying installation. During recovery the current backend blocks the affected Runtime observations and automatic source refresh, Native session evidence, or Agent Rows output. Older packages retain their original callback behavior.

### First-use setup and complete schemes

`setup` connects checks, candidate preview and explicit display and integration saves. `--dry-run` is read-only and works without a TTY. Normal non-TTY use exits 2. For a first-time integration, the wizard starts with `featured` icons and lets you try other styles before saving. [Setup](../SETUP.md)

Eight complete schemes define global appearance as well as layout. The six original presets preserve their existing global appearance behavior. [Scheme files and sharing](../SCHEMES.md)

### Slash-command support

To check a command before opening it, supply `help`, `-h` or `--help` as the only argument. The local hooks for `/statusline-config` and `/statusline-configure`, and the registered commands `/statusline-configure-native` and `/statusline-task`, return usage without opening a pane or changing configuration. For example, `/statusline-config help` lists the available actions. Only `/statusline-config` takes configuration actions.

The `/statusline-config` argument parser delegates to the shared configuration parser and supports these 19 top-level actions:

| Actions | Scope |
| --- | --- |
| `show`, `list-items`, `set-items`, `enable`, `disable`, `order` | Inspect or change user-default main items |
| `subagents` | `list-items`, `set-items`, `enable`, `disable`, `order` |
| `set`, `apply`, `item` | Display/host options, one combined save or scoped item options |
| `instance`, `group`, `alignment`, `layout` | Explicit composition, including supported structural dry-run/review flags |
| `preset`, `import`, `export` | Apply or transfer configuration with the same supported flags as the terminal action |
| `language`, `reset` | Interface-language preference or user-default configuration reset |

On Claude Code 2.1.258+ with hooks enabled, these execute locally. Older/unknown hosts or a disabled hook use the skill in a model turn. The no-argument wizard always uses model turns. Pass one action's literal arguments; shell operators and arbitrary terminal commands are not a supported execution interface. A leading `--config-dir` is a terminal option, not a slash action.

Manage `config profile`, `config project` and [`config shortcuts`](#shortcut-commands) in the terminal or editor. A slash request such as `/statusline-config shortcuts reset` returns guidance without changing your bindings. Ordinary slash display changes and the wizard edit the user default. A project binding can still select a named profile. [Choosing an entry point](../USER_GUIDE.md#choose-a-configuration-entry-point).

### Package management and recovery

```text
claude-statusline update [--version EXACT | --channel latest|beta] [--check | --dry-run]
  [--prefix PATH] [--config-dir PATH] [--replace-build] [--yes] [--json]
claude-statusline rollback [--version EXACT] [--check | --dry-run]
  [--prefix PATH] [--config-dir PATH] [--replace-build] [--yes] [--json]
claude-statusline recover [--config-dir PATH] [--dry-run]
claude-statusline recover --package [--version EXACT] [--prefix PATH] [--config-dir PATH]
  [--dry-run] [--yes] [--json]
claude-statusline recover --restore-config BACKUP_ID [--prefix PATH] [--config-dir PATH]
  [--dry-run] [--yes] [--json]
claude-statusline recover --repair-preference KIND [--config-dir PATH] --dry-run
claude-statusline recover --repair-preference KIND [--config-dir PATH] --expected-revision REV --yes
```

| Form | Purpose and restrictions |
| --- | --- |
| `update` | Defaults to the recorded channel or `latest`; exact versions cannot downgrade. `--check` reviews metadata only; `--dry-run` additionally stages and verifies the package. |
| `rollback` | Selects the previous successful artifact for this prefix and configuration directory when the version is omitted. Review an older version or the recorded previous build at the same version. `--check` reviews metadata without downloading the package. `--dry-run` also stages and verifies it. |
| `recover` | Recovers unfinished file/plugin transactions; takes no package/version/JSON options. Preview before applying. |
| `recover --package` | Reviews and resumes a retained package transaction, checking actual installed bytes and executor liveness. |
| `recover --restore-config` | Restores a selected package backup's display/Profile configuration separately; `BACKUP_ID` is the actual `pkg-` plus UUID identifier. Rejects `--version`; source execution permissions stay current. |
| `recover --repair-preference` | Previews and applies a single preference repair. Applying requires the reviewed revision and `--yes`. See [preference repair](#repair-preferences). |

Package `--json` requires `--check` or `--dry-run`. Noninteractive package replacement requires exact `--version`, explicit `--prefix` and `--yes`. If the review reports `replace_build: true`, add `--replace-build` to confirm replacement of the different or conflicting build. Configuration restore requires `--prefix`, `--yes` and the backup ID. Interactive writes present a review and require confirmation unless `--yes` is supplied. `--prefix` selects the persistent npm installation, independently of `--config-dir`.

Package reviews expose installation evidence under `installation`, target build evidence under `target_build` and the staged plan under `changes` when integration is planned. `unchanged: true` requires a verified build match. A metadata check can report `unverified` for a target with the same version. [Build comparison and shared prefixes](../PACKAGE_MANAGEMENT.md#check-and-review)

<!-- docs-example: cli-recover -->
```text
claude-statusline recover --dry-run
```

This ordinary recovery preview reports retained transactions, or that none exist, without applying recovery. Package checks may use registry/network access and normal npm caches; dry-run does not change the target installation/configuration. [Full review and recovery workflows](../PACKAGE_MANAGEMENT.md).

### Storage management

```text
claude-statusline storage [--config-dir PATH] [--prefix PATH] [--offset N | --id ID] [--json]
claude-statusline storage restore BACKUP_ID [--config-dir PATH] --dry-run [--json]
claude-statusline storage restore BACKUP_ID [--config-dir PATH] --apply --expected-revision REV [--json]
claude-statusline storage cleanup ID [--config-dir PATH] [--prefix PATH] --dry-run [--json]
claude-statusline storage cleanup ID [--config-dir PATH] [--prefix PATH] --apply --expected-revision REV [--json]
```

Use the returned entry ID, which can include a layout prefix such as `legacy:` or `current:`. The ID selects a record within the chosen Claude directory. The default inventory offset is zero and each page contains up to 16 items. `--id ID` returns at most one matching row while retaining the overall capacity totals and recovery information. Supply the same `--prefix PATH` when reviewing and applying cleanup of a package record. Ordinary backup restoration and cache cleanup can use the selected Claude directory alone.

To restore an ordinary backup, select a row with `restorable: true`. Substitute its `id` for `BACKUP_ID` and the preview's `revision` for `STORAGE_REVISION`.

<!-- docs-example: cli-storage-restore -->
```text
claude-statusline storage --json
claude-statusline storage restore BACKUP_ID --dry-run --json
claude-statusline storage restore BACKUP_ID --apply --expected-revision STORAGE_REVISION --json
```

For cleanup, preview `storage cleanup ID --dry-run` and check `removable`. Apply with `--apply --expected-revision REV` using the selected row's revision. The inventory's top-level revision describes the whole snapshot. A stale review or a protection condition refuses the action. Inventory and previews preserve saved data.

| JSON form | Result |
| --- | --- |
| Inventory | `version`, `config_dir`, `prefix`, `revision`, `offset`, `total`, `total_bytes`, `reclaimable_bytes`, `incomplete`, `recovery` and `rows`. Totals count known logical bytes. `incomplete` indicates missing sizes or unfinished verification. An exact lookup can return `absent_id` when the tool verifies that the requested item is absent. |
| Inventory row or cleanup preview | `id`, `revision`, `kind`, `name`, `owner`, `path`, `bytes`, `created_at`, `references`, `reasons`, `removable` and `restorable`. Unavailable size or time is `null`. |
| Restore preview | `version`, `id`, `revision`, `config_dir`, `legacy`, `preserved_count`, `files` and `warnings`. File rows show the target, role, backup state, proposed operation, current and proposed fingerprints, and fields to merge. |
| Applied restore or cleanup | `version`, `id`, `action`, `changed` and `backup_dir`. A changed restore returns the new backup path. |

Handled errors with `--json` exit 2 and return `error` with `code`, `message` and `localization`.

For large collections the reclaimable estimate covers only verified items. When a row has the reason `review_required`, run `storage --id ID --json` for a full check and use the newly reviewed item revision.

If a cleanup result is missing, query `storage --id ID --json` using the original configuration directory and prefix. A complete result with no match, or an empty result with an `absent_id` equal to the selected ID, confirms that the item is no longer listed. After an unconfirmed restore, run the same restore preview and compare its `current` file fingerprints with the previous preview's `proposed` file fingerprints. An incomplete result calls for further inspection before submitting another write.

The `recovery` entries show the operation, reasons and arguments for a separate recovery preview. Use `recover --restore-config` for package display and Profile snapshots. See [backups and storage](../PACKAGE_MANAGEMENT.md#backups-and-storage) for protection rules and the editor workflow.

<a id="migrate-layout"></a>

### Migrate the installation layout

```text
claude-statusline migrate [--config-dir PATH] [--to current|legacy] [--runtime-dir TARGET]
  [--dry-run | --apply | --expected-revision REV --yes] [--json]
claude-statusline migrate (--resume | --rollback) [--config-dir PATH]
  [--dry-run | --apply | --expected-revision REV --yes] [--json]
```

The default previews migration to `current`, the layout under `claude-statusline/`. `--to legacy` prepares the old paths from current data. `--apply` prompts in a terminal after displaying the review. For a script, use the exact preview revision and the same operation options. Supply `--config-dir PATH --expected-revision REV --yes` explicitly, including when using the default directory.

<!-- docs-example: cli-migrate-layout -->
```text
claude-statusline migrate --dry-run --json
```

`--json` emits machine-readable results for preview and revision-confirmed application. A successful review includes `schema_version: 1`, `from`, `to`, `entries`, `conflicts` and `expected_revision`. A blocked or changed review exits 2 with `error` and `conflicts`. An interrupted operation can also return a `recovery` command and phase.

Use `--resume` to finish an interrupted migration or `--rollback` to restore the verified previous state. Preview the chosen operation again. When the migration involves plugins, use the installation bound to that Claude directory so it can verify the existing integration.

The command defaults to keeping the runtime override at its existing location. With `CLAUDE_STATUSLINE_RUNTIME_DIR` set to the existing external root, `--runtime-dir TARGET` reviews relocation. Select a separate path whose parent already exists. The target must be empty or absent and must be separate from the source and Claude configuration roots.

After a successful move, set the environment variable to the target for subsequent launches. The source retains the original data and the shared locks. Keep it mounted, readable and writable for lock access, including when the target is on another volume. Runtime writes stop if the source cannot be verified. [Migration walkthrough](../USER_GUIDE.md#migrate-installation-layout)

<a id="repair-preferences"></a>

### Repair a preference file

Use the `KIND` that matches the path in the diagnostic.

| `KIND` | Repair available |
| --- | --- |
| `external-editor` | Damaged content or incorrect permissions |
| `native-editor` | Damaged content or incorrect permissions |
| `collection` | Damaged content or incorrect permissions |
| `ui-language` | Incorrect permissions on a supported preference |
| `shortcuts` | Incorrect permissions on a supported preference |

Use the file path for the active layout. [Configuration paths](#configuration-files)

This example previews repair of the native editor preference. If you use a custom configuration directory, add `--config-dir PATH`.

<!-- docs-example: cli-repair-preference -->
```text
claude-statusline recover --repair-preference native-editor --dry-run
```

Review the target, proposed replacement or permission change and backup location. Repairing damaged content sets every option in the selected file to off. Permission-only repair sets the mode to `0600` on Linux and macOS while preserving the original bytes. Windows uses inherited ACLs.

Use `config language set LANGUAGE` or `config language reset` for damaged UI language content. To repair damaged shortcut content, use `config shortcuts reset` for the full map or review an import before applying `config shortcuts import PATH --overwrite`.

If you accept the preview, run the command it prints with `--expected-revision REV --yes`. The write rechecks the target, content and permissions before backing up and replacing the file. Run the preview again if these change. A newer schema, an unsafe file or an unfinished file transaction prevents repair. Use a compatible version for newer schemas and ordinary `recover --dry-run` to review unfinished transactions.

The repair applies to the selected preference file. To apply repaired editor or collector choices to Claude, run `install` for the same configuration directory. See [installation troubleshooting](../USER_GUIDE.md#repair-installation-preferences).

<a id="配置命令详解"></a>

## Configuration command reference

The operations listed in [slash-command support](#slash-command-support) also accept `/statusline-config` in Claude Code. Use the terminal or an editor for profiles, projects and shortcuts. The following example switches colors off.

```bash
claude-statusline config set colors off
```

is equivalent to:

```text
/statusline-config set colors off
```

### `config show`

Shows the **user-default display**, Claude Code host settings, the configuration path, whether the current executable owns `statusLine.command`, and subagent row preferences and integration. Text output also shows which saved display the working directory resolves to. The target summary names the matching project root and Profile or explains the fallback. It identifies the host fields shared across Profiles and when saved display changes take effect.

```text
claude-statusline config show [--target-summary] [--project PATH] [--json]
```

The following excerpt shows the user-default fields for a five-item display with an English interface.

```text
Scope: user
Config: /home/user/.claude/claude-statusline.json
Installed: yes
Items: model-with-effort, current-dir, git, context-remaining, task-timer
Colors: on
Palette: default
Theme: classic
Powerline separator: ascii
Directory style: home
Separator style: classic
Scope labels: when-subagents
Statusline language: en
Subagent items: status-elapsed, name, model-with-effort, context-remaining, task
Custom subagent rows: on
Subagent statusline: owned
Padding: 0
Refresh interval: 1
Hide Vim mode indicator: no
```

Effective configuration does not require a display configuration file to exist on disk: if `claude-statusline.json` has not been created, `show` displays the built-in defaults.

Use JSON output for scripts or automation:

```bash
claude-statusline config show --json
```

The top-level JSON `installed` indicates whether the invoked backend owns the main `statusLine.command`. Under `subagent_statusline`, `enabled` is the display preference, and `installed` and `state` describe row integration. `owned`, `absent`, `foreign` and `unsupported` describe legacy or host availability. `standby` means the old command still serves rows during migration. For the Mod, `mod-pending` awaits a session, `mod-loaded` records a session load and `mod-verified` records a successful batch. If the session evidence is unreadable, `state` is `mod-unverified` and `doctor` reports the error. The diagnostic also reports restrictions and the most recent session load and first-batch verification independently for this host and installation.

Use `--target-summary` or `--project PATH` to include `target_summary` and `review_revision` in the JSON snapshot. The top-level display and host fields describe the user default and its shared host settings. `target_summary.project` describes the saved display resolved for the specified project or the current working directory. Use the opaque revision when applying decisions made from this snapshot. [Review and save answers](#config-target-review)

### `config list-items`

List all supported display items and their current enabled state:

```bash
claude-statusline config list-items
```

`[x]` means enabled and `[ ]` means disabled. The list follows fixed catalog order, not current rendering order; see `Items` in `config show` for rendering order.

Machine-readable output:

```bash
claude-statusline config list-items --json
```

Each JSON item contains:

- `id`: the stable identifier passed to other commands.
- `description`: a description of the display item.
- `default_enabled`: ten main metrics are `true`; other catalog types are `false` (opt-in).
- `enabled`: whether at least one instance of this type is enabled.
- `position`: the zero-based position when exactly one instance of this type is enabled, otherwise `null`.

The shared catalog also returns `scope`, `label`, `group`, `sources`, `examples`, `default_position`, `minimum_version`, `minimum_version_status`, `format_options`, `excludes`, and `unavailable_reasons`. Version metadata identifies a capability, not evidence of received data. The subagent catalog has 15 metrics plus text and spacer types, with five metrics enabled by default.

### `config set-items [ITEM...]`

Replace the entire enabled set at once and save argument order as display order:

```bash
claude-statusline config set-items model-with-effort current-dir git task-timer
```

All items not listed become disabled. This is useful for defining a minimal status line from scratch.

For a type-based display, an empty item list clears the main selection.

```bash
claude-statusline config set-items
```

The integration, hooks and subagent selection remain in place. Use `config subagents set-items` to clear the subagent selection. Restore the main selection with `enable` or another `set-items`.

Unknown and duplicate items are rejected without writing files:

```bash
# Error: clock is not a supported item
claude-statusline config set-items model-with-effort clock

# Error: git appears twice
claude-statusline config set-items git git
```

### `config enable ITEM...`

Enable one or more items:

```bash
claude-statusline config enable tokens task-timer
```

In a simple automatic layout, previously disabled items move to the end in argument order. Explicit main layouts keep the position of an existing item when enabling it. Already enabled items appear once and keep their positions.

### `config disable ITEM...`

Disable one or more items, preserving the relative order of the remaining items:

```bash
claude-statusline config disable spend-limit tokens
```

Disabling a valid item that is already disabled is idempotent and does not affect other items.

### `config order [ITEM...]`

Change only the order, retaining the enabled set:

<!-- docs-example: cli-order -->
```text
claude-statusline config set-items model-with-effort current-dir git task-timer
claude-statusline config order git current-dir model-with-effort task-timer
```

Arguments must contain every currently enabled item exactly once. Missing or extra items, currently disabled items, and duplicates all cause failure.

In an explicit main layout, reordering keeps breaks at their row-start instances or groups. This also applies to `set-items` and `apply --items` when they change the main selection. [Explicit row boundaries and script compatibility](../COMPOSITION.md#explicit-row-boundaries)

Inspect the current set before reordering:

```bash
claude-statusline config set-items model-with-effort current-dir git context-remaining task-timer
claude-statusline config show
claude-statusline config order model-with-effort git current-dir context-remaining task-timer
```

An empty `config order` argument list is valid only when the enabled set is empty:

```bash
claude-statusline config order
```

### `config subagents ...`

Subagent rows have independent item commands with the same semantics as the main line's `list-items`, `set-items`, `enable`, `disable`, and `order`:

```bash
claude-statusline config subagents list-items --json
claude-statusline config subagents set-items status-elapsed name model-with-effort context-remaining task
claude-statusline config subagents enable tokens current-dir
claude-statusline config subagents disable task
claude-statusline config subagents order status-elapsed name model-with-effort context-remaining tokens current-dir
```

With no enabled subagent instances, `render-subagents` still emits valid NDJSON for every valid task ID, but with empty `content`, causing Claude Code to hide the custom row.

`status-elapsed`, `status`, and `elapsed` can appear together. Use `config subagents set-items status-elapsed status elapsed` to configure all three in that order.

### Instance management

`config instance main|subagent` supports `list [--json]`, `add TYPE_ID [--after ID] [--text TEXT]`, `copy ID`, `remove ID`, `enable ID`, `disable ID`, `move ID --before|--after ANCHOR`, and `set ID OPTION VALUE`. Add/copy return the new ID. `config layout --by-instance explicit ROW...` uses comma-separated instance IDs, including all configured disabled instances, in exactly the configured order.

Subagent `model-with-effort` and `effort` instances default to `effort-fallback session`. Use this command to turn it off for the default `model-with-effort` instance.

```text
claude-statusline config instance subagent set model-with-effort effort-fallback off
```

Use `config instance subagent list` to find the ID of a standalone `effort` instance or a copy. Set that instance's value to `off` to disable fallback or `session` to enable it again. [Effort sources and time limits](../DISPLAY_ITEMS.md#session-effort-fallback)

Use instance IDs to address a specific copy or a text or spacer instance. Type-based `item`, `enable` and `disable` reject ambiguous types. Legacy bulk selection, order and layout operations reject repeated types, text and spacers. The type catalog JSON includes `instance_ids`, `enabled_instance_ids` and `instance_only`. See [composition](../COMPOSITION.md) for complete examples.

When a unique metric is toggled in an explicit layout or a composition, its position and spacer side are retained. Historical append-on-enable order applies to simple automatic type selections. Use `config instance ... enable|disable` to preserve positions consistently.

### Group operations

`config group main|subagent list|create|set|copy|move|ungroup` manages continuous instance groups. Create requires `ID --members ID,ID --primary ID`; optional `--linked on|off` and `--powerline on|off` select presentation. Move requires one of `--before ID` or `--after ID`. [Examples and invariants](../COMPOSITION.md#component-groups).

```text
claude-statusline config group main|subagent list [--json]
claude-statusline config group main|subagent create ID --members ID,ID --primary ID
  [--linked on|off] [--powerline on|off]
claude-statusline config group main|subagent set ID members|primary|linked|powerline VALUE
claude-statusline config group main|subagent copy ID
claude-statusline config group main|subagent move ID (--before ID | --after ID)
claude-statusline config group main|subagent ungroup ID
```

`members` uses comma-separated instance IDs, `primary` one member ID, and `linked`/`powerline` use `on|off`. Groups must remain continuous. Mutations use the user default; supported structural review flags are described under alignment.

<a id="explicit-layout-command"></a>

### `config layout auto|explicit [ROW...]`

When you specify only enabled items, an existing break before a disabled instance can still mark the requested row. To control the placement of disabled items exactly, supply all instance IDs with `--by-instance`.

Automatic mode wraps as before. Saved explicit rows contain all configured instance IDs, including disabled instances, in configured order. If the input lists only the enabled instances in their current order, the compatibility path splits at the requested row starts and keeps disabled instances in sequence. If a row starts at the first enabled member of a group, the break goes before the whole group. A request to split a group is refused. The example uses this path after selecting three types. With enabled instances present, omitting rows creates one explicit row containing all configured instances.

<!-- docs-example: cli-layout -->
```text
claude-statusline config set-items model current-dir context-used
claude-statusline config layout explicit model,current-dir context-used
claude-statusline config layout auto
```

An explicit row fits within its width by applying item width limits and lower-priority omission. It never adds continuation rows. Use this command to change the row breaks explicitly. Instance and group moves keep each existing break with its row-start instance or group. [Composition rules](../COMPOSITION.md#explicit-row-boundaries) · [Powerline width fitting](../APPEARANCE.md#block-controls-and-line-colors)

### Main-row alignment

`config alignment list`, `config alignment set ID --columns 'instance:A,instance:B;group:C,group:D'`, and `config alignment remove ID` manage stable corresponding-column references. Commas join one column, semicolons separate columns. Structural instance/group/layout commands refuse unapproved alignment repairs. Run `--dry-run`, inspect the valid candidate, then repeat with its `--expected-revision` and exact comma-separated `--accept-alignments` IDs. Invalid candidates, changed revisions and mismatched approvals leave saved configuration unchanged. [Example](../COMPOSITION.md#align-corresponding-columns-across-main-rows) · [Editor review and cancellation](../DRAFT_HISTORY.md#structural-edits-and-alignment).

### `config set OPTION VALUE`

Change a single display or Claude Code host option:

```bash
claude-statusline config set colors off
claude-statusline config set palette ansi
claude-statusline config set directory-style project-relative
claude-statusline config set separator-style compact
claude-statusline config set padding 2
claude-statusline config set refresh-interval 5
claude-statusline config set hide-vim-mode-indicator on
claude-statusline config set subagent-statusline off
claude-statusline config set scope-labels when-subagents
claude-statusline config set statusline-language zh-CN
```

Display options can be configured before installing the status line. Host options `padding`, `refresh-interval`, and `hide-vim-mode-indicator` modify `settings.json/statusLine`, so they require the current status line to be managed by this `claude-statusline` executable. Otherwise, writes are rejected to protect other implementations.

`subagent-statusline` saves whether the display configuration uses custom rows. Turning it off leaves the rows to the host or another renderer. A bound project Profile can still request custom rows for that project. If every configuration had rows turned off at installation, run `install` after first enabling them to set up the Mod. On a host with a verified legacy callback, `auto` can use the command in the meantime. Choose the integration for the installation with `install --subagent-renderer`.

See [display and host options](#display-and-host-options) for all valid `set` values.

<a id="config-item-mainsubagent-id-option-value"></a>

### `config item main|subagent TYPE_ID OPTION VALUE`

Pass a display item type ID for the chosen scope. If the known type has no instance yet, the command creates it disabled. When a type has multiple instances, find the intended instance with `config instance main|subagent list` and edit it with `config instance main|subagent set ID OPTION VALUE`.

```text
claude-statusline config item main model label Model
claude-statusline config item main model priority 100
claude-statusline config item main current-dir max-width 32
claude-statusline config item subagent task max-width none
```

`label`/`icon` accept text up to 256 code points without control characters; `inherit` clears an override and an empty string suppresses the label/icon. `priority` accepts 0–100 (default 50); `max-width` accepts 2–10000 or `none`. The seven formatting keys accept values or `inherit` only on compatible component types; see the [scoped option table](#scoped-instance-options). Width counts terminal columns, including CJK and combining characters.

`foreground`/`background` accept `inherit`, `default`, `ansi:0`–`ansi:255`, or quoted `#RRGGBB`. `visibility` accepts `always` plus the rule supported by that scoped item; `visibility-threshold` is an integer 0–100 (default 70) and applies only to usage rules. Conditions use raw used percentages independently of warning colors. See [supported rules and color precedence](../APPEARANCE.md).

### `config apply`

Submit the complete display and host configuration together. The no-argument wizard uses this after collecting all answers; it is also useful for scripted deployment:

Linux / macOS (Bash):

```bash
claude-statusline config apply \
  --items model-with-effort current-dir git context-remaining task-timer \
  --subagent-items status-elapsed name model-with-effort context-remaining task \
  --subagent-statusline on \
  --scope-labels when-subagents \
  --statusline-language en \
  --colors on \
  --palette default \
  --directory-style home \
  --separator-style classic \
  --padding 0 \
  --refresh-interval 1 \
  --hide-vim-mode-indicator off
```

Windows PowerShell:

```powershell
claude-statusline.cmd config apply `
  --items model-with-effort current-dir git context-remaining task-timer `
  --subagent-items status-elapsed name model-with-effort context-remaining task `
  --subagent-statusline on `
  --scope-labels when-subagents `
  --statusline-language en `
  --colors on `
  --palette default `
  --directory-style home `
  --separator-style classic `
  --padding 0 `
  --refresh-interval 1 `
  --hide-vim-mode-indicator off
```

`--items`, color, palette, directory, separator, and all three host-setting arguments are required. `--subagent-items`, `--subagent-statusline`, and `--scope-labels` are optional and retain current values when omitted; the TUI and wizard submit all fields. Both `--items` and `--subagent-items` accept empty lists. The command validates all values first, then updates `claude-statusline.json` and `settings.json` under the same lock and backup; it attempts transaction rollback if any later write fails.

Because `apply` includes host settings, run `claude-statusline install` first.

<a id="config-target-review"></a>

For a save based on several decisions, read the target summary and pass its `review_revision` as `--expected-revision REV`. If you use `--project PATH`, supply the same path when reading and applying. Otherwise run both commands from the same working directory. Use the same Claude configuration directory for both. Apply checks the reviewed configuration, project resolution and bindings under the configuration lock. After a conflict, review the new snapshot and your choices together before retrying. The display write always targets the user default. A project bound to a named Profile keeps that display.

Replace `/absolute/project` with an existing project directory and `REVIEW_REVISION` with the value from the first command. This example saves one main item, disables colors and uses the directory basename in the user default.

<!-- docs-example: cli-config-target-review -->
```text
claude-statusline config show --target-summary --project /absolute/project --json
claude-statusline config apply --project /absolute/project --expected-revision REVIEW_REVISION --items model-with-effort --colors off --palette default --directory-style basename --separator-style classic --padding 0 --refresh-interval 1 --hide-vim-mode-indicator off
```

### `config preset NAME [--dry-run]`

The six original presets are `minimal`, `developer`, `monitoring`, `multi-agent`, `left-right`, and `repeated-metrics`. They replace the selected items, layout, subagent item defaults and item overrides. They use short model names and compact numbers, and prioritize the information relevant to each preset's purpose. They preserve colors, palette, theme, Powerline glyph, directory and separator styles, scope labels, host settings and current subagent enablement. `multi-agent` hides completed rows, limits custom subagent rows to six and sets the task label width limit to 48 cells.

```text
claude-statusline config preset developer --dry-run
claude-statusline config preset developer
```

The same command accepts the eight [complete schemes](../SCHEMES.md), which also set global appearance. All choices retain output language and independent collector/source permissions.

`--dry-run` validates and prints a draft without saving. Actual preset application includes host settings, so requires the current CLI to own installation.

### `config reset`

Restore this tool's default display and host settings:

```bash
claude-statusline config reset
```

This command:

- Deletes `claude-statusline.json`, allowing the renderer to use the built-in display defaults, including `legacy` icons.
- If this tool is installed, restores `padding=0`, `refreshInterval=1`, and `hideVimModeIndicator=false`. Optional fields set to defaults are removed from `settings.json`.
- Preserves `statusLine.command`, this tool's hooks, the personal skill, runtime state, and caches.

`reset` also handles corrupted `claude-statusline.json`, making it the simplest recovery when configuration JSON cannot be parsed.

`reset` changes only the user-default display and applicable host fields. It preserves the Profile library, project bindings and independent source permissions. A bound project can therefore keep rendering its named Profile after a reset; inspect it with `config project resolve PATH --json`.

<a id="shortcut-commands"></a>

## Editor shortcut commands

`config shortcuts` works with the keyboard preferences for the selected Claude configuration directory. It runs from the terminal without an owned statusline installation and leaves the display configuration and Profiles intact. To select a directory, put `--config-dir PATH` between `config` and `shortcuts`. See the [file format](#editor-shortcut-preferences) and [interactive shortcut settings](../EDITORS.md#customize-keyboard-shortcuts).

<!-- docs-example: cli-shortcuts-syntax -->
```text
claude-statusline config shortcuts show [ACTION] [--json]
claude-statusline config shortcuts check [PATH] [--json]
claude-statusline config shortcuts set ACTION KEY [--scope shared|terminal|native] [--dry-run] [--expected-revision REV] [--json]
claude-statusline config shortcuts reset [ACTION] [--scope shared|terminal|native] [--preset] [--dry-run] [--expected-revision REV] [--json]
claude-statusline config shortcuts import PATH [--overwrite] [--dry-run] [--expected-revision REV] [--source-revision REV] [--json]
claude-statusline config shortcuts export PATH [--overwrite] [--json]
```

| Subcommand | Operation |
| --- | --- |
| `show [ACTION]` | Lists action IDs and their effective keys. An action ID such as `save` limits the report to that action and shows its keys by editor and page. |
| `check [PATH]` | Checks the saved preferences when the path is omitted. With a path, it validates the separate file as an import source. |
| `set ACTION KEY` | Adds or replaces an override. The default scope is `shared`. Use `terminal` for the external editor or `native` for the in-session Client. |
| `reset [ACTION]` | Removes the matching overrides. An action alone clears it from all scopes. A scope alone clears that scope. Both arguments remove the single override so it can inherit again. With neither argument, reset restores all presets. |
| `reset ACTION --scope SCOPE --preset` | Forces that editor's preset even when a shared override exists. Give an action and use `terminal` or `native` as the scope. |
| `import PATH` | Replaces the entire shortcut map. If the existing file would change, the replacement requires `--overwrite`. |
| `export PATH` | Exports the saved overrides as a separate preference file after a warning-free read. An existing export destination requires `--overwrite`. |

Key spelling is case-insensitive for letters and named keys. Assignments are checked against the affected editors and pages. Quote keys and paths that contain shell metacharacters or spaces.

### Validate and preview

For `set`, `reset` and `import`, `--dry-run` validates the complete candidate without saving. The text preview shows key changes and the target revision. With `--json`, it reports the proposed `schema_version` and `bindings`, `dry_run: true`, `changed`, `requires_overwrite` and `expected_revision`. The revision is the target file's SHA-256 in lowercase hexadecimal, or JSON `null` if the file is absent. Pass that value as `--expected-revision REV` during apply. Use the word `absent` on the command line for a missing file. `show --json` provides the same current revision as `revision`. Successful writes report the resulting `revision` alongside the pre-write `expected_revision`.

Replace the example directory with an existing test directory without a shortcut preference file. After the final step, Save uses `Z` in the terminal and the Client preset `S` in the session.

<!-- docs-example: cli-shortcuts-edit -->
```text
claude-statusline config --config-dir "/path/to/shortcut config" shortcuts show save --json
claude-statusline config --config-dir "/path/to/shortcut config" shortcuts check --json
claude-statusline config --config-dir "/path/to/shortcut config" shortcuts set save z --dry-run --expected-revision absent --json
claude-statusline config --config-dir "/path/to/shortcut config" shortcuts set save z --expected-revision absent --json
claude-statusline config --config-dir "/path/to/shortcut config" shortcuts reset save --scope native --preset --json
claude-statusline config --config-dir "/path/to/shortcut config" shortcuts show save --json
```

### Export and import after review

Use a separate UTF-8 JSON file. Import and `check PATH` accept shortcut files up to 16 KiB in supported schemas. They reject invalid maps, duplicate members and conflicting keys and validate the file without compatibility cleanup. Import protects the live shortcut file and the `backups` folder of the selected configuration directory. Shortcut export uses the [shared destination checks](#export-destinations), even when exporting for use in another configuration directory.

Export from the previous example and import into a second test directory that already has a different shortcut map. Choose a fresh export filename. Before running the final line, replace `TARGET_REV` with the preview's `expected_revision` and `SOURCE_REV` with its `source_revision`. For an absent target file, use `absent`. The source revision is the SHA-256 of the import file's bytes. `check PATH --json` also returns it. The human-readable check and import preview show the value to pass with `--source-revision`. A changed target or source revision requires a new review.

<!-- docs-example: cli-shortcuts-transfer -->
```text
claude-statusline config --config-dir "/path/to/shortcut config" shortcuts export "./shortcut backup.json" --json
claude-statusline config --config-dir "/path/to/target shortcut config" shortcuts check "./shortcut backup.json" --json
claude-statusline config --config-dir "/path/to/target shortcut config" shortcuts import "./shortcut backup.json" --dry-run --json
claude-statusline config --config-dir "/path/to/target shortcut config" shortcuts import "./shortcut backup.json" --overwrite --expected-revision TARGET_REV --source-revision SOURCE_REV --json
```

### JSON replies and exit status

With `--json`, a shortcut command result is one JSON object on stdout. In `show`, `effective[ACTION][EDITOR][CONTEXT]` contains the array of accepted keys, including contextual fallbacks. Check `warning` as well as the exit status. `show` exits 0 when it can display a compatible or preset map with a warning. An unconfirmed read exits 2. `check` against saved preferences reports `valid: false` and exits 2 for any warning. An absent preference file is valid and uses presets. A successful `check PATH` also reports `valid: true` and returns the validated shortcut map.

Rejected shortcut requests report `error` with `code`, `message` and `localization`, and exit 2. The localization can be `null`. A file with a compatibility warning can be replaced through a full reset or an explicit import after review. Newer schemas and unconfirmed reads block writes until resolved. A preview with `requires_overwrite: true` is a successful review. The write still requires explicit `--overwrite`.

## Profiles and projects

Place `--config-dir PATH` after `config` and before `profile`/`project`. All forms below accept `--json`. `NAME_OR_ID` resolves an existing Profile; a save/rename/new-import name is a human name.

```text
claude-statusline config profile list [--json]
claude-statusline config profile save NAME [--overwrite] [--bind PATH] [--json]
claude-statusline config profile rename NAME_OR_ID NEW_NAME [--json]
claude-statusline config profile delete NAME_OR_ID [--json]
claude-statusline config profile preview NAME_OR_ID [--width N] [--scenario SCENARIO] [--json]
claude-statusline config profile activate NAME_OR_ID [--json]
claude-statusline config profile import PATH [--name NAME] [--overwrite] [--dry-run] [--json]
claude-statusline config profile export NAME_OR_ID PATH [--overwrite] [--json]
claude-statusline config project list [--json]
claude-statusline config project bind PATH NAME_OR_ID [--overwrite] [--json]
claude-statusline config project unbind PATH [--json]
claude-statusline config project resolve [PATH] [--json]
```

`save` copies the saved user default; `activate` copies a Profile into that default without creating a project binding. Names are case-sensitive, trimmed/NFC-normalized, 1–128 Unicode code points, without controls. Overwriting a name, binding or export destination requires `--overwrite`; bound Profiles cannot be deleted. `resolve` defaults to the working directory, selects the deepest matching registered root and explains fallback. Mutations retain locks, backups, revision and integration-ownership checks.

Preview is read-only. Width defaults to 120 and ranges from 2 to 10000. Scenario defaults to `normal`. Choices are `normal`, `warning`, `critical`, `zero`, `missing`, `source-stale`, `source-failed`, `long-content`, `git-clean`, `git-modified`, `git-conflicted`, `no-agents`, `few-agents`, `many-agents` and `completed-agents`. Full Profile import creates a named copy. Selective, style and group imports edit a selected target as described below.

Profile preview JSON labels the synthetic input and saved scheme in `presentation` with `input: "sample"`, `settings: "saved"`, the render width and `padding: 0`. The named scheme supplies the display, and the sample uses neutral host padding.

In a fresh example library, replace `/absolute/project` with an existing project directory. This demonstrates that user-default changes and reset do not change the bound Profile:

<!-- docs-example: cli-profile-target -->
```text
claude-statusline config set-items model
claude-statusline config profile save Work
claude-statusline config project bind /absolute/project Work
claude-statusline config set-items current-dir
claude-statusline config show --json
claude-statusline config project resolve /absolute/project --json
claude-statusline config reset
claude-statusline config project resolve /absolute/project --json
```

The first `show` enables `current-dir`; both resolutions select `Work`, whose enabled selection remains `model`. [Targets, sharing and recovery](../PROFILES.md).

## Import, export and reuse

<a id="portable-import-export"></a>

### `config import PATH [--dry-run]` / `config export PATH [--overwrite]`

```text
claude-statusline config export ./statusline.json
claude-statusline config import ./statusline.json --dry-run
claude-statusline config import ./statusline.json
```

The portable envelope contains exactly `format: "claude-code-statusline"`, `version: 1`, and `draft` with `display`/`host`. It excludes installation, paths, revisions, runtime state, editor/live preferences and Claude appearance/behavior preferences. Imports also accept display-only files within the current display read range, preserving current host settings in that case. Actual import requires installation ownership and atomically saves the validated draft.

Files are UTF-8 (a BOM is accepted on import), limited to 1 MiB, and reject duplicate keys, non-finite numbers, invalid fields or types, and unsupported versions. Relative paths use the current working directory. `~` expands. In editors, import replaces only the unsaved draft and export includes current unsaved edits.

<a id="export-destinations"></a>

### Protected export destinations

Display, Profile and shortcut exports use the same checks. Choose a separate file in an existing directory. For example, `claude-statusline config export ./statusline.json` writes a portable file in the current directory.

The checks protect the selected configuration, owned skills and plugin resources, runtime state, caches, locks, backups and recovery records. They cover redirected runtime and cache locations and path aliases that refer to protected files or directories. This protection applies to new destinations inside these directories and to existing files. `--overwrite` permits replacing an eligible export destination. A refused export exits 2 and preserves the protected file.

Protected destinations include Claude’s plugin and marketplace registries and the installed caches for this product’s plugins. Exports also protect the package files and npm launchers of the running command and the bound installation, including local offline installs. Global installation locks and operation markers stay reserved. Other plugins may share the parent cache directory without making the entire directory a reserved destination.

### Selective display reuse

`config import` and `config profile import` accept `--select FIELDS`, `--user | --profile NAME_OR_ID | --project PATH`, and `--dry-run`. See [selection keys, target rules and source isolation](../PROFILES.md#selective-import). Without `--select`, existing full-import behavior is unchanged.

### Style and group reuse

```text
claude-statusline config import PATH --style-from SCOPE:ID --style-to SCOPE:ID[,SCOPE:ID...]
  --style-fields FIELD,... [--user | --profile NAME_OR_ID | --project PATH]
  [--profile-file] [--dry-run | --expected-revision TARGET_REV --source-revision SOURCE_REV]
claude-statusline config import PATH --groups SCOPE:ID[,SCOPE:ID...]
  [--references review|expand|exclude] [--explicit-layout]
  [--user | --profile NAME_OR_ID | --project PATH] [--profile-file]
  [--dry-run | --expected-revision TARGET_REV --source-revision SOURCE_REV]
```

`SCOPE` is `main` or `subagent`; style destinations share one scope, as do selected groups. Use `--profile-file` for a Profile envelope, or replace `config import` with `config profile import` and omit that flag. Do not combine reuse with `--select`, `--name` or `--overwrite`. Targets default to the user; at most one explicit target is allowed.

Style fields are `foreground`, `background`, `foreground_gradient`, `background_gradient`, `label`, `icon`, and compatible `formatting.KEY` overrides. Data identity, source binding, content, order, priority, widths and visibility remain unchanged. Group reference handling defaults to `review`; `expand` includes dependencies and `exclude` drops external alignment references. `--explicit-layout` separately permits a needed auto-to-explicit transition.

The following examples overwrite the user-default selection and create a new `source.json`; use a separate export path and begin without a same-name group. First prepare a portable source, then review and repeat exactly with the returned `expected_revision`/`source_revision` substituted for `TARGET_REV`/`SOURCE_REV`. Changed source or target revisions and unresolved dependencies block saving.

<!-- docs-example: cli-style-reuse -->
```text
claude-statusline config set-items model current-dir
claude-statusline config item main model foreground '#123456'
claude-statusline config export source.json
claude-statusline config item main model foreground inherit
claude-statusline config import source.json --style-from main:model --style-to main:current-dir --style-fields foreground --dry-run
claude-statusline config import source.json --style-from main:model --style-to main:current-dir --style-fields foreground --expected-revision TARGET_REV --source-revision SOURCE_REV
```

The destination directory instance receives the model's exported foreground only. For the independent group example, choose a new export destination if `source.json` already exists:

<!-- docs-example: cli-group-reuse -->
```text
claude-statusline config set-items model current-dir
claude-statusline config group main create context --members model,current-dir --primary model
claude-statusline config export source.json
claude-statusline config group main ungroup context
claude-statusline config import source.json --groups main:context --references expand --explicit-layout --dry-run
claude-statusline config import source.json --groups main:context --references expand --explicit-layout --expected-revision TARGET_REV --source-revision SOURCE_REV
```

Group reuse appends new instance/group identities and clears imported local source bindings; it cannot authorize execution. Review output includes candidate differences, references and ID mappings. [Detailed reuse rules](../DRAFT_HISTORY.md).

## Source management

See the [extensions guide](../EXTENSIONS.md) for complete examples.

<!-- docs-example: cli-source-actions -->
```text
claude-statusline source list [--json]
claude-statusline source add ID --file DEFINITION.json [--json]
claude-statusline source edit ID --file DEFINITION.json [--json]
claude-statusline source review ID [--json]
claude-statusline source enable ID --review REVISION [--json]
claude-statusline source disable ID [--json]
claude-statusline source remove ID [--json]
claude-statusline source bind ID --instance INSTANCE_ID [--scope main|subagent] [--user | --profile NAME_OR_ID | --project PATH] [--json]
claude-statusline source unbind ID --binding BINDING_ID [--json]
claude-statusline source refresh ID [--project PATH] [--session ID [--agent ID]] [--no-wait] [--json]
claude-statusline source status JOB_ID [--json]
claude-statusline source cancel JOB_ID [--json]
claude-statusline source diagnose ID [--offset N] [--json] [--redact] [--project PATH] [--session ID [--agent ID]]
claude-statusline source auto-on ID --review REVISION [--interval SECONDS] [--json]
claude-statusline source auto-off ID [--json]
```

For every source action, put `--config-dir PATH` immediately after `source`. `bind` defaults to the `main` scope and user-default display. Use `--user`, `--profile` or `--project` to select a display target explicitly. Binding requires installation ownership. Source registration and execution permissions are handled separately. `list` and `diagnose` default to readable text and support `--json`. Other actions return JSON by default. `--json` also requests structured handled errors. Link appearance is listed under [scoped instance options](#scoped-instance-options).

Interrupting a waiting refresh releases only that CLI consumer; other consumers/applicable automatic leases continue. `--no-wait` retains interest until completion or the original deadline. `source cancel JOB_ID` explicitly cancels the whole job.

Add/edit save a disabled source; enable requires the exact reviewed revision. Refresh waits by default; failed or cancelled jobs return exit code 2. Imports cannot authorize or automatically bind local sources.

For `refresh` and `diagnose`, supply the corresponding `--session` when using `--agent`. Project and session identifiers must exclude control characters.

`source diagnose ID` displays the summary shared by both editors. Use `--json` for saved check details on your machine. `--redact` produces shareable JSON with authorization, applicable refresh and observation states, while omitting source values and private identifiers. Automatic command execution requires separate approval. Its interval defaults to 300 seconds and accepts 60–86400 seconds independently of TTL. [Source operations](../EXTENSIONS.md#operations-and-troubleshooting) · [Package execution](../PACKAGE_MANAGEMENT.md)

`source bind` accepts JSON or command sources for `external-value` and GitHub sources for `github-pr` or `github-ci`. Use the display editor to clear an incompatible saved component reference, or bind it to a compatible source. [Source setup and repair](../EXTENSIONS.md#configure-with-either-editor)

For GitHub definitions, `settings.branch: null` follows the checked-out branch of the configured worktree. Omitting `branch` on `source add` uses this default. `source edit` requires an explicit `branch`. A string selects a fixed PR head branch, which is required when `settings.pr` specifies a number. For a fixed-branch mismatch, `source diagnose --json` reports `view.reason` as `branch_mismatch` and the names in `view.fields.configured_branch` and `view.fields.current_branch`.

### Source binding maintenance

<!-- docs-example: cli-source-bindings -->
```text
claude-statusline source bindings [--offset N] [--json]
claude-statusline source cleanup-bindings BINDING_ID --review REVISION [--json]
claude-statusline source release-draft OWNER [--json]
```

Use `bindings` to review binding IDs, their references and the current revision. `cleanup-bindings` uses the revision returned by that review and rechecks references before removing an eligible binding.

After confirming that a draft was abandoned or recovered, use `release-draft` to free its binding references. For a reference shown as `draft:OWNER`, pass only the part after `draft:`.

## Diagnosis and task inspection

### `doctor` / `diagnose`

```text
claude-statusline doctor [--config-dir PATH] [--json] [--redact]
claude-statusline diagnose --input FILE|- [--scope main|subagent] [--width N]
  [--observed-at ISO_TIME] [--input-only] [--json] [--redact] [--config-dir PATH]
```

`doctor` checks the selected installation, local policy, private preferences and the effective configuration, runtime and cache directories. Where it tests writability, it creates and removes a private temporary file in an existing directory. Its normal text format exits 1 when a row is ERROR. JSON reports use the same exit status for error findings, and argument or command failures exit 2. Configuration repairs require a [separate review](#repair-preferences).

`diagnose` requires supplied statusline JSON (a file or `-` for stdin). Scope defaults to `main`, width to 120 with range 2–10000. `--observed-at` must be a known input capture time including a timezone, never a file mtime. UTF-8/BOM is accepted. Input must be one object, at most 32 MiB, without duplicate keys or non-finite constants.

Diagnosis uses the saved display resolved for the input project and matching existing local observations. `--input-only` limits observations to the supplied input and still reads configuration, installation and collector choices. `--json` includes `presentation` with the input kind, saved-settings origin, render width and applied padding. Exit 0 means a report was generated, including reports with unavailable or stale evidence. Malformed input, invalid arguments and read failures exit 2.

Both commands output a single JSON object under `--json`. `diagnostics.checks` includes each finding's stable `code`, `severity`, `target`, `evidence` and `next_action`. `diagnostics.probes` records the effects and outcomes of the checks that ran or were skipped. On a handled command failure, the result includes an `error` object and diagnostic findings. Use `--redact` for a JSON report to share. It retains stable findings and probe metadata while removing private paths, identifiers, evidence values and rendered output. [Interpret reports and probe effects](../DIAGNOSTICS.md#diagnostic-report-and-sharing)

Replace `input.json` with the captured input file.

<!-- docs-example: cli-diagnose -->
```text
claude-statusline diagnose --input input.json --input-only --json
```

[Input format, interpretation and limitations](../DIAGNOSTICS.md).

The following commands produce local and shareable reports. Replace `statusline-input.json` with the file you want to diagnose.

<!-- docs-example: cli-diagnostic-redaction -->
```text
claude-statusline doctor --json
claude-statusline doctor --redact
claude-statusline diagnose --input statusline-input.json --input-only --width 80 --redact
```

### `task show`

Supply the actual session ID; omitting `--prompt-id` uses only the published current-task pointer. This reads existing bounded evidence without scanning transcripts, guessing another session, collection or installation initialization. JSON contains the task detail read model; absent evidence is represented as unavailable. A valid report exits 0; invalid identities/arguments or handled failures exit 2, with an `error` object under `--json`.

```text
claude-statusline task show --session-id SESSION_ID [--prompt-id PROMPT_ID] [--config-dir PATH] [--json]
```

<!-- docs-example: cli-task -->
```text
claude-statusline task show --session-id SESSION_ID --json
```

### Interactive task viewer

```sh
claude-statusline task view --session-id ID [--prompt-id ID] [--config-dir PATH]
```

Requires a terminal and an explicit session ID. Global `--language` selects the interface language. The viewer follows the published current-task pointer unless you specify `--prompt-id`, and rereads the selected report while open. Use `task show` for a single text or JSON report. Following a report only reads existing state. [Controls and evidence](../TASK_DETAILS.md)

## Appearance and display options

<a id="显示与宿主选项"></a>

### Display and host options

Use `config set OPTION VALUE` on the user default. The three host options require owned installation; other entries are display options. Powerline controls affect Powerline rendering. Values such as language codes and preset IDs are stable arguments.

<!-- cli-set-options:start -->
| OPTION | VALUE | Default | Description |
| --- | --- | --- | --- |
| `statusline-language` | `en`, `zh-CN`, `zh-TW`, `zh-HK`, `ja`, `ko`, `es`, `fr`, `de`, `pt-BR`, `ru`, `id` | `en` | Independent main/subagent output language; preview immediately, save with display settings |
| `colors` | `on`, `off` | `on` | Whether to output ANSI color codes |
| `palette` | `default`, `ansi` | `default` | `default` uses this project's 24-bit RGB colors; `ansi` uses standard terminal colors |
| `directory-style` | `full`, `home`, `project-relative`, `basename` | `full` | How to abbreviate the working directory |
| `separator-style` | `classic`, `compact`, `powerline` | `classic` | Separator style for the main statusline and custom subagent rows |
| `theme` | `classic`, `dark`, `light`, `terminal`, `ocean`, `ember`, `slate`, `blossom` | `classic` | Statusline color roles; preserves item overrides and Claude host appearance |
| `powerline-glyph` | `ascii`, `powerline` | `ascii` | ASCII `>` or optional font-dependent arrow for Powerline boundaries |
| `scope-labels` | `off`, `when-subagents`, `always` | `when-subagents` | Prepend the main session label when the selected condition allows it and it fits with the content. |
| `scope-label-text` | Single-line text up to 64 Unicode code points, or `inherit` | `inherit` | Use a custom label or the text for the statusline language. |
| `scope-label-foreground` | `inherit`, `default`, `ansi:0`–`ansi:255`, `#RRGGBB` | `inherit` | Main session label text color. |
| `scope-label-background` | `inherit`, `default`, `ansi:0`–`ansi:255`, `#RRGGBB` | `inherit` | Main session label background in colored Powerline output. |
| `subagent-statusline` | `on`, `off` | `on` | Whether custom subagent rows should be installed and rendered |
| `padding` | `0`–`32` | `0` | Additional cells on each side of the main statusline, applied by Claude Code |
| `refresh-interval` | `event`, `1`–`3600` | `1` | Rerun the renderer every specified number of seconds in addition to event refreshes; `event` means events only |
| `hide-vim-mode-indicator` | `on`, `off` | `off` | `on` hides Claude Code's built-in Vim mode text |
| `branch-diff-base` | `auto` or safe local Git ref | `auto` | Base for committed branch comparison; no fetch |
| `model-name` | `original`, `short` | `original` | Full model name or abbreviation |
| `number-format` | `legacy`, `compact`, `full`, `grouped` | `legacy` | Preserve field defaults, compact suffixes, full integers, or grouped digits |
| `labels` | `legacy`, `short`, `off` | `legacy` | Semantic label style |
| `icons` | `legacy`, `unicode`, `ascii`, `off`, `featured`, `rich`, `compact` | `legacy` | Component icon style. First-time integration saves `featured` when it initializes the display. |
| `allowance` | `remaining`, `used` | `remaining` | Display allowance balance or utilization |
| `reset-format` | `countdown`, `time`, `datetime` | `countdown` | Allowance reset display |
| `reset-timezone` | `local`, `UTC` | `local` | Reset display timezone |
| `threshold-colors` | `on`, `off` | `off` | Color by actual utilization, also when showing remaining balance |
| `warning-threshold` | `0`–`100`, below critical | `70` | Warning utilization percentage |
| `critical-threshold` | `0`–`100`, above warning | `90` | Critical utilization percentage |
| `subagent-visibility` | `all`, `running` | `all` | Agent visibility filter |
| `subagent-hide-completed` | `on`, `off` | `off` | Hide completed rows; failures remain subject to other filters |
| `subagent-row-limit` | `none`, `0`–`10000` | `none` | Maximum visible rows; zero suppresses all custom rows |
| `subagent-task-max-width` | `none`, `2`–`10000` | `none` | Limit task text width in terminal columns |
| `powerline-padding` | `none`, `left`, `right`, `both` | `both` | Block padding; independent of host padding |
| `powerline-separator` | `arrow`, `slash`, `bar`, `none` | `arrow` | Powerline boundary shape |
| `powerline-start-cap` | `on`, `off` | `off` | Leading cap for Powerline rows |
| `powerline-end-cap` | `on`, `off` | `on` | Trailing cap for Powerline rows |
| `powerline-color-mode` | `semantic`, `continuous`, `restart` | `semantic` | Semantic roles, continuous sequence, or per-row restart |
| `powerline-row-background-gradient` | `off`, PRESET, or 2–5 comma-separated `#RRGGBB` colors | `off` | Continuous Powerline row background; same gradient presets as instances |
<!-- cli-set-options:end -->

<a id="颜色"></a>

#### Colors

- `colors off` disables all ANSI color codes output by this tool.
- `palette` is saved even with colors off, but affects output only after colors are reenabled.
- `default` requires 24-bit color support; use `ansi` when terminal compatibility is the priority.

#### Main session label options

`when-subagents` uses observed activity for the current session, including background agents running across prompts. The label disappears on the next main statusline refresh after the last active subagent ends. A zero row limit also hides the conditional label when this tool handles the custom subagent rows. [Scope and refresh behavior](../DISPLAY_ITEMS.md#display-scopes)

```sh
claude-statusline config set scope-label-text 'Main session'
claude-statusline config set scope-label-foreground '#f0f0f0'
claude-statusline config set scope-label-background '#1f4148'
claude-statusline config set scope-label-text inherit
```

Set any of the three options to `inherit` to clear that override. For colors, `default` selects the terminal default. The label background is stored separately from the foreground and takes precedence over the continuous row gradient in Powerline. Label text accepts a single line and rejects control characters and line or paragraph separators. A whitespace-only value restores the default text. [Label appearance](../APPEARANCE.md#main-session-label)

<a id="目录格式"></a>

#### Directory formats

Assume the user's home is `/home/user`, the project root is `/home/user/code/repo`, and the current directory is `/home/user/code/repo/src/api`:

| Style | Example output |
| --- | --- |
| `full` | `/home/user/code/repo/src/api` |
| `home` | `~/code/repo/src/api` |
| `project-relative` | `src/api`; `.` at the project root |
| `basename` | `api` |

`home` abbreviates only paths actually within the current user's home. Main and subagent `current-dir` use the same styles and preserve spaces in path names. `project-relative` uses the root provided by Claude Code. If the root is unavailable or the directory is outside it, the renderer shows the full path. An enabled directory link keeps the original absolute target.

Windows drive paths, paths with spaces or Chinese characters, UNC paths, and case normalization use native Windows path semantics. `full` preserves the payload's original `/` or `\`; `home` and `project-relative` use `/` for compact display.

<a id="分隔符和语义分组"></a>

#### Separators and semantic groups

The main statusline and custom subagent rows share `separator-style`. With `classic`, adjacent visible standalone items in the same semantic group join with ` · `. A vertical bar (` | `) separates different groups and independent top-level units. With `compact`, top-level units use ` · ` throughout.

Both ordinary styles join the visible members of an explicit component group with spaces. The complete group counts as one top-level unit. A visible standalone subagent `status` immediately followed by a visible standalone `name` uses one space between them. Each side of a spacer is handled separately. Aligned main rows retain column padding and reserved slots for hidden members. Numeric, bar and adaptive indicators use the same semantic group.

Powerline uses separate blocks for visible items and can share one block across an explicit group. Block padding and boundaries count toward width. [Powerline behavior](../APPEARANCE.md#basic-powerline)

In subagent rows, `status-elapsed`, `status`, `name`, `elapsed` and `task` are task items. The model and effort items form another group. The context items and `tokens` form the context group. `current-dir` belongs to the location group. Custom text and external values are independent top-level items.

Common semantic neighbors on the main statusline include the following items. The colors shown are for the default classic theme.

- `model`, `model-with-effort`, `effort`, `fast-mode`, and `thinking` (model group, ivory)
- `current-dir`, `project-name`, and `hostname` (location group, green)
- `git`, `pr`, and `repo` (repository group, purple)
- `tokens`, `session-cost`, `prompt-cache`, `cache-state`, and `cache-expires` (usage group)
- `context-tokens`, `context-remaining`, `context-used`, and `context-window-size` (context group)
- `five-hour-limit`, `weekly-limit`, `spend-limit`, and `five-hour-reset` (limits group)
- `run-state`, `last-tool`, `task-progress`, `output-rate`, and `active-agents` (activity group)

This `classic` row includes an explicit group containing `context-tokens` and a bar for `context-used`.

<!-- docs-example: cli-semantic-separators -->
```text
Sonnet · thinking · fast | Context 50K / 200K [██░░░░░░] Context 25% used
```

`version`, `session`, `cost`, `agent`, `vim-mode`, and `worktree` remain independent and do not merge with neighbors. The catalog is grouped as model → location → repository → context → limits → usage → timer → independent items, but `enable` simply appends new items in argument order. Use `order`, `set-items`, or the TUI to place group members together. Separating them through reordering restores independent top-level items. Internal fields in `tokens` (`hit`, `miss`, `out`), `cost` (amount, duration, line changes), and `prompt-cache` (hit rate, written tokens) always use ` · `.

<a id="刷新间隔"></a>

#### Refresh interval

Claude Code reruns the status line on relevant UI or session events. `refresh-interval N` adds refreshes every N seconds, useful for continuously updating `task-timer` or observing background changes while the main session is idle.

```bash
# Default: refresh every second
claude-statusline config set refresh-interval 1

# Refresh less frequently
claude-statusline config set refresh-interval 5

# Refresh only on Claude Code events
claude-statusline config set refresh-interval event
```

With `event`, an active `task-timer` does not advance visibly every second; it updates only on the next status event.

The interval schedules calls. Claude Code decides when each result becomes visible. A main line on Windows, Linux or macOS with a one- to five-second interval can show pending Git fields and defer large transcript reads until a later frame. Event-only, slower and standalone invocations collect those inputs synchronously. [Periodic main-line refresh](../development/rendering.md#windows-main-refresh)

### Conditional visibility and appearance

Use `config set theme classic|dark|light|terminal|ocean|ember|slate|blossom`, `config set separator-style classic|compact|powerline`, and `config set powerline-glyph ascii|powerline`. Scoped `config item` options include `foreground`, `background`, `visibility` and `visibility-threshold`. See [syntax, supported items and recovery](../APPEARANCE.md).

`config set powerline-padding none|left|right|both`, `powerline-separator arrow|slash|bar|none`, `powerline-start-cap on|off`, `powerline-end-cap on|off`, and `powerline-color-mode semantic|continuous|restart` use shared validation. These affect Powerline blocks, independently of host padding. [Appearance controls](../APPEARANCE.md).

### Component icons

Use `config set icons STYLE` to change the user default for both scopes. A compatible instance can choose its own `icons` style. Its separate `icon` field stores fixed text and takes precedence over the style.

<!-- docs-example: cli-icons -->
```text
claude-statusline config set icons featured
claude-statusline config instance main set model-with-effort icons compact
claude-statusline config instance main set model-with-effort icon '🤖'
claude-statusline config instance main set model-with-effort icon inherit
claude-statusline config instance main set model-with-effort icons inherit
```

Use `config instance main list` or `config instance subagent list` to obtain the instance ID. To hide only one icon, supply an empty string to `icon`. A glyph chosen in the editor uses the same field. See [icon styles and fitting](../APPEARANCE.md#component-icons).

### Graphical indicators

Use `config instance main|subagent set ID presentation numeric|bar|adaptive`, `bar-width 4..20`, and `bar-style auto|unicode|ascii` for eligible instances. [Guide](../APPEARANCE.md#graphical-indicators).

### Gradients

`config instance main|subagent set ID foreground-gradient|background-gradient VALUE` accepts `off`, all eleven presets (`ocean`, `sunset`, `aurora`, `glacier`, `lagoon`, `flame`, `copper`, `steel`, `sage`, `petal`, `twilight`), or 2–5 comma-separated `#RRGGBB` colors. Presets expand into colors before saving. [Static gradients](../APPEARANCE.md#static-component-gradients).

### Adaptive indicators and continuous backgrounds

```text
claude-statusline config instance main set context-remaining presentation adaptive
claude-statusline config set powerline-row-background-gradient lagoon
claude-statusline config set powerline-row-background-gradient off
```

See the [composition guide](../COMPOSITION.md#adaptive-indicators-and-continuous-backgrounds) for rendering rules and compatible schemes.

### Session cost rate

The optional `session-cost-rate` component accepts `config instance main set INSTANCE cost-rate-basis session|api`. Omission selects session duration; either basis requires at least one minute. See [cost rate definitions](../DISPLAY_ITEMS.md#session-cost-rate).

### Scoped instance options

Use `config instance main|subagent set INSTANCE OPTION VALUE` for an existing instance. Legacy `config item main|subagent TYPE OPTION VALUE` resolves a unique type (and can configure a disabled/absent metric); repeated types require the instance form. `text` and `spacer` are instance-only, and spacers expose no item appearance fields. Unsupported combinations fail without saving.

| OPTION | Values / default | Applies to |
| --- | --- | --- |
| `label / icon` | `inherit`, empty text, or ≤256 code points without controls; default inherited | Metrics and text |
| `foreground / background` | `inherit`, `default`, `ansi:0`–`ansi:255`, quoted `#RRGGBB`; default inherited | Metrics and text |
| `foreground-gradient / background-gradient` | `off`, eleven presets or 2–5 colors; default off | Metrics and text |
| `priority / max-width` | 0–100 (50) / 2–10000 or `none` (`none`) | Metrics and text; width uses terminal cells |
| `model-name` | `original`, `short`, `inherit`; inherited | Model-bearing metrics |
| `number-format` | `legacy`, `compact`, `full`, `grouped`, `inherit`; inherited | Compatible numeric metrics; not `current-dir` |
| `labels / icons` | Global choices or `inherit`; inherited | Compatible metrics |
| `allowance` | `remaining`, `used`, `inherit`; inherited | Main allowance limits |
| `reset-format / reset-timezone` | Global choices or `inherit`; inherited | Main reset-time metrics |
| `visibility / visibility-threshold` | `always` or supported rule / 0–100 (70) | Rules are scope/type-specific; threshold only for usage rules |
| `presentation / bar-width / bar-style` | `numeric` / 4–20 (8) / `auto` by default; see graphical indicators | Eligible usage/context indicators |
| `cost-rate-basis` | `session`, `api`; `session` | Main `session-cost-rate` |
| `link` | `off`, `auto`, `on`; `off` | Link-capable components only |
| `text` | Literal text, ≤256 code points; empty on add unless `--text` supplied | Text instances, instance form only |

The catalog JSON exposes each type's `capabilities` and supported `format_options`; consult it before scripting an override. For example, `config item main current-dir number-format compact` is rejected. The [appearance guide](../APPEARANCE.md) owns exact visibility/link eligibility, color precedence and rendering rules.

## Display items and scopes

<a id="可配置显示项"></a>

### Configurable display items

Use `config list-items --json` and `config subagents list-items --json` for the full catalog in each scope. Use `config enable` for main IDs and `config subagents enable` for subagent IDs.

```bash
claude-statusline config enable project-name hostname context-used
```

See [metric definitions](../DISPLAY_ITEMS.md) for defaults, host requirements and unavailable values.

<a id="主状态栏显示含义"></a>

### Main status line fields

<a id="git-标记"></a>

#### Git markers

See [Git markers and collection scope](../DISPLAY_ITEMS.md#git-markers) for the displayed fields.

<a id="token-含义"></a>

#### Token fields

See [token fields and scope](../DISPLAY_ITEMS.md#token-fields) for definitions.

<a id="prompt-计时标记"></a>

<a id="prompt-timer-markers"></a>

<a id="prompt-timing-markers"></a>

#### Task timing markers

See the [metric definitions](../DISPLAY_ITEMS.md#timer-definitions) for task clocks and their output markers, and the [user guide](../USER_GUIDE.md#task-total-and-execution-time) for enablement.

### Subagent rows and the three scopes

On hosts that run the `subagentStatusLine` command, Claude Code passes its official payload to `claude-statusline render-subagents`. The renderer preserves `tasks` input order, ignores later duplicate IDs, and emits one `{"id":"...","content":"..."}` NDJSON line per valid nonempty string ID. The AgentRow Mod supplies an ordered batch to the same renderer and sets each row's body by ID. Turning custom rows off passes the host row through. An enabled template suppresses a filtered or empty row by returning an empty body.

A positive row limit considers eligible top-level rows, then eligible nested rows, then successfully completed rows if those rows are enabled. Each group uses input order and a slot requires fitted content. Failed and stopped tasks retain their ordinary visibility rules. The legacy callback supplies task status. When it omits the tree relationship, the renderer prioritizes tasks by completion status and uses input order within each group.

For the Mod, a row that arrives hidden or with an empty body releases its slot. A visible nonempty third-party body can reserve a slot and retains its original text. Third-party overrides can affect the visible count independently. The host can ask for a row while its parent is collapsed, and controls when it actually draws that row. [Host compatibility](../USER_GUIDE.md#subagent-rows-are-missing-or-ownership-conflicts-occur)

Ordinary payload metrics do not scan transcripts or query the network. Completed-agent timing may read existing local end evidence. Session effort fallback can read a private observation when an enabled effort instance uses `session` and needs a fallback value. Enabled, bound external values can read their selected JSON files, inspect local Git identity and publish observation caches. Command/GitHub values read published results without executing the provider during rendering.

The callback uses the positive integer `columns` from the payload, with a fallback of 80. The Mod fits each body to its available width after nested tree connectors. Both sanitize newlines, tabs and control characters in input text.

Basic fitting shortens task text, then omits optional fields in the order `current-dir → tokens → context-window-size → context-tokens → context-used → context-remaining → model-with-effort → effort → model → task`. It prioritizes enabled status fields, and very narrow widths may reduce `status-elapsed` to its icon. Groups, adaptive indicators, Powerline and custom priorities use their respective fitting rules. Each path fits a single row by visible terminal cells.

See the [metric definitions](../DISPLAY_ITEMS.md#display-scopes) for field meanings, defaults and data scopes.

<a id="配置文件"></a>

## Configuration files

Paths below are relative to the selected Claude configuration directory. New installations use the current layout. Existing installations keep their active layout until an explicit migration. A portable export contains the selected configuration values. [Layout migration](#migrate-layout)

| Role | Current layout | Legacy layout |
| --- | --- | --- |
| User-default display | `claude-statusline/config/display.json` | `claude-statusline.json` |
| Profiles and project bindings | `claude-statusline/config/profiles.json` | `claude-statusline-profiles.json` |
| Source definitions, permissions and bindings | `claude-statusline/config/sources.json` | `claude-statusline-sources.json` |
| Interface language | `claude-statusline/config/ui-language.json` | `statusline-ui.json` |
| Editor shortcut overrides | `claude-statusline/config/shortcuts.json` | `statusline-shortcuts.json` |
| External editor preference | `claude-statusline/config/external-editor.json` | `claude-statusline-features.json` |
| In-session editor preference | `claude-statusline/config/native-editor.json` | `claude-statusline-native.json` |
| Collector preferences | `claude-statusline/config/collection.json` | `claude-statusline-runtime.json` |
| Installation binding | `claude-statusline/state/integration/binding.json` | `statusline_runtime/installation.json` |
| Forced status line takeover evidence | `claude-statusline/state/integration/statusline-takeover.json` | `statusline_runtime/statusline-takeover.json` |
| Claude plugin disablement choices | `claude-statusline/state/integration/plugin-preferences.json` | `statusline_runtime/plugin-preferences.json` |
| Subagent renderer preference and route | `claude-statusline/state/integration/agent-row-route.json` | `statusline_runtime/agent-row-route.json` |
| Subagent renderer session evidence | `claude-statusline/state/integration/agent-row-evidence.json` | `statusline_runtime/agent-row-evidence.json` |
| Claude-owned settings | `settings.json` | `settings.json` |

Current version numbers and package read ranges are in [protocol and schema versions](#protocol-and-schema-versions).

Ordinary reset and uninstall preserve the Profile library and source registry. For plugin sources, lock locations, runtime directories and backup locations, see the file responsibility tables. [File responsibilities](../development/contracts.md#file-responsibilities) · [Profiles](../PROFILES.md#files-conflicts-and-recovery) · [Extensions](../EXTENSIONS.md)

<a id="显示配置"></a>

### Display configuration

Display commands write the user-default display file in the active layout. [Configuration paths](#configuration-files)

This complete example uses `featured` icons with one main model instance and one subagent name instance. Use `config export PATH` for your complete configuration. The built-in display defaults enable ten main metrics and five subagent metrics.

<!-- docs-example: display-config -->
```json
{
  "schema_version": 18,
  "groups": [],
  "use_colors": true,
  "palette": "default",
  "directory_style": "full",
  "separator_style": "classic",
  "scope_labels": "when-subagents",
  "statusline_language": "en",
  "theme": "classic",
  "powerline_glyph": "ascii",
  "powerline": {
    "padding": "both",
    "separator": "arrow",
    "start_cap": false,
    "end_cap": true,
    "color_mode": "semantic"
  },
  "subagents": {
    "enabled": true,
    "visibility": "all",
    "hide_completed": false,
    "row_limit": null,
    "task_max_width": null,
    "instances": [
      {
        "id": "name",
        "type_id": "name",
        "enabled": true,
        "options": {
          "label": null,
          "icon": null,
          "priority": 50,
          "max_width": null,
          "formatting": {},
          "foreground": null,
          "background": null,
          "visibility": "always",
          "visibility_threshold": 70
        },
        "text": null
      }
    ],
    "groups": []
  },
  "formatting": {
    "model_name": "original",
    "number_format": "legacy",
    "labels": "legacy",
    "icons": "featured",
    "allowance": "remaining",
    "reset_format": "countdown",
    "reset_timezone": "local",
    "thresholds": {
      "enabled": false,
      "warning": 70,
      "critical": 90
    }
  },
  "layout": {
    "mode": "auto",
    "rows": []
  },
  "metrics": {
    "branch_diff_base_ref": null
  },
  "instances": [
    {
      "id": "model-with-effort",
      "type_id": "model-with-effort",
      "enabled": true,
      "options": {
        "label": null,
        "icon": null,
        "priority": 50,
        "max_width": null,
        "formatting": {},
        "foreground": null,
        "background": null,
        "visibility": "always",
        "visibility_threshold": 70
      },
      "text": null
    }
  ]
}
```

This complete Powerline example shows a custom main session label. In `scope_label_style`, `null` makes an individual field inherit its value.

<!-- docs-example: scope-label-style-config -->
```json
{
  "schema_version": 19,
  "groups": [],
  "use_colors": true,
  "palette": "default",
  "directory_style": "full",
  "separator_style": "powerline",
  "scope_labels": "always",
  "scope_label_style": {
    "text": "Session",
    "foreground": "#f0f0f0",
    "background": "#1f4148"
  },
  "statusline_language": "en",
  "theme": "classic",
  "powerline_glyph": "ascii",
  "powerline": {
    "padding": "both",
    "separator": "arrow",
    "start_cap": false,
    "end_cap": true,
    "color_mode": "semantic"
  },
  "subagents": {
    "enabled": true,
    "visibility": "all",
    "hide_completed": false,
    "row_limit": null,
    "task_max_width": null,
    "instances": [],
    "groups": []
  },
  "formatting": {
    "model_name": "original",
    "number_format": "legacy",
    "labels": "legacy",
    "icons": "legacy",
    "allowance": "remaining",
    "reset_format": "countdown",
    "reset_timezone": "local",
    "thresholds": { "enabled": false, "warning": 70, "critical": 90 }
  },
  "layout": { "mode": "auto", "rows": [] },
  "metrics": { "branch_diff_base_ref": null },
  "instances": [
    {
      "id": "model-with-effort",
      "type_id": "model-with-effort",
      "enabled": true,
      "options": {
        "label": null,
        "icon": null,
        "priority": 50,
        "max_width": null,
        "formatting": {},
        "foreground": null,
        "background": null,
        "visibility": "always",
        "visibility_threshold": 70
      },
      "text": null
    }
  ]
}
```

This is strict JSON: comments, trailing commas, unknown or missing fields, unknown items, and duplicates are rejected. Use configuration commands rather than editing it manually.

The catalog is a list of types; `instances` stores configured placements. Disabled instances and their options remain configured until removed. Each scope has its own identity namespace.

Updates back up the previous contents and protect writes with atomic replacement and file locks. See [backups and rollback](../USER_GUIDE.md#backups-and-rollback) and [current architecture](../development/architecture.md#current-typescript-workspace).

`config show --json` reports the normalized display in the current schema, including `scope_label_style` with `null` for inherited values. A saved or exported display uses schema 19 when any label override is set. Clearing all overrides omits that object from storage. The display then uses schema 18 if the global icon style or any main or subagent instance uses `featured`, `rich` or `compact`, and schema 17 otherwise. This check includes disabled instances and applies to each saved or exported Profile display. [Protocol and schema versions](#protocol-and-schema-versions) · [Version compatibility](../USER_GUIDE.md#version-compatibility)

If display configuration is corrupted:

- Both renderers silently use built-in user-default settings when the default file is invalid; a valid project Profile can still be selected afterward.
- `config show`, normal configuration writes, and `doctor` report an explicit error.
- `config reset` removes the corrupted configuration and restores defaults.

`instances: []` is valid and suppresses main-line content; even scope labels set to `always` do not create an otherwise empty main line. `subagents.instances: []` is also valid and returns empty content for each valid subtask.

<a id="实验功能偏好"></a>

<a id="experimental-feature-preferences"></a>

### Shared interface preference

The interface-language preference uses its own schema in both layouts.

```json
{"schema_version": 1, "ui_language": "zh-CN"}
```

Accepted codes are `en`, `zh-CN`, `zh-TW`, `zh-HK`, `ja`, `ko`, `es`, `fr`, `de`, `pt-BR`, `ru` and `id`. Missing/invalid reads return English and may report a warning without repair. Explicit set/reset locks, backs up and atomically writes; a future schema refuses overwrite and write failures preserve the previous effective choice. This file is independent of display revisions, installation preferences, presets and portable files, and survives ordinary uninstall.

<a id="editor-shortcut-preferences"></a>

### Editor shortcut preferences

The shortcut preference stores overrides for both editors using the selected directory. Schema 1 stores shared action-to-key bindings.

<!-- docs-example: editor-shortcuts-shared -->
```json
{"schema_version": 1, "bindings": {"save": "Z"}}
```

This assigns `Z` to Save in both editors.

Schema 2 also allows a nonempty `terminal` section, a nonempty `native` section or both inside `bindings`. A missing action inherits the shared binding if one exists, or uses the editor's preset. An explicit `null` uses that editor's preset even when the action has a shared override.

<!-- docs-example: editor-shortcuts-scoped -->
```json
{"schema_version": 2, "bindings": {"save": "Z", "terminal": {"save": null}, "native": {"save": "J"}}}
```

This keeps `Z` as the shared binding. Save uses the terminal preset `Ctrl+S` in the external editor and `J` in the Client.

An explicit save uses schema 2 for per-editor overrides, a `pause-progress` override or a binding to `Ctrl+/`, `Delete` or `F1`–`F12`. Other supported shared bindings save as schema 1. Valid schema 1 files that already bind `pause-progress` remain readable. Both editors allow `Ctrl+/` and `Delete` where they do not conflict with other controls. `F1`–`F12` are available only for external editor bindings. The source form Save key requires a Ctrl+letter binding.

The shared registry defines action IDs and contexts. Invalid maps return the presets and a warning. Supported older maps affected by new key reservations retain usable overrides and report skipped keys. Reads preserve the file. Saving an empty map backs up and removes it. Editors refuse to overwrite files with a newer schema than they support. A read that encounters a write in progress or an unresolved transaction affecting the file returns a warning. `doctor` uses the same reader. [Shortcut commands](#shortcut-commands) · [Interactive settings](../EDITORS.md#customize-keyboard-shortcuts)

### Editor enablement preferences

The external and in-session editor preferences use this same schema in their separate files.

```json
{"schema_version": 1, "experimental_slash_tui": false}
```

```json
{"schema_version": 1, "native_editor": false}
```

These booleans independently control external and in-session editors. Missing files default on in the current package. Explicit flags record true/false; unsupported hosts suspend without rewriting preferences. Reinstall and uninstall preserve them; external disablement records false instead of deleting the file.

The reader validates schema, fields, types and duplicate keys. `install` and `doctor` report an invalid file. To replace damaged content or correct permissions, use [preference repair](#repair-preferences). Private preference files use `0600` on Linux and macOS and inherited ACLs on Windows.

### Live-collection preference

The live-collection preference has a separate schema.

```json
{"schema_version": 2, "native_timing": false, "live_metrics": false}
```

A missing file defaults to both native timing and advanced metrics off. The preferences are stored separately. See [installation flags](#installation-and-diagnostics) for how the live-metrics and timing flags combine. Reinstall preserves saved preferences. Unsupported hosts retain them and suspend collection. [Enabling collection and display](../USER_GUIDE.md#opt-in-live-state)

The older single-switch format remains readable. Its `live_metrics` value sets both options in memory. Reading leaves the file unchanged. An explicit installation can save it in the current format after backing it up.

<a id="claude-code-宿主配置"></a>

### Claude Code host configuration

The user-level `settings.json` file stores these fields in the Claude-owned `statusLine` object.

- `command`
- `padding`
- `refreshInterval`
- `hideVimModeIndicator`

The installer manages `command`; the other three fields can be changed with `config set` or the wizard. Some fields are omitted from JSON when set to default behavior, such as `padding 0`, `refresh-interval event`, and `hide-vim-mode-indicator off`.

Legacy integration uses a separate `subagentStatusLine` entry in `settings.json` with `type: "command"` and a command pointing to `render-subagents`. Mod integration uses the independent `statusline-agent-rows` plugin. During migration the owned command keeps working until the Mod verifies its first applicable batch. The installer then removes that command after rechecking ownership. Subagent lifecycle hooks continue to support timing with either renderer. [Host compatibility and migration](../USER_GUIDE.md#subagent-rows-are-missing-or-ownership-conflicts-occur)

## Protocol and schema versions

This chapter is the current source of truth for interface and stored-format versions. Root feature guides link here instead of restating current numbers; development documentation keeps behavior-specific detail and links here for the registry. Historical introduction versions remain in [protocol and schema history](../development/contracts.md#protocol-and-schema-history). Package versions, tags and release artifacts are separate from these interface versions.

### Current interface versions

| Interface or format | Current version | Read and save compatibility | Specification |
| --- | --- | --- | --- |
| Editor UI protocol | `editor protocol 37` | Frontend and backend resources must come from the same package. Mismatches are refused. | [Shared contracts](../development/contracts.md#transport-and-response-envelopes) · `packages/core/src/contracts/ui.ts` |
| Private external editor result | 1 and 2 | The launcher accepts both formats. A result uses version 2 only when `save_unconfirmed: true` indicates the save still needs verification. Requests and startup receipts remain at version 1. | `packages/platform/src/terminal/bridge.ts` |
| Display configuration | `display schema 19` | Reads schemas 1–19 without rewriting. An explicit save backs up changed files and writes schema 19 for label overrides, or schema 17 or 18 according to the saved icon styles. | `packages/core/src/config/display.ts` · [Display configuration](#display-configuration) |
| Runtime observation protocol | 3 | Retains v1/v2 `observe`/`read`; `source_lifecycle` requires version 3. | [Live collection](../development/live.md); `packages/core/src/contracts/runtime.ts` |
| AgentRow Mod protocol | 1 | The matching plugin and backend exchange a session-bound ordered batch and installation verification. | [Subagent rendering](../development/rendering.md) |
| Task lifecycle | 4 | Retains the schema-1 compatibility mirror. | `packages/core/src/runtime/tasks/model.ts`; [timer contracts](../development/timer.md) |
| Task detail read model | 1 | `task_details` response; missing evidence is unavailable rather than invented. | [Shared contracts](../development/contracts.md#operation-inventory) |
| Portable configuration envelope | 1 | Import also accepts display-only files within the current display read range. | `packages/core/src/config/transfer.ts`; [import, export and reuse](#import-export-and-reuse) |
| Profile collection and single-profile export | 1 each | Collection and export evolve independently. | `packages/core/src/config/profiles.ts`; [Profiles and projects](../PROFILES.md#files-conflicts-and-recovery) |
| UI preferences | 1 | Future schemas refuse overwrite. | [Shared interface preference](#shared-interface-preference) |
| Editor shortcut preferences | 2 | Reads schemas 1–2 without rewriting. Shared bindings that use only compatible actions and keys still save as schema 1. Future schemas refuse writes. | [Editor shortcut preferences](#editor-shortcut-preferences) |
| Native and external editor preferences | 1 each | Separate files; unsupported hosts suspend without rewriting. | [Editor enablement preferences](#editor-enablement-preferences) |
| Runtime preferences | 2 | Missing file defaults native timing and live metrics off. | [Live-collection preference](#live-collection-preference) |
| Source registry | 2 by default, 3 after adding command automation, 4 after saving a following GitHub source | Reads registries 1–4. Reads preserve the stored bytes and grant no new permission. | `packages/core/src/extensions/model.ts`; [source management](#source-management) |
| Source jobs | 4 | Reads jobs 1–3; missing execution diagnostics are unknown. | [Source management](#source-management) |
| Source observations | 1 | Optional checks and execution fields. | [Extensions](../EXTENSIONS.md#freshness-sharing-and-links) |
| Installation and input diagnostic reports | 1 | `doctor` and `diagnose` return the same `diagnostics` envelope in local and redacted JSON. | [Structured CLI diagnostics](../development/contracts.md#structured-diagnostic-reports) |
| Shareable source diagnosis | 1 | `source diagnose --redact` returns a separate JSON report for sharing. | [Source operations](../EXTENSIONS.md#readable-operations-and-saved-check-details) |
| Command source output protocol | 1 | JSON object with `valid`, `missing`, `partial`, `error` or `unsupported` states. | [Command sources](../EXTENSIONS.md#command-sources) |
| Package review jobs | 1 | Matching resources; owner-bound cancellation. | [Package management](../PACKAGE_MANAGEMENT.md) |
| Package execution records | 1 | Independent of display, UI and runtime wire schemas. | [Package management](../PACKAGE_MANAGEMENT.md) |
| Storage inventory, restore review and action results | 1 | Cleanup previews return the inventory row for the selected ID. | [Storage management](#storage-management) |
| Ordinary backup metadata | 1 | Also reads legacy records without a schema version if ownership and contents can be verified. Schema 1 retains the original artifact entries and adds integrity and permission evidence. | [Storage contracts](../development/contracts.md#storage-review-and-restore) |
| Active status line takeover record | 1 | Restoration requires matching takeover evidence in the active record and the original installation backup. | [Installation and recovery](../development/contracts.md#candidate-installation-and-recovery) |
| Package compatibility record | 1 | Declares read ranges and required editor/runtime protocols. | `packages/core/src/management/compatibility.ts`; [package operation diagnosis](../PACKAGE_MANAGEMENT.md#package-operation-diagnosis) |

The package editor operations expose additional installation and review evidence when the caller supplies `installation_details: true` on `package_status`, on `package_execute_status` or in the `package_review_start` request object. A reviewed build replacement requires `confirm_replace_build: true` on `package_execute_start`. Clients using the earlier request shape retain the earlier response fields. [Shared operations](../development/contracts.md#operation-inventory)

### Development test schemas

The test scheduler uses the `schema` in the selected product commit's [capability declaration](../../tools/testing/scheduler-capabilities.json) and the format written by that commit's [test inventory producer](../../tools/checks/test-inventory.ts). Interpret historical results using their original runner and receipt. [External test scheduler contract](../development/contracts.md#test-scheduler-contract)

### Read ranges and package compatibility

The `statuslineCompatibility` record schema 1 declares these configuration read ranges:

| Configuration format | `read` range |
| --- | --- |
| Display configuration (`display`) | `[1, 19]` |
| Profile collection (`profiles`) | `[1, 1]` |
| Source registry (`sources`) | `[1, 4]` |
| Runtime preferences (`runtime_preferences`) | `[1, 2]` |
| Native preferences (`native_preferences`) | `[1, 1]` |
| External preferences (`external_preferences`) | `[1, 1]` |
| UI preferences (`ui_preferences`) | `[1, 1]` |

The record also declares `editor_protocol` 37, `runtime_protocol` 3, `minimum_host` 2.1.205, supported Node majors and targets. Packages bundling the AgentRow Mod declare `agent_rows_protocol` 1. Earlier package records omit that optional field and retain their original plugin requirements. Protocol values match the current versions above. Canonical declarations are in `packages/core/src/management/compatibility.ts`. [Package operation diagnosis](../PACKAGE_MANAGEMENT.md#package-operation-diagnosis)

`installation_layout` 2 declares support for both installation layouts. Packages without this optional field require legacy paths. The package review checks the selected configuration directory and any verified shared bindings before replacing the package. [Downgrade an installation using current paths](../PACKAGE_MANAGEMENT.md#downgrade-layout)

`runtime_disabled_refresh` 1 declares that the backend blocks Runtime observations and automatic source refresh until Claude has restored the user's disabled setting. Layout support alone does not establish this behavior. If a target omits this capability, a [verified package review](../PACKAGE_MANAGEMENT.md#downgrade-layout) checks whether the disabled registration can stay in place.

Package replacement checks saved shortcut preferences against the target's protocol. Schema 2 requires protocol 35 or later. Earlier schema 1 files that override `pause-progress` require protocol 34 or later. A shortcut change after review requires a fresh review.

### Unversioned and host-owned interfaces

| Interface | Owner and contract |
| --- | --- |
| Statusline input payload (`statusLine`) | Claude Code owns the schema; this package reads supplied fields and does not version the payload. |
| Subagent statusline input and NDJSON output | Claude Code owns the input; this package emits one `{"id","content"}` line per valid nonempty ID and defines no NDJSON version. |
| Hook payloads | Claude Code owns the payload; hook handlers accept observed fields defensively and write no versioned hook contract. |
| `settings.json` host configuration | Claude-owned schema; this package edits only owned fields and merges unrelated settings. |
| CLI human output and exit codes | Package behavior, not a versioned wire protocol; command-specific JSON shapes remain documented with each command. |
| Private runtime state and caches | Layout migration preserves the usage ledger and deduplication pages. Derived usage and Git views can be rebuilt. |

### Specification sources

Canonical types and validation live in the linked source files. Envelope, operation, transaction and error behavior are in [shared contracts](../development/contracts.md); field semantics are in [metric definitions](../DISPLAY_ITEMS.md), [composition](../COMPOSITION.md) and [appearance](../APPEARANCE.md). This chapter owns the version numbers; feature guides link here instead of restating them.

<a id="自定义配置目录与环境变量"></a>

## Custom configuration directory and environment variables

Set Claude Code's `CLAUDE_CONFIG_DIR` to select a non-default configuration directory.

```bash
CLAUDE_CONFIG_DIR=/path/to/claude-config claude-statusline install
CLAUDE_CONFIG_DIR=/path/to/claude-config claude-statusline configure
CLAUDE_CONFIG_DIR=/path/to/claude-config claude-statusline config show
```

Windows PowerShell:

```powershell
$env:CLAUDE_CONFIG_DIR = 'C:\Path With Spaces\Claude 配置'
claude-statusline.cmd install
claude-statusline.cmd configure
claude-statusline.cmd config show
```

Management commands also accept explicit `--config-dir PATH`. They use the same directory selection rules as the rendering and hook entry points. See [directory selection and help](#directory-selection-and-help).

The following runtime-location overrides are also supported:

- `CLAUDE_STATUSLINE_RUNTIME_DIR` selects a separate runtime directory for usage, Git samples and per-turn state. Layout migration retains the selected override unless you explicitly review relocation with `--runtime-dir TARGET`.
- `CLAUDE_STATUSLINE_SESSIONS_DIR`: overrides the Claude Code session registry directory.
- Set `CLAUDE_STATUSLINE_RENDER_WORKER=0` to turn off [Windows renderer reuse](../development/rendering.md#windows-main-refresh) for a process and its children. The refresh interval and the separate Git and transcript workers are unchanged.

Empty or all-whitespace location overrides are treated as unset. Changing the runtime or session locations can temporarily hide existing session state. Keep installation, configuration and Claude Code launches pointed at the same locations.

<a id="退出码"></a>

## Exit codes

Management commands follow these conventions:

- `0`: success; `doctor` found no ERROR.
- `1`: `doctor` found at least one ERROR, or setup preflight checks blocked the requested integration.
- `2`: argument parsing or handled configuration, ownership, or installation validation failed.
- `130`: interactive TUI received Ctrl+C/SIGINT; the terminal is restored and configuration is not saved.
- `128 + signal`: interactive TUI received a termination signal available on the current platform; the terminal is restored and configuration is not saved.

Frequent internal commands `render`, `render-subagents`, `hook`, and `slash-hook` silently tolerate corrupted or unrelated input to avoid blocking Claude Code with their own errors.
