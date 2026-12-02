# Editor context and save targets

**English** | [简体中文](editor-context-and-save-targets.zh-CN.md)

This 2026-12-02 feature delivery improves object identity, save feedback and recovery in both configuration editors. It delivers source and bilingual documentation at the existing version. Version tags, GitHub Releases and npm publication are separate tasks. [Issue #333](https://github.com/fbincon/claude-code-statusline/issues/333)

## Changes

| Audit group | Result |
| --- | --- |
| 01 Component types and instances | Requirements identify the component type and the configured instance or catalog count. Explanation keeps the selected instance and draft state visible while the sample is loading or unavailable. |
| 02 Profile target changes | Ordinary binding and unbinding report the resolved project target and retain the original draft for an explicit target choice. Confirmed same-name replacement is reconciled against its written profile and leaves other pending changes visible. When a second writer changes the same shared field after Save As and Bind, choosing the saved profile or project opens a comparison before another save. |
| 03 Revision adoption | Adopting a reviewed revision identifies the target and pending overwrite differences. A second explicit Save writes under the adopted revision. Equal contents across different targets still require a target choice. If a save receipt is lost and the project has moved, read-only verification keeps the draft and opens target selection without resubmitting the write. |
| 04 Compact body, history and closing | Narrow panes keep the editing target, pending state and available review actions readable. Close confirmation lists the drafts that would be discarded. Long project paths can be read in full. |
| 05 Source identity and binding | Source name and ID follow the selection through observations, binding and cleanup. Binding feedback reports the registry mapping and the still-pending display draft. |
| 06 Source concurrency | Reload reads the newer source registry and preserves entered fields. A second explicit form save uses the reviewed revision. |
| 07 Color application | The picker shows its current apply and preview keys. The editing page explains display Save or target selection after applying a color candidate. |
| 08 Alignment and groups | Creation requires eligible rows or members. Existing relations retain their scope, rows and members through edit and removal. |
| 09 Long names and fields | Instance position, enabled state and field identity get space before long names. Full values can be read. Native opens the first usable item-format control for flexible spaces. |
| 10 Style and group reuse | The workflow retains the selected source, target and scope. A zero-difference operation reports whether the existing display draft still has changes. |
| 11 Import and export | The review keeps the source file, mode and selection visible. The current Enter action follows the page. Export reports errors for the chosen destination. |
| 12 Quick setup and presets | The wizard identifies the starting draft, chosen use case, generated candidate and independently saved named copy. Expanding equal content preserves the true draft state. |
| 13 Task following and pinning | The report shows whether it follows the session's current task or uses a fixed task ID, with the resolved identity. |
| 14 Shared settings | Tool host fields show their scope across schemes in the current configuration directory. Interface language, shortcut settings, display and Claude preferences show their applicable save actions. |
| 15 Claude preference recovery | Native reloads the affected preference after a scoped confirmation. The display draft and other pending preferences remain available. |
| 16 First-use setup | The wizard reports whether display configuration exists and whether Claude integration is disconnected, owned or third-party. The result reflects the operation and actual connection state. |
| 17 Package review | While waiting or on failure, the view retains the requested action, target version or channel and installation directory. Recovery identifies the associated operation. |
| 18 Sample identity | Draft and candidate previews show their source, scope, scenario and effective columns, including a one-line import sample. |
| 19 Supplemental controls | Profile selection distinguishes current and highlighted targets. Duplicate rename, matching counts, stale undo, theme colors, automatic-layout review and language save cues reflect their actual actions. |
| 20 Diagnosis input | The path field shows the reason for rejecting an invalid control or a length overflow, keeping the entered valid value available. |
| 21 Shortcut fallback | The shortcut list shows the effective next-row key when color apply takes the general binding. |
| 22 Native terminal paste | Path entry suggests direct typing in Client and points to terminal `configure` for bracketed paste, which Claude can route into its composer. |

## Source identities

- The baseline before the task was `2acb8eb04b602ccdfee3b90ec3b253235135a6fc`.
- Published baseline read back as v3.18.0 at `f6bc08ba260a69befaa88d0022b0531bcd52135e`, package SHA-256 `182a32c80178b44f418893df4c985fdc8c47516977e40bc9fcf5afe0326255f9`.
- The first engineering candidate, version `0.0.0-ts05.g56434f157a49`, came from `56434f157a4908661d1973f0d5e999ba7b567e82`. Package SHA-256 `1a8eaa7b40ec371892041e5d6ea7e9baac60d06b7aba798059d92be6a5a9eca0`. Source archive SHA-256 `4720bd3bb4b29cf643df6bda084fdd95b6bd9427b6594f34b43e2b66313cb40b`.
- The second engineering candidate completed at 17:21 on December 2 (China Standard Time) from `e1aec74f5f6ba1f1040ec2b11fb20fcd0763a4fa`. Package SHA-256 `60e3c08cb773e3fbf9b4249b3719afbddbbbe358ec6793c8d8727b2b30985c8b`. Source archive SHA-256 `f27002436ff5760b40c590265e66c1f03ed163dfbe2525217ebbd3ec699235d8`.
- The third reviewed source was `b94f4dfee253fd392f40d398c61e75486c25a87c`, source archive SHA-256 `839943a3030309edac1e9e66fe1fec8c0d0bf76d0ad8b55defb718e2b4c56a3a`. Two independent-build attempts retained npm registry TLS interruptions. The fourth candidate incorporates the additional save review fixes. Its source, artifact and merge identities are recorded at [PR #335](https://github.com/fbincon/claude-code-statusline/pull/335).

## Validation and limits

| Check | Actual result |
| --- | --- |
| Source checks and localization | The focused setup and host checks on the first candidate source passed 34 tests. The bilingual document content and example suites passed 40 tests during implementation. The first candidate had 3,094 accepted messages each in English and Simplified Chinese. The other ten interface languages each used 280 English fallbacks in development. |
| Engineering candidate | Two independent builds of the first candidate produced identical 6,066,881-byte archives. Candidate verification checked 1,237 files and identified four bundled platform targets. |
| Presentation and capacity | Local projections on the first candidate source checked 167 Native module files and 886 presentations, including the 32×12 Client body. The callable host tests and real PTYs have separate receipts. |
| First candidate, installed PTY | Four external component-detail journeys passed in English and Simplified Chinese at narrow and common sizes. The English 64×18 A→B rebind kept the draft, submitted one display apply to original A only after an explicit choice, and resolved the project to B on reopen. Native 2.1.334 at a measured 72×26 body removed a binding with one successful unbind, zero display applies and zero Claude preference writes, then reopened the project on its user default. |
| First candidate, save and settings probes | The Simplified Chinese external narrow conflict probe passed both same-target adoption and equal-content changed-target cases. The same-target case showed the new revision ready for an explicit retry. A separate external project check read the three changed shared host fields from the user default and named targets. The isolated Native 2.1.332 English preference recovery probe verified default cancellation, a scoped Theme reload, one explicit display apply and a separate Claude Apply. |
| First candidate, historical controls | The English and Simplified Chinese Native 2.1.332 profile-target journeys each passed 294 steps, including the second-CLI save-as-and-bind race and current-profile deletion. The external editor’s wider composition cases passed in both languages. See the final review at [PR #335](https://github.com/fbincon/claude-code-statusline/pull/335) for the full historical workflow results. |
| Second candidate, installed PTY | Native 2.1.334 passed close confirmation in both languages at measured 32×12 and 72×26. The receipts cover keeping the draft with C or default Enter, explicitly discarding with D and reopening. Native 2.1.332 passed Theme conflict recovery in both languages, with one explicit display apply and a separate Claude Apply per run. External read-back confirmed the A→B rebind and the same-name replacement. Same-target retry and the equal-content cross-target refusal passed in both languages. |
| Second candidate, historical replay | The workflow, diagnosis and component-detail replays finished at 17:25 with 12 journeys and 878 steps. The save read-back group finished at 17:46 with 20 journeys and 484 steps. Both replays passed on December 2 using the same second candidate and Claude Code 2.1.332. |
| Fourth candidate source checks | The initial profile-target run passed 13 of 14 tests. The shared-field case after Save As and Bind failed at the baseline assertion. The rerun passed all 14, with a second CLI changing `padding` during read-back and another change while reviewing the comparison. The subsequent explicit save used the latest reviewed revision. The language check accepted all 3,101 English messages and all 3,101 Simplified Chinese messages. |
| Official Native per-file probes | Controlled tests on Claude Code 2.1.332 and 2.1.334 each passed 34 detail and appearance cases, 7 import cases, 11 composition cases, 16 source cases and 4 shortcut cases in their respective receipts. The test sources and stages are identified in those receipts. |
| Final review and main integration | The final candidate digest, complete installed and official checks, GitHub diagnostics and merge and synchronization identities are tracked at [PR #335](https://github.com/fbincon/claude-code-statusline/pull/335). |

The first broad parallel PTY attempt was interrupted. Its logs and cleanup receipt were kept, and subsequent installed walks were serialized. The compact Native details collector stopped during body-size calibration. A narrow structure assertion failed when the component name wrapped. The captured frames and original assertions were retained. The close focus probe recorded a confirmation that had opened while keyboard focus was still with Claude. Follow-up work made keyboard hints conditional on verified focus and retained mouse controls. These focus diagnostics use their own source and package identities.

The initial historical walk also matched old search, export and source feedback wording. The saved logs distinguish those assertion failures from observed key and storage behavior. The Chinese same-name replacement trace captured the saved A by ID and the absence of a display apply, then failed a collector check that matched the history shortcut label on the main page.

The first hosted run of the second candidate used a language test shared by all six host combinations. It expected Q to discard a dirty draft. The updated test checks the default keep action, explicit discard and three actual closes, preserving every language pair. The second candidate's initial `npm run check` reported 1,431 passes in one group and 735 passes, 24 failures and 6 skips in the other. Failed checks included timeouts and assertions for earlier titles, counts and import paths. The original results were retained. [First hosted run](https://github.com/fbincon/claude-code-statusline/actions/runs/46849915487)

Installed UI checks used Linux x64 PTYs and isolated Claude Code sessions. Ordinary typing and terminal bracketed paste were separately tested on the public baseline with Claude Code 2.1.332 and 2.1.334 in both languages. Bracketed text arrived in Claude’s composer while typed text reached the Client field. The affected verification requests used zero paid model calls. Physical terminal and IME interaction remain unverified. [Issue #96](https://github.com/fbincon/claude-code-statusline/issues/96)
