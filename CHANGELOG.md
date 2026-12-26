# Changelog

**English** | [简体中文](CHANGELOG.zh-CN.md)

For changes between published versions, see the [development delivery records](docs/development/history/README.md#delivery-records).

## 3.18.0 — 2026-11-30

- Enable or disable components directly in the catalog and choose a specific copy when a type has multiple instances.
- Navigate version, installation, settings, shortcuts, and component search with clearer controls.
- Review the current Profile or project save target and preserve newer external source observations.
- Keep eligible subagent rows stable through refresh and confirmation, and show verified resumed durations and relative directories.
- Retain AgentRow integration ownership during recovery and reduce repeated subagent rendering work.
- Upgrade with display schema 17, editor protocol 33 and shortcut preferences schema 1.
- Published on npm, GitHub and Gitee on 2026-11-30. [Release notes](docs/releases/v3.18.0.md) · [Delivery record](docs/development/history/deliveries/v3-18-0.md#final-release).

## 3.17.0 — 2026-11-28

- Render custom subagent lines through the AgentRow Mod or the compatible Claude Code command callback.
- Customize shared keyboard shortcuts and use consistent component-list controls across both editors.
- Find Layout before Settings in both editors and see examples after component descriptions in the external editor.
- Use the external editor launched from Claude Code for up to 30 minutes, with automatic updates to visible task reports and job progress.
- Keep task timing, current state and tool activity tied to the prompt that owns them.
- Upgrade with display schema 17, matching editor protocol 33 and shortcut preferences schema 1.
- Published on npm, GitHub and Gitee on 2026-11-28. [Release notes](docs/releases/v3.17.0.md) · [Delivery record](docs/development/history/deliveries/v3-17-0.md#final-release).

## 3.16.5 — 2026-11-21

- Install, upgrade and recover bundled plugins on Claude Code 2.1.330 and report validation failures. [#292](https://github.com/fbincon/claude-code-statusline/issues/292)
- Keep both Retry and Close available in narrow Native editor panes. [#287](https://github.com/fbincon/claude-code-statusline/issues/287)
- Compare packages before applying the scoped maintenance job budget. [#288](https://github.com/fbincon/claude-code-statusline/issues/288)
- Retain display schema 17, editor protocol 32 and the existing storage formats.
- Published on npm, GitHub and Gitee on 2026-11-21. [Release notes](docs/releases/v3.16.5.md) · [Delivery record](docs/development/history/deliveries/v3-16-5.md#final-release).

## 3.16.4 — 2026-11-21

- Let GitHub sources follow the current worktree branch as it changes.
- Complete the default `npx @fbincon/claude-code-statusline` installation and open setup after confirmation. [#220](https://github.com/fbincon/claude-code-statusline/issues/220)
- Fix subagent display, session effort and task timing transitions.
- Correct permission-mode snapshots, context percentages, semantic separators and main-row styles.
- Improve editor controls and standardize Hong Kong Chinese wording.
- Keep display schema 17 and require matching editor protocol 32. A following GitHub source can write source registry 4.
- Published on npm, GitHub and Gitee on 2026-11-21. [Release notes](docs/releases/v3.16.4.md) · [Delivery record](docs/development/history/deliveries/v3-16-4.md#final-release).

## 3.16.3 — 2026-11-05

- Keep `/statusline-config` questions within the host tool's limits, retaining current values and combining all item/language pages before one save.
- Stop the type-based wizard before changing instance, group or alignment compositions; explain user-default scope and named-profile bindings accurately.
- Generate current appearance choices and document the nineteen shared slash-parser actions, with profile/project management kept in terminal commands or editors.
- Require literal argument handling in model fallback, check installation/ownership before questions and reread saved state before applying answers.
- Update `/statusline-configure` fallback guidance for the stable Node terminal editor, preserving tool restrictions and Windows command spelling.
- Published on npm, GitHub and Gitee on 2026-11-05. [Release notes](docs/releases/v3.16.3.md) · [Verified delivery](docs/development/history/deliveries/skill-workflows.md#final-release).

## 3.16.2 — 2026-11-01

- Use keyboard controls and native text fields in the task pane. Short terminals retain a visible report row, and clicking the report enables familiar reading keys.
- Give accurate undo/redo feedback, keep draft history out of active fields and open read-only catalog requirements from the Native add picker.
- Protect unsaved external editor changes on Esc and keep Alt, function-key sequences and literal pasted text from triggering commands.
- Keep the diagnosis caret and selection visible after resizing. Report scrolling follows the current page height.
- Published 2026-11-01. [Release notes](docs/releases/v3.16.2.md) · [Verified delivery](docs/development/history/deliveries/editor-input-delivery.md#final-release)

## 3.16.1 — 2026-10-31

- Preserve agent identity from runtime turn start through request/usage/completion, and reconcile delayed terminal batches by observed end time (#197).
- Retain command-source timeout failures, execution diagnostics and error observations independently of caller cancellation; reconcile automatic retry feedback with durable results after delayed settlement (#195).
- Treat explicit-target profile conflicts as definitive save refusals and open both editors' normal conflict review with draft/history and saved winner preserved (#196).
- Retain display schema 17, editor protocol 31 and existing source/runtime/storage formats, Native capacity boundaries and truthful historical coverage.
- Published 2026-10-31 on npm, GitHub and Gitee; [implementation and evidence](docs/development/history/deliveries/runtime-source-save-fixes.md#final-release) · [Release notes](docs/releases/v3.16.1.md).

## 3.16.0 — 2026-10-30

- Add complete Spanish, French, German, Brazilian Portuguese, Russian and Indonesian interface/statusline packs.
- Preserve independent language persistence and offline resources; use editor protocol 31 with unchanged display schema 17.
- Extend language combinations to 144 and actual-host capacity scenarios to 313, injecting the selected language into production previews.
- Keep required Native shortcuts, selection and a real preview visible when translated footer labels are long at 32×12.
- Localize the Native display-scheme and package-management entry captions using the shared translated descriptors.
- Preserve source-archive bytes across tar buffer boundaries and verify every exported Git blob before creating its manifest.
- Bound generated Node declaration types while retaining strict message keys and split Native modules.
- [Implementation and validation](docs/development/language-expansion.md) · [Release notes](docs/releases/v3.16.0.md).


## 3.15.0 — 2026-10-30

- Track source signatures, translation-bound acceptance, safe historical isolation and current English development fallback.
- Keep English/Simplified Chinese complete during development and enforce complete six-language public releases through verified PR/main/tag evidence.
- Add coverage, freeze, batch validation and explicit acceptance tools; preserve truthful multilingual search origins and offline effective resources.
- Keep display schema 17, editor protocol 30 and independent language persistence; retain 271 Native capacity cases and add twelve language cases plus installed 36-combination checks.
- [Implementation and validation](docs/development/i18n-02-delivery.md) · [Release notes](docs/releases/v3.15.0.md).

## 3.14.0 — 2026-10-29

- Add adaptive bars that retain percentages, used/remaining meaning and complete custom labels/icons.
- Paint continuous backgrounds across final Powerline rows, preserving overrides, groups, spacers, alignment and warnings.
- Add five scene schemes; use display schema 17 and editor protocol 30 without rewriting old files on read.
- Fix six-language Native style/group/history entry captions (#180).
- Add pinned-npm signature/provenance verification with explicit native full-tree audit limits (#178).
- Reconcile the latest package-review result after worker exit, preserving completed reviews instead of falsely reporting interruption.
- [Implementation and acceptance](docs/development/adaptive-row-scenarios.md) · [Release notes](docs/releases/v3.14.0.md).

## 3.13.0 — 2026-10-29

- Share bounded draft undo/redo, semantic change review and explicit concurrent-edit recovery in both editors.
- Review structural edits together with precise alignment repairs and accept them as one undoable action.
- Copy selected compatible visual fields and reuse complete groups with explicit dependencies, ID mapping and local-source rebinding.
- Use editor protocol 29; retain display schema 16 and portable/profile 1.
- External undo/redo uses Ctrl+Z/Ctrl+R; Native uses Ctrl+_/Ctrl+R and history-page U/R under the accepted host compatibility adjustment.
- Retain v3.13.0 with post-publication findings [#178](https://github.com/fbincon/claude-code-statusline/issues/178), [#179](https://github.com/fbincon/claude-code-statusline/issues/179) and [#180](https://github.com/fbincon/claude-code-statusline/issues/180) open; the delivery record includes the unintended model-request incident and restored preferences.
- [Release notes](docs/releases/v3.13.0.md) · [Implementation](docs/development/draft-history-and-reuse.md).

## 3.12.0 — 2026-10-28

- Add readable source state, saved GitHub check pages and reviewed binding reuse/cleanup.
- Add separately reviewed automatic commands: 300-second initial interval, active leases, fair context rotation and shared consumers.
- Execute verified package changes/recovery in both editors with explicit draft handling, retained progress controls and protected history cleanup.
- Keep unverifiable executor identity protected and block recovery until exit is confirmed.
- Fix ordinary npm-manifest permissions (#173); retain strict private recovery readers.
- Use editor protocol 28, source registry 3 and jobs 4; display 16 and command observation 1 remain compatible.
- [Release notes](docs/releases/v3.12.0.md) · [Implementation](docs/development/source-command-package-management.md).

## 3.11.0 — 2026-10-28

- Known post-publication issue: ordinary npm manifest permissions can cause a false local read/compatibility warning in the version page; [#173](https://github.com/fbincon/claude-code-statusline/issues/173) is deferred to later development at the maintainer’s request.

- Add a standalone `task view` command and external-editor entry; share filtering, search, folding, evidence layers and stable reading position with Native task details.
- Add local version/installation pages to both editors, with explicit metadata checks and independently cancellable verified dry-run reviews.
- Preserve saved configuration, unsaved drafts and installation bytes during reviews; keep package rollback and configuration-restoration review separate.
- Advance editor protocol to 27; retain display schema 16 and existing task/runtime/storage formats.
- [Release notes](docs/releases/v3.11.0.md) · [Implementation and validation](docs/development/task-version-review.md).

## 3.10.0 — 2026-10-28

- Add four registered themes and eight RGB gradient presets, visible color choices and reversible per-stop editing in both editors.
- Select deterministic sample scenarios and temporary width/row controls without changing display settings or collecting data.
- Explain per-row inactive/overridden styles and diagnose an explicit input file using the current draft, with input-only defaults in editors.
- Advance display schema to 16 and editor protocol to 26; retain read-only old-file migration, source authorization and save recovery.
- [Release notes](docs/releases/v3.10.0.md) · [Implementation and validation](docs/development/appearance-preview-diagnosis.md).

## 3.9.2 — 2026-10-28

- Share pending/unknown-save draft protection across both editors; add external Ctrl+K read-only reconciliation without repeating writes.
- Compose main/subagent bar labels, icons, percentages and direction once across six languages.
- Release GitHub refresh consumers independently so editor close, CLI interruption and automatic leases preserve other applicable work.
- Exclude later/untimestamped values and auxiliary fields from historical extension output and retain every instance/agent evidence pair.
- Initialize task language before descriptions/titles, retain it after failure, reload on retry/reopen and bound the plain task Pane with paging.
- Advance editor protocol to 25 and source jobs to 3; retain display schema 15, registry 2, observation 1, runtime 3 and UI preferences 1.
- Reduce Windows controlled-process startup overhead with an isolated native Job Object supervisor, preserving literal arguments, process-tree termination and package recovery (#157).
- Batch read-only npm registry/cache discovery while preserving configuration precedence and validation; add opt-in phase timing without changing command output (#157).
- Read macOS process identity and liveness through the native adapter, retaining the existing UTC token format and rejecting unverifiable identities without a timed `ps` subprocess (#157).
- [Release notes](docs/releases/v3.9.2.md) · [Implementation and validation](docs/development/correctness-maintenance.md).

## 3.9.1 — 2026-10-26

- Keep native editor drafts and libraries in the host and send only bounded visible presentation frames to the Client, repairing setup, import, schemes, sources, explanation and gradient blank panes (#154).
- Replace per-row blank framing with constant layout nodes, preserving usable tall panes and paging while reducing presentation dimensions when needed (#155).
- Keep save results separate from display failures; recover received drafts without repeating writes and check unknown saves by reading.
- Add production capacity regressions and Claude 2.1.310 on Linux, Windows and macOS, extending the required matrix to sixteen host combinations.
- Retain display schema 15, editor protocol 24, storage formats and Node 22/24 support.
- [Release notes](docs/releases/v3.9.1.md) · [Implementation and validation](docs/development/native-capacity.md).

## 3.9.0 — 2026-10-26

- Add selective, reviewed display imports for global settings and complete main/subagent sections across CLI and both editors.
- Add static RGB foreground and Powerline background gradients with three presets, 2–5 stops, threshold protection and grapheme-safe fitting.
- Add stable-ID column alignment for explicit main rows, hidden-slot handling, narrow-frame fallback and actionable reference validation.
- Repair verified Mod handoff and cache refresh for cross-protocol package rollback, preserving disablement and unrelated configuration.
- Advance display schema/editor protocol to 15/24; retain portable/profile envelope 1 and existing source/runtime formats. Verify published v3.7.0 and v3.8.0 upgrade, refusal, backup restoration and rollback paths.
- [Release notes](docs/releases/v3.9.0.md) · [Implementation and validation](docs/development/m10-m12-delivery.md).

## 3.8.0 — 2026-10-25

- Share bounded Git invocation policy, preserving supported filter semantics and reporting unavailable results when repository filters cannot safely run.
- Share actual-console color detection across setup, configure and slash editors; verified Windows VT defaults to 256 colors and restores console modes on exit.
- Connect interactive no-argument entry to reviewed persistent npm installation and existing setup, with verified durable Claude binding.
- Add explicit version checks, upgrades, rollback, interrupted-package recovery and separately approved configuration restoration, verified against the published v3.7.0 archive.
- Preserve Node 22/24, six languages, display schema 13, editor protocol 21 and existing source/runtime formats; add independent package compatibility and transaction records.
- Pin GitHub Actions to verified commits, add offline identity checks and weekly same-major Actions update proposals.
- [Release notes](docs/releases/v3.8.0.md) · [Implementation and validation](docs/development/m8-m9-delivery.md) · [CI maintenance](docs/development/ci-maintenance.md).

## 3.7.0 — 2026-10-24

- Add optional short percentage bars for context and quota metrics, retaining numeric defaults and observation semantics.
- Add linked component groups, primary-led fitting and optional shared Powerline backgrounds in both editors and CLI.
- Add separately reviewed, persistent GitHub refresh policies governed by active-session leases, identity checks, deduplication, cancellation and backoff.
- Add `session-cost-rate` with a session/API denominator, a one-minute minimum and explicit estimate units.
- Advance display/editor interfaces to 13/21, source registry/jobs to 2 and runtime to 3, retaining old observation compatibility and read-only display migration.
- [Release notes](docs/releases/v3.7.0.md) · [Implementation and validation](docs/development/m4-m7-delivery.md).

## 3.6.0 — 2026-10-23

- Add separately registered, explicitly enabled JSON, GitHub PR/CI and command sources with complete shared editor/CLI management.
- Separate manual refresh from rendering; mark stale/failed results and isolate project, session, account, branch and HEAD identities.
- Add optional OSC 8 links and shared component capability descriptions while preserving existing defaults, instances and profiles.
- Advance display schema to 10 and editor protocol to 17; portable transfers clear machine source bindings, and old files migrate only on explicit save.
- [Release notes](docs/releases/v3.6.0.md) · [Implementation and validation](docs/development/extensions.md).

## 3.5.0 — 2026-10-23

- Add `setup`: read-only checks, scheme preview, explicit display/integration commits and truthful partial-failure recovery.
- Add three complete schemes and shared Quick setup Save as, retaining existing presets, profiles, project bindings and opt-outs.
- Add configurable Powerline padding, separators, end decorations and cross-line colors; preserve ASCII task/agent state markers.
- Advance display schema to 9 and editor protocol to 16, with read-only legacy migration and backed-up explicit writes.
- [Release notes](docs/releases/v3.5.0.md) · [Implementation and validation](docs/development/setup-appearance.md).

## 3.4.0 — 2026-10-21

- Add named display schemes and shared management in both editors, preserving an independent user-default snapshot.
- Bind user-owned project/worktree roots with most-specific selection, attributable fallback and revision protection.
- Add `/statusline-task` and text/JSON CLI inspection of attributable task and agent evidence without collection or repair.
- Advance editor protocol to 15; retain display schema 8, runtime 2, lifecycle 4, portable 1 and UI preferences 1.
- [Release notes](docs/releases/v3.4.0.md) · [Implementation and validation](docs/development/profiles-projects-tasks.md).

## 3.3.0 — 2026-10-20

- Add read-only real-input diagnosis with attributable evidence, per-instance visibility and width outcomes.
- Support linked-worktree metadata and an optional cache-miss explanation component while retaining unknown evidence explicitly.
- Advance editor protocol to 14 with unchanged display and runtime schemas.
- [Release notes](docs/releases/v3.3.0.md) · [Implementation and validation](docs/development/real-input-diagnostics.md).

## 3.2.0 — 2026-10-19

- Share grapheme cursor editing, insertion, forward/backward deletion and horizontal scrolling across both editors; report rejected input and queue overflow.
- Add explicit Quick setup from use case through appearance/sample to draft editing or transactional Save; cancellation retains the previous draft.
- Explain configuration and sample visibility per instance, separating local requirements from rendering outcomes and unobserved live availability.
- Advance editor protocol to 13 while retaining display schema 8, runtime protocol 2 and portable 1; keep external drafts open after save failures.
- [Release notes](docs/releases/v3.2.0.md) · [Implementation and validation](docs/development/configuration-experience.md).

## 3.1.4 — 2026-10-19

- Keep bare runtime observations and read-only runtime preferences outside management, display and interface-language initialization.
- Coalesce immutable usage-index page publication under the existing cache lock, with bounded serialized staging, durable writes and exact replay accounting.
- Add verified installed-package benchmarks with complete cache snapshots, separate diagnostics and fresh-process peak RSS; retain the historical D06 results.
- Preserve Node 22/24, public commands, disk formats and all existing functional release gates.
- [Release notes](docs/releases/v3.1.4.md) · [Performance work and evidence](docs/development/performance/perf-01.md).

## 3.1.3 — 2026-10-19

- Repair Windows private editor bridging and current npm/PATH entry ownership without accepting foreign installations.
- Restore doctor checks for complete skill bodies, runtime write permission and valid host options; preserve language/version queries and task ownership.
- Correct execution-clock trust after wall adjustments and missing starts, transcript replacement and replay after message-ID compaction.
- Retain exact disk-backed usage identities with a bounded hot cache and atomic commits; preserve legacy caches and expose irrecoverable coverage as unavailable.
- Reject unsafe backup ancestors before writing; update current bilingual development, metric and troubleshooting guidance.
- [Release notes](docs/releases/v3.1.3.md) · [Implementation and validation](docs/development/post-migration-fixes.md).

## 3.1.2 — 2026-10-19

- Fix picker guidance crashes and catalog/instance ID collisions in both external-editor scopes.
- Start text components at their body; preserve Unicode through preview, cancel, save and reopen.
- Retain independent Settings/Layout focus and scroll, and account for group headings during form paging.
- Honor monochrome TERM capabilities and remove resolved form errors while retaining unrelated notices.
- Add product/protocol/installed-terminal regressions, conservative documentation-only CI routing and version-specific release approval dates.
- [Release notes](docs/releases/v3.1.2.md) · [Implementation and validation](docs/development/external-tui-regressions.md).

## 3.1.1 — 2026-10-18

- Render complete external-TUI group separators in bold cyan; retain terminal-default frames, full-row selection and six-language support.
- Restore external field labels, contextual shortcuts, search highlights and match snippets; fix duplicate action keys, inheritance localization, double ellipses and preview plurals.
- Show pending configuration text edits accurately, preserve literal user text, and keep size information and exit controls visible in small terminals.
- Separate terminal drawing responsibilities and add product regressions for styles, input contexts, Unicode and color capabilities without changing public commands or protocol formats.
- [Release notes](docs/releases/v3.1.1.md) · [Validation and delivery](docs/development/external-tui-parity.md).

## 3.1.0 — 2026-10-18

- Support product runtimes Node 22 and 24 while retaining the reproducible development/build toolchain; require 32 additional runtime installation cases.
- Split Traditional Chinese into Taiwan `zh-TW` and Hong Kong `zh-HK`; retain `zh-Hant` as a Taiwan compatibility alias without read-time writes.
- Cover CLI, both editors, previews, search and statuslines in six languages; upgrade editor protocol to 12 while retaining persisted formats and transactional backup protection.
- Record a separate version-specific decision for the six existing acceptance gaps; all new automated checks remain required.
- [Release notes](docs/releases/v3.1.0.md) · [Implementation and validation](docs/development/node-regional-languages.md).

## 3.0.0 — 2026-10-18

- Ship the TypeScript implementation as the stable npm distribution, with bundled native dependencies, reproducible builds and identical GitHub/Gitee assets.
- Default both native timing and advanced live collection off; preserve saved preferences and explicit collector flags, basic hook/transcript timing and editor defaults.
- Restore complete external TUI frames, grouped separators, aligned columns, full-row selection, cyan headings and bold shortcut keys across all pages.
- Add source-bound stable readiness, `latest` download/install checks and a v3.0.0-only maintainer decision accepting disclosed validation gaps without marking them passed.
- Preserve configuration/protocol compatibility, Python rollback and the frozen reference. D06 remains FAIL; PERF-01 is separate.
- [Release notes](docs/releases/v3.0.0.md) · [Installation and upgrade](docs/USER_GUIDE.md#installation-and-integration).

## 3.0.0-beta.1 — 2026-10-18

- First TypeScript preview with a reproducible offline npm package, source archive and verified GitHub/Gitee delivery.
- Unified application/Mod version identity; both compatible editors default on while retaining opt-outs.
- Preserve configuration/protocol formats, explicit recovery and Python v2.0.0 rollback; document physical/desktop validation still required for stable.
- Add preview feedback and source/artifact-bound acceptance. D06 FAIL remains disclosed; PERF-01 is separate.
- [Release notes](docs/releases/v3.0.0-beta.1.md) · [Preview guide](docs/PREVIEW.md).

## 2.0.0 - 2026-10-11

- Promote component composition to stable: repeated metrics, literal text, flexible spacers, independent instance options, and opt-in left/right and repeated-metric presets. Existing default display content remains unchanged.
- Both editors and the CLI support scoped instance creation, copying, ordering, disabling and removal; import review preserves instance identity. Native shortcuts are A/D/X, and external shortcuts are Ctrl+A/Ctrl+D/Ctrl+X.
- Stable installation requests both supported editor entries by default while preserving explicit disablement. Run `claude-statusline install` after updating the package, then restart Claude Code.
- Migrate display v1–v7 to schema 8 with backups on writes; editor protocol 11 requires matching bundled resources. Restore a compatible backup before downgrading; portable v1, UI preferences v1 and runtime v2 remain independent.
- Include bilingual composition and recovery documentation, installed terminal captures, and measured cold/warm performance costs. Keep the v2.0.0a1 preview and its artifacts intact.

## 2.0.0a1 - 2026-10-11

- Add scoped component instances with stable identities and independent formatting, appearance, conditions and width; repeated metrics reuse raw observations within a frame.
- Add literal text, one flexible spacer per row, and left/right and repeated-metric presets. Preserve display defaults and priority/grapheme fitting under width pressure.
- Both editors list configured instances with a type picker, add/copy/disable/move/remove actions and identity-based import review. Add `config instance`; legacy type commands reject ambiguity and compositions they cannot preserve.
- Advance display schema to 8 and editor protocol to 11. Read v1–v7 without rewriting; back up before actual saves/install migration. Downgrades require compatible backups. Portable v1, UI preferences v1 and runtime v2 remain independent.
- Document composition, CLI and architecture in both languages; add installed-package PTY acceptance and Claude Code 2.1.296 runtime checks on three platforms.

## 1.13.0 - 2026-10-11

- Add general Traditional Chinese (`zh-Hant`), Japanese (`ja`) and Korean (`ko`) across CLI, both editors, previews and main/subagent output; retain explicit independent language choices and English defaults.
- Generate shared language registration, types and resources from one ordered registry. Ship complete five-language packs with coverage, placeholder and terminal-safety validation.
- Load only the requested generated statusline language module and cache interface packs. Prepare multilingual search fields and Unicode positions before editing; custom-label changes refresh their own entry.
- Advance the editor protocol to 10 while retaining display schema 7, interface preferences v1 and runtime protocol v2. Document language reset before downgrades and retain matching Mod/backend checks.
- Extend resource-addition, five-language persistence, all 25 UI/output combinations, Unicode, packaging and installed-terminal validation. Keep English and Simplified Chinese documentation as the maintained documentation languages.


## 1.12.0 - 2026-10-10

- Reject future or invalid display configuration before installation mutates files, including with `--force`; retain uninstall recovery and transactional backups when migrating through configuration saves or installation.
- Add scoped visibility rules for confirmed clean Git, zero active agents, empty task lists and raw used-percentage thresholds. Preserve unknown/stale/partial observations and existing missing-data behavior; reuse shared lazy collectors.
- Add per-item foreground/background colors, classic/dark/light/terminal themes, terminal-default overrides and ANSI fallback. Enabled warning/critical foregrounds take precedence without changing explicit backgrounds.
- Add opt-in Powerline blocks to main and subagent rows with ASCII defaults, optional font-dependent arrows, complete resets and grapheme-safe width fitting. Appearance-only subagent overrides preserve ordinary fitting.
- Advance display configuration to schema 7 and the editor protocol to 9. Both editors and the CLI share scoped controls, complete drafts, import review and portable exports; read v1–v6 without writes and back up migration on configuration saves or installation.
- Add bilingual guidance, original installed-terminal captures, cross-language validation fixtures, fixed legacy snapshots and appearance performance scenarios. Runtime protocol v2 and portable format v1 remain independent.

## 1.11.0 - 2026-10-10

- Unify Python and native-editor cell widths with fixed Unicode 18.0 extended graphemes. Preserve combining characters, emoji, skin tones, flags, keycaps and ZWJ sequences across wrapping, clipping, highlighting and editing.
- Track foreground/background/bold state cumulatively, including ANSI 16/256 colors, RGB and independent default resets. UI protocol v8 adds background spans; persisted display v6, portable v1, interface preferences v1 and runtime v2 remain compatible.
- Paint whole text runs on VT-capable curses terminals, clear stale frames and preserve safe whole-cluster fallback on unsupported backends. Keep the existing native light/dark preview choice separate from display configuration.
- Generate compact, reproducible Unicode tables offline, retain licenses and source hashes, and validate both implementations against official conformance cases. Keep the full reference library out of runtime imports.
- Expand isolated startup, transcript, agent and Git benchmarks, including immutable-source alternating comparisons and raw samples. Bound repeated short-text work with grapheme/width caches.

- Keep the external editor responsive to exit signals without repeated idle redraws.

## 1.10.0 - 2026-10-10

- Add local ranked bilingual search across IDs, names/descriptions, custom labels and categories, with actual-match highlighting, Ctrl+F category selection, stable ties and filtered reorder protection. Normalize catalog categories without changing IDs or default selections.
- Add bilingual read-only source/requirement guidance for every main/subagent item, including measurement scope, verified host gates, independent collector requirements and setup entry points. Static guidance never claims live availability or enables collection.
- Add expandable import differences and candidate previews to both editors. Accept replaces only the unsaved draft; cancellation/errors retain it, and explicit saves keep revision/backup/transaction checks. Keep the original import API and advance the UI protocol to v7 independently of display v6, portable v1, UI preferences v1 and runtime v2.
- Add shared cross-language fixtures, strict protocol and modal regressions, installed terminal discovery/import acceptance, bilingual help and preset purposes. Python and both Mod manifests use 1.10.0.
- Fix a Windows race when independent processes create the same empty lock file: acquire the byte-range lock without an unprotected initialization write. Existing lock files remain compatible.

## 1.9.0 - 2026-10-10

- Add independent English/Simplified Chinese main and subagent output language, with immediate draft previews and normal display Save/Cancel semantics in both editors. Add CLI setters and an optional atomic apply flag; legacy guided configuration reads the interface preference and saves output language with other answers.
- Advance display schema/configuration protocol to v6; read/import v1–v5 as English without rewriting, migrate only on explicit saves, preserve language in revisions/exports/presets and restore English on display reset. UI preference schema v1, runtime protocol v2 and portable envelope v1 remain independent.
- Generate a lightweight Python subset from canonical resources; localize complete phrases and known values, preserve technical units/raw data and use owned label boundaries to protect user text. Add single-line resource validation, hermetic CLI tests, bilingual documentation/captures, package and terminal acceptance.

## 1.8.0 - 2026-10-10

- Add shared English/Simplified Chinese resources for CLI help, errors, installation/configuration/diagnostics and both editors. Generate native TypeScript resources from Python JSON with key/placeholder/control-character and package synchronization checks.
- Store independent schema-v1 language preferences in `statusline-ui.json`; add `config language show|set|reset` and invocation-only root `--language en|zh-CN`. Default to English, protect future schemas, back up explicit repairs, preserve the prior choice on write failure and retain preferences across reinstall/ordinary uninstall.
- Add immediate English / 简体中文 switching while retaining page, selection, input/search and unsaved display drafts. Search both languages, IDs and custom labels; repaint external wide-character cells and recalculate existing terminal budgets. Preserve canonical IDs/values, machine JSON and actual statusline output.
- Advance configuration protocol to v5 with UI preference operations and semantic message metadata; retain display schema v5 and runtime protocol v2. Add bilingual guides, translation contribution rules, real Linux PTY image provenance and bounded complete-workflow tests. Python and both Mods use 1.8.0.

## 1.7.8 - 2026-10-09

- Add an independent light/dark Preview background choice to the in-session editor, remembered immediately as a UI preference without changing display drafts, portable exports or the actual status line. Default to the previous dark surface; recover the previous choice on storage failure.
- Preserve production RGB and terminal ANSI slots, plain terminal foregrounds, complete row padding and loading/empty/error/overflow backgrounds. Preview titles identify both the palette and background; interface chrome still follows the applied Claude theme.
- Add preference persistence/cancel/failure and Unicode/color regressions, four independent terminal/theme capture fixtures with default/ANSI comparison images, and bilingual instructions. Python and both Mod manifests are 1.7.8; configuration/protocol compatibility is unchanged.

## 1.7.7 - 2026-10-09

- External TUI headings, shortcuts and descriptions use terminal-default text instead of fixed white/cyan or dim attributes; selection reverses the defaults for light/dark terminal profiles.
- Preview the selected default/ANSI palette on the current terminal background, show its choice in the title, and preserve default text/resets and capability-quantized samples; fall back on unsupported defaults, monochrome and color-pair failures/exhaustion.
- Centralize external color/style roles, preserve compatibility exports and add light/dark capture analysis, recorded ANSI palettes, preview-fill checks and cross-platform color-allocation regressions.
- Update bilingual usage, architecture and validation documentation and add terminal-capture reconstructions; Python and both Mod release manifests are 1.7.7 with existing configuration/protocol compatibility.

## 1.7.6 - 2026-10-09

- Follow applied Claude themes in the in-session editor using explicit semantic text/background/selection colors, bold primary-text shortcut keys, readable inactive descriptions and themed recovery controls. Preserve separate host preference Apply and existing editor/protocol behavior.
- Fill sample preview rows with a dedicated dark background while retaining original RGB/ANSI spans and a neutral foreground for uncolored samples; share accurate default/reverse color decoding between capture rendering and PTY acceptance.
- Add page/state, separate theme Apply/refusal and terminal color regressions; extend fixed-host CI to Claude Code 2.1.294 on all three platforms and require 13 Python/build plus ten Mod jobs. Add reproducible theme captures and bilingual instructions.
- Synchronize Python and both Mod release manifests to 1.7.6.

- Generate Gitee wheel instructions as verified download links followed by local pipx installation. Direct pip/pipx asset URL downloads can return HTTP 403 while browser/curl downloads succeed; preserve published package bytes and GitHub installation commands.

## 1.7.5 - 2026-10-08

- Use relative documentation, language, license and screenshot links so the same main branch works on GitHub and Gitee. Generate fixed-tag GitHub links only in package metadata for the PyPI description; source READMEs retain generic package commands and no version/update section.
- Add a local Gitee Release-note renderer using public GitHub metadata and verified Gitee attachment URLs. Preserve historical package names, tags, support claims and prerelease status; document repeatable task-driven synchronization and note backups.
- Synchronize Python and both Mod release manifests to 1.7.5. CLI, configuration, runtime behavior and the repository layout remain compatible.
- Wait up to three minutes for newly uploaded versions to become visible in the package index. Retry only incomplete/404 reads; reject permission, identity and checksum errors immediately without repeating uploads.

## 1.7.4 - 2026-10-08

- Rename the distribution to `fbincon-claude-code-statusline` for PyPI while preserving the `claude_statusline` import, `claude-statusline` CLI, configuration ownership and portable exports. Synchronize Python and both Mod manifests at 1.7.4.
- Add tokenless GitHub Actions publishing from verified Release attachments: exact-tag/main CI gates, TestPyPI acceptance, formal upload on Release publication, index download/install checks and verified retries of partial uploads. Keep the same original assets across PyPI, GitHub and Gitee.
- Use version-independent PyPI commands in both READMEs, resolve long-description image/document links, expand the repository tree, and document existing wheel migrations and the bilingual maintainer publishing process. Validate strict package metadata in CI.

## 1.7.3 - 2026-10-07

- Report the actual supported display schema in doctor success and migration messages; derive the apply-draft requirement from the same constant. Add read-only legacy/current/future-version regressions.
- Refresh both README galleries with 21 original TUI screenshots grouped by entry, platform and page. Archive the former 18-image gallery with original PNG bytes, source records and hashes.
- Audit bilingual README, user/CLI guides, display definitions and development docs. Correct catalog counts to 60 main/14 subagent items, protocol-v4 examples, independent timing/metrics defaults, CI coverage and task-completion explanations; retain historical acceptance records.
- Document optional execution time, incomplete coverage, canonical task-timer and its prompt-timer alias, and independent native/session/API durations. Synchronize Python and both Mods to 1.7.3 and stable installation links.

## 1.7.2 - 2026-10-07

- Rename the in-session heading to Configure Status Line and match the cyan section titles. Display uppercase letter keys with lowercase descriptions, retaining numbered page labels and standard modifier-key spelling.
- Consolidate controls in a state-aware wrapping footer. All pages put Tab first; Main/Subagents order is Tab, Space, select, order, format and search. Keep Filter's search entry, show H/A only in the applicable Settings state, and separate editing/recovery controls from ordinary actions.
- Share footer geometry with keyboard pagination. Minimum 32×12 panes preserve the selected row and a real sample preview, shortening descriptions and omitting secondary hints when height is limited.
- Accept both ASCII cases for ordinary shortcuts outside editing; preserve literal mixed-case text, Ctrl/Meta combinations and Shift+Tab. Update official regressions, installed terminal acceptance and bilingual instructions.
- Synchronize Python and both Mods to 1.7.2. Existing configuration, protocols, installation preferences and timing behavior remain compatible; retain historical screenshots and provenance.

## 1.7.1 - 2026-10-07

- Put in-session Client section titles on the frame edge and fill Settings, Layout and item-detail pages using actual group/field rows. Paging retains field offsets and resizing retains draft input and selection.
- Keep Layout mode, row boundaries and item fitting in consecutive groups, and group item formats before fitting controls. Align field/value columns by terminal cells.
- Draw white bold shortcut keys and regular dim action descriptions in both editors; fit complete shortcut groups in narrow viewports. Retain h to show/hide clearly named Claude preferences and their separate Apply action.
- Move the existing Linux, macOS and Windows Layout examples into the README platform galleries. Preserve PNG bytes and capture provenance; remove the duplicated user-guide examples and gallery redirects.
- Synchronize Python and both Mods to 1.7.1. Display schema v5, configuration protocol v4, runtime protocol v2, saved preferences and installation defaults remain compatible.

## 1.7.0 - 2026-10-07

- Promote the accepted task timing preview after the maintainer confirmed v1.7.0a1 validation on Linux, macOS and Windows. Exact OS, architecture, terminal and host versions were not supplied with this confirmation.
- Synchronize Python and both Mods at 1.7.0, update stable installation and upgrade links, and publish a new stable Latest release. Compatible stable installs request both editors and preserve recorded disablement; native timing and advanced metrics retain their independent preferences.
- Retain the accepted task clocks, submission and agent ownership, wait-coverage diagnostics, compatibility aliases and schema contracts: display v5, configuration protocol v4, runtime preferences v2, runtime protocol v2 and lifecycle v4.
- Require PR, merge and tag CI, fixed-merge package inspection, independent rebuild/install, installed editor and runtime smoke, captured-session revalidation and draft/public asset verification. Preserve the a1 tag, assets, prerelease status and original shared-budget ledger; stable promotion uses no new paid model calls.

## 1.7.0a1 - 2026-10-07

- Replace the prompt clock with a persistent task lifecycle and independent immutable pause/resume clock. Default `task-timer` includes submission, queueing, child agents, reports and main wrap-up; retain `prompt-timer` as an alias in commands, imports, item options and layouts.
- Add opt-in `task-active-timer`, shown only with complete identity, event, wait and boot-clock evidence. Preserve native turn duration separately; successful endings, failures and interruptions freeze. Treat raw Stop as a candidate, resume on verified activity, and confirm compatibility endings from matched transcript or verified idle evidence.
- Default native timing metadata on for Claude Code 2.1.289+ while keeping advanced metrics opt-in. Runtime preferences v2 preserve old explicit opt-outs and add independent timing switches; display v5, configuration protocol v4, runtime protocol v2 and lifecycle v4 retain supported older reads and shared compatibility entry points.
- Use stable Windows boot identity, strict execution-clock degradation and an incremental bounded submission index. Preserve historical frozen values without inventing execution time, and retain explicit background-report/message links across parallel wrap-up.
- Add regression, default native/disabled collection, shared-budget real Linux lifecycle and history-size performance checks; document migration, downgrade and preview/platform acceptance boundaries. This release is a prerelease with Latest disabled; stable installation links remain at v1.6.1.

## 1.6.1 - 2026-10-05

- Give all four external TUI pages and item forms distinct page titles, continuous groups, aligned columns, selection and separate Preview. Titled frames start at 64×20; 64×18–19 uses compact separators. Global and page controls have separate rows.
- Group Settings by purpose and separate Layout mode, row boundaries and item fitting. Dispatch legacy controls by stable field key; group headings are nonselectable and consume viewport/paging budget.
- Isolate pure UI geometry/windows, add boundary/Unicode/color regressions and installed-package five-size PTYs, and document actual captures in both languages. Python and both Mods are 1.6.1; display v4, configuration protocol v3, runtime protocol v1 and recorded preferences remain compatible.

## 1.6.0 - 2026-10-05

- Promote the accepted Phase 5 preview after the maintainer confirmed v1.6.0a1 acceptance on Linux, Windows and macOS. Unprovided OS/architecture/terminal/host metadata remains unknown; retain the known macOS Client input limitation.
- Synchronize Python and both Mods at 1.6.0 and update current installation/upgrade links. Stable editor defaults enable compatible entries, preserving explicit false; live collection remains independently opt-in and preserves recorded preferences.
- Retain the eleven opt-in items, committed branch comparison, frozen ended-agent durations and accepted runtime implementation. Display schema v4, configuration protocol v3 and runtime protocol v1 are unchanged from a1; older display files migrate only on save. Preserve preview tags/assets/release type and capture provenance.
- Require all 20 PR/merge/tag jobs, fixed-merge wheel/sdist inspection and independent rebuild/install, installed-wheel PTYs, draft/public SHA256 and isolated URL installations before stable delivery. Revalidate captured runtime records without new paid calls or resetting the original ledger.

## 1.6.0a1 - 2026-10-05

- Add an independently owned, opt-in live-metrics Mod for fixed Claude Code 2.1.289 hosts, separate from editor enablement.
- Add strict runtime protocol v1, bounded session/prompt/agent history, atomic concurrent storage, exact retry identities and freshness/invalidation diagnostics.
- Package both Mods through shared version/hash inventories; extend official installation smoke and fixed-host CI to Windows/macOS 2.1.289. The complete preview uses display schema v4/configuration protocol v3; runtime protocol v1 remains independent.

- Add five opt-in task-scoped state, permission, active-agent, checklist and last-tool items, with deterministic previews, transparent partial markers and read-only diagnostics.


- Add cached committed merge-base branch diffs and shared base-ref configuration; move display to schema v4/configuration protocol v3 with write-only migration. Freeze ended subagent duration from reliable end evidence even when live metrics are off; preserve timer priorities.

- Add host-observed latest-request TTFT/output rate and cache-inclusive complete-task token items, verified spawn/lifecycle attribution, explicit incomplete coverage, passive official cost observations and a shared-budget real-session acceptance harness.

## 1.5.0 - 2026-10-05

- Promote the verified Phase 4 preview after maintainer-confirmed Linux/Windows human acceptance and macOS standalone TUI/CLI acceptance. Preserve the historical macOS Client input limitation; exact terminal/OS/host metadata remains unknown.
- Synchronize Python/Mod at 1.5.0 and stable installation/upgrade links. Both editor entries default on for supported hosts, preserving recorded false and independent compatibility suspension.
- Retain display schema v3, JSON protocol v2, existing appearance and the accepted formats, explicit layouts, presets, portable files and separate actual-row Claude preference application. Preserve a1 tags/assets and capture provenance.
- Require PR/merge/tag CI, final installed-wheel PTYs, independent package rebuild/install, SHA256 and public installation verification before stable Latest publication.

## 1.5.0a1 - 2026-10-05

- Keep actual content ahead of scope decoration in narrow explicit rows and preserve form selection when enabled items are removed.

- Add complete scoped forms and Layout to both editors, preset/import/export draft actions, and actual-row Claude appearance/time/title/behavior preferences with separate per-row Apply. Validate real curses Ctrl+S without terminal flow-control loss and extend fixed-host CI to Linux 2.1.289.

- Add editable minimal/developer/monitoring/multi-agent presets and versioned portable JSON import/export. Imports validate before saving, exports exclude installation/runtime/Claude preferences and protect existing files and live resources.

- Add explicit rows with priority/terminal-cell width fitting and shared production previews. Subagent filtering, completed hiding, row and task-text limits emit empty content without changing host order.

- Add opt-in schema-v3 format settings: short models, numeric formats, labels/icons, risk thresholds, used/remaining allowances and reset styles. Read v1/v2 without writes and migrate with a backup on save.
- Move the internal JSON contract to protocol v2 and preserve all new fields through complete Client/curses saves; retain owned protocol-v1 resources for upgrade/uninstall.

## 1.4.0 - 2026-10-04

- Add opt-in estimated gateway spend amount/period and cumulative input/output tokens. Sum raw cache-inclusive integers using existing all-session snapshots/deltas and expose unavailable data separately from observed zero. The catalog now has 48 main / 14 subagent items.

- Track cumulative input/output observations independently, hide absent counters and preserve known totals and per-counter deltas across partial cost snapshots. Recover availability once for older cached sessions without recounting message IDs.

- Add eleven opt-in cache/session/Git items: cache warmth/expiry and official main request/miss counts, output style, named/full/short session identity and independent Git fields. Share one Git collection across compound/components and retain unknown versus cold cache state.

- Add nine opt-in independent main metrics and four agent metrics, preserving compounds/defaults and schema v2/protocol v1. Suppress expired allowances and provide deterministic countdown previews; document metric scopes and downgrade recovery.

- Add original Linux, Windows and macOS screenshots of the in-session Client with Claude Code 2.1.289 to both READMEs and the image index.
- Record the maintainer's normal Linux/Windows interaction and unresolved macOS input problem separately from historical acceptance; document official Terminal.app/iTerm2 mouse reporting checks and alternative configuration entries without claiming a verified fix.

## 1.3.0 - 2026-10-04

- Promote the accepted a2 Client interaction after maintainer-confirmed human acceptance on Linux, Windows and macOS.
- Default both external `/statusline-configure` and in-session `/statusline-configure-native` on, preserving recorded disablement. External needs 2.1.258+, Client 2.1.287+; older/unknown hosts suspend independently and restore after upgrade/reinstall.
- Persist external disablement as schema-v1 false; suspend verified owned plugins with locked backups/rollback while preserving user plugin disablement. Refresh disabled plugins' owned resources and backend binding during package upgrades.
- Integrate Native into bilingual README common configuration and user-guide navigation; complete combinations, preference files, compatibility, recovery, upgrades and release instructions, preserving legacy anchors and a2 capture provenance.
- Synchronize Python/Mod at 1.3.0 and update stable links/Latest; display schemas and JSON protocol v1 remain compatible.

## 1.3.0a2 - 2026-10-04

- Keep `/statusline-configure` as the external terminal TUI and make `/statusline-configure-native` the experimental in-session Client; independently install, disable and use both.
- Restore enabled owned external resources removed by old native migration; remove the Mod's external alias/primaryCommand, check collisions independently and prune obsolete empty directories so disable/re-enable works after upgrading.
- Add Client arrow navigation/order, Tab pages, Space toggles, explicit search, Ctrl+G cancellation and s/f saving; explain initial click and host-owned Esc.
- Separate content/preview with grouped borders, emphasized headings, setting groups, aligned columns and compact layouts; retain separate Claude preference application and uncertain-save checks.
- Use copied snapshots and cumulative acknowledged input to prevent frozen drafts, lost keys, duplicate saves and stale responses; both save paths share revision protection.
- Cover installation combinations, upgrade recovery, cross-editor saves, Client, distributions and real PTYs; update bilingual guides and capture provenance.
- Record a1 human acceptance on all three platforms; a2 Client human acceptance was separately pending at preview publication. Prerelease publication keeps Latest at v1.2.0.

## 1.3.0a1 - 2026-10-04

- Preview direct checked native item rows, horizontal tabs, paged content, compact settings and a bounded bottom sample preview.
- Match standalone TUI ordering for enabled/disabled and filtered items; preserve per-scope selection and request focus after page changes.
- Add f save/close alongside s save/continue; fold host preferences behind h and retain pending preferences, independent application and unknown-save reconciliation.
- Separate editor/navigation/numeric logic and UI components/pages; package nested runtime modules and validate staging/cache resources.
- Record the isolated Client focus/key limitation and new automated checks; keep stable v1.2.0 and require new three-platform human acceptance for v1.3.0.

## 1.2.0 - 2026-10-04

- Promote the native configuration editor after confirmed human acceptance on Linux, Windows 11 and macOS 14.5. Unprovided architecture/terminal details remain unknown.
- Prefer native integration by default on compatible hosts, preserving explicit native/plugin disablement and compatibility fallbacks.
- Keep explicit compatibility preference repair and force behavior available on older hosts; independently validate stable default activation and compatibility smoke.
- Synchronize Mod/backend versions, stable installation links, acceptance records and release documentation. UI/runtime modules remain the accepted preview implementation.

## 1.2.0a1 - 2026-10-04

- Add the native Main, Subagents and Settings editor with catalog-driven selection, exclusions, ordering and sample preview. Save complete drafts with revision protection, retain the pane after success, and check uncertain save outcomes before retry.
- Apply actual theme/verbose host preferences separately and report locked/refused/partial results. Preserve drafts in narrow panes and invalidate stale responses on close/reload.
- Bundle matching runtime Mod resources in wheels from one maintained source. Install through an owned local marketplace, bind the selected backend, migrate owned configure entries, preserve explicit disablement, and support suspension, downgrade and uninstall recovery.
- Diagnose resource hashes, versions, protocol, enablement and backend binding separately from unverified current-session loading. Fix Windows npm/console entry resolution and macOS aliases.
- Share the scoped catalog and JSON describe/read/preview/apply contracts with CLI/curses/wizard; add generated TypeScript, platform native checks and documented real terminal captures.
- Keep preview native integration opt-in and v1.1.1 as Latest. Linux human acceptance is confirmed; Windows/macOS native human acceptance is pending, so stable v1.2.0 remains gated.

## 1.1.1 - 2026-10-03

- Preserve full multi-agent task duration before and after final Stop, including main-agent wrap-up.
- Freeze failure/interruption evidence and make duplicate terminal hooks and single-turn calibration idempotent.
- Keep transcript prompt ownership across incremental reads and queued hooks; reject unowned durations and invalid values.
- Clarify task, native-turn, session-runtime and API-wait definitions; correct the `cost` description.

- Keep background-agent result notification IDs in the original human task and wait for outstanding reports before final wrap-up.
- Resolve submission evidence before freezing and prevent later transcript scans from changing terminal duration.
- Split implementation into configuration, rendering, runtime, integration, UI and platform subsystems; retain legacy Python entry points and isolate shared storage/ownership.
- Group tests by subsystem, fix moved source/Terminal paths, and centralize bilingual documentation, package checks and opt-in acceptance under `tools/`.

## 1.1.0 - 2026-10-03

- Promote macOS core functionality and the standalone TUI to supported status on macOS 14+, Intel / Apple Silicon, CPython 3.10–3.14, retaining native process identity, sleep-inclusive timing, and POSIX file safety.
- Add Terminal.app to experimental `/statusline-configure` outside valid tmux sessions, using system `open` and private `.command` files. Window handling follows Terminal preferences without AppleScript automation permission.
- Bind the Terminal launcher to the current Python, CLI, configuration directory, and working directory, supporting spaces, Chinese characters, and shell metacharacters. Use a separate startup handshake, process identity verification, and schema v1 result bridge for launch failure, window closure, interruption, parent-call exit, and timeout.
- Check call liveness and deadlines during TUI polling and under the configuration transaction lock, preventing expired calls from saving. Revoked calls reap only the matching editor process and clean up their private files.
- Update CLI help, package description, and macOS `doctor` diagnostics. Diagnostics check Terminal and graphical-session conditions without opening desktop terminals. Configuration/result schemas, Linux/Windows behavior, and the disabled-by-default experimental entry point remain compatible.
- Fix false failures from partial PTY reads, add Terminal lifecycle and native helper tests, and extend `.DS_Store` ignore rules and distribution checks.
- Publish stable v1.1.0 wheel, source distribution, and SHA256SUMS. Unify installation and upgrade entry points for Linux/WSL, Windows, and macOS while preserving historical support boundaries.
- Complete the release guide with builds from verified commits, draft-asset verification, publication, and isolated installation after download. CI checks source/package versions, documentation, and screenshots, and excludes local acceptance records and system caches.
- Include eight original macOS / Windows screenshots of the main status line and three TUI pages, standardizing filenames, index, and README display. CI checks packaging of screenshots from all platforms.

## 1.1.0a1 - 2026-10-02

- Add macOS preview support for the main status line, subagent rows, installation/configuration commands, and standalone curses TUI. Experimental `/statusline-configure` uses only preflight-verified tmux popup.
- Share POSIX file locking, private permission repair, atomic replacement, and parent-directory sync between Linux/macOS. Degrade only when the macOS filesystem cannot sync directories; real I/O errors continue to propagate.
- Use C locale / UTC `ps -o lstart=` start identity in the macOS session registry, filtering matching sessions before querying processes. Lazy-loaded LibSystem `mach_continuous_time`, `mach_timebase_info`, and `kern.bootsessionuuid` provide sleep-inclusive timing and reboot detection; unavailable interfaces cause the whole group to fall back to wall-clock time.
- Add macOS preview, architecture, OS version, curses, process, clock, directory-sync, and experimental tmux diagnostics to `doctor`. The standalone TUI gives a clear error when curses is missing.
- Poll input in the macOS standalone TUI so older curses/CPython 3.10 promptly handles SIGINT and other signals without further keystrokes. PTY tests establish a foreground controlling terminal and keep reading output while waiting for exit.
- Add macOS 15/26 × Intel/Apple Silicon × Python 3.10/3.14 CI, extend PTY/tmux integration, and produce platform validation reports. Pin the ARM64 Python 3.10 lower bound to 3.10.11.
- Publish v1.1.0a1 preview wheel, source distribution, and SHA256SUMS for macOS evaluation. Linux/WSL and Windows users can still choose stable v1.0.0; the preview also includes existing functionality for those platforms.
- Synchronize package version, CLI/CI version assertions, installation/upgrade entry points, and release guide. Display schema v2, feature schema v1, old configuration, and runtime state remain compatible without migration.
- Published v1.0.0 packages and tag do not include macOS support. Actual Claude visuals, real sleep/resume, and desktop-terminal experience have not been manually accepted; macOS remains a preview.

## 1.0.0 - 2026-09-04

- Adjust Git staged-count spacing by platform: native Linux retains `● N`; Windows and WSL use `●N`. Detect WSL through both environment variables and kernel release.
- Extend platform support from Linux to Linux/WSL and native Windows 10/11. Windows supports CPython 3.10–3.14 x86/x64; macOS remains unsupported, and native Windows ARM64 Python is not guaranteed.
- Add a centralized platform adapter: Linux retains `fcntl.flock`, `0600/0700`, and parent-directory `fsync`; Windows uses lazy-loaded `msvcrt` fixed-byte locks, inherited ACLs, atomic replacement with sharing-violation/access-denied retries, and durable unlink.
- Validate Windows session-registry `procStart` through `OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)`, `GetProcessTimes`, and local `.NET DateTime.Ticks` conversion. Timing uses sleep-inclusive `GetTickCount64` and a minute-quantized boot identity, falling back to wall-clock time when APIs are unavailable.
- Install Windows commands as `claude-statusline.exe render`, `render-subagents`, `hook`, and `slash-hook`, executable by Git Bash and PowerShell. Linux retains absolute paths with POSIX quoting. Ownership accepts canonical names, case-insensitive `.exe`, and PATH aliases resolving to the current entry point.
- Preauthorize narrow Bash/PowerShell config rules in the Windows `/statusline-config` skill. The `/statusline-configure` fallback disables both Bash and PowerShell. Add Windows executable, ACL/mode differences, `windows-curses`, and system new-console diagnostics to `doctor`.
- Add conditional dependency `windows-curses>=2.4.2; sys_platform == "win32"` to metadata. Linux and Windows share the Main/Subagents/Settings full-screen TUI, registering only available platform signals and supporting PDCurses resize.
- Add a Windows `CREATE_NEW_CONSOLE` launcher for `/statusline-configure`, running the current environment's `python -m claude_statusline configure` with a retained child handle, real terminal I/O, 570/585-second deadlines, cleanup after closure/failure/timeout, and schema v1 result bridging. Linux tmux/GNOME behavior remains unchanged.
- Reject symlinks, junctions, other reparse points, out-of-bounds paths, nonregular files, and results over 16 KiB in the Windows bridge; do not mistake NTFS simulated POSIX modes for corruption. Long-path wrapping recognizes `/` and `\`; `full` style preserves payload separators.
- Retain display schema v2, feature schema v1, caches, lifecycle ledger, defaults, Claude Code 2.1.205/2.1.258 thresholds, and old Linux installation-ownership semantics without migration.
- Add Ubuntu/Windows × Python 3.10/3.14 CI, PowerShell/Git Bash and Linux smoke tests, and sdist/wheel checks for version, conditional dependencies, skills, and platform modules.

## 0.9.0 - 2026-09-03

- Add subagent item `status-elapsed`, combining status icon and duration (such as `⏱ 1m 18s`, `✓ 0m 42s`) into one unit, replacing `status` and `elapsed` as defaults. Default output changes from `⏱ Explore · sonnet-5/high · Context 58% left · 1m 18s · searching auth flow` to `⏱ 1m 18s · Explore · sonnet-5/high · Context 58% left · searching auth flow`.
- Make `status-elapsed` mutually exclusive with `status` and `elapsed` in `subagents.items`: validation and CLI set-items/enable/disable/order/apply reject combinations; selecting one in the interactive wizard deselects conflicting items.
- Show only the icon when `startTime` is missing or invalid; future timestamps count as 0 seconds. Like old `elapsed`, completed tasks keep counting because the payload has no endTime; durations still use floor rounding.
- Treat `status-elapsed` as a core narrow-screen item like `status`: always retain it, reducing it to an icon at extreme widths rather than adding it to optional-segment drop order.
- Update renderer, catalog, preview, validation, wizard, CLI, and documentation tests.

## 0.8.0 - 2026-09-03

- Add subagent `context-remaining`, displaying `Context N% left`: round the used percentage from `tokenCount / contextWindowSize`, subtract it from 100, and clamp to 0–100. It replaces `context-used` as the default subagent context item.
- Keep subagent `context-used` optional, changing `ctx N%` to main-line-compatible `Context N% used`. Configuration structure is unchanged, but existing configurations enabling it see new text.
- Show remaining context by default for installations without display configuration. Both context items participate in narrow-screen dropping: `current-dir → tokens → context-used → context-remaining → model-with-effort → task`.
- Enable and reorder the new item through CLI, TUI, or `/statusline-config`; update renderer, catalog, preview, and documentation tests.

## 0.7.0 - 2026-09-03

- Add three disabled-by-default main-agent items: `context-used` from Claude's official payload, `project-name` from the launch project's directory basename, and `hostname` from Python's standard library.
- Configure `context-used` and `context-remaining` independently or together. Group `current-dir`, `project-name`, and `hostname` as location items, validating new text for missing values, ranges, control characters, and ANSI safety.
- Retain schema v2, the ten original `DEFAULT_ITEMS`/`LEGACY_DEFAULT_ITEMS`, old configuration, and default output. Enable new items explicitly through CLI, TUI, or `/statusline-config`.
- Extend the all-items preview to 24 deterministic main items, with fixed hostname `devbox`, without reading the real hostname. Subagent renderer, catalog, and defaults remain unchanged.

## 0.6.0 - 2026-09-03

- Add first-class official Claude Code `subagentStatusLine` support and frequent `render-subagents` NDJSON execution. Show status, name, model/effort, context, duration, and task, with optional tokens/cwd, ANSI/CJK/emoji-safe width limits, and silent degradation on corrupted input.
- Make `prompt-timer` measure end-to-end time from user submission to the main agent's final `Stop`. Add `SubagentStart`/`SubagentStop` ledger, `waiting_subagents`/`resuming_main` phases, authoritative `background_tasks` synchronization, and suppression of premature registry/transcript completion.
- Add `off/when-subagents/always` main-line scope labels, defaulting to fixed `Main/Session` only after the current prompt has launched subagents. Session token aggregation remains unchanged.
- Upgrade display configuration smoothly to strict schema v2. Schema v1 is migrated in memory without render/doctor/install rewrites; the first actual save backs up original bytes and atomically writes canonical v2.
- Add complete `config subagents ...` commands, `subagent-statusline`/`scope-labels`, and backward-compatible optional `config apply` arguments. Upgrade the TUI to Main/Subagents/Settings tabs; the slash wizard submits all fields together.
- Add installer threshold Claude Code 2.1.205, ownership states owned/absent/foreign/unsupported, rejection of the full operation on foreign ownership with `--force` takeover, suspension on disabling/downgrade, and restoration on upgrade. Uninstall removes only owned subagent settings and hooks.
- Expand renderer, Unicode width, lifecycle, migration, installation transaction, TUI/Slash, CLI, and doctor tests; update build, upgrade, downgrade, and manual multi-agent acceptance documentation.

## 0.5.0 - 2026-09-03

- Add disabled-by-default experimental `/statusline-configure`, persistently enabled with `install --experimental-slash-tui` and permanently disabled with `--no-experimental-slash-tui`, alongside `/statusline-config`.
- Add tmux `90% × 90%` popup and active GNOME Terminal tab launchers, reusing `claude-statusline configure`. When neither is available, block locally and suggest the standalone command without calling the model.
- Add private atomic result bridging for save, no changes, cancellation, interruption, timeout, and errors to the Claude conversation. Hook/TUI/launcher timeouts are 600/570/585 seconds.
- Extend installation to a unified transaction for settings, feature file, and two owned skills, with explicit repair of corrupted preferences, downgrade suspension/upgrade restoration, strict ownership, dry-run, backups, and original-byte rollback.
- Add doctor checks for feature schema/permissions, disabled/enabled/suspended state, experimental skill/owner/matcher/timeout, and launcher availability. Add launcher, PTY bridge, and real tmux popup integration tests.
- Document that this is not a native Claude Code TUI extension, never accesses `/dev/tty`, uses a new GNOME tab, and has a model-turn fallback exception under `disableAllHooks`.

## 0.4.0 - 2026-09-03

- Add stable standalone `claude-statusline configure [--config-dir PATH]`, providing full-screen Items/Settings tabs in real Linux terminals, with Space selection, navigation, filtering, Left/Right ordering, and numeric editing.
- Add per-keystroke `Preview (sample data)`, reusing production formatting, grouping, and wrapping with deterministic samples only. It reads no Git, transcripts, network, or current runtime state, and creates no cache.
- Enter atomically submits display and host configuration; Esc and signals restore the terminal without writing. Below `64x18`, wait for resizing.
- Add TUI baseline concurrency protection: detect semantic changes to display, host, or installation ownership under the existing lock before backup, preserving unrelated `settings.json` updates.
- Retain display schema version 1 without migration or disabled-item order persistence. `/statusline-config` skill, slash shortcut hook, and existing renderer/hook behavior remain unchanged.

## 0.3.2 - 2026-09-03

- Capitalize display prefixes `Session`, `Git`, `Repo`, `Worktree`, and `Agent`; change the Git error marker to `Git!`.
- Prefix cost amounts with `Total`, such as `Total $0.12 · 12m 30s · +156/-23`. `vim NORMAL` is outside this change and remains unchanged.

## 0.3.1 - 2026-09-03

- Refactor grouping/colors: `model-with-effort`, `fast-mode`, and `thinking` together in ivory; `tokens`/`prompt-cache` in pink; `git`/`pr`/`repo` in purple. `version`, `session`, `cost`, `agent`, `vim-mode`, and `worktree` remain independent.
- Add prefixes to `session`, `git`, and `repo`: `session xxxxx`, `git xxxxx`, `repo xxxxx`.
- Place group members together in catalog order; new wizard-enabled items append after group anchors.

## 0.3.0 - 2026-09-03

- Add 11 optional items from Claude Code 2.1.258+ public status-line payload: `version`, `session`, `cost`, `prompt-cache`, `fast-mode`, `agent`, `vim-mode`, `thinking`, `pr`, `worktree`, and `repo`.
- Disable new items by default, keeping default output identical to 0.2.0; enable explicitly with `/statusline-config enable`.
- Show session cost, API duration, and line changes in `cost` (estimated amounts for third-party APIs); show cache hit rate and written tokens in `prompt-cache`.
- Update `/statusline-config` wizard groups to enable new items through selection.

## 0.2.0 - 2026-09-03

- Add strict user-global JSON display configuration, optional items, and persistent ordering.
- Add colors, ANSI palette, directory formats, separators, and Claude Code host settings.
- Add `/statusline-config` personal skill and local slash-hook shortcut execution for newer Claude Code.
- Automatically manage skill and shortcut hook, degrade gracefully on older Claude Code, and preserve preferences on uninstall.
- Retain unconfigured 0.1.0 output and skip unnecessary Git/transcript work according to enabled items.

## 0.1.0 - 2026-09-02

- Package the existing Claude Code status-line renderer and per-turn lifecycle hook as a standalone CLI.
- Add safe, idempotent installation, uninstallation, and diagnostics.
- Support `CLAUDE_CONFIG_DIR`, retaining existing runtime-state and cache layout.
- Preserve model, directory, Git, context, limits, tokens, and timer display behavior.
