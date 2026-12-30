# Windows parallel validation

**English** | [简体中文](windows-validation-paths.zh-CN.md)

This 2026-12-31 tooling delivery aligns Windows validation paths with the Git file inventory and isolates the settings of concurrently running test files. No product version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| Full source tests | The source test entry point uses slash-separated paths relative to the repository for selection, execution order and reports. The installed-package test keeps its separately supervised entry point. [Source test entry point](../../../../tools/typescript/test.mjs) |
| Scoped maintenance | The local worker grant uses the same file list as the impact plan. Per-file receipts use matching paths. [Scoped check runner](../../../../tools/checks/impact-runner.ts) |
| Nested workers | The dispatcher recognizes the frozen replay fixture with either path separator and charges its workers against the shared grant. The regression covers both separators and exercises a live grant through the source test entry point. [Worker regression](../../../../tools/checks/test/parallel-source-tests.test.ts) |
| Private worker settings | Windows workers use their own home, AppData and npm configuration paths. They inherit the executable search path and receive one spelling of each overridden environment variable. [Worker environment](../../../../tools/checks/test-workers.ts) |

## Source identities

- Baseline `b42ad7de6b41c57badbcb5c3d47d64a7f7903936`.
- Path normalization `01cb6fa1f2b59ef44d702f8e31d03ec6ce61325a` and Windows worker isolation `fd8e51d7ecd2480d3ecbd792a7ca7da68483092c`. The PR records the final reviewed head.

## Validation and limits

These initial runs used Windows and Node 24.21.0 with npm 11.19.0 on `fd8e51d7ecd2480d3ecbd792a7ca7da68483092c`.

| Check | Actual result |
| --- | --- |
| `product-small` | Windows attempt `0a401462d6be551b8f7ff5d007e73013` passed 456 tests across 34 files. |
| `docs-check` | Windows attempt `6b692e2a4a0759b0aea291ffe8b2049a` passed the documentation and whitespace checks and all 69 source-backed content and example tests. |
| `candidate-build` | Windows attempt `9fd3129962d8576e8eafbb30d777b81f` verified two byte-identical builds with 196.044 seconds of overlap. Candidate SHA-256 `0329be8b5c54e9b84c39f16a20f4d028650654d34d4f2fb49e8812c480dbb82b`. |

The initial `full-product` attempt `2ba1d884d9a7555391c4675eaa6560c9` was still running when this entry was written, with automatic refresh tests reporting failures. The PR records the subsequent full-suite results for the reviewed head.

The Windows regression for the frozen replay checks worker allocation for both path forms. Execution of the 161 historical fixtures remains on Linux with the original time limits. [Replay record](parallel-fixture-replay.md)
