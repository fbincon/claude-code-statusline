<a id="complete-display-schemes"></a>

# Built-in display schemes

**English** | [简体中文](SCHEMES.zh-CN.md)

Use Quick setup in either editor to browse the built-in schemes by purpose and see each one with the same sample data. Review the candidate before placing it in your draft, saving it to the editing target or keeping it as a separate named copy.

## Schemes, presets and profiles

| Concept | Purpose and relationship |
| --- | --- |
| Built-in complete scheme | One of eight starting points that set layout and global appearance, expanding into editable display configuration |
| Original preset | One of six compatible starting points that preserve the current global theme and separator |
| Named profile | Your saved, named display configuration; it can start from either kind and then be shared or bound to projects |
| User default | An independently saved display snapshot used when no project binding matches; later profile edits do not automatically update it |
| Project binding | A user-side association from a project root to a profile, rather than another display copy or a source permission grant |

The editor header identifies the target for Save. See [editing targets, default activation and project resolution](PROFILES.md#choose-an-editing-target).

<a id="editor-quick-setup"></a>

## Quick setup in either editor

In `/statusline-configure-native` or `claude-statusline configure`, open Settings and choose **Built-in presets · Quick setup**. The default shortcut is **Ctrl+P**. Use Up/Down to browse schemes and Left/Right to jump between groups. The highlighted scheme loads a read-only sample. Tab switches between main and subagent rows, and PgUp/PgDn scrolls the details. Use the displayed shortcuts for sample scenario, width and row navigation (Ctrl+V, Ctrl+W and Ctrl+N by default).

While browsing, use the keys shown in the footer. By default, **C** compares the candidate with the draft you brought in. Press it again or press Enter to return to the candidate. **A** opens **Appearance**. Use Left/Right to adjust the theme, colors, palette, separator or icon style. Choose **Back to presets** when you finish. Manual adjustments follow you as you switch schemes during this visit. **Reset appearance** clears those adjustments and restores each scheme's opening values. A theme change also updates an enabled built-in Powerline row gradient. [Component icons](APPEARANCE.md#component-icons) · [Continuous row backgrounds](APPEARANCE.md#continuous-row-backgrounds)

Press Enter on the candidate to **Review changes**. The review identifies the display target, any prior unsaved edits and settings that the candidate replaces. With Save selected, scroll the details to see affected projects and any pending changes to shared host settings that Save will also apply.

On the review page, choose an action.

- **Stage for editing** places the candidate in the display draft. A changed draft can be undone. The result shows whether Save is still needed and which key to press.
- **Save and continue** in the in-session editor or **Save and exit** in the terminal editor checks the revision and saves to the target shown above. If the previous target is unavailable, **Stage for editing** → **Choose save target** keeps the candidate in the draft while you choose. Cancelling the chooser leaves the draft unsaved. Undo restores your earlier edits.
- **Save as a named scheme** saves a new copy and keeps the original target and draft. The result identifies the copy and any edits you still have to save. Reusing a name requires confirming the replacement and reviewing the affected projects. If you overwrite the profile you are editing, a clean draft follows the newly saved profile. Different unsaved edits stay in the draft.

Backspace returns to browsing from the appearance or review page. Ctrl+G cancels and keeps the draft from before Quick setup. Esc also cancels in the external editor. Use the separate [first-use setup](SETUP.md) wizard to review and apply Claude integration.

<a id="quick-setup-powerline"></a>

### Preview solid Powerline arrows

Highlight **Ocean (two rows)** and open **Appearance**. Try the combination or adjust the glyph and colors separately. Tab switches the sample between main and subagent rows.

- **Solid arrows + continuous colors**. With colors enabled and the Powerline arrow separator selected, press Enter on this action. It selects solid glyphs, rotates theme colors across visible blocks and turns off the candidate's continuous row background. The theme, block layout and component overrides remain in place, including per-component gradients.
- **Glyph and block colors**. Use Left/Right to switch between ASCII and Powerline glyphs or choose how block colors are assigned. Colors can follow the component's meaning, rotate across rows or restart on each row. Changing either field on its own preserves the current row background.

During the same visit, the combination carries over to other built-in Powerline schemes, and their row gradients stay off when you change the theme. Original presets retain any custom row gradient they inherit. Use **Reset appearance** to restore the highlighted scheme's own glyphs, colors and gradient.

Check the preview before you save, using a terminal font that supports Powerline glyphs. Reapplying a complete scheme in a new visit starts with its defaults, including ASCII in the built-in Powerline schemes. Restarting Claude Code uses the saved display. To reuse an adjusted scheme, choose **Save as a named scheme**. See [font setup and ASCII fallback](APPEARANCE.md#basic-powerline).

## Built-in schemes

The eight complete schemes below expand into editable instances, layouts and appearance settings. Layout counts describe configured rows, including any disabled items. The preview shows the rows produced by the available data and width.

| Group | Scheme | ID / shareable JSON | Main layout | What to look for |
| --- | --- | --- | --- | --- |
| Daily & narrow | **Daily compact** | [`daily-development`](../examples/schemes/daily-development.json) | 2 rows | Model, directory, Git, context and task time in a compact row. The second row's session cost starts off. |
| Daily & narrow | **Ocean (two rows)** | [`powerline-daily`](../examples/schemes/powerline-daily.json) | 2 rows | Project details above context, task time and observed cost. Ocean theme with a continuous Powerline background. |
| Daily & narrow | **Light (two rows)** | [`light-readable`](../examples/schemes/light-readable.json) | 2 rows | The same two-row layout with a light theme and a pale Powerline gradient. Use a light terminal background. |
| Daily & narrow | **Narrow adaptive** | [`narrow-terminal`](../examples/schemes/narrow-terminal.json) | Automatic | A short directory, adaptive context and task time. Subagent rows show state, name, context and elapsed time. |
| Agents | **Agent overview** | [`agent-focus`](../examples/schemes/agent-focus.json) | 2 rows | Task time, context and Git, plus observed run state, progress and agent count. Completed agents are hidden and failed agents remain visible. |
| Agents | **Agent workbench** | [`agent-workbench`](../examples/schemes/agent-workbench.json) | 2 rows | A linked activity group, Slate theme and up to six subagent rows. State, name, elapsed time and task take priority on narrow screens. |
| Quotas & cost | **Quota overview** | [`quota-watch`](../examples/schemes/quota-watch.json) | 3 rows | Five-hour and weekly windows, reset times and available cost or cache data. Missing or expired allowances are omitted. |
| Quotas & cost | **Quota and rates** | [`quota-cost`](../examples/schemes/quota-cost.json) | 4 rows | Quota and reset columns, context and spending, plus cost and rate. Ember theme with a continuous Powerline background. |

Built-in schemes retain output language, subagent enablement and the Git comparison base. Subagent row contents are rebuilt from the selected scheme. Live agent activity needs separately enabled collection. The scheme preview uses a fixed sample without granting access to sources or adjusting Claude preferences. Updates to the built-in definitions apply the next time you choose a scheme. Your saved copies retain their own display settings.

To use a scheme's items and colors with compact separators, adjust the separator before saving. This pauses the Powerline background and preserves ordinary foreground colors and eligible foreground gradients. The [usage demonstrations](SHOWCASE.md) also provide non-Powerline variants.

<a id="original-presets"></a>

### Original presets

These six presets use the current theme, separator, colors and directory style. They rebuild the selected components, layouts and individual item options. Use the preview to check how much information fits.

| Group | Preset | ID | Main layout | What to look for |
| --- | --- | --- | --- | --- |
| Keep theme | **Minimal four** | `minimal` | Automatic | Model, directory, context remaining and task time. |
| Keep theme | **Developer detail** | `developer` | 2 rows | Model, directory and Git on the first row, then context, cumulative usage, time and cost. |
| Keep theme | **Agent list** | `multi-agent` | 2 rows | Development and context in the main display. Up to six subagent rows with completed agents hidden. |
| Keep theme | **Session stats** | `monitoring` | 3 rows | Quotas and resets, cache details, session and API accounting. |
| Examples | **Left and right** | `left-right` | 1 row | Model and Git on the left, context on the right. Subagent rows put state and name on the left and elapsed time on the right. |
| Examples | **Number comparison** | `repeated-metrics` | 1 row | The same input token observation in full and compact formats. |

## CLI and sharing

```sh
claude-statusline config preset daily-development --dry-run
claude-statusline config preset daily-development
claude-statusline config set theme dark
claude-statusline config set separator-style compact
claude-statusline config enable session-cost
```

CLI preset application changes the user default and requires installed/owned Claude integration. Use `setup` to save before integration. In an editor, Save follows the displayed user/profile/project target.

Download a linked JSON file above, review it, then use single-profile import/export:

```sh
claude-statusline config profile import daily-development.json --dry-run
claude-statusline config profile import daily-development.json
claude-statusline config profile activate daily-development
claude-statusline config profile export daily-development my-scheme.json
```

The generated files use the single-profile format and the display schema required by their saved settings. They contain no project bindings, collection switches, host preferences or external-capability grants. Import saves a named Profile, and you can activate or bind it separately. Older captured scheme files retain their original formats and artifact identities. [Protocol and schema versions](reference/cli.md#protocol-and-schema-versions) · [Setup gallery](images/setup-appearance/README.md) · [Adaptive-scenario gallery](images/adaptive-row-scenarios/README.md)

## Related guides

- [Profiles and project bindings](PROFILES.md)
- [Appearance](APPEARANCE.md)
- [Configuration editors](EDITORS.md)
