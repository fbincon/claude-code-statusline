# First-use setup

**English** | [简体中文](SETUP.zh-CN.md)

See [configuration editors](EDITORS.md) for full keyboard controls, preview and save operations.

The guided flow requires Node 22/24, npm and an interactive terminal. The package can already be installed, or the [first-entry flow](#first-entry-and-persistent-npm-installation) can install it. Use this guide for the guided first-use setup; manual installation details remain in the [user guide](USER_GUIDE.md#installation-and-integration). The [usage demonstrations](SHOWCASE.md) show the full workflow.

```sh
claude-statusline setup --dry-run
claude-statusline setup
```

The wizard checks the environment and highlights **Keep the saved display** when you already have a display file. Select **Use built-in defaults** for a directory without a display file, or open **Choose and preview a scheme** to browse eight complete schemes and six original presets. See the [scheme catalog](SCHEMES.md).

When the installer can identify a first-time integration, the built-in defaults and opening scheme previews use Featured icons. Press **A** on a scheme to choose another icon style and preview it before saving. An existing installation that uses implicit defaults keeps the traditional style when you keep its display. See [when installation initializes the display](USER_GUIDE.md#what-install-does).

Highlight a scheme to see its sample. Up/Down browses entries, Left/Right switches groups and Tab switches between main and subagent rows. While browsing, use C to compare the opening draft and A to adjust appearance. Manual appearance choices follow your selection during the wizard. When the candidate is ready, press Enter to review it and see which setup actions are available. Page Up/Down scrolls details, Backspace returns and Esc cancels. Resizing retains the draft. The minimum terminal size is 64 columns by 18 rows.

To try solid arrows before applying a scheme, open **Appearance** on a Powerline candidate and check how the preview looks in your terminal. See [Powerline options in Quick setup](SCHEMES.md#quick-setup-powerline).

Use `claude-statusline --language zh-CN setup` for an invocation language override. Pressing L inside the wizard explicitly changes and immediately saves the UI language. Statusline output language remains part of the display draft. All twelve supported languages are available; see [language choices](USER_GUIDE.md#interface-language).

## First entry and persistent npm installation

In an interactive terminal, run `npx @fbincon/claude-code-statusline` or run an already installed `claude-statusline` without a subcommand. The entry checks the public package identity, Node/npm, effective registry and global prefix. It shows the exact version and location and requires `yes` before installing. npm's initial npx download has its own confirmation.

When the selected prefix has no product package, the review checks the exact registry archive against the running package's inventory. If npm's archive reader is unavailable, the review uses an isolated installation. Confirmation rechecks the archive and requires a verified temporary installation before writing to the selected prefix. A build mismatch stops the installation.

A verified persistent package can be reused, including a read-only system installation. The review compares the running entry, PATH, npm's default prefix and the saved Claude binding. If the installed and running builds have the same version but different identities, select the persistent installation with `--prefix PATH` and confirm its reuse. A different version or a pending package operation stops the flow. Choose a prefix outside npm's cache. [Installation identity and package review](PACKAGE_MANAGEMENT.md#check-and-review)

After verification, the persistent Node/JS entry runs setup. Package installation, display Save and Claude integration have separate commit steps. Cancelling during setup retains a completed package installation and its recovery records. If npm fails or its result is uncertain, inspect the saved operation before retrying. [Package transaction recovery](PACKAGE_MANAGEMENT.md#package-transaction-recovery)

For direct `install` or `setup`, use the persistent entry listed during review. A temporary npx invocation of either command can hand off when the persistent installation matches its version and inventory. Use the first-entry flow if you still need to install the package or select a different build.

No-argument non-TTY entry exits 2. The first-entry form with explicit `--dry-run` runs the review and can use the npm cache or temporary staging. The selected prefix and Claude directory are only observed. Use the same `--config-dir PATH` for later setup.

## Checks and targets

`setup --dry-run` works without a TTY. It checks Node, the detected Claude version, configuration readability/permissions, resource ownership and pending recovery, then prints the steps. It does not choose a scheme, create configuration directories or locks, run a write probe, install plugins, or recover transactions. Ordinary non-TTY `setup` exits 2 and prints the existing commands. Dry-run exits 0 when integration is eligible and 1 when checks block integration; a blocked integration review may still permit **Save display only**.

```sh
claude-statusline setup --config-dir '/path with spaces/claude'
```

Windows PowerShell uses the npm `.cmd` entry. Quote a custom directory containing spaces or Unicode, and use the same directory for preview and setup:

<!-- docs-example: setup-powershell -->
```powershell
claude-statusline.cmd setup --dry-run --config-dir 'C:\Users\Example\Claude Config'
claude-statusline.cmd setup --config-dir 'C:\Users\Example\Claude Config'
```

Replace the example path with your intended Claude configuration directory. `--config-dir` overrides `CLAUDE_CONFIG_DIR`; omit it to use the normal directory.

Setup saves the **user default**. Check its configuration directory, display path and current project before confirming. The summary shows the saved Profile and matching root for a bound project, or explains the fallback. If the project uses a named Profile, open that Profile with `configure --profile NAME`, `configure --project PATH` or the scheme manager to edit its display. [Choose an editing target](PROFILES.md#choose-an-editing-target)

On a new installation, setup saves product configuration under `claude-statusline/` in the selected directory. Existing installations keep their active layout. If the wizard offers a migration hint, use that separate command to preview the move. [Layout migration](USER_GUIDE.md#migrate-installation-layout)

Integration requires a detected Claude version of at least 2.1.205. This is the wizard's basic integration boundary, not a claim that every optional field or editor works on that host. Existing capability checks continue to suspend unsupported features. Missing/unknown/older Claude or a third-party integration can still permit **Save display only**. Damaged display/settings/profile files or pending transactions block saving. Inspect the reported file or run `claude-statusline recover --dry-run` before an explicit recovery; the wizard does not reset damaged files or force ownership.

Permission checks are read-only and cannot guarantee that a later disk write will succeed. Revisions and ownership are checked again before committing.

If an editor or collector preference blocks integration, review the affected file with the separate repair command. After reviewing and applying the change, reopen setup for the same directory. [Repair a preference file](reference/cli.md#repair-preferences)

## Apply and recovery

The final review lists the available actions first. It offers **Save display and integrate with Claude** when the integration checks pass. If integration is blocked and the display can still be saved, **Save display only** is selected and the review shows the check that blocked integration. Use PgUp/PgDn to read the effect on the selected destination, the shared padding, refresh interval and Vim indicator, and the resources for the action. Backspace returns to the previous step and Esc cancels.

If a third-party status line is active, **Save display only** keeps it in place. To see what replacing it would change, run the preview command shown in the wizard. It uses the current installation and your selected Claude configuration directory. This example uses the CLI on your PATH and a directory with spaces.

<!-- docs-example: setup-replacement-preview -->
```sh
claude-statusline install --force --dry-run --config-dir '/path with spaces/claude'
```

Review the files, affected settings and plugin actions. To apply that review, run the same command with `--expected-revision REV` in place of `--dry-run`, using the printed revision. If anything changes, preview it again.

Display save and integration are separate durable commits with backups. **Save display only** can write the user-default display before installation. Integration uses the installer and plugin recovery journal to apply the reviewed connection. If you already approved automatic refresh for a source, the integration review can request the Runtime plugin with native timing and live metrics off. [Automatic source refresh](EXTENSIONS.md#automation-refresh-and-execution)

After **Save display only**, the result confirms whether a display file was written or was already current. If Claude already uses this installation, the result points to continued editing and `doctor`. When no status line is configured, use `setup` when ready to connect it. A third-party status line keeps its configuration and the result shows the replacement preview command.

Cancellation before Apply leaves display and integration unchanged. An explicitly saved UI language remains saved. If the review changes before either stage commits, setup returns to confirmation with the retained display draft. Review the new settings before applying. If a later stage fails, the result states whether display save already completed, prints available backup locations and points to `doctor` or `recover` for the selected directory. Inspect pending transactions before repeating setup.

Successful checks confirm written resources. Restart Claude and inspect the actual status line to verify session loading. A fixed preview does not establish live observations or successful restart. Continue editing with `/statusline-config` or `claude-statusline configure --user`; use `doctor` for installation diagnosis.

`install`, `doctor`, `configure`, and configuration CLI commands remain available. Setup does not download/upgrade the package, install fonts, log in to an account, or change independent Claude preferences. See [installation and rollback](USER_GUIDE.md) and [appearance compatibility](APPEARANCE.md#configuration-compatibility-and-recovery).

For existing packages, use [version management and package recovery](PACKAGE_MANAGEMENT.md); `setup` itself continues to manage display and integration.

## Related guides

- [User guide](USER_GUIDE.md)
- [Configuration editors](EDITORS.md)
- [Package upgrades, rollback and recovery](PACKAGE_MANAGEMENT.md)
