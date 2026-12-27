# Windows PTY for the Native task viewer

**English** | [简体中文](windows-native-tasks-pty.zh-CN.md)

This 2026-12-27 change adds Windows x64 coverage for the installed Native task viewer and keeps slow manual reads from blocking its host actions. This delivery creates no version, tag, Release or npm publication.

## Changes

| Area | Result |
| --- | --- |
| [Installed task viewer](../../testing.md#installed-native-task-journey-on-windows) | The compiled acceptance collector runs the English `native-en-tasks` case with the candidate installed in an isolated prefix and the fixed Claude executable started in ConPTY. The case exercises the existing task viewer assertions. |
| Terminal and cleanup | The Windows driver collects terminal output and verifies that the managed process group has emptied and the output pipe has closed. |
| [Manual refresh](../../task-version-review.md) | After four seconds the action returns control to the host while the existing read continues. The tests cover duplicate requests and closing and reopening a pane during a slow read. |
| Screen capture | The parser applies erase-character controls to incremental redraws, including cells in wide graphemes. A host callback timeout fails the journey even when the subsequent report is correct. |
| Windows setup preview | The installed console test explicitly selects the scheme browser, waits for its preview and confirms the theme control is visible before cancelling. A saved display can make Keep the initial choice. |
| Git Bash | The Windows shell checks recognize custom Git installations on `PATH` and preserve the explicit `TS04_GIT_BASH` override. |
| Windows filesystem fixtures | Locking and publication reject a real NTFS junction. The test checks the exact refusal, directory entries, target bytes and modes. It also exercises file symlinks on POSIX and on Windows accounts permitted to create them. |
| Temporary paths | The callback comparison keeps the 6- and 80-column cases and checks directory links at a width that fits the full path. The project list test compares a saved binding with its canonical path, including macOS temporary directory aliases. |

## Source identities

- The baseline was `3cb46f8c3043187a29ef02504515d43415ebeef3`.
- The first installed Windows run used implementation `d3366347e576ed0438c8a1ca12bb45f0608946f7`. The PR records checks for the final reviewed head, including the subsequent startup cleanup change.
- Both independent builds produced candidate SHA-256 `1979370ed94a56381e6d99974095e55dc294b136eac6a0fcf23a5d28d39728dd`. The source archive SHA-256 was `43f9b1328930e46a8ed1a191dcf1332ded127ba25c1a8642615e95375621020b`.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Windows x64 transport | Both tests passed after correcting inherited standard handles. They covered literal arguments, UTF-8 input and output, resizing, the exit code and descendant cleanup. |
| Installed Windows task viewer | Claude Code 2.1.358 passed all 79 recorded steps without model calls. Pausing prevented automatic reads and allowed one manual read. Preferences were unchanged, the job ended with zero active processes and the output pipe closed. |
| Documentation | The local `docs:check` run checked 8,101 links and reported no errors. |
| Cross-platform checks | The first hosted diagnostic found a Windows ARM setup navigation failure and a macOS path alias mismatch. The local Windows suite found the long directory assertion. The PR tracks reruns on the corrected commit. |
| Local account permissions | The Windows check on `8e543e4e` encountered `EPERM` creating a file symlink. The junction case runs on every Windows account. The diagnostic reports a denied file symlink explicitly. No changes to machine policy are needed. |
| Slow host | Two isolated task runs on `8e543e4e` missed a host callback deadline. In one, the preference and task processes took about 15 seconds together. The host stopped waiting for the button at ten seconds. The PR records retesting of the revised action and collector. |
| Focused regressions | The fixed Claude Code 2.1.358 host passed all 33 Native task tests, including the slow refresh and reopen cases. Node 22.0.0 and 24.21.0 each passed the 25 focused platform and terminal cases on the local Windows account. File symlink creation was denied and the real directory junction was exercised. |
| Terminal timing | A macOS PTY read ended before the shortcut footer. The interruption test now waits for the notice and Ctrl+K on the same redraw. A Node 22.0.0 run on Windows x64 reproduced the ARM runner's stall after the third observation test. The overflow test uses the actual Escape timer and keeps its five-second deadline. |
| Follow-up on `9007b19b` | Three ConPTY checks, including handle cleanup on failed startup, passed. Git Bash discovery passed the 15 environment and 9 shell cases without an override. The installed 79-step journey passed with zero model calls. An external cancellation stopped the driver, its ConPTY client and its descendant. |
| Follow-up on `02b854e4` | Two independent builds produced `053542d153cd361c02b8bcc78afde4f0eb20030ee6c6a8861f17faa900b20f00`. In Windows ConPTY, Claude Code 2.1.358 passed 101 steps without model calls or a host callback timeout. The full Native suite passed all 528 tests in 54 files with exact-host type checking. |
| Historical installers | [Hosted diagnostics](https://github.com/fbincon/claude-code-statusline/actions/runs/52003372219) reproduced refusals after the candidate Mod tests passed. On Windows, Claude Code 2.1.326 and 2.1.332 rejected the unmodified 3.7.0 and 3.8.0 installers. Twenty-four reports confirmed both strict marketplace checks, 116 Native and 11 Runtime TS5097 locations, and the missing README and icon findings. The [history check](../../testing.md#git-terminal-and-package-transactions) records the refusal and verifies recovery separately. |
| Windows stability | With the original navigation, the theme row could no longer be selected on 2.1.289 or 2.1.294. The current test retained all four assertions. Its ten local rounds on each host took at most 1.90 s per test against a 20 s limit. The [selector](../../ci-maintenance.md#fixed-host-history-and-windows-stability) excludes the unrelated loop that registered two extra tests. |
| Windows shell diagnostic | The setup journey reached all 15 environment checks on `ff010eaf`. The local Git Bash launch failed at the default path. With an explicit Git Bash path, all 15 environment and 9 shell cases passed. This was a filtered check. |

Keep the original task receipt, capture and host digest with the local evidence. The Windows PTY run covers one automated case with isolated settings. Physical keyboard, terminal and operator acceptance have their own evidence. The six existing [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) remain unverified.
