# Scoped test phase isolation

**English** | [简体中文](scoped-test-phases.zh-CN.md)

This 2027-01-01 delivery isolates file supervision during maintenance checks. It changes test tooling only. No product version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| File events | The [scoped test wrapper](../../../../tools/acceptance/scoped-test-files.ts) owns the file start, end and failure events. Test files now run without the wrapper’s event path. A nested source runner can collect its own groups without registering a second phase in the outer file. |
| Regression | [Serial](../../../../tools/checks/test/impact-plan.test.ts) and [parallel](../../../../tools/checks/test/impact-local-files.test.ts) regressions check the child environment and the original receipt obligations. |

## Source identities

- The Windows maintenance check on `b5fe186ed220fc850878cd7bc3550e7c38b1da1c` exposed the nested event. The fix is based on `34367e4258fe1aa5f52286a8c6df7b5b2e07b863`.
- Implementation commit `4ff0d7db59495616ae4afb445cc2a7f6eb735b4d` matches the draft used for the focused checks. Those checks used compiled test files and produced no distribution artifact. The pull request records checks on the final head.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Original maintenance run | The package comparison succeeded. The checks family then rejected a nested `parallel` start while supervising the source worker test. |
| Windows x64 with Node 24.21.0 | The new assertion exposed the inherited path on the old wrapper. After rebuilding, both scoped checks passed, including the deliberate failure in a child file. |

All file deadlines and the supervisor’s strict phase matching remain in force. The six [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) remain open.
