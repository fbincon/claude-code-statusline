# Repeated key input in the Native editor

**English** | [简体中文](native-navigation.zh-CN.md)

- **Status** — Completed for [PR #340](https://github.com/fbincon/claude-code-statusline/pull/340). These are development builds of the in-session editor.
- **Baseline source** — The starting `main` commit and the implementation commit below each produced a package twice, with identical bytes within each pair.
- **Artifact identity** — Linux x64, Node.js 24.21.0, npm 11.19.0. The principal Claude Code 2.1.353 binary had SHA-256 `6c8bbf41f69362e84ab62bfc261cd6d191de8c8c004fe4c4a93774e4c08df399`.
- **Method** — Compare the input sequence with the selected row in terminal output after startup and the first sample. The [installed command benchmark](perf-01.md) covers a separate workload.
- **Results** — The timing tables below use milliseconds. The local reports under `dist/validation/pr-340/native-navigation/` include `comparison.json` with key writes and observed selections.
- **Limits** — PTY reads approximate terminal update times. Keyboard hardware, compositor latency, display refresh, human reaction time and other operating systems are outside this measurement.

| Identity | Before | After |
| --- | --- | --- |
| Source commit | `97476c06aaf87ebc66ede51aa7af65d439fc6c6f` | `c364faa141fb5eebe444eb9bcf7a1dee97e6b882` |
| Git tree | `71793f2140f571867c7b66c5fc796a04fdcb3b68` | `3123927b2b105870ed4c1985ceed3443433f982a` |
| Package SHA-256 | `11beadc940ce93aec32703fab384e4e656aa32f1256bdf85cd83c3563c269762` | `a719b11aa636b52ecfe53dd388157837ba2ecd5f4fbc30bba79a29827e9dff22` |
| Source archive SHA-256 | `6f721869ed22592c4c30848a429a4363706dc801c0e1261e882e23a029c2a7e0` | `d4facfe8aef698edf7dc948e2a507b75eb0b0b28ebca190b4c0e1a1de6a2c8ec` |

## Time from the last key to the final selection

The baseline predates the numbered fixture. The same independent driver opened each installed package in an isolated Claude Code session with host debug logging off. The 200×50 terminal showed 20 of 33 rows in a Simplified Chinese main list with 30 enabled items. The driver sent the keys on a fixed schedule, collected bytes at approximately 1 ms intervals and decoded the screen after each run. Each trial started with a known selection. A change counted when terminal output identified a different selected row. The 26-key up runs began at row 28. Other sequences began at row 1. Reversed input was applied one step at a time with bounds at the first and last rows.

The first two rows and the four long sequences report the median of three runs each. For the last two repetitions of the long sequences, the two builds ran in opposite orders. Other rows are individual measurements. A single write contains all the indicated escape sequences. All times start at the last write. A fast input stream can advance several positions between paints.

| Sequence | Interval | Target row | Before | After |
| --- | ---: | ---: | ---: | ---: |
| 27 down | 33 ms | 28 | 714.4 | 34.9 |
| 26 up | 33 ms | 2 | 703.3 | 37.9 |
| 27 down | 16 ms | 28 | 557.5 | 41.3 |
| 26 up | 16 ms | 2 | 562.7 | 29.9 |
| 26 down, 22 up | 16 ms | 5 | 849.0 | 22.2 |
| 13 down/up pairs, 2 down | 33 ms | 3 | 741.4 | 48.9 |
| 27 down | One write | 28 | 181.3 | 86.8 |
| 26 up | One write | 2 | 180.4 | 97.2 |
| 90 down, 8 up | 33 ms | 25 | 2172.2 | 33.4 |
| 90 up at the top, 5 down | 33 ms | 6 | 2335.2 | 50.2 |
| 22 down, 20 up, 22 down, 14 up | 33 ms | 11 | 1908.5 | 46.1 |
| 128 down, 10 up | 16 ms | 23 | 2297.8 | 39.2 |

At the last write of each 33 ms down run, the target was row 28. The original version showed row 14 and the new version showed row 26. In the up runs the target was row 2. The screen showed row 15 before and row 4 after the change. At 16 ms, the new build showed 14 distinct changes for 27 down presses and 12 for 26 up presses. All runs finished on the intended row. A separate action check confirmed that Enter after 17 down presses toggled row 18.

Single-key measurements used a separate debug session with 150 ms between writes. Each of the 53 presses produced an individually observable move on both versions. Median latency fell from 79.1 to 50.4 ms. The 95th percentile fell from 88.0 to 55.1 ms. These values use the nearest rank. Debug timings are kept separate because logging can change scheduling.

The debug log also counted completed hooks in the six 33 ms down and up runs. The original version logged 227 `ui.message` and 134 `ui.render` completions. The new version logged 158 `ui.message` completions and no `ui.render` completions during those runs. The mounted Client could show the new selection from the reply. These counters measure hook activity. Screen refreshes require separate observation.

## Other host versions

The same 33-item experiment with logging off on two other Linux hosts gave the following results. Each 33 ms result is the median of three runs. Other cells show one run per direction or reversal.

| Claude Code | 33 ms down / up | 16 ms down / up | One write down / up | 16 ms reversal |
| --- | ---: | ---: | ---: | ---: |
| 2.1.332 before | 40.5 / 38.6 | 22.1 / 25.5 | 52.3 / 87.1 | 35.5 |
| 2.1.332 after | 41.0 / 38.8 | 26.5 / 28.3 | 79.9 / 84.3 | 15.5 |
| 2.1.334 before | 49.8 / 40.7 | 25.5 / 40.2 | 63.8 / 61.7 | 23.2 |
| 2.1.334 after | 31.5 / 41.2 | 28.3 / 23.6 | 79.4 / 82.1 | 11.6 |

The following runs repeat the four long sequences from the first table once per build and host.

| Claude Code | 90 down, 8 up | 90 up, 5 down | 78 with turns | 128 down, 10 up |
| --- | ---: | ---: | ---: | ---: |
| 2.1.332 before | 41.7 | 25.9 | 41.4 | 38.9 |
| 2.1.332 after | 38.2 | 32.2 | 39.9 | 26.3 |
| 2.1.334 before | 40.2 | 47.0 | 44.2 | 28.6 |
| 2.1.334 after | 41.6 | 31.0 | 38.8 | 38.6 |

Both older hosts already kept up with normal repeats. For example, on 2.1.332 the median wait after 27 down presses at 33 ms intervals changed by 0.5 ms. The two hosts showed mixed results for long sequences. A single write could cost an extra paint. In the down run on 2.1.332 the wait rose from 52.3 to 79.9 ms. The timed reversal improved on both hosts. Small differences in individual runs can reflect host scheduling.

## Repeating the installed check

The [Native diagnostic](../../native.md) uses a separate fixture with 40 numbered rows and a warm sample in a 200×50 terminal. Set `ARTIFACT` to the package, `SOURCE_COMMIT` to its full Git identity and `CLAUDE_BIN` to the host executable. Use a fresh output directory for each run.

```bash
npm run capture:native-capacity -- --editor-usability navigation-latency \
  --artifact "$ARTIFACT" --commit "$SOURCE_COMMIT" --claude "$CLAUDE_BIN" \
  --output dist/validation/native/navigation-latency
```

The implementation passed all 12 scenarios in both English and Simplified Chinese on 2.1.332 and 2.1.353, and in Simplified Chinese on 2.1.294. Each session checked the final selection and the order of observable updates. Navigation made no extra preview requests. The combined down-and-Enter write changed only row 18, requested one preview and left the saved files intact. The local `navigation-diagnostic.json` records the five runs. PTY reads can split a paint or combine several. The check uses explicit synchronized frame ends when available and the last observation in a burst of reads otherwise.

Two further runs with logging off on 2.1.353 used generated lists of 160 and 480 rows, with 43 visible in a 200×70 terminal. All four long sequences finished on the correct row in each run. Observed times ranged from 37.7 to 59.4 ms across the eight cases in `large-lists.json`. The longer lists do not encounter the same edges as the 33-row list.

The independent timing driver and the numbered fixture use different inputs. These samples describe local behavior and carry no fixed latency guarantee. The [delivery record](../deliveries/native-navigation.md) identifies the checks and remaining limitations.

## Why the Client waits after four keys

An intermediate build at `18ec84735e130ea7a61bcec07b8b1ca56450e9a2` waited after sending the first arrow. That kept the queue short but could add a frame of delay on 2.1.332 and 2.1.334. To choose the threshold, we changed only the sending condition in disposable Client copies of that build. Each host ran five down/up pairs at 16 ms per key for each setting. The following values are the medians at the end of the ten runs for each combination.

| Claude Code | Wait after 1 | After 2 | After 4 | Send every new prefix |
| --- | ---: | ---: | ---: | ---: |
| 2.1.332 | 49.8 | 33.4 | 28.6 | 30.1 |
| 2.1.334 | 53.7 | 43.9 | 34.0 | 24.5 |
| 2.1.353 | 80.7 | 52.2 | 35.3 | 34.0 |

Four allowed a quick second key to reach the same paint and limited the work sent while the host was behind. With four unacknowledged keys the Client queues further arrows, then sends the ordered tail together as replies advance. A flush can carry more than four keys. The existing message size and pending input limits still apply.

There is a tradeoff for a single write containing many arrows. Sending every new prefix could reduce that case to one paint, while waiting after four typically used two. On 2.1.353 the four single-write trials had median times of 49.0 and 93.9 ms respectively. These exploratory results in `window-trials.json` informed the choice. The installed-package results above use the committed implementation.

## Work inside the host

The 2.1.353 test engine called each operation repeatedly on a warm view. Times below divide the measured test duration by the call count, including test framework overhead. The operations overlap and cannot be added. The main view used 72×40 and 301 nodes. The other views used 72×38. Node counts and fitted sizes matched the baseline. Local measurements are in `host-profile.json`.

| Operation | Calls | Before | After |
| --- | ---: | ---: | ---: |
| Main list, key plus projection | 32 | 40.722 | 3.913 |
| Main list projection | 32 | 36.088 | 3.810 |
| Layout projection | 32 | 68.684 | 7.573 |
| Filtered list projection | 12 | 60.744 | 4.095 |
| Settings projection | 32 | 50.063 | 4.145 |
| Filtered list matching | 24 | 13.750 | 0.054 |
