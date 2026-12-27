# Reusing the Windows renderer

**English** | [简体中文](windows-renderer-reuse.zh-CN.md)

This 2026-12-27 feature delivery follows the [initial Windows refresh changes](windows-main-refresh.md). Stress testing found that rapid tool events could still interrupt short-lived commands. This delivery creates no version, tag, Release or npm publication.

## Changes

| Area | Result |
| --- | --- |
| [Main display](../../rendering.md#windows-main-refresh) | A frequent Windows callback can reuse loaded code through a local pipe. Each request supplies its own input. A busy renderer can fall back to the current payload and snapshots. The first invocation stays independent. |
| Worker lifetime | The connection is limited to one logon session, with process checks in both directions. A verified temporary copy keeps the loaded native binding outside npm. The owner waits for thread exit before removing the copy. |
| [Clock presentation](../../timer.md#persistence-and-compatibility) | At a one-second interval, a callback just past a second boundary can show the intervening second. This adjustment never advances a clock early or changes saved or final durations. |
| Collection cost | Each frame shares preferences and live observations. Small live histories skip per-file metadata checks. An empty command cache can avoid a checkout query. Installed clients and Runtime commands load separate bundles. |

## Source identities

- The starting point was `121e87a0abf863003aebe6a220f160c8b8915acf`. The initial implementation was `2ab4fe0096b8a57439205b5dbc259dce2a750f83`.
- The follow-up at `eae78f6c5aa6d62d288418f7b0cfd1181161533f` fixed an append race. Two scans could see different ends of a file and count post-snapshot usage twice. It also rechecked transcript evidence after registry verification.
- Renderer reuse was implemented at `ce9c7a2b698b82b1ad487cd1f74ccb62c97fcbc9`. The first round of two Windows attempts produced the same intermediate package SHA-256 `229832aff5b61c507b558f3c9d006833e27c2ce98e9884aedcfbe2f32cc8e1e3` and source archive SHA-256 `51296f5a02659feda8747efbea4ff355ecdb196be8423ab112583d1b363d77b4`. Both attempts lost the registry connection during the second round and did not complete verification. Neither intermediate package was used to update the installation.
- [PR #349](https://github.com/fbincon/claude-code-statusline/pull/349) records the final reviewed head, package comparison, subsequent build checks and CI.

## Validation and limits

Windows 11 x64 used Node 24.21.0, Claude Code 2.1.358 and isolated 160 × 40 ConPTY sessions. The four-row Powerline layout used all three Mods, hooks and a one-second interval. A loopback fixture supplied the stream. Delayed local commands substituted for external providers.

| Check | Actual result |
| --- | --- |
| Stress case before reuse | On `eae78f6c`, a 39-second run with eight tool calls had 28 observed render starts and only 14 completions. The display stalled after one second of task time. A separate run without timing instrumentation also stalled. |
| Append race | Input contained a cost snapshot of 100 and subsequent usage of 10. Another 5 arrived during a read. The main and agent tests now yielded 110, 115, 115. The earlier package yielded 115, 120, 120. |
| Staged Windows commands | In an 83-second run with the compiled commands for `ce9c7a2b`, the prompt appeared at 2.439 s, the status line at 2.989 s, Git at 4.420 s and source values at 7.398 and 72.386 s. A 2.391 s lock hold did not stop either clock. The display showed total seconds 0–69 and active seconds 1–68. |
| Resource samples | The same job averaged 0.843 logical CPUs over the measurement window. The additional long-lived Node process had a median private working set of about 56 MiB. Its lifetime includes idle time between tasks when Claude continues requesting frames. |
| Tool activity | The staged, instrumented repeat completed all 38 render invocations during eight file reads. Median time was 107 ms, p95 was 217 ms and the maximum was 362 ms. A second run without the probe also finished. Both had occasional skipped seconds. |
| Windows compatibility | Node 22.0.0 and 24.0.0 each passed 53 focused checks. Node 24.21.0 passed 176 focused checks with one platform skip. The selected content and example tests passed all 50 cases. |
| Replacement | A probe with the original installed DLL still mapped left a retired directory and blocked uninstall. With the isolated copy, two active sessions each completed 25 requests during replacement. The isolated installation and uninstall both finished without leftover packages or settings changes. |

The staged runs exercised compiled files before the final package checks. CPU covers the managed job, including Claude, its children and the measurement harness under a 3.5 logical CPU limit. These samples cannot establish fan speed, thermal behavior or a guaranteed frame rate. They do not cover physical keyboard or screen acceptance, or real service latency. Model charges were $0. The six existing [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) remain unverified. Earlier records and the Python archive were unchanged.
