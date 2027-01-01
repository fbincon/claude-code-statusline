# Windows console test cleanup

**English** | [简体中文](windows-console-cleanup.zh-CN.md)

This 2027-01-01 delivery fixes cleanup of private Windows test homes when a console helper holds a log open. The changes affect test tooling only. No product version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| Console lifetime | The [real console tests](../../../../tools/migration/ts-04/test/native-launch.test.ts) join a private Job before creating consoles. Closing its last handle at test process exit cleans up descendants without targeting desktop applications by name. |
| Worker reuse | The [source runner](../../../../tools/typescript/parallel-source-tests.mjs) starts the next eligible file while a busy directory awaits cleanup. It verifies removal before returning a successful report and preserves both file and cleanup errors. |
| Regression | The [Windows regression](../../../../tools/checks/test/parallel-source-tests.test.ts) keeps a file open across worker exit, verifies termination of the owned helper and checks that the next file starts before the lock is released. |

## Source identities

- The reference commit was `7ed1fe1ffa1e4a22fb251dd5620b1333584d9317`. Its Windows candidate archive had SHA-256 `b6ac28c7206f63ebde1e5939c983cb73bcd701d162fdfc0f94a6e711733df6e0`.
- Implementation commit `841463ed5b770fb21741e25eb644a7c4e9e51f59` matches the four reviewed draft files. The pull request records validation for the final reviewed head and its candidate.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Windows x64 reference | The original two desktop failures reported `EBUSY` after the console assertions passed. A fresh run with Node 24.21.0 and npm 11.19.0 passed all 11 checks. That run did not create the busy log. |
| Controlled file handle | The new regression failed with `EBUSY` on the old runner. The fixed runner passed all three worker tests. An independent fixture held the file for 1.5 seconds after worker exit and verified that the runner removed the workspace. |
| Input method | A separate private process triggered a real input-method helper. Windows Restart Manager identified it as a log holder. The helper lived for about 181 seconds. With the private Job, the helper exited with its owning test and the log was deleted. |
| Original console file | Both Windows cases passed with their original limits. The POSIX tmux case retained its platform skip. |

The historical failures had no handle trace. The input-method experiment establishes a reproducible cause on this desktop. It does not identify the historical process. Automated terminal observations leave the six [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) open.
