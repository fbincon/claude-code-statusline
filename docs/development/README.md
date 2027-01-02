# Development guide

**English** | [简体中文](README.zh-CN.md) · [Documentation index](../README.md)

Start here to set up the TypeScript workspace, select checks and build an installed candidate. Daily use is covered by the [user guide](../USER_GUIDE.md), [CLI reference](../reference/cli.md) and [usage demonstrations](../SHOWCASE.md).

Development and builds use the Node version in [`.node-version`](../../.node-version) and the npm version in the [`package.json`](../../package.json) `packageManager` field. Product runtimes support Node 22 and 24.

## Technical documentation

### Current development

| Task | Entry points |
| --- | --- |
| Follow workspace and contribution rules | [AGENTS.md](../../AGENTS.md), maintained in English · [Contributing](../../CONTRIBUTING.md) · [Repository governance](repository-governance.md) |
| Name source files, tests and interfaces | [Naming conventions](naming.md) |
| Understand the implementation | [Architecture](architecture.md) · [Shared contracts](contracts.md) · [Rendering and Unicode](rendering.md) |
| Select validation and CI evidence | [Testing and acceptance](testing.md) · [Impact checks](impact-checks.md) · [CI maintenance/promotion](ci-maintenance.md) · [Measured CI costs](ci-efficiency.md) |
| Work on host integrations | [Native editor](native.md) · [Capacity/recovery](native-capacity.md) · [Task timing](timer.md) · [Live metrics](live.md) |
| Plan installation and runtime management | [Priorities and dependencies](roadmap.md#installation-management) · [File rules, migration and acceptance](development-plan.md#installation-management) |
| Configure setup and display | [Setup and appearance](setup-appearance.md) · [Profiles, projects and tasks](profiles-projects-tasks.md) · [Configuration experience](configuration-experience.md) |
| Render, preview and diagnose | [Adaptive rows](adaptive-row-scenarios.md) · [Appearance/preview diagnosis](appearance-preview-diagnosis.md) · [Real-input diagnostics](real-input-diagnostics.md) |
| Extend sources, tasks and workflows | [Extensions](extensions.md#responsibilities-and-contracts) · [Source/command/package management](source-command-package-management.md) · [Task and version review](task-version-review.md) · [Bundled skill workflows](skill-workflows.md) |
| Maintain languages | [Translation guide](i18n.md) · [Multilingual workflow](i18n-workflow.md) · [Node and regional languages](node-regional-languages.md) |
| Produce and verify media | [Image index](../images/README.md) · [SHOWCASE-01 capture procedure](showcase.md#collection) |
| Prepare a publication | [Release process](../RELEASING.md#current-typescript-publication) |

Use the [development plan](development-plan.md#work-index) for shared design rules, acceptance and handoff. The [roadmap](roadmap.md) owns priorities and work-package status. Its [candidate pool](roadmap.md#candidates) lists unselected directions and their entry conditions.

<a id="documentation-ownership"></a>

### Where to update documentation

| Information | Where to maintain it |
| --- | --- |
| How users install, configure and troubleshoot | [User guide](../USER_GUIDE.md) for entry points and common operations, [topic guides](../README.md#configure-and-troubleshoot) for detailed workflows and [CLI reference](../reference/cli.md) for command syntax |
| Current implementation, interfaces and validation rules | [Architecture](architecture.md), [shared contracts](contracts.md) and the applicable technical guide above. [Testing and acceptance](testing.md) and [impact checks](impact-checks.md) describe how to verify changes. |
| Current interface and format versions | [CLI reference](../reference/cli.md#protocol-and-schema-versions) for version numbers and read ranges; [shared contracts](contracts.md) for operations and compatibility behavior |
| Priorities, candidates, dependencies between stages and work-package status | [Roadmap](roadmap.md) |
| Work-package scope, implementation slices and required acceptance | [Development plan](development-plan.md#work-index) |
| Original designs, source identities, delivery results and evidence limits | [Development history](history/README.md). Find user-facing changes by version in the [changelog](../../CHANGELOG.md) and [release notes](../releases/README.md). |

Update the affected current pages in both languages in the feature PR. Keep detailed steps and rules in the guide responsible for them and link to that guide from summaries. At delivery, record the version or stage, source and applicable artifact identities, actual checks, results and limits in development history. Add the record to the [delivery index](history/README.md#delivery-records).

Preserve original evidence, commands and results when archiving. Update navigation and leave a link at the old path and section anchor for each moved section. Check both languages and the old and new links with `npm run docs:check` and `git diff --check`.

### New current documentation page

1. **Pair and navigation.** Add `docs/<page>.md` and `docs/<page>.zh-CN.md`. Start with one H1 and the existing language-navigation line; do not put an anchor before the H1 except the existing legacy anchors.
2. **Scope and index.** Add a short scope paragraph, insert the page into the owning index, and use the [documentation ownership](#documentation-ownership) map to choose the guide. Long pages may add `## Contents`; short pages do not need it.
3. **Registration.** If the page contains source-backed facts or `docs-example` markers, register it in `tools/checks/impact-documentation.ts` and run the content and example tests. If it is current but not yet source-backed, add it to the explicit allowlist in `checkDocumentationRegistration` in `tools/checks/docs.ts` and record the reason in the delivery record, keeping it out of `DOCUMENT_CONTENT_PATHS` until source-backed checks exist. Do not let a new page bypass both.
4. **Style.** Keep one fact owner: link [protocol and schema versions](../reference/cli.md#protocol-and-schema-versions) instead of restating versions, and link detailed procedures instead of duplicating them. Use `text` for shell-neutral command blocks, `bash` or `powershell` when the shell matters, and end longer guides with one related-guides line. Use the existing historical/status callout wording for frozen pages.
5. **Delivery.** Add the bilingual delivery record and history-index entry, then run `docs:check`, the registered content and example tests, and `git diff --check`.

### Template and check registry

| Artifact | Template | Check | Boundary |
| --- | --- | --- | --- |
| Delivery record | [Delivery record template](history/README.md#delivery-record-template) | `checkDeliveryRecords` | Records from 2026-11-14 |
| Release notes | [Release note template](../RELEASING.md#release-note-template) | `checkReleases` | Current era; stricter from 3.16.4 |
| Changelog | [Changelog template](../RELEASING.md#changelog-template) | `checkChangelog` | Entries from 3.16.4 |
| Approval decision | [Approval decision template](../RELEASING.md#approval-decision-template) | `checkApprovalData` | Registered decisions |
| Image gallery | [Gallery template](../images/README.md#gallery-template) · [Manifest schema 2](../images/README.md#capture-manifest-schema-2) | `checkImageGalleries` | New galleries and schema 2 |
| Documentation page | This section | `checkDocumentationPages` · `checkDocumentationRegistration` | Current registered pages |
| Pull request template | [`.github/pull_request_template.md`](../../.github/pull_request_template.md) | `checkPullRequestTemplate` | Single bilingual template |
| Issue forms | [`.github/ISSUE_TEMPLATE/`](../../.github/ISSUE_TEMPLATE/) | `checkCommunity` | Single bilingual form per file; top-level forms route as documentation |
| Acceptance receipt | [Receipt envelope](testing.md#acceptance-receipt-envelope) | `validateAcceptanceEnvelope` | Exemplar scripts; CI-bound formats unchanged |
| Acceptance producer registry | [Producer registry](testing.md#acceptance-receipt-producers) | `checkAcceptanceProducers` | Every non-test `tools/acceptance/*.ts`; source-file classification only |
| Skill resource | [Resource skeleton](skill-workflows.md#canonical-resource-skeleton) | `checkSkillResources` | `packages/cli/resources/*/SKILL.md` |

### Migration and delivery records

The [development history index](history/README.md) links the [work package design archive](history/work-package-designs.md#completed-designs), versioned delivery records, migration stages, performance reports and historical validation procedures.

## Contents

- [Technical documentation](#technical-documentation)
- [Development and testing](#development-and-testing)
- [Internal commands](#internal-commands)
- [Implementation notes](#implementation-notes)
- [Public package delivery](#public-package-delivery)

<a id="appendix-development-and-testing"></a>
<a id="附录开发与测试"></a>

## Development and testing

<a id="准备开发环境"></a>

### Prepare a development environment

Install the pinned Node and npm versions along with Git and Git LFS. Run the following command from the checkout root. Git policy regressions exercise real LFS transformations in isolated repositories.

```bash
npm ci --ignore-scripts --no-audit --no-fund
```

Development is independent of the installed product. Normal workflows need no Python, pip, Ruff, wheel or native compiler.

The npm commands run directly in a product checkout. An external scheduler can use the same toolchain and runners through the [test scheduler contract](contracts.md#test-scheduler-contract).

<a id="运行检查"></a>

### Run checks

Select checks based on the responsibilities changed.

| Change | Local entry |
| --- | --- |
| Maintained documentation/templates | `npm run docs:check` and `git diff --check` |
| Committed maintenance, including media/tools | `npm run ci:plan` and the applicable local `npm run ci:check` tasks. Use `--compare` for package-sensitive maintenance. |
| Core product behavior | `npm run check` and `git diff --check` |
| Canonical generated resources | `npm run generate` followed by `npm run generate:check`, plus the applicable checks above |

Develop with focused checks, then complete the applicable local checks on the final reviewed commit. Ordinary PRs start zero project CI jobs by default. Combine the checks for mixed changes and resolve unknown ownership or outstanding comparisons. Use immutable commits, reuse results that match the verified inputs and scope, and use fresh report paths as described in [impact checks](impact-checks.md).

Use a [targeted diagnostic](ci-maintenance.md#development-and-execution-routes) to resolve a specific platform, runtime or host question when the available local checks cannot answer it. Releases follow [PR → main → tag](ci-maintenance.md#candidate-promotion-across-pr-main-and-tag).

`npm run check` covers real Node contention, failures, terminals, frozen cases, generated resources, documentation and responsibility ledgers. `tools/generation/` owns current language and Mod outputs. Maintain the canonical skill resources separately in `packages/cli/resources/statusline-config/SKILL.md` and `packages/cli/resources/statusline-configure/SKILL.md`. After building, `npm run test:runtime` tests compiled products under a supported Node without rebuilding.

Use [testing and acceptance](testing.md#current-typescript-checks) to select applicable installed-product, official-host and terminal checks. In your report, identify the cases covered by draft checks or diagnostics and record when exact declarations are unavailable, as with Claude 2.1.296.

<a id="documentation-content-checks"></a>

### Check documentation content

`docs:check` remains a lightweight link, anchor and bilingual/template check. For the registered current guides, also run the source-backed content and example tests:

```bash
npm run build
node --test dist/typescript/tools/checks/test/docs-content.test.js dist/typescript/tools/checks/test/docs-examples.test.js
```

| Check | What it establishes |
| --- | --- |
| `docs:check` | Local links, anchors and bilingual/template structure. |
| `docs-content.test.js` | Registered facts in root and current development guides agree with their source definitions; malformed or conflicting numeric declarations fail. |
| `docs-examples.test.js` | Selected marked CLI examples run successfully in isolated temporary directories with their expected effects and refusals. |
| `Accept release candidate` | The final release PR head passed the release validation jobs. |

Content rules compare complete values, including comma-separated, English-word and Chinese counts, rather than looking for expected numeric substrings. Catalog, language, preset, interface and live bounds come from core. Matrix counts, Node selectors and host history splits come from the existing CI registries. For automatic source defaults/ranges, lease expiry, the Mod renewal timer and installed check categories, the suite reads the corresponding execution definitions or acceptance inventory with the existing TypeScript parser. It never executes those source files. Missing, ambiguous, unparsable or inconsistent definitions fail explicitly; there is no fallback to old literal values.

Current runtime transport/request declarations must match core, including bold or `v`-prefixed versions. Explicit historical introductions, compatibility ranges and protocol-history tables keep their original versions. Literal `npm run` commands are checked against the root manifest in inline code and `bash`, `sh`, `shell`, `powershell`, `ps1`, `console` and `text` fences, including arguments, supported npm options and shell continuations. This static check does not execute commands or interpret arbitrary shell programs.

The example tests read the actual `docs-example` fences and validate JSON with production parsers. The CLI option table is compared with production `OPTIONS`. Sorting, layout compatibility, Profile targets and reset, source and target revision refusals, recovery preview and diagnostic or task JSON have targeted coverage. The documented editor read checks the current protocol and confirms byte preservation. The icon example checks precedence and format selection when switching styles. Only documented path, revision, instance and session placeholders are substituted. The command example runs Node to print `42`. GitHub uses an injected offline runner, and local JSON source cases verify subagent observation-cache publication. Live GitHub, interactive PowerShell and physical editor acceptance need separate checks. Unregistered facts and prose statements are outside the automatic content checks.

The [registered page list](../../tools/checks/impact-documentation.ts) selects `checks` alongside `docs` when those pages change, including deletion or renaming. Complete the local documentation checks for ordinary merges. The impact plan lists the `checks` family for Linux, Windows and macOS when a change calls for checks on those systems. When adding or moving a current page, maintain registration and example markers together. When changing a registered fact, update both languages and its source-backed rule. Add a regression that rejects stale documentation after a source change and accepts the corrected documentation. Update the source reader when the execution structure it reads changes. Historical sources predating the suite retain their original obligations. The list is part of the immutable impact-policy digest.

### Clean compiled outputs

After deleting or moving source files, preview the cleanup, remove stale compiled files and rebuild:

```bash
npm run clean -- --dry-run
npm run clean
npm run build
```

Cleanup uses the current TypeScript project graph to find owned output directories, standalone build files and incremental caches. Use the locked development dependencies from `npm ci`. Cleanup needs no prior build. Preview and clean before changing the project configuration to remove old output roots. On repeated runs, missing targets are harmless. The command rejects a linked output directory or parent before deleting anything.

Source, Node dependencies, archives, release packages and acceptance records outside the project outputs are preserved. `npm run build` builds incrementally and writes the current [test inventory](testing.md#source-test-discovery).

<a id="从源码构建与安装"></a>

### Build and install from source

Follow [candidate build and isolated installation](testing.md#candidate-build-and-isolated-installation) to build and verify a fixed commit and install the candidate into a temporary prefix.

<a id="隔离测试与人工验收"></a>

### Isolated testing and manual acceptance

See [testing and acceptance](testing.md) for installed, fixed-host, terminal, power and paid checks. The frozen Python implementation has a [separate verification procedure](../../archive/python/README.md).

<a id="appendix-internal-commands"></a>
<a id="附录内部命令"></a>

## Internal commands

These commands are primarily called by Claude Code and the installed integrations, rather than used for daily configuration:

### `render`

Read Claude Code status-line JSON from stdin and output one or more status-line text rows to stdout using current configuration. Invalid input is silent so errors do not pollute the Claude Code UI.

Use simulated input for basic troubleshooting. Linux / macOS, rendered at 120 columns:

```bash
printf '%s\n' '{"model":{"id":"test-model"},"effort":{"level":"high"},"workspace":{"current_dir":"/tmp"}}' \
  | COLUMNS=120 claude-statusline render
```

Windows PowerShell:

```powershell
'{"model":{"id":"test-model"},"effort":{"level":"high"},"workspace":{"current_dir":"C:\\demo"}}' | claude-statusline.cmd render
```

The examples use the selected layout’s display file, `claude-statusline/config/display.json` or the legacy `claude-statusline.json`. Output depends on enabled items. Point `CLAUDE_CONFIG_DIR` at a temporary directory for automated checks.

### `render-subagents`

The `statusline-agent-rows` Mod uses the private `--agent-row-batch` form for ordered, per-row widths. Its `--agent-row-loaded` and `--agent-row-ready` calls bind session evidence to the installation selected by `install`. The callback form below remains available on [compatible hosts](../USER_GUIDE.md#requirements). [Rendering](rendering.md) · [Host validation](testing.md)

Read official Claude Code `subagentStatusLine` JSON from stdin and render each valid task as one `{"id":"...","content":"..."}` NDJSON line. Invalid top-level JSON, `tasks`, or individual fields degrade silently with exit code 0. Stdout contains only protocol results. Ordinary payload metrics do not scan transcripts or query the network; completed timing can read existing local end evidence. Enabled, bound external values may read selected JSON, inspect local Git identity and save observation caches; command/GitHub providers are not executed during rendering. See [CLI rendering boundaries](../reference/cli.md#subagent-rows-and-the-three-scopes).

Linux / macOS:

```bash
printf '%s\n' '{"columns":80,"tasks":[{"id":"demo","name":"Explore","type":"local_agent","status":"running","startTime":1788400000000,"model":"claude-sonnet-5","tokenCount":84000,"contextWindowSize":200000}]}' \
  | claude-statusline render-subagents
```

Windows PowerShell:

```powershell
'{"columns":80,"tasks":[{"id":"demo","name":"Explore","type":"local_agent","status":"running","startTime":1788400000000,"model":"claude-sonnet-5","tokenCount":84000,"contextWindowSize":200000}]}' | claude-statusline.cmd render-subagents
```

### `hook`

Read Claude Code lifecycle events from stdin and silently update local prompt timing and session subagent activity. Corrupted input is designed not to block Claude Code turns. [Lifecycle evidence](timer.md#session-subagent-activity)

### `slash-hook`

Read `UserPromptExpansion` events from stdin. Handle local `statusline-config` shortcuts with arguments and enabled no-argument `statusline-configure` launch requests. No-argument `statusline-config` passes through to the wizard skill; recognized `statusline-configure` always emits a `decision: "block"` JSON, translating child exit codes only into result text. Unrelated events and corrupted input pass through silently.

### `ui` / `runtime`

`ui [--config-dir PATH]` serves one internal JSON configuration request for the editor backend. `runtime [--config-dir PATH]` serves one independent live-observation request. Both read stdin and return protocol responses on stdout; they are integration interfaces, not interactive editors. Use matching package/Mod resources. See [shared contracts](contracts.md) and [live protocol](live.md).

<a id="appendix-implementation-notes"></a>
<a id="附录实现说明"></a>

## Implementation notes

The current TypeScript implementation uses absolute Node/JS argv, native file locks and dedicated platform adapters. The [architecture](architecture.md) and [shared contracts](contracts.md) describe application services, terminal bridging and recovery transactions.

See the [historical implementation notes](history/python-implementation.md) for earlier Python versions.

- <a id="平台执行与文件安全"></a><a id="platform-execution-and-file-safety"></a>[Platform execution and file safety](history/python-implementation.md#platform-execution-and-file-safety)
- <a id="配置写入与并发"></a><a id="configuration-writes-and-concurrency"></a>[Configuration writes and concurrency](history/python-implementation.md#configuration-writes-and-concurrency)
- <a id="实验启动器与结果回传"></a><a id="experimental-launchers-and-result-bridging"></a><a id="external-launchers-and-result-bridging"></a>[External launchers and result bridging](history/python-implementation.md#external-launchers-and-result-bridging)
- <a id="component-instances-and-layout"></a>[Component instances and layout](history/python-implementation.md#component-instances-and-layout)

## Public package delivery

See the [release guide](../RELEASING.md#current-typescript-publication) for the current process and the [installation guide](../USER_GUIDE.md#installation-and-integration) for public packages.
