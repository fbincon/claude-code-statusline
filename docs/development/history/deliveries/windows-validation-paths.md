# Windows parallel validation

**English** | [简体中文](windows-validation-paths.zh-CN.md)

This 2026-12-31 delivery aligns Windows validation with the Git file inventory, isolates parallel builds and tests, and reduces repeated layout work on Native storage confirmation pages. No product version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| Full source tests | The source test entry point uses slash-separated paths relative to the repository for selection, execution order and reports. The installed-package test keeps its separately supervised entry point. [Source test entry point](../../../../tools/typescript/test.mjs) |
| Scoped maintenance | The local worker grant uses the same file list as the impact plan. Per-file receipts use matching paths. [Scoped check runner](../../../../tools/checks/impact-runner.ts) |
| Nested workers | The dispatcher recognizes the frozen replay fixture with either path separator and charges its workers against the shared grant. The regression covers both separators and exercises a live grant through the source test entry point. [Worker regression](../../../../tools/checks/test/parallel-source-tests.test.ts) |
| Private worker settings | Windows workers use their own home, AppData and npm configuration paths. They inherit the executable search path and receive one spelling of each overridden environment variable. [Worker environment](../../../../tools/checks/test-workers.ts) |
| Worker progress | Both runners retry transient Windows file-sharing errors on the normal polling interval within the existing file I/O budget. Progress still publishes through atomic replacement. A persistent error surfaces in the test result. [Progress writer](../../../../tools/checks/test-workers.ts) |
| Package verification | Verified build commands give each selected npm setting one environment entry. Windows uses two independent child processes to compare packages, avoiding the inherited capture-pipe handles that can delay EOF when builds start from threads in one process. The parent waits for both children to exit before cleaning up. [Build environment](../../../../tools/build/files.ts) · [Package comparison](../../../../tools/checks/impact-comparison.ts) |
| Native storage confirmations | The body and shortcut footer reuse the wrapped details, including long paths, for the active storage page. The layout is rebuilt when the page, language, width or detail content changes. Selection and available shortcuts are computed on each render. [Shared layout](../../../../packages/core/src/editor/package-view.ts) |
| Windows paths | The PTY diagnostic recognizes escaped TAP separators and rejects a passing file with no assertions. The Windows file adapter reads ordinary attributes once per component and still rejects redirection and invalid inputs. |

## Source identities

- Baseline `b42ad7de6b41c57badbcb5c3d47d64a7f7903936`.
- Path normalization `01cb6fa1f2b59ef44d702f8e31d03ec6ce61325a` and Windows worker isolation `fd8e51d7ecd2480d3ecbd792a7ca7da68483092c`.
- npm environment correction `bee4cca384bd738bad81db27c7295d8ca96a84f8`, scoped to verified builds in `06c05010dca60ae064d2f80e3e3d195dcd47c16e`. Package comparison processes `7d61df664a96962dd1f0ba769b48c2afbd6876fa` and worker progress retry `ff5f262bcd56761ad995ad07d66f08b242979e04`.
- Native confirmation layout `46ac2fcd6c5aefe3ca8f13c7e505592f382f5487`. [PR #364](https://github.com/fbincon/claude-code-statusline/pull/364) records the final reviewed head and its verification.
- PTY diagnostics `cdada4b475b735040fb136b89f259ea98c367999` and Windows file checks `f61fc2862ba78fc27324d4849eba0895bb9ef690`.

## Validation and limits

The initial Windows runs used Node 24.21.0 and npm 11.19.0 on `fd8e51d7ecd2480d3ecbd792a7ca7da68483092c`.

| Check | Actual result |
| --- | --- |
| `product-small` | Windows attempt `0a401462d6be551b8f7ff5d007e73013` passed 456 tests across 34 files. |
| `docs-check` | Windows attempt `6b692e2a4a0759b0aea291ffe8b2049a` passed the documentation and whitespace checks and all 69 source-backed content and example tests. |
| `candidate-build` | Windows attempt `9fd3129962d8576e8eafbb30d777b81f` verified two byte-identical builds with 196.044 seconds of overlap. Candidate SHA-256 `0329be8b5c54e9b84c39f16a20f4d028650654d34d4f2fb49e8812c480dbb82b`. |
| `full-product` | The maintainer cancelled attempt `2ba1d884d9a7555391c4675eaa6560c9` after automatic refresh failures were reported. Follow-up attempt `3ce5b865d704544c851f8972b224ab3f` on `78ca1659` failed with `EPERM` while replacing `workers-state.json`. |

The follow-up plan on `78ca165974b35e6cd81f5484a8914872ec28dd0a` used candidate SHA-256 `b23b104457ed7a862de779530669778354cf416e2d66ca7ef4fdfca0d5cfb223`. Its Windows maintenance check `41f63f64651d5f70b692f52f57bd9731` found equivalent package contents. The subsequent independent-build fixture ran the real npm entry and failed with `EUSAGE`. The npm environment and build process changes were checked with the targeted runs below.

| Follow-up check | Actual result |
| --- | --- |
| Build and worker tests | Attempts `192e3e523676462384709cc3e293c6ff` and `7c917ad2dc144b268793ae923c27da88` passed selected independent build, comparison and live grant checks. The latter separately verified scoped worker grants and preserved sibling receipts when one file failed. |
| Automatic refresh | Attempt `cd26794456124008a39d8debdf40b107` passed all 41 tests in the automatic refresh file on `78ca1659`. |
| Native storage timeout | The same storage case reached its 40-second limit under Claude Code 2.1.358 in the full suite `5b040772fa3a56cc815c4abab086a703` and in the single-file attempt `a6d20e2309e24affa972e583dbae60da`. A passing single-file run on the same candidate, `339fe8025ff14ff1ae6d8d52f629be8d`, passed all three tests and timed the first case at 29.698 seconds. |
| Native layout change | The draft layout passed all three tests in the same isolated host file in attempt `1385850f0ce54b668b25df34e39d0c6b`. The first case took 6.564 seconds with the original 40-second limit. The focused core storage run `978a7b609c6043c08fc1e85ed02e6fad` passed all 18 tests and the generation check `a679fa83584d45568737afeb6d454a03` verified all 155 resources. |
| Real Claude Code task | One isolated task session passed on the follow-up candidate using Claude Code 2.1.358. This checks the selected single-task scenario. |

The two passing Native timings were collected under different loads and are diagnostic samples. The PR records the complete Windows validation for the final reviewed head.

The Windows regression for the frozen replay checks worker allocation for both path forms. Execution of the 161 historical fixtures remains on Linux with the original time limits. [Replay record](parallel-fixture-replay.md)

The plan on `7fac2351` passed installed ConPTY and the Windows package smoke check. The source suite reported Git identity, command and recovery timeouts under load and accepted an empty PTY fixture. Native storage passed and a drawing test reached its deadline. All three PTY diagnostic cases passed after the fix. File and recovery checks `f788923417fe491c8245487c87b4f505` and `8ecec132ac6e4c23bab7fea3035912d9` exercised junctions, invalid inputs, cache installation and the four previously timed-out recovery cases with the original deadlines.
