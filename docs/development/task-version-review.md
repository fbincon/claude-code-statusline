# Task browsing and version review

**English** | [简体中文](task-version-review.zh-CN.md)

This page describes task browsing and read-only task evidence, local package review, and their shared editor and Native presentation. Original v3.11.0 implementation and release evidence is in the [delivery record](history/deliveries/task-version-review.md#task-browsing-and-version-review). [Task usage](../TASK_DETAILS.md) · [Package management](../PACKAGE_MANAGEMENT.md).

## Responsibilities and interfaces

Core owns task reading/navigation, package review state, localized presentation and response validation. CLI supplies known task files, local package inspection and the existing UPDATE-01 review service. Platform owns detached worker launch, package copying and bounded npm processes. TUI owns terminal I/O; Native keeps full task reports in the host and sends only bounded presentation/input frames to the Client.

The standalone `task view` requires an explicit session ID. Settings opens the same reader inside the external editor and remembers only the submitted IDs for the current editor process. The next opening pre-fills the fields and waits for confirmation. Omitting the prompt ID follows the published current-task pointer. Supplying one fixes the task selection. Task reads use the known local files.

Both terminal entries and the native pane share the status-first overview, agent tree, source view and stable row anchors. The source view uses the same report as the overview and shows task or selected-agent evidence. Returning restores the overview's reading position. Name and ID search ignores case. Search and status filters retain ancestors of matches and keep matching branches open. The terminal footer uses the active shortcut bindings. The native pane fits visible controls and leaves the full report in host state.

A single input batch can filter agents and open a source page before the next redraw. Resolve the current selection before applying an action to it. A Native field keeps its key while a form is open. Reopening a form gets a new key so the host cannot restore cancelled text. An invalid ID in either field blocks submission from both fields. Field errors are separate from read failures.

The external editor checks a running task or job every 2 seconds. It checks an idle task or an uncertain job every 10 seconds. Read errors extend the retry interval to a maximum of 30 seconds and retain the last successful report and capture time. Native task timing is described in [Task details](../TASK_DETAILS.md#reading-controls).

Each editor observes its currently visible progress page and pauses automatic reads during input or confirmation. Native task refresh can continue when the pane remains visible and Claude has keyboard focus. The existing focus stays in place during automatic reads. A manual task refresh can wait for a read already in flight. Opening the task viewer or requesting an immediate refresh reloads the interface preferences. A temporary pause belongs to the current page. [Refresh controls](../EDITORS.md#follow-task-and-job-progress)

The Native task toolbar and identity form wait up to four seconds for a manual read. A slower read continues after control returns to the host. The pane keeps its loading indicator and coalesces duplicate refresh requests. A late result can update only the same pane and task selection. Closing or reopening the pane invalidates that result.

## Review and failure behavior

The package overview, details, channel choices and confirmation pages share Core rows and key handling. A page records its originating row ID, wrapped-line position and scroll when it opens a child. Both editors restore that position on return and keep history and cleanup pagination independent. Both editors follow review and execution by the existing IDs on the overview or progress pages while the corresponding controls are visible.

Use the version and installation profile of the installed PTY collector by adding `--version-installation` to the capture command. It exercises the channel chooser, prefix editing, cleanup navigation and return focus in both editors. [Installed PTY capture](native-capacity.md)

Opening the package page reads local evidence. An explicit metadata check can establish a match from recorded package evidence. Verifying a different or unknown target build requires staging the archive and checking the selected integration. The verification pins the exact version and integrity. Review snapshots bind installation identity, prefix, configuration directory, saved configuration hashes, channel and history, and host identity. A changed snapshot invalidates the result. Configuration restoration uses its own review. [Package review and recovery](../PACKAGE_MANAGEMENT.md#check-and-review)

The shared editor interface can request installation and plugin evidence for the review. If replacing a different build requires explicit approval, both editors offer a dedicated confirmation choice with Cancel selected by default. The execution request carries that choice. [Editor protocol details](../reference/cli.md#current-interface-versions)

Long reviews use private temporary jobs and, for installed packages, an independent copy of the current package. Each job accepts only check/dry-run operations, has an owner and deadline, and uses the established bounded literal-argv npm adapter with lifecycle scripts disabled. Progress tracking stops after a definite terminal result. Closing cancels only that view’s review job, including a late start. Closing after an execution handoff detaches the viewer. Cancellation waits within a short request budget for verified process exit before removing its runner. An unconfirmed stop retains the files and blocks a replacement review. Temporary review files never become installation transactions or recovery history. Existing CLI execution, locking, snapshots and recovery remain in UPDATE-01.

Damaged history and snapshots are reported without repair. History presentation reads at most 16 records per page; a pending operation is shown separately. Reviews never save an editor draft or restore source grants.

## Backup and storage review

Both editors open the shared storage list from **Version and installation**. It can read ordinary backups without a selected npm prefix. Opening the list or item details only reads storage. The item review binds the action to the selected ID and its revision. Confirmation starts on Cancel. If a cleanup or restore receipt is missing, the storage manager checks the reviewed item's current state before the user considers another write. A changed installation or target calls for a new review. See [storage contracts](contracts.md#storage-review-and-restore).

If the restore affects the current draft, the user can keep it and restore, export it, or explicitly save and review again. Keeping the draft preserves its baseline so the shared comparison can show the restored state when the manager closes. Cleanup leaves the draft and undo history available. Native keeps the full list, review and readback state in the host. The visible data uses the same bounded rows and paging as other management views.

On a supported POSIX PTY, use `--editor-usability storage-recovery` with the installed PTY collector to exercise both editor entries. The journey cancels a preview, changes the target in a separate CLI process, checks refusal of the stale review and verifies the confirmed change on disk. It also exercises cleanup and return focus. Record the candidate identity and host using the [installed PTY capture procedure](native-capacity.md).

The full [delivery record](history/deliveries/task-version-review.md#task-browsing-and-version-review) is in the development history. The links below open its moved sections.

- <a id="validation-and-delivery"></a>[Validation and delivery](history/deliveries/task-version-review.md#validation-and-delivery)
- <a id="accepted-source-and-immutable-delivery"></a>[Accepted source and immutable delivery](history/deliveries/task-version-review.md#accepted-source-and-immutable-delivery)
- <a id="local-and-terminal-verification"></a>[Local and terminal verification](history/deliveries/task-version-review.md#local-and-terminal-verification)
- <a id="published-channels-and-test-machine"></a>[Published channels and test machine](history/deliveries/task-version-review.md#published-channels-and-test-machine)
- <a id="deferred-package-page-warning"></a>[Deferred package-page warning](history/deliveries/task-version-review.md#deferred-package-page-warning)
