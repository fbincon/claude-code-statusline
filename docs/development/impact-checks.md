# Impact checks and maintenance evidence

**English** | [简体中文](impact-checks.zh-CN.md)

<a id="staged-adoption"></a>

## Ordinary merges

Use the impact plan to select checks for the final reviewed commit. Ordinary PRs and their merges start zero project CI jobs by default. The release workflow owns [PR, main and tag acceptance](ci-maintenance.md#candidate-promotion-across-pr-main-and-tag).

## Responsibilities and checks

The classifier reads both immutable Git trees, including additions, deletions, modes and both sides of renames. Core behavior includes the CLI, platform effects, external editor and Mods as well as `packages/core`.

| Responsibility | Required checks |
| --- | --- |
| Maintained documentation and community templates | Links, anchors, bilingual counterparts, template structure and whitespace. Registered current guides also select source-backed content and example tests. |
| Documentation media and JSON records | Referenced files, media framing, PNG integrity, decompression and dimensions, and verifiable capture hashes |
| Translation values, human-help value slots and registered theme colors | Message keys/placeholders, exact resource generation, relevant core/CLI/TUI tests, applicable Native host tests and package/installation checks |
| Tests and shared fixtures | Registered consuming test families and applicable platform/host combinations. Scoped maintenance builds also check [source names and compiled test paths](naming.md#automated-checks). |
| Check, workflow, Action and release policy | Workflow identities and check/release contract tests, including failure cases |
| Benchmarks, acceptance and development tools | Tool-family tests and relevant system checks |
| Build/generation inputs, development dependencies and export settings | Actual package comparison, generation/build tests and local installation smoke. Check other systems when the change affects their installation behavior. |
| Product logic, protocols, runtime dependencies and bundled skill instructions | `npm run check` and targeted diagnostics as needed |

Template locations and check boundaries are listed in the [template and check registry](README.md#template-and-check-registry). The PR template structure and any top-level Issue form routing are covered by `docs:check` locally; see [community documentation checks](ci-maintenance.md#community-documentation-checks).

The plan lists Linux for documentation and pure core tasks. It also lists Windows and macOS for platform, application, terminal and tooling tasks that can run there. Use the list to find relevant environments, then select the checks the change calls for.

For Mods, the plan lists compatible fixed hosts, with Runtime starting at 2.1.289 and AgentRow at 2.1.326. Scoped host checks run official validation and tests, and check against declarations from that exact build when available. Claude 2.1.296 declarations remain unavailable. Historical plans retain the host inventory from their source commit.

Combine the checks for all applicable categories. Unknown responsibilities, unsupported file types, ambiguous modes and unreadable revisions block the plan until resolved. Changes to frozen archives require archive integrity checks.

Static production imports override a test/tool/document directory label, including inlined compile-time inputs; those changes require actual package comparison. Generated fixtures always select generation checks. Descriptive workspace metadata is compared without ignoring entrypoints, dependencies or executable package contracts. Compare the full local base/head range so the plan covers every commit in the PR.

Only existing locale keys/placeholders, registered human-help literal value slots and theme value slots qualify as presentation data. Help command selectors, property keys, control flow, executable expressions and terminal control characters remain significant. Changed language registration, keys or defaults remain product changes. Generated copies must match their canonical sources exactly. Product `SKILL.md` files are executable instructions, not ordinary documentation. Comment/format/type-only changes require equivalent emitted operations and an actual package comparison.

Dependency classification follows the runtime closure from the four business workspaces, including optional dependencies and linked workspace dependencies. A lockfile's `dev` flag alone cannot remove a runtime dependency from this closure.

A change to artifact transport is CI policy. The local Action and its dependency lock are acceptance-policy inputs. Build tooling that constructs a new worker manifest also requires package comparison. The light input must reproduce the archived candidate bytes, frozen Node resolutions and required coverage plan. Use targeted tests for transport faults and run a diagnostic when the behavior depends on real artifact transfer between GitHub runners.

## Local interface

Use immutable committed inputs. The planner reads source by default. Pass `--compare` to build and compare packages for package-sensitive maintenance.

```bash
npm run ci:plan -- --base origin/main --head HEAD --local --output /tmp/impact-plan.json
```

Use `--local` for a concise list on the current system. `next` tells you to resolve ownership, compare packages or run checks. A product change lists `npm run check` and the tasks to run with `--supplemental`. Match `requires_host` to the actual host version available locally. Use `other_systems` to assess remaining risks. `--output` always saves the complete plan for `ci:check` to verify.

Check `host_review` even if the task list is empty. A direct change to a Mod can require [official host checks](testing.md#current-typescript-checks) outside the product source suite. Review any installed behavior affected by the change as well.

The versioned `ImpactPlan` contains base/head/tree identities, the classifier digest, per-file reasons, selected checks, concrete tasks and one of four routes. The supported routes are `maintenance`, `product`, `compare` and `blocked`. Resolve a `compare` plan before issuing a scoped receipt.

Ordinary Node tests use the owning family when one is registered. Tests in a new workspace or tool directory can select the general `source` family. The planner works from Git paths before compilation. Repository-wide rules for runtime dependencies, generated inputs, Mod checks and unknown responsibilities still apply. [Test family policy](../../tools/checks/impact-families.ts) · [Source test discovery](testing.md#source-test-discovery)

For package-sensitive maintenance, use a new output path and resolve the comparison.

```bash
npm run ci:plan -- --base origin/main --head HEAD --local --compare --output /tmp/impact-compared.json
npm run ci:check -- --plan /tmp/impact-compared.json --task linux \
  --report /tmp/impact-linux.json
```

Run the applicable task IDs with the planned head checked out and tracked files unchanged. Use the declared platform and, for Mod checks, the specified host. Use a fresh report path for each execution.

Resolve maintenance plans that select `packaging` with `--compare` before running scoped checks, including changes confined to presentation values. The packaging task verifies the comparison and reuses `<plan-file>.package/head.tgz`. Use `--artifact` to pass a copy with the same digest. For a direct product change with no comparison, supply a verified candidate or let the check build its own.

Run the local `npm run check` suite for the product route and for foundation validation. It already includes source tests, Actions references, generated resources, documentation and archive checks. For a mixed change on the product route, use `--supplemental` to run the selected task's applicable asset, approval, packaging or Mod checks without rerunning the source suite.

```bash
npm run ci:check -- --plan /tmp/impact-plan.json --task linux --supplemental \
  --report /tmp/impact-linux-supplement.json
```

The supplement requires a product plan, its unchanged head and the specified platform and host. It also checks whitespace between the plan's base and head when the original task includes `docs`. An empty selection is rejected. The `local-supplement` report lists the original task, the selected and omitted checks and the completed checks. Use the full suite's separate result for source coverage. Supplemental reports have `promotable: false` and are for local use.

For Native, the local supplement checks the Mod source against the planned commit and runs the [official test batches](../../tools/acceptance/official-tests.ts) in a fresh host process per test file to limit memory use. The test step has ten minutes in total. Each file gets up to three minutes or the time remaining, whichever is shorter. Check `native_test_batches` in the report for the file inventory, counts and log digests. The logs remain in `<report-path>.native-logs/`. A missing, failed or skipped test file prevents a pass.

The package comparison exports each source independently, installs its locked dependencies with lifecycle scripts disabled, builds, verifies generation and packages it. The comparison retains lifecycle scripts in bundled dependency manifests because they affect npm installation. It compares runtime members and modes, allowing only registered documentation, compiler metadata, version identity and presentation differences. Runtime expressions, entrypoints, dependencies and unregistered members remain significant. Neither package's commit or original bytes are rewritten. A comparison error blocks planning. Runtime differences select the product route immediately. When the packages are equivalent, the planner splits and checks the scoped maintenance tasks against the hosted job budget.

## Targeted diagnostics

When local checks leave a specific question about platform behavior, a known failure or a compatibility boundary open, choose the smallest diagnostic that exercises that case. For Windows ARM emulation, run the affected history scenario with the same x64 Node version. For a failure at the minimum supported Node version, test that exact version on the affected system. Use the [manual diagnostics guide](ci-maintenance.md#development-and-execution-routes) to select and run targets.

Resolve new automated failures before merging. Record the original result and the follow-up execution, including changes to the commit, package or environment. For a failure on the same inputs, rerun the affected job when possible and retain its original evidence.

## Evidence and promotion

Local receipts identify executed tasks, actual platform, commit and plan digest. Inventory-aware source checks also record `test_inventory_sha256` and `test_families`. Each family entry gives the selection digest, file count and whether the family ran or was removed. Record the results, any reused execution and the remaining gaps in the PR. Release evidence requires the applicable workflow and original execution identities. Historical `ci-maintenance` and `ci-release-binding` readers follow their source-specific rules for the original product baseline, artifacts and jobs. The current release route reuses the original PR package through the equivalent merge and tag. See the [release guide](../RELEASING.md#source-bound-ci-evidence-promotion).

## Validation and operation

For a scoped task the planner budgets the test files in the immutable head tree. Execution compares the planned sources with the compiled inventory and resolves the compiled paths for the selected files. When the base contained tests and the head removes the last file in a family, execution records the removal against both trees. A missing compiled file still expected from the head is a coverage error. A serial family can start files for 15 minutes plus five seconds per file. Each admitted file gets its own 15-minute limit. Each task reserves build, setup, upload and cleanup time within the hosted job limit of 360 minutes.

With a live grant from the local scheduler, Linux maintenance checks can build the base and head packages concurrently. Each parallel test file has a separate supervisor, home and temporary directory. In both serial and parallel runs, the [scoped test wrapper](../../tools/acceptance/scoped-test-files.ts) reports file boundaries and removes `TS05_PHASE_EVENTS` from the test process environment. Nested runners can use their own event files. The family admission window and individual file deadlines still apply. Hosted acceptance retains the original phase order.

The maintenance planner splits oversized tasks in the plan's original order at check-family boundaries. If a supported Node family exceeds the job budget by itself, the planner can also divide that family's sorted source files into ranges recorded in `file_range`. The first part keeps its task ID. Later parts get numbered suffixes such as `linux-2`. Each part retains the original platform and host and reports its own selection. Check that the ranges cover the requested family and that every required part completed. The immutable head selects the scheduling policy, so earlier sources retain their original task lists and receipt identities.

For changes to the installed acceptance runner, exercise the affected candidate in addition to the planned tool-family checks. Use the Windows ARM host with an x64 process when investigating emulation or shell startup. Record the actual package SHA-256 separately from the revision of the harness used for a comparison. [Installed language combinations](testing.md#installed-language-combinations).

Regression coverage includes the actual PR #181 PNG/JSON change set, mixed maintenance, product changes, dependency closure, renames, unknown files, skipped/draft jobs, package equivalence, immutable-base execution and complete-baseline → multiple-maintenance → tag/npm provenance. Fault cases include failed latest runs, expired or corrupted artifacts, wrong source identities and missing selected release evidence.

Keep routing decisions and original execution identities in job summaries and delivery records. Report actual execution counts and elapsed times separately from reused results. Roll back scheduling through a normal reviewed PR if needed, retaining evidence readers and existing published identities. See [CI maintenance](ci-maintenance.md), [testing](testing.md) and [release preparation](../RELEASING.md).
