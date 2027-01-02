# Naming conventions

**English** | [简体中文](naming.zh-CN.md) · [Development guide](README.md)

Use these conventions when adding names or changing existing ones in the TypeScript workspace. Choose names that describe what an operation reads, returns, or changes. Follow the compatibility contract of each name that appears outside its defining module.

## Files and directories

- Put new code in the directory that owns its behavior. Use lowercase words joined by hyphens for ordinary source directories and TypeScript filenames, such as `editor-usability` and `source-manager.ts`. Check that paths also work on case-insensitive filesystems. [Workspace layout](architecture.md#current-typescript-workspace)
- Name test modules `<subject>.test.ts` and place them in the owning project's test directory. Core uses `test/` and Native uses `tests/`. Include a new Node test directory in its TypeScript project. Give helpers and fixtures names suited to their roles, such as `render-support.ts`. [Test discovery](testing.md#source-test-discovery) · [Native host tests](../../tools/acceptance/official-tests.ts)
- Keep regional language codes such as `zh-CN` and `pt-BR` in locale resources and generated language tests. Use the language registry and generator to update these files. Use the required spelling for names such as `package.json`, `SKILL.md` and `.claude-plugin`. [Translation resources](i18n.md#resource-ownership) · [Skill resources](skill-workflows.md#canonical-resource-skeleton)
- Use lowercase names with hyphens for new development guides and add a matching `.zh-CN.md` page. Branch and PR naming follows the contribution guide. [New documentation](README.md#new-current-documentation-page) · [Branch names](../../CONTRIBUTING.md#branch-names)

## TypeScript identifiers

| Kind | Convention | Examples |
| --- | --- | --- |
| Functions, methods and ordinary variables | `camelCase` | `readDisplaySnapshot`, `sessionId` |
| Classes, interfaces and type aliases | `PascalCase` | `ConfigurationService`, `StatusLineTakeoverEvidence` |
| Module constants that name fixed limits, keys or choices | `UPPER_SNAKE_CASE` | `LAUNCH_TIMEOUT_MS`, `SCHEMA_VERSION` |
| Values whose units affect their use | Include the unit in the name | `startedAtMs`, `elapsedMs`, `intervalSeconds`, `durationNs`, `maxBytes`, `maxColumns` |

Treat abbreviations as words, as in `decodeUtf8`, `parseJson`, `CliEnvironment` and `repositoryUrl`. Use a domain's established spelling where it carries meaning, as in `runtimeIO`, `RuntimeIO`, `MiB` and `KiB`. Preserve the case of external API names and the Native component name `StatuslineClient`.

Pick a verb that helps a caller predict the operation.

| Purpose | Verb and example |
| --- | --- |
| Read a file or stored value | `read`. `readDisplaySnapshot` returns both the configuration and source bytes if present. |
| Find the effective value using precedence and defaults | `resolve`. `resolveExternalEditorEnabled` uses the stored preference or the default. |
| Decode or verify input | `parse` for representation, `validate` for constraints, and `assert` for a required condition that throws on failure. |
| Plan, preview or perform an effect | Use `plan` or `preview` for a proposed result. Use `apply`, `write` or `remove` when the operation performs that effect. |

Use predicates such as `isInstalled`, `hasBackup` and `requiresRestart` for boolean results. Make fallback and uncertain outcomes clear at the call site. For example, `readRenderDisplayOrDefault` describes the renderer's fallback, and `processAlive` returns `null` when liveness is unknown. Keep the unknown state distinct from confirmed absence. [Configuration snapshot](../../packages/cli/src/config/storage.ts) · [Render configuration](../../packages/cli/src/rendering/main.ts) · [Process liveness](../../packages/platform/src/processes.ts)

## Interface names

| Surface | Convention |
| --- | --- |
| CLI commands, long options and catalog IDs | Use lowercase words joined by hyphens, as in `render-subagents`, `--expected-revision` and `current-dir`. |
| Environment variables and npm scripts | Use `UPPER_SNAKE_CASE` for new environment variables, such as `CLAUDE_STATUSLINE_RUNTIME_DIR`. Use lowercase npm script names and a colon for groups such as `test:installed`. |
| Product JSON and editor operations | Follow the format's schema. For new JSON fields use `snake_case` such as `schema_version`. Follow the existing operation family, such as `source_refresh`. |
| Host fields and records | Preserve spelling at the host boundary. For example, the adapter maps Claude's `statusLine.refreshInterval` to the editor draft's `refresh_interval`. |
| Translation keys | Name the meaning within its feature, as in `composition.configured_title`. Use named placeholders for values that vary. Translators preserve command and identifier spelling. |

Use the same terms in command help, both editors and guides. A component type identifies what a component displays. An instance is a placement with its own ID and options. A preset supplies starting values, a profile stores a named display configuration, and a draft holds edits in progress. [Components](../COMPOSITION.md) · [Profiles](../PROFILES.md)

Use `config` for command-line configuration actions and `configure` for the interactive terminal editor. The Native editor is Claude's in-session Client panel. The Runtime Mod collects observations for display. [Editors](../EDITORS.md) · [CLI reference](../reference/cli.md)

## Verify a rename

1. Check who consumes the name. Besides TypeScript imports, look for string lookups, test selectors, source scans, generated copies, manifest entries and command paths used by automation. Keep the spelling and behavior required by installed callbacks, saved data, published commands and protocols. If the public contract needs to change, follow its migration procedure. [Shared contracts](contracts.md#compatibility-and-migration)
2. Update the canonical source and affected consumers together. Regenerate owned copies, follow the translation workflow for a new or changed key, and keep historical records on their original names. If a file moves, check its import paths, registrations and links. Clean obsolete compiled output before rebuilding. [Translation workflow](i18n.md#incremental-authoring) · [Compiled-output cleanup](README.md#clean-compiled-outputs)
3. For test file or title changes, compare the files or cases selected before and after, including serial groups, targeted diagnostics, scenario IDs and installed checks. For example, removing `agent-row` from a test filename can drop that file from Agent Rows diagnostics. Verify any fixed execution entry points used by the selected test environment. [Test grouping](../../tools/checks/test-responsibilities.ts) · [Diagnostic selection](../../tools/checks/diagnostic-source.ts) · [Installation file checks](testing.md#installation-file-checks)

For root CLI help, compare the old and new English output line by line. The [migration replay](../../tools/migration/ts-03/test/replay.test.ts) checks the exact output. For an approved wording change, update only the candidate digest and reason for `cli-help` in [the comparison file](../../tools/migration/ts-03/differences.json). Keep the frozen input and the other comparisons intact.

## Automated checks

The [source scan](../../tools/checks/naming.ts) checks TypeScript paths in active source roots, including `packages/`, `mods/`, `tools/` and discovered project and workspace paths. It checks handwritten top-level functions, classes, interfaces, enums, type aliases and simple variable declarations. Destructured bindings can keep the spelling of the original field.

The scan checks the file suffix for direct test registrations. It verifies compiled Node tests against the project graph and actual output, including source maps when configured. Mod tests run directly from source in the official host. [Test inventory implementation](../../tools/checks/test-inventory.ts)

`npm run check` verifies workspace paths and matches test sources to compiled outputs before executing tests. It includes local additions. Scoped maintenance tasks that build the workspace scan the planned commit's paths. The full suite and the `checks` family also run the [naming tests](../../tools/checks/test/naming.test.ts) for these rules, public config and source actions, display option and catalog IDs, and editor operation names.

Reviewers check meaning, side effects and compatibility. Use the impact plan and the actual verification results to confirm coverage of a change. [Impact checks](impact-checks.md) · [Testing and acceptance](testing.md)
