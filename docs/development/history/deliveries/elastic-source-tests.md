# Dynamic source tests and concurrent candidate builds

**English** | [简体中文](elastic-source-tests.zh-CN.md)

This 2026-12-31 tooling delivery lets the local scheduler distribute source tests while two independent builds verify the candidate. Product commands and saved settings are unchanged. No product version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| [Source tests](../../../../tools/typescript/parallel-source-tests.mjs) | A live worker grant selects one file pool. Each file gets a separate process, home, configuration and scratch directory. The runner accounts for nested fixture workers, keeps the original timeouts and reports the file inventory, timing and worker counts. |
| [Supervised acceptance](../../testing.md) | Diagnostic and physical checks keep their own two-group reports. Each supervisor clears any inherited live grant. |
| [Candidate builds](../../../../tools/build/candidate.ts) | Both cold builds run concurrently in separate source, cache and output directories. The builder waits for both rounds, compares the package bytes and records their timing in the build report. |
| [Local maintenance checks](../../impact-checks.md) | The scheduler can build the base and head packages at the same time and run scoped files with separate supervisors. Hosted jobs keep their existing order. |

## Source identities

- Baseline before this task was `b8a98f945ca8abe42456c941224ab3b451176896`.
- The implementation and process-output correction were `b68dcb6f2a8c4f859d585ee99a7931c9595bb7c7` and `1231219eff2b92c53872fb26795547e2d76bf3c0`. The PR records the final reviewed head and candidate identity.
- The first full plan used commit `f1c09c4068290cf2b9993f7410e0d5d0c9ef117d` and candidate SHA-256 `810505f3464faae954b9c55279c865c7545134bdca8342be615d386cdb466d6a`.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Isolated Linux builds and focused checks | Node 24.21.0 and npm 11.19.0. Attempt `736aa13b2a7a418d9aed49632ff90072` passed 79 diagnostic, physical producer and documentation checks. The documentation check found no link errors. |
| Draft full-suite runs | The first draft overrode the runtime paths used by Git cache fixtures. Those checks passed after restoring configuration-relative paths. The second draft still exposed subprocess logging and worker test failures under the Python-free process guard. |
| Focused recheck with the guard | Attempt `c83fc5a66fd9411db1c423313344d2d3` passed all four source-tree and live grant tests, including sibling cleanup after a failed build and worker changes during execution. |
| First complete plan | Linux plan `6674bd1c982d4cc28cb2afba3fa1bc82` passed all 12 jobs in 458.93 seconds. The product suite passed 3,073 tests with 23 skips. All 536 Native tests passed. Maintenance alone occupied the last 181 seconds, prompting the additional local concurrency changes. |

The PR records the final Linux checks after the maintenance changes. No additional physical, Windows or macOS acceptance is claimed. Earlier delivery records remain frozen.
