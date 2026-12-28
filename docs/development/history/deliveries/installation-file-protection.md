# Installation file protection and preference repair

**English** | [简体中文](installation-file-protection.zh-CN.md)

This 2026-12-29 feature delivery completes INSTALL-01 and INSTALL-02 and adds their INSTALL-07 checks. The existing installation layout stays in place. No new version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| Configuration directory | Management commands reject explicit empty or whitespace-only paths. Rendering, hooks and management resolve the same selected root, including an alias. A blank environment value falls back to the default. |
| Export | Display, profile and shortcut exports protect live settings, backups, recovery data, plugin files and the bound npm installation. Overwrite and aliases cannot bypass the destination check. |
| [Preference repair](../../../reference/cli.md#repair-preferences) | Reinstallation leaves newer formats, damaged content and permission problems for review. Repairing one file requires a separate preview, its revision and confirmation. Content repair disables the selected options. Permission-only repair preserves the original bytes. |
| Source observations | Separate digests for the exact ID and context distinguish `Build` from `build`. Legacy reads check the current and last good observations without invoking a command or provider. |
| [File rules](../../contracts.md#file-responsibilities) | The core table identifies 44 roles. Platform checks distinguish ordinary npm files, private recovery material, external storage and shared Claude paths. [Maintenance tests](../../testing.md#installation-file-checks) cover writer registration, refusal and compatibility cases, and both language tables. |

## Source identities

- Baseline `521a3849b9aa8ed96616d1702e8b39b62005b2ad`. The [planning review](installation-management-plan.md) used the earlier `e9a7453c` tree.
- Initial implementation `61df737c61c0c2f24d25fb6c610a11617fcdca2e` and compatibility corrections `3c49c4aa1881fe5689fe059d09ba20459dd911c5`. [Diagnostics for `3c49c4aa`](https://github.com/fbincon/claude-code-statusline/actions/runs/52308568888) ended in cancellation. Five additional cases reproduced failures on that tree. `25d5c3e73d3cc4d753b9b78f557c56e1ff6c795c` addressed the offline package, launcher, pre-replacement probe, unpublished repair and private-mode cases.
- Checked product commit `65c1ba5f1f070618c3976fbc12ce46bb6f196b90`. Two independent builds produced the same 3.18.0 tarball. Its SHA-256 is `6eba271e0806b227713ae0cc0a31c988f7ee3ce4b4070cdb2a2b7dab13970434`. The source archive SHA-256 is `1ab06a91da8d2aab54fa3bbb32a328246c1b1d9b468a24abed26d29091137ba5`.
- Verifier and testing-guide update `28ce792f7c6ea5b9d4132984b5be2a4712444708`. Its candidate SHA-256 is `42ba99e6f1756c7ca69d58639476cac582ec71c91e906518f628920e3a2347f1`, and its source archive SHA-256 is `9cd9c4bd6a6d9e45159a0718cbcac391411dee3b7c7551c20594156dd495c9dd`. Both tarballs have the same 1,438 payload files and all the same modes. Only the commit and source digests in `candidate.json` differ.
- [PR #352](https://github.com/fbincon/claude-code-statusline/pull/352) records the final reviewed head and its checks, including the delivery record.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Linux x64 baseline and replay | Reproduced the four INSTALL-01 cases and inconsistent preference modes. All 37 checks against the corrected behavior passed. The replay used a fixture host and real files. Four additional directory cases exercised silent rendering and hooks. |
| Filesystems and interrupted operations | All 12 export and observation checks passed separately on case-sensitive Linux storage and ext4 with case folding. On a temporary VFAT volume fixed at `0644`, display and shortcut exports and the reviewed repair refused publication. Original bytes and modes survived. Process-exit tests covered recovery before and after publishing a repair. |
| Build, resources and documentation | The build, 149 generated resources, 8,398 documentation links, whitespace checks and 59 content, example and maintenance tests passed. Both A languages were complete. The ten B languages retained the existing development fallback for 247 messages each. |
| Product and impact checks | The full diff selected `product` with 16 covered responsibilities and no unknown paths. Linux `npm run check` passed 2,780 tests on `65c1ba5f` and 2,782 on `28ce792f`, with 23 platform skips on each. Node 22.23.2 passed 1,802 runtime tests and skipped 17. The separate Linux maintenance checks passed on the host probe and memory changes. |
| Installed candidate | On Linux, Node 24.21.0 and 22.23.2 each passed all 28 offline cases, including 144 UI and output language combinations. Seven installation smoke checks passed. A second offline installation refused 15 exports into the first installation and wrote three independent exports without altering either installation. |
| Official Claude Code | The Linux 2.1.332 scoped check passed Native (529), Runtime (20) and AgentRow (25), plus all three type checks. The installed PTYs on 2.1.332 and 2.1.358 cancelled source review, saved the selected scheme and displayed a known synthetic task without changing registry or task data. |
| Cross-platform diagnostics | [Full run 52314543272](https://github.com/fbincon/claude-code-statusline/actions/runs/52314543272) on `65c1ba5f` passed on its first attempt. The aggregate matched the local tarball and 67 original jobs. All 7 installations, 28 Node 22/24 runtime cases and 22 Claude host cases ran full histories on Linux, Windows and macOS. The 2.1.332 Ubuntu receipt also verified all 313 capacity cases. |

[The first diagnostic run](https://github.com/fbincon/claude-code-statusline/actions/runs/52304250945) exposed command help handling, a frozen help comparison and the runtime write diagnostic. The correction preserved help behavior and the write-failure message and updated the candidate digest for the revised `doctor` summary. All 161 frozen cases ran with the existing three approved wording differences. The Python archive and earlier delivery records are unchanged.

A supplemental Linux `ci:check` for the full product diff stopped at admission. Its projected 483 minutes exceeded the 360-minute limit for a single maintenance job. The product suite, platform matrix and separate installation smoke covered that range. The two tool changes used their own maintenance plans.

Earlier terminal attempts exposed outdated focus coordinates, menu positions and task labels. The revised probe follows visible controls and checks the task ID, status and elapsed time.

Local memory protection interrupted several host runs. The verifier now streams executable files to calculate digests and respects the local worker limit. A separate run with one worker completed the full 3.7.0 and 3.8.0 histories, verifying real npm upgrades, rollback, interrupted replacement and configuration restoration. On `28ce792f`, both the scoped host check and the combined Mod suite passed on one CPU. The combined retry verified all 574 tests, 313 capacity cases, installed bindings and both histories without changing any timeout or skipping any archive.

The 2.1.296 host does not emit exact declarations. No type-check pass is claimed for that host. No paid model calls were made. The [six existing issue #96 gaps](../../testing.md#known-validation-gaps) remain unverified. Terminal automation does not establish physical acceptance. INSTALL-07 continues with INSTALL-03 through INSTALL-06.
