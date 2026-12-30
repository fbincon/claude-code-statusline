# Parallel workers for source tests

**English** | [简体中文](source-test-workers.zh-CN.md)

This 2026-12-31 tooling delivery lets the source test runner use the available CPU parallelism for independent files. No product version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| Independent files | `STATUSLINE_TEST_WORKERS` accepts a whole number from one up to the CPU parallelism reported by Node. The default is two, which also works when Node has one available CPU. [Source runner](../../../../tools/typescript/test.mjs) |
| Serial files and coverage | Timing-sensitive and other serial files run one at a time. The source receipt still requires both groups to complete successfully. [Test grouping](../../../../tools/checks/test-responsibilities.ts) |

## Source identities

- Baseline `68751e836c55fad633f9f11cc5fa7c5dd604af2e`.
- Implementation and initial validation source `c0b1fa99489d5bb038c81b8ba709e6ddf1fbe94e`. Local scheduler attempt `00a820afe0a049cf809797ceb978461d`.

## Validation and limits

| Check | Actual result |
| --- | --- |
| `npm run build` | Passed on Linux x64 with Node 24.21.0 and npm 11.19.0. |
| `node --test dist/typescript/tools/checks/test/test-responsibilities.test.js` | Both tests passed. They cover worker counts above two, invalid values, compatibility on one CPU and the serial grouping rules. |
| `npm run docs:check` | Passed with zero errors. |
| `npm run ci:plan` with the baseline and implementation commits | Classified all five paths and selected package comparison. |

These initial checks cover the source runner and development documentation. Package comparison, full-suite concurrency and installed-host results require their own evidence.
