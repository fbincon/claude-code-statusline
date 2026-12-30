# Claude Code Statusline User Guide

**English** | [简体中文](USER_GUIDE.zh-CN.md) · [Documentation index](README.md)

This guide covers installation, editor use, everyday configuration, optional live metrics and recovery. For a new installation, start with [Quick start](#quick-start); see [configuration editors](EDITORS.md) for full controls and editing workflows. The [usage demonstrations](SHOWCASE.md) show complete workflows; the [CLI reference](reference/cli.md) provides exact syntax and file formats.

| Task | Detailed guide |
| --- | --- |
| Install and connect Claude Code | [Installation and integration](#installation-and-integration) · [First-use setup](SETUP.md) |
| First run | [Quick start](#quick-start) · [First-use setup](SETUP.md) |
| Choose a configuration method | [Editors, wizard and CLI](#choose-a-configuration-entry-point) |
| Start with a scheme or recipe | [Complete schemes](SCHEMES.md) · [Configuration recipes](#configuration-recipes) |
| Layout, colors and reusable drafts | [Composition](COMPOSITION.md) · [Appearance](APPEARANCE.md) · [Draft history and reuse](DRAFT_HISTORY.md) |
| Share settings across projects | [Profiles and project bindings](PROFILES.md) |
| Understand tasks and measurements | [Task details](TASK_DETAILS.md) · [Metric definitions](DISPLAY_ITEMS.md) |
| Add sources | [Extensions](EXTENSIONS.md) |
| Diagnose setup or output | [Troubleshooting](#troubleshooting) · [Input diagnosis](DIAGNOSTICS.md) |
| Upgrade, roll back or recover | [Package management](PACKAGE_MANAGEMENT.md) |

Configuration is stored for the current user; project bindings can select named display schemes. Rendering reads Claude input, local Git, transcripts and state without network requests or model tokens. Explicit source refresh is separate. The question-and-answer wizard uses model turns.

Single-line CLI examples work in Bash, Zsh and PowerShell. Windows uses `claude-statusline.cmd`, or Node with the absolute installed JavaScript entry. `<CLAUDE_CONFIG_DIR>` stands for the selected configuration directory. Omit the explicit option to use `CLAUDE_CONFIG_DIR`, or `~/.claude` when the variable is unset or blank.

The current distribution is the TypeScript npm package. Python installations can be retained for explicit rollback; see [upgrading](#upgrading). Development and build instructions are in the [development guide](development/README.md).

## Contents

- **Getting started**
  - [Quick start](#quick-start)
  - [Feature overview](#feature-overview)
  - [Requirements](#requirements)
  - [Installation and integration](#installation-and-integration)
  - [Choose a configuration entry point](#choose-a-configuration-entry-point)
  - [Language and save behavior](#language-and-save-behavior)
- **Configure**
  - [Configuration recipes](#configuration-recipes)
  - [Terminal editor](#terminal-editor)
  - [In-session editor (Client)](#native-configuration-editor)
  - [`/statusline-config` wizard](#statusline-config-wizard)
  - [Find items and review imports](#find-items-and-review-imports)
  - [Component composition](#component-composition)
  - [Formatting, layouts and presets](#formatting-layouts-and-presets)
  - [Quick setup, text editing and explanation](#quick-setup-text-editing-and-explanation)
  - [Unicode text and terminal widths](#unicode-text-and-terminal-widths)
  - [Settings and configuration files](#settings-and-configuration-files)
- **Understand and diagnose**
  - [Understand displayed data](#understand-displayed-data)
  - [`doctor` diagnostics](#doctor-diagnostics)
  - [Troubleshooting](#troubleshooting)
  - [Repair installation preferences](#repair-installation-preferences)
  - [Exit codes](#exit-codes)
  - [Current limitations](#current-limitations)
- **Maintain**
  - [Upgrading](#upgrading)
  - [Migrate the installation layout](#migrate-installation-layout)
  - [Uninstalling](#uninstalling)
  - [Backups and rollback](#backups-and-rollback)
- **Appendix**
  - [Related documentation](#related-documentation)

## Quick start

Use Node 22 or 24, npm and Claude Code CLI in an interactive terminal. On Windows, replace the `claude-statusline` commands below with `claude-statusline.cmd`. See [requirements](#requirements) for platform and host conditions.

```text
npm install --global --ignore-scripts @fbincon/claude-code-statusline
claude-statusline setup --dry-run
claude-statusline setup
```

<a id="restart-claude-code-in-a-trusted-terminal-then"></a>

Check setup's integration result, **restart Claude Code in a trusted terminal**, then run:

```text
claude-statusline doctor
```

For later display changes, open `/statusline-configure-native` in Claude or run `claude-statusline configure` in a terminal. Press Ctrl+P to browse built-in schemes. Highlight a scheme to see its sample, then press Enter to review and choose how to save. See [editor operations](EDITORS.md).

[First-use setup](SETUP.md) covers TTY conditions, dry runs, separate commits and recovery. For offline installation, direct `install` or existing integration conflicts, see [installation and integration](#installation-and-integration).

## Feature overview

[Conditional visibility, item colors, themes and Powerline](APPEARANCE.md) explains the shared controls, raw-observation rules and migration recovery.

Choose from 65 main metrics and 15 subagent metrics, plus text and flexible spacers in both scopes. Defaults enable 10 main items and 5 subagent items. Both editors present the Main, Subagents, Layout and Settings pages in that order. They provide fixed sample previews, formatting, eight complete display schemes and six original presets, and portable JSON files.

The main line reports main/session data; each subagent row reports its own task. Task timing includes subagent work and main-agent wrap-up. [Display definitions](DISPLAY_ITEMS.md) explain sources, scope, missing observations, and metric limits.

## Requirements

| Platform | Environment |
| --- | --- |
| Linux | Node 22.x or 24.x, x64 |
| Windows 10/11 | Node 22.x or 24.x, x64 |
| macOS 14+ | Node 22.x or 24.x, Intel / Apple Silicon |

Install Claude Code CLI and npm; the pinned validation toolchain uses npm 11.19.0. Git is needed for Git fields and source builds. Windows ARM devices use x64 Node emulation; native Windows ARM64 and 32-bit runtimes are outside the support contract. The package bundles native dependencies and needs no Python or compiler.

The six known validation gaps remain unverified; accepted scope and historical release decisions are recorded in [testing and acceptance](development/testing.md#known-validation-gaps).

| Feature | Claude Code requirement |
| --- | --- |
| Main line, CLI, terminal editor, wizard | Available on older/unknown hosts; unavailable data is omitted |
| Custom subagent rows via the command callback | 2.1.205–2.1.322, 2.1.326–2.1.332 |
| Custom subagent rows via the AgentRow Mod | 2.1.326+ |
| Subagent lifecycle hooks | 2.1.205+ |
| Configured effort in custom subagent rows | 2.1.214–2.1.322, 2.1.326+ |
| Local argument-based slash commands, external entry | 2.1.258+ |
| In-session Client editor | 2.1.287+ |
| Native timing and advanced live-metrics collection | 2.1.289+ |

The external launcher uses tmux or GNOME Terminal on Linux, tmux or Terminal.app on macOS, and a system new console on Windows. In other terminal environments, run the terminal editor directly. After crossing a host-version requirement, rerun `install` and `doctor`.

## Installation and integration

### Install the npm package

```text
npm install --global --ignore-scripts @fbincon/claude-code-statusline
```

To install an exact stable version from npm, append `@VERSION` to the package name, using the release tag without the leading `v`. Package installation and Claude integration are separate steps. Ensure the npm command directory is on PATH. Windows npm wrappers are `.cmd` and `.ps1`. Claude integration binds the absolute Node executable and JavaScript entry.

### Offline installation

Choose the exact stable tag from the release list. Download the four release files for that tag into one directory. These are `fbincon-claude-code-statusline-VERSION.tgz`, the rebuildable `claude-code-statusline-VERSION-source.tar.gz`, `build-manifest.json` and `SHA256SUMS`. For current TypeScript releases, download the package and source archive from the version-pinned GitHub Release; `build-manifest.json` and `SHA256SUMS` are available from GitHub or the Gitee Release. Python-era releases keep all attachments on both hosts. Verify the three files listed in `SHA256SUMS` before installing. [GitHub Releases](https://github.com/fbincon/claude-code-statusline/releases) · [Gitee Releases](https://gitee.com/fbincon/claude-code-statusline/releases)

In the Linux example, replace `VERSION` with the version from the selected tag.

```bash
sha256sum -c SHA256SUMS &&
  npm install --global --offline --ignore-scripts "./fbincon-claude-code-statusline-VERSION.tgz"
```

On macOS, use `shasum -a 256 -c SHA256SUMS` for the checksum step. In PowerShell, use `Get-FileHash -Algorithm SHA256 -LiteralPath FILE` for each listed file and compare the hashes with `SHA256SUMS`. Once they match, run the same npm command for the verified local tgz. For source builds, use the attached rebuildable archive. [Build from source](development/README.md#build-and-install-from-source)

### Integrate with Claude Code

Ensure the npm command directory is on PATH. For a new installation, follow the guided [Quick start](#quick-start); [first-use setup](SETUP.md) explains the full flow. For direct integration, use:

```text
claude-statusline --version
claude-statusline install --dry-run
claude-statusline install
claude-statusline doctor
```

Windows uses `claude-statusline.cmd` or the explicit Node/JavaScript entry. Restart Claude Code in a trusted terminal to load the installed plugins and commands. For a guided display preview and integration review, use [first-use setup](SETUP.md).

### What `install` does

The installer merges owned status-line commands, timing/subagent hooks, configuration skills, and compatible editor integrations into the user configuration. It preserves unrelated settings and hooks, backs up actual changes, and uses atomic writes. Repeated installation is idempotent.

A fresh installation keeps product files under `claude-statusline/` in the selected Claude directory. Claude continues to own its settings, skills directory, plugin registry and plugin cache. Existing installations use their active layout until you choose to migrate. [Configuration paths](reference/cli.md#configuration-files)

Direct installation saves the **Featured** icon style when the selected directory has no display file, Profile library, installation binding, owned skill marker, verified uninstall backup or Claude status-line command for the main or subagent scope. A directory with all traces removed can look like a first installation. Reinstallation and upgrades preserve existing icon choices, including the implicit traditional display of earlier installations without a display file. To try a different style in an established installation, open **Settings → Formatting → Icons** or use `claude-statusline config set icons featured`. [Component icons](APPEARANCE.md#component-icons)

The two editor entries default on when there is no saved preference. Explicit parameters override saved preferences, which override defaults. Unsupported integrations suspend without losing the preference. Native timing and advanced collection default off on fresh installs. Use `install --native-timing` to enable timing separately or `install --live-metrics` to enable both by default. Existing valid padding, refresh and Vim-indicator choices remain. A new installation refreshes once per second. [Collection options](#opt-in-live-state)

### Preview installation

`claude-statusline install --dry-run` lists changed files, affected Claude settings, backup scope, planned plugin operations and restart needs. For example, when only an owned skill needs a refresh, the preview names the skill file even when `settings.json` needs no edit. The preview reports the effective timing, live collection and source automatic refresh choices. It leaves files untouched and identifies host operations that still need verification.

To apply the reviewed changes, rerun `install` with the same options, replacing `--dry-run` with `--expected-revision REV` from the preview. Preview again if the reviewed target changes. [Install and uninstall options](reference/cli.md#installation-and-diagnostics)

If the selected Claude directory is bound to a different build at the same version, inspect the recorded installation and current file inventory before reconnecting. The installer then requires the reviewed revision. A separate ownership conflict may still require explicit confirmation through `--force`.

If the preview reports a damaged preference, a newer schema or incorrect permissions, address the named file before installing. Even explicit installation flags and `--force` preserve that file. See [repair installation preferences](#repair-installation-preferences).

### Handle an existing status line or skill with the same name

The installer rejects conflicting third-party status-line settings or same-name skills before changing files. Inspect the reported conflict and use `claude-statusline install --force` only if you intend to replace those resources. Native command and plugin identity conflicts require resolving ownership. You can later review restoration of the main status line recorded during a forced takeover. See [uninstalling](#uninstalling).

To preserve a third-party subagent renderer, run `claude-statusline config set subagent-statusline off`, then ordinary `install`. Installation flags and ownership behavior are in the [CLI reference](reference/cli.md#installation-and-diagnostics).

### macOS installation and validation boundaries

macOS uses the same npm package and installation flow, with Intel and Apple Silicon native dependencies bundled. Terminal.app is the supported desktop external launcher; tmux popup is preferred when available. SSH and sessions without a graphical desktop should use the terminal editor or CLI.

For a reproducible workflow and versioned captures, see the [showcase](SHOWCASE.md) and [image index](images/README.md). For the known macOS Client input limitation, see the [focus checks](#macos-mouse-reporting-and-client-focus).

## Choose a configuration entry point

| Entry | Best suited to |
| --- | --- |
| `claude-statusline setup [--dry-run]` | [Guided display preview and integration review](SETUP.md) |
| `/statusline-configure-native` | [Configure inside the current Claude session](#native-configuration-editor) |
| `/statusline-configure` | [Launch a separate supported terminal from Claude](#external-terminal-statusline-configure) |
| `claude-statusline configure` | [Configure in the current terminal, including SSH](#standalone-interactive-tui) |
| `/statusline-config` | [Answer guided questions using Claude model turns](#statusline-config-wizard) |
| `claude-statusline config ...` | [Set exact values or automate configuration](reference/cli.md#configuration-command-reference) |

All entries share user settings. Two open editors keep separate drafts; a stale draft cannot overwrite a newer saved revision.

## Language and save behavior

| Setting | Affects | When saved | Cancelled with the display draft? |
| --- | --- | --- | --- |
| Interface language | CLI, editor and wizard messages | Immediately in Settings; `--language` overrides one invocation | No |
| Statusline language | Built-in output labels, known states and samples | With display Save in an editor; explicit writes in CLI | Yes, for unsaved display changes |
| Claude host preferences | Claude's own appearance and behavior | Separate Apply | No |

<a id="native-editor-preview"></a>

<a id="v130a2-external-tui-and-in-session-client"></a>

### Interface language

Supported codes are `en` (English), `zh-CN` (Simplified Chinese), `zh-TW` (Traditional Chinese, Taiwan), `zh-HK` (Traditional Chinese, Hong Kong), `ja` (Japanese), `ko` (Korean), `es` (Spanish), `fr` (French), `de` (German), `pt-BR` (Brazilian Portuguese), `ru` (Russian), and `id` (Indonesian). Selection is explicit; system locale settings do not change it. Codes are case-sensitive; `pt-BR` is supported, while `pt` and `pt-br` are not aliases. Use Left/Right to cycle through this order. Existing `zh-Hant` arguments and saved preferences remain accepted as Taiwan. Reads leave files untouched; explicit saves and exports write `zh-TW`.

The product runtime range is `^22.0.0 || ^24.0.0`; source development and reproducible release builds still use Node 24.21.0/npm 11.19.0. After upgrading, rerun `claude-statusline install` and restart Claude Code to update the editor protocol and matching resources; current versions are in the [CLI reference](reference/cli.md#protocol-and-schema-versions). Before downgrading, restore a compatible pre-upgrade display backup through the current package’s recovery flow. If the older version lacks a selected language, reset both interface and output languages to English before restoring that backup.

The CLI, terminal editor and in-session Client default to English. In Settings choose **Interface language (saved immediately)** → **English / 简体中文 / 繁體中文（台灣） / 繁體中文（香港） / 日本語 / 한국어 / Español / Français / Deutsch / Português (Brasil) / Русский / Bahasa Indonesia**. The language is shared across both editors and CLI, independent of Claude's own theme and language settings.

```text
claude-statusline config language show
claude-statusline config language show --json
claude-statusline config language set zh-CN
claude-statusline config language set en
claude-statusline config language reset
claude-statusline --language zh-CN configure
claude-statusline --language en config --help
```

The first two lines read the saved preference; `--json` emits the stable preference object. `reset` saves English. Put the optional `--language` before the command; it overrides the saved preference for that invocation without writing it. An editor opened with that override can still save a new language through Settings. For an isolated directory use `claude-statusline config --config-dir /path/to/config language set zh-CN`.

A switch saves immediately and preserves the current page, selected field, search, input and display draft. It recomputes terminal layout and redraws translated text. Save/cancel continues to govern display changes only; a failed language write keeps the previous language and reports the error. Other open windows read the new preference when reopened or through their existing reload action. Search matches IDs, names and descriptions in all twelve languages, and custom labels in any interface language.

The menu descriptions for `/statusline-config` and `/statusline-configure` use the interface language saved when you install the skills. After changing languages, run `claude-statusline install` in the same configuration directory and restart Claude Code to refresh those two descriptions. You can keep using the commands while their descriptions are in the previous language. The in-session editor and task viewer read the interface language when they register their commands.

The UI language has its own preference file in the active layout. Missing or invalid preferences fall back to English. Explicit set/reset backs up and repairs corrupt preferences within the supported read range. Reinstall, upgrades, ordinary uninstall, display reset, presets and portable import/export preserve this independent preference. [UI language file](reference/cli.md#shared-interface-preference)

Interface language does not change actual statusline samples/output. Model names, paths, branches, commands, IDs, configuration values and custom labels retain their identity. The model-based wizard reads the interface preference on each invocation and uses localized CLI descriptions; JSON catalogs retain English metadata and stable IDs.

### Statusline language

The independent display option defaults to `en`. Choose **Statusline language (save with display settings)** in either editor; options always use **English / 简体中文 / 繁體中文（台灣） / 繁體中文（香港） / 日本語 / 한국어 / Español / Français / Deutsch / Português (Brasil) / Русский / Bahasa Indonesia**. Preview uses the draft language immediately. Save persists it with other display settings; Cancel discards it. Actual output changes on the next refresh, without restarting Claude.

For example, keep the interface in Spanish and use Brazilian Portuguese for output. These explicit CLI writes save each setting independently:

<!-- docs-example: guide-language -->

```text
claude-statusline config language set es
claude-statusline config set statusline-language pt-BR
claude-statusline config show --json
```

This applies to the main line and all custom subagent rows. Translate built-in phrases and known lifecycle/permission/effort/cache/review values; preserve unknown values, user labels/icons, model names, paths, branches and task/tool names. Keep numbers, currency, `K/M`, `d/h/m/s`, `tok/s`, Git, PR and other technical units. A null label inherits a localized default; an empty label suppresses it; custom labels take precedence.

`statusline_language` lives in the current display schema and participates in revisions, previews and portable exports. Historical v1–v5 reads/imports default to English without rewriting files; explicit saves back up and migrate. Presets preserve the language. Full imports use the file's language; selective imports change it only when the display-language option is selected. Display reset restores English. `--statusline-language` is optional only within a complete `config apply` invocation, which also supplies the item selection and requires this tool to own the installed status line; omitting it preserves the current value. For a standalone language change, use `claude-statusline config set statusline-language <code>` (see the [statusline language reference](reference/cli.md#statusline-language)). Interface preferences and runtime observations remain independent.

Before downgrading to a release that lacks a selected language, set both languages to `en` with `config language reset` and `config set statusline-language en`. Then follow the steps for compatible configuration and matching native resources. [Version compatibility](#version-compatibility) · [Backups](#backups-and-rollback)

<a id="常用配置配方"></a>

## Configuration recipes

`config set-items` replaces the complete enabled selection; `config enable` and `config disable` add or remove individual items without rewriting the others. Enabling a previously disabled item in a simple automatic layout appends it, so use `order` or `set-items` to restore an exact order.

<a id="精简开发视图"></a>

### Minimal development view

<!-- docs-example: guide-recipes -->

```bash
claude-statusline config set-items model-with-effort current-dir git context-remaining task-timer
claude-statusline config set directory-style home
claude-statusline config set separator-style compact
```

<a id="只保留限额与-token"></a>

### Keep only limits and tokens

```bash
claude-statusline config set-items five-hour-limit weekly-limit spend-limit tokens
```

<a id="显示项目本机和两种上下文百分比"></a>

### Show project, hostname, and both context percentages

<!-- docs-example: guide-context -->

```bash
claude-statusline config enable project-name hostname context-used
```

Keeping the default context items displays `Context N% left`, `Context N% used`, and the model's full window size together. In local sessions on Claude Code 2.1.336 or later, the percentages use the auto-compact window when automatic compaction is on. To show one percentage, use `disable context-remaining` or `disable context-used`. [Context percentages and capacity](DISPLAY_ITEMS.md#context-percentages-and-capacity)

<a id="关闭颜色适配基础终端或日志录制"></a>

### Disable colors for basic terminals or log recording

```bash
claude-statusline config set colors off
```

<a id="使用标准-ansi-色而不是-24-位-rgb"></a>

### Use standard ANSI colors instead of 24-bit RGB

```bash
claude-statusline config set colors on
claude-statusline config set palette ansi
```

<a id="临时隐藏一个条目之后追加恢复"></a>

### Temporarily hide an item and append it again later

```bash
claude-statusline config disable tokens
claude-statusline config enable tokens
```

The second command appends `tokens` to the end rather than restoring its previous position. Use `order` or rerun `set-items` to restore an exact position.

<a id="reset-display-defaults-while-keeping-the-installation"></a>
<a id="恢复出厂显示配置但保留安装"></a>

### Reset display and host defaults while keeping the installation

`config reset` restores the built-in display defaults, including traditional icons. When this tool owns the installation, it also restores the default host padding, refresh and Vim-indicator values. Bound projects keep their Profiles.

```bash
claude-statusline config reset
claude-statusline config show
```

<a id="terminal-editor"></a>

## Terminal editor

`claude-statusline configure` and `/statusline-configure` open the same terminal TUI with shared configuration, keys and save behavior. See [configuration editors](EDITORS.md) for the full workflow.

<a id="standalone-interactive-tui"></a>

### Standalone entry: `claude-statusline configure`

In a real terminal outside Claude Code, run:

```text
claude-statusline configure
```

On Windows use `claude-statusline.cmd configure`. The current CLI must own the installation, configuration must be valid, stdin/stdout must be TTYs and the minimum size is 64×18. See [opening conditions](EDITORS.md#open-an-editor) and [full keyboard controls](EDITORS.md#keyboard-controls).

<a id="external-terminal-statusline-configure"></a>

### External entry: `/statusline-configure`

Run `/statusline-configure` without arguments inside Claude Code, using 2.1.258+ and a supported launcher. This entry is enabled independently of Client; see [installation combinations](#editor-installation-combinations-and-compatibility). Save, cancellation and errors return a short result to the original conversation. [Opening an editor](EDITORS.md#open-an-editor) covers launchers and timeouts. If launching fails, run `claude-statusline configure` directly in a terminal.

Open **Settings → Interface → Shortcuts** in either editor. Use Left/Right in the list to edit shared keys or override them for one editor. Press `?` to check which pages use a key or resolve a conflict. To inspect Save without opening an editor, run `claude-statusline config shortcuts show save`. [Customize keyboard shortcuts](EDITORS.md#customize-keyboard-shortcuts) · [Preview or transfer shortcuts](reference/cli.md#shortcut-commands)

<a id="external-tui-sections"></a>
<a id="external-tui-sections-and-page-hierarchy"></a>

### Terminal editor sections and page hierarchy

Content and the fixed-sample preview have separate regions; footer hints follow the current operation. See [terminal page regions and footer](EDITORS.md#terminal-page-regions-and-footer).

<a id="external-terminal-colors"></a>

### Terminal editor colors

Controls follow the terminal's default foreground/background; previews use the selected display palette. See [terminal colors](EDITORS.md#terminal-colors) and [color capability](APPEARANCE.md#terminal-color-capability).

<a id="native-configuration-editor"></a>

## In-session editor (Client)

`/statusline-configure-native` opens Client inside the current Claude Code session without another terminal. It shares configuration, directory, catalog, exclusion rules and atomic saves with external `/statusline-configure`, while each editor keeps its draft. Stable defaults both entries on; restart Claude Code in a trusted terminal after installation.

### Opening, navigation and editing

```text
/statusline-configure-native
```

Click inside Client before using the keyboard. Esc belongs to the host; Ctrl+G cancels field input. See [opening conditions](EDITORS.md#open-an-editor) and [full keyboard controls](EDITORS.md#keyboard-controls).

### Saving, conflicts and recovery

Saving rejects stale revisions and retains conflicting drafts. See [save, cancel and recovery](EDITORS.md#save-cancel-and-recover). macOS Client interaction remains unverified; see [focus checks](#macos-mouse-reporting-and-client-focus).

### Page hierarchy and pagination

Pages, field pagination and footer hints follow pane size and input state. See [Client pagination and footer](EDITORS.md#client-pagination-and-footer).

### Preview background and colors

Client follows Claude's applied theme; preview background is an independent UI preference. See [Client preview background](EDITORS.md#client-preview-background).

### Editor installation combinations and compatibility

Without recorded preferences, `claude-statusline install` defaults both entries on. Choose an explicit combination:

| Combination | Command |
| --- | --- |
| Both entries | `claude-statusline install --native-editor --experimental-slash-tui` |
| In-session Client only | `claude-statusline install --native-editor --no-experimental-slash-tui` |
| Terminal editor only | `claude-statusline install --no-native-editor --experimental-slash-tui` |
| Basic integration without either editor entry | `claude-statusline install --no-native-editor --no-experimental-slash-tui` |

The stable `/statusline-configure` entry retains the `--experimental-slash-tui` flag name for compatibility. On Windows use `claude-statusline.cmd`. Each editor has its own preference. Explicit editor flags override recorded preferences, which override defaults. If you disabled the native plugin in Claude, that choice stays in effect across reinstall. Use the separate host plugin option to change it. [Plugin enablement](reference/cli.md#plugin-enablement)

| Claude Code version | External `/statusline-configure` | In-session `/statusline-configure-native` |
| --- | --- | --- |
| 2.1.287+ | Default on | Default on |
| 2.1.258–2.1.286 | Default on | Suspended |
| Older or unrecognized | Suspended | Suspended |

Defaults apply only to entries without recorded disablement. Unsupported entries do not block basic integration or the other entry; explicit enabling also retains the preference and suspends the affected entry. Rerun `install` and `doctor` after host upgrades/downgrades. Support restores the entry according to preference; only tool-recorded suspension is automatically reenabled. Meanwhile use `claude-statusline configure`, `claude-statusline config ...` or the `/statusline-config` wizard, which uses model turns.

## `/statusline-config` wizard

Run `/statusline-config` without arguments to answer questions about main/subagent items and display options. The wizard uses Claude model turns, preserves the relative order of retained items, appends newly enabled items, and submits one atomic `config apply` after all questions are complete. Cancelling midway does not save settings.

After upgrading, rerun `claude-statusline install` for the selected Claude configuration directory and restart Claude Code to load the matching skill.

The wizard edits the user-default configuration in the selected Claude configuration directory. Projects bound to named profiles keep their own display; host settings remain shared within that directory. Use an editor's target selector or terminal `config profile` / `config project` commands to manage profiles and bindings. The wizard reads saved interface language, current settings and both catalogs first. It starts from the current values, splits larger choices into bounded question pages and preserves answers across pages. A page's “None” choice clears only that page's items; explicit “Keep current” choices retain the saved value. Cancellation or an unresolved answer prevents the final save.

Repeated metrics, text/spacer instances, groups or main-row alignment rules need the instance-aware editors or explicit instance/group/alignment commands. The wizard detects these structures before asking questions and stops without modifying them. It also stops if the integration is absent or another tool owns the subagent renderer. It preserves appearance fields outside the guided form; discover current theme and advanced appearance choices through command help or either editor.

Before the questions, the wizard reads the target summary and saves its review revision for the final `config apply`. The backend checks that revision under lock, including the saved display, shared host fields, installation and project binding. If the review is stale, the wizard keeps your answers in the conversation so you can compare them with a fresh snapshot. After a successful save, it reads back the settings and reports which display was saved and which one the project uses. [CLI review and save](reference/cli.md#config-target-review)

Supported argument-based operations are `show`, `list-items`, `set-items`, `enable`, `disable`, `order`, `subagents`, `set`, `apply`, `item`, `instance`, `group`, `alignment`, `layout`, `preset`, `import`, `export`, `language`, and `reset`:

```text
/statusline-config set-items model-with-effort current-dir git context-remaining task-timer
/statusline-config show
```

On 2.1.258+ the local hook handles these operations without a model turn, when hooks are enabled. Older/unknown hosts or a disabled hook use the skill in a model turn. The slash parser shares these operations with the terminal CLI, including their supported dry runs and structural review flags. `profile` and `project` management remain terminal CLI/editor operations; slash commands do not accept arbitrary terminal commands or a leading `--config-dir`. See [slash execution](reference/cli.md#slash-command-support).

Use this tool's configuration commands; Claude's built-in `/statusline` may replace `statusLine.command` with a different implementation.

<a id="item-discovery-import-review"></a>

## Find items and review imports

On Main/Subagents, use `/` to search, choose category filters and open item details. Filtered items can be toggled or formatted; clear filters before reordering. See [finding items](EDITORS.md#find-items-and-inspect-requirements) for full search rules and read-only source requirements.

Settings import compares with the unsaved draft. Acceptance applies only to the draft; saving is separate. Cancellation keeps the previous draft. See [import review and export](EDITORS.md#presets-import-review-and-export); [presets and portable configuration](#presets-and-portable-configuration) covers CLI installation prerequisites and dry-run examples.

## Component composition

Main and Subagents show configured instances. Each copy has independent formatting, colors and conditions. Text and flexible spacers support symbols and left/right layouts; defaults remain unchanged. See [components and layout](COMPOSITION.md) for keys, instance CLI, migration and downgrade recovery.

<a id="formatting-layout-presets"></a>

<a id="formatting-layouts-and-presets-v160"></a>

## Formatting, layouts and presets

Settings covers model names, numbers, labels, icons, allowance balance and utilization, reset-time styles and risk colors. Use the global controls for consistent formatting, and open a specific instance with Ctrl+E for its own choices. Check Preview before saving. [Display option reference](reference/cli.md#display-and-host-options)

The Featured, Rich and Compact icon styles use the space available in the row. You can also choose a glyph for one instance, such as `🤖` for the model, or type your own. [Icon styles and presets](APPEARANCE.md#component-icons)

Warning defaults to 70, critical to 90; thresholds default off. Set warning-threshold and critical-threshold with warning below critical.

```bash
claude-statusline config set model-name short
claude-statusline config set number-format grouped
claude-statusline config set threshold-colors on
```

Risk colors default off, with warning 70% and critical 90%. Colors use actual utilization even when an allowance displays remaining balance. Missing observations stay unavailable, zero remains zero, and expired allowance/reset data is suppressed.

### Explicit layout and subagent visibility

`config layout auto` wraps at the available width. Give `config layout explicit` comma-separated rows in component order. Reordering keeps a break with its instance or group, and explicit layout fits content within the assigned rows. Use `config item main|subagent TYPE_ID OPTION VALUE` to set options by display item type. Use `config instance main|subagent set ID OPTION VALUE` to select a specific copy. Options include labels, icons, priority (0–100), maximum width (2–10000 or `none`) and formatting. Enter `inherit` to clear a text or format override. [Row boundaries and CLI layout](COMPOSITION.md#explicit-row-boundaries)

```bash
claude-statusline config set-items model current-dir context-used
claude-statusline config layout explicit model,current-dir context-used
claude-statusline config item main model priority 100
claude-statusline config item main current-dir max-width 32
claude-statusline config set subagent-hide-completed on
claude-statusline config set subagent-row-limit 6
claude-statusline config set subagent-task-max-width 48
```

`subagent-visibility` accepts `all` or `running`. Row and task limits accept `none` to restore their defaults. A row limit of `0` hides all custom rows managed by Claude Statusline.

With a positive limit, the AgentRow Mod gives eligible top-level tasks priority over nested tasks. Successfully completed tasks can use slots left by other eligible rows when `subagent-hide-completed` is off. Host row order still determines where each selected row appears. If the top-level rows fill the limit, opening a parent can leave its children without a slot. [Subagent row rules](reference/cli.md#subagent-rows-and-the-three-scopes)

### Presets and portable configuration

The [scheme catalog](SCHEMES.md) lists the eight complete schemes and the six original presets. Both rebuild display components, layouts and individual overrides. Each assigns priorities to keep the information most useful for its purpose. Complete schemes also set global appearance. The original presets keep the current theme, colors, palette, directory and separator settings.

All presets retain output language, interface language, host settings and collector choices. You can edit the resulting display before saving. `--dry-run` prints a validated draft. Imports accept portable envelopes and compatible display-only files. Display-only files retain the current refresh options.

Real `config preset` and `config import` writes save host settings as part of the draft, so they require this tool to own the installed status line; run `claude-statusline install` first. `--dry-run` variants and `config export` do not require ownership.

<!-- docs-example: guide-preset-import -->

```bash
claude-statusline config preset developer --dry-run
claude-statusline config export statusline.json
claude-statusline config import statusline.json --dry-run
```

After `install` establishes ownership, omit `--dry-run` to save the preset or import:

```bash
claude-statusline config preset developer
claude-statusline config import statusline.json
```

Portable files share display settings and tool-managed padding, refresh and Vim options. Export to a separate file, validate the import with `--dry-run`, then apply it. `--overwrite` permits replacing an eligible export destination. The same destination checks apply to display, Profile and shortcut exports. [Transfer format](reference/cli.md#portable-import-export) · [Protected destinations](reference/cli.md#export-destinations)

### Editing formats and layouts in either editor

Use Ctrl+E on Main/Subagents for item formatting, and Layout for automatic/explicit rows and row boundaries. See [formats and layouts](EDITORS.md#formats-and-layouts) for operations and [composition](COMPOSITION.md) for component, group and alignment rules. [Save and recovery](EDITORS.md#save-cancel-and-recover) covers saving, cancellation and saved-state checks.

### Claude preferences apply separately

Claude preferences are applied separately in Client Settings. Display Save/Finish does not implicitly apply them. See [Claude preferences apply separately](EDITORS.md#claude-preferences-apply-separately).

<a id="phase-5-preview-installation"></a>
<a id="phase-5-stable-installation"></a>

<a id="quick-setup-and-explanation"></a>

## Quick setup, text editing and explanation

### Quick setup

In `/statusline-configure-native` or `claude-statusline configure`, choose **Built-in presets · Quick setup** in Settings or press the default **Ctrl+P**. The preview follows the highlighted scheme. You can compare it with the opening draft before choosing a save action. See [Quick setup](SCHEMES.md#editor-quick-setup).

### Text input

Client Esc belongs to the host. See [text input](EDITORS.md#text-input) for cursor editing, limits and paste behavior.

### Sample explanation

After Ctrl+E, choose **Configuration and sample explanation** to inspect how the draft affects fixed samples. It does not read the actual session or enable collection. See [sample preview and explanation](EDITORS.md#sample-preview-and-colors).

## Unicode text and terminal widths

Wrapping, truncation and text deletion preserve complete graphemes; actual glyphs depend on the terminal and font. See [composition](COMPOSITION.md#unicode-text-and-terminal-widths) for column-width and truncation rules.

## Settings and configuration files

### Display and host options

Use Settings or `config set OPTION VALUE` for appearance, directory styles, separators, scope labels, refresh, and subagent visibility. Host options `padding`, `refresh-interval`, and `hide-vim-mode-indicator` require installation ownership. Full values and defaults are in the [option reference](reference/cli.md#display-and-host-options).

Use **Settings → Appearance** to control when the main session label appears or customize its text and colors. The default shows it while the session has an active subagent and hides it on the next refresh after the last one ends. [Main session label](APPEARANCE.md#main-session-label)

`refresh-interval event` refreshes only on Claude events. Use `claude-statusline config set refresh-interval 1` to request an update every second. Claude Code can combine events or cancel an unfinished command, so visible updates can still skip a second. [Host refresh behavior](https://code.claude.com/docs/en/statusline#when-the-status-line-updates)

### Configuration files

Use the CLI or an editor to change the active configuration. Each layout has separate files for display, Profiles, source permissions and editor preferences. For example, the Native editor preference lives in `claude-statusline/config/native-editor.json` in the current layout and `claude-statusline-native.json` in the legacy layout. Check the active layout before locating a file and check version compatibility before restoring an older backup. [Configuration files](reference/cli.md#configuration-files) · [Version compatibility](#version-compatibility)

### Custom configuration directory and environment variables

For management commands use `--config-dir`; with `config`, put it before the action:

```text
claude-statusline config --config-dir /path/to/claude-config show
claude-statusline configure --config-dir /path/to/claude-config
```

The explicit directory takes precedence over `CLAUDE_CONFIG_DIR`. Omit the option to use the environment or, if the variable is unset or blank, `~/.claude`. An explicit empty or all-whitespace value is rejected. Use the same directory when starting Claude Code and managing the integration. [Environment variables and shell examples](reference/cli.md#custom-configuration-directory-and-environment-variables)

## Understand displayed data

### Configurable display items

Use the catalog to inspect supported IDs and current enablement:

```text
claude-statusline config list-items
claude-statusline config subagents list-items
```

Select items in an editor or enable them by ID. These optional main items cover common needs.

| Group | Optional IDs |
| --- | --- |
| Identity and session | `project-name`, `hostname`, `version`, `session`, `agent` |
| Modes | `fast-mode`, `thinking`, `vim-mode` |
| Repository | `pr`, `repo`, `worktree` |
| Context and usage | `context-used`, `cost`, `prompt-cache` |

For the full catalog, host requirements and unavailable-data behavior, see [common optional main items](DISPLAY_ITEMS.md#common-optional-main-items), [main items](DISPLAY_ITEMS.md#main-items) and [subagent items](DISPLAY_ITEMS.md#subagent-items). For scripting, see [catalog commands](reference/cli.md#configurable-display-items).

### Main status line fields

To interpret the main line, see [Git markers](DISPLAY_ITEMS.md#git-markers) and [token fields](DISPLAY_ITEMS.md#token-fields). To investigate `Git!`, use the [Git troubleshooting steps](#git-information-is-missing-or-shows-git).

<a id="task-timing-preview"></a>
<a id="task-timing"></a>
<a id="prompt-timing-markers"></a>
<a id="prompt-计时标记"></a>

#### Task total and execution time

Use `task-timer` for total task time and `task-active-timer` for execution time. See the [clock definitions, markers and availability](DISPLAY_ITEMS.md#timer-definitions).

To show execution time, run these commands with Claude Code 2.1.289 or later.

```text
claude-statusline install --native-timing
claude-statusline config enable task-active-timer
claude-statusline doctor
```

Restart Claude Code after changing collector integration. If execution time is still missing, check the integration result in `doctor` and the [observation requirements](DISPLAY_ITEMS.md#timer-definitions).

<a id="子-agent-行与三种作用域"></a>

### Subagent rows and the three scopes

Each subagent row shows one task. See [display scopes](DISPLAY_ITEMS.md#display-scopes) for how fields with the same name differ between the main line and subagent rows. For missing rows or a third-party override, see [subagent troubleshooting](#subagent-rows-are-missing-or-ownership-conflicts-occur).

Subagent `model-with-effort` and `effort` show a qualifying session observation with `~` when the task supplies no configured effort. Set **Session effort fallback** to **off** on an instance to display only its configured effort. [Effort sources and time limits](DISPLAY_ITEMS.md#session-effort-fallback)

### Opt-in live state

Collection and display selection are separate steps. Enable advanced live collection and native timing, then select the fields you want.

```text
claude-statusline install --live-metrics
claude-statusline config enable run-state permission-mode active-agents task-progress last-tool
claude-statusline doctor
```

Restart Claude Code to load collection. Additional collected items are `ttft`, `output-rate`, `prompt-input-tokens`, `prompt-output-tokens`, and `prompt-cost`. Use either editor or `config enable` to select them. They are all off in the default item selection; live collection requires Claude Code 2.1.289+ and does not turn on with an editor alone.

`install --live-metrics` enables advanced collection and native timing by default. Add `--no-native-timing` to leave timing off. `install --no-live-metrics` disables both by default. Add `--native-timing` to keep timing on. Ordinary reinstall preserves saved choices. Missing live observations show `—`, and limited coverage or recent observations can carry `*`. See [metric definitions](DISPLAY_ITEMS.md#live-state-items) for per-field collection and request coverage, and [runtime diagnostics](development/live.md) for collection problems.

`branch-diff` is a separate default-off item backed by local Git and works without the native collector. Select it with `claude-statusline config enable branch-diff`, and configure committed branch comparison with `claude-statusline config set branch-diff-base auto` or a safe local Git ref. It excludes uncommitted worktree edits and does not fetch remotes. [Branch and ended-agent definitions](DISPLAY_ITEMS.md#branch-base-and-ended-agents).

## `doctor` diagnostics

```text
claude-statusline doctor
```

Doctor checks Node, PATH, command and resource ownership, hooks, host compatibility, startup prerequisites and configuration. Skill checks compare the installed body with the bundled template. Host checks validate padding, refresh interval and Vim-indicator options.

For managed plugins, look at the product preference, Claude disablement, compatibility, registration and resource checks separately. A registration or cache match establishes what is installed. Session load and use require evidence from a running Claude session.

Doctor reports private preference permission mismatches and checks the effective runtime and cache directories, including an override. To test writability, it creates and removes a private temporary file in an existing directory. It reports missing directories without creating them. Settings and preferences stay intact. Use the editor in an actual Claude session to check GUI focus and interaction.

For a script, use `claude-statusline doctor --json`. Use `claude-statusline doctor --redact` when sending a report for troubleshooting. The report gives the reason and next step for each finding, as well as any probe effects. Run `diagnose` when you have a supplied statusline input to check. [Diagnostic report and sharing](DIAGNOSTICS.md#diagnostic-report-and-sharing)

`[OK]` passes, `[WARN]` can still exit 0, and any `[ERROR]` makes exit 1. For stale integration, run `install`, rerun `doctor`, then restart Claude Code. Resolve ownership conflicts before using `--force`. If the problem is a preference, follow the [separate repair steps](#repair-installation-preferences).

For an existing display configuration file, the schema check reports the supported version, for example `[OK] display config schema: v17`. A valid older file instead reports, for example:

```text
[WARN] display config schema v4 is valid and will migrate to v17 on the next configuration save
```

This warning does not migrate the file: diagnosis and reads preserve its bytes; an actual configuration save backs up and migrates it. The display schema, editor protocol and runtime protocol evolve independently; current versions are in the [CLI reference](reference/cli.md#protocol-and-schema-versions).

<a id="故障排查"></a>

## Troubleshooting

<a id="状态栏不显示"></a>

### Status line does not appear

1. Run `claude-statusline doctor`.
2. Confirm that `claude-statusline` is on PATH.
3. Confirm that `config set-items` has not emptied `items`.
4. Check for `statusLine.command` pointing to this tool in `settings.json`.
5. If Claude Code skips the status line because of trust, restart Claude Code and accept the relevant trust prompt.
6. Check for Claude Code settings that disable hooks/status lines globally.

<a id="子-agent-行不显示或发生所有权冲突"></a>

### Subagent rows are missing or ownership conflicts occur

Run `claude --version` and `claude-statusline doctor`. On Claude Code 2.1.323–2.1.325 the panel uses its built-in rows even when `settings.json` contains an old command. From 2.1.326 the terminal provides the `AgentRow` render site. The command callback returned for a deprecation period and has been verified through 2.1.332. [Claude Code 2.1.323 release notes](https://github.com/anthropics/claude-code/releases/tag/v2.1.323) · [Official Mod render sites](https://code.claude.com/docs/en/plugins/mods/reference#render-sites)

The default installation preference, `auto`, prefers the Mod on compatible hosts. To restore automatic selection after pinning a renderer, run `claude-statusline install --subagent-renderer auto`. Use `legacy` to request the command on a compatible host or `mod` to require the Mod. The renderer preference is separate from editor and collection settings.

Enable custom rows with `config set subagent-statusline on` or by saving the display setting in either editor. An existing installation can write the legacy callback when the host and chosen renderer support it. If custom rows were off in every active configuration during installation, run `install` after enabling them to set up the Mod.

When migrating an owned command, open a fresh trusted Claude Code terminal and start a subagent. The command continues drawing until the Mod has calculated its first applicable batch. The installation then removes the owned command automatically. Run `doctor` to distinguish installation on disk, loading in a session and verification of a row batch. If the Mod is unavailable, `auto` can use the legacy callback on known compatible hosts when policy permits. If `doctor` reports a foreign command, choose how to handle its ownership.

```bash
# On a host with a verified callback, explicitly replace a third-party command
claude-statusline install --subagent-renderer legacy --force

# Keep the third-party implementation and disable only this tool's custom-row target
claude-statusline config set subagent-statusline off
claude-statusline install
```

Turning custom rows off leaves the host or other renderer in control. With custom rows enabled, an empty template or an explicit row filter hides the corresponding row. Opening a subagent transcript keeps the bottom status line attached to the main session.

#### Recover private AgentRow session evidence

If `doctor` reports unsafe permissions or invalid session evidence, close the Claude Code sessions using that configuration. Inspect the exact path from `doctor`. For a regular file owned by the current user under a trusted configuration directory, move the file to a private directory. If the file is a link, reparse point or belongs to another user, inspect the path and ownership before proceeding.

On Linux and macOS, set `evidence_file` to the exact absolute path named by `doctor`. Check that the directory and its parents are trusted and that `ls` shows a regular file you own before moving it.

```bash
evidence_file="$HOME/.claude/claude-statusline/state/integration/agent-row-evidence.json"
ls -ld "${evidence_file%/*}" "$evidence_file"
```

```bash
evidence_backup=$(mktemp -d "${TMPDIR:-/tmp}/statusline-agent-row.XXXXXXXX") &&
  mv "$evidence_file" "$evidence_backup/agent-row-evidence.json"
```

On Windows, use a directory with access restricted to your account. Start a fresh Claude Code session, start a subagent and rerun `doctor` with the same configuration. The Mod creates new evidence and any confirmation from the moved file expires with it.

<a id="statusline-config-不可见"></a>

### `/statusline-config` is missing

```bash
claude-statusline install
claude-statusline doctor
```

Confirm that `/statusline-config skill` is OK in doctor. If installation happened after the current Claude Code session started, open a new session and check command discovery again.

<a id="statusline-configure-不可见或显示-suspended"></a>

### `/statusline-configure-native` is missing, ignores keys or cannot save

1. Run `claude-statusline doctor` to check host 2.1.287+, resources and backend binding. Suspension on an older host is compatibility handling.
2. Check recorded disablement, host plugin disablement, safe/bare mode and policy. If needed, run `install --native-editor` and restart Claude Code in a trusted terminal.
3. Click the Client region once before keyboard use. On macOS, follow [mouse reporting and Client focus checks](#macos-mouse-reporting-and-client-focus); the latest reported macOS configuration remains unverified. Ctrl+G cancels input; Esc remains host-owned.
4. For a save conflict, use `R` to discard the draft and reload when ready. Use `K` to check an unknown save outcome and Retry/Close for failures.
5. For a version or resource mismatch, reinstall the matching npm package in the same prefix. Run `claude-statusline install` and `claude-statusline doctor` using that entry, then restart Claude Code. [Install a verified package](#offline-installation)

### `/statusline-configure` is missing or suspended

Check the host version and recorded preference. Stable defaults this entry on; explicitly restore it with:

```bash
claude --version
claude-statusline install --experimental-slash-tui
claude-statusline doctor
```

Explicit enabling below 2.1.258 or on an unrecognized host retains the preference and suspends the entry without blocking basic installation. After an enabled installation is downgraded, normal `install` retains the preference but suspends and removes the active skill/hook, hiding the command from the slash menu. Upgrade to a compatible version, rerun normal `install`, and open a new Claude Code session.

<a id="实验入口无法打开新终端"></a>

<a id="experimental-entry-point-cannot-open-a-terminal"></a>

### External entry point cannot open a terminal

The tmux path requires valid `TMUX`, `TMUX_PANE` shaped as `%<digits>`, and access to the target server/pane within a 2-second preflight check in the hook environment. An invalid Linux target falls back to GNOME; macOS checks the local graphical session and Terminal.app instead. Missing prerequisites lead to a standalone-command suggestion. Once tmux is selected successfully, failure inside the popup does not launch another terminal.

The macOS Terminal path requires a local graphical session, system Terminal.app, `/usr/bin/open`, and usable process start identity. No handshake within 30 seconds produces an error; first check whether a window opened and the installed Node entry can run `configure` in that terminal. `doctor` checks conditions without opening a window. Over SSH, use the standalone command. If Terminal retains its window after completion, adjust Terminal's window-closing preferences.

GNOME requires `DISPLAY` or `WAYLAND_DISPLAY`, executable `gnome-terminal`, and a usable user D-Bus/graphical session. D-Bus startup errors return a short error to the original Claude conversation. If neither Linux launcher is available, or macOS lacks valid tmux and local Terminal.app conditions, run directly in a terminal:

```bash
claude-statusline configure
```

Windows hosts `CREATE_NEW_CONSOLE` in the system default terminal. Closing the window, abnormal child exit, or absence of a trusted result immediately returns an error to the original conversation. Diagnose directly with `claude-statusline.cmd configure` in PowerShell. The editor uses Node raw TTY/VT input and output. Check that the installed entry runs in a real console and that `doctor` reports valid resources, bindings and a writable runtime directory; it does not print the retired curses diagnostic rows.

The Claude Code hook allows 31 minutes for editor startup, editing and cleanup. If a manual npm upgrade leaves the previous hook timeout in place, rerun `claude-statusline install` and restart Claude Code. The handoff directory is `claude-statusline/run/external-editor/` in the current layout and `statusline_runtime/slash_tui/` in the legacy layout. Automatic cleanup handles only remnants older than 24 hours with this tool's naming prefix and no symbolic links. Leave unfamiliar links in place while checking their ownership.

With `disableAllHooks`, the local launcher does not run. If local interception is unavailable, the fallback skill reports that it could not launch the editor and suggests `claude-statusline configure` in a terminal (`claude-statusline.cmd configure` on Windows) or `/statusline-config`. It prohibits starting a terminal interface through Bash/PowerShell or another model tool; this exception may use a very short model turn. Check the hook settings and try a new session.

<a id="带参数的-slash-命令仍进入模型"></a>

### Slash commands with arguments still enter the model

Usually Claude Code is below 2.1.258, its version is unrecognized, or the local shortcut hook is unsynchronized. Check:

```bash
claude --version
claude-statusline doctor
claude-statusline install
```

Execution through a model turn on older versions is expected compatibility behavior and does not change command semantics.

<a id="配置命令提示-statusline-不属于本工具"></a>

### Configuration commands report that statusLine belongs to another tool

`padding`, `refresh-interval`, `hide-vim-mode-indicator`, full `apply`, and real `preset`/`import` writes save Claude Code host settings. To protect other status lines, these operations require `statusLine.command` to point to the current executable; otherwise they report an uninstalled or foreign status line. `config preset --dry-run` and `config import --dry-run` only preview and do not write; `config apply` and `config set` do not support `--dry-run`.

First inspect:

```bash
claude-statusline config show
claude-statusline doctor
```

If you intend this tool to manage the status line, run `claude-statusline install`. Display items, colors, palette, directory style, and separator can be configured before installation.

<a id="json-配置损坏"></a>

### Corrupted JSON configuration

An invalid user-default display file falls back to built-in user-default settings during rendering; a valid project Profile can still be selected. Diagnostics and normal writes report the invalid file. Restore the user default without deleting Profiles or project bindings:

```bash
claude-statusline config reset
claude-statusline doctor
```

To preserve manual edits, restore from the latest backup or repair the JSON before running doctor.

### Repair installation preferences

If `install` stops because it found a damaged preference or incorrect permissions, run `claude-statusline doctor` for the same configuration directory. Identify the file and follow the repair preview shown in the diagnostic. For example, preview a repair to the native editor preference with this command.

```text
claude-statusline recover --repair-preference native-editor --dry-run
```

Check the target, proposed changes and backup location. Replacing damaged content turns off every option in that file. If only the permissions need repair, the preview shows the mode change and the repair preserves the original content. Apply by running the command printed by the preview, including `--expected-revision` and `--yes`.

If the file changed after the preview, review the new state before applying. If the file uses a newer schema, use a compatible package to read it. To apply the repaired integration choice, run `install` for the same directory. See [all preference names and recovery options](reference/cli.md#repair-preferences).

<a id="git-信息缺失或显示-git"></a>

### Git information is missing or shows `Git!`

On Windows, Linux and macOS with a refresh interval of one to five seconds, `Git …` and `Diff —` can appear while a short-lived worker checks the repository. A later callback fills in the values. After a branch switch or file edit, allow a few seconds for the Git fields to catch up. The timers can advance during this check. [Main-line refresh](development/rendering.md#windows-main-refresh)

Check whether Git is on PATH with `command -v git` on Linux or macOS, or `Get-Command git` in PowerShell. Outside a repository the worktree status items are omitted. `Git!` indicates a failed worktree status observation, which can include a collection policy refusal. Run `claude-statusline doctor` from the project directory to inspect the filter policy. [Git collection policy](DIAGNOSTICS.md#git-collection-policy)

To stop the renderer's built-in Git queries, disable the compound, its independent status items and the committed branch comparison. Use this command for a type-based user-default display.

```bash
claude-statusline config disable git git-branch git-changes git-ahead-behind branch-diff
```

If the project uses a named scheme or the display contains repeated instances, select the corresponding target in an editor and disable every enabled copy of those items.

<a id="token-或计时器暂时不显示"></a>

### Tokens or timer are temporarily missing

On a long resume, token totals may appear after the first line. The timers can use the last verified record for this task while accounting catches up. Before task evidence arrives, or during special local commands, some fields can be absent. [Task and execution clocks](DISPLAY_ITEMS.md#timer-definitions)

If the timer appears but does not advance continuously while running, check whether refresh is event-only:

```bash
claude-statusline config show
claude-statusline config set refresh-interval 1
```

If the whole line stays blank, check workspace trust and the first command's exit status with `claude --debug`. If updates slow down only in large repositories, temporarily disable the Git items above. Compare the same session with and without project-bound sources. Use a longer interval to reduce background work if you prefer fewer updates.

With frequent Windows updates, a local Node process can stay open between callbacks to avoid loading the renderer each time. It exits automatically when callbacks stop. To compare performance without reuse, set `$env:CLAUDE_STATUSLINE_RENDER_WORKER = '0'` in a fresh PowerShell window before starting Claude Code. Close that window to discard the change. [Windows refresh details](development/rendering.md#windows-main-refresh)

<a id="输出在窄终端中换成多行"></a>

### Output wraps into multiple lines in narrow terminals

Automatic layout wraps to fit the terminal; explicit layout truncates to maximum widths and hides lower-priority items without adding continuation rows. Increase width, use `compact` separators, choose a shorter directory style, or hide secondary items to reduce wrapping.

### macOS mouse reporting and Client focus

On macOS, the in-session Client pane may open without reliable mouse or keyboard focus; this remains unverified. The main status line and terminal editor remain available. See the [acceptance record](development/native.md#claude-code-21289-interaction-report).

For Terminal.app, try these checks:

1. In the Terminal window running Claude Code, choose **View → Allow Mouse Reporting** and confirm the menu item is checked. Apple documents this option as selected by default in new windows, so inspect its actual state. See [Apple's mouse reporting guide](https://support.apple.com/guide/terminal/turn-on-mouse-reporting-trmlc69728a5/mac).
2. Run `/statusline-configure-native`, then click inside the **Client content region** once. Check that Tab changes pages, the arrow keys move selection and Space toggles an item. If keys still go to the conversation input, Client focus has not been established. After checking input, press `Q` and choose **Discard and close** to discard test edits.
3. If interaction still fails, record the macOS version, terminal name/version, output of `claude --version`, whether tmux or SSH is involved, and which clicks/keys fail. Run `claude-statusline doctor` to check integration and backend binding. These diagnostics do not verify mouse delivery or Client focus. Use `claude-statusline configure` in a standalone terminal, or `claude-statusline config ...`, while troubleshooting the session entry.

**These are suggested checks, not a verified fix for the reported macOS environment.** Apple explains that Allow Mouse Reporting permits events to reach an application; the application must also enable mouse reporting. The menu setting alone does not activate that behavior or guarantee Client focus. Apple also lists Command+R as a [toggle for this setting](https://support.apple.com/guide/terminal/keyboard-shortcuts-trmlshtcts/mac); check the menu state after using it.

If using **iTerm2**, check **Settings → Profiles → Terminal → Enable mouse reporting** and **Report mouse clicks & drags**. The latter must permit clicks to reach applications for a click-based focus check. Holding Option temporarily bypasses mouse reporting, so test with a plain click. See [iTerm2's official terminal profile documentation](https://iterm2.com/documentation-preferences-profiles-terminal.html). These iTerm2 checks have not been validated against the maintainer's reported problem.

## Exit codes

Management commands generally use 0 for success and 2 for argument/configuration/ownership errors; `doctor` errors and blocked setup checks use 1. See the [command-specific exit-code reference](reference/cli.md#exit-codes). TUI interruption uses 130 or `128 + signal`, with the terminal restored and the draft unsaved.

## Current limitations

- Settings and project bindings are stored per user. [Project bindings](PROFILES.md) select named display schemes. Repository files do not supply executable configuration. Both editors support [custom keyboard shortcuts](EDITORS.md#customize-keyboard-shortcuts).
- The macOS in-session Client interaction issue remains recorded. The terminal editor and CLI are available alternatives.
- Desktop external launchers support the listed platform terminals. Other terminals can use `claude-statusline configure` or tmux; IDE, print mode, web sessions, and globally disabled hooks do not guarantee a terminal editor.
- Optional live fields require independent collection and valid observations; they do not infer missing measurements or focused-agent identity.
- Subagent rows expose current task fields rather than a historical ledger or per-agent Git/cache/session aggregation.
- Task completion requires confirmed ending evidence plus resolved agents, reports and main wrap-up; no timeout or heartbeat fabricates completion. See [timer definitions](DISPLAY_ITEMS.md#timer-definitions).
- Status-line output colors use the configured project palette; in-session editor text and controls follow Claude's applied theme.

## Upgrading

### Reviewed package changes

Use **Settings → Version and installation** in either editor or start a CLI metadata review with `claude-statusline update --check`. Package rollback and configuration restoration have separate reviews. [Upgrade, rollback and recovery steps](PACKAGE_MANAGEMENT.md)

### Manual npm replacement

Repeat the [npm installation steps](#install-the-npm-package) or [offline installation steps](#offline-installation) for the desired version, using the same global or explicit prefix. Then synchronize the integration.

### Synchronize Claude Code integration

```text
claude-statusline --version
claude-statusline install
claude-statusline doctor
claude-statusline config show
```

Restart Claude Code. Installation synchronizes command paths, skill templates, hooks, plugins and compatibility for the selected Claude directory. It preserves display settings, saved preferences, state and the active layout. Historical external disablement could remove the preference file. If the preference is missing, use `--no-experimental-slash-tui` to explicitly keep that entry off.

<a id="migrate-installation-layout"></a>

### Migrate the installation layout

Use the migration command when you are ready to move an older installation into `claude-statusline/`. Close the Claude sessions and editors using the selected directory. Let source jobs and usage replay finish.

```text
claude-statusline migrate --dry-run
claude-statusline migrate --apply
```

Use the same `--config-dir PATH` in both commands if you selected a custom directory. The preview lists paths, conflicts and planned plugin changes without writing files. The second command shows a fresh review for confirmation. Scripts can use `--config-dir PATH --expected-revision REV --yes` to apply the selected preview. [Migration options and JSON output](reference/cli.md#migrate-layout)

Migration can stop when a destination has unclear ownership, two copies conflict, a writer is still active or another transaction needs recovery. Resolve the reported condition and preview again. Existing backups remain readable at their original paths.

If a move stops partway, preview `migrate --resume --dry-run` to continue or `migrate --rollback --dry-run` to restore the previous state. Review and confirm that action for the same directory. If an older program writes to a retained path after migration, reads continue from the selected layout and affected writes stop until the conflicting files are reconciled. Preserve both copies while inspecting the report.

Once you have verified both copies and made them identical, preview the active layout again with `migrate --to current --dry-run` or `migrate --to legacy --dry-run`. Confirm the `reconcile` entries to record the matching copies. This keeps the selected layout and leaves the file contents untouched.

An existing `CLAUDE_STATUSLINE_RUNTIME_DIR` override stays at its current location by default. To move it with `--runtime-dir TARGET`, choose a separate empty or unused directory with an existing parent. After a successful move, point subsequent Claude and statusline launches to the target for runtime data.

The original directory retains its data and the locks shared with old writers. If you move across volumes, keep the old volume mounted and writable for those locks. Runtime writes stop when the previous directory cannot be verified. Run `doctor` for the selected directory and restart Claude Code to load the verified plugin registrations.

### Version compatibility

The current display schema stores instance IDs in ordering and rows. Reads of supported older formats convert in memory. A save or installation that migrates the file first backs up the old bytes. Use matching editor resources and backend, and check the target package's format and item support before switching versions. [Configuration formats](reference/cli.md#configuration-files) · [Protocol and schema versions](reference/cli.md#protocol-and-schema-versions) · [Composition migration and recovery](COMPOSITION.md#migration-transfer-and-recovery)

Before downgrading, use the newer package to prepare compatible display and Profile files and disable any integrations the older package cannot manage. If the target requires legacy paths, use the newer CLI to review and apply `migrate --to legacy` before replacing the package. To keep your display layout when reverting from new icon styles, switch the global and per-instance modes to supported values and save each affected display. You can also restore a compatible backup. Check the target package, run its `install` and `doctor` after replacement, and restart Claude Code. [Prepare an older layout](PACKAGE_MANAGEMENT.md#downgrade-layout)

Crossing a Claude host-version requirement independently suspends or restores the corresponding integration according to saved preferences. Explicit disablement and user-disabled plugins remain disabled. [Historical changes](../CHANGELOG.md).

<a id="migrate-the-previous-distribution-name"></a>

### Migrate from Python

Stop active Claude sessions and back up the configuration directory before switching writers. Record the Python executable's absolute path and version and keep that environment for rollback. Choose an exact stable npm release and verify its attachments using the [offline installation steps](#offline-installation). From a directory you will keep, install the verified tgz into a separate prefix and use its Node entry even if the Python command is still on PATH. Replace `VERSION` with the verified version.

```text
npm install --prefix ./statusline-node --offline --ignore-scripts "./fbincon-claude-code-statusline-VERSION.tgz"
node ./statusline-node/node_modules/@fbincon/claude-code-statusline/bin/claude-statusline.js --version
node ./statusline-node/node_modules/@fbincon/claude-code-statusline/bin/claude-statusline.js install --dry-run
node ./statusline-node/node_modules/@fbincon/claude-code-statusline/bin/claude-statusline.js install
node ./statusline-node/node_modules/@fbincon/claude-code-statusline/bin/claude-statusline.js doctor
```

Run these commands from a durable installation directory and keep that directory and Node executable in place while integrated. To use temporary Claude configuration, pass the same explicit `--config-dir` to every command. Existing display settings, saved collector/editor choices and unrelated settings are preserved; a missing collector preference now means both off. Do not overwrite a foreign PATH command with npm `--force`. Historical Python distribution-name instructions remain in the [v2.0.0 guide](https://github.com/fbincon/claude-code-statusline/blob/v2.0.0/docs/USER_GUIDE.md).

For rollback, stop Claude, use the Node entry to run `install --no-native-timing --no-live-metrics` and `uninstall`, restore the pre-cutover compatible configuration/absence from backup, then run the retained Python entry's `install` and `doctor`. Restore any former PATH selection deliberately; npm does not remove the retained Python environment.

## Uninstalling

Remove the Claude integration while the CLI is still installed. If you connected a separate Claude directory, use the same `--config-dir PATH` for preview and removal.

```text
claude-statusline uninstall --dry-run
claude-statusline uninstall
```

After a forced takeover, use the following commands to review removing the integration and restoring the previous main status line. Use the revision returned by the preview in place of `REV`.

```text
claude-statusline uninstall --restore-statusline --dry-run
claude-statusline uninstall --restore-statusline --expected-revision REV
```

The restoration merges only the reviewed `statusLine` field from the original takeover backup. Missing takeover evidence, a changed backup or a later third-party edit to that field blocks automatic restoration. For an older backup without takeover evidence, inspect the original and current settings before manually restoring the specific `statusLine` field. Keep other settings in the current file. See [install and uninstall options](reference/cli.md#installation-and-diagnostics).

To remove the installed npm package as well, use npm after removing the integration. Use the same npm installation prefix that holds the package.

```text
npm uninstall --global @fbincon/claude-code-statusline
```

Windows uses `claude-statusline.cmd` or Node with the absolute installed JavaScript entry. Removing the integration keeps third-party settings, display files, editor and collector preferences, recorded Claude plugin opt-outs, caches, task state and backups for reuse. Review space cleanup separately while the CLI is available. See [backups and storage](PACKAGE_MANAGEMENT.md#backups-and-storage).

## Backups and rollback

To inspect ordinary backups, use `claude-statusline storage` or open **Settings → Version and installation → Backups and storage** in either editor. Select a backup and review the applicable changes before restoring. The same screen reports occupied space and lets you review cleanup of eligible items. See [backups and storage](PACKAGE_MANAGEMENT.md#backups-and-storage).

Installation, disconnection, preference repair and other configuration writes report the backup location. The current layout uses `<CLAUDE_CONFIG_DIR>/claude-statusline/recovery/backups/`. The legacy layout uses `<CLAUDE_CONFIG_DIR>/backups/statusline/`. Historical backup locations remain valid after migration.

```text
cli-<action>-<timestamp>/
```

`metadata.json` records the operation, time, original absolute paths and whether each file existed. A `.before` file contains the original bytes. A marker ending in `.absent` records a missing original file. New backups also record evidence for verifying their snapshots. A forced takeover uses an identifier in the backup name so the original settings can be found when reviewing removal.

For an interrupted layout migration, use the migration journal's recovery commands. Package display and Profile snapshots have their own restore review. See [layout recovery](#migrate-installation-layout) and [restore a package snapshot](PACKAGE_MANAGEMENT.md#separate-configuration-restoration).

## Related documentation

- [Project README](../README.md) and [screenshot index](images/README.md).
- [CLI reference](reference/cli.md) and [display/metric definitions](DISPLAY_ITEMS.md).
- [Development guide](development/README.md), [testing](development/testing.md), and [release guide](RELEASING.md).
- [Claude Code status-line documentation](https://code.claude.com/docs/en/statusline) and [hooks reference](https://code.claude.com/docs/en/hooks).

<details>
<summary>Previous section links and detailed references</summary>

<a id="cli-overview"></a>
<a id="cli-总览"></a>

[CLI overview](reference/cli.md#cli-overview)

<a id="config-apply"></a>
<a id="config-disable-item"></a>
<a id="config-enable-item"></a>
<a id="config-list-items"></a>
<a id="config-order-item"></a>
<a id="config-reset"></a>
<a id="config-set-items-item"></a>
<a id="config-set-option-value"></a>
<a id="config-show"></a>
<a id="config-subagents-"></a>
<a id="configuration-command-reference"></a>
<a id="error-clock-is-not-a-supported-item"></a>
<a id="error-git-appears-twice"></a>
<a id="配置命令详解"></a>

[Configuration command reference](reference/cli.md#configuration-command-reference)

<a id="可配置显示项"></a>

[Configurable display items](reference/cli.md#configurable-display-items)

<a id="git-markers"></a>
<a id="git-标记"></a>
<a id="token-fields"></a>
<a id="token-含义"></a>
<a id="主状态栏显示含义"></a>

[Main status line fields](reference/cli.md#main-status-line-fields)

<a id="colors"></a>
<a id="default-refresh-every-second"></a>
<a id="directory-formats"></a>
<a id="refresh-interval"></a>
<a id="refresh-less-frequently"></a>
<a id="refresh-only-on-claude-code-events"></a>
<a id="separators-and-semantic-groups"></a>
<a id="分隔符和语义分组"></a>
<a id="刷新间隔"></a>
<a id="显示与宿主选项"></a>
<a id="目录格式"></a>
<a id="颜色"></a>

[Display and host options](reference/cli.md#display-and-host-options)

<a id="claude-code-host-configuration"></a>
<a id="claude-code-宿主配置"></a>
<a id="display-configuration"></a>
<a id="editor-enablement-preferences"></a>
<a id="experimental-feature-preferences"></a>
<a id="实验功能偏好"></a>
<a id="显示配置"></a>
<a id="配置文件"></a>

[Configuration files](reference/cli.md#configuration-files)

<a id="自定义配置目录与环境变量"></a>

[Custom configuration directory and environment variables](reference/cli.md#custom-configuration-directory-and-environment-variables)

<a id="退出码"></a>

[Exit codes](reference/cli.md#exit-codes)

<a id="appendix-development-and-testing"></a>
<a id="build-and-install-from-source"></a>
<a id="isolated-testing-and-manual-acceptance"></a>
<a id="prepare-a-development-environment"></a>
<a id="run-checks"></a>
<a id="从源码构建与安装"></a>
<a id="准备开发环境"></a>
<a id="运行检查"></a>
<a id="附录开发与测试"></a>
<a id="隔离测试与人工验收"></a>

[Appendix: development and testing](development/README.md#appendix-development-and-testing)

<a id="appendix-internal-commands"></a>
<a id="hook"></a>
<a id="render"></a>
<a id="render-subagents"></a>
<a id="slash-hook"></a>
<a id="附录内部命令"></a>

[Appendix: internal commands](development/README.md#appendix-internal-commands)

<a id="appendix-implementation-notes"></a>
<a id="configuration-writes-and-concurrency"></a>
<a id="experimental-launchers-and-result-bridging"></a>
<a id="external-launchers-and-result-bridging"></a>
<a id="platform-execution-and-file-safety"></a>
<a id="实验启动器与结果回传"></a>
<a id="平台执行与文件安全"></a>
<a id="配置写入与并发"></a>
<a id="附录实现说明"></a>

[Appendix: implementation notes](development/README.md#appendix-implementation-notes)

<a id="claude-code-statusline-使用指南"></a>
<a id="doctor-诊断"></a>
<a id="enable-and-disable"></a>
<a id="experimental-statusline-configure-entry-point"></a>
<a id="external-tui-sections-and-page-hierarchy-v161"></a>
<a id="formatting-layouts-and-presets-v161"></a>
<a id="install-会做什么"></a>
<a id="macos-安装与验证边界"></a>
<a id="statusline-config-execution-paths"></a>
<a id="statusline-config-的执行方式"></a>
<a id="statusline-config-问答向导"></a>
<a id="usage"></a>
<a id="使用方式"></a>
<a id="功能概览"></a>
<a id="升级"></a>
<a id="卸载"></a>
<a id="同步-claude-code-接入"></a>
<a id="启用与关闭"></a>
<a id="处理已有-statusline-或同名-skill"></a>
<a id="备份与回滚"></a>
<a id="安装-python-包"></a>
<a id="安装与接入"></a>
<a id="安装前预览"></a>
<a id="实验入口-statusline-configure"></a>
<a id="当前边界"></a>
<a id="接入-claude-code"></a>
<a id="文档导航"></a>
<a id="替换-python-包"></a>
<a id="版本兼容"></a>
<a id="独立交互式-tui"></a>
<a id="相关文档"></a>
<a id="运行要求"></a>

[Current configuration and compatibility](#version-compatibility).

</details>
