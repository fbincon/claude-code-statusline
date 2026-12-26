# Components and layout

**English** | [简体中文](COMPOSITION.zh-CN.md)

See [configuration editors](EDITORS.md) for full keyboard controls, preview and save operations. After installation, build or adjust the layout in either editor and save the display draft.

Shared undo/redo, current-file comparison, reviewed alignment repairs and selected style/whole-group reuse are described in [draft history and reuse](DRAFT_HISTORY.md).

A component type describes a value, such as a model or token count. An instance
places that component in your statusline. Add the same type more than once to
show different labels, formats, colors, conditions or widths. Each copy keeps its
own settings and identity when you save, reopen or export it.

Choose the **Left and right** or **Repeated metrics** preset to try a different
layout. A preset replaces the display draft in an editor and takes effect when
you save.

## Contents

- [Use either editor](#use-either-editor)
- [Keep explicit row boundaries](#explicit-row-boundaries)
- [Unicode text and terminal widths](#unicode-text-and-terminal-widths)
- [Static text and flexible space](#static-text-and-flexible-space)
- [Component groups](#component-groups)
- [Align corresponding columns across main rows](#align-corresponding-columns-across-main-rows)
- [Adaptive indicators and continuous backgrounds](#adaptive-indicators-and-continuous-backgrounds)
- [CLI](#cli)
- [Migration, transfer and recovery](#migration-transfer-and-recovery)

## Use either editor

Open `/statusline-configure-native` inside Claude Code, or run
`claude-statusline configure` in a terminal. Main and Subagents list the instances
you have configured, including disabled ones. A suffix such as `(2)` distinguishes
instances of the same type; it follows their current order.

| Action in the configured list | Native / external |
| --- | --- |
| Open the component catalog | A or Ctrl+A in Client, Ctrl+A in the terminal |
| Copy the selected instance | D / Ctrl+D |
| Remove the selected instance from the draft | X / Ctrl+X |
| Enable or disable the selected instance | Enter / Space |
| Edit the selected instance | Ctrl+E |
| Reorder the selected component or its group | Left / Right |
| Search / choose category | `/` / Ctrl+F |
| Clear the list's search and category | Ctrl+G |

In **Configured components**, a category shows its count of configured instances, including disabled ones, and its count of types still to configure. Clear the search and category before reordering. Use the Up and Down arrows to move directly from the search field to a matching component. [Search and inspect components](EDITORS.md#find-items-and-inspect-requirements)

The **Component catalog** opens with the list's category and search. Each row represents one component type in the current scope. `[x]` marks a type with at least one enabled instance, `[–]` marks a type with only disabled instances, and `[ ]` marks an unconfigured type. When a type has multiple instances, `(1/2)` means one of two instances is enabled. The summary counts enabled types among the catalog matches across all pages.

- Press Enter or Space on an unconfigured type to add an enabled instance. When the type has one instance, the same keys enable or disable it in place. For example, you can add an instance and press again to disable it. The instance stays in the draft and the catalog row shows `[–]`.
- When the type has several instances, Enter or Space opens **Component instances**. The list shows each instance's label, order and enabled state and opens with no selection. Use the arrow keys to select an instance, then press Enter or Space to enable or disable it. Selection stays on that instance so you can switch it back or move to another one.
- You can keep editing and adding in the catalog. New instances go after the previously selected instance or its group, in the order you add them. Each accepted change goes into the draft and updates the preview. To make another instance of an existing type, use D (Native) or Ctrl+D (external) in the configured list.
- In the catalog's type list, use the active item details key (default Ctrl+E) to read the type's **Sources and requirements**. Press Ctrl+G to return from that page. In the instance and catalog lists, press Ctrl+G or the displayed Back key to go back one level. The terminal uses Esc and Native defaults to Q. The configured list restores its original filters and selects the last changed instance if it matches them. Otherwise, it restores the previous selection if visible, or selects the first match.
- Use Undo or Redo directly from the catalog's type or instance list. The defaults are Ctrl+/ for Undo in Client, Ctrl+Z for Undo in the terminal, and Ctrl+R for Redo in both. Use the key shown in the catalog if a binding differs. The same draft history spans both lists and the rest of the editor. [Draft history](DRAFT_HISTORY.md#history-and-change-review)

For example, add two unconfigured types and undo the second addition. The second type returns to `[ ]`. If you then add a different type, its instance goes after the first addition. Undoing a toggle updates the catalog marker, instance count and draft preview in place. When the type has fewer than two instances after the edit, the instance list returns to that type in the catalog.

Copying retains all options and creates a new identity. Disabling keeps the row
position. See [explicit row boundaries](#explicit-row-boundaries) for the effects of moving and removing components.
An invalidated alignment can open the [structural review](DRAFT_HISTORY.md#structural-edits-and-alignment) before the draft changes.
All these operations edit the draft. Native S / F or external Ctrl+S saves; the
existing close/cancel controls discard unsaved edits. Claude host preferences
still have their own Apply action. Resize, language changes and save conflicts
preserve the draft.

Native uses letter keys A/D/X because the host can intercept control chords such as Ctrl+D. Letters enter text while the search field or another text field has focus.

`status-elapsed`, `status` and `elapsed` can all be enabled in the same subagent template.
Each renders in its configured position within the available width.

<a id="explicit-row-boundaries"></a>

## Keep explicit row boundaries

In **Layout**, **New row before** places a break at the selected instance. Reordering in either editor or through the CLI keeps that break attached to the instance. If an entire group starts the row, the break stays at the front of the group, even when the order of its members changes. Use the instance ID to distinguish copies of the same type in CLI commands.

For example, suppose the main statusline is `Model X │ Git Tokens`, with a break before Git. Moving `X` after Git produces `Model │ Git X Tokens`. Moving it back before Git puts it at the end of the preceding row. Moving Git itself carries its break. If Git becomes the first component in the layout, there is no preceding row to display. Undo in either editor can restore the original break.

Disabling or conditionally hiding an instance preserves its position. During bulk ordering, disabled standalone items and entirely disabled groups keep their places. Disabled members of an active group move with the group. If you remove the first instance, the break moves to the next instance on that row. Removing the last instance removes the empty row.

The rule also applies to `config order`, `config group main move`, and main selections reordered by `config set-items` or `config apply --items`. Scripts that depended on old row lengths can specify the desired rows with `config layout --by-instance explicit`. Use **Layout** for deliberate changes to row breaks in the editors. A preset or import that includes a layout applies the provided rows. [CLI syntax](reference/cli.md#explicit-layout-command)

<a id="unicode-text-and-terminal-widths"></a>

## Unicode text and terminal widths

Wrapping, truncation and editor previews keep extended grapheme clusters together, including combining accents and joined emoji. Ambiguous characters use one column; ordinary CJK and emoji clusters use two. The layout policy is fixed across supported runtimes and editors. Actual glyph appearance still depends on your terminal and fonts.

Truncation ends at a complete grapheme boundary and appends `…`; saved labels, icons and paths remain intact. Backspace removes a complete text cluster. Palette changes belong to the display draft; the native light/dark preview background remains an independent UI preference.

## Static text and flexible space

`text` displays up to 256 Unicode code points of literal text. It supports labels,
icons, foreground/background colors, priority and maximum width. Line breaks,
terminal escapes and other control characters are rejected. Text such as
`${model}` stays literal; it is neither expanded nor translated.

`spacer` fills the remaining fitted cells. A spacer between two groups separates
left and right content; a leading spacer right-aligns content, and a trailing
spacer left-aligns it. Spacers have no colors, metric conditions or width options.

- Main auto layout supports text and retains automatic wrapping. Switch Layout
  to explicit rows before adding a spacer.
- Each explicit main row and the single-row subagent template accepts at most
  one spacer, including disabled spacers. Remove spacers before returning main
  layout to auto.
- Each instance belongs to one position. Copy an instance to show it elsewhere.
  Row boundaries retain disabled instances, which return to that position when
  re-enabled. New instances grow the insertion row.
- Under width pressure, flexible whitespace collapses first. Content then follows
  priority, maximum width and whole-grapheme clipping. Alignment never creates
  continuation rows or reorders Agents.
- Hidden content, empty text and spacer-only rows emit no blank statusline rows.
  Nonempty text can render independently. Powerline boundaries are recomputed
  after fitting; flexible gaps use the terminal default background.

Subagent templates repeat independently for each Agent. Their component instance
IDs are separate from the Agent IDs in the host protocol. Both scopes share raw
observations for repeated components and format each instance separately, so
copying a component does not duplicate transcript scans, Git calls or usage totals.

## Component groups

Open **Component groups** in Settings or press **Ctrl+B** in either editor. On the Scope row, Enter or Left/Right switches between the main line and the subagent template. **Create group** becomes available when the scope has consecutive eligible members and a primary metric. If it is unavailable, use the indicated component list to add or arrange members. In the form, set the first and last members and the primary metric. Enter on **Apply to draft** accepts the group edit. Return to the main editor and use the display Save to keep it. Cancel the form to retain the previous draft.

Groups contain at least two consecutive ungrouped instances in one scope, excluding flexible spaces. In an explicit main layout, all members share one row. At least one eligible member is a metric that can be primary. In group actions, open the members view to see their complete names before editing or removing a group. Decorations follow the primary's final visibility by default, including layout omission. Other metrics retain their own conditions. If linked visibility is turned off, decoration remains independent. Auto layout keeps the group on one row and trims decoration/secondary metrics before its primary. A group's omission priority is its primary's priority.

In the Main and Subagents lists, Left and Right swap the selected component with its neighbor in the component order. Selecting any group member moves the whole group. A neighboring group also moves as a whole, preserving its member order. In an explicit layout, moving `A` right in `X A │ [B C] D` gives `X │ [B C] A D`. The break stays with `[B C]`. [Explicit row boundaries](#explicit-row-boundaries)

With classic and compact separators, a group uses spaces between its members. Adjacent visible standalone items follow the semantic separator rules on both the main statusline and subagent rows, including in aligned main rows. Sharing Powerline creates one block with the primary's background. Members retain their foreground and threshold colors, and their saved backgrounds are used again when sharing is disabled. [Separators and semantic groups](reference/cli.md#separators-and-semantic-groups)

Group actions edit, move the whole group, copy with new IDs and ungroup. Deleting the primary dissolves the group and retains surviving instances. Affected alignments require structural review. Copying an individual member inserts a standalone copy after its group. Operations without a valid candidate retain the draft.

```bash
claude-statusline config group main list --json
claude-statusline config group main create cost-block --members LABEL_ID,COST_ID --primary COST_ID --powerline on
claude-statusline config group main set cost-block linked on
claude-statusline config group main copy cost-block
claude-statusline config group main move cost-block --before OTHER_ID
claude-statusline config group main ungroup cost-block
```

Replace uppercase placeholders with IDs from `config instance main list`. `subagent` uses the same operations. `set` supports `primary`, comma-separated `members`, `linked on|off`, and `powerline on|off`. Profile saves/copies and portable export preserve groups; no source access or automatic refresh is granted. [Implementation and acceptance](development/history/deliveries/m4-m7-delivery.md).

## Align corresponding columns across main rows

Open **Layout → Align explicit main rows**. To create a relationship, first
set explicit layout and add at least two main rows with eligible units on the
same side. Select one component or whole group per participating row for each
column. Use Left/Right to choose, **Add column** for another column and
**Apply to draft** to accept the relationship. The usual Save persists it.
Select an existing relationship to see its rows and members before editing or
removing it. Open the details to read full names and IDs.

Each column requires at least two distinct explicit main rows. A row contributes
at most one unit to a column, and columns follow the same physical order in each
row. A grouped member must be selected as its whole group. Units cannot be reused
by another column. A relationship owns the participating left or right side of a
row; overlapping relationships on that same side are rejected. Auto-wrapped rows,
subagent templates and relationships across scopes are excluded.

Widths are measured after visibility and per-component maximum-width rules.
Each column uses the widest visible member. Hidden members retain that column's
slot when other visible rows need it; a wholly hidden column collapses and an
empty row emits no output. Both sides of a spacer are measured independently;
the spacer receives remaining width and right-side columns retain their right
anchor. Powerline units retain complete blocks and caps, with default-background
spacing between them. No isolated separator or cap represents a hidden member.

If the added alignment spaces would make any participating row too wide, its
related rows render without those spaces for that frame, using the existing
priority, decoration and whole-grapheme fitting rules. A disabled structural
spacer also causes this fallback. Explain/diagnose reports `alignment_collapsed`;
wide frames report `alignment_active`. Relationships sharing a physical row
share its width budget and fall back together.

```sh
claude-statusline config alignment list
claude-statusline config alignment set summary --columns 'instance:ROW1_MODEL,instance:ROW2_MODEL;group:ROW1_USAGE,group:ROW2_USAGE'
claude-statusline config alignment remove summary
```

Replace the uppercase IDs with your configured units. Commas join members of one
column; semicolons separate columns. Ordinary instance/group copies do not join
existing relationships. Complete scheme copies and main-section transfers retain
all referenced units together.

Deletion, movement, ungrouping or row/mode changes can invalidate relationships. The editor can show a complete valid candidate and affected relationship IDs in structural review: **A** accepts the action and repairs as one undoable edit; **Q** or Escape cancels without changing the draft. An intervening draft change invalidates the proposal. CLI commands refuse unapproved repairs; review and explicitly accept them:

<!-- docs-example: alignment-review -->
```text
claude-statusline config instance main remove INSTANCE_ID --dry-run
claude-statusline config instance main remove INSTANCE_ID --expected-revision TARGET_REV --accept-alignments ALIGNMENT_IDS
```

Replace `INSTANCE_ID` with the selected instance; use the returned `expected_revision` and exact comma-separated repair IDs for the other placeholders. `config group` and `config layout` support the same review flags. An invalid candidate, changed revision or mismatched repair list is refused without changing the saved configuration. You can instead edit/remove the relationship yourself. [Structural review details](DRAFT_HISTORY.md#structural-edits-and-alignment).

The default layout does not enable alignment. Some complete schemes, such as
`quota-cost`, include explicit alignment relationships; review the candidate
before applying it.

## Adaptive indicators and continuous backgrounds

Adaptive indicators take part in width fitting while retaining custom labels, icons and percentage meaning; automatic layout retains normal wrapping. Continuous backgrounds apply only to colored Powerline output. Spacers and explicit backgrounds break gradient runs, while alignment padding stays uncolored. See [appearance controls](APPEARANCE.md#adaptive-indicators) and [continuous row backgrounds](APPEARANCE.md#continuous-row-backgrounds) for the complete options and paint rules.

Choose a layout example from the [complete schemes](SCHEMES.md) and review its candidate. Schemes grant no source permissions. The current rules are above and in [appearance controls](APPEARANCE.md#adaptive-indicators); the original v3.14.0 scenarios and compatibility evidence remain in the [historical implementation and scenarios record](development/history/deliveries/adaptive-row-scenarios.md).

## CLI

Commands use the same validated configuration transaction as the editors.
`main` and `subagent` select a scope; instance IDs are opaque and are shown by
`list --json`. Type names and IDs are never translated.

```sh
claude-statusline config preset left-right
claude-statusline config instance main list --json
claude-statusline config instance main copy context-remaining
```

A real `config preset` write requires this tool to own the installed status line. See [configuration operation requirements](reference/cli.md#targets-prerequisites-and-effects).

The copy command prints the new ID after the save result. Use that ID in these
commands, replacing `INSTANCE_ID` with the value from your configuration:

```sh
claude-statusline config instance main set INSTANCE_ID label Context
claude-statusline config instance main set INSTANCE_ID max-width 24
claude-statusline config instance main disable INSTANCE_ID
claude-statusline config instance main enable INSTANCE_ID
claude-statusline config instance main move INSTANCE_ID --after git
claude-statusline config instance main remove INSTANCE_ID
claude-statusline config instance main add text --text 'Project ◆'
```

`add TYPE_ID [--after INSTANCE_ID] [--text TEXT]` appends when no anchor is given.
`copy INSTANCE_ID` inserts immediately after its source; when the source belongs
to a group, the copy is inserted after the whole group. `move` requires exactly
one `--before` or `--after` anchor. `set` accepts existing item options, including
`number-format` for supported numeric components such as `tokens` and
`context-window-size`, and `text` for literal-text components. Use the
corresponding `subagent` scope for its single-row template.

To specify main rows by instance identity, use
`config layout --by-instance explicit ROW...`, with comma-separated IDs in each
row argument. Include all configured instances, including disabled ones, exactly
once in instance order. Layout can also be edited interactively. For example,
immediately after applying the unmodified left/right preset:

```sh
claude-statusline config layout --by-instance explicit model-with-effort,git,spacer,context-remaining
```

Legacy type commands remain useful for uniquely matched metrics. They reject
ambiguous matches. Bulk type-based selection/order/layout commands reject
compositions with repeated types, text or spacers; use instance commands or an
editor to preserve the complete composition. Type catalog JSON adds
`instance_ids`, `enabled_instance_ids` and `instance_only`; `position` is null
when there is no unique enabled placement.

Unique type-based enable/disable commands preserve existing positions in explicit rows or compositions. A simple automatic type selection retains the historical append order when enabling a disabled metric. Instance enable/disable always preserves placement.

## Migration, transfer and recovery

The display configuration stores ordered instances, groups, optional explicit-row
alignment, adaptive presentation and per-instance icon choices. Both editors require
matching TypeScript and bundled Native resources. Portable and Profile envelopes and UI preferences evolve independently from the runtime observation protocol. [Protocol and schema versions](reference/cli.md#protocol-and-schema-versions)

Supported older display schemas normalize in memory. The canonical type ID within
each scope provides a deterministic migration identity. Enabled order, explicit
rows, languages and disabled-type overrides are retained. Reading, previewing and
import review leave the saved file intact. Writes use the existing backup and
atomic transaction to persist the format required by the display.

Exports retain IDs, options and row references. Import review distinguishes added,
removed, enabled, disabled, reordered and edited instances. Accepting an import
only replaces the draft; saving still checks the original revision. If another
editor changed the configuration, reconcile or reload before saving.

Before a downgrade, save compatible display and Profile files or restore an
applicable backup with `recover --restore-config BACKUP_ID`. Keep an export of
current choices if you intend to upgrade again. Older formats from before
component instances cannot represent repeated instances or flexible layouts.
See [version compatibility](USER_GUIDE.md#version-compatibility).

## Related guides

- [Appearance](APPEARANCE.md)
- [Built-in display schemes](SCHEMES.md)
- [Draft history and reuse](DRAFT_HISTORY.md)
