# Task details in the native pane and terminal

**English** | [简体中文](task-viewer.zh-CN.md)

This 2026-12-22 feature delivery makes the task result, time and subagent failures visible together in the compact overview. It separates everyday navigation from source inspection in the Claude Code pane, the external editor and the standalone viewer. No version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| [Overview](../../../TASK_DETAILS.md) | The first row identifies the task result or explains why it is unavailable. The subagent failure count is separate from the task result. The viewer distinguishes an old running observation, partial checklist coverage, missing timing and measured zero. |
| [Selection and sources](../../task-version-review.md) | Search and status filters retain parent context and select a matching agent. The default E key opens sources for the task or the selected agent, with full IDs, scope, times and raw codes. Returning restores the reading position. A failed read can retain the previous report for the same target. |
| [Native](../../native.md) | A six-row pane reserves four rows for the report. The first group of buttons keeps agent navigation and sources together. M cycles through the other controls. Each new form gets new input keys so cancelled text stays discarded across focus changes. |
| [Terminal](../../../EDITORS.md#follow-task-and-job-progress) | The first session form closes back to Settings in one step. The current process can prefill confirmed IDs and waits for confirmation before reading them again. Hints reflect the active bindings. Tab switches hint groups when offered. |

The changes preserve the task-details contract, command output, timing rules, attribution and stored configuration. Reading a source page reuses the report already in memory.

## Source identities

- The baseline was `9f8e62b91b12f747f48183515cd2f9f306ed1b93`. The tested implementation was `b476c3141e20d7afb278f9d3408d0cfffc47344e`. [PR #344](https://github.com/fbincon/claude-code-statusline/pull/344) records the subsequent checks and final reviewed head.
- Two isolated builds produced byte-identical local packages. SHA-256 was `18233a6f6e9adf4c3419ffadf129dc796123a03fbe9894245f7fc8fead3a43ee` for the package and `39bc1cb1ec01b6604f2fd2dae34f59fe96c7c5382f674506f0953ef87139e3ab` for the source archive.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Product checks | `ci:plan --compare` selected the product route with no extra checks. `npm run check` passed 1,624 isolated and 830 serial tests. Five Windows cases and one macOS case were skipped on Linux. The generated files, archive and migration inventories passed. |
| Focused checks and guides | 163 focused tests, 48 source-backed documentation tests, `npm run docs:check`, the consistency check for 148 generated outputs and `git diff --check` passed. |
| Localization | All 12 languages had accepted labels for the task viewer and its shortcut actions. Replaying the two Chinese wording updates after a scheduler interruption reproduced all 41 language inputs byte for byte. |
| Layout | A local sweep checked 22,320 button configurations at widths from 28 through 120 columns, 8,640 report projections and 72 footer cases. Every applicable action remained reachable, with complete labels or symbols, and each projection kept a single selected row within the terminal width. |
| Installed interaction | Seven journeys per host passed on Claude Code 2.1.332 and 2.1.353, 1,168 steps in total. They covered the compact and docked native panes, terminal navigation and the English and Simplified Chinese read paths in both editors. Pausing suppressed automatic reads. An explicit refresh issued one read. The fixtures retained their configuration bytes and permissions. |
| Official host | Claude Code 2.1.332 passed all 521 Native tests across 54 files and the matching TypeScript check. Validation reported only the two documented warning categories for TypeScript import extensions and the test-only host version. The 31 task tests and matching type checks also passed on each of 2.1.289 and 2.1.294. |
| Native and terminal styling | The implementation passed all 70 tests in the task and drawing files with Claude Code 2.1.353 and matching declarations. The 2.1.332 installed English journey and a separate Chinese inspection on 2.1.353 verified the revised presentation. At 80×24, the six-row pane showed the completed task, its 2.0s duration and both agents including one failure. At 64×18 the terminal selected the matching child and returned to it after viewing its sources. |
| Long lists and bindings | A 30-agent fixture used 34 overview rows. All 30 source pages returned to the same agent and scroll position. The 64-column terminal footer exposed the seven configurable actions across both hint groups for 1,860 combinations of language and bindings. |
| Installed package | All 28 Linux installation tests passed. They covered 144 UI and output language combinations, 36 task views at 32, 80 and 120 columns, and both following and fixed targets in PTYs. Both terminals were restored, and the draft was retained. The 3.7.0 and 3.8.0 inputs for upgrade and recovery passed digest verification. |
| Terminal reconstruction | The extended installed walkthrough captured 90 pages in both color fixtures for all 12 languages (2,160 images). It also checked vt100, vt220, xterm-mono and dumb. All 96 task images kept terminal-default colors throughout the report body. The minimum body text contrast was 13.15∶1 on the dark fixture and 17.58∶1 on the light fixture. |

The first installation run exposed a split `live_store` identifier after a Japanese label at 32 columns. The viewer now wraps at full-width delimiters when the value fits on its own line. The installed walkthrough follows the current layout review, catalog, source and profile menus. It verifies the selected agent before and after visiting sources. In Spanish, the capture initially selected block padding when looking for host padding. The collector now matches the whole translated field label through its separator.

A trial reconstruction used a different ANSI palette from the color checker. Its light fixture showed a minimum text contrast of 1.73∶1 in the report body. The collector now records the palette it checks, treats the full task pane as text and distinguishes paired color swatches from labels. Task results and failure counts use the terminal's default colors and bold text. The selected row reverses those colors across its full width.

An installation run and two official host attempts stopped under local memory protection. The completed reruns used the same commit and package. An interrupted capture did not contribute to the successful walkthrough. The 5,404 ANSI, cell and image files were checked against the completed report.

The checks used isolated configurations on Linux x64 with Node 24.21.0 and npm 11.19.0. Task records were synthetic. No paid model calls were made. Reconstructed terminal cells do not establish physical or human acceptance. Windows and macOS were outside these runs. The six existing [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) remain unverified. Each of the ten additional languages retains 247 English fallbacks outside the task messages. Frozen records, published galleries and the Python archive were unchanged.
