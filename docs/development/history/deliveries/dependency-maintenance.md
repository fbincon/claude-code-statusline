# Acceptance and build tooling dependency maintenance

**English** | [简体中文](dependency-maintenance.zh-CN.md)

This 2026-12-23 CI maintenance delivery updates the optional acceptance dependencies and migrates the root build tooling to tar 8. It creates no product version, tag, Release or npm publication.

## Changes

| Area | Result |
| --- | --- |
| Acceptance dependencies | `hono` 4.13.18 → 4.13.28 ([#345](https://github.com/fbincon/claude-code-statusline/pull/345)) and `cross-spawn` 7.0.6 → 7.1.2 ([#336](https://github.com/fbincon/claude-code-statusline/pull/336)) in `tools/acceptance/package-lock.json`; registry integrity matched and the dependency inventory is unchanged. |
| Acceptance lifecycle script review | `cross-spawn` 7.1.2 declares `prepare: husky`; registry dependency installs do not run `prepare`, and repository acceptance dependency installs use `--ignore-scripts`. |
| Build tar dependency | Root devDependency `tar` 7.5.22 → 8.0.2 ([#334](https://github.com/fbincon/claude-code-statusline/pull/334)); the lockfile drops its five transitive dependencies and declares Node `>=22`, supported by the pinned Node 24.21.0 toolchain. |
| Build tooling migration | `tools/build` and its tests now use `createSync`, `listSync` and `ReadEntrySync.bytes()`, replacing tar 7 `sync: true` options, `tar.c`/`tar.t` aliases and stream entry handlers. |
| Scope | No product runtime, bundled dependency, public interface or stored format changes; no Dependabot configuration change. |

## Source identities

- Baseline before the task: `1ee5d40f`.
- Acceptance updates merged as `fc287c9f` (#345) and `05587246` (#336).
- tar 8 migration commit `3de705a5` is on PR #334; the delivery record commit, final head and local artifact/receipt digests are recorded in the PR #334 comment.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Registry integrity (`hono` 4.13.28, `cross-spawn` 7.1.2) | Both sha512 digests matched the updated lockfiles. |
| `npm ci --ignore-scripts --no-audit --no-fund --dry-run` (both acceptance lockfiles) | Passed; 105 packages resolved for each. |
| `npm ci --ignore-scripts --no-audit --no-fund` (root tar 8 lockfile) | Passed; 15 packages installed. |
| `npm run build` | Passed. |
| `node --test dist/typescript/tools/build/test/*.test.js dist/typescript/tools/benchmarks/test/installed.test.js dist/typescript/tools/acceptance/test/short-history.test.js` | 41 passed, 0 failed. |
| `npm run ci:plan` and `npm run ci:check --task linux` for #345 and #336 | Passed for `acceptance` and `actions`; results recorded in the PR comments. |
| `npm run ci:plan --compare` and `npm run ci:check --task linux` for #334 | Route `maintenance`; package comparison `equivalent: true` with no changed members; `acceptance`, `actions`, `benchmarks`, `build`, `docs`, `generation` and `packaging` checks passed. |
| `npm run docs:check` | 7,995 local links, 0 errors |
| `git diff --check` | Passed. |

Only local Linux checks were run; Windows and macOS plan tasks were not dispatched. No product, installed, official-host, terminal, physical or paid acceptance was run. The six accepted issue #96 gaps remain unverified. Frozen records and the Python archive were not changed.
