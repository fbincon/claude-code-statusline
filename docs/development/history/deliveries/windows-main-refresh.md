# Windows status line refresh during tasks

**English** | [简体中文](windows-main-refresh.zh-CN.md)

This 2026-12-27 feature delivery reduces the work needed to display the first Windows status line and refresh task clocks. It creates no version, tag, Release or npm publication.

## Changes

| Area | Result |
| --- | --- |
| [Frequent Windows callbacks](../../rendering.md#windows-main-refresh) | The main display can show a cold frame immediately and pick up Git and branch differences on a later callback. Short-lived workers collect Git and replay large transcripts. Standalone, event-only and slower renders keep direct collection. |
| [Task timing](../../timer.md#persistence-and-compatibility) | The clocks use one time sample per frame. While the shared usage lock is busy, the renderer reads attributable task records without reconciling stale lifecycle evidence. A brief `Active …` can appear while a recent transcript stop awaits native confirmation. |
| Startup and sources | The package bundles the main renderer at build time. Runtime callbacks and source reads avoid loading editor services. Project-bound sources still verify their own checkout. |

## Source identities

- The baseline was `121e87a0abf863003aebe6a220f160c8b8915acf`. Its Windows candidate SHA-256 was `75acba34b5c4a95165127b7a53dc0e3d82912414cdc6aa495fdd61acce85f494`.
- The measurements below used implementation `2ab4fe0096b8a57439205b5dbc259dce2a750f83`. Two independent Windows builds produced candidate SHA-256 `e7f9b372ecbebd6901f67bed33d867dd55292d5b84b895910890a20b2cfb437c`. The source archive SHA-256 was `2ba8b92f07f89fde6164efe58e7020487255253949e8875367ab7dc7218e9398`.
- [PR #349](https://github.com/fbincon/claude-code-statusline/pull/349) records the final reviewed head, candidate and CI results.

## Validation and limits

Windows 11 x64 ran Node 24.21.0 and Claude Code 2.1.358. The isolated 160 × 40 ConPTY sessions used a four-row Powerline layout, a one-second interval, hooks, all three Mods and a local streaming model fixture. The matched 28-second runs kept external command refresh off. CPU figures divide the whole Windows job's CPU time by elapsed time between samples. The job included the host, terminal harness and descendants and had a 3.5 logical CPU limit.

| Check | Actual result |
| --- | --- |
| Alternating direct renders | After one warm-up per candidate, 20 executions each displayed all four rows, Git and branch differences. Median command time fell from 1,117 to 302 ms and p95 from 1,189 to 330 ms. The measurement ends at command exit and excludes later worker activity. |
| First screen | The baseline prompt appeared at 2.543 s with no status line in 28 s. The updated prompt appeared at 2.430 s, the line at 2.969 s and Git and branch differences at 4.297 s. The display showed each total second from 0 to 16 and each active second from 1 to 15. |
| Whole session | Mean usage fell from 3.354 to 1.130 logical CPUs. The largest simultaneous sample of `taskkill.exe` processes fell from 27 to 0. Both runs finished with zero managed processes and a closed output pipe. |
| Installation and lock contention | An isolated installation with two delayed local command sources displayed the line at 2.990 s and both source values at 7.418 s. Holding the usage lock for 2.365 s did not interrupt the clocks. Total time covered 1–16 s and active time covered 0–15 s. |
| Large resume | For a 36,808,139-byte synthetic transcript, the first direct render returned in 335 ms with the clock visible and totals withheld. The next callback displayed the verified totals. The clock covered 0–12 s. |
| Tool activity | With eight file reads, all 39 instrumented renders produced output and exited successfully. Median time was 228 ms, p95 was 333 ms and the maximum was 443 ms. The active clock displayed 11 s twice and then 13 s. |
| Checks | The product impact plan, candidate verification (1,363 files), offline installation, targeted Git, source, usage and clock regressions and 50 documentation content and example tests passed. The PR tracks [cross-platform diagnostics](https://github.com/fbincon/claude-code-statusline/actions/runs/52102272813). |

A one-second interval requests updates. Host scheduling, cancellation, whole-second rounding and terminal redraws can still skip a visible second. These controlled samples measure a single machine. They do not establish fan speed, thermal behavior, physical terminal acceptance or live provider performance. Model charges were $0. The six existing [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) remain unverified. Earlier records and the Python archive were unchanged.
