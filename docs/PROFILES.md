<a id="display-schemes-and-project-bindings"></a>

# Profiles and project bindings

**English** | [简体中文](PROFILES.zh-CN.md)

For external source registration, authorization, refresh, diagnosis and sharing boundaries, see the [extensions guide](EXTENSIONS.md).

Save a named collection of complete display settings and reuse it across projects. Open either configuration editor and choose **Settings → Display schemes and projects**, or press **Ctrl+O**. The sample preview never changes saved settings.

This named configuration is a **profile**. Built-in complete schemes and original presets provide starting points, the user default is a separate snapshot, and project bindings select profiles. [Concept comparison](SCHEMES.md#schemes-presets-and-profiles).

## Choose an editing target

The editor opens the scheme selected for its working directory, or the user default when no binding matches. Its header identifies the editing target, matching root and number of shared project bindings. The schemes list opens on the current target and distinguishes it from the highlighted row. Follow the action shown for that row. When switching with a dirty draft, compare the current and next targets and their shared project counts before choosing Save, Discard or Cancel. The default choice is Cancel.

Both editors read the profile list when you open it, return to it or request a reload. A profile that still exists stays selected by its ID even if another editor renames it. The external editor prompts you to reload if it detects changes while the list is open. Forms and confirmation screens keep the values you are reviewing. Saving checks the revision you started from.

Choose **Configuration target** below **User default** in the schemes list to compare the draft's save destination with the saved display used by the current project. For example, after choosing **User default** in a project bound to **Development**, Save updates the default display and that project still uses **Development**. Scroll with the arrow keys or Page Up/Down. Use the displayed refresh key to recheck the saved selection and Ctrl+G to return to your draft. The terminal editor also accepts Esc. [Save and compare concurrent changes](EDITORS.md#save-cancel-and-recover)

When a project path is clipped, select the binding and press Tab, or open its actions and choose **View full project path**. Scroll to read the complete path and use Ctrl+G to return.

```sh
claude-statusline configure
claude-statusline configure --user
claude-statusline configure --profile "Daily development"
claude-statusline configure --project "/work/project"
```

Saving a named scheme updates the display used by every project bound to it. For an independent copy, choose **Save current display as and bind**. Check the scheme name and resolved project root on the confirmation page. Page Up/Down reveals long paths. Confirmation saves the display copy and its binding together. Use the editor's normal Save action for pending shared host fields.

If another editor changes the binding before this editor reads it back, the result identifies the saved copy and the project's current target. You can keep your draft for this session, continue editing the saved copy by its stable ID, or explicitly open the project's current target. Opening the other target asks you to confirm replacing the retained display draft. Pending host settings carry over.

Ordinary binding and unbinding save the association. If the project's resolved target changes, the editor identifies the binding on disk and the original target of the retained display draft. Choose to continue editing the original scheme, load the current project target after reviewing what will be discarded, or keep the draft and decide later. Use Save to reopen the target decision if you deferred it. After unbinding, the current project may inherit a parent binding or use the user default. Check the resolved root and scheme shown on screen, even when both displays look identical.

If you use **Save current display as** to replace the scheme you are editing, check the result for which display changes have been written and which shared host fields still need Save. When the written candidate differs from your retained draft, review the remaining display changes before saving. Renaming preserves the scheme ID. If the new name already exists, enter another name.

Remove a scheme's project bindings before deleting it. When you delete the scheme you are editing, the confirmation opens on Cancel. Confirming deletes the saved scheme and keeps your current display in the editor with its original name and no save target. You can continue editing and save it under a new name, or choose another target and confirm discarding the retained display. Save a copy before ending the session if you want to keep it.

**Use as default draft** loads a copy for review; ordinary Save activates it. The user default is an independent snapshot: subsequent edits to the named scheme do not change that default. Existing `config set`, `config preset`, `config import` and `config reset` commands continue to operate on the user default. Reset does not remove the personal collection.

Schemes contain display language, component instances and options, layouts, colors and subagent display settings. They do not contain interface language, collector switches, native/external editor preferences or Claude host preferences. Host fields shown in an editor remain user-level settings; copying or importing a scheme does not copy those fields.

## Manage schemes from the CLI

```sh
claude-statusline config profile list
claude-statusline config profile save "Daily development"
claude-statusline config profile preview "Daily development" --width 80
claude-statusline config profile rename "Daily development" "Development"
claude-statusline config profile activate "Development"
claude-statusline config profile export "Development" ./development.profile.json
claude-statusline config profile import ./development.profile.json --dry-run
claude-statusline config profile import ./development.profile.json --name "Imported"
claude-statusline config profile delete "Imported"
```

`save` copies the saved user default, not an unsaved editor draft. In an editor, **Save current display as** saves its current display draft. Names are case-sensitive, trimmed and NFC-normalized; they allow 1–128 Unicode code points without control characters. IDs are independent of names.

Overwriting a saved name or an eligible export destination requires `--overwrite`. Choose a separate file for the export. [Protected export destinations](reference/cli.md#export-destinations)

Import supports `--name` and `--dry-run`. Dry-run validates and prints the display candidate without creating files. Inspection and management commands support `--json`. Place `--config-dir PATH` immediately after `config` to select another user configuration directory.

## Bind project roots

```sh
claude-statusline config project bind "/work/project" "Development"
claude-statusline config project list --json
claude-statusline config project resolve "/work/project/src" --json
claude-statusline config profile save "Independent" --bind "/work/other"
claude-statusline config project unbind "/work/project"
```

Binding a root that already selects another scheme requires `--overwrite`. Save-as and binding commit together. Bindings live in user configuration; no project file is read as executable configuration.

Resolution chooses the deepest registered ancestor of the current directory. It uses native real paths and directory identities, including symlink aliases and case-sensitive volumes. A sibling path such as `/work/project-old` does not match `/work/project`. Worktrees are ordinary independent roots: bind them explicitly if they live outside a registered root. No Git or hosting-service query is required.

The main statusline and all subagent rows use the session directory. They do not select separate schemes from each agent's working directory. Unbound paths, unavailable directories, conflicting aliases and missing schemes fall back to the user default. A missing scheme at a more specific root does not silently select a parent's scheme. `project resolve` and [input diagnosis](DIAGNOSTICS.md) report the selection reason.

After moving a project, unbind the old path and bind the new root. A bound scheme can enable custom subagent rows and choose their appearance. All projects share the host renderer selected by `install --subagent-renderer`. A project with custom rows turned off leaves those rows to Claude or the existing renderer. Source collection has its own installation preferences.

## Files, conflicts and recovery

Saving a named Profile or binding a project creates the Profile collection file when needed. The active layout determines its path and the path of the separate user default. [Configuration files](reference/cli.md#configuration-files)

Each saved target keeps its own label options, global icon style, per-instance styles and fixed glyphs. Label overrides and icon styles determine the display format each Profile needs. Icon styles on disabled instances also count. Collection limits are 128 schemes, 512 bindings and 32 MiB. [Protocol and schema versions](reference/cli.md#protocol-and-schema-versions)

A single exported scheme has format `claude-code-statusline-profile` with the current single-profile version, name and display. It contains no project roots or internal scheme ID, removes local source bindings (`source.binding`) while retaining only hints, and has a 1 MiB transfer limit. This is distinct from the existing `claude-code-statusline` portable envelope, which also carries tool host settings. Use the corresponding import command for each format.

Writes use the shared installation lock, revision checks, immutable backups and recovery journal. A concurrent edit is refused; reload and review instead of forcing an old draft over it. If a save response is lost, refresh saved state before another write. Corrupt collections are retained and reported, while rendering falls back safely.

Versions from before Profile support read the user default. For packages that support Profiles, rollback checks every saved Profile's display format, including unbound Profiles. Recover an interrupted transaction with the newer package before preparing compatible display files. [Configuration restoration and rollback](PACKAGE_MANAGEMENT.md#separate-configuration-restoration)

## Selective import

Use **S** in the portable import review to choose settings. Selection starts empty; Space toggles a choice, Enter returns to the difference review, F restores full import, and A accepts the reviewed draft. Save separately. In **Display schemes and projects**, choose **Import selected settings into current draft** for a single-profile file. The current editing target, including the shared-project notice, remains unchanged.

The CLI uses the matching file-format entry point:

```sh
claude-statusline config import display.json --select theme,palette --dry-run
claude-statusline config import display.json --select main --profile Work
claude-statusline config profile import scheme.json --select subagent,statusline_language --project /path/to/project --dry-run
```

`--select` accepts these comma-separated keys.

`main`, `subagent`, `use_colors`, `palette`, `theme`, `directory_style`, `separator_style`, `scope_labels`, `scope_label_style`, `powerline.row_background_gradient`, `powerline_glyph`, `powerline.padding`, `powerline.separator`, `powerline.start_cap`, `powerline.end_cap`, `powerline.color_mode`, `statusline_language`, `formatting.model_name`, `formatting.number_format`, `formatting.labels`, `formatting.icons`, `formatting.allowance`, `formatting.reset_format`, `formatting.reset_timezone`, and `formatting.thresholds`.

Select `scope_labels` for when the main session label appears. Select `scope_label_style` to transfer the complete text and color settings, including inherited values. Thresholds are also selected as one group.

Main selection replaces its complete instances, groups, layout and metric settings. Subagent selection replaces its complete template and display controls. IDs are scoped: the same ID in main and subagents is legal; replacing a whole scope preserves its internal references without colliding with the retained scope. Duplicate IDs and incomplete references in the input are rejected before selection, even when their section is unselected.

Applying a selective import writes the target and requires this tool to own the installed status line; `--dry-run` does not. Choose at most one of `--user`, `--profile NAME_OR_ID`, or `--project PATH`; omission means the user default. Project targets follow existing project resolution, including the user-default fallback. Named targets retain their name, ID and bindings; JSON results identify the target and affected shared projects. A selective profile import updates that target and cannot be combined with `--name` or `--overwrite`. The original full-profile import still creates a named copy.

Unselected settings and local source bindings are preserved. Imported scopes lose local bindings; source registrations and permissions are never imported. Selective import preserves host settings, UI language and warning thresholds unless the display thresholds are explicitly selected. Dry runs, review cancellation and invalid inputs write nothing. Concurrent saved edits refuse the old revision.

## Sample scenarios

`config profile preview NAME --scenario warning --width 80` previews a saved scheme using fixed sample observations. Omit `--scenario` for the normal sample. JSON includes the scenario, settings origin, width and applied padding. [Profile preview options](reference/cli.md#profiles-and-projects)

## Adaptive indicators and continuous backgrounds

For fitting rules, Powerline backgrounds and compatible schemes, see the [composition guide](COMPOSITION.md#adaptive-indicators-and-continuous-backgrounds).

## Related guides

- [Built-in display schemes](SCHEMES.md)
- [Configuration editors](EDITORS.md)
- [Draft history and reuse](DRAFT_HISTORY.md)
