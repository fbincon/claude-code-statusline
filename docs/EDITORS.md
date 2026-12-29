# Configuration editors

**English** | [简体中文](EDITORS.zh-CN.md) · [User guide](USER_GUIDE.md) · [Documentation index](README.md)

Use the terminal editor or in-session Client to edit the same display configuration. Each open editor keeps its own draft. Start with [installation and integration](USER_GUIDE.md#installation-and-integration); use the [CLI reference](reference/cli.md) for command syntax.

## Contents

- [Open an editor](#open-an-editor)
- [Pages and navigation](#pages-and-navigation)
- [Follow task and job progress](#follow-task-and-job-progress)
- [Settings groups](#settings-groups)
- [Keyboard controls](#keyboard-controls)
- [Customize keyboard shortcuts](#customize-keyboard-shortcuts)
- [Text input](#text-input)
- [Find items and inspect requirements](#find-items-and-inspect-requirements)
- [Formats and layouts](#formats-and-layouts)
- [Presets, import review and export](#presets-import-review-and-export)
- [Sample preview and colors](#sample-preview-and-colors)
- [Save, cancel and recover](#save-cancel-and-recover)
- [Claude preferences apply separately](#claude-preferences-apply-separately)

<a id="open-an-editor"></a>

## Open an editor

| Entry | Where it runs | Conditions |
| --- | --- | --- |
| `claude-statusline configure` | Current terminal, including SSH | Valid configuration, installation owned by the current CLI, TTY stdin/stdout and working ANSI/VT; minimum 64×18 |
| `/statusline-configure` | Supported terminal launched from Claude | Claude Code 2.1.258+ and enabled external integration; same terminal editor conditions |
| `/statusline-configure-native` | Client pane inside the current Claude session | Claude Code 2.1.287+, enabled native integration and loaded matching resources; minimum Client body 32×12 |

On Windows, run `claude-statusline.cmd configure` in a terminal. The external launcher uses tmux or GNOME Terminal on Linux, tmux or Terminal.app on macOS, and a new system console on Windows. When no supported launcher is available, run `configure` directly. The slash-launched editor times out after 30 minutes. A timeout does not submit the draft. Standalone `configure` has no automatic timeout. Save, cancellation and errors return a short result to the original conversation. The slash command `/statusline-configure` accepts `help`, `-h` and `--help`, rejecting other arguments; the standalone `claude-statusline configure` command does not accept `help`. A terminal below the minimum size waits for resizing and still permits cancellation.

After integration changes, restart Claude Code in a trusted terminal. Click the editor body if Claude still has keyboard focus. Running the native command again returns to the existing pane and keeps its draft. Esc returns focus to Claude and may then close the pane. Use Ctrl+G to cancel Client input. If the pane is too small, compare its reported body size with 32×12 and enlarge the terminal to continue the same draft. On macOS, Client interaction remains unverified. See [focus checks and alternatives](USER_GUIDE.md#macos-mouse-reporting-and-client-focus).

Confirm the editing target in the header. Use **Settings → Display schemes and projects** or Ctrl+O to choose a user default, named profile or project target; terminal `configure` also accepts explicit target options. See [profiles and project bindings](PROFILES.md). [Installation combinations and host compatibility](USER_GUIDE.md#editor-installation-combinations-and-compatibility) explain independent enablement of the two integrations.

<a id="pages-and-navigation"></a>

## Pages and navigation

| Page | What to configure |
| --- | --- |
| Main / Subagents | Configured component instances, including disabled instances; selection, order and item details |
| Layout | Automatic/explicit rows, row boundaries and item fitting |
| Settings | Display options, profiles and files, tools, sample preview and interface preferences. Client also offers independent Claude preferences. |
| Item details (Ctrl+E) | Sources and requirements, labels/icons, formatting, width, priority and other supported component controls |

Use Tab / Shift+Tab to switch tabs from the main editor. Layout and Settings each remember the selected field. Resizing recomputes what fits on the page and keeps the draft, filter, selection, input and any field error.

Component lists, search results, the catalog, category selection and grouped forms display one fixed page at a time. The arrows move through entries on that page and switch pages when the selection crosses a boundary. PgUp / PgDn go to the preceding or following page, keeping the position within the page where possible. Home / End select the first or last entry. Headings in Settings, Layout and item forms take up space and stay with their fields. Long reports and component explanations still support line-by-line reading.

<a id="terminal-page-regions-and-footer"></a>

### Terminal page regions and footer

Display-editing pages show the draft and `Preview (sample data)` in separate regions, using frames at 64×20 and above and compact separators at 64×18–19. Main, Subagents and the component catalog show `ON`, `ITEM` and `DESCRIPTION`, with a single line below the list for the selected component’s catalog example. Settings and forms show `OPTION` and `VALUE`. Data sources, task details, version management and file or configuration confirmations use the full content area where applicable. A file diagnosis shows rendered output in its own area. Tab switches between the report and multi-line output.

Main, Subagents and the component catalog show a labeled **Search** field above the list. Brackets mark the query area. Press the displayed shortcut to edit the query. A reverse-video caret marks focus. The filtered counts describe the same matches, including how many of them are enabled.

In both editors, horizontal dividers mark the groups in **Version and installation**. Enter opens the marked actions and the channel chooser. Going back from details, a review or a confirmation restores the originating row. [Package management](PACKAGE_MANAGEMENT.md#review-from-either-editor)

In **Version and installation → Backups and storage**, select an item to see its path, size, references and reasons for retention. You can review and apply an ordinary backup restoration or cleanup from either editor. Confirmation starts on Cancel. See [backups and storage](PACKAGE_MANAGEMENT.md#backups-and-storage).

The footer changes with the current operation. Available keys appear in bold in the footer and in panel instructions. Component lists show controls for switching tabs, moving through entries and toggling a component. Use the active Save key to save to the selected target and exit the terminal editor. If your draft is waiting for a save target, that key opens the target choices and keeps the draft open. Filtered lists offer a way to clear filters and hide ordering hints. Input fields show accept/cancel and cursor/delete controls, while pickers show selection controls. Opening a field or editing a file path alone does not modify the display draft. Changed configuration text can mark the title before it is accepted.

While reading **Settings → Task details**, press Tab when the footer offers more shortcuts. Use E by default to inspect sources for the selected agent or task and return to the overview. Closing task details returns to the selected Settings item. [Task details and controls](TASK_DETAILS.md#reading-controls)

<a id="client-pagination-and-footer"></a>

### Client pagination and footer

Hold ↑ or ↓ to move through a list. The Client can show several steps in one update. If you reverse direction or press Enter immediately, the editor processes the keys in order. For example, pressing ↑ then ↓ at the first row selects the second row. Enter then acts on that row.

At 64×20 and above, frames separate content and preview. Compact panes use titled separators. Active tabs, group headings and selected fields have distinct styles. Save and close controls form a separate group from page controls. Component lists show the catalog shortcut and the selected component's format shortcut. Settings shows H for Claude preferences and A when those preferences are expanded.

While editing a component query, the footer shows how to keep the filter and return to the list or move to a result. Other input fields show accept, cancel, clear and delete controls. Busy operations and unknown saves show their applicable controls. Hints wrap as complete key/action pairs. At 32×12, compact descriptions and fewer detail rows preserve the selection, basic operations and a sample preview.

<a id="follow-task-and-job-progress"></a>

### Follow task and job progress

Leave a task report or a job status view open to follow published progress. Use the displayed pause or resume control, usually U. While paused, the active read key, usually R, reads the current state once and leaves the view paused. Resume checks the latest state. Reopening the view starts automatic reads.

The editors suspend automatic reads during input and confirmation and stop reading when you leave the view. Pausing affects the view only. Start and cancel a job through its own controls. **Refresh interval** in Settings controls the actual Claude status line separately. See [task details](TASK_DETAILS.md), [package progress](PACKAGE_MANAGEMENT.md#review-from-either-editor) and [source jobs](EXTENSIONS.md#configure-with-either-editor).

<a id="settings-groups"></a>

## Settings groups

Both editors list their shared settings in the following order. Client puts **Preview background (UI only)** at the end of **Sample preview**. The terminal editor puts **Task details** at the start of the next group, **Inspection**. This gives the shared settings the same positions in both editors.

| Group | Settings in order |
| --- | --- |
| Appearance | Use colors, Palette, Statusline theme, Directory style, Separator style, Scope labels, Main session label text, Main session label foreground, Main session label Powerline background, Statusline language |
| Powerline | Powerline separator, Block separator shape, Block padding, Start decoration, End decoration, Block colors across lines, Continuous row background |
| All schemes · settings.json | Padding, Refresh interval, Built-in Vim indicator |
| Formatting | Model Name, Number Format, Labels, Icons, Allowance, Reset Format, Reset Timezone |
| Risk colors | Threshold colors, Warning (%), Critical (%) |
| Subagent rows | Custom subagent rows, Visible agents, Hide completed, Agent row limit, Task text width |
| Schemes and files | Built-in presets · Quick setup, Display schemes and projects, Import file, Export current draft |
| Groups and history | Component groups, Reuse complete groups, Changes and history |
| Data and diagnostics | Branch diff base, Data sources, Diagnose input file |
| Sample preview | Sample scenario, Preview width, Preview background (Client only) |
| Inspection | Task details (terminal only), Version and installation |
| Interface | UI language, Shortcuts (save in panel) |

In basic Settings, press End to reach the shortcuts row and Up to select **UI language**. Settings indicates which changes save with the display draft, apply to all schemes in the Claude configuration, affect the sample or save separately. [Save, cancel and recover](#save-cancel-and-recover) · [Claude preferences](#claude-preferences-apply-separately)

<a id="keyboard-controls"></a>

## Keyboard controls

These tables describe the main editor. Active fields, pickers, reviews and managers handle their own keys; follow their footer and the linked topic guide. Client letter shortcuts display uppercase and accept either case outside input editing.

### Terminal editor

| Key | Action |
| --- | --- |
| Tab / Shift+Tab | Cycle Main, Subagents, Layout and Settings outside input editing |
| Enter / Space | Toggle the selected component in the Main or Subagents list |
| ↑ / ↓; PgUp / PgDn; Home / End | Select, page, first/last item or field |
| ← / → | Reorder components and whole groups, or adjust a setting. Clear filters to reorder. |
| `/`, unbound characters, Backspace / Ctrl+U | Open or update item search, delete or clear the query |
| Ctrl+F | Choose a category |
| Ctrl+E / Ctrl+G | Open item details / return, cancel input or clear list filters |
| Ctrl+A / Ctrl+D / Ctrl+X | Open the catalog / copy / remove an instance on an item page |
| Enter | Activate the selected Settings row or open and accept field editing |
| E | Set the selected refresh interval to event-only in the draft |
| Ctrl+S | Save the display draft and exit outside input editing |
| Ctrl+K | Check saved state while a save outcome is unknown |
| Esc | Cancel a field or subview. At the top level, close a clean draft or confirm discarding changes, defaulting to keep editing. Available after rebinding Close. |
| Ctrl+C | Outside shortcut recording, restore the terminal, exit 130 and discard unsaved display edits |

On the **Refresh interval** row, Enter opens the editor with its current value. Press Ctrl+U to clear it, enter a whole number from 1 to 3600 seconds or `event`, and press Enter to accept it into the draft. Use the current **Save** shortcut to write the draft. **Set event-only refresh** defaults to E and can use another available key. Enter is reserved on this row.

### In-session Client

| Key | Action |
| --- | --- |
| Tab / Shift+Tab, 1 / 2 / 3 / 4 | Switch Main, Subagents, Layout and Settings outside input editing |
| ↑ / ↓; PgUp / PgDn; Home / End | Select, page, first/last item or field |
| ← / → | Reorder components and whole groups, or adjust a setting. Clear filters to reorder. |
| Enter / Space | Toggle components, operate settings or open and accept field editing |
| `/`; Ctrl+U; Ctrl+G | Enter search; clear input; cancel and restore its prior state |
| Ctrl+F | Choose a category |
| Ctrl+E / Ctrl+G | Open item details / return from the form or clear list filters |
| A or Ctrl+A / D / X | Open the catalog / copy / remove an instance on an item page |
| S / F / Q | Save and continue / save and finish / close or review unsaved edits before closing |
| H / A | Show or hide Claude preferences in Settings / apply those preferences separately |
| R / K / V | Discard/reload / check an unknown save outcome / retry sample preview |
| Esc | Return focus to Claude; use Ctrl+G to cancel Client input |

### Shared tools and preview controls

| Operation | Terminal / Client | Detailed workflow |
| --- | --- | --- |
| Quick setup | Ctrl+P in either editor outside item details | [Schemes and presets](SCHEMES.md#editor-quick-setup) |
| Undo | Terminal editor uses Ctrl+Z. Client uses Ctrl+/ and also accepts Ctrl+_. | [History and terminal conflicts](DRAFT_HISTORY.md) |
| Redo / changes and history | Ctrl+R / Ctrl+T | [Draft history and review](DRAFT_HISTORY.md#history-and-change-review) |
| Component groups | Ctrl+B | [Composition](COMPOSITION.md#component-groups) |
| Profiles and project targets | Ctrl+O outside item details | [Profiles](PROFILES.md) |
| Sources | Ctrl+Y | [Source management](EXTENSIONS.md#configure-with-either-editor) |
| Diagnose an input file | Ctrl+L | [Input diagnosis](DIAGNOSTICS.md#diagnose-a-file-from-either-editor) |
| Sample scenario / width / next preview row | Ctrl+V / Ctrl+W / Ctrl+N | [Sample preview](#sample-preview-and-colors) |

Undo and redo work in the component catalog and its instance list when the list has focus. Both use the current draft history. Return from a manager to the main editor to use history again. On Unix, Claude may intercept Ctrl+Z to suspend the process. In Client, use Ctrl+/ or Ctrl+_. In GNOME Terminal, Ctrl+Shift+- also sends the Client undo key, while Ctrl+- zooms out. [Draft history and terminal conflicts](DRAFT_HISTORY.md)

<a id="customize-keyboard-shortcuts"></a>

## Customize keyboard shortcuts

Open **Settings → Interface → Shortcuts (save in panel)** in either editor. The open panel can shrink to 32×12. Its **Active key** column shows the keys in use. From 80 columns it also shows **Default key**. An asterisk marks pending changes, including actions whose keys would change as a side effect.

1. Use Up/Down, the page keys or Home/End to select an action. Press `/` to filter by action ID, translated name, page alias or key. Try `save`, `Data sources` or `Ctrl+Y`. The filter includes active, staged and default keys. Enter accepts the filter, Ctrl+U clears its text and Ctrl+G restores the previous filter and selection.
2. With the list focused, follow **← → switch scope** to move between **Shared**, **Terminal** and **Client**. The selected scope has its own highlight and a selection marker. Each editor scope lists its own actions. Press Enter, then press the new key. Ctrl+G cancels recording. For example, set **Save display** to Z in Shared and F5 in Terminal. Press Backspace on that action in Client. After saving, F5 saves in the terminal editor and the preset S saves in Client. Delete in Client then makes it inherit Z on the next save.
3. Use **? view details** to review the selected action, or **? view conflicts** to inspect conflicting bindings. With no matching action and no conflict, the panel leaves out the detail prompt. [Read the shortcut details](#read-shortcut-details)
4. Tab focuses **Save shortcuts**. Shift+Tab focuses **Read saved**. Use Left/Right to choose a button and Enter to run it. Tab returns to the list. Saving with a conflict opens its review. Ctrl+G goes back and asks before discarding edits.

| Selected scope | Delete in the list | Backspace in the list | Middle button |
| --- | --- | --- | --- |
| Shared | Clear the shared binding for one action, keeping editor overrides | No change | **Restore all defaults** clears all three scopes |
| Terminal or Client | Inherit the shared key, or use this editor's preset if no shared key is set | Use this editor's preset even if a shared key is set | **Inherit all shared keys** clears this editor's overrides |

Changes take effect only after **Save shortcuts** succeeds. Another open editor can use **Read saved** or reopen. Reloading asks before discarding a changed shortcut draft. A concurrent edit blocks the later save. During a write or recovery, keep the last confirmed bindings and follow the recovery message before reloading. Shortcut preferences are independent of the display draft and its history. The [shortcut commands](reference/cli.md#shortcut-commands) can inspect, preview, export or import them. For example, `claude-statusline config shortcuts show redo` lists Redo by page.

### Read shortcut details

The action name and selected scope stay visible as you scroll. Bindings show their source, including a shared key, an editor override or an explicit editor preset. **Effective keys by page** shows what each editor actually uses. When a pending change affects a key, the detail gives the current key and the key after saving. **Page exceptions** show the affected pages and the reason for a fallback. On a narrow panel, groups stack so the text and key remain readable.

When the details overflow the panel, use Up/Down or Page Up/Down to browse and Home/End to jump to the first or last part. Use Ctrl+G to go back. While reviewing conflicts, use Left/Right to switch between groups. Each group identifies the editor, key, both actions and affected pages. Enter jumps to the other action and Ctrl+G restores the original filter, scope and selection. Suggested keys are checked against the whole pending configuration. Actions on separate pages can reuse a key when they cannot run together.

### Keys you can assign

Use ASCII letters, digits, symbols, distinguishable Ctrl+letter combinations, Ctrl+/ (also received as Ctrl+_), Delete, Space, Enter or Left/Right where available. Letter case is equivalent. F1–F12, Ctrl+D, Ctrl+X and Ctrl+Z require the Terminal scope or an action available only in the terminal editor. Choose an available Ctrl+letter for saving the source form so text stays editable. Left/Right page through saved source checks. Rebinding Save replaces its presets. Enter still confirms menus and Esc still closes the terminal editor alongside a custom Close key.

To bind Delete, press Enter **before** pressing Delete. In the terminal editor Ctrl+C is rejected while recording and interrupts the editor otherwise. Recognizable unsupported combinations such as Ctrl+Shift+S cannot trigger Ctrl+S. A terminal, input method or host may intercept a key or send the same event for different combinations. If recording is silent, try another key. If Ctrl+V pastes, reassign **Change sample scenario**. Client cannot identify paste delivered as individual ordinary keystrokes. See [component search](#find-items-and-inspect-requirements) for text input and bound keys.

### When the key changes by page

- Client keeps an existing catalog Back key. For example, when Back takes Ctrl+R, the default Redo moves to Ctrl+T in the catalog, while the main list retains Ctrl+R and history retains R.
- Assigning **Apply color candidate** to **Ctrl+N** makes **Ctrl+P** the next-row key in the color picker.
- If another action already uses U on a progress page, the footer shows the available pause key there. Assign **Pause or resume progress updates** for a consistent key across the editor's progress pages. The separate `task view` and `/statusline-task` windows use U.

Invalid preferences load presets with a warning. Supported older maps retain usable overrides. Source refresh on Left/Right and event-only refresh on Enter return to R and E respectively. Choose **Save shortcuts** to store the result. A file from a newer, unsupported schema stays protected. See the [storage format](reference/cli.md#editor-shortcut-preferences) before downgrading.

<a id="text-input"></a>

## Text input

Text, search, numeric and file-path inputs support Left/Right, Home/End, insertion, Backspace and forward Delete, with horizontal scrolling. The caret highlights the next complete character in reverse video. The text stays in its original columns while the caret moves within the visible part of the field. A highlighted blank cell marks the caret in an empty field or at the end of the text.

Deletion preserves complete grapheme clusters. Ctrl+U clears input, Enter accepts and Ctrl+G cancels. Terminal Esc also cancels. In the Client, the host handles Esc. Refresh accepts a number or `event`.

Text/search allow 256 Unicode code points and paths 4096. The padding/refresh numeric buffers allow 32; other fields also enforce their own value rules. Oversized or control-containing insertions are rejected with a message, leaving the original value intact. Field input consumes ordinary characters instead of executing letter shortcuts.

In the terminal editor, focus the field before pasting. Terminal bracketed paste and recognizable Client multi-character text are handled as text. Claude's Client key events have no paste-origin flag for text the host delivers one character at a time. [Unicode and terminal widths](COMPOSITION.md#unicode-text-and-terminal-widths)

In the Client, type the path after focusing its field. On Linux Claude Code 2.1.332 and 2.1.334, bracketed paste can appear in the Claude prompt while the path field is active. Clear any text that arrived in the prompt, then click the editor body to continue. To paste a path, use `claude-statusline configure` and open the corresponding field in the terminal editor.

<a id="find-items-and-inspect-requirements"></a>

## Find items and inspect requirements

In Main, Subagents or the component catalog, press the current Search key (default `/`) to edit a query. Results update as you type. In the terminal editor, typing an unbound character in the list filters it directly. Use the search field for bound characters and pasted text.

- Press ↑/↓ or Page Up/Down to return to the list and move through the results with the same keypress.
- Press Tab or Enter to finish search and return to the list with the query and selected row retained. While the search field has focus, Space enters a space. Back in the list, use the current toggle key on a configured instance. In the catalog, Enter or Space adds an unconfigured type, toggles its sole instance, or opens **Component instances** for a type with several instances.
- When a result is selected, the current Ctrl combination for item details (default Ctrl+E) opens its format form directly from search. In the catalog it opens the type’s read-only **Sources and requirements**. A printable binding for item details enters query text while you edit. Use that shortcut from the list.
- Press Ctrl+U to clear the query. While editing, Ctrl+G restores the previous query and selection. Esc also cancels editing in the terminal editor.

If the configured list has no matches while the search field has focus, press Tab, then the catalog key shown on screen (Ctrl+A in the terminal or A in the Client by default). The catalog inherits the query and category. Its filter changes apply only in the catalog. Use the Category key (default Ctrl+F) to open the category picker. Use the arrows to select a row, PgUp / PgDn to turn pages and Enter to accept. **All categories** clears the category. In the configured list, Ctrl+G clears both filters and restores ordering. [Component catalog and instance controls](COMPOSITION.md#use-either-editor)

Search matches IDs, names and descriptions in all twelve languages, custom labels and categories in any interface language. Exact matches rank before prefixes, English initials (for example `mwe`), substrings and ordered subsequences. Equal ranks preserve the existing order. Highlighting identifies the match, including an alternate-language snippet when needed.

In the format form, select **Sources and requirements** and press Enter. The first screen identifies the component type and its scope. When you open it from a configured instance, it also identifies that instance by its draft name, same-type position and enabled state. From the catalog, check how many instances of that type are configured in the draft. Start with **Data source and scope** and **When it appears**. Scroll for missing-value reasons, source field names, verified version requirements and setup or diagnostic commands.

For a Thinking component in the main list, the source heading reads **Main type · Thinking**.

Scroll with the arrow keys or Page Up/Down. Home and End jump to the beginning and end. Scroll to read a long name or the labeled type and instance IDs in full. Ctrl+G returns to the format form or catalog and preserves the selection and draft. Esc also returns in the terminal editor. To keep existing draft changes, return to the editor and use the active Save key there.

<a id="formats-and-layouts"></a>

## Formats and layouts

On Main or Subagents, select a component and press **Ctrl+E** to open its format. On **Label preset** or **Icon preset**, press **←/→** or **Enter** to cycle the built-in styles or inherit the global setting. On **Custom label** or **Custom icon**, press **Enter** to edit and again to accept. Enter `inherit` to clear the override, or clear the text and confirm to hide the label or icon. Fixed text takes priority over the style.

For components with candidates, open **Choose icon** with Enter. Use Up/Down to preview choices such as `🤖`, `🧠` and `✦` for **Model and effort**. Enter puts the selected glyph, inheritance or hidden state into the draft. Choose **Enter a custom icon** to type your own. Ctrl+G returns to item details without applying the highlighted choice. The terminal editor also supports Esc. Use the editor's Save key to write the draft. [Icon styles and overrides](APPEARANCE.md#component-icons)

Use **Ctrl+G** to return. **Enter** also opens or accepts integer input for fields such as maximum width. Enter `none` to clear an optional width or limit. When a name or value is clipped, follow the details key on that page to read it in full. Check the instance position and enabled state when similar names share a prefix.

Use **Layout** to choose automatic or explicit layout and set **New row before** on configured main instances, including disabled ones. Reordering keeps the break before its instance or whole group. Adding a break in automatic layout opens a review of the switch to explicit layout. Switching explicit multi-row layout to automatic opens a review of the row assignments and affected alignment. The draft changes when you accept the review. Higher priorities are retained first (default 50), and maximum width counts terminal columns. Narrow explicit layouts fit the available content into the configured rows, while automatic layout can add continuation lines. [Components, groups and row boundaries](COMPOSITION.md#explicit-row-boundaries)

<a id="presets-import-review-and-export"></a>

## Presets, import review and export

In Settings, choose **Built-in presets · Quick setup** or press the default shortcut **Ctrl+P**. Highlight a scheme to preview it and press Enter to review. The [scheme guide](SCHEMES.md#editor-quick-setup) explains how to compare with your draft, adjust the appearance, save to the editing target or keep a named copy.

Open **Appearance** on a Powerline scheme to preview solid arrows or adjust block colors. See [Powerline options in Quick setup](SCHEMES.md#quick-setup-powerline).

Import identifies the file and compares it with the **current unsaved draft**. Check the full or selective mode and the selected settings before accepting. In the field selection list, Space toggles a field and Enter returns to the review. On the review page, Enter expands differences and Tab switches the candidate sample between Main and Subagents. Check the instance label and ID for individual item changes. **A accepts the reviewed candidate into the draft.** Return to the editor and use its Save key to write the display. Ctrl+G or Q cancels the Client review. Esc or Ctrl+G cancels the terminal review.

Invalid input or cancellation retains the previous draft. Acceptance uses the already-read candidate even if the source file changes, and retains the original save revision. Complete import replaces the complete draft. Selective import starts with nothing selected and supports explicit global options, the complete main section and/or the complete subagent section; unselected settings and their local bindings remain unchanged. [Selection and target rules](PROFILES.md#selective-import).

Export writes the current draft, including unsaved edits, to a new portable file. It has its own destination field. Relative paths use the host or terminal working directory, and `~` expands to the home directory. If writing fails, the form keeps the destination and shows the error for that path. Choose a new path when the file exists, or use the CLI's explicit `--overwrite` option. Portable files exclude interface language, collector switches and independent Claude preferences. [CLI import/export and installation ownership](USER_GUIDE.md#presets-and-portable-configuration).

<a id="sample-preview-and-colors"></a>

## Sample preview and colors

Preview uses the production renderer with fixed observations. The header labels the sample, its settings, scope, scenario, effective column width and applied padding. In a view of both scopes, the padding label refers to the main row. Subagent rows use zero host padding. The comparison view identifies a saved snapshot when it is selected. Ctrl+V changes scenario, Ctrl+W changes width and **Next preview row** (default Ctrl+N) shows further rows. Each scope keeps its position. These session controls are also in Settings. Use [input diagnosis](DIAGNOSTICS.md#diagnose-a-file-from-either-editor) to check supplied fields.

Select a configured component, press Ctrl+E and open **Configuration and sample explanation**. For a disabled second Thinking component, the instance heading reads **Draft instance #2 · off**. The selected draft instance, scope and enabled state stay visible while the sample loads and if it fails. **Reference examples** show typical output for the component type. The **Whole draft sample** below renders the current scope, where other instances of the same type may appear.

Read the draft state and the current sample's scenario and column width to see why the selected instance appears, is hidden, or is shortened. Agent sample rows report their outcomes individually. **Local setup** shows what the editor can establish from the installation, host version and collector settings. The explanation is read-only. For actual captured input, use [input diagnosis](DIAGNOSTICS.md).

The color picker shows the candidate and its current apply key. Applying it returns to the form with the color in the display draft. Use the displayed Save key from the form or editor to write it. If a target choice is pending, the same key opens the target chooser. The theme chooser shows the current color setting, including when display colors are off.

<a id="terminal-colors"></a>

### Terminal colors

The editor uses the terminal's default text and background colors, and titles use bold ANSI cyan. Selection highlights cover the visible option content, including a clipped label's ellipsis. Unused cells at the end of the row keep the ordinary background. In an active text field the caret has its own highlight, including on an empty field or at the end of a value. Task results and subagent failure counts use bold text. Preview uses the terminal background and selected Palette. Compare `ansi` in Settings if `default` looks faint. Palette changes preview immediately and affect actual output after Save. [Color capability, NO_COLOR and fallback behavior](APPEARANCE.md#terminal-color-capability)

<a id="client-preview-background"></a>

### Client preview background

Client controls follow Claude's applied theme. In **Settings → Sample preview**, **Preview background (UI only)** selects `light` (`#ffffff`) or `dark` (`#17191e`). Client remembers the choice immediately and uses dark by default. A failed preference write restores the previous choice. This preference is outside the display draft, portable files and Palette. The pane cannot query the terminal's exact RGB background. Compare `default` and `ansi` when needed. [Display appearance](APPEARANCE.md)

<a id="save-cancel-and-recover"></a>

## Save, cancel and recover

| Operation | Terminal editor | Client |
| --- | --- | --- |
| Save display to the selected target | Ctrl+S saves and exits outside input editing. | S saves and continues on the current field if it is still available. F saves successfully before closing. If Claude preferences have pending changes, the panel remains for a separate Apply. |
| Close and discard pending edits | Top-level Esc opens confirmation when modified. | Q, Close or a close request forwarded by the host opens confirmation when there are pending edits. |
| Unknown save outcome | Ctrl+K checks the submitted snapshot | K checks the submitted snapshot |

Review the edits listed in the Client's close confirmation. It identifies the statusline draft, Claude preferences, staged shortcuts, unsubmitted source fields and unapplied color candidates. Choose **Keep editing** to return to your selection or **Discard and close** to leave. When the pane has keyboard focus, it shows `C` and `D` and starts on **Keep editing**. If you see **Click editor to keep editing** after returning, click the editor body to restore keyboard input. Enlarge the body if prompted to review all pending changes. The host can remove the pane when it unloads the extension.

If the external editor closes before it can confirm a save, reopen the same user default, named scheme or project and check the saved values before retrying. Closing the editor cannot establish whether an earlier save completed. Ctrl+K checks the submitted target only while the editor is still open.

Enter inside a field and A in import review accept edits into the draft. The active Save key writes the selected target after checking its revision and installation ownership. Actual changes are backed up and committed atomically. UI language changes, shortcut preferences, source operations and Claude Apply have their own save actions and persist independently of display undo.

Settings groups padding, refresh interval and the built-in Vim indicator under **All schemes · settings.json**. Saving these fields affects all schemes in the selected Claude configuration directory. Display changes save to the selected scheme or user default. To check the current project's saved display and your editing target together, open **Configuration target** in the schemes list. The interface language saves immediately, and shortcuts use their panel's save action. [Choose an editing target](PROFILES.md#choose-an-editing-target)

If another writer changes your target, a stale save is refused and the draft is kept. Compare the current file with the draft before adopting a reviewed revision. After adoption, use the displayed key to retry any pending save. A changed project binding prompts you to choose where to continue editing. [Concurrent edits and recovery](DRAFT_HISTORY.md#concurrent-edits-and-unknown-saves) · [Project target choices](PROFILES.md#choose-an-editing-target)

If a backup restore affects a draft you chose to keep, review the differences in **Changes and history** before saving again. Completing a storage action is separate from display Save and undo. If storage confirmation has an uncertain outcome, use **Check stored state** in the storage page. See [restore and cleanup controls](PACKAGE_MANAGEMENT.md#backups-and-storage).

While a save is pending or unknown, display/history mutations and ordinary closure are blocked, including already-open source and profile managers. Saved-state checks read the submitted target. A definitive result unlocks editing, and a conflict retains the draft. Read-only source inspection remains available. In the Client's history, diagnosis or source pages, follow the Ctrl+G prompts back to the editor, then press K to check. In the terminal editor, press Ctrl+K directly. If Client drawing fails, use Retry to redraw the draft held by the host. In compact Client panes, check the target and pending status before acting. [Troubleshooting](USER_GUIDE.md#troubleshooting).

<a id="claude-preferences-apply-separately"></a>

## Claude preferences apply separately

In Client Settings, press H to expand **Claude preferences** below the regular settings. Press H again to collapse those rows and return to the field selected before expanding them. Appearance, time/title and behavior rows use the types/options the current host actually supplies. Model, effort, thinking and fast mode are independent of their statusline display switches. Unavailable rows show the applicable official entry such as `/config`, `/model`, `/effort` or `/fast`.

Edit the supplied values, then use Apply (default A). Each row shows its current value, pending value and result. Use Save or Finish for the tool configuration and Apply for Claude preferences. You can save the tool configuration first and return to the preference.

When a Claude preference changes elsewhere, select that row and use the displayed reload key (default R). Enter initially keeps the pending value. To reread the preference, select **Discard this value and reload** and press Enter. Ctrl+G returns to editing. The tool draft, its history and other pending preferences stay available. Display reload is available from tool settings and the Changes and history page. To edit Claude preferences outside the Client, use the relevant Claude command.

## Related guides

- [Draft history and reuse](DRAFT_HISTORY.md)
- [Profiles and project bindings](PROFILES.md)
- [Input diagnosis](DIAGNOSTICS.md)
