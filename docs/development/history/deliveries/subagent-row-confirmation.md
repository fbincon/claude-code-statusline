# Stable subagent rows during session confirmation

**English** | [简体中文](subagent-row-confirmation.zh-CN.md)

This 2026-11-30 feature delivery addresses a session-confirmation race found during the post-merge terminal checks for issue #319. It delivers source at the existing product version, with no tag, Release, or npm publication. [Issue #319](https://github.com/fbincon/claude-code-statusline/issues/319)

## Changes

| Area | Result |
| --- | --- |
| Mod confirmation | A busy installation lock can delay an optional confirmation ticket while a validated Mod batch still supplies its custom and hidden row bodies. The batch rereads its route, session and configuration before answering without a ticket. |
| Route and ownership | Exclusive lock contention has a typed result on supported platforms. The batch still checks installation ownership, the current session, its reviewed inputs and the recovery journal. An owned legacy handoff still requires successful session confirmation. |

## Source identities

- Earlier work covered refresh and visible slots in [#321](https://github.com/fbincon/claude-code-statusline/pull/321) and [#322](https://github.com/fbincon/claude-code-statusline/pull/322), configuration and appearance in [#323](https://github.com/fbincon/claude-code-statusline/pull/323) and [#324](https://github.com/fbincon/claude-code-statusline/pull/324), and sources, performance and package recovery in [#325](https://github.com/fbincon/claude-code-statusline/pull/325) and [#326](https://github.com/fbincon/claude-code-statusline/pull/326). See the [original delivery](subagent-row-stability.md) for the earlier source identities and checks.
- #326 reviewed head `5305ea624a95a79ba90fd55c688a665e8e138ff6` and merge `3d5564efa3b61df3a177bf6507bdb6cb3613bb9c` share tree `c03f81ceef6f8ab12ee65afd7dd12e2c6471458f`. The reviewed engineering and hosted package SHA-256 values were `6e7a8f8f1f298be0a17b61669a183f76fab95c8c8d91168beac241f6152b6e5e` and `d7c92a34d83b8714484f929af619986ffc6bc8fb643e14432fa9ff5c340e8359`. Their source archive SHA-256 was `ea4440e6669efd498bd1a7dfac2fb4a38cab24a2169e55bde7b8cd9e7934aa1e`. [PR #326](https://github.com/fbincon/claude-code-statusline/pull/326) · [GitHub main merge](https://github.com/fbincon/claude-code-statusline/commit/3d5564efa3b61df3a177bf6507bdb6cb3613bb9c)
- The baseline for this follow-up is that merge. Its two independent engineering builds produced SHA-256 `12b84335746728c15881a6cbe94d70cd7d281159d3b3b691fcaa00cba04086dd`. Its source archive SHA-256 was `5a6f85069b04f358be878311e1f0e7bce05394af65a120598a0a34c9b84ccaa8`. The implementation commit is `2cafbb150f8bc076b3d2ac76cbf9f96e260fbcda`. The issue #319 follow-up PR records its final reviewed head, installed package, merged source and Gitee readback.

## Validation and limits

| Check | Actual result |
| --- | --- |
| #326 main package and integration | Diff and build passed, and the reviewed and rebuilt engineering packages each passed seven integration smoke stages. Both automatic main CodeQL jobs passed. [CodeQL](https://github.com/fbincon/claude-code-statusline/actions/runs/46281521357) |
| #326 main terminal failure on 2.1.332 | The first limit-one slow refresh run showed one custom row, then five native rows 288 ms later. Six quiescent screens showed all five native rows through 5.281 seconds after the first custom drawing. One custom row returned at 5.702 seconds. Independent tmux replay matched all nine sampled boundaries. The natural, slow and mid-batch token cases passed, as did a repeat of the limit-one case. The original failure remains evidence of an intermittent problem. Its ANSI SHA-256 is `5c833a58f94984acf683a398b07ac05507cd7aacecf01af0f5f9d6d2576bd55c`. The separate 2.1.324 callback-gap check showed two built-in rows. |
| Installed lock overlap | A separate process held the installation lock while the main package rendered an unchanged, authorized layout. The first batch supplied one custom body and one hide response. The overlapping batch returned protocol `pass`, then session confirmation restored Mod replies after release. The installed failure log SHA-256 is `dfd7904de8802b95a88c64105ba3b6e24613868029223d49d3407af10acac097`. The targeted tests force lock ownership in a separate process and check both a first and an existing ticket in Mod and standby. They also check that a changed route or reviewed input still returns `pass`. |
| Follow-up candidate | All 42 targeted CLI and platform tests passed at the implementation commit. Five lock regressions failed before the fix. The late-disable regression still failed on intermediate commit `a048f818` and passed after the no-ticket route and input recheck was applied on both lock paths. See the follow-up PR for the exact reviewed and merged package receipts. |

The first installed configuration and migration matrix on `95e74952cc4eed682e3f6cb18383b0b0238c03de` (engineering SHA-256 `eb1728661360520c40e2a2585b2945e83ff2cd31390773234ea63ed2e05dd554`) passed 31/32. The failed CLI setup check captured two cyan `General Purpose` names and a verified Mod session. The host moved its cursor over one inter-word blank and the check discarded that default-color cell. The corrected detector found two custom rows at all three checkpoints where the original counted zero, one and one. Independent tmux replay agreed, with native, mixed and third-party rows distinguished correctly. The same package passed the selected case on retry with the original check. The acceptance-only correction `459d226bb31179d81d91483a73698f3d70a36e6a` passed five focused source tests. Original report SHA-256 `eb3282a6953c2bd57121df51f2c0c941479d9b8f869641e47f7005206f3c62c6`.

### Earlier paid terminal sessions

Both 2.1.332 sessions used five real background workers and observed 25 seconds across five production refreshes after the complete custom drawing. Warm reversions, mixed screens, and missing active rows were zero.

| Reviewed engineering source | Terminal and usage |
| --- | --- |
| `0ce38e6da78f1fd819fb9666264f5790fb21f767`, package `0afa3a1815a8867eb6018c7544561b461878f8348d0601096ebc523eb37be256` | 49 replayed ANSI checkpoints. Of 29 attempts, 28 recorded complete usage at an estimated USD 0.0285645. One connection reset retained USD 0.50. Total conservative exposure was USD 0.5285645. |
| `5305ea624a95a79ba90fd55c688a665e8e138ff6`, reviewed package above | 41 tmux screen changes and 45 ANSI checkpoints. The original liveness predicate failed when the model omitted the optional `run_in_background` field. An independent audit matched five official asynchronous launches to five distinct workers whose earliest completion occurred at 54.326 seconds, beyond the required 30.765 seconds. All 30 attempts recorded complete usage at an estimated USD 0.0337482. |

The two sessions logged 59 attempts and 58 complete usage records. The conservative total was USD 0.5623127, including the reset reserve, against the same agent's USD 10 budget. Provider invoices remain unverified. The two paid results apply to the engineering packages listed above. [Detailed paid evidence and paired benchmarks](https://github.com/fbincon/claude-code-statusline/pull/326)

### Earlier hosted diagnostics

Run #28 passed on reviewed commit `0ce38e6da78f1fd819fb9666264f5790fb21f767`. The user cancelled #29 to free CI capacity. Its 80 jobs ended with 21 successful, 12 failed, 38 cancelled and nine skipped. The failures comprised six package-recovery handoff fixtures reporting `Error: journal`, five strict Native-capacity checks on 2.1.326 or 2.1.332, and one stale historical Windows selected-source checksum. The 2.1.332 TS5097 capacity fixture is deferred. The corrected macOS recovery checks are recorded in #326. [Run #28](https://github.com/fbincon/claude-code-statusline/actions/runs/46274933992) · [Run #29](https://github.com/fbincon/claude-code-statusline/actions/runs/46274941123) · [Run #31](https://github.com/fbincon/claude-code-statusline/actions/runs/46279462509)

The Windows 2025 / 2.1.289 job passed ten Native stability repetitions with a median of 2,011.55 ms against a 20-second deadline. Its selected-source hash `8d6b212f0f32117b12ed6809ab750bcb4240a439c52677bb9e2367173073c591` already matched the pre-task source. The stale pin `cfb8a91b5879a251db987a166b9fc7040de8b25f92e7904ce2697b0a13e44e77` blocked publication of the receipt. [Historical Windows job](https://github.com/fbincon/claude-code-statusline/actions/runs/46274941123/job/141385365979)

The six previously accepted validation gaps remain open. Raw terminal and private session artifacts are retained locally. [Issue #96](https://github.com/fbincon/claude-code-statusline/issues/96)
