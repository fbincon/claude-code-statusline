# Conditional visibility, icons, colors and Powerline

**English** | [简体中文](APPEARANCE.zh-CN.md)

See [configuration editors](EDITORS.md) for full keyboard controls, preview and save operations. These controls apply to the current display draft after installation and take effect when you save in either editor.

Shared undo/redo, current-file comparison, reviewed alignment repairs and selected style/whole-group reuse are described in [draft history and reuse](DRAFT_HISTORY.md).

## Configure appearance

Open **Settings → Appearance** to change the statusline theme or separator style. Open an item's form with Ctrl+E for colors and applicable visibility rules. Both editors preview the unsaved draft using fixed sample data. Save commits the changes. Cancel retains the saved configuration. These settings are independent of the Claude theme, interface language and native preview background. [Settings groups](EDITORS.md#settings-groups)

## Main session label

Open **Settings → Appearance** in either editor. **Scope labels** controls [when the label appears](DISPLAY_ITEMS.md#display-scopes). Select one of the fields below it and press Enter to edit the label in the current display draft. [Settings groups](EDITORS.md#settings-groups)

| Field | Behavior |
| --- | --- |
| Main session label text | Up to 64 Unicode code points. Clear the field and press Enter to use the text from the statusline language, such as `Main/Session` in English. |
| Main session label foreground | The label's text color. Select **Inherit** in the color picker to use the theme. |
| Main session label Powerline background | The label block's background in colored Powerline output. An explicit background takes precedence over the continuous row gradient. Select **Inherit** to follow the current Powerline appearance. |

Apply a color candidate to the display draft before saving. Use Ctrl+E from the component list to adjust individual items. The main session label takes its separators, padding and decorations from the global appearance. It occupies no slot in the Powerline color sequence. If the label cannot fit alongside the main content, the renderer leaves it out. An empty main statusline displays no label.

In the CLI, set an individual field to `inherit` to restore it. [Label options and examples](reference/cli.md#main-session-label-options)

## Component icons

Open **Settings → Formatting → Icons** to set a shared style for the main statusline and custom subagent rows. You can also try it in **Quick setup → Appearance**. Icon style is independent of theme, separators and Powerline boundary glyphs. [Quick setup](SCHEMES.md#editor-quick-setup)

| Style | What you see |
| --- | --- |
| `featured` | Featured icons on models, the working directory and Git. For example, `🤖 claude-opus high` and `📂 src`. First-time integration uses this style when it initializes the display. |
| `rich` | The first recommended glyph for every component that offers candidates. |
| `compact` | A one-column symbol for each eligible component, such as `✦` for model and effort or `↗` for Git. |
| `legacy`, `unicode`, `ascii`, `off` | The existing traditional, Unicode, ASCII and off styles. The built-in fallback uses `legacy`. |

Featured, Rich and Compact add automatic icons when the existing layout has room. A tight row can leave out a decorative icon so its text fits. Component labels, values, units and lifecycle indicators keep their meaning. For example, task timing and subagent state retain distinct running, completed and failed markers. The selected style stays saved as the terminal resizes.

In item details, **Icon preset** overrides the shared style for that instance. **Choose icon** offers three glyphs for each of 77 entries, counting the main line and subagent rows separately. A glyph you choose there or type in **Custom icon** is a fixed override, even when the inherited style is ASCII or off. Set the override to `inherit` to follow the style or clear the text to hide its icon. Static text still accepts a custom glyph. Flexible space has no icon control. The main task timer and the two subagent status fields use state-dependent symbols in the new styles. [Editor steps](EDITORS.md#formats-and-layouts)

The icon styles use Unicode characters without requiring an icon font. Glyph shape and emoji color come from your terminal and its fonts. An emoji usually takes two terminal cells before the following space. Try a different glyph or the ASCII style if you see missing glyphs. Clear fixed overrides on any instances you also want to follow that style. [CLI commands](reference/cli.md#component-icons)

## Ordinary separators

**Separator style** applies to the main statusline and custom subagent rows. The default `classic` uses a middle dot between adjacent items in the same semantic group and a vertical bar between groups or independent items. `compact` uses middle dots between top-level units. Both styles keep spaces inside an explicit component group.

Here is one English subagent sample rendered first in `classic` and then in `compact`.

```text
⏱ 1m 18s · Explore | sonnet-5/high | Context 58% left | searching auth flow
⏱ 1m 18s · Explore · sonnet-5/high · Context 58% left · searching auth flow
```

A saved `classic` setting also gives subagent rows vertical bars between groups after upgrading. The renderer reads the existing setting as stored. Choose `compact` to use middle dots between top-level units in both scopes. [Separators and semantic groups](reference/cli.md#separators-and-semantic-groups)

## Themes and item colors

Themes preserve item selection, order, formats, layout and collection preferences. Existing item overrides survive a theme change. The eight theme IDs are `classic` (existing appearance), `dark`, `light`, `terminal` (terminal ANSI slots), `ocean`, `ember`, `slate` and `blossom`. Ocean, ember and slate suit dark terminal backgrounds; blossom suits light backgrounds. Each supplies regular and Powerline roles. A theme does not change the terminal background or install fonts.

```text
claude-statusline config set theme light
claude-statusline config item main model foreground '#205727'
claude-statusline config item main model background 'ansi:254'
claude-statusline config item subagent name foreground default
claude-statusline config item main model foreground inherit
claude-statusline config item main model background inherit
```

Colors accept `inherit`, `default`, `ansi:N` (0–255), or six-digit `#RRGGBB`; quote hex values in shells. `inherit` uses the item's theme/semantic color. `default` explicitly restores the terminal foreground or background, including inside a Powerline block. JSON stores inheritance as `null`; other values are strings. RGB text is normalized to lowercase.

If threshold colors are enabled, warning/critical foregrounds override an explicit foreground while retaining its background. The existing `threshold-colors`, `warning-threshold` and `critical-threshold` settings control this behavior. Turning colors off removes both channels. `palette ansi` quantizes custom RGB/extended colors to basic ANSI slots; the terminal chooses the actual slot colors. The terminal editor adapts its preview to the reported terminal color capacity.

With colors enabled, main-line labels and icons follow the component's weight and foreground, including threshold colors. Source items (`external-value`, `github-pr`, `github-ci`) use the theme's palette and keep their bold weight with a foreground override or gradient.

<a id="terminal-color-capability"></a>

## Terminal color capability

Setup, standalone `configure` and the slash-launched TUI use one capability policy, selected once after opening the output terminal. `NO_COLOR` and monochrome `TERM` take priority; explicit `TERM`/`COLORTERM` choices remain authoritative. With no explicit choice, a Windows TTY whose VT output mode is verified uses 256-color sequences. Inherited `WT_SESSION`/`WT_PROFILE_ID` markers alone are insufficient. Unknown capability falls back to 16 colors; non-TTY output has no colors. Original console modes are restored on every exit. `doctor` reports the current output capability and its reason.

This describes the emitted palette, not a guarantee that every console displays 256 distinct colors. Native editor theme handling and production statusline RGB output are unchanged.

The terminal editor uses the terminal's default foreground and background. Page, panel and group headings use bold terminal ANSI cyan, shortcut keys are bold, and descriptions use regular text. Active tabs and the visible content of selected options reverse the default colors. Selection markers stay visible. This follows light and dark terminal profiles independently of Claude's applied theme. The complete group separator, including both line segments, shares the heading color and weight. Notices and inline keys remain bold. Monochrome output omits color escapes, and 8-color bright samples retain bold intensity.

Sample previews use the current terminal background and the selected `Palette`, shown in the preview title. Uncolored text, resets, empty rows and trailing spaces use terminal defaults. The renderer quantizes RGB samples to the available terminal palette; ANSI samples use the terminal's configured ANSI colors. If `Palette: default` looks faint on a light terminal, compare `Palette: ansi` in Settings; changes preview immediately and affect the actual status line after saving. Preview colors are preserved so the comparison reflects the terminal's real appearance. Unsupported default colors, monochrome terminals and unsupported sample colors fall back to default text.

## Conditional visibility

Item options do not enable an item. Use its checkbox or `config enable context-used` to select it for rendering.

The default `always` adds no filtering: an item still follows its existing missing-data behavior. Conditions use raw observations before formatting and layout, so rounded percentages, translated labels and compact numbers cannot change a decision. Hidden items leave no separators or empty rows.

| Rule | Supported items | Meaning |
| --- | --- | --- |
| `git-dirty` | Main `git`, `git-changes` | Hide confirmed zero staged, unstaged, conflict and untracked counts. The compound `git` also requires zero ahead/behind and no missing-upstream warning. Git errors remain visible. |
| `nonzero` | Main `active-agents`, `task-progress` | Hide only a complete, valid zero-agent or empty-list observation. A nonempty completed checklist stays visible. |
| `used-at-least` | Main `context-used`, `context-remaining`, `five-hour-limit`, `weekly-limit`, `spend-limit`; subagent `context-used`, `context-remaining` | Show when raw **used** percentage is at least `visibility-threshold` (integer 0–100, initially 70), regardless of whether the item displays used or remaining allowance. |

Unknown, stale, partial or unavailable observations retain their original presentation; they are never treated as zero. Expired limits retain their existing omission behavior. Conditions do not enable live collection or add collectors. Visibility thresholds are independent of warning/critical color thresholds.

Main context numbers, bars, visibility thresholds and warning colors follow the host's context percentages. Starting with Claude Code 2.1.336, the same **used** threshold can be crossed at a lower token count when automatic compaction uses a smaller window. Subagent context and quota thresholds use their own measurements. [Context percentages and full capacity](DISPLAY_ITEMS.md#context-percentages-and-capacity)

```text
claude-statusline config item main git visibility git-dirty
claude-statusline config item main active-agents visibility nonzero
claude-statusline config item main task-progress visibility nonzero
claude-statusline config item main context-used visibility-threshold 80
claude-statusline config item main context-used visibility used-at-least
claude-statusline config item subagent context-remaining visibility used-at-least
claude-statusline config item main git visibility always
```

## Graphical indicators

Eligible context and quota instances offer **Indicator presentation**, **Bar width** and **Bar characters** in item details in either editor. Numeric is the default. Bars use 4–20 cells (default 8); `auto` uses ASCII with ASCII icon formatting and Unicode otherwise. Choose `ascii` explicitly for terminals without block glyphs. Colors are optional.

```bash
claude-statusline config instance main set context-remaining presentation bar
claude-statusline config instance main set context-remaining bar-width 8
claude-statusline config instance main set context-remaining bar-style ascii
```

Use an existing instance ID from `config instance main list`; the same options work with `subagent`. Supported types are `context-used`, `context-remaining`, and main-only `five-hour-limit`, `weekly-limit`, `spend-limit`. Quotas follow the instance's used/remaining selection. The bar retains its direction and percentage even when ordinary labels are hidden. It is an observed level, not elapsed time or a prediction. Missing/invalid/expired input produces no fabricated zero. Only fill is bounded to 100%; valid over-limit quota text remains visible. Width fitting can shorten or omit the complete representation.

Copies, profiles and portable exports retain these display options without enabling any collector or source. Save/reopen persists them; cancel retains the opening configuration. See [delivery and compatibility](development/history/deliveries/m4-m7-delivery.md).

### Adaptive indicators

Choose `presentation adaptive` to let fixed rows shorten built-in labels, reduce bars to four cells and fall back to numbers before ordinary priority omission. An adaptive quota with an enabled label keeps the short name of its window, such as five-hour or weekly, even when it falls back to a number. If that representation is still too wide, the renderer omits the whole metric. Custom labels and icons remain whole. A label you've explicitly turned off stays hidden. Per-instance `max_width`, groups and both scopes use the same rule. Automatic layout retains normal wrapping and adapts only units wider than a complete row.

Adaptive bars and their numeric fallbacks keep the same palette and warning or critical colors as regular bars.

```sh
claude-statusline config instance main set context-remaining presentation adaptive
```

Sample explanations and input diagnosis report representation changes while retaining used/remaining meaning and percentages. [Implementation and validation](development/adaptive-row-scenarios.md#shared-representation-and-final-paint).

## Basic Powerline

Powerline is opt-in and its default arrow separator uses ASCII `>`. To use solid arrows, select a font with Powerline glyphs, such as **JetBrainsMono Nerd Font Mono**, in the terminal profile where you run Claude Code. [Nerd Fonts downloads](https://www.nerdfonts.com/font-downloads).

```sh
claude-statusline config set separator-style powerline
claude-statusline config set colors on
claude-statusline config set powerline-separator arrow
claude-statusline config set powerline-glyph powerline
```

The `powerline` option draws U+E0B0 when the surrounding background colors differ and the preceding block has a defined background. A start decoration, when enabled, points the other way (U+E0B2). Equal backgrounds, an undefined source background or color-disabled output use the corresponding ASCII arrow. If the terminal displays a box or another symbol, check its font or switch back with `claude-statusline config set powerline-glyph ascii`. You can also try both glyphs in the [Quick setup preview](SCHEMES.md#quick-setup-powerline).

Each visible item is a block, and compound item content stays together. Enabled padding and boundary glyphs count toward row width. The main statusline and subagent rows preserve the same outer shape when fitting leaves enough room for it. Automatic rows wrap complete blocks or split an oversized block at a grapheme boundary. Row ends reset style.

## Block controls and line colors

Open **Settings → Powerline** in either editor or use these CLI options. These global controls affect Powerline blocks. The Claude host option `padding` controls spacing around the main statusline.

| CLI option | Choices | Default |
| --- | --- | --- |
| `powerline-padding` | `none`, `left`, `right`, `both`; one space on each selected side | `both` |
| `powerline-separator` | `arrow`, `slash`, `bar`, `none` | `arrow` |
| `powerline-start-cap` | `on`, `off` | `off` |
| `powerline-end-cap` | `on`, `off` | `on` |
| `powerline-color-mode` | `semantic`, `continuous`, `restart` | `semantic` |

```sh
claude-statusline config set separator-style powerline
claude-statusline config set powerline-padding left
claude-statusline config set powerline-separator slash
claude-statusline config set powerline-start-cap on
claude-statusline config set powerline-end-cap off
claude-statusline config set powerline-color-mode continuous
```

`semantic` retains the existing component-role colors. `continuous` advances the six theme colors through visible blocks across physical rows; `restart` starts from the first color on each physical row. Main and subagent rendering have independent cursors. Hidden components, scope labels and spacers consume no colors; repeated instances are separate blocks. A spacer's two sides share one row sequence. Explicit per-item colors and threshold-color precedence survive theme changes. If a rotating inherited background equals the retained foreground (for example an ANSI warning on yellow), it uses a neutral background so the text remains visible; explicit backgrounds remain unchanged.

Start/end decorations follow the separator shape, with a reversed start. ASCII uses `>`/`<`, `/`/`\`, `|`, or no glyph. Powerline mode uses the arrow/slanted glyph only with a suitable colored boundary; otherwise it uses the ASCII shape. No-color output uses ASCII without ANSI escapes. Font support is selected explicitly; it is not automatically detected.

When a row gets narrow, fitting first shrinks the spaces between blocks. Adaptive indicators can shorten, lower-priority components may be omitted, and long text can be clipped at a grapheme boundary. Each remaining run of blocks keeps its enabled end decorations and outer padding when they fit with the content. On rows with the same indentation and no explicit alignment, this keeps the first visible icons or text in the same column.

In a very narrow terminal, preserving readable content can take the remaining space. Fitting lets outer padding and then decorations yield if needed. With `powerline-separator none` there are no boundary glyphs. Empty rows draw no decoration. Claude Code also reserves space on both sides of the main statusline. The live main Powerline renderer accounts for that space and the configured host `padding`. [Claude Code terminal width](https://code.claude.com/docs/en/statusline#size-output-to-the-terminal)

## Static component gradients

In either editor, open a component's appearance fields and select **Foreground gradient** or **Powerline background gradient**. Left/right cycles the eleven presets and `off`; Enter opens visible swatches and candidate editing. The color page supports individual stops and custom 2–5 comma-separated `#RRGGBB` colors. Presets save their expanded colors, so exported settings do not depend on later preset changes. Existing solid colors remain stored when a gradient is enabled or disabled.

```sh
claude-statusline config instance main set context-remaining foreground-gradient ocean
claude-statusline config instance main set context-remaining background-gradient '#112233,#445566,#778899'
claude-statusline config instance main set context-remaining foreground-gradient off
```

The same fields work for subagent instances and literal text; spacers have no gradients. Background gradients appear with Powerline. They do not change collection or external-source permissions.

Color interpolation is linear in sRGB channels with equally spaced stops. Foreground spans the final visible icon, label and body. Background spans the fitted block, including padding. Each visible fragment restarts its own gradient after clipping or wrapping; the first and last graphemes reach the endpoint colors, while a single grapheme uses the first color. Graphemes remain whole and are positioned by terminal cells. Links survive the styling pass. ANSI palettes quantize colors; no-color output retains plain text.

Warning and critical foregrounds override foreground gradients. A background gradient sample that equals the text color uses a neutral background. RGB warning/critical text also uses a neutral background when its contrast ratio against a gradient sample falls below 3:1; the warning foreground is retained. Shared Powerline groups take the entire block's background from the primary instance, retain each member's foreground and preserve inactive member backgrounds. Separators and caps use adjacent final edge colors. Spacer gaps retain the terminal default background. Existing semantic/continuous/restart modes continue to sequence inherited colors; explicit gradients restart within each component or block.

## Continuous row backgrounds

A continuous row background paints one gradient across a colored Powerline row. It covers inherited block backgrounds, including the palette rotation selected by `powerline-color-mode continuous`. Turn off the row gradient to show the rotating block colors. Explicit component colors and individual gradients still apply.

```sh
claude-statusline config set powerline-row-background-gradient lagoon
claude-statusline config set powerline-row-background-gradient off
```

The option accepts a preset name or 2–5 comma-separated `#RRGGBB` stops.

Painting follows visibility, fitting, grouping and wrapping. Shared-background groups form one block. Explicit component/primary backgrounds and independent background gradients override the row gradient and break its run. Spacers also break runs; alignment padding keeps the terminal default background and consumes no gradient cells. Separators and caps use final edge colors. Warning foregrounds and contrast protection still apply, with links and complete graphemes retained.

In Quick setup, an enabled built-in row gradient follows the chosen theme. **Solid arrows + continuous colors** turns off the row gradient so you can see the rotating colors between blocks. **Reset appearance** restores the scheme's own settings. Switching off color or moving away from Powerline pauses the gradient. The regular theme and row-background fields in Settings and the CLI are independent. See [preview solid Powerline arrows](SCHEMES.md#quick-setup-powerline).

## Visual color selection and sample scenarios

Press Enter on a theme, foreground, background or gradient field to open the color page. When editing a component, check the field name and instance in the title. They identify which color you are changing even if both foreground and background inherit their values. The page labels the saved value, the display draft value and the candidate shown in the sample. Move the cursor to browse swatches, then press Enter to select a candidate. Use the displayed **Apply to display draft** shortcut, default Ctrl+S, and then the display **Save** shortcut to persist the change. Ctrl+G cancels the candidate. The external editor also accepts Esc.

Custom colors support `inherit`, `default`, `ansi:N` and RGB. Gradients support 2–5 RGB stops, individual edits, reversal, adding/removing stops and disabling while retaining the saved solid color.

Additional themes are `ocean`, `ember`, `slate` (dark surfaces) and `blossom` (light surfaces). Additional gradients are `glacier`, `lagoon`, `flame`, `copper`, `steel`, `sage`, `petal` and `twilight`. The terminal background remains independently controlled.

Settings includes sample scenario and preview width. Ctrl+V cycles the scenarios, Ctrl+W cycles available/40/80/120 columns and Ctrl+N advances rows. Choose **All agents finished** to preview how the conditional main label looks after the last subagent ends. The title identifies the scenario and effective width. These choices last only for the current editor session and also apply to candidate previews and sample explanations. Samples never start a collector, command or network query.

See [visual color selection and sample scenarios](#visual-color-selection-and-sample-scenarios) for current behavior and the [historical implementation and validation record](development/history/deliveries/appearance-preview-diagnosis.md).

## Captured examples

The [usage demonstrations](SHOWCASE.md) show current non-Powerline scene variants. The older examples below preserve their original installed-package identities and fixed sample data; see the [image provenance](images/README.md#conditional-appearance-captures). They are terminal-output reconstructions, not human platform acceptance.

![Powerline](images/archive/python-era/appearance/native-dark-en.png)

![Item colors](images/archive/python-era/appearance/external-light-zh-CN.png)

Item appearance belongs to an instance and can change independently after copying. See [composition](COMPOSITION.md) for text and spacer rules.

## Configuration compatibility and recovery

The display configuration includes component icon styles, Powerline block controls, optional continuous row background and adaptive presentation (`presentation: adaptive`). The editor protocol carries the complete draft and requires resources from the same package. Runtime, lifecycle, portable envelope, UI preferences and Profile collection and export versions evolve independently. [Protocol and schema versions](reference/cli.md#protocol-and-schema-versions)

Reading, previewing, `setup --dry-run` and `install --dry-run` preserve original bytes. Explicit writes back up changed files and choose the display schema required by the saved icon styles. Missing Powerline controls default to both-side padding, an arrow separator, no start cap, an end cap and semantic colors. Omitted gradients and alignment remain disabled. Validation rejects invalid controls and future schemas. Import review shows changes to these settings. The ASCII style uses distinct text markers for known task and agent states.

Before downgrading, keep a backup or export of your current display choices and prepare compatible display and Profile files using the current package. See [configuration recovery and icon compatibility](PACKAGE_MANAGEMENT.md#separate-configuration-restoration).

Gradients were introduced in display schema 14 and editor protocol 23, and the additional themes in schema 16. Selecting a main or subagent section during selective import includes its instance gradients. Profile copies and exports retain gradients.

## Related guides

- [Components and layout](COMPOSITION.md)
- [Built-in display schemes](SCHEMES.md)
- [Configuration editors](EDITORS.md)
