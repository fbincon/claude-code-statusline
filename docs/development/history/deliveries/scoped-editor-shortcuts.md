# Shared and per-editor shortcuts

**English** | [简体中文](scoped-editor-shortcuts.zh-CN.md)

This 2026-12-22 feature delivery lets a user share keys between the terminal and Client editors, override individual actions and inspect which key each page will use. Existing shortcuts keep their shared behavior. No version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| [Editing](../../../EDITORS.md#customize-keyboard-shortcuts) | Left/Right selects the scope. In an editor scope, Delete restores inheritance and Backspace selects the local preset. Enter starts recording, where Delete can be a binding. Saving shortcuts leaves the display draft and undo history intact. |
| [Review](../../../DRAFT_HISTORY.md) | The list and filter include contextual alternatives. The detail view explains active and staged keys by page, groups conflicts and can jump to the other action and back. Suggestions must pass whole-map checks. |
| [Input](../../native.md) | Capture and dispatch reject distinguishable unsupported modifiers, including Ctrl+Shift+S. The terminal decoder recognizes F1–F12 and multiple Ctrl+/ encodings. Input fields retain their own editing keys. |
| [Commands](../../../reference/cli.md#shortcut-commands) | The terminal CLI can list, check, edit, reset and transfer shortcuts. Import previews report both file revisions. Slash requests point to the editor and terminal help without executing the arguments. |
| [Compatibility](../../../PACKAGE_MANAGEMENT.md) | Protocol 35 reads schemas 1 and 2. Shared legacy settings use schema 1 when representable. Editor overrides, extended keys and newly saved pause bindings use schema 2. Package review checks the target reader and shortcut revision without changing the configuration restore scope. |

## Source identities

- The starting point was `494e89448358d293e6bd018aa390aa6a512b910a`. The tested implementation was `dddf4688a5cb6cf0f153c63eff1feed6668987c7`. [PR #343](https://github.com/fbincon/claude-code-statusline/pull/343) records subsequent checks and the reviewed head.
- Two isolated builds produced identical local packages. SHA-256 was `550b4069e7b7e1f63dd4c3d7b56f66cf07e53717dd17844d6ad0844ae0cbf820` for the package and `70624baab84a48067ce1004e696158cfad136f867b473ef0fe35a1beab35be1e` for the source archive.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Product | The [source job](https://github.com/fbincon/claude-code-statusline/actions/runs/51018322017/job/157511654392) passed `npm run check`. The two main suites passed 1,605 and 824 cases with six skips and no failures. All 257 local targeted tests passed. `ci:plan --compare` selected the product route. |
| Documentation and resources | All 144 generated outputs matched. All 44 new messages passed validation in 12 languages. The source-backed bilingual tests exercised CLI examples, and 24 calls to the installed slash hook verified read-only guidance and unchanged shortcut bytes and mode. |
| Keyboard layouts | The 47,616 layout samples covered 12 languages and both editors from 32×12 through 120×24. The checks covered cell widths, the selected row and the body and footer budgets. The narrow conflict workflow was also verified in a PTY. |
| Installed editors | All five shortcut flows passed on both 2.1.332 and 2.1.353. Each host recorded 377 steps with no model calls. The external peer now waits for the last Settings row to render after End. Sixteen more terminal sessions recorded and used F1–F12, Delete and three Ctrl+/ encodings. |
| Compatibility | All 3,768 v3.18.0 single-action overrides survived. The sweep checked 11,989 valid single overrides across the three scopes and sampled 5,000 maps. In an isolated real npm prefix with a loopback registry, v3.17.0 was blocked for incompatible keys. Compatible keys survived a rollback and upgrade with unchanged bytes and mode. The older writer refused to overwrite or reset schema 2. |
| Installed package | All 28 local `test:installed` tests and all 27 receipt checks passed. The [GitHub package job](https://github.com/fbincon/claude-code-statusline/actions/runs/51018322017/job/157511654828) produced the same manifest, package and source hashes as the local build. |
| Official hosts | The five targeted Native test files passed all 68 tests on each of 2.1.332 and 2.1.353. The scheduler stopped the separate local `test:mods` run at a resource limit before it completed. |

All local runs used Linux x64, Node 24.21.0 and npm 11.19.0. No paid model calls were made. Terminal captures cannot establish how a physical keyboard, IME or terminal shortcut map will deliver a key. The remaining cross-platform diagnostic matrix was cancelled after the source and package jobs passed. This record makes no claim of full Windows or macOS coverage. The six existing [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) remain unverified. The pre-existing 251 fallback messages in each of ten additional languages still prevent public language readiness. Frozen records, the Python archive and published media were unchanged.
