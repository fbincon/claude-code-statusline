# Backup recovery, storage cleanup and diagnostics

**English** | [简体中文](installation-recovery-and-diagnostics.zh-CN.md)

This 2026-12-29 feature delivery completes INSTALL-05 and INSTALL-06 and adds the corresponding INSTALL-07 checks. It keeps the installed product version, display format and both directory layouts compatible. No version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| [Backups and storage](../../../PACKAGE_MANAGEMENT.md#backups-and-storage) | The CLI, Native and external terminal editor review ordinary backups and removable items. They show owners, sizes, references, protection reasons, recovery options and a separate estimate of reclaimable space. Review and cancellation preserve file contents and modes. |
| [Restoration](../../contracts.md#storage-review-and-restore) | Restore checks the selection again under lock, honors absence markers, backs up replaced files and merges owned Claude settings. Reintroduced or changed sources require fresh approval. A separate uninstall option restores only a verified former `statusLine`. A dirty display draft can survive a restore and be compared with disk. |
| [Cleanup](../../../reference/cli.md#storage-management) | Removal verifies the item, its writers and references, protects rollback material and checks the actual result. A changed item requires another review. An interrupted write keeps a readback path. The retained package runner supports a narrowly scoped progress read across the editor protocol change. |
| [Targets and diagnostics](../../../DIAGNOSTICS.md#diagnostic-report-and-sharing) | Setup, the wizard, commands and editors distinguish the save target from the effective project profile. Previews identify sample or supplied data, draft or saved settings, width and padding. Installation, input and source reports provide structured findings and shareable redacted output. |
| [Native capacity](../../native-capacity.md#source-size-limits) | Repeated test data is generated once per module and instantiated independently. The generation checks verify each value and case, individual import sizes and the validator's total TypeScript budget. |

## Source identities


- Baseline before this work `4265edb8600f6f0037b01b917cab080dcea2f178`.
- Intermediate commit `83f3b718aba73c7dc4975f91ef69d63838a67614` produced an unpublished candidate with SHA-256 `29fbf711edc2c6179b9f463cd89c66d62d2fb14515fb118c431bd025af57b5f2`.
- Intermediate commit `c08892626ff81b69c408e263375772487dbc6944` produced an unpublished candidate with SHA-256 `8e07f9ee56ee878c6efd811cb73198c2ab639ba7dac3a558f49402d88b3d2846`.
- Intermediate commit `baf21267e420f9f330a29de0cc492ff043d09f13` produced an unpublished candidate with SHA-256 `4ea01c7c834fbfdc67d6adcf05a27560a716c58bda356911ae7f841df90b4d4c`.
- Intermediate commit `e8705cd94d984bd86255e6111232d64c8843bd18` produced an unpublished candidate with SHA-256 `807a00d2f3cbef64c2bd37cc2181165f9446e6c2687ce75d8e6a2ba4aba7ae8d`.
- Intermediate commit `686fa11df56578b2a582e93e8a2fd4b666953739` produced an unpublished candidate with SHA-256 `c8d2cbe9bca1cee470486279a24e6b8ca23d86c6b7e7c52ae9e62a42c77e60b3`.
- Commit submitted for cross-platform diagnostics `921f6cc1fd43cb8b9801ef7508500494750e8076`. Two independent local builds and the [GitHub build](https://github.com/fbincon/claude-code-statusline/actions/runs/52515607073/job/162471948716) agreed on the unpublished 3.18.0 package SHA-256 `da368f774fab19ca704b0c9b678e661901a4d07371bec3cdf8e7baa5811c4eb9` and source archive SHA-256 `692be332bf6968799861b266f9a64dbe456d19192fc695e4eca077174950da5b`.
- Product commit after the removal checks `c2a3a0df36a52b20d7cd3beb4c25c99ba0e47cbb`. Two independent builds agreed on the unpublished 3.18.0 package SHA-256 `a90004e158ca151da7bd617269cf6ba010ce3ba744a849555b2802dd5907b0fb` and source archive SHA-256 `642baf75f32b98e41b61a50aef2d3fcc3e2d9605df496b35c9294e9c58ac7b30`.
- Validation tools commit `2f8d711fb50a23faa1c494ed081f899ac422b0d5`. Two local builds matched the [GitHub build](https://github.com/fbincon/claude-code-statusline/actions/runs/52542038273/job/162562059573). The candidate SHA-256 is `5d679c287383f0d2db2aebf01466891bfb72409e1ba03342302e5653b0081135` and the source archive SHA-256 is `247916e32fa574310c27cd5d84313f04ea1ce556abcc7f979f6a8f7a76135bdc`. Comparing all 1,613 package files and modes with the preceding commit found a change only in `candidate.json`, which records the source identity.
- [PR #354](https://github.com/fbincon/claude-code-statusline/pull/354) records the final reviewed head and checks for the delivery documentation.

## Validation and limits

Unless noted otherwise, the results in this table cover the product commit `c2a3a0df` and its candidate. The targeted history checks below cover the later changes to the validation tools.

| Check | Actual result |
| --- | --- |
| Source and documentation | The resolved impact plan for `c2a3a0df` classified all 270 changed paths and selected 13 product check families. On Linux x64 with Node 24.21.0, `npm run check` passed 3,024 tests and skipped 23. Generation, bilingual content, executable examples and the installation checks passed. |
| [File and installation checks](../../testing.md#installation-file-checks) | A case-sensitive directory and a temporary case-insensitive ext4 volume each passed 39 checks. The tests covered exact file names, hard links, bytes, modes, ownership, interruption and aliases. Deliberate omissions of a registered writer, refusal test or bilingual contract entry failed the maintenance checks as expected. |
| Installed CLI | Linux Node 22.23.2 and 24.21.0 each passed 28 installed tests, including all 144 UI and output language pairs, fresh installation, recovery and round trips with the published 3.7.0 and 3.8.0 packages using real npm. Node 22 also passed 2,002 runtime tests with 17 skipped. The offline npx startup and seven integration checks passed. Recorded observations distinguish a missing cost from zero and report a regular file at the overridden runtime root. |
| Editor recovery | The English and Simplified Chinese Native and external PTYs on 2.1.332 passed 20 save readbacks and eight source-feedback journeys. A missing reply led to verification, including when the original save never committed, the disk changed again, the component order changed or the project was rebound. A stale review retained typed input. |
| Localization | All 233 new messages were validated and accepted in every registered language. The comparison with the baseline preserved the exact sets of previously missing and stale messages. |
| Editor workflows | The English and Simplified Chinese Native and external editors passed 12 PTY journeys on Claude Code 2.1.332 covering storage, diagnosis and profile targets. Eight more storage and diagnosis journeys passed on 2.1.358. Checks included cancellation, stale reviews and readback after confirmation. |
| Real hosts | On Linux, Claude Code 2.1.332 passed the 536 Native tests in 55 files and the type check with matching declarations. Both 2.1.332 and 2.1.358 passed seven installation checkpoints each, covering migration, new sessions, plugin opt-outs, disconnect, reattachment and return to the old layout. Sessions used a loopback service. |
| Three-plugin integration | The independent Claude Code 2.1.332 run validated and type-checked all three plugins. Native passed 536 tests, Runtime 20 and Agent Rows 25. All 313 capacity cases passed. The official-host 3.7.0 and 3.8.0 npm round trips passed, including interruption and recovery. The 3.8.0 editor path also checked retained controls, downgrade, separate configuration restoration and cleanup protection. |
| Scoped checks | The Ubuntu 2.1.332 Native task for the product plan passed. The separate Linux plan for `921f6cc1` to `c2a3a0df` passed all four selected checks for Actions, maintenance rules, CLI and documentation. Both receipts matched their exact source commit, task and plan digest. The three CodeQL checks passed on `c2a3a0df`. |

### Corrections during validation

The [first run](https://github.com/fbincon/claude-code-statusline/actions/runs/52476417436) exposed stale replay expectations for the editor protocol and backup metadata. The corrected replay checks all operations against the archived inputs and keeps the historical files unchanged. The [next run](https://github.com/fbincon/claude-code-statusline/actions/runs/52480543247) exposed a project-context assertion and an installation history problem. Repeated installs of one build now distinguish a redundant transaction only after the installed inventory, the installation record and the referenced transaction agree. The installed journey verifies actual removal and protects the serving runner.

In the [third run](https://github.com/fbincon/claude-code-statusline/actions/runs/52485740970/job/162375479091), the Native plugin’s TypeScript sources reached 8,703,046 bytes. The validator skipped type checking. Local validation reproduced the rejection on Claude Code 2.1.332. Compact test fixtures brought the total to 7,063,216 bytes. The correction retained all 313 capacity cases. The second and third runs were cancelled when replaced.

Fixed-window tests also exposed a change to the truncation of ordinary panel headings. Only the unframed preview uses the extra two cells. The profile journey checks both the normalized CLI result and the compatible on-disk form, including byte and mode preservation on a read. During testing, a restore could have published files before its journal was cleared, and cleanup could stop after deleting part of a tree. Those uncertain outcomes retain the editor’s verification action.

The [Windows 2.1.332 installation](https://github.com/fbincon/claude-code-statusline/actions/runs/52492177584/job/162397512317) then failed after all three plugin suites and type checks had passed. The outer command took 344 seconds. The log omitted the driver’s error code and progress, so the cause is unconfirmed. The replacement run retained the 600-second command limit. The launcher accounts for two 40-second session restarts only on applicable hosts, deducts setup time and reserves cleanup and handoff time. It preserves partial progress and process errors as failure evidence. The earlier run was cancelled.

The [first development job for the new harness](https://github.com/fbincon/claude-code-statusline/actions/runs/52501006993/job/162422642784) received no exit status from the replay child after 60.1 seconds. That child has a 60-second limit. The [retried development job](https://github.com/fbincon/claude-code-statusline/actions/runs/52501006993/job/162430012095) passed all 161 cases in 47.2 seconds with unchanged inputs and limit. The matrix used candidate artifact `18137215135` from the first attempt.

The [same Windows host on the harness commit](https://github.com/fbincon/claude-code-statusline/actions/runs/52501006993/job/162434880694) passed all seven installation checkpoints in 283.5 seconds. The [Windows 11 ARM x64 history job](https://github.com/fbincon/claude-code-statusline/actions/runs/52501006993/job/162434879807) then exhausted its 900-second editor phase while retiring the detached runner. The trace recorded 317 status reads and reached cleanup after 852 seconds. That superseded run was cancelled. The correction uses file changes as wake-up hints for real CLI queries, overlaps only independent reads and reuses the selected trees’ locked measurements. Each deletion still checks the live tree and its ancestors. The 900-second phase limit and the official 1,200-second limit stayed unchanged.

The [Windows 11 ARM x64 history job on `921f6cc1`](https://github.com/fbincon/claude-code-statusline/actions/runs/52515607073/job/162476909479) passed. We verified the uploaded archive `18145776673` against its SHA-256 and matched the source and package in its receipt. The 3.8.0 editor phase took 765.179 seconds of the original 900 seconds. Its trace contains 98 review and execution status reads and all eight cleanup requests. This measurement predates the final path checks.

### Rechecking removals

On `921f6cc1`, a directory could be moved after the first path check and replaced with a link to the moved tree. A second test replaced a file at the same path after the removal adapter sampled it. Both tests reproduced unintended removal on real files in each of two stores, [ordinary backups](../../../../packages/cli/test/ordinary-backups.test.ts) and [package history](../../../../packages/cli/test/package-storage.test.ts). All four failed before the correction. The shared check now rejects links on the way in, verifies the parent directories in reverse order and resamples the selected entry before each removal attempt. The four regressions passed, preserving the original and replacement files. The focused run passed 70 tests with one Windows-specific skip, and 76 documentation and maintenance tests passed.

### Targeted history checks on Windows ARM

Two version-specific jobs on Windows 11 ARM still reached the editor limit. The [Node 22.x](https://github.com/fbincon/claude-code-statusline/actions/runs/52515607073/job/162476910660) and [Node 24.x](https://github.com/fbincon/claude-code-statusline/actions/runs/52515607073/job/162476910850) traces completed execution five at 890.4 and 886.8 seconds. Both ran out of time before cleanup. Their failed artifacts `18146675730` and `18145428437` were checked against the upload digests.

The driver now reads the first verified rollback review through the installed CLI again. It checks the revision, owner, request and review before starting the downgrade with the verified review ID. It releases the review through the retained controller after execution. For unchanged, readable records, fallback status queries back off to twenty seconds. Publication checks and process-exit checks keep their 250 ms interval. New trace checkpoints distinguish downgrade, upgrade, interruption, recovery and cleanup. The phase deadlines, per-command deadlines and release evidence rules are unchanged.

The two local [targeted runs](../../ci-maintenance.md#fixed-host-history-and-windows-stability) on `2f8d711f` passed with the same installed candidate. The editor phase took 60.537 seconds on Linux with Node 22.23.2 and 60.864 seconds with Node 24.21.0. Both traces contain six completed editor executions and all eight cleanup requests. The Linux plan from `c2a3a0df` passed the five selected checks for acceptance, Actions, maintenance rules, documentation and release tooling.

The [targeted Windows run](https://github.com/fbincon/claude-code-statusline/actions/runs/52542038273) executed the candidate build and the two history jobs below. Both ran x64 Node on a native Windows 11 ARM host. We verified the ZIP digests, candidate identity, both historical phase receipts, six completed editor executions and eight cleanup requests. The pattern selects a single installed case. Its raw report uses `status=fail` with `diagnostic_only.promotable=false` even when the selected case succeeds. The case exited successfully and both history sequences passed in each job.

| Runtime and diagnostic archive | 3.7.0 baseline | 3.8.0 baseline | 3.8.0 editor | Review and execution status requests |
| --- | ---: | ---: | ---: | ---: |
| [Node 22.24.0](https://github.com/fbincon/claude-code-statusline/actions/runs/52542038273/job/162563322615) · `18156861346` | 673.906 s | 638.136 s | 786.199 s | 63 |
| [Node 24.24.0](https://github.com/fbincon/claude-code-statusline/actions/runs/52542038273/job/162563322545) · `18154963647` | 422.398 s | 383.362 s | 487.491 s | 55 |

Times come from the individual phase receipts. Status requests include both expected protocol refusals. Every phase retained its 900-second limit. Each row measures one execution. Runner speed also varied. The first download of the Node 22 report ended early. A second download of the same artifact matched its digest.

During local official-host verification, the 3.7.0 registry connection failed three times before installation. The last connection closed during the TLS handshake. We checked the digest of the targeted Windows run’s `ci-historical-inputs` artifact `18151544354` and the independently pinned hashes of both archives before retrying. With those inputs, Claude Code 2.1.332 on Linux passed all three plugin suites, type checks, 313 capacity cases and both historical round trips on `2f8d711f`. The 3.8.0 editor phase took 97.142 seconds of its 1,200-second official-host allowance.

### Limits

The Linux task in the aggregate impact plan estimated 452 minutes against a 360-minute limit. The impact runner rejected this optional task before execution. The full product suite, installed tests and integration checks ran separately. Earlier local attempts that stopped on swap activity remain recorded. We moved temporary evidence off the memory-backed file system and kept the original resource limits.

The [manual full diagnostic](https://github.com/fbincon/claude-code-statusline/actions/runs/52515607073) on `921f6cc1` ran independently. It recorded 67 successful jobs, 13 skips and the two Windows ARM history timeouts above. The targeted jobs passed on `2f8d711f`. The original failures remain in that run's record. The final changes have no full cross-platform result.

Each of the ten B languages retains 235 missing and 12 stale messages from the baseline. New messages met development requirements. The separate all-language release check remains incomplete. Claude Code 2.1.296 does not emit exact declarations, so this record claims no type-check result for that host. There were no paid model calls. The [six accepted issue #96 gaps](../../testing.md#known-validation-gaps) remain unverified. Automated terminal checks cannot establish physical acceptance. Earlier delivery records, release notes and the Python archive are unchanged. INSTALL-07 continues as the installation and recovery paths evolve.
