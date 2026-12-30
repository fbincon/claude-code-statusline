# Naming conventions and command help

**English** | [简体中文](naming-and-cli-help.zh-CN.md)

This 2026-12-30 maintenance delivery adds [naming conventions](../../naming.md) and clarifies the CLI help. Public commands, stored keys and protocol values stay compatible. No new version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| [Development checks](../../../../tools/checks/naming.ts) | The product suite checks TypeScript paths and top-level declarations before discovering tests. Scoped maintenance builds check the planned files. Both check test locations and compiled test paths. The guide explains host identifiers, generated language codes and the checks needed for a rename. |
| Internal names | Names distinguish display snapshots from render fallback and external editor preferences from Native preferences. Timeout units, the status line takeover evidence type and seven editor constants are explicit. Generated Native language values retain their readonly tuple type and order. |
| [CLI help](../../../reference/cli.md) | The parser and help share [18 public source actions](../../../../packages/cli/src/sources/actions.ts), including `bindings`, `cleanup-bindings` and `release-draft`. Help distinguishes `item` from `instance`, the two editor entry points, and the timing overrides for live collection. The reference explains how to obtain the draft owner ID. |
| [Native supplements](../../impact-checks.md) | A whole-plugin test process on 2.1.287 triggered the local swap guard. Local Native supplements now check the Mod against the planned Git tree and use the existing official harness to run one test file per process. The ten-minute test budget remains in place. |

## Source identities

- Baseline `42974c40f5ec5f6168f92d53379d1283d41a51c2`. The local 3.18.0 package had SHA-256 `166d83b131d2d322d93d04edfa4a8a3350ad2e2844f7d272375eec1dd37b1e0b`.
- Product implementation `8a54f9933ba70ff341685b2bb0b1104a2b09ac13`. Two independent builds produced the same package with SHA-256 `dfbe5f9e58436d3f70929d22bcc5a0077756d9def97cd933c72bcfabb8739e18`. The source archive had SHA-256 `889dd55b54a28801429450e553e7dcc1cb6dfaccf25161345bf6a91d402c52b5`. The package grew from 1,613 to 1,616 files with the addition of the source action module, its type declaration and its source map.
- Native check follow-up `6a65437b9ac5aa81e3f1cd04c4ab6f009855d30a` changed verification and its documentation. The [root help comparison](../../../../tools/migration/ts-03/differences.json) was updated in `f5f8aa8e9a542bf8d93852b5e22f94fe0060eb18`. [PR #360](https://github.com/fbincon/claude-code-statusline/pull/360) records the final reviewed commit, its candidate and checks.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Discovery | All 386 previous test files remain. Two new files bring the product selection to 323 files, including the same 111 serial files. The 34-file sample, four AgentRow diagnostic paths, 106 installation scenarios and 109 audited writers were unchanged. In an isolated checkout a Core test renamed to `.spec.ts` failed its scoped check. Reverting the name restored a passing result. |
| Languages | Eight changed keys and one new key passed validation and acceptance in all 12 languages. All 155 generated resources matched. English and Simplified Chinese each had 3,878 accepted messages. The development check passed. The separate public release check remained blocked by the same 235 missing and 12 stale translations in each of the ten B languages. |
| Product implementation | On Linux x64 with Node 24.21.0 the first product run passed 3,068 tests, skipped 23 platform-specific cases and failed the [historical replay](../../../../tools/migration/ts-03/test/replay.test.ts). Comparing the two installed packages showed that only the English root help lines for `setup`, `configure` and `config` changed. After updating the exact candidate digest, a focused rerun passed all 161 cases with the original three exceptions. The frozen inputs are unchanged. |
| Installed package | On Linux x64, Node 24.21.0 passed all 28 installed tests including 144 UI/output language pairs and upgrade cases from 3.7.0 and 3.8.0. The isolated build, installed PTY task check and packaging smoke passed. With a loopback service, Claude Code 2.1.358 passed seven installation and layout checkpoints, including preservation of plugin opt-outs. |
| Native supplements | The official Claude Code 2.1.332 run on `8a54f993` and the 2.1.287 supplement on `448eb5ef` each passed all 536 cases in 55 files and the exact host type check. An independent comparison verified 201 Mod files against Git and all 55 batch log digests for 2.1.287. The subsequent 49 targeted tests included rejection of untracked helper files and missing case output. |

The first package build encountered a TLS connection reset. Retrying with the same inputs passed. Resource protection stopped the first documentation and build attempts. Both passed separately. The interrupted attempts are retained separately from passing evidence.

No paid model calls were made. Automated checks do not establish native-speaker review or physical terminal acceptance. No new Windows or macOS run is claimed. The [six issue #96 gaps](../../testing.md#known-validation-gaps) remain unverified. Earlier delivery records, release notes and the Python archive are unchanged.
