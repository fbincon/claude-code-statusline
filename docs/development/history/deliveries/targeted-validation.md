# Local validation and targeted CI diagnostics

**English** | [简体中文](targeted-validation.zh-CN.md)

This 2026-12-30 tooling delivery simplifies verification for ordinary PRs. The product version and release policy stay unchanged. No version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| [Ordinary merges](../../impact-checks.md) | The local view lists applicable task IDs, prerequisites and remaining platforms. Package-sensitive maintenance reuses the verified comparison package. A local product supplement identifies its selected and omitted checks. Documentation and asset checks share one gallery scan. |
| [Manual diagnostics](../../ci-maintenance.md#development-and-execution-routes) | Exact IDs select up to three verification jobs. Empty selections launch no verification. The default broad dispatch and the fixed tiered preset were retired. Package inputs and history depth follow the target, and diagnostic reports cannot promote a release. |
| [Job observation](../../../../tools/checks/ci-watch.ts) | Reports separate executed, skipped and retained jobs from cancellations before runner assignment. They preserve the original attempt and report costs by platform. |

## Source identities

- The baseline was `471b1f016ec173b1e370af874e530ba31f7b56bf`.
- The [hosted diagnostic](https://github.com/fbincon/claude-code-statusline/actions/runs/52589692421) used `4ba581b8c58e77150ed049b14625360088bafa9c`. Two independent local builds agreed. The [shared package](https://github.com/fbincon/claude-code-statusline/actions/runs/52589692421/job/162727680817) matched the local tarball byte for byte. The unpublished 3.18.0 tarball SHA-256 was `e5909bd429aafac0dd5f0326342df310ea1f921ae34a1b3dc576da83f5eff6d5` and the source SHA-256 was `f428afb0113c1fec21d912a7cc8f5058003f48d23fd06c3b63d32750b57944af`.
- CodeQL flagged two uses of a performance baseline checked out through a step output. Commit `a61ab2ee` fixed the checkout to the literal reviewed commit. The [new scan](https://github.com/fbincon/claude-code-statusline/actions/runs/52590866554) passed. Commit `c1fe6f8b` added the local task view and checks for unresolved package comparisons. [PR #356](https://github.com/fbincon/claude-code-statusline/pull/356) records the final reviewed head and its checks.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Hosted selection | One preparation job and two selected jobs passed in 19m14s. Three unrelated jobs were skipped. We verified the ZIP digests for shared input `18173723518`, Windows `18173454104` and macOS `18174691428`. Both diagnostic reports refer to that input and have `promotable: false`. The first package download ended early. Fetching the same artifact again succeeded. |
| [macOS 15 ARM64](https://github.com/fbincon/claude-code-statusline/actions/runs/52589692421/job/162729253024) | Node 22.x resolved to 22.24.0. The offline npx entry and all seven package smoke checks passed. |
| [Windows 2025 x64](https://github.com/fbincon/claude-code-statusline/actions/runs/52589692421/job/162729252976) | Claude Code 2.1.332 passed the Native (536), Runtime (20) and Agent Rows (25) tests, exact type checks and seven installed integration checkpoints. |
| Linux | The same candidate passed all three Mod suites on Claude Code 2.1.332, the 313 Native capacity cases, installed integration and the short real npm history with 3.8.0. |
| Performance input | On Linux, the two independent builds of the [fixed baseline](https://github.com/fbincon/claude-code-statusline/commit/09ceaca6cb2c530f6f6e58e90ef3b4f68ae0000d) matched. Its package SHA-256 was `41c28b40f77feaf1a44fe52e49a76cd5b8448234fb2e4434d53502ecc612695d`. The event-only callback comparison with `4ba581b8` passed in both orders. This sample did not measure the periodic refresh modes. |
| Comparison reuse | An isolated checkout with a metadata-only change compared the actual packages. The Linux task passed Actions, build and installation checks without `--artifact`. Its package digest matched the compared head. Passing the baseline tarball instead was rejected. |
| Attempt accounting | Replaying [the two attempts](https://github.com/fbincon/claude-code-statusline/actions/runs/52501006993) counted 54 actual executions, one retained job and 18 cancellations before assignment. The 59,870 seconds of cancelled queue time did not inflate the 98,163 seconds of runner execution. |
| Local task view | On `c1fe6f8b`, `ci:plan --local` classified all 40 changed paths and selected a Linux maintenance task. The saved plan retained the other systems. `ci:watch` confirmed 152 seconds of Linux execution, 94 on macOS and 995 on Windows in the hosted diagnostic. |
| Local regressions | The targeted suite passed 150 checks during development. Real PTY, process, file and Agent Rows source probes passed on Linux with platform-specific skips. The subsequent 50 tests covered the local view, supplements, workflow wiring and package checks. The workflow passed `actionlint` after replacing a YAML condition alias with an explicit dependency. |

These measurements describe the cited inputs. The other platform and version combinations were not exercised as a complete matrix. No paid model calls were made. [Issue #96](../../testing.md#known-validation-gaps) retains six unverified physical checks. Frozen records and the Python archive remain unchanged.
