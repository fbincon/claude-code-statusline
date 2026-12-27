# Periodic status line performance

**English** | [简体中文](periodic-statusline.zh-CN.md)

This 2026-12-28 feature delivery follows [Windows renderer reuse](windows-renderer-reuse.md). It reduces repeated work while preserving the configured layout and interval. This delivery creates no version, tag, Release or npm publication.

## Changes

| Area | Result |
| --- | --- |
| [Main line](../../rendering.md#windows-main-refresh) | Frequent callbacks on Windows, Linux and macOS can return while Git and large transcript scans continue. The verified Windows x64 renderer can reuse a separate Git thread. It releases that thread after idle even if other items keep rendering. |
| Git | A branch-only layout usually needs a single read. Full status retains its filter and submodule policy. A change to the checkout during collection can trigger one repeat under the same lock. A moving checkout can keep the preceding sample only until its original expiry. |
| [Usage and clocks](../../timer.md#persistence-and-compatibility) | A bounded view of committed usage can serve an unchanged frame without opening the shared ledger. An append publishes a new view before releasing the lock. Both clocks use the same history and time sample for the frame. |
| [Sources](../../../EXTENSIONS.md#shared-leases-and-failure-handling) | Heartbeats check the fields a source needs and rotate project queries. An expendable index reduces repeated reads of terminal job history. Running jobs and selected results are read from their records. An ordinary directory can still be verified on a Node-only installation. |
| Command execution | A session-input JSON command can wait one reviewed interval after its first normal exit with missing data. On Windows, source commands enter the cleanup job when created and inherit only three standard handles. |
| [Verification](../../testing.md#render-performance) | Installed callback comparisons run in both orders on each native runner. Two change timings distinguish the wait for the next callback from the time spent rendering. Candidate builds isolate each npm cache even with mixed-case Windows environment keys. |

## Source identities

- The baseline was `09ceaca6cb2c530f6f6e58e90ef3b4f68ae0000d`, with Windows engineering package SHA-256 `3c2fc5bb8cb2c5855b99733f3c1d01cf30a82d35ad30d3682ef31c0d29e02e36`.
- The measured implementation was `3764d78394e5e9ac2b8f2f8d4357407a90099c47`. Two clean Windows builds used distinct empty npm caches and produced identical candidate bytes. Package SHA-256 was `972811c0b4a876f3ea488b87ae844e0d1ae661fa87799a2b6801009707159c03`. Source archive SHA-256 was `cdc86172d70d8febe6d2cb4a9bc77b8faf104317b6555691c097212807f007a4`.
- The source scheduling and Windows startup fixes were built at `d63f6157ae4a482e551a769f85034c500eeaf168`. Windows package SHA-256 was `6704f48a0b140910312b090ab7801628376614d965f1d05646253f6ccaac798f` and source archive SHA-256 was `b4d13870235ba2e70db298f02b6da257c05e5641114a8497cc4160f34cb5c1f1`. The package comparison against the measured build found four executable differences, limited to source scheduling, its bundled entry and the two Windows source process modules.
- [PR #350](https://github.com/fbincon/claude-code-statusline/pull/350) records the final reviewed head, its package checks and integration. The local engineering package and the public-format CI artifacts have separate identities.

## Validation and limits

Windows 11 x64 measurements used Node 24.21.0 and Claude Code 2.1.358. The command test and the terminal test have different scopes.

| Check | Actual result |
| --- | --- |
| Reproducibility | Both baseline and candidate builds used two separate caches. All four installations fetched the locked dependencies with scripts disabled. The package comparison identified 49 changed executable members. |
| One-second command, four Powerline rows and 25 enabled items | Three interleaved pairs in the same cloned repository, with two initial callbacks excluded per block. Across 180 measured frames per package, p50 fell from 212 to 161 ms and p95 from 240 to 176 ms. Both packages showed all four rows, model, branch, diff and two synthetic source values in every measured frame. |
| Resources in that command test | Mean Windows job CPU per second fell from 387 to 272 ms. New process starts fell from 2,025 to 1,215. At the ends of intervals with one Node process left, median private commit rose from 63 to 88 MiB. |
| Transcript contention | One, two and four simultaneous sessions in one repository, plus four independent repositories, completed large replays and main or subagent appends. The checks verified counts, continued visibility after publication and process exit. |
| Branch switching | An earlier collector returned transient worktree counts in three of 34 timed switches. Repeated checks after the fix observed no such mixed counts. A moving filesystem is still not an atomic Git snapshot. |
| Terminal clocks | A real host in ConPTY used synthetic loopback responses. In a 67-second stream, both running clocks had 1.034 s p95 intervals between visible changes. In a 15-second stream both had 1.050 s. Eight consecutive tool reads produced 1.354 s for total time and 1.174 s for active time. No missing seconds or backward steps were observed in these three runs. |
| Idle cost | Three paired 60-second ConPTY runs per configuration, using the final 50 seconds. With the same Mods, hooks and automatic sources, subtracting the no-main-line process group from the enabled group gave 0.367 → 0.249 logical cores on average. The three reductions were 30.7%, 30.8% and 34.5%. |
| Callback schedule | In a separate instrumented host run, quiet-period median intervals were 1.004, 1.998, 2.994 and 4.982 s. A project command without an interval inherited the user's one-second setting. An explicit three-second project setting produced 3.001 s. No periodic callbacks were seen in the short quiet window for event-only or 60-second settings. |
| Source history | With 512 previous jobs, nine steady heartbeats without tracing had a median of 1,286 → 385 ms. Separate traces recorded 1,024 → 2 job file opens. Metadata checks still grew with the number of files. A due heartbeat scheduled both commands in 740 ms, down from 2,141 ms. |
| Combined load | For an 86-second replay with a 35.8 MB transcript and 512 prior jobs, both programs displayed the same updated value. Three of 18 original heartbeat commands exceeded two seconds when allowed to finish for measurement. The candidate had none. The new value became visible about three seconds later on the candidate in this sample. |
| Additional command checks | The 40 automatic refresh cases passed on Windows. The [Windows process tests](../../../../packages/platform/test/windows-source-target.test.ts) verified job membership before resume, selective pipe inheritance and termination of both command generations on cancellation. |
| Start and stop race | Two [Windows ARM jobs](https://github.com/fbincon/claude-code-statusline/actions/runs/52168334271) exceeded their serial phase. A [separate per-file run](https://github.com/fbincon/claude-code-statusline/actions/runs/52174541922/job/161337291382) stopped after all ten source deadline assertions. A controlled startup interruption on Windows x64 reproduced a suspended target and a client blocked on pipe shutdown with the old implementation. With the fix, both Node 22.24.0 and 24.21.0 had zero remaining fixture processes 1.2 seconds after the timeout result. The hosted logs alone do not establish the precise interruption point. |
| Offline replacement | During upgrade and rollback in an isolated installation, the old listener rejected requests after the command file changed, even while its native copy was present. Settings were unchanged and both staging directories disappeared. |
| Development checks | `npm run generate:check`, `npm run docs:check` and the Linux `npm run check` passed on the measured implementation. The later fixes passed paired independent candidate builds and package comparison. [PR #350](https://github.com/fbincon/claude-code-statusline/pull/350) records checks and any retries for the final head. |

The two short tool traces on the measured candidate recorded 41 and 43 callbacks with output and successful exit. Gaps of 1.331 and 1.303 seconds already separated adjacent callback starts. Neither run met the 1.1-second target for all running clocks. A prior development build also had a slower 326 ms p95 in one pooled command comparison. Timing is sensitive to host activity.

Model charges for these loopback measurements were $0. The six existing [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) remain unverified. Earlier delivery records and the Python archive were unchanged.

## Command latency and field freshness

The [native comparison](https://github.com/fbincon/claude-code-statusline/actions/runs/52168346827) used a smaller four-row fixture with 512 tracked files and 6,000 initial assistant records. The table covers the one-second schedule. Each side had two fresh starts and 32 subsequent callbacks after excluding the first call of each phase. Latencies are in milliseconds. Cold columns show the median of the two starts. All values compare baseline → candidate.

| Runner | First command | First current Git | Warm command p95 | Git starts in 18 traced callbacks |
| --- | ---: | ---: | ---: | ---: |
| Windows x64 | 196 → 202 | 1,128 → 1,114 | 120 → 112 | 34 → 28 |
| Linux x64 | 282 → 111 | 282 → 1,094 | 142 → 107 | 112 → 24 |
| macOS arm64 | 684 → 110 | 684 → 1,090 | 350 → 144 | 112 → 24 |

On Windows, a three-second interval gave a warm command p95 of 122 ms compared with 780 ms. One of the 12 warm callbacks still lacked the long-history token count. On all three systems, Git could take a second callback to show a change made midway through the quiet interval. At one second, the Windows wait dropped from 4.49 to 1.49 seconds. At five seconds, the candidate took 7.48–7.61 seconds across the three systems. Event-only calls returned complete results directly.

The resource trace counted Node CPU separately from Git starts. Windows and Linux used less Node CPU. On the Mac the measured Node total rose from 2.48 to 2.70 CPU seconds. These traces cannot establish whole-host CPU savings on Linux or macOS. The runner and local tests used different fixtures. Neither establishes physical terminal, fan, temperature or battery performance.

## Additional review and verification

The implementation at `2563e84a8a6fcc9aebec8d48211192eb2ee70753` followed the original measurements. Two independent Windows builds produced candidate SHA-256 `ec8f37f97b23038003f3fcf61fb64494b66c527c797d62b77757a3212dee7ef6` and source archive SHA-256 `4899ed17264fdd3894f19c6bde22e3d9808658018c1410c7441ec775ac403dc6`. Four changes matter when interpreting the measurements.

- Automatic refresh associates the worker with its schedule before launch. It can resume a partial scan for short histories. Malformed historical records are skipped after a complete read. An I/O refusal still prevents dispatch.
- Windows Git queries and cache identities preserve mixed-case runtime overrides. A branch-only diagnosis prefers the matching evidence over a newer error from a full worktree query.
- Local commands without prompt IDs can retain committed usage. The registry cache rechecks misses, idle matches and entries with uncertain file identity.
- A running clock with only a transcript start timestamp can use the same display correction after the current samples agree in both clock domains. This leaves accounting and the active clock's wait rules unchanged.

The [Windows diagnostic](https://github.com/fbincon/claude-code-statusline/actions/runs/52177741725) passed all five configurations after the process cleanup fix. The later source, Git, registry, timing and diagnosis batches passed 208 checks with one platform-specific skip.

A [fresh native comparison](https://github.com/fbincon/claude-code-statusline/actions/runs/52182135146) repeated the smaller one-second fixture. Warm command p95 was 126 → 116 ms on Windows, 139 → 105 ms on Linux and 339 → 197 ms on macOS arm64. On Linux and macOS, the first valid Git and usage values arrived later, at about 1.1 seconds. In a five-second macOS session, warm p95 was nearly unchanged at 380 → 377 ms.

The full Windows layout again produced 180 complete measured frames per side. Command p50 was 214 → 159 ms and p95 was 240 → 170 ms. Mean process group CPU fell from 387 to 263 ms per second. The median single-Node private commit was 63 → 88 MiB.

The additional idle CPU measured with Claude Code also decreased, from 0.357 to 0.266 logical cores. Reductions were 21.8%, 27.2% and 28.0% over three pairs. The 25.6% aggregate reduction falls short of the 30% goal. All twelve enabled and disabled sessions exited normally. Use this later result when estimating current idle cost.

An earlier stress sample of 48 consecutive tool reads showed seven skipped total seconds and two skipped active seconds. On repeating the comparison in reverse order neither clock skipped. The first trace grouped commands by PID, which can undercount invocations when Windows reuses a PID. Later traces used separate startup times and compared the digits in stdout with the terminal.

| 48 tool reads, one-second setting | Total clock p95 | Active clock p95 | Skipped seconds, total / active |
| --- | ---: | ---: | --- |
| Original input timing | 1.375 → 1.292 s | 1.278 → 1.550 s | 0 / 0 → 0 / 2 |
| Input 400 ms later, opposite package order | 1.190 → 1.192 s | 1.470 → 1.417 s | 0 / 1 → 0 / 0 |

The two missing active seconds in the candidate were already absent in the command output. No backward step or wrong terminal task state was observed. The 1.1-second display target remains unmet during these tool bursts. Keep the final duration and the intermediate display intervals separate.
