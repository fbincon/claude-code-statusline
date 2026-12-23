# Component icon presets

**English** | [简体中文](component-icon-presets.zh-CN.md)

This 2026-12-22 feature delivery adds a shared icon picker and three icon styles. First-time installations use Featured. Existing displays retain their appearance. No version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| [Appearance](../../../APPEARANCE.md#component-icons) | The main line and subagent rows have 77 eligible entries, counting the two scopes separately. Each offers two emoji and one compact symbol. The task timer and two subagent status entries keep dynamic state markers. |
| [Editing](../../../EDITORS.md#formats-and-layouts) | Native and external editors preview the row before confirmation. Picking or typing a glyph fixes it to one instance. Inheriting restores automatic decoration. A hidden custom input cannot commit while the pane is too small. |
| [Layout](../../rendering.md#component-icons) | Featured, Rich and Compact share the available space left after fitting the text. The live command accounts for host gutters and padding. Oversized AgentRow replies can shed automatic icons without reading observations again. |
| [Compatibility](../../../reference/cli.md#component-icons) | Protocol 34 uses a v18 draft. Each display or profile still saves as v17 if it has no new style, including disabled instances. Downgrade review checks unbound profiles as well. Reinstallation recognizes a verified uninstall backup for the same directory. |

## Source identities

- Work started at `be17f9848e9e2c86e3cdc55535a102c0d7e78c9e`. The tested implementation was `426271f8c2a80c1c90c5bcca7d0f131c90da309f`. [PR #342](https://github.com/fbincon/claude-code-statusline/pull/342) records the final reviewed head.
- Two clean builds produced identical package bytes. The SHA-256 digests were `678931bf5c7a1c134d26bbd2c27bc6bf53f6ee146ebddd95a6d5224c96931100` for the local package and `d6048512d66c292880edaafe95107adb514a7693be6a7a95a2b9e98999f747d8` for its source archive.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Product | The impact plan selected product checks. After adding the catalog to an isolated generation fixture and distinguishing v17 exports from v18 drafts, `npm run check` passed 2,367 tests at `8e8ce3a6ad7bebba5eb04a9701de63de98b45591`. Only those two tests changed after the package build. Linux skipped five Windows tests and one macOS test. Archive integrity and all migration inventories passed. |
| Resources and docs | All 141 generated outputs matched. All 12 languages passed validation for the 117 new messages. The bilingual content and example tests passed. |
| Rendered text | 3,780 comparisons across two languages, 15 layouts including the default, three scenarios, seven widths, two scopes and three styles passed. They checked row text, visible components, truncation and cell limits. |
| Installed checks | All 28 tests and all 27 checks passed. These included 144 UI and output language pairs, first entry through npm, upgrades from 3.7.0 and 3.8.0, migration from v13 to v17, refusal before replacement and separate backup restoration. |
| Official host | Claude Code 2.1.332 passed all 513 tests in 53 files and type checking against the corresponding host declarations. The Native and external editors passed all four English and Simplified Chinese PTY journeys. Both the installed response and the visible localized preview were checked after correcting a test that expected English effort text in Chinese. |
| Capacity | All 313 cases passed in seven batches on 2.1.332. Strict validation rejected the same TS5097 import diagnostic on both baseline and candidate. The capacity runner now uses Native’s exact diagnostic checks on 2.1.326 and 2.1.332. A regression confirms rejection of other warnings. Other hosts still use strict validation. |
| Claude Code | The 2.1.332 AgentRow probe used a local model simulator. A 430-row stress probe reduced 4,268,107 decorated bytes to the original 4,053,107 bytes. Ten 2.1.353 startup sessions covered 40, 60, 80 and 120 columns. An early 60-column run clipped the branch. After accounting for both gutters, the narrow comparisons retained the branch and the 80-column run retained the window size. |
| Compatibility | An isolated copy retained all 28 personal icons across six styles and preserved its original bytes during two installations. A simulated rollback from 3.18.1 to 3.18.0 checked incompatible default displays and unbound profiles. |

All tests ran on Linux x64 with Node 24.21.0. No paid model calls were made. Automated terminal captures do not establish physical font rendering or native-speaker acceptance. Existing fallbacks for 251 messages per additional language still block public language readiness. Windows, macOS and the full host matrix were outside this local run. The six gaps in [issue #96](https://github.com/fbincon/claude-code-statusline/issues/96) remain unverified. The Python archive, image archives, earlier delivery records and release notes are unchanged.
