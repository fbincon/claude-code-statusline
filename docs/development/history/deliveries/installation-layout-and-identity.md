# Installation migration and package identity

**English** | [简体中文](installation-layout-and-identity.zh-CN.md)

This 2026-12-29 feature delivery completes INSTALL-03 and INSTALL-04 and adds their INSTALL-07 checks. Existing installations keep their paths until the user confirms a separate migration. No version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| [Layout selection](../../contracts.md#layout-migration) | A fresh installation creates one product root, `claude-statusline/`, under the selected Claude directory. Settings, skills, plugin registries, caches managed by Claude and npm installations keep their locations. Each render reads one layout. |
| [Migration and recovery](../../../reference/cli.md#migrate-layout) | The preview lists roles, destinations and conflicts. Confirmation binds the plan to the reviewed inputs. Publication checks file contents, permissions and absence, saves private snapshots and records progress before switching paths. Resume and rollback verify the recorded state and reconcile official marketplace operations. Old backups and package recovery programs remain readable in place. |
| External storage | Explicit runtime directories stay in place by default. An approved transfer stages files on the destination volume. Subsequent transfers verify the earlier sources, reject overlapping targets and retain the original lock directory. Old volumes must remain available. |
| [Installation review](../../../PACKAGE_MANAGEMENT.md#check-and-review) | The CLI and both editors compare the running entry, Claude binding, PATH, npm prefix, package inventory and recorded origin. A matching version with different bytes requires an explicit decision. The review shows files, settings, backups, plugin actions, automatic source refresh, known shared bindings and restart needs. The package lock protects registration before connecting another directory. |
| [Plugin choices](../../../reference/cli.md#plugin-enablement) | Native, Runtime and Agent Rows retain host opt-outs across removal and reinstallation. Registration, compatibility suspension, resource and cache checks, and evidence of session loading and use are reported separately. The current backend guards callbacks while an interrupted refresh still needs to restore disablement. |

## Source identities

- Baseline `5230b5ea9c011028874a1843e2f78216017afed9`. Its local 3.18.0 candidate had SHA-256 `8845409dbf1d86ea4c58eef0cec187b912d1cffbd1b5320dbd8fe4d20606bb65`.
- First implementation `d96ec3144ca83583944ae73c9162a1ecede7a30b`. Its candidate had SHA-256 `d783e4629c839c726a6424087db87d1f138b7fdac9311e6419a0b099786f0312`. The source archive SHA-256 was `ac7a1f1926bcfc1425b13a74562b7f53cf7098364cf0c6df52471e7eb2e2ffd4`. The [first diagnostic](https://github.com/fbincon/claude-code-statusline/actions/runs/52405561638) was cancelled after recording failures and starting its replacement.
- The corrected implementation `7f4d2f4d9af82cd4488e00d7478ef350544ce10c` produced a 3.18.0 tarball with SHA-256 `7b79379b9e356ff8bc2c1a4ee5f978aa155eb4876c889c1e15c9deb8d2334779` and a source archive with SHA-256 `4228aa5775323b91cc676bf62b0a8e67a6f7853c46ebb4fde322e593c5b3aea0`. The [second diagnostic](https://github.com/fbincon/claude-code-statusline/actions/runs/52411768049) exposed a fixture which assumed that PID 1234 had exited. A real process could already own it. The new fixture captures a child process identity and verifies its exit. Migration still refuses sessions whose state cannot be confirmed. We cancelled this run after preserving the failures and starting the next diagnostic.
- Intermediate commit `40903808eacc72b99b4932fc629228d4ef802484`. Two independent builds and the [hosted build](https://github.com/fbincon/claude-code-statusline/actions/runs/52418033676/job/162146557075) produced the same unpublished 3.18.0 package. Its SHA-256 is `abd9f6491f88df39463f2491165769994d33adc2f84fa868ed0bd3ea47d3ce28`. The source archive SHA-256 is `e325d46143b8eab09674f0a51183a5232a7b8a290207eda8e8e5ad9f55b9cfd7`.
- Product commit `883f1b70e580e554b6abe890a9decbfb78659bce`. Both independent local builds and both [GitHub builds](https://github.com/fbincon/claude-code-statusline/actions/runs/52441790367/job/162226387537) produced the same 3.18.0 tarball with SHA-256 `8b99a30b1067947ce0e34a8c4487537f3317deed01d1edd44a73319aca3fc179`. The source archive SHA-256 is `5f4d579d26b4b98900ce94af66da90ead3e9bfc0811eb6aa4d3c0d03b66ad1fd`.
- [PR #353](https://github.com/fbincon/claude-code-statusline/pull/353) records the final reviewed head and the checks for the delivery documentation.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Product and documentation | The impact plan selected 14 product check families for 298 files with no unclassified paths. On Linux x64 and Node 24.21.0, `npm run check` passed 2,890 tests with 23 platform skips. It verified 149 generated resources and 8,543 documentation links. All 148 new messages were accepted in 12 languages. Both A languages covered 3,644 keys. |
| [Installation checks](../../testing.md#installation-file-checks) | Refusal tests preserved bytes, permissions and unrelated files. Deliberate omissions exposed unregistered writers, missing test cases and inconsistent English or Chinese role paths. A POSIX terminal test cancelled by default, rejected an edit during confirmation and applied a new review. |
| Interrupted migration | Process exits after creating a staging file, before replacement, after publication and after selection exercised resume and rollback. Separate plugin tests interrupted official registration, checked the observed state before retrying and preserved unrelated settings changes. |
| Linux storage | Two real transfers from ext4 to tmpfs and back kept the file bytes and mode `0600`. A new write reached only the current directory. Both retired roots and a path alias refused writes. The baseline CLI created a project binding, source grant, 5,001 usage records and 17 deduplication pages. Migration preserved the bytes and modes of eight files. Replaying the transcript left the total at 5,001. One increased record brought it to 5,002, including after downgrade. The authorized command never ran. |
| Old and current installations | A verified 3.16.1 installation upgraded through its own manager against a local registry with real npm and a version-only host fixture. The current layout blocked downgrade. Returning to legacy paths allowed rollback. With Claude Code 2.1.332, two roots used a non-default npm prefix with an empty default. Both directions preserved the other root's files and three opt-outs. A real previous CLI wrote to a retired file and the current reader rejected the conflicting write. |
| Installed CLI and editors | Linux Node 22.23.2 and 24.21.0 each passed all 28 installed cases, including 144 language pairs and real npm histories for 3.7.0 and 3.8.0. Node 22 passed 1,884 runtime tests and skipped 17. The offline smoke included real npx startup and seven installation checks. Native and external PTYs passed the installation details and cleanup review journeys. |
| Official Claude Code | On 2.1.332, Native passed 530 tests, Runtime 20 and Agent Rows 25. All three type checks, 313 capacity cases, the scoped Native check and both historical installations passed. On 2.1.332 and 2.1.358, new sessions against a loopback fixture loaded all three plugins before opt-out and none after removal and reinstallation. Both PTYs cancelled a source permission review, saved a scheme and displayed the synthetic task without modifying its data. |
| Cross-platform diagnostics | [Full diagnostic 52441790367](https://github.com/fbincon/claude-code-statusline/actions/runs/52441790367) passed on the first attempt. The [aggregate](https://github.com/fbincon/claude-code-statusline/actions/runs/52441790367/job/162296914161) matched 67 original executions to the product tarball. All 7 installation targets, 28 Node 22/24 cases and 22 Claude host cases ran full histories across Linux, macOS and Windows. The acceptance artifact ID is `18119343783`. |

### Migration and recovery

The second volume transfer initially compared a new empty destination with the previous source snapshot. Each new destination now has its own empty baseline. We also reproduced an exit immediately after directory creation. Recording staging intent before creating directories lets rollback remove the verified empty folders and leaves the destination reusable.

On Claude Code 2.1.332 and 2.1.358, the CLI exited after the first or second marketplace change, before recording success. Editing unrelated permissions invalidated both recovery previews. A fresh review let resume complete the two remaining registrations or rollback reverse the two completed ones. No action ran twice. Caches, bindings and three opt-outs survived.

[Linux](https://github.com/fbincon/claude-code-statusline/actions/runs/52441790367/job/162229277369) and [macOS](https://github.com/fbincon/claude-code-statusline/actions/runs/52441790367/job/162229277347) reported case-sensitive and case-insensitive storage respectively. On Node 24.21.0 both passed the export, observation, interrupted directory creation and disabled Runtime checks.

### Package checks

An editor request for archive verification initially stopped at a metadata match. The corrected flow stages the archive and verifies the installed inventory. First entry can check a declined archive against the running inventory without a temporary npm installation. Approval still requires verified staging. The archive reader accepted all four earlier packages and checked all three available implementation source archives.

The baseline package could temporarily enable a disabled Runtime during reinstallation. On both hosts the current CLI refused this replacement with `runtime_disabled_refresh` during staged review. Even `--yes --replace-build` preserved the package and settings. Switching to `40903808` with a matching cache succeeded on both hosts. File bytes, modes, identities and the disabled binding stayed intact.

On Windows with npm 10.5.1, cancelling first entry left an archive handle open. Replaying the tar 6.2.1 file reader reproduced the leak. Parsing the verified bytes left no open handles with tar 6, 7 or 8. The first-entry journeys passed with npm 10.5.1 and 11.3.0. The revised fixtures verify long Unicode paths, short Windows paths, mandatory locks, independent clock samples and the original unmarked layout.

### Attempts and retries

On `40903808`, the [Windows ARM installation](https://github.com/fbincon/claude-code-statusline/actions/runs/52418033676/job/162150722629) timed out before the first visible frame of the slash command without color. The cause is unconfirmed. A [targeted retry](https://github.com/fbincon/claude-code-statusline/actions/runs/52418033676/job/162215170277) passed the complete terminal group using the original worker, compiled tests and candidate. The [aggregate](https://github.com/fbincon/claude-code-statusline/actions/runs/52418033676/job/162238153257) retained 66 original executions and used the single retry. No timeout or assertion was relaxed. The [independent Windows ARM install](https://github.com/fbincon/claude-code-statusline/actions/runs/52441790367/job/162229277301) passed on the first attempt with the final product commit.

The first local plugin probe counted unrelated host entries as managed plugins. The corrected probe checks the three managed IDs and verifies the other entries separately. A supplementary package probe initially passed `--json` during execution. It now uses that switch only for checks and previews. Both probes passed on both hosts.

The local scheduler stopped the separate full Native check and its serial retry on swap activity. The product check in that group passed. The same Native verifier completed on one CPU with the original source, candidate, host, 54 files, timeouts and assertions. It passed all 530 tests with no skips and the exact-host type check. Its source inventory, test list, counts and timeouts matched the independent Mod suite. A subsequent standalone run of the standard `official-full` profile also passed all 530 tests and the type check. Both stopped attempts remain recorded.

### Remaining limits

The optional Linux `ci:check` for the entire product diff stopped at admission. The projected 484 minutes exceeded the 360-minute limit for one maintenance job. The full product suite, installation smoke and platform diagnostics covered the product change.

The ten B languages retained the existing development fallback for 247 messages each. The separate release language check therefore remains incomplete. No paid model calls were made. Claude Code 2.1.296 does not emit exact declarations. No type-check pass is claimed for that host. The [six existing issue #96 gaps](../../testing.md#known-validation-gaps) remain unverified. Automated host sessions and PTYs do not establish physical acceptance. The Python archive and prior delivery records are unchanged. INSTALL-07 continues with INSTALL-05 and INSTALL-06.
