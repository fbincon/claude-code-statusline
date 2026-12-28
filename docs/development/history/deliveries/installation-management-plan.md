# Installation and runtime management plan

**English** | [简体中文](installation-management-plan.zh-CN.md)

This 2026-12-28 documentation delivery adds seven selected work packages to the bilingual development plan and roadmap. Product behavior and installed files stay unchanged. This work creates no version, tag, Release or npm publication.

## Changes

| Area | Result |
| --- | --- |
| [Roadmap](../../roadmap.md#installation-management) | INSTALL-01 through INSTALL-07 entered the main plan with priorities, dependencies and initial status `NOT_STARTED`. The previous deliveries and unselected candidates retain their scope. |
| [Development plan](../../development-plan.md#installation-management) | The packages cover data protection, file rules, migration, installation identity, recovery, consistent feedback and regression tests. The mapping from current files to proposed destinations is a design for future implementation. |
| Navigation | The documentation index and development guide link to both the roadmap and the implementation details in each language. |

## Source identities

- The review baseline was [`e9a7453c`](https://github.com/fbincon/claude-code-statusline/commit/e9a7453c5329430a6ea2f7065c9465c6d7e476a1). The earlier isolated Linux experiments used a local package from that commit with SHA-256 `5791c875c9f9f5530bb201fc5fb20157f29242fa964b5ae1b2371284395677f0`.
- The planning text and navigation were committed as `c9c3739b58fc0553089b4e3ceb508c89106c4926`. The PR records the final reviewed head including this record.

## Validation and limits

| Check | Actual result |
| --- | --- |
| `npm run docs:check` and `git diff --check` | The clean checkout of `c9c3739b` passed with 8,291 links checked and no whitespace errors. |
| Build and documentation tests | The initial working checkout lacked the pinned esbuild dependency. After `npm ci --ignore-scripts --no-audit --no-fund`, `npm run build` and all 50 content and example tests passed on Linux. |
| Bilingual review | The seven IDs, priorities, order, dependencies, initial states, navigation and eight configuration mappings matched. |
| `ci:plan` and `ci:check` | The `maintenance` plan for the baseline through `c9c3739b` selected `actions`, `checks` and `docs`. The local Linux task passed. No package comparison was required. |

The earlier experiments included a case-insensitive Linux directory, simulated future preference files and offline registry metadata. Registration under a common parent was checked with Claude Code 2.1.332 and 2.1.358. These observations describe the baseline and supply future test cases. They do not establish compatibility of the proposed migration.

This delivery covers documentation only. Windows and macOS scoped checks, product acceptance, physical checks and paid model calls were outside the local documentation run. The six existing [issue #96 gaps](../../testing.md#known-validation-gaps) remain unverified. Frozen records, product code and release materials are unchanged.
