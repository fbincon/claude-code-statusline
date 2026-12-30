# Parallel replay of frozen migration fixtures

**English** | [简体中文](parallel-fixture-replay.zh-CN.md)

This 2026-12-31 tooling delivery parallelizes the TS-03 replay of frozen migration fixtures. No product version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| Replay execution | The capture driver uses the `STATUSLINE_TEST_WORKERS` grant to run independent fixtures concurrently. Each fixture has a separate process and workspace. The replay runs all 161 fixtures and applies the original 30-second limit per process and 60-second limit for the complete capture. [Capture driver](../../../../tools/migration/ts-03/capture.ts) |
| Results and failures | The driver assembles results in the frozen corpus order and retains the baseline comparison and its three approved wording differences. An unsuccessful worker stops new launches and the driver waits for active children before returning failure. [Replay regression](../../../../tools/migration/ts-03/test/replay.test.ts) |

## Source identities

- Baseline `09f3e0889c7f81e8d828d7fbfe40cb2564919cf1`.
- Implementation `3a36407d6392de2f1df64d26bfee303f9e587560`.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Baseline `npm run check` | The serial replay exceeded its 60-second limit in local product attempt `ebef783d7c035e5f8d655dd4be797923`, which overlapped Native validation. |
| Build and targeted replay | Linux x64 attempt `a3492ac93d454c5fae0eb661aed59c59` passed the build and both replay tests. With six workers, the replay completed all 161 fixtures and passed comparison in 10.257 seconds. |

The measured replay duration applies to the targeted Linux attempt. Full-suite, installation and host validation have separate receipts.
