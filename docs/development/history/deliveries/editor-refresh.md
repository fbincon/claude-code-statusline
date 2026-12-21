# Following progress and previewing changes in both editors

**English** | [简体中文](editor-refresh.zh-CN.md)

This 2026-12-22 feature delivery makes visible reports follow published progress and keeps editor input, selection and drafts stable while a read is pending. Existing configuration files remain compatible. No new version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| Progress | U pauses automatic reads on the current page. R reads once while paused. Resuming checks immediately. The editor shows remapped keys. The separate task viewers use their own U and R controls. Reading progress cannot start a provider, cancel a job, write a draft or install a package. |
| Task evidence | Active tasks normally update every two seconds in the terminal and every 2.5 seconds in the Native pane. Idle tasks check for continuation every ten seconds. Failures retain the last successful report and back off to at most 30 seconds. An explicit task ID stays fixed while follow mode checks the published pointer. |
| Sources and packages | The selected action cannot silently become Refresh when a job ends. Checks recover a valid page after the list shrinks. Cached observations age locally. Review and execution reads preserve the original owner, request and control. Unknown executor liveness keeps its write protections. |
| External editor | A private worker handles cancellable previews and report reads. File events and periodic checks identify changes to saved lists. An explicit reread refreshes host information and preserves selection by ID. Saving still checks the actual revision. Oversized terminal input batches produce a warning and preserve the draft. |
| Native editor | Host timers and the current pane determine when to read. A resized preview uses the same width for the request, caption and painted cells. Returning from a close confirmation restores keyboard input where the host permits it and offers a click instruction for a docked pane. |
| Editing | External Esc and Native Ctrl+G return one level. Undo, redo and continued editing after a Native save retain a valid field. A sample follows the visible draft or comparison. R rereads the selected diagnostic file with its original scope and observation time. |

## Source identities

- Work began at `ea573ab30680d182e642dd29991184f1f2c69416`.
- The product and installed suites used `e987bbbdb8285c5ebda32fdbabd4a03c99cfa7b9`, package SHA-256 `136190786ffb2904c37ee1b240743c45431aee82abd36665ac88b445ae7880d7` and source archive SHA-256 `007d24853431e09d2e679b998950c5d107bfe8d4425909795c10abc2306bd8b5`. Two registry connections reset during packaging. The build retried with TLS verification and locked dependency hashes intact.
- The Native test adjustment in `e53720f4ad9df79cfa59ec183152421ee243f4c2` produced package SHA-256 `d037cd6c7eb5f6285ce814f26104272a777c73a70ab238a79d055ee2e8287339` and source archive SHA-256 `9c551fb5a631e291be3183bcbaf1cc448aad2911511a7f0d45bbd58b2f0f24c7`. Both sets passed independent byte-for-byte builds. Across the 1,279 packaged files, only `candidate.json` differed. All other contents and file modes matched.
- [PR #339](https://github.com/fbincon/claude-code-statusline/pull/339) records the reviewed head and its checks.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Source and profile recovery | Regression tests prevented an expired Cancel action from becoming Refresh and recovered a valid page when 25 checks shrank to five. In isolated terminal sessions, R and rename passed with explicit legacy routing on Claude Code 2.1.332 and automatic Mod routing on 2.1.353. Switching the binary from 2.1.332 to 2.1.353 while the editor stayed open passed on both R and return from the actions page. A genuinely stale revision was rejected. |
| Preview and input | Two initial serial tests exposed redundant preview reads in picker guidance and a test that counted the first completed asynchronous sample as an idle repaint. The fix reuses the draft sample and checks for the actual sample row before measuring idle output. All 43 affected tests passed. Additional tests covered slow replies, cancellation, explicit file rereads, retention of successful reports on failure, resize during editing and terminal queue overflow. |
| Product | On `e987bbbd`, `npm run check` passed 1,479 isolated and 808 serial tests on Linux. Six Windows or macOS tests were skipped. All 139 generated resources, 7,828 documentation links, archive integrity and the three migration inventories passed. The updated messages and placeholders were accepted across 12 languages. |
| Installed package | On the same commit, all 28 installed tests passed, including 144 UI/output language combinations. Linux integration passed offline installation with an empty cache, version, install, doctor, render, configuration read/write and uninstall with unrelated settings preserved. |
| Terminals | Four English and Simplified Chinese editor workflows passed 356 steps on 2.1.332. Four task journeys passed 322 steps on 2.1.353. In each of the latter, the paused viewer made zero automatic requests, R made one read, and completion and a pointer change appeared without input. No source commands ran. |
| Focus | Actual docked Linux PTYs on 2.1.332 and 2.1.353 needed a click. Both preserved the draft and selection, showed the instruction and accepted the next navigation key after the click. A disposable 2.1.353 host test simulated both outcomes of a full-pane focus request. |
| Capacity | Claude Code 2.1.294 passed strict validation and all 313 mounted cases in seven bounded files. Separate recovery tests checked fitting under heavy color use, 500×200 and 32×12, a failed Client after Save and readback of an uncertain result. |
| Native | The first 2.1.332 run stopped on two 32×12 checks. The test was inspecting the last preview request while group controls hid the preview. On `e53720f4` it checks the accepted draft once the main sample reappears. All ten tests in that file passed. The full Claude Code 2.1.332 rerun passed all 493 tests in 50 files and the exact-build TypeScript check. The validator reported 672 import-extension warnings and one test-version declaration warning, all recognized by the repository checker. Independent compilation, 409 product samples, 12 fixed-window tests and the installed English task journey also passed. |
| Impact | The comparison-aware impact plan selected the product route. The combined Linux `ci:check` task was refused before execution because its 479-minute estimate exceeded the 360-minute limit. The separate product, integration and host results above carry their own scope. This run did not cover the complete cross-platform release matrix. |

No paid model calls were made. The language checks verify keys and placeholders. Native-speaker review and physical terminal, keyboard or IME acceptance remain separate. The six existing [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) remain unverified. Frozen delivery records, archive images, changelog entries and release notes were preserved.
