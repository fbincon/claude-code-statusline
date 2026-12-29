# Plugin registration in installation previews

**English** | [简体中文](plugin-registry-review.zh-CN.md)

This 2026-12-30 feature delivery corrects the installation review in the [recovery and diagnostics work](installation-recovery-and-diagnostics.md). The correction affects the CLI and the shared installation details used by both editors. No version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| [Installation details](../../../PACKAGE_MANAGEMENT.md#review-from-either-editor) | Claude Code 2.1.358 stored the plugin ID as a key under `plugins` in the v2 registry. With no ID inside the row, the preview reported three absent registrations and planned an evidence replacement. The host inventory confirmed that the plugins were registered. |
| [Registry reader](../../../../packages/cli/src/integration/plugin-review.ts) | Use the registry key for each row. Accept a matching inline ID, reject contradictory evidence and keep the existing user scope, uniqueness, ownership and cache checks. Registration and a matching cache alone cannot establish session loading. |
| [Installed host checks](../../../../tools/migration/ts-04/test/installed-driver.ts) | After the host writes its v2 registry, preview the same installation before repeating it. Check that the preview recognizes the installed plugins and preserves settings, registrations and session evidence. |

## Source identities

- Baseline `bd18fc9ab00baa2ba7c11239e2a4825e4df26a57`, unpublished 3.18.0 package SHA-256 `0a8f402b2e6258f313497d2d735b91982aa1e127f0a106615ba1da6f4027abf8`.
- Implementation `4fb2349fe19b948ab351e5b11b12ff85bfa1e8fd`. Two independent builds agreed on package SHA-256 `acb455db7c19fd375cf7ac424e29ef9ecb1b341712d755f67676aa899e0ddb5b` and source archive SHA-256 `eab65e33b824500bf42270f1d162847f615b63d1b2f2427c2f479c89955dcc54`.
- The package contained 1,613 files. Only `candidate.json`, the compiled plugin review module and its source map differed from the baseline. [PR #355](https://github.com/fbincon/claude-code-statusline/pull/355) records the reviewed head and the final local checks.

## Validation and limits

| Check | Actual result |
| --- | --- |
| [Regression](../../../../tools/migration/ts-04/test/install-review.test.ts) | The original reader returned `absent` for a registered plugin. After the correction all 42 focused tests passed, including missing and matching inline IDs, contradictory IDs, duplicate rows, a project registration, disabled Runtime and a repeated read with a stable revision. |
| Local registry | A read-only check against the original v2 records recognized all three plugins and their caches. Both package inspection and the installation preview agreed. No host command ran. The preview listed zero file changes. The six inspected files retained their bytes and modes. |
| Claude Code | On Linux, 2.1.332 and 2.1.358 each passed the installed integration and seven layout checkpoints. Reinstall, binding checks, opt-outs, fresh sessions, disconnect, reattachment and rollback passed. Sessions used a loopback service. |
| Installed CLI | Node 22.23.2 and 24.21.0 each passed all 28 installed cases on Linux. The offline npx launch and seven integration checks passed. |
| Maintenance | The seven-file impact plan selected Actions, checks, documentation and migration for Linux. All four passed. The separate documentation, example and maintenance run passed 76 tests. |

There were no paid model calls. The additional checks ran locally. No new cross-platform matrix ran for this follow-up. The [six existing issue #96 gaps](../../testing.md#known-validation-gaps) remain unverified. Prior delivery records, release notes and the Python archive are unchanged.
