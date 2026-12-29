# Bundled configuration skill workflows

**English** | [简体中文](skill-workflows.zh-CN.md)

The two canonical skill templates in `packages/cli/resources` are installed product instructions. Changes require the applicable product checks and release evidence, even though their source format is Markdown; the Python archive remains a historical reference. Original v3.16.3 repair and release evidence is in the [delivery record](history/deliveries/skill-workflows.md#bundled-configuration-skill-workflows).

## Scope and command boundaries

`statusline-config/SKILL.md` describes the model-guided user-default workflow and fallback for argument-based commands. The local `UserPromptExpansion` hook handles supported argument calls on compatible hosts and passes the no-argument wizard through to the model. `parseSlashArguments` delegates to `parseConfig`, whose nineteen top-level actions are `show`, `list-items`, `set-items`, `enable`, `disable`, `order`, `subagents`, `set`, `apply`, `item`, `instance`, `group`, `alignment`, `layout`, `preset`, `import`, `export`, `language` and `reset`. Supported action flags retain the shared parser's behavior. Use the terminal or an editor for `profile`, `project` and [`shortcuts`](../reference/cli.md#shortcut-commands). The local hook and fallback direct shortcut requests to the editor or terminal help without forwarding the remaining arguments.

If a local hook does not handle the call, both skills instruct the model to answer a lone `help`, `-h` or `--help` with usage and no tool call. The guided skill forwards only a literal first argument from the action list above and rejects leading options and configuration directory selectors. The templates mark these instructions with `statusline-argument-help` comments. A nested `statusline-shortcut-help` block in the guided skill gives shortcut guidance. Installation removes the markers. When checking earlier templates, remove the nested section for the previous localized version or the entire argument-help section for the older English version before expanding literal launch paths.

Model fallback must parse literal arguments and quote each value for the selected shell rather than interpolate raw invocation text. Preserve spaces, Unicode, empty values and shell metacharacters inside values; do not evaluate substitutions, variables, globs, pipes, redirections or chained commands. Let the installed configuration command validate the action once and report its exact result.

Every shell call is limited to that installed configuration command. If Claude Code persists a large catalog result, the skill permits the read-only `Read` tool to inspect that command's output file. It must not run utilities or helper scripts to process the output or read unrelated files; inaccessible required data stops the workflow without a write.

The wizard edits the user-default display in the active Claude configuration directory. Named-profile project bindings can select another display; host settings remain shared user-level settings in that directory. It must not claim that every project's display changes, silently select another target or modify profile bindings.

`statusline-configure/SKILL.md` is the short fallback shown when local interception did not handle the call. The external editor is a stable Node terminal TUI; the historical `--experimental-slash-tui` preference name remains for compatibility. The fallback describes failure to launch without inferring its cause, suggests terminal `configure` or the wizard and uses `.cmd` for Windows. It retains `disable-model-invocation: true`, the Bash/PowerShell exclusions and the prohibition on starting a terminal interface through any model tool.

## Command menu descriptions

The installer selects the saved interface language in the target configuration directory. The invocation's temporary language override and the status line's output language are independent. For English the descriptions are:

- `/statusline-config` — Configure the status line with guided questions or a configuration action.
- `/statusline-configure` — Open the status line editor in a supported external terminal.

Only the YAML `description` varies with this preference. Changing languages leaves both installed files intact. Run `install` again in that directory and restart Claude Code to refresh them. With a valid ownership marker, `doctor` can recognize another language’s exact generated file, the previous localized template or the earlier English description and body together. It still checks the full command, tool rules and body. A modified body cannot pass merely by matching a menu description.

## Guided question contract

Before asking questions, the guided path reads the interface language, `config show --target-summary --json` and both live catalogs. Saved values define the initial choices. The summary identifies the user-default edit target, the project-resolved display and the shared host fields. The skill retains `review_revision` and `target_summary.project.path` for its final write.

Preflight checks both instance lists and group lists, plus main-layout alignments. Duplicate metric types, text/spacers, groups or alignments stop the type-based form before any write, with pointers to the instance-aware editor or explicit structural commands. Simplifying the structure to fit the form is not allowed.

Missing installation or a foreign subagent renderer also stops preflight. Do not replace or disable another renderer to make the guided form proceed.

Generated metric pages contain at most three metric IDs each. Add one localized, exclusive “None on this page” option so each question has two to four choices. That answer clears only its page. Contradictory answers remain unresolved. Ask each metric page once across the main/subagent flow, combine all page selections and preserve retained order before appending newly enabled items in catalog order. One `AskUserQuestion` call contains no more than four questions.

Language selection uses consecutive pages of at most three language codes, followed by the selected page's native language names and an explicit “Keep current” choice. Twelve languages therefore fit a four-page chooser. Scalar options likewise start from their saved values. Theme choices are generated from the canonical theme registry; the guided save preserves themes and other appearance settings that are outside the form.

Submit once all answers are resolved and the user has continued through the questions. Pass the original project path and `review_revision` as `config apply --project PROJECT_PATH --expected-revision REV` together with the selected options. The CLI checks the reviewed inputs under the configuration lock. On a conflict, retain the choices for a fresh review. After a successful apply, read `config show --target-summary --project PROJECT_PATH --json` to verify the saved result. Report apply or verification failures directly and wait for a fresh review before another write. [User workflow](../USER_GUIDE.md#statusline-config-wizard) · [CLI review](../reference/cli.md#config-target-review)

<a id="canonical-resource-skeleton"></a>

## Canonical resource skeleton

The bundled skill resources under `packages/cli/resources/*/SKILL.md` share one structure. The existing `statusline-config` and `statusline-configure` files are the current archetypes.

- **Frontmatter.** Use one YAML mapping with `name` equal to the directory name, a non-empty `description`, a string `argument-hint` (empty when the skill has no actions), `disable-model-invocation: true`, and exactly one of `allowed-tools` or `disallowed-tools` as a non-empty string array.
- **Body.** Keep exactly one H1 and a non-empty instruction body. Preserve the command boundary, literal-argument and quoting rules, the guided workflow or external fallback, and the resource placeholders used by the renderer.
- **Placeholders.** The installer replaces the known tokens (`ALLOWED_RULES`, `COMMAND`, `ITEM_GROUPS`, `LANGUAGES`, `LANGUAGE_CHOICES`, `THEME_CHOICES`). The internal `statusline-config` skill may contain a standalone known token such as `__CLAUDE_STATUSLINE_ALLOWED_RULES__`; the external `statusline-configure` skill must not contain placeholders. The structural check validates this before parsing YAML.
- **Check boundary.** `checkSkillResources` validates this structure in `docs:check`. It is a development contract check; `packages/cli/resources` remains a product execution input and requires the local product suite when changed.

## Source maintenance and regression coverage

The CLI installer renders the canonical templates for the exact installed executable, preserving literal paths and arguments. Item groups, language choices and theme choices come from shared registries rather than hand-maintained copies. Update the canonical resources and generator together, then run generation and the checks selected by the impact plan. Do not edit installed skills or regenerate the archived Python resources.

Regression coverage must check generated page size, unique complete metric coverage, language/appearance registry parity, current-value guidance, composition refusal, cancellation and single-save instructions, supported slash actions and the external fallback's tool restrictions. Template checks establish an instruction contract; they do not establish that a paid model followed every question or that a physical terminal behaved correctly. [Testing and acceptance](testing.md) · [Impact checks](impact-checks.md)

The full [delivery record](history/deliveries/skill-workflows.md#bundled-configuration-skill-workflows) is in the development history. The links below open its moved sections.

- <a id="final-release"></a><a id="validation-and-release-evidence"></a>[Validation and release evidence](history/deliveries/skill-workflows.md#validation-and-release-evidence)
- <a id="original-checks-and-promotion"></a>[Original checks and promotion](history/deliveries/skill-workflows.md#original-checks-and-promotion)
- <a id="actual-installed-skill-calls"></a>[Actual installed skill calls](history/deliveries/skill-workflows.md#actual-installed-skill-calls)
- <a id="published-bytes-and-npm-provenance"></a>[Published bytes and npm provenance](history/deliveries/skill-workflows.md#published-bytes-and-npm-provenance)
- <a id="actual-machine-verification-and-budget"></a>[Actual-machine verification and budget](history/deliveries/skill-workflows.md#actual-machine-verification-and-budget)
