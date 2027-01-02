# Test discovery and execution evidence

**English** | [简体中文](test-inventory.zh-CN.md)

This 2027-01-02 delivery updates product test tooling and its optional scheduler interface. The product remains independently installable. No product version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| Discovery | The [compiler inventory](../../../../tools/checks/test-inventory.ts) maps test sources to actual output and records missing and stale files. The Node runner, naming checks, diagnostics and impact checks use these mappings. |
| Execution | The [test declaration](../../../../tools/testing/scheduler-capabilities.json) describes supported checks, samples and worker capabilities. Supervised runs can record observed cases. The [journey registry](../../../../tools/testing/installed-journeys.json) identifies terminal cases and checkpoints. |

## Source identities

- Baseline `a4a66d1828803663179d58591b4d2dab375a3b4a`.
- Implementation `773772dd33aa1ddd4fe6bb92424b8cd36aba55de`. The pull request records the final reviewed head and its local results.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Linux x64, Node 24.21.0 | Focused development checks passed for discovery, naming and cleanup (21), impact planning and execution (62), and remapped diagnostics (3). These were separate draft runs. |
| Package comparison | The local comparison of the implementation and baseline selected maintenance checks with no unknown paths. The comparison packages were temporary inputs. |
| Draft failures | Two supervised draft runs each recorded 327 files. The first exposed a changed Native error message. The second reported an incomplete selector change and a stale diagnostic fixture. Focused checks passed after the corrections. |

The full run on the reviewed commit is recorded separately in the pull request. Linux observations do not establish Windows ConPTY or physical desktop behavior. The six [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) remain open.
