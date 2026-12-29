# Package upgrades, rollback and recovery

**English** | [简体中文](PACKAGE_MANAGEMENT.zh-CN.md)

Version management is explicit through the CLI or either editor. Rendering and either editor never check for new packages. Use a persistent global npm installation; [first entry](SETUP.md#first-entry-and-persistent-npm-installation) can review and create one. Source checkouts and private engineering candidates use explicit development commands.

## Review from either editor

Open **Settings → Version and installation** in either editor. The overview shows the installed version, installation channel and any unfinished transaction. **Installation details** shows the selected prefix and configuration directory, Node and CLI entries, file inventory digest, recorded origin, and the evidence from PATH, npm's default and the Claude binding. Set the prefix there if the installation is ambiguous. Leave it blank to detect the installation again.

The details report which other recorded Claude roots still use the same package. Plugin rows distinguish a requested feature, a deliberate Claude opt-out, compatibility suspension, registration, source and cache matches, and evidence of loading or use in a session.

Installation previews read Claude’s local plugin registrations. When the registration and cache match, the preview may still list configuration and verification steps. Loading in the current session requires separate evidence.

Horizontal dividers mark **Version options**, **Check and change versions**, and **Installation and recovery**. The arrow keys move between available controls, skipping the group titles.

Press Enter on **Target version** to enter an exact version. With the target blank, checks and upgrades use the selected channel and rollback uses the previous successful version. Press Enter on **Channel** to choose **Use installation channel**, **latest** or **beta**. The choice applies to automatic checks and upgrades in the current view. Exact versions take priority.

Select **Check version metadata** to contact the configured npm registry. Reviews show the result and available next step above the technical details. Upgrade, package rollback and unfinished-package recovery reviews use the dry-run service and temporary staging with scripts disabled. Open **Recovery and history** to inspect package transactions and review package configuration snapshots. Package recovery appears when an unfinished transaction has no running executor. An unknown executor status blocks recovery. For ordinary configuration backups, storage use and cleanup, open [**Backups and storage**](#backups-and-storage).

The review keeps the requested action, version or channel and installation directory visible while it runs and if it fails or is cancelled. A completed review also identifies the exact result. In **Recovery and history**, check the unfinished transaction and its target version, where known, before proceeding.

A completed review lets you return to editing when it verifies that the installed and target builds match. If the build differs at the same version or the installation record conflicts, review the evidence and choose **Replace this build** to proceed. Cancel is selected first. On review and cleanup pages, the Enter hint follows the selected row. Use the arrows to reach an action from an information row.

Check the action, target version and installation prefix, or the backup, configuration directory and reviewed files for a restore. History cleanup names the selected record and its retained materials. Confirmation starts on Cancel. Use the arrow keys to choose the action and Page Up/Down to read long details.

Use the current back key (default Q) to return one level with the originating row selected. Escape also works in the external editor. Press Ctrl+G to go back or cancel text input in either editor. Claude Code handles Escape in the native pane.

**Current review** and **Execution progress** reopen their reports from the overview. Both editors automatically follow the progress of a review or execution while its status is visible. Use the displayed pause or resume key (default U) and the current read key (default R). L reloads local installation status where shown, and C cancels this view’s review before execution. These letter keys follow your shortcut settings. See [follow task and job progress](EDITORS.md#follow-task-and-job-progress).

A verified review is bound to the installation, saved configuration, source refresh policy, exact target and integrity. The review lists affected settings, files, backup scope, plugin actions and restart requirements. For example, a skill refresh appears in the file list even when `settings.json` needs no edit. Host work that needs to run after confirmation is marked separately. Changes to the reviewed inputs require a fresh review.

Exiting the overview cancels this view’s temporary review or detaches from execution. Reviews use saved configuration and preserve unsaved display drafts and source authorization. Execution and history cleanup each require their own explicit review and run with the current user’s privileges.

Ordinary npm manifest modes `0600`, `0644` and `0664` are supported. Recovery journals and snapshots still require private permissions. The v3.11.0 false warning is fixed by [#173](https://github.com/fbincon/claude-code-statusline/issues/173).

## Check and review

```text
claude-statusline update --check --json
claude-statusline update --dry-run
claude-statusline update
claude-statusline rollback --check --json
claude-statusline rollback
```

Checks query the configured scoped npm registry, or its default registry. Stable installs default to `latest`; a recorded channel remains selected. A prerelease without a recorded channel needs `--version EXACT` or `--channel latest|beta`. Channels resolve to an exact version before review. `update --version` refuses downgrades; use `rollback`. Rollback without a version selects the previous successful artifact for this prefix and configuration directory, checking the recorded integrity or inventory identity.

The review compares the selected package with the recorded identity and reports a verified match, unverified evidence or a conflict. `--check` reads registry metadata and reports `artifact_verified: false`. Equal version numbers may still leave the target build unverified. `--dry-run` stages and verifies the archive when needed. A match backed by recorded integrity and inventory evidence can return `unchanged: true` without a new download. An editor review that explicitly requests verification against a registry digest still checks the archive. Both commands preserve the target installation and configuration. Staging and npm can use temporary files and the normal cache.

Pass `--prefix PATH` when multiple installations exist, and use the `--config-dir PATH` that owns the integration. A verified installation at a non-default prefix can be selected when npm's default contains no product package. Choose a writable prefix outside the npm cache. An installation without Claude integration stays package-only. An integrated installation requires a recognized compatible host and refreshes its owned resources.

If two Claude directories bind to the same prefix, replacing the package affects the shared executable. The review lists other verified bindings and indicates which integrations need a refresh. Only the selected Claude directory gets integration changes. Run `install` for each other directory when you are ready to refresh its resources, then restart its Claude sessions. A missing or unverified binding record leaves the shared installation state uncertain.

When the prefix is writable, `install` registers the selected directory under the package lock before connecting it. If a package change is running or needs recovery, complete it before connecting another directory. A read-only system installation may be usable without a registration. In that case, check other Claude directories manually before replacing the package.

For an integrated version change, repair any reported [preference permissions](reference/cli.md#repair-preferences) before reviewing the change again. After confirmation, the command creates and removes temporary files in existing runtime and cache directories to verify write access before replacing the package. A failed probe stops the replacement. Preview and cancellation skip these probes.

<a id="downgrade-layout"></a>

### Prepare legacy paths before downgrading

If review reports `installation_layout`, the target package requires legacy paths and at least one affected Claude directory uses the current layout. Keep the current CLI installed while you prepare the legacy layout. Close the affected Claude sessions and editors.

```text
claude-statusline migrate --to legacy --config-dir "/chosen/claude" --dry-run
claude-statusline migrate --to legacy --config-dir "/chosen/claude" --apply
claude-statusline rollback --config-dir "/chosen/claude" --dry-run
```

Use the matching npm prefix in the package review if you have more than one installation. Repeat the layout preparation for other affected roots that share the package before clearing the downgrade review. The migration copies the current saved values to the reviewed old paths and rebinds the owned plugin sources. Resolve any path conflict or interrupted migration before another package change. The target's schema and host checks still apply. [Migration and recovery](USER_GUIDE.md#migrate-installation-layout)

If you disabled Runtime in Claude, use `rollback --dry-run` to check the target's actual plugin files. A target without [disabled refresh protection](reference/cli.md#protocol-and-schema-versions) can keep an existing disabled registration when its verified cache already matches. If a refresh would require reinstallation or the disabled state cannot be confirmed, the review reports `runtime_disabled_refresh` and stops before package replacement. Keep the current package or choose a compatible build. The same check applies to a different build of the same version.

### Check shortcuts before rolling back

Choose either `rollback --check --json` for metadata or `rollback --dry-run` for a staged verification. A `shortcut_schema` reason means the target editor cannot read the saved shortcuts. Scope overrides, explicit editor presets, extended keys and newly saved progress bindings need the [current shortcut format](reference/cli.md#editor-shortcut-preferences). A legacy progress binding may also block an older target. The check leaves the file unchanged.

If you still need the older version, first use [`config shortcuts export`](reference/cli.md#shortcut-commands) to save an independent copy. Preview removal of incompatible overrides or keys with `config shortcuts reset ACTION --scope SCOPE --dry-run`. Remove only the changes you reviewed, then run the package check again. A shortcut change invalidates the earlier review. The package backup and `recover --restore-config` exclude shortcuts. When returning to a compatible editor, preview the import of your separate copy before replacing live keys.

If the editor reports skipped legacy bindings, export and partial reset are unavailable. Keep a separate copy of the shortcut file from the active layout before reviewing the usable keys in the editor. Choose **Save shortcuts** to keep the reviewed map, then check the package again. The original copy preserves the old entries and may fail strict import checks. [Shortcut file paths](reference/cli.md#configuration-files)

If a replacement was interrupted and the original package is missing or incomplete, or the exact target is already installed, `recover --package` can finish that verified target while preserving the shortcut file. Its review still lists `statusline-shortcuts.json` in `configuration_conflicts` when the target cannot read the file. Expect preset keys until you return to a compatible editor.

<a id="package-operation-diagnosis"></a>

## Package operation diagnosis

`update --check --json` reports metadata compatibility; `update --dry-run` additionally verifies the archive. `recover --package --dry-run --prefix PATH --config-dir PATH` inspects a retained package transaction. Keep `recover --restore-config BACKUP_ID` separate from package repair. See [scripted changes](#scripted-changes) and [package transaction recovery](#package-transaction-recovery) for exact commands.

## Execute, detach and reconnect

After a verified review, choose execution and handle the current draft explicitly: save successfully and review again, export to a new file, discard explicitly, or cancel and retain the draft. Export does not mark it saved. Unknown save outcomes require read-only reconciliation; any saved configuration change requires a fresh package review. Execution rechecks installation identity, configuration revision, exact target and integrity before mutation.

The handoff returns a durable execution ID and an independent Node/JS control entry outside the replaced package. The old editor becomes read-only. The external editor follows the execution stages and the separate package, integration and configuration outcomes until a definite result arrives. If the executor’s state is unknown, the page checks less frequently. Use the refresh key to read immediately.

Closing the page detaches from execution. Reopen while unfinished to inspect or review recovery. The external editor verifies the retained runner and uses its own Node executable to run that runner’s JS entry, including when you reconnect from another supported Node installation. Keep the returned control entry to inspect progress even after downgrading to an older editor protocol. After completion reopen the external editor or restart Claude. A successful package replacement with failed integration remains incomplete and recoverable.

An editor can read progress across the supported version transition only at the verified original control entry. After an explicit protocol refusal, it checks the execution ID, configuration directory and control entry before a [read-only compatibility request](development/contracts.md#transport-and-operations). Version conflicts never trigger a write retry.

## Scripted changes

The following commands illustrate the historical v3.7.0 → v3.8.0 migration. On a newer installation, `update --version 3.8.0` is a downgrade and is refused, and older packages have their own configuration-compatibility limits.

```text
claude-statusline update --version 3.8.0 --prefix /chosen/prefix --config-dir /chosen/claude --yes
claude-statusline rollback --version 3.7.0 --prefix /chosen/prefix --config-dir /chosen/claude --yes
```

Noninteractive package changes require an exact `--version`, an explicit `--prefix` and `--yes`. Add `--replace-build` when the preview requests explicit approval for a build replacement. A rollback to the previous build at the same version uses the recorded inventory digest. The command stops if it cannot verify that build. Use quoted native paths and specify `--config-dir` for an isolated installation. Windows supports `claude-statusline.cmd`.

Automatic transitions are tested from the actual published v3.7.0 archive. Its compatibility record is bound to SHA-256 `b1afec4a234368ab0ef2e23f728b8204122c86e17213af32738b6f3d84363e95`; registry metadata cannot substitute another legacy archive. New packages carry a versioned `statuslineCompatibility` declaration; current versions and read ranges are in the [CLI reference](reference/cli.md#protocol-and-schema-versions). Missing/unknown declarations, unsupported runtimes/hosts or unreadable configuration stop replacement.

v3.7.0 itself has no management commands. To move from it, run a newer public manager with `npx @fbincon/claude-code-statusline@3.8.0 update --version 3.8.0 --prefix PATH --config-dir PATH`, or use the retained recovery entry printed by a previous transaction. npm controls the initial npx download; the manager separately reviews the persistent change.

## Package transaction recovery

If ordinary `recover` reports that a plugin still needs package recovery, its pending transaction remains in place. Preview the package operation with the original prefix and configuration directory. Check the target before continuing with the verified package.

```text
claude-statusline recover --package --prefix /chosen/prefix --config-dir /chosen/claude --dry-run
claude-statusline recover --package --version 3.8.0 --prefix /chosen/prefix --config-dir /chosen/claude --yes
```

Each operation records its prefix, original and target identities, verified archive, configuration before-images and stages. The current layout writes those records below `<CLAUDE_CONFIG_DIR>/claude-statusline/recovery/packages/transactions/pkg-ID/`. Legacy installations use `<CLAUDE_CONFIG_DIR>/statusline_runtime/package-management/transactions/pkg-ID/`. A prefix lock coordinates operations even when they name different configuration directories. A marker points to the unfinished record, and retained history remains at its original path.

The executor is copied outside the package before npm can replace it. A retained `recovery-runner/bin/claude-statusline.js` is transaction recovery material; it is not another managed installation and Claude is never bound to it. Run it with Node if the installed version lacks recovery commands or its entry is damaged. Keep its parent transaction directory until recovery and any needed configuration restoration are complete.

Recovery first inspects the actual package on disk. A valid target is verified and proceeds to integration without repeating the global npm replacement. A recorded incomplete/old package can be repaired from the verified retained archive after review. An unexpected package, changed target or invalid record blocks recovery. Ordinary `recover --dry-run` handles separate file/plugin transactions; resolve those before resuming the package operation.

If an unfinished package transaction owns an AgentRow refresh, ordinary `recover` and `recover --dry-run` can direct you to `recover --package`. This also works when the selected configuration directory is reached through a system path alias such as `/var` on macOS. Use the same npm prefix and configuration directory for package recovery.

If a diagnostic names a damaged preference or a permission mismatch, use the separate review for that file. Package transaction recovery and backup restoration use their own commands. [Repair a preference file](reference/cli.md#repair-preferences)

When replacing a different version in a connected installation, the review checks the three installation preferences and the effective runtime and cache directories. Replacing a preference file or changing its permissions after review invalidates the approval even when the bytes match. A metadata-only `--check` leaves these files untouched.

Package replacement and integration are separate durable stages. The result reports what was applied to files and which plugin actions finished. Failed integration, interruption or a configuration edit during npm leaves an incomplete record. Review that state before resuming. Completed transitions preserve schemes, project bindings, execution authorization and saved disablement choices. Restart Claude after the verified integration to load matching resources.

### Resume a 3.16.4 update on Claude Code 2.1.330

When the retained transaction targets 3.16.4 and Claude Code 2.1.330 rejected the bundled plugin validation, start the v3.16.5 manager in a separate npm environment. Use the original persistent prefix and Claude configuration directory. The review still targets 3.16.4.

```text
npx --yes --package @fbincon/claude-code-statusline@3.16.5 -- claude-statusline recover --package --version 3.16.4 --prefix PATH --config-dir PATH --dry-run
npx --yes --package @fbincon/claude-code-statusline@3.16.5 -- claude-statusline recover --package --version 3.16.4 --prefix PATH --config-dir PATH --yes
```

After recovery completes, check the installation with `claude-statusline doctor` and run the normal `update --version 3.16.5` from the original prefix. This recovery uses the retained archive and verifies the owned plugin caches and backend bindings. [Issue #292](https://github.com/fbincon/claude-code-statusline/issues/292)

## Backups and storage

Open **Settings → Version and installation → Backups and storage** in either editor, or run `claude-statusline storage`. The list shows the selected Claude directory, the known total size and the estimated space you can reclaim. It includes ordinary configuration backups and retained package archives and recovery programs. An incomplete inventory identifies evidence the tool could not verify. Sizes count logical file bytes. Actual disk space reclaimed can differ.

For a large collection the tool verifies a limited set of backups first. The estimate includes only items already verified as removable. Select a pending item to check it in full. If a new file appears, a file is busy or cleanup is interrupted, refresh the inventory. Unverified remnants stay protected. Undo cannot recover deleted items.

Select a row and press Enter to check its owner, path, size, age, references and protection reasons. Choose the Claude directory that owns the data. To clean up a package record, also select its npm prefix. Ordinary backups and eligible caches can be managed without a prefix. Use the recovery guidance in the list for a pending file, plugin, package or migration operation. Resolve the pending work before changing affected data. The tool preserves records when it cannot confirm that their executor has exited.

### Restore an ordinary backup

Select the backup and choose **Review restore**. The review maps the backup's original targets to the active layout and shows the changes to saved settings. A `.before` snapshot can restore a compatible file or its supported fields. A marker ending in `.absent` can remove an eligible product file. In Claude's shared `settings.json`, only supported fields are merged after ownership checks. The review explains when an older backup lacks a historical digest or permission record.

Use the restore action only after checking the file and field changes. The confirmation starts on Cancel. A successful change makes a new backup of the replaced state. Restoring a source definition requires fresh approval if it is new or changed. Existing approval for an identical current source remains in effect. If the review calls for an integration refresh, review `install` separately.

Reopen the editor to use restored interface language or shortcut preferences. The current session keeps its existing language and keys.

If a restore affects an unsaved draft, you can keep the draft, export it or save it and review the restore again. Compare a retained draft with the current saved revision before saving it. If a response is lost after confirmation, choose **Check stored state** before repeating any action. See [editor save and recovery](EDITORS.md#save-cancel-and-recover).

### Free space

Select a removable item and choose **Review cleanup**. Verify the scope and the expected space before confirming. Only the reviewed item is eligible. The tool rechecks its identity and references under the applicable locks and verifies removal on disk. A changed or newly referenced item requires a fresh review. Cancelling leaves files and permissions as they were.

The inventory keeps active recovery materials, the current and previous rollback artifacts, required uninstall and takeover evidence, and files of unknown ownership. Verified Git status, branch, diff and display samples and derived usage display snapshots can be eligible after write-lock and activity checks. The usage ledger, deduplication pages, source observation history and active session state remain protected. A failed package execution needs verified exit and outcome evidence and must be free of retained references before cleanup can proceed.

See the [storage command reference](reference/cli.md#storage-management) for scriptable inventory, previews and revision-confirmed actions. Use [separate configuration restoration](#separate-configuration-restoration) for a package snapshot. To restore a previous status line after a forced takeover, use the [reviewed uninstall](USER_GUIDE.md#uninstalling).

## Protected history cleanup

Repeated installs of one build may leave multiple transactions. To identify an older copy, cleanup checks that the installed inventory digest matches both the installation record and its transaction. If the evidence is inconclusive, all possible current records stay protected. After an interrupted cleanup, check the stored state and review the remaining files. The tool keeps unrecognized remnants.

The package history page still offers cleanup of completed, unreferenced records for the selected prefix. Its review and the storage inventory enforce the package history protections above. Package snapshot restoration has its own review.

## Separate configuration restoration

```text
claude-statusline recover --restore-config pkg-BACKUP_ID --prefix /chosen/prefix --config-dir /chosen/claude --dry-run
claude-statusline recover --restore-config pkg-BACKUP_ID --prefix /chosen/prefix --config-dir /chosen/claude --yes
```

Replace `pkg-BACKUP_ID` with the exact UUID-based ID printed by the operation. The review lists files and revisions. With an explicit prefix, this restoration works without npm. It restores the display and Profile collection, including project bindings. Reconciliation follows the current installation's subagent renderer preference and ownership rules. Current source execution grants, editor and collector choices, interface preferences and unrelated Claude settings are preserved.

When downgrading to a package that predates the AgentRow Mod, the newer recovery runner removes the owned row plugin and cancels any pending handover before the older installer runs. On hosts with a verified callback, enabled custom rows can return to the legacy command. The process preserves third-party row settings and manual plugin disablement.

Restoration validates snapshot hashes, rechecks current revisions under the configuration lock, and backs up the content being replaced through the existing file transaction. Missing or changed snapshots and concurrent edits block it. A compatibility refusal stops rollback before package replacement. Restore an applicable snapshot separately or save compatible display choices, then review rollback again.

Export any display and Profiles you want to keep before changing them for rollback. If the review reports `scope_label_schema`, restore all three main session label fields to inheritance in the user default and every affected Profile, then save. If the target also reports `icon_schema`, set the global icon style to `legacy`, `unicode`, `ascii` or `off` and clear or replace newer icon styles on both pages, including those on disabled items. Fixed glyph choices remain available to the older renderer. Save affected Profiles even when they have no project bindings. Use `claude-statusline rollback --check` to confirm the target reads all saved displays before proceeding. [Storage rules](reference/cli.md#display-configuration)

## Earlier or manually installed versions

Versions before v3.7.0 need manual recovery. Stop Claude, export current display choices if useful, retain the working Node/package entry and a compatible pre-change configuration backup, then deliberately install the exact older package into the selected prefix with npm. Restore only applicable product configuration, retain unrelated settings and current opt-outs, run that version's `install` and `doctor`, and restart Claude. Python-era recovery remains documented in the [user guide](USER_GUIDE.md#upgrading). An npm failure with unknown results must be inspected before another install.

See the [CLI reference](reference/cli.md), [npm installation rules](https://docs.npmjs.com/cli/v11/commands/npm-install/), and [implementation/acceptance record](development/history/deliveries/m8-m9-delivery.md).

## Related guides

- [First-use setup](SETUP.md)
- [User guide](USER_GUIDE.md)
- [Input diagnosis](DIAGNOSTICS.md)
