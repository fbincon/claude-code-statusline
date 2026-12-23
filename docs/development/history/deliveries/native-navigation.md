# Responsive navigation in the Native editor

**English** | [简体中文](native-navigation.zh-CN.md)

This 2026-12-22 feature delivery shortens the time the in-session editor takes to catch up after repeated arrow keys. It also restores editor startup on older hosts that validate hook calls within a single file. Existing settings and backend protocols remain compatible. No version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| Repeated input | The first arrow goes out immediately. After four unacknowledged arrows, the Client queues subsequent arrows in order until a reply makes room. A resize or another key can send the pending prefix early. Reversing at the edge of a list still moves away from that edge. Enter acts on the resulting item. |
| Delivery and recovery | Retries reuse sequence numbers and stop after two attempts. Progress postpones a retry. A full acknowledgement, a new epoch or a drawing fault stops it. A failed frame stops accepting keys so input cannot overwrite its fault report. |
| Drawing | Ordinary movement uses the reply to the mounted Client. A full Pane redraw is still available for structural changes and host effects. Fitted frames can reuse unchanged rows and shortcuts at matching node indices. Every frame retains the original output budgets. |
| Shared editor and text | The editor reuses matches until a list, category, query or relevant field changes. Terminal measurements have bounded caches. Styled clipping retains whole graphemes and the style of the first visible code point. A loaded import sample stays current while the selection moves. |
| Compatibility | The hooks provide explicit environment, process and startup callbacks to shared helpers. Claude Code 2.1.289 and 2.1.294 previously rejected the imported call that received the engine object. The Native guide and repository guidance now describe this constraint. |
| Diagnostics | The [installed navigation diagnostic](../../native.md) records actual writes, observed rows, timing and byte offsets. It checks order at observable frame boundaries, the final selection, the entire draft after Enter, preview requests and saved file bytes and modes. |

## Source identities

- Baseline `97476c06aaf87ebc66ede51aa7af65d439fc6c6f`.
- Implementation `c364faa141fb5eebe444eb9bcf7a1dee97e6b882`, package SHA-256 `a719b11aa636b52ecfe53dd388157837ba2ecd5f4fbc30bba79a29827e9dff22` and source archive SHA-256 `d4facfe8aef698edf7dc948e2a507b75eb0b0b28ebca190b4c0e1a1de6a2c8ec`. The two isolated package builds matched byte for byte. A connection reset during an earlier package build was retried with TLS verification and locked dependency hashes intact.
- [PR #340](https://github.com/fbincon/claude-code-statusline/pull/340) identifies the final reviewed head and its checks.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Product checks | On the implementation commit, `npm run check` passed 2,299 tests in two groups. Six Windows or macOS tests were skipped on Linux. All 139 generated files matched, 7,837 documentation links passed, and archive and migration checks passed. |
| Maintained documentation and diagnostics | `npm run build`, `npm run docs:check`, 44 source-backed documentation, example and navigation tests, and `git diff --check` passed. The impact plan with `--compare` selected the product route. |
| Shared rules | Compared cell widths for all code points from U+0000 through U+10FFFF against the baseline. No differences in 15,000 seeded string and segmentation cases, 45,000 styled clipping checks or 1,600 list and filter transitions. |
| Native tests | On 2.1.332 and 2.1.353, all 508 tests in 52 files passed per host, with exact-host type checks. The JSON validator reported the known test host warning on both versions and import extension warnings on 2.1.332. On 2.1.294, 313 capacity cases passed in seven batches. |
| Installed navigation | The [timing report](../performance/native-navigation.md) compares the two packages on 2.1.332, 2.1.334 and 2.1.353. On 2.1.353 with 33 items at 33 ms per key, the median wait after 27 down presses fell from 714.4 to 34.9 ms. The 26 up presses took 37.9 ms after the last key, down from 703.3 ms. A hold against the bottom edge followed by eight up presses took 33.4 ms, down from 2172.2 ms. |
| Actions and boundaries | The installed 40-item diagnostic passed 12 scenarios in each of five sessions on 2.1.294, 2.1.332 and 2.1.353. The eight longer-list trials with 160 and 480 items ended on the correct row. No paid calls were made. |
| Earlier integration checks | Before tuning the four-key threshold, `18ec84735e130ea7a61bcec07b8b1ca56450e9a2` passed all seven selected Linux check families, 28 installed tests, 144 language combinations and the Linux integration smoke. The component picker passed eight journeys on 2.1.353 and the editor workflow passed four on 2.1.332. |

An early build exposed a missing type annotation for the expected draft in the new diagnostic. The corrected build passed. On a separate early run the local scheduler stopped the single-process `ci:check` for 2.1.287 under memory protection. That attempt remains incomplete. A separate run of the full Native suite, one file per process, passed on the intermediate commit (507 tests and matching types). The PR reports these independent diagnostics separately from scoped checks on the final head.

All installations and settings were isolated. Fast input can move several rows per paint. A burst in one write can take two paints. Linux PTY observations do not establish physical acceptance, and Windows and macOS were outside the local run. The six existing [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) remain unverified. Prior delivery records, performance reports, release notes and the Python archive were left unchanged.
