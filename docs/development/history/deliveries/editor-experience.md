# Editor navigation, command help and subagent separators

**English** | [简体中文](editor-experience.zh-CN.md)

This 2026-12-21 feature delivery aligns the Native and external editors, clarifies command and save results, and applies the main separator style to subagent rows. Existing configurations remain readable. No new version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| Commands | Installation reads the target directory's saved interface language for both skill descriptions. Reinstallation and restart refresh the menu. The four slash commands handle a single help argument before opening an editor, starting guided setup or changing a setting. |
| Feedback | Save results distinguish a confirmed write from a result needing verification. The private launcher reads both result formats. Repair hints identify the relevant configuration directory. |
| Navigation | The external editor keeps the same items on screen until the selection crosses a page boundary. Catalog type and instance lists use the draft's undo and redo history and keep the current filter. |
| Settings | Twelve sections put 47 common settings at the same positions. The Native preview background and external task details each occupy position 45. Interface language and keyboard shortcuts come last. |
| Subagents | Existing classic configurations now show vertical bars between semantic groups and middle dots within them. Compact mode uses middle dots between top-level items. Explicit groups, spacer alignment and Powerline keep their own layout rules. |

## Source identities

- The task started from `89831e3d20804ca8ea8c485eb72dd574aeffb3a7`.
- Implementation commit `37aa98c7285029a566e5da33b22916c13397635d` produced package SHA-256 `ee3c971c07e8fe40ec7f4468f8f9b3799fe5a11611167861f9a3445fa869b055` and source archive SHA-256 `e730fd5bd11a856ffcabeacab3936e02de72961ae9c81be9b6da1312cb33e013`.
- Revised terminal checks commit `4c7e3cf3fc6fbe4e71de76502dc6c65f4941c924` produced package SHA-256 `6d89f234188508cf4fb538b9ef9e136ec2134893e8f5f991cf62b9983a92db36` and source archive SHA-256 `86586d0f7e4633d7b184e31e920593396d7c8675462c24ac20b04d3a827b67ae`.
- [PR #338](https://github.com/fbincon/claude-code-statusline/pull/338) records the reviewed head and final checks.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Generation and documentation | The resource check verified 137 generated files. All 84 changed messages passed validation and acceptance in 12 languages. English and Simplified Chinese have 3,195 of 3,195 current entries. Each other language still uses English for 251 older messages. The initial paired guides passed the link checks and source-backed content and example tests. |
| Focused checks | The first full run passed 1,459 isolated tests. Two serial assertions still expected the old empty search hint and an incomplete package recovery receipt. All 54 tests in the two affected files passed after correction. Further CLI, installation, terminal and documentation checks passed 127 tests. Claude Code 2.1.332 passed 60 tests of the updated drawing and shortcut paths. |
| Candidate builds | Two independent builds matched for each recorded package. Two additional build attempts lost their npm registry connection and provided no acceptance evidence. The revised package passed verification, an isolated build, 404 product sample tests, 12 fixed-window host tests and the installed task viewer check. |
| Terminal checks | Four of the first eight runs failed. The collector confused the pane border with the list border and found translated titles in other controls. After correcting the collector, all eight English and Simplified Chinese journeys passed 2,146 steps across the two editors. At 64×18 the external catalog showed five items per full page and two on the last. The journeys checked filter and instance identity, undo and redo, the 48 settings in each editor, cancellation and one explicit write. |
| Subagent rows | Claude Code 2.1.332 displayed two matching rows through the AgentRow Mod and the legacy callback, using a loopback provider. Tests also exercised the change of style with a cached row and compared preview, callback and batch rendering. |
| Product suite | `npm run check` passed 1,461 isolated and 781 serial tests. Six Windows or macOS tests were skipped on Linux. Resource verification, 7,808 document links, archive checks and all three migration inventories passed. |
| Installed package | All 28 tests passed. The suite covered 144 combinations of interface and output languages, first installation, upgrades and recovery with published versions 3.7.0 and 3.8.0, save and reopen, previews and file preservation. |
| Remapped controls | Two more PTY journeys passed 196 steps for saved shortcuts and restoring defaults on Claude Code 2.1.332. |
| Native settings | Three host assertions still looked for the former color label. Commit `b25cea56ec2da3d7eb8655f52e845a3bd33ff8f6` checks the displayed row by its stable ID, translated field label and current value. The affected file passed 28 tests, with 83 passing across six focused files. |
| Impact checks | The overall plan selected product checks. The scoped Linux task estimated 446 minutes against a 360-minute cap. The scheduler stopped the single-process Native attempt under resource protection. The PR records the separate product, file-by-file Native and documentation checks. |
| Capacity | After cancelling a run whose source changed during testing, Claude Code 2.1.294 passed strict validation and all 313 cases in seven files on the fixed test commit. |

The language checks cover the changed messages and their placeholders. They do not constitute native-speaker review. No paid model calls were made. Automated frames and Linux PTYs cannot establish physical keyboard, IME or terminal behavior. The six [issue #96](https://github.com/fbincon/claude-code-statusline/issues/96) gaps remain unverified. Frozen fixtures, images, delivery records and existing release notes were preserved.
