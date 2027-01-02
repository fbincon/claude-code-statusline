# Development history

**English** | [简体中文](README.zh-CN.md)

Find original designs, versioned delivery records, migration stages and validation evidence. For current procedures, see the [development guide](../README.md), [testing and acceptance](../testing.md) and [release guide](../../RELEASING.md#current-typescript-publication).

<a id="completed-work-designs"></a>

## Delivered work package designs

The [work package design archive](work-package-designs.md#completed-designs) preserves the original scope, slices and acceptance criteria. The [delivered milestones](roadmap-milestones.md#milestones) record package status and dependencies. Use the records below for the corresponding implementation and verification results.

<a id="delivery-records"></a>

## Delivery records by topic

Each record preserves the feature-introduction version, source identity, checks and delivery limits.

Current guides live under [`docs/development`](../). This directory owns frozen delivery records. Short files at the old development paths are compatibility stubs that preserve archived links and section anchors.

| Area | Delivery records |
| --- | --- |
| Source testing | [Test discovery and execution evidence](deliveries/test-inventory.md) · [Scoped test phase isolation](deliveries/scoped-test-phases.md) · [Windows console test cleanup](deliveries/windows-console-cleanup.md) · [Windows parallel validation](deliveries/windows-validation-paths.md) · [Dynamic source tests and concurrent candidate builds](deliveries/elastic-source-tests.md) · [Parallel replay of frozen migration fixtures](deliveries/parallel-fixture-replay.md) · [Parallel workers for source tests](deliveries/source-test-workers.md) |
| Catalog search | [Reuse of prepared multilingual fields](deliveries/catalog-search-reuse.md) |
| Naming and CLI help | [Naming conventions and command help](deliveries/naming-and-cli-help.md) |
| Installation and runtime management | [Installation file protection and preference repair](deliveries/installation-file-protection.md) · [Installation migration and package identity](deliveries/installation-layout-and-identity.md) · [Backup recovery, storage cleanup and diagnostics](deliveries/installation-recovery-and-diagnostics.md) · [Plugin registration in installation previews](deliveries/plugin-registry-review.md) |
| Session labels and shortcuts | [Session labels and shortcut details](deliveries/session-labels-and-shortcuts.md) |
| Layout and metrics | [Stable statusline layout and context measurements](deliveries/stable-layout-and-context.md) |
| Component icons | [Component icon presets](deliveries/component-icon-presets.md) |
| Built-in schemes | [Solid Powerline arrows in Quick setup](deliveries/powerline-quick-appearance.md) · [Preset browsing and Quick setup in both editors](deliveries/preset-browser.md) |
| Editor usability | [Responsive navigation in the Native editor](deliveries/native-navigation.md) · [Following progress and previewing changes in both editors](deliveries/editor-refresh.md) · [Editor navigation, command help and subagent separators](deliveries/editor-experience.md) · [Editor context and save targets](deliveries/editor-context-and-save-targets.md) · [Editor save targets and feedback](deliveries/editor-save-targets.md) · [Native and external editor usability](deliveries/editor-usability.md) |
| v3.17.0 AgentRow and editors | [AgentRow and editor delivery](deliveries/v3-17-0.md#final-release) |
| v3.18.0 languages | [Language readiness](deliveries/v3-18-0-language-readiness.md) |
| v3.18.0 editors and subagents | [Stable release delivery](deliveries/v3-18-0.md#final-release) |
| Subagent row compatibility | [AgentRow and legacy subagent rows](deliveries/agent-row-compatibility.md) · [Stable subagent rows](deliveries/subagent-row-stability.md) · [Session confirmation contention](deliveries/subagent-row-confirmation.md) |
| Editor shortcuts | [Shared and per-editor shortcuts](deliveries/scoped-editor-shortcuts.md) · [Shortcut toolbar and fixed details](deliveries/editor-shortcut-toolbar.md) · [Version and shortcut panels](deliveries/editor-panel-layout.md) · [Item format and shortcut hints](deliveries/editor-hint-clarity.md) · [Custom shortcuts in both editors](deliveries/editor-shortcuts.md) · [Shortcut reliability](deliveries/editor-shortcut-reliability.md) · [Component list shortcuts](deliveries/editor-list-shortcuts.md) · [Terminal Settings shortcuts](deliveries/terminal-settings-shortcuts.md) · [Shortcut correctness and committed saves](deliveries/editor-shortcut-correctness.md) |
| Editor text input | [In-place input caret in both editors](deliveries/editor-input-caret.md) · [Search navigation in both editors](deliveries/editor-search-navigation.md) |
| External editor refresh | [Task reports, job progress and list reloads](deliveries/external-editor-live-refresh.md) |
| Component editing | [Catalog instance controls](deliveries/component-catalog-toggle.md) · [Item format explanations](deliveries/item-format-explanations.md) · [Group movement](deliveries/editor-group-movement.md) · [Catalog states and continuous additions](deliveries/component-catalog.md) |
| v3.16.5 host compatibility | [Host compatibility and recovery delivery](deliveries/v3-16-5.md#final-release) |
| Runtime prompt ownership | [Task timing and current status](deliveries/runtime-prompt-ownership.md) |
| v3.16.4 npm setup | [Installation and statusline delivery](deliveries/v3-16-4.md#final-release) |
| v3.16.3 configuration skills | [Question paging, scope and fallback workflows](deliveries/skill-workflows.md#final-release) |
| v3.16.2 editor controls | [Keyboard, draft protection and release verification](deliveries/editor-input-delivery.md#final-release) |
| v3.16.1 correctness repairs | [Runtime identity, source timeout and save conflicts](deliveries/runtime-source-save-fixes.md#final-release) |
| Languages | [Twelve-language expansion](deliveries/language-expansion.md) · [I18N-02 lifecycle](deliveries/i18n-02-delivery.md) · [Node and regional languages](deliveries/node-regional-languages.md) · [Hong Kong terminology](deliveries/zh-hk-terminology.md) |
| CI maintenance | [Local validation and targeted diagnostics](deliveries/targeted-validation.md) · [Release CI simplification](deliveries/release-ci-simplification.md) · [Actions job inventory pagination](deliveries/ci-attempt-pagination.md) · [macOS runner migration](deliveries/macos-runner-migration.md) · [Issue #157 measurements](deliveries/ci-maintenance-delivery.md#ci-rollout) · [CI-01 Action pinning](deliveries/ci-maintenance-delivery.md#ci-01) · [Acceptance and build tooling dependency maintenance](deliveries/dependency-maintenance.md) |
| Appearance, drafts and reuse | [Permission snapshots and main styles](deliveries/permission-mode-and-render-styles.md) · [Semantic separators](deliveries/semantic-group-separators.md) · [Adaptive rows and scenes](deliveries/adaptive-row-scenarios.md) · [Draft history and reuse](deliveries/draft-history-and-reuse.md) · [Appearance/previews/diagnosis](deliveries/appearance-preview-diagnosis.md) · [Context remaining range](deliveries/context-remaining-range.md) |
| Tasks, sources and packages | [Task details in the native pane and terminal](deliveries/task-viewer.md) · [Version and installation navigation](deliveries/version-installation-navigation.md) · [Subagent session effort](deliveries/subagent-session-effort.md) · [GitHub current branch](deliveries/github-current-branch.md) · [Subagent statusline](deliveries/subagent-statusline.md) · [Task timer lifecycle](deliveries/task-timer-lifecycle.md) · [Task/version review](deliveries/task-version-review.md) · [Source/command/package execution](deliveries/source-command-package-management.md) · [Extensions delivery](deliveries/extensions.md#completed-validation-and-delivery) · [npm bundled dependency scripts](deliveries/npm-bundled-dependency-scripts.md) |
| Windows terminal acceptance | [Windows PTY for the Native task viewer](deliveries/windows-native-tasks-pty.md) |
| Setup and configuration | [Setup/complete schemes](deliveries/setup-appearance.md) · [Configuration experience](deliveries/configuration-experience.md) · [Profiles/projects/tasks](deliveries/profiles-projects-tasks.md) · [Real-input diagnosis](deliveries/real-input-diagnostics.md) · [Native header recovery controls](deliveries/native-header-recovery-controls.md) |
| Earlier milestones and repairs | [M4–M7](deliveries/m4-m7-delivery.md) · [M8–M9](deliveries/m8-m9-delivery.md) · [M10–M12](deliveries/m10-m12-delivery.md) · [Correctness maintenance](deliveries/correctness-maintenance.md) |
| Post-migration review | [Findings](migration/post-migration-review.md) · [Repairs](migration/post-migration-fixes.md) · [External TUI parity](migration/external-tui-parity.md) · [External TUI regressions](migration/external-tui-regressions.md) |
| Performance | [Periodic status line performance](deliveries/periodic-statusline.md) · [Reusing the Windows renderer](deliveries/windows-renderer-reuse.md) · [Windows status line refresh during tasks](deliveries/windows-main-refresh.md) · [Reports by version](#performance-reports) |
| Demonstration delivery | [SHOWCASE-01](deliveries/showcase.md#delivery) |

<a id="documentation-maintenance-records"></a>

## Documentation maintenance records

These records preserve documentation organization, navigation and check-maintenance deliveries. Current maintenance ownership is in [Where to update documentation](../README.md#documentation-ownership).

| Area | Delivery records |
| --- | --- |
| Development planning | [Installation and runtime management plan](deliveries/installation-management-plan.md) |
| Content organization and accuracy | [Reader-oriented content organization and bilingual checks](deliveries/documentation-content-organization.md) · [Corrections, complete source workflows and targeted regression checks](deliveries/documentation-content-validation.md) · [CLI reference coverage, targets and regression checks](deliveries/cli-reference-maintenance.md) · [User-guide onboarding and editor operations](deliveries/user-guide-onboarding.md) · [Root documentation accuracy and organization](deliveries/root-documentation-audit.md) · [Root documentation structure and version ownership](deliveries/root-docs-structure.md) · [Development documentation factual corrections and historical freezing](deliveries/development-docs-corrections.md) |
| Indexes, archives and navigation | [Development documentation archive and navigation refresh](deliveries/development-docs-archive-refresh.md) · [Image index organization and Python-era archive](deliveries/docs-images-organization.md) · [Release notes index, navigation and template](deliveries/docs-releases-organization.md) |
| Checks and regression repairs | [Development content checks and registration](deliveries/development-content-checks.md) · [Documentation content regression repairs](deliveries/docs-content-check-fixes.md) |
| CI dependencies | [Transfer artifact dependency pins](deliveries/transfer-artifact-dependencies.md) |
| CodeQL | [Default setup and initial alert triage](deliveries/codeql-default-setup.md) |
| Targeted wording and scope adjustments | [Targeted documentation review adjustments](deliveries/docs-review-targeted-adjustments.md) · [Linux platform wording alignment](deliveries/linux-platform-wording.md) |
| Agent guidance | [Project agent guidance maintenance](deliveries/agents-guidance-maintenance.md) |
| Contributor guidance | [Contributing guide maintenance](deliveries/contributing-maintenance.md) |
| Community policy | [Bilingual Code of Conduct](deliveries/code-of-conduct.md) |
| Root documentation | [Root documentation maintenance](deliveries/root-docs-maintenance.md) |
| README presentation | [README badges and Code of Conduct link](deliveries/readme-badges.md) |
| Changelog | [Changelog template and format check](deliveries/changelog-template-maintenance.md) |
| Delivery records | [Delivery record template and check](deliveries/delivery-record-governance.md) |
| Release artifacts | [Release artifact templates and checks](deliveries/release-artifact-governance.md) |
| Images | [Image gallery template and manifest schema](deliveries/image-gallery-governance.md) |
| Documentation pages | [Documentation page and registration governance](deliveries/documentation-registration-governance.md) |
| Community templates | [Pull request template and Issue routing governance](deliveries/pr-issue-template-governance.md) · [Feature request form](deliveries/feature-request-form.md) · [Bug report label](deliveries/bug-report-label.md) |
| Acceptance | [Acceptance receipt envelope](deliveries/acceptance-receipt-envelope.md) · [Acceptance producer registry](deliveries/acceptance-producer-registry.md) |
| Skill resources | [Skill resource skeleton and check](deliveries/skill-resource-skeleton.md) |
| i18n | [i18n authoring input examples](deliveries/i18n-authoring-examples.md) |
| Performance | [Future performance report template](deliveries/performance-report-template.md) |
| Release assets | [Release asset schema documentation](deliveries/release-asset-schema.md) · [Gitee release asset policy](deliveries/gitee-release-asset-policy.md) |
| Release body | [Public release body checklist](deliveries/release-body-checklist.md) |

<a id="delivery-record-template"></a>

## Delivery record template

Apply this template to delivery records whose intro date is `2026-11-14` or later. Earlier records are frozen and keep their original structure. A record may add sections after the required spine.

```markdown
# <Short delivery title>

**English** | [简体中文](<record>.zh-CN.md)

This YYYY-MM-DD <documentation/feature> delivery <scope>. <Product behavior and release statement; state explicitly when no version, tag, Release or npm publication is created.>

## Changes

| Area | Result |
| --- | --- |
| <area> | <result> |

## Source identities

- Baseline before the task: `<short SHA>`.
- Implementation commit and final head are recorded in the PR description after CI.

## Validation and limits

| Check | Actual result |
| --- | --- |
| `<command>` | <actual result> |

<Prose limitations: what was not tested and which frozen content was not changed.>
```

Add `<a id="final-release"></a>` before the final-release evidence section when the changelog cites this record with `#final-release`. Keep source SHAs, costs, raw run IDs and machine paths in the record rather than release notes.

`checkDeliveryRecords` validates the dated intro, heading order, bilingual date agreement and history-index membership for records at or after the boundary. It does not rewrite earlier records or validate prose quality.

<a id="delivery-by-version"></a>

## Work packages by version

<details>
<summary>Expand the v3.2.0 through v3.16.0 delivery mapping</summary>

| Version | Work packages | Status | Implementation and delivery record |
| --- | --- | --- | --- |
| v3.2.0 | UX-01, UX-02, EXPLAIN-01 | DONE | [Configuration experience](deliveries/configuration-experience.md) |
| v3.3.0 | DIAG-01, INPUT-01 | DONE | [Real-input diagnosis](deliveries/real-input-diagnostics.md) |
| v3.4.0 | PROFILE-01, PROJECT-01, TASK-01 | DONE | [Profiles, projects and task details](deliveries/profiles-projects-tasks.md) |
| v3.5.0 | SETUP-01, APPEARANCE-01, APPEARANCE-02 | DONE | [Setup and complete appearances](deliveries/setup-appearance.md) |
| v3.6.0 | EXTENSIONS-01, LINKS-01, WORKFLOW-01, COMMAND-01, CAPABILITIES-01 | DONE | [Extensions and workflows](deliveries/extensions.md) |
| v3.7.0 | APPEARANCE-03, COMPOSITION-02, WORKFLOW-02, METRICS-01 | DONE | [Indicators, groups, refresh and rates](deliveries/m4-m7-delivery.md) |
| v3.8.0 | GIT-01, TERMINAL-01, SETUP-02, UPDATE-01 | DONE | [Git, terminal and M8–M9](deliveries/m8-m9-delivery.md) |
| v3.9.0 | IMPORT-01, APPEARANCE-04, COMPOSITION-03 | DONE | [Selective import, gradients and alignment](deliveries/m10-m12-delivery.md) |
| v3.9.1 | #154 transport capacity, #155 render-tree capacity and save-result recovery | DONE | [Native capacity delivery](deliveries/native-capacity-v3.9.1.md#final-stable-delivery) |
| v3.9.2 | FIX-01–FIX-04, I18N-01: drafts, indicators, refresh consumers, historical diagnosis and task language | DONE | [Correctness delivery and publication](deliveries/correctness-maintenance.md) |
| v3.10.0 | APPEARANCE-05, PREVIEW-01, EXPLAIN-02: themes, color editing, sample scenarios and file diagnosis | DONE | [Appearance, previews and diagnosis delivery](deliveries/appearance-preview-diagnosis.md) |
| v3.11.0 | TASK-02, UPDATE-02 slice 1 | DONE | [Task browsing and version review](deliveries/task-version-review.md) |
| v3.12.0 | SOURCES-01, COMMAND-02, UPDATE-02 slices 2/3; #173 | DONE | [v3.12.0 delivery](deliveries/source-command-package-management.md#v3120-delivery-record) |
| v3.13.0 | All UX-03, COMPOSITION-04 and IMPORT-02 slices | DONE | [Draft history, repairs and reuse delivery](deliveries/draft-history-and-reuse.md) |
| v3.14.0 | APPEARANCE-07, APPEARANCE-06, PROFILE-02; #178/#180 | DONE | [Adaptive appearance and scenario delivery](deliveries/adaptive-row-scenarios.md) |
| v3.15.0 | All I18N-02 slices; incremental six-language maintenance | DONE | [Incremental language workflow delivery](deliveries/i18n-02-delivery.md#final-release) |
| v3.16.0 | Six additional UI/statusline languages; editor protocol 31 | DONE | [Twelve-language delivery](deliveries/language-expansion.md#final-release) |

</details>

<a id="technical-references-with-delivery-records"></a>

## Current technical references

The [development guide](../README.md) indexes current references, including [Native capacity and recovery](../native-capacity.md#presentation-boundary), [CI maintenance](../ci-maintenance.md) and [extension responsibilities and contracts](../extensions.md#responsibilities-and-contracts).

## TypeScript migration stages

The [TypeScript migration plan](migration/typescript-migration.md) links the completed stages: [TS-01 reference](../typescript-migration/ts-01/README.md), [TS-02 probes](../typescript-migration/ts-02/README.md), [TS-03 core/backend](../typescript-migration/ts-03/README.md), [TS-04 editors/recovery](../typescript-migration/ts-04/README.md), [TS-05 candidates](../typescript-migration/ts-05/README.md) and [TS-06 publication](../typescript-migration/ts-06/README.md). Original [TS-04 candidate](../typescript-migration/ts-04/candidate.md), [recovery](../typescript-migration/ts-04/recovery.md) and [Linux physical/deferred acceptance](../typescript-migration/ts-02/LINUX-20261014.md) remain historical evidence.

<a id="performance-reports"></a>

## Performance reports by version

| Version | Implementation | Report |
| --- | --- | --- |
| [PR #340](https://github.com/fbincon/claude-code-statusline/pull/340) | TypeScript | [Repeated key input in the Native editor](performance/native-navigation.md) |
| v3.1.4 | TypeScript | [PERF-01 post-migration performance](performance/perf-01.md) |
| v2.0.0 | Python | [Component-instance rendering](performance/performance-v2.0.0.md) |
| v1.13.0 | Python | [Language and search performance](performance/performance-v1.13.0.md) |
| v1.12.0 | Python | [Rendering and opt-in feature costs](performance/performance-v1.12.0.md) |
| v1.11.0 | Python | [Rendering performance comparison](performance/performance-v1.11.0.md) |

## Historical procedures and evidence

- [Release procedures](release-procedures.md) cover past releases, the TS-06 first release and Python/PyPI publishing.
- [Acceptance records](acceptance-records.md) retain Python and migration-stage commands, results and limitations.
- [Python implementation notes](python-implementation.md) preserve the [historical architecture](python-implementation.md#python-architecture), file safety, launchers and component layout.
- The [frozen Python archive](../../../archive/python/README.md) provides fixed sources and a separate verification procedure.
