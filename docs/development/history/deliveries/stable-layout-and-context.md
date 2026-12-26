# Stable statusline layout and context measurements

**English** | [简体中文](stable-layout-and-context.zh-CN.md)

This 2026-12-26 feature delivery keeps manual row breaks with their components, preserves Powerline edges on narrow rows and shortens terminal selections. It also clarifies which context window each metric describes. No new version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| [Row boundaries](../../../COMPOSITION.md#explicit-row-boundaries) | Moving X after Git turns `Model X │ Git Tokens` into `Model │ Git X Tokens`. Both editors and the CLI preserve the row-start instance or group. Existing scripts that relied on row lengths can set the layout explicitly. |
| [Powerline](../../../APPEARANCE.md#block-controls-and-line-colors) | Main and subagent rows reserve their outer edges when dropping a component. The main callback also allows for Claude Code's gutters and host padding. Low-priority items can disappear sooner. When a single metric barely fits, its value takes priority over decoration. |
| [External editor](../../../EDITORS.md) | Only option content is selected. Input carets remain visible on wide characters and at the end of the field. |
| [Context](../../../DISPLAY_ITEMS.md#context-percentages-and-capacity) | Percentage displays and thresholds follow the host. Input tokens are paired with full capacity. Previews, diagnostics, CLI descriptions and editor help distinguish these measurements. |

## Source identities

- Development started from `37c56679842e79866e486ee5a3066395c66e1342`. The installed 3.18.0 package used for terminal comparisons identified its source as `1ee5d40fede78cc089a529febc72cfba737a2767`.
- The first local package came from `3b058b9c02b721aece53d5a5f7a69bc772b76b6f`. SHA-256 was `fcf032149b3c23b492fe95489b2152210dabb6c282881e23d80d8e12a90bda90` for the package and `c6f0e5e380dd46295ebf01df07722c7757c9645fa6435221a506ffeee35f6c16` for the source archive.
- The corrected tests and compatibility checks ran against `0e140e8ac54524092b5b58552023d4f5cae92dc2`. Its package SHA-256 was `8083aebd1c2bae174f11db649a0938c4e2a758676743f65174a0bcd97f868fab` and the archive SHA-256 was `906bbab05614b00eba6d65b18a4dbc1d43fe88d006b08539a345f5301019ed63`. Two independent builds of this commit produced byte-identical packages.
- The pull request records the final reviewed head and its documentation checks.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Linux source suite | `npm run check` passed 2,501 tests. Five Windows tests and one macOS test skipped. All 149 generated resources matched. Link checks, archive integrity and migration inventories passed. All 161 frozen replays matched expectations, including the three previously recorded CLI wording differences. |
| Installed package | The offline installation outside the checkout passed all 28 tests and all 27 check categories, including 144 UI and statusline language combinations, legacy rendering, Python upgrades and editor save and cancel paths. |
| Native editor | On Claude Code 2.1.332, all 522 tests across 54 Native files passed, as did TypeScript against the host's own declarations. Only the documented host validator warnings TS5097 and TS2307 occurred. The separate capacity run on the first package's source commit passed all 313 cases across seven batches. The capacity sources stayed identical after the test corrections. |
| Samples | Before the full checks, 436 product tests, 12 official Native tests, one installed Native task journey and an isolated build passed. These samples are separate from the full test counts. |
| Main and agent PTYs | At 80 columns on Claude Code 2.1.357, both local packages aligned all four first icons. With padding 0, their columns changed from `5, 3, 3, 5` to `5, 5, 5, 5`. With padding 2, `7, 5, 5, 7` became `7, 7, 7, 7`. Output fit 76 and 72 cells respectively. At 154 columns, both AgentRow bodies retained both caps after each dropped 150 characters of low-priority text. |
| External editor PTY | Selection matched the last content cell across four pages at 80 and 120 columns. Highlighting on the layout field shrank from 76 and 116 cells to 32 in both cases. Empty, trailing, CJK and joined emoji caret checks passed. |
| Metrics | For 50K input tokens, 200K full capacity and a 100K compaction window, 2.1.334 reported 25% used and 2.1.357 reported 50%. With automatic compaction disabled, 2.1.357 reported 25%. |
| Languages | All 228 reviewed translations across 12 languages were accepted. The development check passed. The ten additional packs still have the same 247 English fallbacks each, so the public language gate remains closed. |

The first full checks caught a Native key event type mismatch and earlier expectations for the catalog, alignment conflicts and narrow legacy rows. The corrections preserve the frozen Python fixtures. The updated tests check the exact descriptions and ANSI bytes. They also reject an incorrect field, a changed style or a missing cap.

The tests used isolated directories on Linux x64, Node 24.21.0 and npm 11.19.0. Real CLI sessions used loopback responses with no paid model calls or charges. Terminal cells do not establish physical font rendering. Windows, macOS and the full release matrix were outside this run. The six existing [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) remain unverified.
