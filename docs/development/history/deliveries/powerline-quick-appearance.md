# Solid Powerline arrows in Quick setup

**English** | [简体中文](powerline-quick-appearance.zh-CN.md)

This 2026-12-22 feature delivery lets users preview solid Powerline arrows in the first-use wizard, the external editor and the Native editor. It preserves the existing CLI, storage format, rendering rules and scheme defaults. No version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| [Quick setup](../../../SCHEMES.md#quick-setup-powerline) | The combined action selects solid arrows and continuous block colors. It explains that the scheme's row gradient will turn off. Component colors, component gradients and block geometry stay intact. |
| [Independent controls](../../../APPEARANCE.md#basic-powerline) | Adjusting the glyph or color sequence alone keeps the row gradient. Preview and review show the chosen appearance. Font selection remains a terminal setting. |
| Persistence | Manual choices follow the current browsing session. Original presets keep inherited custom gradients. Reset or a fresh application of a complete scheme restores its defaults. Restarting Claude Code uses the saved configuration. |

## Source identities

- The baseline was `a25fd9ee6048041a312f44a12820046ed8183e34`. The implementation and installed checks used `f7e224a0ecc3fa1f37bfe2b586729ae9f2c442ee`. [PR #341](https://github.com/fbincon/claude-code-statusline/pull/341) records the final reviewed head.
- Two isolated builds produced the same package, SHA-256 `a759e8e681a054c33c7f9ee251d64775f58d7d824df6bbcf21b0aa7add1dfb19`. The source archive SHA-256 was `30f103bf82909b322c94a475cd68586371990c222a5fcf57888fc2b682ef004d`.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Product | The impact plan selected the product route. `npm run check` passed 2,303 tests in two groups. Linux skipped five Windows tests and one macOS test. Archive and migration checks passed. |
| Resources and documentation | Generation and drift checks matched 139 outputs. All nine new messages passed validation in all 12 locales. The bilingual guides, source-backed content and examples passed. |
| Official Native tests | Claude Code 2.1.332 passed 509 tests in 52 files and the matching TypeScript check. The validator reported only the known import extension and test host version warnings. The first queued client exited before tests started. A new submission ran the full suite on the same verified inputs. |
| Installed editors | On Linux with Node 24.21.0 and Claude Code 2.1.332, all four English and Simplified Chinese Native and external preset journeys passed. They checked the displayed separators, gradient warning, main and subagent previews, reset, read-only cancellation, saving, reopening and reapplying a complete scheme. |
| Claude Code startup | Four isolated 120-column sessions on 2.1.353 passed. VTE replay showed three right arrows and a left cap with continuous colors. Matching backgrounds used ASCII at just the matching edge. ASCII mode and disabled colors used ASCII throughout. Display and host settings retained their bytes and modes. |

These automated checks do not establish human terminal or native-speaker acceptance. No paid model calls were made. Existing translation fallbacks in ten languages remain outside this change. Windows and macOS were not run locally. The six existing [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) remain unverified. Archived images, release notes, earlier delivery records and the Python archive are unchanged.
