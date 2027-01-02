# Repository agent guidance

Shared instructions for work on claude-code-statusline. Start with [Contributing](CONTRIBUTING.md) and the [development guide](docs/development/README.md).
Keep personal preferences, machine setup and credential handling in user-level guidance.

## Workspace boundaries

The active product is TypeScript. Follow the [current architecture](docs/development/architecture.md#current-typescript-workspace). See the [historical Python architecture](docs/development/history/python-implementation.md#python-architecture) for the original layout and implementation notes.

| Location | Responsibility |
| --- | --- |
| `packages/core` | Pure configuration, contracts, localization, Unicode, rendering and runtime rules |
| `packages/platform` | Node/native filesystem, process, locking and terminal effects |
| `packages/cli` | Application services, configuration, installation and recovery |
| `packages/tui` | External terminal editor using shared core and injected backend services |
| `mods/statusline-native` | Official-host native editor integration |
| `mods/statusline-runtime` | Official-host live/runtime observation integration |
| `mods/statusline-agent-rows` | Official-host subagent rows using the shared ordered renderer |
| `tools` | Generation, checks, packaging, benchmarks and acceptance tooling |
| `archive/python` | Frozen historical implementation and comparison evidence |

Keep effects behind platform adapters and reuse shared pure rules across frontends.
Preserve the Python archive; use its [separate reference procedure](archive/python/README.md) for historical validation.

## Canonical sources and generated files

- Product identity lives in [core release definitions](packages/core/src/release.ts); private workspace versions are development metadata.
- Maintain catalog and protocol definitions in `packages/core`, translations in `packages/core/resources/i18n`, and statusline skill resources in `packages/cli/resources`; the `SKILL.md` files there are canonical and not generated. Use the [skill resource skeleton](docs/development/skill-workflows.md#canonical-resource-skeleton) and `checkSkillResources` for that structure; documentation governance reads these product inputs but does not edit them.
- Update canonical sources and regenerate owned copies. Do not edit files marked as generated or regenerate the Python archive. Keep Native modules and the complete plugin, including test fixtures, within the [host size limits](docs/development/native-capacity.md#source-size-limits). Preserve every language and acceptance case.
- Use the existing [resource generator](tools/generation/resources.ts) and [translation guide](docs/development/i18n.md), preserving message keys and named placeholders.
- Language lifecycle inputs live in `tools/generation/i18n/data`, outside runtime resources. Keep translation-bound acceptance and historical contracts verifiable; use explicit language validation/acceptance operations instead of filling raw packs with English. Development requires complete A languages; every public release requires complete A/B languages through both complete-source and maintenance-source verification.

After changing canonical resources:

```bash
npm run generate
npm run generate:check
```

## Development and validation

Use the development toolchain pinned by [.node-version](.node-version) and [package.json](package.json). Product runtime support is documented separately in the development guide.
Install dependencies from the checkout root:

```bash
npm ci --ignore-scripts --no-audit --no-fund
```

- Ordinary PRs use local checks for the final reviewed commit and start zero project CI jobs by default. Use focused checks while developing. Before merging, complete the checks that the actual changes call for and resolve new automated failures.
- Follow the [naming conventions](docs/development/naming.md) for new or renamed declarations and paths. Check references in test selectors, registries and automation before changing an existing name.
- Add conventional Node tests to the owning TypeScript project and check their source-to-output mapping. Keep test groups, fixed samples, official host tests and installed journeys aligned with their actual runners. Follow [test discovery](docs/development/testing.md#source-test-discovery) and the [external scheduler contract](docs/development/contracts.md#test-scheduler-contract).
- Run `npm run docs:check` and `git diff --check` for maintained documentation and templates, including root `AGENTS.md`. For registered guides, include the source-backed content and example tests. Maintain both languages, the source-backed rule and its regression when a registered fact changes. Follow [documentation content checks](docs/development/README.md#documentation-content-checks).
- Run `npm run check` and `git diff --check` for core product behavior. For committed maintenance, use `npm run ci:plan` and the applicable local `npm run ci:check` tasks. Resolve package-sensitive maintenance with `--compare`. Combine the applicable checks for mixed changes and resolve unknown ownership before delivery. Follow [impact checks](docs/development/impact-checks.md#responsibilities-and-checks).
- Reuse results only when the commit, relevant artifact, executable, environment and check scope match. Record the original execution, result and remaining gaps. Report draft checks as samples and diagnostics as evidence for their selected cases.
- Run the smallest diagnostic that can settle a specific platform, host or compatibility question that remains after local checks. Follow the [targeted diagnostics guide](docs/development/ci-maintenance.md#development-and-execution-routes).
- The release workflow promotes the original candidate from an owned `release/` PR through an equivalent two-parent main merge, three integration smokes and the annotated tag. Verify source-specific coverage, history depth, original job and attempt identities, and artifacts. Missing, expired or failed evidence blocks release. Keep the original readers for historical product and maintenance envelopes.
- After moving or deleting source files, follow the documented [compiled-output cleanup](docs/development/README.md#clean-compiled-outputs) before rebuilding.
- Use isolated temporary configuration and installation directories. Preserve real Claude settings and the installed product.
- Installed, official-host, terminal, physical and paid acceptance have separate entries in [testing and acceptance](docs/development/testing.md); invoke the checks appropriate to the task. Paid checks require an approved budget and shared ledger; retain failed, retried and uncertain calls.
- Every non-test top-level `tools/acceptance/*.ts` module is registered in [acceptance receipt producers](docs/development/testing.md#acceptance-receipt-producers). New, removed or reclassified modules require the `ACCEPTANCE_PRODUCERS` constant and both language tables; deliberate reclassifications that change a fixed exception also update `validateKnownExceptions` and, for `planned`, `PLANNED_ALLOWED`. `npm run docs:check` and the acceptance-family scoped test block drift.
- Report actual evidence and limitations. Automated tests, PTYs and reconstructed screenshots do not establish physical acceptance. The six accepted [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) remain unverified and do not waive new automated failures; see [known validation gaps](docs/development/testing.md#known-validation-gaps).

## Behavior and compatibility

- Preserve the [shared contracts](docs/development/contracts.md), storage compatibility and command-specific error behavior.
- Keep Native host calls such as `$.process.run` in the hook's own module. Pass narrow callbacks to imported helpers because [older supported hosts](docs/development/native.md#source-layout-and-checks) reject passing `$` across imports.
- Keep JSON/NDJSON protocol stdout free of logs, and preserve silent render/hook handling of invalid input. Check command intent before initializing terminal streams; machine-protocol pipes must retain blocking input.
- Choose bounded file readers for the data's ownership and permission contract; ordinary installation files are not private recovery artifacts. Acceptance must assert actual status/reasons and read-only byte/mode preservation, not identity alone. Read atomically replaced private progress through bounded snapshots; keep immutable recovery readers strict.
- Register storage roles in the [core file rules](packages/core/src/config/file-rules.ts) and both [file responsibility tables](docs/development/contracts.md#file-responsibilities). Keep installation writers and their refusal and compatibility tests covered by the [installation checks](docs/development/testing.md#installation-file-checks).
- Resolve storage by role and selected layout. Preserve logical keys in historical records, original recovery locations and shared lock identities. Exercise both layouts, interrupted migration and the relevant writer refusals when changing these paths. See [layout migration](docs/development/contracts.md#layout-migration).
- Preserve unknown executor liveness as unknown. Retain its records and block package recovery or replacement until exit or a different process identity is confirmed.
- Keep storage estimates separate from permission to delete. Recheck the reviewed item, ownership and references under the writer locks, guard each removal and verify the result. Restoring a backup must never reactivate an earlier source grant.
- Use the platform tree-removal adapter for owned fixture state changes too; assert actual removal before testing dependent behavior.
- Route accepted draft edits through the shared history transition; previews and cancelled inputs never create history. Keep independent persistent effects outside undo, and bind reviewed structural candidates to the current target and draft generation.
- Preserve read-only operations, previews and dry-run contracts. Explicit configuration writes retain ownership/revision checks, locks, backups, atomic publication and recovery.
- Keep bundled npm dependency manifests free of lifecycle scripts: the packer removes them and marked artifacts reject them during verification; bundled runtime files must not execute install or build scripts.
- Use the production rendering pipeline for previews with injected observations; keep live collection separate from pure rendering.
- Preserve complete graphemes, terminal-cell budgets and ANSI styling through shared Unicode/rendering helpers.
- Pass executable paths and literal argv through existing platform adapters, including spaces, Unicode and shell metacharacters.

## Documentation

- Maintain this root `AGENTS.md` in English only. Pair other maintained English Markdown with complete `.zh-CN.md` counterparts. GitHub forms and the PR template use their existing single bilingual format. `docs:check` validates the PR template's required bilingual sections, and the impact plan routes any top-level `.github/ISSUE_TEMPLATE/*.ya?ml` form as documentation.
- Use the [documentation ownership map](docs/development/README.md#documentation-ownership) to choose the owning guide and follow the [new current documentation page checklist](docs/development/README.md#new-current-documentation-page) when adding or reorganizing a page. Keep current procedures under `docs/development` and frozen records under `docs/development/history`; update both languages in the feature PR. The [CLI reference](docs/reference/cli.md#protocol-and-schema-versions) owns current interface and format versions.
- At delivery, add a bilingual record under `docs/development/history/deliveries/` and link it from the [delivery index](docs/development/history/README.md#delivery-records) with source and artifact identities, actual checks, results and limits. Follow the [delivery record template](docs/development/history/README.md#delivery-record-template) for records introduced on or after 2026-11-14; earlier records are frozen. Do not rewrite frozen records.
- When moving or archiving pages, preserve original evidence, commands and results, and leave a link at the old path and section anchor. Archived release notes, delivery records and images are frozen.
- Maintain the [image gallery index](docs/images/README.md) and each gallery's bilingual README/status entry. When adding or changing media, update the index, tree, related guides and capture/provenance manifests together; referenced files, SHA-256 values, dimensions and byte counts must match. Use neutral sample paths and never re-encode frozen archive images.
- Release notes through v3.9.2 use one bilingual page; v3.10.0 and later use separate English and Chinese pages. Follow the [release note template](docs/RELEASING.md#release-note-template) and update both the [English](docs/releases/README.md) and [Chinese](docs/releases/README.zh-CN.md) indexes in the same change.
- Follow the [changelog template](docs/RELEASING.md#changelog-template) for new entries; earlier changelog entries are frozen.
- Keep local links and anchors valid, update the relevant documentation indexes, and reference detailed guides instead of duplicating changing versions, schemas or delivery records here.
- Keep the project README focused on introduction and usage. Put release/update narratives in CHANGELOG, release notes or development records; update the changelog when relevant.

## Pull requests and synchronization

- Keep changes focused, use conventional commit/PR titles, and record actual checks and limitations.
- Name new development branches `<type>/<short-description>` following [Contributing](CONTRIBUTING.md#branch-names). Use this complete format instead of the desktop app's default branch prefix; do not prepend a personal or tool prefix.
- Target `main`, bring the branch up to date and record local checks for the final reviewed head. For `release/` PRs also require successful release-candidate evidence, use a merge commit and verify the main integration before tagging. Follow [repository protections](docs/development/repository-governance.md#main-protection-and-checks).
- GitHub is primary for development, PRs and release CI. Gitee mirrors synchronized code, annotated tags and release notes, and attaches only `build-manifest.json` and `SHA256SUMS`; the package and source archive link to the verified GitHub originals. Synchronize the validated main SHA with an explicit refspec after checking divergence, and verify the resulting remote commit.
- Publication is a separate maintainer task governed by the [release guide](docs/RELEASING.md). Documentation maintenance does not itself require a product version, tag, Release or npm publication.
