# Development plan

**English** | [简体中文](development-plan.zh-CN.md) · [Roadmap](roadmap.md) · [Development guide](README.md)

Use this plan to define work-package scope, dependencies, implementation slices and functional acceptance. The [roadmap](roadmap.md) owns priorities and status. The [history index](history/README.md#delivery-records) links implementation, publication and validation evidence. See the [user guide](../USER_GUIDE.md) for current usage and the [translation guide](i18n.md) for language maintenance.

<a id="work-index"></a>

## Work package index

- **Selected work** · [Installation and runtime management](#installation-management) · [Priorities and dependencies](roadmap.md#installation-management)
- **Current planning** · [Unselected candidates and entry conditions](roadmap.md#candidates) · [Shared design rules](#design-rules) · [Acceptance matrix](#acceptance-matrix) · [Handoff](#handoff)
- **Delivered work** · [Original designs](history/work-package-designs.md#completed-designs) · [Delivery and verification records](history/README.md#delivery-records)

<a id="installation-management"></a>

## Installation and runtime management

A user who upgrades, moves a configuration or reinstalls the tool should be able to tell **which installation will change, what will survive and how to undo a failed change**. The [roadmap](roadmap.md#installation-management) tracks the seven selected packages, their dependencies, priority and status. The [file responsibility table](contracts.md#file-responsibilities) and [CLI reference](../reference/cli.md#configuration-files) document the current layout.

[Protect writes](#install-01) · [Define file rules](#install-02) · [Migrate once](#install-03) · [Verify installations](#install-04) · [Recover and clean up](#install-05) · [Explain outcomes](#install-06) · [Maintain coverage](#install-07)

The review used source [`e9a7453c`](https://github.com/fbincon/claude-code-statusline/commit/e9a7453c5329430a6ea2f7065c9465c6d7e476a1) and isolated Linux installations. A fresh npm install left the Claude directory untouched. Direct integration on Claude Code 2.1.358 added four product-specific top-level entries. Saving profiles, sources and optional preferences, enabling timing and live collection, and rendering a Git and usage sample brought the sample to eight files and six directories. Shared host locations and user scripts are outside that count. These cases inform the regression suite. The implementation branch started at [`521a3849`](https://github.com/fbincon/claude-code-statusline/commit/521a3849b9aa8ed96616d1702e8b39b62005b2ad) on main. Isolated checks reproduced the four failures below and the inconsistent treatment of private preference modes.

<a id="install-01"></a>

### INSTALL-01 · Protect existing data before moving it

This stage retained the original layout. It starts with directory selection and export protection, then addresses preferences and observation storage. Compatibility reads preserve original bytes. Configuration writes reuse the [existing transaction](../../packages/cli/src/recovery/files.ts). The table describes the baseline before the fixes. The [delivery record](history/deliveries/installation-file-protection.md) covers INSTALL-01, INSTALL-02 and their INSTALL-07 checks.

| Reproduced case | First change and responsible code | Required evidence |
| --- | --- | --- |
| An empty `--config-dir` sent a language write to the default home despite a selected environment directory. Shortcuts refused it. | Share target selection across [management](../../packages/cli/src/main.ts), rendering and hooks. Reject empty or whitespace-only explicit paths before writes. Treat a blank environment value as unset. | Use distinct home, environment and working directories. Check omission, empty forms, valid spaces and Unicode. Rejected calls leave all three untouched. Silent consumers use the same effective root. |
| Display and profile exports could overwrite a test backup copy. Shortcut export refused. | Apply one [destination policy](../../packages/cli/src/config/transfer.ts) to all exports. Protect live settings, owned resources, state and recovery material even with overwrite. | Try a new file, an existing snapshot and aliases of both in an isolated backup tree. Verify refusal, original bytes and mode, and success for a separate export. |
| Explicit editor or collection flags replaced simulated future preferences after backup. Language and shortcut writes refused. | Distinguish missing, damaged, older readable and newer unsupported formats in core parsers and the [installer](../../packages/cli/src/integration/install.ts). Require separate review for destructive repair. | Default and explicit writes preserve future bytes and unknown fields. A damaged-file repair shows the replacement and backup. Reads never migrate. |
| With identical context, `Build` and `build` alternated between valid and missing on a case-insensitive Linux directory. | Keep both logical IDs. Derive [observation names](../../packages/cli/src/sources/observations.ts) from the exact ID and context using stable digests. Update lookup, prefix scanning and pruning together. | Alternate refreshes of distinct values on both filesystem types. Both values survive reopen. Read an old entry only after verifying ID, revision and context. Leave ambiguous entries unobserved until an authorized refresh is due or requested. Migration must never run a command or contact a provider. |

<a id="install-02"></a>

### INSTALL-02 · Define file ownership and access

The [file rules](contracts.md#file-responsibilities) cover the selected configuration, runtime, cache and installation locations. A regular reinstall directs users to a [separate repair review](../reference/cli.md#repair-preferences). Confirmation binds the target, file identity, original bytes, mode and proposed content. Preference formats, editor protocols and read support for older backups stay intact.

1. **Describe each file once.** Core assigns a stable role, format, lifetime and permitted operations. Platform resolves physical paths and checks ownership, links, permissions and size bounds. CLI uses those rules for reading, writing, export protection, editor watches, diagnosis and recovery. Include overrides for runtime state and cache. List the actual paths separately from Claude session inputs.
2. **Apply policy by role.** Use lowercase hyphenated names within product directories. Preserve public commands, skill names, locale codes, opaque IDs, package manifests and host conventions. Specify UTF-8, field validation, newline and timestamp rules per format. Keep independent version ranges and existing readers. A read must preserve the original bytes.
3. **Separate inspection from repair.** Report mode drift across all private preferences. Apply changes only after review. Use private files and directories (`0600` and `0700` on POSIX) and the applicable Windows ACLs. Retain ordinary package permissions and Claude’s control of shared files. Publish temporary files atomically in the target directory.

**Acceptance.** Exercise all three preference files at `0644` in isolation. The baseline repair left Native at `0644` while correcting the other two. Require consistent diagnosis, no changes during inspection, verified modes after repair and byte preservation for unrelated files. Test readable public npm manifests separately. Distinguish a no-write read, a read taking a lock and a temporary write probe.

<a id="install-03"></a>

### INSTALL-03 · Move paths and names in one migration

The [delivery record](history/deliveries/installation-layout-and-identity.md) covers INSTALL-03, INSTALL-04 and their INSTALL-07 checks.

Let `C` be the selected Claude configuration directory. A fresh default installation claims `C/claude-statusline/` after checking ownership. This is the only product-specific top-level entry. Existing installations keep using their original paths until the user explicitly approves a [migration](../reference/cli.md#migrate-layout). Setup, installation and upgrade show the command without starting a migration. User-created `C/statusline/`, unrelated files, npm packages and locks, Claude’s `settings.json`, `skills/`, plugin registries and caches keep their locations.

| Legacy location under `C` | Current path under the product root | What must survive |
| --- | --- | --- |
| `claude-statusline.json`, `claude-statusline-profiles.json` | `config/display.json`, `config/profiles.json` | Display, instance IDs, profiles and project bindings |
| `claude-statusline-sources.json` | `config/sources.json` | Definitions, bindings and existing permission decisions without granting new access |
| `claude-statusline-features.json`, `claude-statusline-native.json` | `config/external-editor.json`, `config/native-editor.json` | Explicit editor opt-outs, including suspended ones |
| `claude-statusline-runtime.json` | `config/collection.json` | Timing and live metric choices |
| `statusline-ui.json`, `statusline-shortcuts.json` | `config/ui-language.json`, `config/shortcuts.json` | UI language and per-editor bindings |
| `statusline-native/`, `statusline-runtime/`, `statusline-agent-rows/` | `marketplaces/` with the same three names | Marketplace and plugin IDs, backend binding and disabled state |
| `statusline_runtime/installation.json`, `agent-row-*.json` in the same directory | `state/integration/binding.json` and adjacent agent row files | Backend binding, route and session evidence |
| `statusline_runtime/plugin-preferences.json` and `plugin-evidence.json` | `state/integration/` with the same names | Host disablement choices and observed use tied to the installed build |
| Session, live and source records in `statusline_runtime/` | `state/sessions/`, `state/live-observations/`, `state/sources/` | Turns, agent durations, observations and jobs |
| `statusline_usage_v2/`, `git_cache/` | `state/usage/` with `state.json` renamed to `ledger.json`, `cache/git/` | Keep the ledger and deduplication pages together. Rebuild derived views and Git samples. |
| `statusline_runtime/slash_tui/` and locks | `run/external-editor/` and `run/locks/` | Active handoffs and the same lock identity throughout transition |
| `backups/statusline/`, `statusline_runtime/transactions/` and `statusline_runtime/package-management/` | `recovery/backups/`, `recovery/transactions/` and `recovery/packages/` for new records | Historical paths, backup metadata, recovery runners and references remain readable in place |

Preserve [runtime overrides](../../packages/cli/src/runtime/context.ts). If `CLAUDE_STATUSLINE_RUNTIME_DIR` points outside `C`, inventory that location separately and leave it in place by default. For an approved cross-volume move, stage, verify and publish each file on the destination volume. Retain the source until recovery is possible. Keep package installation records, executions and transactions in separate subdirectories of `recovery/packages/`.

**Why the order matters.** The hyphenated `statusline-runtime/` holds a plugin source. The underscored `statusline_runtime/` holds state. Mapping both through the [file rules](../../packages/core/src/config/file-rules.ts) avoids that collision. A single verified layout marker selects the paths used for an entire render.

1. **Read and preview first.** Inventory both layouts without creating them. Map each logical role to its owner, revision, destination and disposition. Use old paths for existing installations until explicit migration. Block differing copies, unowned destinations, internal links and unresolved transactions. Show conflicts without choosing by modification time.
2. **Coordinate writers.** Identify old CLI bindings and sessions sharing this root. Pause writes and drain handoffs and pending replay. Stop if exclusive access or executor exit cannot be confirmed. Recheck the reviewed revisions under the existing locks. Snapshot bytes, modes and absence, then journal each publication. Record the active layout durably only after verifying the complete set. Keep one lock identity per resource.
3. **Rebind and recover.** Use official host operations to register each moved source and verify the installed cache, identity and preferences. Keep old journal readers and [uninstall evidence](../../packages/cli/src/integration/ownership.ts). On interruption resume or restore the verified snapshot. Before downgrade, restore readable old paths from current values under review or block the downgrade. A separately launched old binary can still recreate old files. If they diverge, keep the selected layout for reads, stop affected writes and require reconciliation.

**Acceptance.** Cover fresh and legacy installs, identical and conflicting copies, interrupted publication and registration, repeated migration, an old writer restarting after cutover, an external runtime root and downgrade. Compare settings, permissions, disabled choices, source grants and totals after replaying the same transcript. Use [installed and official host tests](testing.md#installation-file-checks) to verify the move and plugin registration on supported platforms.

<a id="install-04"></a>

### INSTALL-04 · Verify the installation and preview its effects

1. **Resolve the installation.** Have the CLI and editors compare the explicit prefix, npm default, running entry, PATH and Claude binding using [package inspection](../../packages/cli/src/management/inspection.ts). Show conflicts before replacement. A temporary npx entry may hand off to a verified persistent installation. Keep the separate recovery runner usable outside the package being replaced.
2. **Compare builds.** Match the Node and CLI paths, version, inventory digest and recorded origin. Distinguish a verified match, an unverified target and a conflicting record in both inspection and [update review](../../packages/cli/src/management/service.ts). Require an explicit decision before adopting or replacing a different build with the same version.
3. **Preview and recheck.** Show affected fields, skill files, backup scope, plugin operations and restart needs. List actual [planned file changes](../../packages/cli/src/integration/install.ts) even when `settings.json` stays unchanged. Mark host work that a dry run cannot verify. If two Claude roots share a prefix, explain which other known integration needs a refresh. Change only the selected root’s host settings. Include source refresh policy in the reviewed inputs. Under lock, reject changed targets or revisions. Report each completed stage if registration fails after file publication.
4. **Preserve intent.** Track product preferences, host disablement, compatibility suspension, registration, loading and observed use separately for all three plugins. Compare the current bundle with the source and cache. Keep a deliberate disablement across reinstall until explicitly changed. Show both timing and metrics when a legacy option changes both.

**Acceptance.** Test a working non-default prefix with an empty npm default. Simulate an equal version with a different recorded digest and verify that all entry points expose the conflict. Repair only a changed owned skill, check the preview against actual bytes and verify its backup. Bind two roots to one prefix and compare both before and after an upgrade. Disable all three plugins through Claude, rerun `install`, disconnect, reinstall and inspect a restarted session. In the original Linux failure, `install` preserved all three opt-outs, but reinstall after removal re-enabled Native and Runtime when product preferences remained on.

<a id="install-05"></a>

### INSTALL-05 · Make recovery and cleanup predictable

The [delivery record](history/deliveries/installation-recovery-and-diagnostics.md) covers INSTALL-05, INSTALL-06 and the accompanying INSTALL-07 checks from baseline [`4265edb8`](https://github.com/fbincon/claude-code-statusline/commit/4265edb8600f6f0037b01b917cab080dcea2f178). The implementation joins [ordinary backup evidence](../../packages/cli/src/recovery/backups.ts) with [protected package history](../../packages/cli/src/management/history.ts) and [cache ownership](../../packages/cli/src/recovery/cache.ts) in one [read-only inventory](../../packages/cli/src/recovery/inventory.ts).

The [storage CLI](../reference/cli.md#storage-management) and [both editors](../PACKAGE_MANAGEMENT.md#backups-and-storage) offer the same restore and cleanup operations. Display each item's size, owner, age, references and retention reasons. Count runners and archives at their original locations, including runtime directories. Distinguish logical size, unknown size and estimated reclaimable bytes.

| Operation | Review scope | Acceptance under interruption or conflict |
| --- | --- | --- |
| Resume an operation | Identify the pending file, plugin or package journal and the correct recovery entry. | Stop for unknown executor liveness or an unreadable reference. Resume the verified operation without repeating a completed replacement. |
| Restore settings | Preview selected ordinary backups, including `.before` and `.absent`, separately from package snapshots of displays and profiles. | Check original targets and current revisions. Preserve unrelated Claude edits, recheck bindings and never silently reinstate command or network grants. |
| Free space | Separate rebuildable caches from retained backups. Recheck ownership and references under the relevant locks immediately before deletion. | Protect active work, current and previous rollback material, required uninstall evidence and unknown files. Reconcile failed executions and check references before retiring them. Verify actual removals and repeat with no further changes. |
| Disconnect or reinstall | Separate integration removal, npm removal, retained data and an optional reviewed restoration of the previous status line. | After a forced takeover, verify the original backup and restore only the reviewed `statusLine` field. A later third-party edit must block that restoration. Leave other settings and user files intact. |

Keep the [existing recovery procedures](../PACKAGE_MANAGEMENT.md) available. Cover a clean transaction queue with multiple pages of backups. Verify the selected item under lock even if unrelated caches changed. In both editors, cancel without writes, change a reviewed target from another process and verify that the expired review cannot apply. After a lost reply, read the current state before offering a new review.

<a id="install-06"></a>

### INSTALL-06 · Explain the active target and result

The [target summary](../../packages/cli/src/config/target-summary.ts), [preview evidence](../../packages/core/src/editor/preview-evidence.ts) and [diagnostic report](../../packages/core/src/diagnostics/report.ts) describe how the tool selected each result. The [shared contract](contracts.md#transport-and-operations) covers editor requests. The [CLI reference](../reference/cli.md#protocol-and-schema-versions) tracks interface versions independently of the saved display format.

1. **Show what changes.** Have CLI services resolve the target and expose it through the shared editor protocol. Use the same target summary in setup, the CLI, the question wizard and both editors. Include the user default, resolved profile and project root, shared host fields and when edits take effect. Carry the reviewed revision through multi-step saves. On conflict, keep the draft. Preserve separate UI-language, display and Claude preference commits.
2. **Label the evidence.** Identify sample versus captured input, draft versus saved settings, terminal width and padding. In [source status](../../packages/cli/src/sources/automatic-state.ts), check the project scope before reporting a missing session. Explain when automatic refresh alone needs the Runtime plugin. Separate permission, attempted execution, completion, usable value, origin and freshness.
3. **Make diagnostics useful to scripts.** Share stable reason codes, severity, target, evidence and next action across [installation checks](../../packages/cli/src/integration/doctor.ts) and input diagnostics. Cover the effective runtime and cache roots as well as the installation directory. Document the effects of probes. Keep existing exit codes, localized text, machine-only protocol output and silent render and hook failures. Redact paths and private values for sharing.

**Acceptance.** Bind a project to a profile, edit the user default and show why rendering still follows the profile. Change a revision between review and save. Compare a missing JSON value with a real zero, and an out-of-scope source with one waiting for a session. Override the runtime root with a regular file and expect a precise diagnostic even when the default root is writable. Test machine-readable failures, localized guidance and terminal-specific key handling.

<a id="install-07"></a>

### INSTALL-07 · Keep the guarantees under test

Add the smallest failing fixture with each affected slice. The [installation file checks](testing.md#installation-file-checks) cover paths, preferences, migration, rollback, writer registration, installation identity and reviewed cleanup. Apply the [acceptance matrix](#acceptance-matrix) to the shared CLI and editor workflows.

- **Core and platform tests** exercise target selection, identity, file roles and invalid inputs. Check bytes, modes, locks and recovery under concurrent edits, failed writes and interruption. Include case-sensitive and case-insensitive storage, Unicode, spaces and shell metacharacters.
- **Installed and host tests** follow a fresh installation through upgrade, migration, cancellation, restart, downgrade and uninstall. Exercise the supported Node and OS combinations, both editors and applicable Claude hosts. Record actual observations separately from simulations, PTYs and physical checks.
- **Maintenance checks** flag an unclassified new file or writer, missing migration or refusal coverage, and disagreement between the two language guides. Verify that a deliberate omission fails the relevant check. Keep product documentation and release evidence tied to the implementation that ships.

**Completion evidence.** For each changed flow record the source and artifact identities, platform, checks, actual results and remaining limitations. Reuse the [testing guide](testing.md#known-validation-gaps) for outstanding gaps. Documentation validation establishes the plan’s consistency only. Close a package only after verifying its product behavior.

<a id="design-rules"></a>

## Shared design rules

- **Product focus:** the status line presents tasks, agents, projects and usage clearly; existing on-demand entry points provide detail and explanation. Preserve real zero and distinct missing, stale, partial or unsupported states. Do not infer task outcomes without evidence.
- **Shared implementation:** core owns pure configuration, catalog, Unicode, layout and explanation; platform owns files, processes and terminals; cli orchestrates services; tui and native Mods adapt interactions. Reuse existing transactions and task stores. [Current architecture](architecture.md).
- **Configuration boundaries:** UI language saves immediately, display language and appearance follow display Save, and Claude preferences retain separate Apply. Preview, import review and scheme selection produce candidate drafts. Make user default, named profile and project editing targets clear. [Profile semantics](../PROFILES.md).
- **Compatibility.** Interfaces evolve independently. Use the [CLI reference](../reference/cli.md#protocol-and-schema-versions) for current versions and read ranges, and [shared contracts](contracts.md) for behavior. Specify added fields and the interpretation of old data before assigning versions. Keep reads read-only and use the existing backup and recovery mechanisms for migrations.
- **Extension authorization:** default capabilities use host input and local state. External file sources, network providers and commands are separately enabled and registered in user configuration. A display scheme may reference a source, but import, preset selection and project binding cannot grant execution or network access.
- **Scope boundaries:** select the work package from the roadmap before defining its scope. Existing setup, selective import, static component gradients, explicit row alignment, GitHub automatic refresh and CLI version management remain delivered. Further providers, data and longer-term directions retain separate entry conditions in the [candidate pool](roadmap.md#candidates). Reuse existing global-appearance import; component-style and group reuse belong to IMPORT-02.
- **Future interfaces:** describe configuration intent, data flow and compatibility before assigning future schema/protocol versions or public command spellings. Reuse catalog capabilities and generated editor resources. New options must survive preview, save/reopen, profile selection, import/export and conflict handling; reading an old configuration does not enable new behavior.
- **Localization:** follow the [state, release and reuse rules](i18n-workflow.md): complete A languages during development, safe current-English B fallback, and complete A/B public releases. Keep translation-bound acceptance, shared message origins, independent UI/output persistence and existing Native boundaries.
- **Native presentation:** preserve v3.9.1's host-retained complete state and bounded visible frames. New managers, task details, histories and previews must budget outbound props, the outer Pane and the Client tree independently, including plain Pane paths. Keep paging, selected content, whole graphemes and colored previews; shrink presentation rather than stored configuration. Recovery stays outside a rejected tree, retains the draft and distinguishes saved, pending and unknown outcomes. Use the existing [capacity and recovery](native-capacity.md) rules and applicable actual-host coverage.
- **Frontend capability:** both editors use the same business rules and principal capabilities, with platform-appropriate layouts and controls. Page long lists/details; keep libraries, candidate drafts and undo history in the host. Read-only views and review must preserve their side-effect boundaries.
- **Focused validation:** select a changed user journey and adjacent regression combinations from the affected rules. Extend existing suites without requiring a new complete journey, separate PR or Cartesian matrix per slice. Ready product PRs and candidate promotion retain their current [CI requirements](ci-maintenance.md); this planning update changes no acceptance policy.

<a id="acceptance-matrix"></a>

## Functional acceptance matrix

| Area | Applies to | Completion evidence |
| --- | --- | --- |
| User journey | Changed user-visible flows | Relevant entry/action/result and cancel/error paths; add save/reopen or recovery where the change affects them, reusing existing journeys |
| Both editors and CLI | Configuration and components | The same input/configuration yields consistent rules, options and explanations |
| Registered languages and terminal | UI, display and guidance | `en/zh-CN/zh-TW/zh-HK/ja/ko/es/fr/de/pt-BR/ru/id`; main/subagent 40/80/120 columns; native minimum 32×12 and external minimum 64×18, including undersized handling |
| Translation lifecycle | I18N-02 | All four source changes, translation-bound acceptance, safe deterministic fallback and truthful search; strict release readiness for all official languages plus compatible original-evidence reuse |
| Data sources | Extensions, tasks and diagnosis | Distinguishable sample/actual, source/scope and zero/missing/stale/partial/error states |
| Save and recovery | Installation and persistence | Old configuration, instance identity, project bindings, concurrent revisions, migration backups, cancellation and failure recovery |
| External capabilities | EXTENSIONS-01/WORKFLOW-01/COMMAND-01 | Off by default, explicitly enabled and independently disabled; import/preview cannot execute or access the network |
| Indicators/groups/rates | APPEARANCE-03/COMPOSITION-02/METRICS-01 | Unchanged defaults, explicit instance choices, trustworthy data meaning, linked visibility and valid configuration round trips |
| Automatic lifecycle | FIX-03/COMMAND-02/SOURCES-01; delivered WORKFLOW-02 | Consumer-aware release, explicit whole-job cancel, separate automatic approval, active-session leases, revision/context isolation and late-result rejection |
| Windows preview consistency | TERMINAL-01 and affected appearance/demonstrations | Same artifact/configuration across setup, configure and slash paths; actual console evidence, explicit capability overrides and terminal restoration |
| Durable installation and version transitions | SETUP-02/UPDATE-01 | Reviewed exact version/prefix, persistent binding, no automatic elevation, explicit stage outcomes and separate package/configuration recovery |
| Selective reuse | IMPORT-01 and later display options | Both slices accepted; unselected state preserved, reference closure/ID mapping valid, no imported source authorization, preview/save/reopen parity |
| Gradients and alignment | APPEARANCE-04/COMPOSITION-03 | Foreground and background both verified; warnings and group edges intact; explicit main-row relationships, narrow fitting and terminal fallbacks correct |
| Platforms and hosts | Features affecting them | Existing Node 22/24, supported platforms and applicable host verification; gaps retain their actual status |
| Artifacts and demonstrations | Feature delivery and SHOWCASE-01 | The original eighteen formal follow-up packages and every slice accepted before demonstrations; reproducible matching artifacts with explicit version/input/provenance |
| Native capacity/recovery | Every new or changed native page, including task details | Independently bounded props, Pane and Client trees; production-sized data, large/tall panes, paging/resize and retained draft/save outcomes, using applicable actual-host suites |
| Focused combinations | Relevant changed rules | Bars × labels/icons; gradients × groups/visibility/spacer/alignment; source execution × consumers/cancel/revisions; updates × dirty drafts/interruption/old resources; imports × bindings/references/conflicts; tasks × identity/staleness/refresh/reading position |

Select targeted combinations above within existing suites; do not expand every axis into a Cartesian matrix or require an extra full acceptance run per slice. Existing ready-PR gates and verified main/tag promotion remain governed by [CI maintenance](ci-maintenance.md).

Functional tests use isolated directories and synthetic or sanitized inputs, without reading/writing the user's actual configuration. Network verification and actual tool execution follow the explicit scope of the corresponding development task. Follow the then-applicable [testing guide](testing.md) and [release procedure](../RELEASING.md). Record automated checks, PTY reconstruction, agent visual inspection and human acceptance separately. Retain the six existing #96 gaps; version-specific acceptance, including v3.7.0, does not establish future-version verification.

<a id="handoff"></a>

## Implementation handoff and document maintenance

At package start, record then-current main, selected scope, affected modules, configuration/protocol decisions and the first deliverable slice. Each package retains its user problem, expected journey, first-version boundaries, module responsibilities, interface/compatibility impact, slices and completion evidence. Reflect scope changes in both languages of this plan and the roadmap. Keep usage documentation with implementation rather than announcing availability early.

A handoff includes package/status, completed slices, remaining issues, source/PR identity, validation commands/results and the next step. Use `NOT_STARTED` → `IN_PROGRESS` → `VALIDATING` → `DONE`. Record package completion and version publication separately; a merged slice does not complete the whole package. Add artifacts and channel evidence when a version is published.

The [roadmap](roadmap.md) owns priority/status and this plan owns scope/acceptance. Both are public repository documents with complete Simplified Chinese counterparts. Keep local historical snapshots and raw validation records separate; public navigation must work without them. Migration-stage status remains in the [migration plan](history/migration/typescript-migration.md), and feature delivery evidence stays in the corresponding implementation record.

For documentation acceptance, compare IDs, order, dependencies, roadmap-owned statuses, slice coverage and navigation across the bilingual planning/index files and linked translation guide/workflow; check delivered facts, links and anchors. The earlier I18N-02 design-only update covered five pairs and kept proposed behavior separate from the then-current guide. Implementation and publication now have their own linked evidence. Run `npm run docs:check` and `git diff --check`, including a documentation check against a checkout containing only committed files. Documentation checks do not establish feature acceptance; keep later documentation-only maintenance separate from runtime changes.

<a id="completed-designs"></a>

## Delivered work package designs

The [work package design archive](history/work-package-designs.md#completed-designs) holds the original designs, schedules and acceptance criteria. The links below open individual sections.

| Former section | Original design |
| --- | --- |
| <a id="review-baseline"></a><a id="review-baseline-and-evidence-limits"></a>Review baseline and evidence limits | [Archived section](history/work-package-designs.md#review-baseline) |
| <a id="original-work-package-schedules"></a>Original work package schedules | [Archived section](history/work-package-designs.md#original-work-package-schedules) |
| <a id="candidate-boundaries"></a>Candidate boundaries | [Archived section](history/work-package-designs.md#candidate-boundaries) |
| <a id="future-work"></a><a id="mainline-product-and-maintenance-packages"></a><a id="delivered-follow-up-packages"></a>Delivered follow-up packages | [Archived section](history/work-package-designs.md#mainline-product-and-maintenance-packages) |
| <a id="delivered-mainline"></a><a id="delivered-mainline-designs"></a>Delivered mainline designs | [Archived section](history/work-package-designs.md#delivered-mainline) |
| <a id="delivered-designs"></a><a id="delivered-designs-and-retained-demonstration-package"></a>Delivered designs and retained demonstration package | [Archived section](history/work-package-designs.md#delivered-designs) |

<details>
<summary>Expand the work-package index retained for older links</summary>

| Work package / entry | Archive |
| --- | --- |
| <a id="planned-work"></a><a id="follow-up-schedule"></a>Follow-up schedule | [Original design](history/work-package-designs.md#planned-work) |
| <a id="delivered-work"></a><a id="earlier-milestones-and-maintenance-schedule"></a>Earlier milestones and maintenance schedule | [Original design](history/work-package-designs.md#delivered-work) |
| <a id="i18n-02"></a><a id="i18n-02-incremental-multilingual-development-and-release-readiness"></a>I18N-02 Incremental multilingual development and release readiness | [Original design](history/work-package-designs.md#i18n-02) |
| <a id="fix-01"></a><a id="fix-01-protect-drafts-while-save-results-are-unknown"></a>FIX-01 | [Original design](history/work-package-designs.md#fix-01) |
| <a id="fix-02"></a><a id="fix-02-compose-bars-and-labels-consistently"></a>FIX-02 | [Original design](history/work-package-designs.md#fix-02) |
| <a id="fix-03"></a><a id="fix-03-separate-refresh-execution-from-waiting-consumers"></a>FIX-03 | [Original design](history/work-package-designs.md#fix-03) |
| <a id="fix-04"></a><a id="fix-04-make-extension-diagnosis-time--and-agent-applicable"></a>FIX-04 | [Original design](history/work-package-designs.md#fix-04) |
| <a id="i18n-01"></a><a id="i18n-01-initialize-task-detail-language-independently"></a>I18N-01 Initialize task-detail language independently | [Original design](history/work-package-designs.md#i18n-01) |
| <a id="appearance-05"></a><a id="appearance-05-expand-themes-and-gradient-selection"></a>APPEARANCE-05 | [Original design](history/work-package-designs.md#appearance-05) |
| <a id="preview-01"></a><a id="preview-01-select-sample-scenarios"></a>PREVIEW-01 | [Original design](history/work-package-designs.md#preview-01) |
| <a id="explain-02"></a><a id="explain-02-explain-inactive-configuration-and-explicit-input"></a>EXPLAIN-02 | [Original design](history/work-package-designs.md#explain-02) |
| <a id="task-02"></a><a id="task-02-external-read-only-task-details"></a>TASK-02 | [Original design](history/work-package-designs.md#task-02) |
| <a id="update-02"></a><a id="update-02-version-review-execution-and-protected-history"></a>UPDATE-02 | [Original design](history/work-package-designs.md#update-02) |
| <a id="sources-01"></a><a id="sources-01-readable-source-operations-and-binding-maintenance"></a>SOURCES-01 | [Original design](history/work-package-designs.md#sources-01) |
| <a id="command-02"></a><a id="command-02-commands-scheduled-by-active-sessions"></a>COMMAND-02 | [Original design](history/work-package-designs.md#command-02) |
| <a id="appearance-06"></a><a id="appearance-06-continuous-backgrounds-within-a-row"></a>APPEARANCE-06 | [Original design](history/work-package-designs.md#appearance-06) |
| <a id="appearance-07"></a><a id="appearance-07-adaptive-bars-that-preserve-numeric-meaning"></a>APPEARANCE-07 | [Original design](history/work-package-designs.md#appearance-07) |
| <a id="ux-03"></a><a id="ux-03-shared-draft-history-and-external-recovery"></a>UX-03 | [Original design](history/work-package-designs.md#ux-03) |
| <a id="import-02"></a><a id="import-02-reuse-styles-and-complete-groups"></a>IMPORT-02 | [Original design](history/work-package-designs.md#import-02) |
| <a id="composition-04"></a><a id="composition-04-review-alignment-repairs-with-structural-edits"></a>COMPOSITION-04 | [Original design](history/work-package-designs.md#composition-04) |
| <a id="profile-02"></a><a id="profile-02-scenario-schemes-using-delivered-capabilities"></a>PROFILE-02 | [Original design](history/work-package-designs.md#profile-02) |
| <a id="git-01"></a><a id="git-01-git-invocation-review-and-necessary-protections"></a>GIT-01 | [Original design](history/work-package-designs.md#git-01) |
| <a id="terminal-01"></a><a id="terminal-01-windows-preview-consistency"></a>TERMINAL-01 | [Original design](history/work-package-designs.md#terminal-01) |
| <a id="setup-02"></a><a id="setup-02-first-entry-and-durable-installation"></a>SETUP-02 | [Original design](history/work-package-designs.md#setup-02) |
| <a id="update-01"></a><a id="update-01-explicit-upgrades-and-rollback"></a>UPDATE-01 | [Original design](history/work-package-designs.md#update-01) |
| <a id="import-01"></a><a id="import-01-selective-configuration-reuse"></a>IMPORT-01 | [Original design](history/work-package-designs.md#import-01) |
| <a id="appearance-04"></a><a id="appearance-04-static-foreground-and-powerline-background-gradients"></a>APPEARANCE-04 | [Original design](history/work-package-designs.md#appearance-04) |
| <a id="composition-03"></a><a id="composition-03-alignment-across-explicit-main-rows"></a>COMPOSITION-03 | [Original design](history/work-package-designs.md#composition-03) |
| <a id="appearance-03"></a><a id="appearance-03-graphical-context-and-quota-indicators"></a>APPEARANCE-03 | [Original design](history/work-package-designs.md#appearance-03) |
| <a id="composition-02"></a><a id="composition-02-component-groups-and-linked-visibility"></a>COMPOSITION-02 | [Original design](history/work-package-designs.md#composition-02) |
| <a id="workflow-02"></a><a id="workflow-02-opt-in-automatic-github-prci-refresh"></a>WORKFLOW-02 | [Original design](history/work-package-designs.md#workflow-02) |
| <a id="metrics-01"></a><a id="metrics-01-session-cost-rate"></a>METRICS-01 | [Original design](history/work-package-designs.md#metrics-01) |
| <a id="setup-01"></a><a id="setup-01-first-use-and-configuration-entry"></a>SETUP-01 | [Original design](history/work-package-designs.md#setup-01) |
| <a id="appearance-01"></a><a id="appearance-01-complete-display-schemes"></a>APPEARANCE-01 | [Original design](history/work-package-designs.md#appearance-01) |
| <a id="appearance-02"></a><a id="appearance-02-appearance-controls-and-boundaries"></a>APPEARANCE-02 | [Original design](history/work-package-designs.md#appearance-02) |
| <a id="showcase-01"></a><a id="showcase-01-homepage-and-usage-demonstrations"></a>SHOWCASE-01 | [Original design](history/work-package-designs.md#showcase-01) |
| <a id="extensions-01"></a><a id="extensions-01-local-json-data-foundation"></a>EXTENSIONS-01 | [Original design](history/work-package-designs.md#extensions-01) |
| <a id="links-01"></a><a id="links-01-clickable-text"></a>LINKS-01 | [Original design](history/work-package-designs.md#links-01) |
| <a id="workflow-01"></a><a id="workflow-01-optional-github-pr-and-ci-lookup"></a>WORKFLOW-01 | [Original design](history/work-package-designs.md#workflow-01) |
| <a id="command-01"></a><a id="command-01-explicit-user-command-components"></a>COMMAND-01 | [Original design](history/work-package-designs.md#command-01) |
| <a id="capabilities-01"></a><a id="capabilities-01-component-capability-descriptions"></a>CAPABILITIES-01 | [Original design](history/work-package-designs.md#capabilities-01) |
| <a id="ci-01"></a><a id="ci-01-pin-actions-references"></a>CI-01 | [Original design](history/work-package-designs.md#ci-01) |

</details>
