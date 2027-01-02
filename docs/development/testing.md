# Testing and acceptance

**English** | [简体中文](testing.zh-CN.md)

Select validation from the actual change and preserve each result's source and artifact identity. Ordinary PRs use local checks, with targeted diagnostics when a specific platform, runtime or host needs more evidence. [Impact checks](impact-checks.md) · [CI diagnostics and release gates](ci-maintenance.md) · [Development setup](README.md)

| Work | Required evidence |
| --- | --- |
| Documentation/templates | Accurate current behavior, bilingual agreement, working links/anchors/navigation, `docs:check` and whitespace checks |
| Images, recordings and demonstrations | Planned media checks plus readable output, matching installed package, input/configuration provenance and reproducible operations; [SHOWCASE-01](showcase.md) records this separately from documentation acceptance |
| Tools, tests, presentation or CI policy | The applicable local `ci:plan`/`ci:check` tasks, with actual package comparison for package-sensitive changes |
| Core behavior/runtime dependencies | Local product suite and any targeted diagnostics selected for the change |
| Terminal, physical or paid work | Explicitly scoped collection, source-bound reports and actual limitations; paid calls need an approved budget and shared ledger |

<a id="known-validation-gaps"></a>

Ordinary tests use isolated configuration and installation directories. Follow [candidate acceptance](#candidate-build-and-isolated-installation) for installed-package and host checks. Terminal, physical and paid scenarios have separate entry points. Record PTY reconstruction, operator observations and physical results separately. The six existing [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) remain unverified. Historical release decisions, including [v3.1.0](../releases/approvals/v3.1.0.json), retain their original scope; they are not passes for newer packages or exemptions from new failures.

Current native-capacity rules and applicable host checks are in [capacity and recovery](native-capacity.md). The [delivery index](history/README.md#delivery-records) links feature-specific evidence; counts in those records describe their named versions, not a fresh run against current main.

## Current TypeScript checks

The [CI execution and promotion policy](ci-maintenance.md#candidate-promotion-across-pr-main-and-tag) defines the release route. Package smoke runs on Linux x64, Windows x64, Windows ARM with x64 Node, and macOS Apple Silicon and Intel. Every target uses Node 22.0.0, and Linux also exercises 24.0.0. Linux, Windows and macOS exercise the Native and Runtime Mods on Claude 2.1.310. Claude 2.1.326 and 2.1.332 also exercise AgentRow on all three systems. Each applicable Mod must pass official tests, exact-build type checks and installed integration. Main exercises the original package on three systems.

The historical v2 coverage inventory lists 7 installation targets, 28 Node cases and 22 fixed host cases. Older receipts use the coverage inventory for their own source. [Historical coverage policy](../../tools/checks/ci-coverage.ts)

Choose the check that matches the behavior under review. Package smoke covers installation, configuration, rendering and uninstall. An official host check covers plugin validation, official tests, available declarations and integration with the installed candidate. Select Native capacity or history when the change needs that evidence. [Target selection](ci-maintenance.md) · [Native capacity](native-capacity.md)

Add a Native test to the owning Mod's test directory. The official host runner discovers matching test files and executes the cases registered in each file. An official window sample uses the fixture, license digests and expected count in `native_short`. Update those entries when the sample changes, and use the full official check to verify new Native coverage.

Run `npm run test:agent-rows -- --artifact TGZ --commit FULL_SHA --hosts DIR --output NEW_DIR` with official Linux executables named by exact version in `DIR`. The PTY probe starts real subagents with a loopback model service and verifies visible rows at the legacy, unsupported and Mod boundaries. A hosted AgentRow target such as `agent-rows/windows-2025/2.1.332` runs focused CLI, rendering and recovery tests plus official Mod checks with the installed candidate on the selected runner. Both use zero paid model calls.

The Linux AgentRow PTY probe includes five-agent refresh scenarios on 2.1.332. Use `--case refresh-natural-332`, `--case refresh-slow-332`, `--case refresh-token-332` or `--case refresh-hidden-332` for an individual run. For these cases, the probe records first custom paint and observes at least 20 seconds after the expected rows are ready, spanning at least three refresh periods. It checks for a native body after custom paint, mixed body styles, reappearing hidden rows and missing active rows. The slow and token cases confirm the intended batch timing from the trace. The token case requires a changed observation between the start and end of a batch under 150 ms. Keep the ANSI capture, monotonic times and replay offsets with the candidate receipt.

AgentRow uses strict plugin validation on 2.1.326 and 2.1.332. Their runtime validator reports TS5097 for explicit `.ts` imports in the Native and Runtime Mods and can miss the Native capacity test’s local host-version file. The checker accepts just these reproduced diagnostics, verifies the version file for the latter, and runs TypeScript against each host’s emitted declarations.

For maintenance, run `npm run ci:plan` and the applicable local `ci:check` tasks. For core changes, run `npm run check` and verify the relevant installed or host behavior. Record the environments and cases actually tested. [Impact checks](impact-checks.md)

Direct npm source checks use independent and serial groups. The independent group defaults to two workers. Set `STATUSLINE_TEST_WORKERS` to a positive integer up to the CPU parallelism available to Node. A setting of two also works when Node has one available CPU. The serial group runs one file at a time, and both groups run their full selected coverage. [Source runner](../../tools/typescript/test.mjs) · [Test grouping](../../tools/checks/test-responsibilities.ts)

When the local scheduler supplies a live worker grant for `full-product`, the source runner starts files as capacity becomes available. Each file has a separate process, home and temporary directory. The scheduler verifies the completed file inventory against the selected source and checks case events when that runner provides them. [Execution evidence contract](contracts.md#test-scheduler-contract)

On Windows the [real console tests](../../tools/migration/ts-04/test/native-launch.test.ts) put their test process in a private Job before opening a console. The last Job handle closes on process exit, terminating remaining helpers in that Job. The [parallel source runner](../../tools/typescript/parallel-source-tests.mjs) releases worker capacity when the test process exits. It retries a busy test directory within the fixture cleanup budget while other files run. It verifies removal of every private directory before reporting success. Persistent cleanup failures retain the affected test file and cause alongside any assertion failures.

Normal workflows do not launch Python. All 161 frozen cases and the three approved text differences remain; real Node contention, atomic writes, process termination and terminal restoration still run. Missing 2.1.296 declarations are not a typecheck pass. Full D06 measurement belongs to PERF-01; its historical FAIL remains.

Cleanup regressions use isolated temporary directories to verify previews, complete removal, repeated execution, symbolic-link boundaries, and preservation of source and historical records. Before a clean rebuild, use `npm run clean -- --dry-run` and `npm run clean`; see the [development guide](README.md#clean-compiled-outputs) for their scope.

### Source test discovery

Keep each ordinary Node test in the TypeScript project that owns the behavior and name it `<subject>.test.ts`. For a new npm workspace, register it in the root workspace configuration and lockfile as applicable. Add its TypeScript project to the build references and include its test directory in that project. Existing projects pick up new files through their configured inputs.

Run `npm run build` in the checkout and inspect `dist/typescript/test-inventory.json`. Look for the test's source path, compiled path and group. Use `unmapped` to distinguish missing project references from missing or ambiguous build outputs. `orphan_outputs` identifies compiled tests under the current output roots whose sources are gone. Compare the runner's selection with the inventory to check for unselected outputs. After deleting or moving tests, follow the [compiled-output cleanup procedure](README.md#clean-compiled-outputs) and rebuild before comparing the inventory or reusing outputs.

| Intended check | Where to verify the selection |
| --- | --- |
| Full source suite | Find the file in the `source` group. Run the applicable source suite and confirm the new case in its output. |
| Runtime or document tests | Check the `runtime` or `docs` group. Document tests use the `docs.test.ts` or `docs-*.test.ts` convention under `tools/checks/`, the `tools/checks/test/docs/` directory or an entry in `groups.docs`. |
| Fixed sample or targeted check | Verify the explicit source or compiled selection. Review references when moving or deleting a sample. |
| Official Native and installed acceptance | Use the [official host inventory](../../tools/acceptance/official-tests.ts) or [installed journey configuration](#installed-terminal-journey-selection) for the platform, host and candidate. |

For example, add `packages/renderer/test/layout.test.ts` under a new workspace and include it in a referenced project. Confirm that its actual compiled path appears in `source` after the build and that the case appears in the output from `npm run test`. If the workspace uses a different output directory, the inventory shows that project's path.

Ordinary source test files and cases grow through build discovery and the production test runner. A new standalone check can use a registered group and a supported runner. New runner, terminal or evidence behavior needs a corresponding integration. See the [external scheduler contract](contracts.md#test-scheduler-contract) and [naming checks](naming.md#automated-checks).

<a id="installation-file-checks"></a>

### Installation file checks

The [file rules](contracts.md#file-responsibilities) own the storage inventory. When adding a role, update the two contract tables and the affected readers, writers, watches and recovery checks. The document content tests verify the legacy and current paths in each guide against core.

The [maintenance tests](../../tools/checks/test/installation-coverage.test.ts) audit direct file effects in CLI persistence and in the platform layout, migration, storage measurement and editor handoff modules. Register both owned tree removal and calls to the shared configuration commit. Storage measurement stays read-only. Each registered refusal, compatibility and migration scenario needs an active test. Add the case ID in brackets at the beginning of the test title and register its file in the [installation coverage inventory](../../tools/checks/installation-coverage.ts). The audit detects missing registrations. Test execution verifies the behavior.

[Ordinary backup](../../packages/cli/test/ordinary-backups.test.ts) and [restore](../../packages/cli/test/backup-restore.test.ts) tests cover older formats, original directory identity, absence markers, permissions, source grants, deletion retries and interrupted publication. [Takeover tests](../../packages/cli/test/statusline-takeover.test.ts) distinguish third-party changes from product edits to shared fields. After migration, reinstallation or recovery, verify that a restore changes only the reviewed fields.

[Inventory](../../packages/cli/test/storage-inventory.test.ts), [package history](../../packages/cli/test/package-storage.test.ts) and [cache](../../packages/cli/test/storage-cache.test.ts) tests compare the actual directories before and after cleanup. Add a reference, an executor whose exit is unconfirmed or a foreign file and confirm that protected items survive. Remove rebuildable data and exercise its original writer. [CLI and editor protocol tests](../../packages/cli/test/storage-command.test.ts) use the same review to prove that both reject a stale revision.

[Target](../../packages/cli/test/configuration-target-summary.test.ts), [report](../../packages/cli/test/diagnostic-report.test.ts) and [source](../../packages/cli/test/source-diagnostics.test.ts) checks cover editing user defaults under a bound profile, an invalid runtime root, missing versus zero values, project scope and session waits. Check both successful and failed shareable reports against the allowed fields.

After building, run the [export](../../packages/cli/test/export-target.test.ts), [observation](../../packages/cli/test/source-observation-storage.test.ts), [backup root](../../packages/cli/test/ordinary-backups.test.ts) and [runtime alias](../../packages/cli/test/storage-cache.test.ts) tests on both kinds of storage. Set `STATUSLINE_TEST_STORAGE_ROOT` to a writable, isolated fixture directory. Set `STATUSLINE_TEST_STORAGE_CASE` to `sensitive` or `insensitive` to require the corresponding lookup behavior. The tests check their actual directories. Without those variables they use the temporary directory and report the observed behavior.

```bash
node --test packages/cli/dist/test/export-target.test.js packages/cli/dist/test/source-observation-storage.test.js \
  packages/cli/dist/test/ordinary-backups.test.js packages/cli/dist/test/storage-cache.test.js
```

The [repair tests](../../packages/cli/test/preference-repair.test.ts) exercise the review token, concurrent edits, process exit and recovery. Compare raw bytes, permissions and file presence as well as status and reason. Include lock files, probes and backup directories in refusal checks. The installed suite repeats the main refusal and repair paths and checks protection of the actual npm launcher.

The [layout tests](../../packages/cli/test/migration-layout.test.ts) exercise conflicting copies, interruption and recovery, repeated migration and a return to the legacy layout. The file starts CLI subprocesses and interrupts them at checkpoints. It runs in the serial group during manual source checks and supervised acceptance. Verify that preview and refusals leave the selected configuration and any external runtime intact. Compare original bytes, modes and absence, and confirm the active layout and journal state after resuming or rolling back. Check that the preserved usage ledger and its deduplication pages agree after replaying the same transcript. The [journal tests](../../packages/cli/test/layout-recovery.test.ts) verify old and current transactions and reconcile a host operation from observed state.

Interrupt publication immediately after the first marketplace or external runtime directory appears, before creating the staging file. Rollback must leave the original source intact and the destination reusable. Introduce an unrelated file and verify that recovery refuses to remove it.

The [package identity tests](../../packages/cli/test/package-identity.test.ts) cover a running installation under a non-default prefix, same-version builds with different inventories and multiple Claude directories sharing a prefix. The [integration review tests](../../tools/migration/ts-04/test/install-review.test.ts) exercise a skill-only repair, explicitly disabled plugins and the evidence that distinguishes loading from first use. In an actual host session, verify that each explicitly disabled plugin stays disabled through reinstall, removal followed by reinstall, and restart. Confirm that integration changes stay in the selected Claude directory. Record mock-host, installed PTY and real host results separately. [Installation acceptance](development-plan.md#install-07)

Hold a prefix lock or leave a package transaction pending, then attempt to connect a second Claude root. Check that neither a registration nor a new configuration directory appears. Only the integration worker recorded for the matching transaction can continue under its existing lock. Repeat the build comparison with a missing Node executable and an intact bound package. In the [terminal check](../../tools/migration/ts-04/test/editor-pty.test.ts), cancel the default migration prompt, edit the source during confirmation and finally approve a new review.

The disabled-refresh case models an interruption before Claude restores disablement. Verify that Runtime accepts no observation writes and schedules no automatic refresh, Native records no new session evidence, and Agent Rows leaves the host's rows alone. Check that explicit Runtime disablement still blocks late observations after recovery and that a refresh of another plugin leaves Runtime available.

The [package transition tests](../../tools/migration/ts-04/test/mod-transition.test.ts) use a target with the same version and layout support but no protection for disabled Runtime callbacks. Check both matching and stale caches, a missing registration and a host change after review. An offline refusal preserves the files and modes. A matching disabled registration must survive without reinstallation.

The [installation review tests](../../tools/migration/ts-04/test/install-review.test.ts) use Claude Code’s v2 registry, where each key under `plugins` identifies a plugin. Cover absent and matching inline IDs, conflicting IDs, duplicate rows and foreign scopes. When the [actual host](../../tools/migration/ts-04/test/installed-driver.ts) writes a v2 registry, preview the installation again after first install. Verify registration, source and cache matches, no planned replacement of plugins or session evidence, and unchanged registry, settings and evidence bytes and modes.

The [first-entry tests](../../packages/cli/test/first-entry.test.ts) use a portable archive larger than one parser chunk, with a long Unicode path. Check the inventory and entry order, reject duplicate entries and same-version build changes, and verify that cancellation removes the download directory. A change made after confirmation starts must block installation. Use an exited child with a recorded process identity for stale sessions. On Windows, compare lock-file contents before acquisition and after release because the held byte range excludes reads.

The [installed host probe](../../tools/migration/ts-04/host-smoke.ts) locates controls in the visible terminal cells. It opens and cancels a source permission review, saves a complete display scheme and reads a synthetic task for the isolated Claude session. The source registry and task bytes and modes must survive unchanged. The probe uses no paid model calls.

<a id="candidate-build-and-isolated-installation"></a>

### Build and install an isolated candidate

Use the [pinned development toolchain](README.md#prepare-a-development-environment) and select the full commit SHA. Run from the repository root. The output directory must be new.

```bash
SOURCE_COMMIT=$(git rev-parse HEAD)
CHECK_ROOT=$(mktemp -d)
npm run candidate:build -- --commit "$SOURCE_COMMIT" --output "$CHECK_ROOT/candidate"
```

The build exports the selected Git tree, checks its file inventory and blob identities, then builds in two independent directories with locked dependencies and empty npm caches. The two package tarballs must match byte for byte. Build dependencies require network access. Keep the candidate tgz, the source archive, `build-manifest.json` and `SHA256SUMS` together under their generated names. Field-level release asset schemas are in the [release guide](../RELEASING.md#release-asset-schemas). Set `CANDIDATE_TGZ` to the absolute path of the generated candidate package.

The [packer](../../tools/build/pack.ts) can restart an interrupted registry download from byte zero within the original deadline. It uses the same locked URL and verifies the complete archive against the lockfile. Certificate failures, redirects, HTTP errors and integrity mismatches stop packaging. Keep failed attempts separate and choose a new output directory for another build.

The [candidate verifier](../../tools/build/verify.ts) compares the installation declarations with the [source modules](../../tools/build/model.ts) and compiled files for that archive. Check the earlier package without layout support, the intermediate builds with layout support and the current build with Runtime callback protection. Removing a required module or a declaration must fail verification, even when the package inventory is updated.

```bash
CANDIDATE_TGZ="/absolute/path/to/the/generated-candidate.tgz"
npm run candidate:verify -- --artifact "$CANDIDATE_TGZ" --commit "$SOURCE_COMMIT"
```

The engineering package is `@fbincon/statusline-ts05-candidate` with version `0.0.0-ts05.g<12-character-commit>`. Its application version is recorded separately in `candidate.json`. Use a temporary prefix, empty npm cache and explicit Claude configuration directory for manual checks.

```bash
npm install --prefix "$CHECK_ROOT/prefix" --cache "$CHECK_ROOT/npm-cache" \
  --offline --ignore-scripts --no-audit --no-fund "$CANDIDATE_TGZ"
CANDIDATE_JS="$CHECK_ROOT/prefix/node_modules/@fbincon/statusline-ts05-candidate/bin/claude-statusline.js"
node "$CANDIDATE_JS" --version
node "$CANDIDATE_JS" install --config-dir "$CHECK_ROOT/claude-config" --dry-run
```

In PowerShell, assign absolute paths to the equivalent variables and invoke the installed JavaScript entry with `node`. For integration testing, bind the matching Node executable and JavaScript entry. Inspect pending transactions with `doctor` and `recover --dry-run` against the same test configuration. See [installation and recovery](contracts.md#candidate-installation-and-recovery).

New candidates carry `dependency_manifests: "sanitized"`. Both verifiers reject scripts in all ten bundled dependency manifests on marked artifacts. Historical packages without the marker retain their original verification rules. The release smoke runs the verified tarball through real `npx` with lifecycle scripts enabled and an empty cache and prefix. It confirms the first-entry review, opens setup, cancels without writing user settings, removes the cache and renders through the persistent bin. On Windows, PowerShell 5.1 invokes the selected runtime’s npx CLI in a real console. The published exact-version and channel checks also run a read-only `npx` review with scripts enabled for marked packages.

For full installed acceptance, build a local archive with the product name. First entry through npm and upgrades from historical versions both depend on that identity. The `public` option selects the local package name and version without publishing anything.

```bash
npm run candidate:build -- --channel public --commit "$SOURCE_COMMIT" --output "$CHECK_ROOT/product"
CANDIDATE_TGZ=$(find "$CHECK_ROOT/product" -name '*.tgz' -type f)
npm run candidate:verify -- --artifact "$CANDIDATE_TGZ" --commit "$SOURCE_COMMIT"
```

For acceptance, pass the same artifact and commit to each runner, with a fresh report path for each platform and fixed host. Replace the example host path with the selected Claude executable. The installed runner uses an isolated prefix and configuration with lifecycle scripts disabled. Official-host checks record the exact host and the availability of matching declarations.

```bash
npm run test:installed -- --artifact "$CANDIDATE_TGZ" --commit "$SOURCE_COMMIT" \
  --report "$CHECK_ROOT/installed.json"
CLAUDE_HOST="/absolute/path/to/fixed-claude"
npm run test:mods -- --artifact "$CANDIDATE_TGZ" --commit "$SOURCE_COMMIT" \
  --report "$CHECK_ROOT/mods.json" --claude "$CLAUDE_HOST"
```

On Linux, the preset journey checks both installed editors in English and Simplified Chinese, including changes to the preview width, staging, undo, saving a separate copy and reopening the saved target.

```bash
npm run capture:native-capacity -- --editor-usability presets --artifact "$CANDIDATE_TGZ" \
  --commit "$SOURCE_COMMIT" --claude "$CLAUDE_HOST" --output "$CHECK_ROOT/presets"
```

The icon preset journey checks the installed editors' first-install style, cancelled previews, saved personal glyphs, reopening and restoring inheritance in English and Simplified Chinese.

```bash
npm run capture:native-capacity -- --editor-usability icon-presets --artifact "$CANDIDATE_TGZ" \
  --commit "$SOURCE_COMMIT" --claude "$CLAUDE_HOST" --output "$CHECK_ROOT/icon-presets"
```

The main session label style journey checks text and both colors in the installed editors with the same host and artifact. It covers preview, cancel, save, reopen and restoring the inherited fields and compatible disk format. It uses isolated configuration and makes no model request.

```bash
npm run capture:native-capacity -- --editor-usability scope-label-style --artifact "$CANDIDATE_TGZ" \
  --commit "$SOURCE_COMMIT" --claude "$CLAUDE_HOST" --output "$CHECK_ROOT/scope-label-style"
```

Run the installed restore and cleanup journey and the input diagnosis journey separately. On Linux use the same candidate and real Claude host for Native and external TUI sessions in English and Simplified Chinese. Cancel, modify the target with a second process, review again, apply and read the files back. Check the input source, draft and padding against the capture.

```bash
for journey in storage-recovery diagnosis; do
  npm run capture:native-capacity -- --editor-usability "$journey" --artifact "$CANDIDATE_TGZ" \
    --commit "$SOURCE_COMMIT" --claude "$CLAUDE_HOST" --output "$CHECK_ROOT/$journey"
done
```

Use targeted diagnostics if the change needs another platform or fixed host. Record actual checks, platform and runtime identity, package hash, limitations and any intentional skips. A local candidate report provides evidence for its own execution. [Diagnostic and release evidence rules](ci-maintenance.md)

### Installed terminal journey selection

The [installed journey declaration](../../tools/testing/installed-journeys.json) describes suite IDs, available editors and languages, supported platforms and default cases. For a new case using an existing action, update the suite and platform selection, then run it with the matching candidate and host. The `--editor-usability` option selects a suite and `--only-case` selects an individual case. Exercise the actual collector when extending an action.

Check the reported checkpoint IDs and their order against the selected journey. Keep the terminal output, candidate and host identity, exit status and cleanup evidence with the case result. Record automated PTY or ConPTY evidence and physical observations separately.

### Installed Native task journey on Windows

The Windows x64 PTY collector runs the English `native-en-tasks` case in a Windows pseudo console (ConPTY). It installs the candidate in an isolated prefix, uses an isolated Claude configuration, and opens `/statusline-task` in the selected Claude executable. The journey exercises automatic and manual refresh, task and subagent selection, and source inspection. This collector's other journeys remain available on Linux.

Use the compiled checkout for `$SOURCE_COMMIT`, the matching `$CANDIDATE_TGZ`, the absolute path to the fixed Claude executable in `$CLAUDE_HOST`, and a new output directory in `$PTY_OUTPUT`. Submit the runner through the local test scheduler where one is configured.

```powershell
node dist/typescript/tools/acceptance/native-capacity-pty.js --artifact "$CANDIDATE_TGZ" --commit "$SOURCE_COMMIT" --claude "$CLAUDE_HOST" --output "$PTY_OUTPUT" --editor-usability tasks --only-case native-en-tasks
```

Keep the raw terminal capture and original report with the source commit, candidate and host digests. Check that the report records zero model calls and that the ConPTY process group and output pipe were cleaned up. This is automated terminal evidence for the selected case. Record physical and operator acceptance separately.

The Windows task check waits separately for successful preference and report reads using each backend process's 30-second budget. It then checks the completed redraw, including the end of the loading state. A Native callback timeout in the Claude debug log fails the journey even if the data arrives later. Keep the original failure and its terminal capture for comparison.

### Terminal, physical and paid acceptance

- Run `acceptance:terminal` for explicitly selected interactive scenarios with isolated settings and a source-bound report. Record the operator's observations separately from automated PTY checks. [Terminal runner](../../tools/acceptance/terminal.ts)
- Use `acceptance:power` before and after an actual operator-initiated suspend or reboot. Record the event, host and observed outcome. [Power runner](../../tools/acceptance/power.ts)
- Run paid scenarios only with explicit scope, budget and a shared ledger. The paid runner requires `--run-real-calls` for new model requests. Preserve failed, retried and uncertain calls with their reservations. [Paid runner](../../tools/acceptance/paid.ts)
- Use the separate `reference:verify` procedure to reproduce the historical Python baseline. [Frozen Python archive](../../archive/python/README.md)

### Installed language combinations

The candidate exercises every registered UI/output language pair. Each UI language gets a driver that calls the installed CLI entry function. For each output language the driver checks the bytes before and after preview, applies the original revision, then reopens the saved configuration in a fresh process and renders at 120 columns. One pair per UI language uses real CLI pipes for all six operations. Together those cold pairs cover every UI and output language. With twelve languages the suite checks all 144 pairs with at most 231 candidate Node starts.

Select a language comparison target on the harness branch, such as `language/windows-11-arm/22.0.0`. The workflow builds one candidate from the dispatch commit for all selected targets. To replay the historical #198 measurement, use the [original v3.16.1 harness and its pinned input](https://github.com/fbincon/claude-code-statusline/blob/6912addf3b0b7001118805b1c674014637a23e7d/.github/workflows/ci.yml#L738-L846) in a separate checkout. Its package and editor protocol must match. Each selected runner alternates the baseline and current drivers in three pairs and retains all samples, the package and harness identities, launch counts and semantic results. The resulting report covers the installed language case. [Target selection](ci-maintenance.md) · [v3.16.1 delivery record](history/deliveries/runtime-source-save-fixes.md#final-release)

## Release approval and CI routing

The release and CI regression suites cover adding a version through data only, migration of all historical registrations, immutable-source registry/decision hashes, invalid or missing approval, and expired/mismatched evidence. Retry ordering also covers smaller IDs on later uploads, missing/tied timestamps and blocking an invalid newest artifact. Isolated Git merge/tag fixtures and mocked Actions archives exercise the production PR → main → tag selectors, original artifact identities and three-smoke aggregation. Approval, build, acceptance and trust-rule edits still change the source-bound policy digest, but equivalent accepted merges reuse the matrix. Tests cover product/generated inputs, new acceptance and screenshot tools, CI observation, release notes, dependencies, workflow/build/validator changes, batch ancestry, rewritten commits, head/base/tree mismatches and latest-run failures. The independent-verifier fixture replaces HEAD validators with no-ops while the frozen base rejects tampered bytes; workflow assertions require this check before restoration/promotion. Original job IDs, names, times and attempts are checked against Actions. Manual diagnostics record engineering results under their own execution identities. These fixtures create no repository release/tag and make no network or model calls. `npm run check` includes them; the release PR matrix and main three-platform smokes provide actual platform acceptance for releases; focused main/tag/npm regressions remain separate from that matrix. See [CI routes](ci-maintenance.md#release-data-and-acceptance-policy).

## Git, terminal and package transactions

The v3.15.0+ installed-acceptance contract requires 27 check categories (26 for earlier versions), including Git policy, shared terminal capability, persistent first entry, explicit version management and the i18n workflow. Windows receipts include fifteen environment cases and nine real shell/entry combinations; environment simulation alone does not establish shell launch acceptance. See [implementation and diagnostic evidence](history/deliveries/m8-m9-delivery.md).

The Windows [shell tests](../../tools/acceptance/editor-shells.ts) use `TS04_GIT_BASH` when set. Otherwise they check the standard Git for Windows installation and then Git's `bin` or `cmd` directories on `PATH`. A custom installation must include Git Bash and `usr/bin/cygpath.exe`.

Package tests use temporary prefixes and configuration directories, a controlled loopback registry and real npm with lifecycle scripts disabled. They verify the public v3.7.0 archive digest before roundtrips, interruption and separate restoration. `TS06_LEGACY_370_ARTIFACT` may point to an already downloaded copy; the same digest check still applies. Runtime and official-host receipts must include every operation result. These tests do not change the developer's ordinary Claude configuration or make model calls. Current publication requirements are in the [release guide](../RELEASING.md#current-typescript-publication).

For a memory-constrained local run, set `STATUSLINE_TEST_WORKERS=1` to run the independent 3.7.0 and 3.8.0 installation histories one at a time. Full history still covers both archives with the same deadlines. Windows already runs these histories sequentially. GitHub Actions retains its platform-specific schedule.

On Claude Code 2.1.326 and 2.1.332, the [historical bootstrap](../../tools/acceptance/version-management/legacy-bootstrap.ts) requires the unmodified 3.7.0 and 3.8.0 installers to reproduce their local plugin refusal. A short history uses 3.8.0 only. The test records the original exit code 2, checks both marketplaces strictly, then compares the strict and ordinary validation reports for each bundled plugin. Only the reviewed TS5097 locations and directory metadata findings are accepted. The candidate’s target installer previews the initial integration and installs the two plugins on that same host. No package downgrade runs during this setup. The test verifies installed archive bytes and reads back both live bindings before continuing the normal upgrade and rollback. A passing `legacy_bootstrap` records successful recovery. Direct installation by those old CLIs remains incompatible. Other fixed hosts still require a successful original installation.

Run the `plugin-recovery` CI diagnostic on the release source to replay the unfinished 3.16.4 update on Windows x64. It installs the checksum-pinned 3.16.3 package with Claude Code 2.1.322 and switches to 2.1.330 for the failing update, recovery from the independently installed candidate, upgrade and clean install. Compare the report's source and package digest with the release candidate before using the result.

The versioned evidence tests reconstruct coverage in temporary Git repositories. They exercise v1 and v2 product sources through maintenance commits, tag verification and the npm evidence reader. Tests change the source epoch, history depth, original attempt and individual stage receipts, and require rejection. A fragment must identify the runner and the package, Node, npm and applicable Claude binaries used for its actual assertions.

On Windows ARM, select the installed package, installed language or history check with x64 Node. For official-host history, select the fixed Claude build and the history depth. Inspect the report and phase timings. Retrying a failed job keeps the other jobs' original execution identities. Record diagnostic evidence with the exact checks that ran. [Targeted diagnostics](ci-maintenance.md)

Use a clean checkout per fixed host when running official Mod diagnostics locally. A previous host can leave ignored declarations under the plugin’s `.claude-plugin/types` directory. Record the exact host and declaration headers before accepting its type or test results. [Measured samples](ci-efficiency.md)

<a id="acceptance-receipt-envelope"></a>

## Acceptance receipts

Promotable, CI-bound evidence may carry the shared acceptance envelope. The envelope is additive: existing formats such as `ci-fragment` schema 2, `impact-product` schema 1 and release bindings remain authoritative and are not wrapped or replaced. Local diagnostics and draft reports may keep their own formats and must not be promoted.

```json
{
  "schema_version": 1,
  "kind": "acceptance-envelope",
  "status": "pass",
  "producer": { "kind": "showcase fixed samples" },
  "source": { "commit": "<40-hex>", "files_sha256": "<64-hex>", "tree": "<40-hex>" },
  "artifact": { "sha256": "<64-hex>", "filename": "...", "version": "..." },
  "runtime": { "node": "...", "node_sha256": "<64-hex>", "platform": "...", "arch": "...", "os_release": "...", "host": null },
  "checks": [{ "name": "...", "status": "pass", "detail": "..." }],
  "limitations": ["..."]
}
```

`source.commit` and `source.files_sha256` identify the accepted source; `tree` is optional. `artifact` may be `null` when no packaged artifact exists. `checks` must be non-empty, use unique names, use `pass` or `skip` statuses and include at least one `pass`. Each `limitations` entry must be non-empty, and the array must contain at least one entry. Unknown extension keys are allowed, and `produced_at` is optional.

`createAcceptanceEnvelope` and `validateAcceptanceEnvelope` live in `tools/checks/receipt.ts`. The `mods`, `showcase` and `editor-capture` acceptance scripts attach this field on their eligible success paths: their existing top-level receipts are unchanged and carry the envelope as an additive field. `official-tests` remains a CI-bound receipt with its own schema and validators; adopting the envelope there is a later additive change with a compatibility test.

<a id="acceptance-receipt-producers"></a>

## Acceptance receipt producers

Every non-test top-level TypeScript module under `tools/acceptance` has one registered role. The authoritative registry is the `ACCEPTANCE_PRODUCERS` constant in `tools/checks/acceptance-producers.ts`; the two tables below are checked projections. A new, removed or reclassified module must update the constant and both language tables in one change.

A new or changed release-promotable producer must add the nested `AcceptanceEnvelope` from [Acceptance receipts](#acceptance-receipt-envelope) to its successful report. Fail, diagnostic, manual, paid and physical paths must not carry a pass envelope; demonstration producers may carry it only when their registry entry is `adopted`, as `showcase` and `editor-capture` do. Existing `planned` entries are grandfathered until their next substantive change; new producers cannot use `planned`. `physical` remains `blocked-reader-first` until the promotion readers accept a new fragment schema. Deliberate reclassifications that change a fixed exception must also update `validateKnownExceptions` and, for `planned`, `PLANNED_ALLOWED`.

The strict CI evidence formats remain authoritative and are outside this registry: `ci-fragment` schema 2 exact top-level keys and exact `PhysicalIdentity`, `ci-section-evidence` exact report sections, release and evidence exact receipt sets, the `official-tests` schema embedded in `mods.json`, the `integration-smoke` schema 1 report and the legacy `runtime.json` readers. The registry classifies source files only; it does not duplicate coverage-plan obligations, producer or job identities, receipt file sets or release bindings.

Roles: `producer` owns a primary receipt; `diagnostic` writes a non-promotable diagnostic report; `helper` provides shared in-memory logic; `wrapper` adapts a process or section; `driver` prepares fixtures or capture data.

Evidence classes: `complete-acceptance` is full PR candidate evidence; `additional-smoke` is integration or release smoke that is not complete PR acceptance; `official-host` is fixed-host evidence; `demonstration` is documentation or demo evidence; `diagnostic` is non-promotable diagnostics; `manual`, `paid` and `physical` are operator, paid and physical evidence; `legacy` is legacy v1 evidence; `none` means no acceptance evidence.

Envelope statuses: `adopted` emits the nested envelope; `planned` is a grandfathered promotable producer not yet adopted; `embedded-via-parent` is an in-memory receipt persisted by a parent; `blocked-reader-first` is blocked by an exact-key reader; `diagnostic-opt-out`, `manual-opt-out` and `not-applicable` are explicit non-adoption states.

Validation paths: `ci` is a CI matrix or worker; `official-host` is a fixed official host; `local` is a local or offline run; `manual` is a manual or PTY capture; `paid` is a paid run; `physical` is operator physical evidence; `none` means no acceptance output.

Primary outputs are stable identifiers for the persisted receipt or report; logs, fixtures and media are not enumerated.

The registry is blocking: `npm run docs:check` and `npm run check` fail on drift, and `tools/acceptance/test/acceptance-producers.test.ts` covers the acceptance-family scoped route. Keep the machine columns identical in both languages; `Notes` may be translated. Do not use `|` inside a table cell.

<!-- acceptance-producers:start -->
| File | Role | Primary outputs | Promotable | Evidence class | Envelope | Validation | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `agent-rows.ts` | `diagnostic` | `receipt.json` | no | `diagnostic` | `diagnostic-opt-out` | `manual` | Fixed official Linux hosts draw subagents in a PTY using an installed package and a loopback provider. |
| `artifact.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | In-memory artifact identity binder; no acceptance receipt. |
| `budget.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Paid-call ledger reserve and settle helper; not an acceptance receipt. |
| `budgets.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Deadline and phase budget constants. |
| `diagnostics.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Bounded sanitized log writer. |
| `editor-capture.ts` | `producer` | `editor-capture.json` | no | `demonstration` | `adopted` | `manual` | Manual PTY editor-cell reconstruction; nested envelope; demonstration only. |
| `editor-shells.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Windows editor shell command and environment builders. |
| `first-entry.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Child-program first-entry journey helper. |
| `fixture-processes.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Process ownership and termination helpers. |
| `git-policy.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Child-program Git policy helper. |
| `historical-inputs.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Checksum-pinned historical tarball preparation; CI input, not a receipt. |
| `historical-releases.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Archived release digest registry. |
| `install.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Isolated installation fixture. |
| `installed-admission.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Installed budget admission helper. |
| `installed-case.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Installed node:test case registration. |
| `installed-commands.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Installed command fixtures. |
| `installed-language-process.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Fork and IPC worker supervisor. |
| `installed-language-worker.ts` | `wrapper` | none | no | `none` | `not-applicable` | `none` | Copied installed-language worker. |
| `installed-language.ts` | `diagnostic` | `installed-language-sample` | no | `diagnostic` | `diagnostic-opt-out` | `ci` | Optional non-promotable language journey report. |
| `installed-plan.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Installed phase and selection plan. |
| `installed-supervisor.ts` | `diagnostic` | `events.jsonl` | no | `diagnostic` | `diagnostic-opt-out` | `local` | Watchdog and supervisor; writes promotable:false phase events. |
| `installed.ts` | `producer` | `installed.json` | yes | `complete-acceptance` | `planned` | `ci` | Normal mode promotable; diagnostic-pattern mode writes fail and is non-promotable. |
| `integration-smoke.ts` | `producer` | `smoke.json` | yes | `additional-smoke` | `planned` | `ci` | Required additional three-platform smoke; not complete PR acceptance. |
| `language-budget.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Language deadlines and admission. |
| `language-comparison.ts` | `diagnostic` | `installed-language-comparison` | no | `diagnostic` | `diagnostic-opt-out` | `ci` | CI language diagnostic; promotable:false. |
| `mod-types.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Host declaration preparation; writes metadata, not a receipt. |
| `mods.ts` | `producer` | `mods.json` | yes | `official-host` | `adopted` | `official-host` | v1 mods evidence and v2 official-host sections. |
| `native-capacity-pty.ts` | `producer` | `pty-reports` | no | `manual` | `manual-opt-out` | `manual` | Manual PTY capacity capture; documentation evidence. |
| `native-capacity.ts` | `producer` | `mods.json:capacity` | yes | `official-host` | `embedded-via-parent` | `official-host` | In-memory capacity receipt persisted in mods.json. |
| `native-stability.ts` | `producer` | `native-stability.json` | yes | `official-host` | `embedded-via-parent` | `official-host` | Transient stability report embedded in the physical fragment. |
| `official-tests.ts` | `producer` | `mods.json:official_tests` | yes | `official-host` | `embedded-via-parent` | `official-host` | In-memory official-test batches persisted in mods.json; its own schema remains authoritative. |
| `paid-evidence.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Paid evidence validators. |
| `paid.ts` | `producer` | `paid-ledger` | no | `paid` | `manual-opt-out` | `paid` | Operator paid acceptance; requires budget and shared ledger. |
| `phase-budget.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | In-memory phase receipt builder. |
| `physical-budgets.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Physical budget calculations and preflight. |
| `physical-sections.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | In-memory section orchestrator; persists through physical.ts. |
| `physical.ts` | `producer` | `fragment.json` | yes | `complete-acceptance` | `blocked-reader-first` | `physical` | Exact-key fragment; reader-first schema migration required before envelope adoption. |
| `power-evidence.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | OS power evidence validators. |
| `power.ts` | `producer` | `power-observation` | no | `physical` | `manual-opt-out` | `physical` | Operator suspend/reboot evidence; cannot be automated. |
| `render-capture.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | PNG and JSON capture sidecar; not an acceptance receipt. |
| `runtime-shared.ts` | `producer` | `runtime.json` | no | `legacy` | `not-applicable` | `local` | Legacy v1 shared-runtime producer; no in-repo caller; runtime.json still accepted by legacy readers. |
| `runtime.ts` | `producer` | `runtime.json` | no | `legacy` | `not-applicable` | `local` | Legacy v1 runtime producer; no in-repo caller; runtime.json still accepted by legacy readers. |
| `scoped-test-files.ts` | `wrapper` | none | no | `none` | `not-applicable` | `none` | Scoped test-file worker inside the supervisor. |
| `setup-appearance-capture.ts` | `producer` | `samples.json` | no | `manual` | `manual-opt-out` | `manual` | Manual setup and appearance capture; documentation evidence. |
| `setup-appearance-driver.ts` | `driver` | none | no | `none` | `not-applicable` | `none` | Installed-renderer sample driver; writes fixtures, not a receipt. |
| `short-history.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Short-history observer. |
| `showcase-driver.ts` | `driver` | none | no | `none` | `not-applicable` | `none` | Showcase sample-data driver; writes fixture data, not a receipt. |
| `showcase-journeys.ts` | `producer` | `journey-receipt.json` | no | `manual` | `manual-opt-out` | `local` | Manual journey recording; may persist in-progress and failed states. |
| `showcase-operations.ts` | `producer` | `summary.json` | no | `manual` | `manual-opt-out` | `manual` | Manual operations walkthrough; writes a failure summary when the run fails. |
| `showcase-paid.ts` | `producer` | `receipt.json` | no | `paid` | `manual-opt-out` | `paid` | Paid showcase capture; never runs in CI. |
| `showcase-replay.ts` | `producer` | `replay-receipt.json` | no | `manual` | `manual-opt-out` | `local` | Offline replay; pass-only result written at the end. |
| `showcase.ts` | `producer` | `receipt.json` | no | `demonstration` | `adopted` | `manual` | Fixed-sample demonstration; nested envelope; not CI or release evidence. |
| `supervised-node.ts` | `wrapper` | none | no | `none` | `not-applicable` | `none` | stdout and stderr file-tail process wrapper. |
| `task-fixture.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Task-store fixture writer. |
| `task-input-pty.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | PTY task-input journey. |
| `terminal-evidence.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | Terminal evidence assessor. |
| `terminal.ts` | `producer` | `interaction.json` | no | `physical` | `manual-opt-out` | `physical` | Operator real-terminal evidence; cannot be automated. |
| `trace-process.ts` | `wrapper` | none | no | `none` | `not-applicable` | `none` | Optional diagnostics preload. |
| `version-management-official.ts` | `producer` | `version-history` | yes | `official-host` | `embedded-via-parent` | `official-host` | Transient history and version report embedded in the physical fragment. |
| `version-management.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | In-memory version and history builder; temporary traces only. |
| `windows-shell.ts` | `helper` | none | no | `none` | `not-applicable` | `none` | In-memory PowerShell readiness receipt. |
<!-- acceptance-producers:end -->

## Installed performance experiments

[PERF-01](history/performance/perf-01.md) owns the separately identified installed TS-to-TS
method. Use artifact-mode `benchmark`/`benchmark:compare`; the legacy workspace
worker remains descriptive and is not installed-command timing. Counters run
separately from timed samples; cold/append preparation restores the whole usage
index. Linux GNU time records fresh-child peak RSS. Product correctness is the
hard gate; its recorded result does not require a minimum speedup or a Python-budget pass.

<a id="render-performance"></a>

### Repeated status line callbacks

Choose a performance target on the branch under review, such as `performance/macos-15`. The workflow builds public-format artifacts for the fixed baseline and the selected commit. Each selected runner compares both packages in both orders, using the same Node and Git for each pair. [Target selection](ci-maintenance.md) · [Baseline source](https://github.com/fbincon/claude-code-statusline/commit/09ceaca6cb2c530f6f6e58e90ef3b4f68ae0000d)

The [measurement entry](../../tools/benchmarks/render-refresh.ts) runs an installed command with synthetic input. It measures individual events and 1, 2, 3 and 5 second schedules. Each phase checks the actual branch, changes, commit difference and exact token counts. A branch switch and transcript append separate the two phases. Compare command latency, time to the first complete frame and how often all current fields appeared. The final frame must match, and complete output must agree between packages.

For periodic callbacks the baseline-first round changes the fixture immediately after a return. The candidate-first round changes it halfway through the remaining gap to the next callback. Compare each pair separately. A worker started by the preceding frame can finish on either side of that change. The report separates the wait for the first callback from its runtime, counts current and previous values by field, and records the callback where each field first became current. Git cache timestamps describe a separate observation after the change or callback. They do not prove which sample a callback read.

Each runner saves `report.json`. A separate instrumented run counts Node process starts, exits, CPU and peak RSS, and observes Git starts and exits. Node CPU excludes Git, Claude Code and the terminal. Measure visible clock changes and host cancellations separately with an installed terminal session. Timing differences are diagnostic. Check the output and cleanup results even when the command gets faster.

### Future performance reports

New performance reports use this structure. The five historical reports linked from the [performance index](history/README.md#performance-reports) remain frozen; do not rewrite them.

```markdown
# <Report title>

- **Status:** proposed, running, completed or failed.
- **Baseline source:** exact source commit/tree and the accepted baseline identity.
- **Artifact identity:** package and source hashes, Node/runtime and host identity.
- **Method:** benchmark command, scenario, sample count and warm/cold preparation; link PERF-01 for the installed method.
- **Results:** separate timed samples from counters; record actual values and the raw report path.
- **Limits:** missing hosts, skipped cases, measurement uncertainty and non-comparable data.
```

## External TUI product regressions

The TUI package owns pure rendering/state regressions without importing the CLI. Tests assert complete separator styling, exact labels and literal values, context-specific key hints, Unicode clipping and pending-edit markers across all registered languages, seven sizes and four color depths. Existing migration-named backend/PTY tests retain their responsibility ledger. Current protocol and save boundaries are in [transport and response envelopes](contracts.md#transport-and-response-envelopes) and [revision and transactions](contracts.md#revision-and-transactions); installed captures and delivery evidence are preserved in the [external TUI parity](history/migration/external-tui-parity.md) and [regression](history/migration/external-tui-regressions.md) records. Reconstructed cells do not establish human desktop or power acceptance.

## Historical Python and migration-stage records

[Historical acceptance records](history/acceptance-records.md) preserve the original commands, stage conclusions and limitations. The original section links are below.

- <a id="i18n-02-acceptance"></a>See the [original v3.15.0 I18N-02 acceptance scope](history/acceptance-records.md#i18n-02-acceptance).
- <a id="local-checks"></a>[Local checks](history/acceptance-records.md#local-checks)
- <a id="installed-package-checks"></a>[Installed package checks](history/acceptance-records.md#installed-package-checks)
- <a id="real-timer-acceptance"></a>[Real timer acceptance](history/acceptance-records.md#real-timer-acceptance)
- <a id="client-and-external-entry-checks"></a>[Client and external-entry checks](history/acceptance-records.md#client-and-external-entry-checks)
- <a id="display-metric-checks-and-performance"></a>[Display metric checks and performance](history/acceptance-records.md#display-metric-checks-and-performance)
- <a id="phase-4-verification"></a>[Phase 4 verification](history/acceptance-records.md#phase-4-verification)
- <a id="v150a1-candidate-evidence"></a>[v1.5.0a1 candidate evidence](history/acceptance-records.md#v150a1-candidate-evidence)
- <a id="v150-stable-acceptance"></a>[v1.5.0 stable acceptance](history/acceptance-records.md#v150-stable-acceptance)
- <a id="independent-runtime-checks"></a>[Independent runtime checks](history/acceptance-records.md#independent-runtime-checks)
- <a id="phase-5-metric-migration"></a>[Phase 5 metric migration](history/acceptance-records.md#phase-5-metric-migration)
- <a id="real-phase-5-acceptance"></a>[Real Phase 5 acceptance](history/acceptance-records.md#real-phase-5-acceptance)
- <a id="v160-stable-acceptance"></a>[v1.6.0 stable acceptance](history/acceptance-records.md#v160-stable-acceptance)
- <a id="v161-external-tui-grouping-checks"></a>[v1.6.1 external TUI grouping checks](history/acceptance-records.md#v161-external-tui-grouping-checks)
- <a id="task-timing-preview-validation"></a>[Task timing preview validation](history/acceptance-records.md#task-timing-preview-validation)
- <a id="v170-stable-acceptance"></a>[v1.7.0 stable acceptance](history/acceptance-records.md#v170-stable-acceptance)
- <a id="tui-polish-acceptance"></a>[TUI polish acceptance](history/acceptance-records.md#tui-polish-acceptance)
- <a id="client-footer-and-letter-controls"></a>[Client footer and letter controls](history/acceptance-records.md#client-footer-and-letter-controls)
- <a id="native-theme-acceptance"></a>[Native theme acceptance](history/acceptance-records.md#native-theme-acceptance)
- <a id="external-terminal-color-acceptance"></a>[External terminal color acceptance](history/acceptance-records.md#external-terminal-color-acceptance)
- <a id="bilingual-interface-acceptance"></a>[Bilingual interface acceptance](history/acceptance-records.md#bilingual-interface-acceptance)
- <a id="statusline-localization-acceptance"></a>[Statusline localization acceptance](history/acceptance-records.md#statusline-localization-acceptance)
- <a id="discovery-and-import-review-acceptance"></a>[Discovery and import review acceptance](history/acceptance-records.md#discovery-and-import-review-acceptance)
- <a id="representative-rendering-benchmarks"></a>[Representative rendering benchmarks](history/acceptance-records.md#representative-rendering-benchmarks)
- <a id="grapheme-and-preview-style-acceptance"></a>[Grapheme and preview-style acceptance](history/acceptance-records.md#grapheme-and-preview-style-acceptance)
- <a id="appearance-acceptance"></a>[Appearance acceptance](history/acceptance-records.md#appearance-acceptance)
- <a id="component-composition-acceptance"></a>[Component composition acceptance](history/acceptance-records.md#component-composition-acceptance)
- <a id="ts-03-e-rendering-acceptance"></a>[TS-03 E rendering acceptance](history/acceptance-records.md#ts-03-e-rendering-acceptance)
- <a id="ts-04-installed-acceptance"></a>[TS-04 installed acceptance](history/acceptance-records.md#ts-04-installed-acceptance)

The v3.12.0 source and package checks cover independent command approval, retained controls and protected cleanup. [Acceptance and delivery](source-command-package-management.md#acceptance-and-delivery).
