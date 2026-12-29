# In-session Client configuration editor

**English** | [简体中文](native.zh-CN.md)

For everyday operations, see [configuration editors](../EDITORS.md). This page maintains implementation and acceptance details.

Native capacity and recovery use bounded visible frames. The capacity guide records the projection budgets and fixed host validation. [Implementation and acceptance](native-capacity.md)

Since v1.3.0, the project provides Client TUI inside the current Claude Code terminal session. `/statusline-configure-native` opens this Mod pane; `/statusline-configure` opens the external TypeScript TUI through its platform launcher. Stable defaults both on, with independent preferences and version suspension.

## Source layout and checks

The native-editor Mod lives in `mods/statusline-native` and installs as `statusline-native@claude-statusline-local`. `hooks/register.ts` registers host hooks and owns configuration editor lifetimes, save, close and serialized input. `hooks/task-details.ts` owns the task pane, task observations and input. `hooks/host.ts` handles shared backend requests and process errors.

Older hosts, including 2.1.289 and 2.1.294, check how hooks use `$` when loading the module. Keep calls such as `$.env.get` and `$.process.run` in the same file as the hook. Supply callbacks for those operations to the shared backend. Passing `$` to an imported function can prevent both commands from loading even when the TypeScript check passes.

`lib/editor/` owns draft, ordering and numeric rules. `lib/client/` owns validated batches, keys and settings. `lib/session.ts` serializes independent snapshots. `ui/client/` owns surface input and drawing, `ui/components/` reusable sections, and `ui/layout.ts` the cell budget. Tests mirror backend, client, editor, integration and UI responsibilities. The external TypeScript UI lives in `packages/tui`, with separate platform launchers and shared CLI configuration services.

`ui/client/help.ts` selects state-dependent footer controls and computes their wrapped row budget. Drawing and keyboard pagination both use `editorLayout`. Complete hint wrapping lives in `ui/components/shortcuts.ts`. The heading uses the host theme accent for **Configure Status Line**. Main/Subagents start with Tab, selection arrows and the active toggle keys. Search or filter clearing comes before component controls such as A/D/X for adding, copying and removing. Settings offers H to show or hide preferences and A when expanded. Item forms offer Ctrl+G to go back. Ordinary letter shortcuts accept either ASCII case outside editing and Ctrl/Meta combinations. Esc remains host-owned.

Core classifies component-search keys for both editors. The Client ends search editing before dispatching result navigation or opening the selected item's details with its active Ctrl binding. Page Up/Down uses the result list's pagination budget after the footer changes. Search hints reflect the available controls and current bindings. [Component search workflow](../EDITORS.md#find-items-and-inspect-requirements)

Both editors use the Core list and form paging rules with their own visible row budgets. The drawing and key handlers use the same capacity for each view. Resolve the current page by the selected ID, and group form fields by stable IDs before localizing headings. Keep line-by-line reading for long reports and explanations. [Core navigation](../../packages/core/src/editor/navigation.ts) · [Editor navigation guide](../EDITORS.md#pages-and-navigation)

Core defines the shared Settings order, applicable editor, labels, action hints and save scope. The Client and terminal editor handle input and apply each setting through the appropriate display, host or preference operation. Client appends the Claude preference rows after the base settings when expanded. [Settings descriptors](../../packages/core/src/editor/settings.ts) · [Settings groups](../EDITORS.md#settings-groups)

At 32×12, shorten hints and omit secondary V/R/Esc help before sacrificing current controls. Auxiliary detail/count rows yield space to the footer; the selected row and one actual sample row remain visible. Resizing retains state and recomputes both rendering and navigation from the same budget. These presentation changes do not modify protocol or configuration schemas.

The keyboard shortcuts panel uses the [shared controller](../../packages/core/src/editor/shortcut-settings.ts). Left/Right selects a scope in the list, a button in the toolbar or a conflict in the review. The filter preserves selection by action ID. [Panel layout](../../packages/core/src/editor/shortcut-view.ts) gives drawing and Page Up/Page Down the same visible row budget. At 32×12, recovery instructions and conflicts take priority over optional binding details. The [scrollable review](../../packages/core/src/editor/shortcut-review.ts) uses the same page keys as dispatch and validates suggestions against the whole candidate. Both adapters theme the shared button and key spans. [User workflow](../EDITORS.md#customize-keyboard-shortcuts)

Use Node.js 24.21.0/npm 11.19.0, the matching development backend, and the fixed host builds in CI. Regenerate official declarations for each actual host; never reuse declarations from another build. The fixed host inventory and applicable capacity checks are defined in [CI maintenance](ci-maintenance.md) and [capacity/recovery](native-capacity.md), including the separately reported 2.1.296 declaration gap.

```bash
npm ci --prefix mods/statusline-native --ignore-scripts --no-audit --no-fund
npm run mods:prepare -- --plugin mods/statusline-native
claude plugin validate --strict mods/statusline-native
claude plugin test mods/statusline-native
npm run --prefix mods/statusline-native typecheck
```

The native Mod registers `/statusline-configure-native` and `/statusline-task`; the external editor launcher remains a separate integration. Dependencies, generated host declarations and raw validation reports are excluded from runtime packages. No model call is required by ordinary checks.

For a source backend, first run `npm run build`. Set plugin `backendExecutable` to the absolute Node path and `backendArgs` to a JSON array containing the absolute compiled `packages/cli/dist/src/entry.js` path. Persistent `install` writes these bindings automatically.

## Theme rendering

`ui/theme.ts` centralizes host color roles. Normal text and bold keys use `text`; titles and active tabs use `suggestion`; regular descriptions and borders use `inactive`; errors use `error`. The main surface pairs `text` with `inverseText`, and selection reverses that pair explicitly. Avoid combining inactive colors with terminal dimming. The host resolves these tokens for its applied standard, daltonized, ANSI, auto and custom themes; editing a theme preference alone does not apply it. Recovery buttons use the supported primary variant and remain outside Client.

`ui/components/preview.ts` draws production foreground spans and cell-width padding on the UI-only `light` (`#ffffff`) or `dark` (`#17191e`) background, including loading/error, empty and overflow rows. RGB spans keep their values; ANSI spans use `ansi256(0..15)` so named-color remapping cannot change terminal slots. Plain spans use terminal foreground. Chrome backgrounds are scoped to header, content, footer and frame edges. The host paints a docked Pane’s default Client cells with its own sidebar background, so transparent/default props do not reproduce the terminal background there. The supported solution keeps the preview in the pane and offers **Preview background (UI only)** separately from Palette. Host hooks read/write the plugin-scoped `preview-background` store key; changes remember immediately, failed writes restore the previous choice, and invalid/missing values default to dark. This setting is outside display drafts, portable files and backend protocols. Titles show both choices, shortened below 64 columns. The editor does not query the terminal's exact RGB background; compare `default` and `ansi` when needed.

[Linux light/dark capture provenance](../images/README.md#theme-terminal-captures). These are cropped reconstructions of real terminal cells, not OS screenshots or new human acceptance.

![Light theme native editor](../images/archive/python-era/tui/native/linux/themes/main-light.png)

![Dark theme native editor](../images/archive/python-era/tui/native/linux/themes/main-dark.png)

## Editor behavior

The editor asks the host to focus the pane with `focus: true`. Click inside the editor body to give the Client keyboard input. Esc returns input to Claude, and the host manages pane closure. [Configuration editors](../EDITORS.md)

**Keep editing** dismisses the close confirmation and keeps the current page and selection. The host can give the Client keyboard focus by API in a `full` placement. A docked or inline pane requests window focus and prompts for a click in the editor body. The same prompt provides a way back if a full-pane focus request is denied.

Automatic reads for visible task, source and package progress check that the host is showing the owning pane before reading and before applying a result. Current reports stay in the host and use the same projection budget as input-triggered updates. [Task browsing and version review](task-version-review.md)

The pane requests a 72×24 body. The host assigns the actual space and placement. Below the 32×12 minimum, the message shows the body dimensions the host assigned and the minimum. Drawing and navigation share the layout budget, retaining the draft and selected field after resize. Enabled and disabled instances retain placement, only enabled instances render, and exclusions come from the shared catalog.

The catalog's type and instance lists dispatch Undo and Redo through the same draft history as the configured lists. History moves also restore valid insertion and selection IDs and clear stale catalog notices. In Client, shortcut resolution preserves previously accepted catalog Back bindings and supplies an available history binding in that context when needed. [Draft history workflow](../DRAFT_HISTORY.md#history-and-change-review)

Sample preview uses fixed data and production formatting, with at most three rows plus an overflow count. It uses the effective sample width of the fitted frame, so resizing reuses a result when that width and the preview subject still match. The host schedules one sample read at a time and keeps the latest pending request while the preview is visible. Hidden previews suspend sample reads. Scrolling a loaded import review reuses its sample until the candidate changes.

The Client keeps an ordered queue. It can send another plain ↑/↓ before the preceding reply arrives. Once the unacknowledged count reaches `ARROW_WINDOW`, subsequent arrows accumulate locally. The next acknowledgement frees space to send the pending keys together. A resize or a different key can send the pending prefix immediately. Retries use the original sequence numbers and stop while acknowledgements advance. A drawing failure stops input and retries so another post cannot replace the fault.

The host skips acknowledged events and applies each new key in order, including changes of direction at list boundaries. It sends one complete Client frame for the batch. Stable draft navigation uses the reply directly. Other operations such as changing tabs, opening a modal or receiving a new sample still request a Pane redraw.

For the current selection, inspect the mounted Client with `ui.find({ in: clientKey, key })` or `ui.drawn({ in: clientKey })`. The outer Pane's last props can predate a direct reply. Complete drafts stay in the host. Stale props, old epochs and late preview replies cannot replace current state. [Projection and capacity](native-capacity.md#presentation-boundary)

Reexecuting the native command requests focus on the existing pane and keeps its draft. External TUI and Client may be open concurrently. Both save through the same short-lived file lock and opening revision: the first commit wins; a stale draft gets a conflict instead of overwriting. Client retains its draft on conflict; r explicitly discards/reloads. When a save outcome is unknown, return from the open page and press K in the editor to read back the submitted target. The editor stays open after the check.

Claude appearance, time/title and model/effort/thinking/fast behavior use actual `$.config.list()` rows. The selected row shows the last confirmed host value, the pending value and any restriction. Its controls follow the host field type and editability. Apply reports an empty selection locally. When preferences are pending, it rechecks each row's value, provider, kind and lock before submitting, then reports partial results. Apply and display Save are separate. Finish routes pending Claude preferences back to their settings page.

On Client failure, received host-side drafts remain available. Retry/Close buttons remain outside Client so load failures can be recovered. The host and Client share a terminal-cell budget for the two translated buttons, including decoration and spacing. Long titles end before the control area. Narrow panes use compact buttons and shorten labels at grapheme boundaries. Builds 2.1.287/2.1.288 retain preflight, caught drawing errors and native recovery buttons. On newer hosts the compatible observer also handles `ui.fault` and renders a host-only recovery view.

<a id="client-page-hierarchy-footer-and-pagination"></a>

## Client page hierarchy, footer and pagination

User operations moved to [configuration editors: Client pagination and footer](../EDITORS.md#client-pagination-and-footer). Layout budgets, host color roles and visible-frame implementation remain in [source layout and checks](#source-layout-and-checks), [theme rendering](#theme-rendering) and [editor behavior](#editor-behavior) above.

<a id="external-terminal-editor-page-regions-and-footer"></a>

## External terminal editor page regions and footer

User operations moved to [configuration editors: terminal page regions and footer](../EDITORS.md#terminal-page-regions-and-footer). The external implementation remains in `packages/tui`; current test entry points are in [testing and acceptance](testing.md). [v3.16.0 captures](../images/typescript/v3.16.0/README.md) retain their original version identity.

## External TUI

`packages/tui` owns the external terminal editor over shared pure editor rules and an injected backend. `session.ts` opens the session, reads the description, configuration and UI preference, and runs the event loop. `state.ts` holds editor state and delegates document operations to the shared Core managers. `drawing.ts` and `drawing/` render colored cell frames. `layout.ts` calculates viewport size and the capacity used by shared navigation. `setup.ts` runs the persistent installation flow, `task-viewer.ts` provides read-only task pages, and `theme.ts` maps the editor palette. The package depends on `@fbincon/statusline-core` and `@fbincon/statusline-platform` only.

`claude-statusline configure [--config-dir PATH] [--user|--profile NAME_OR_ID|--project PATH]` is the direct launcher. The `/statusline-configure` slash entry requires the schema-v1 `experimental_slash_tui` preference and a verified Claude Code 2.1.258+ host, then uses the platform launcher; `install --experimental-slash-tui` / `--no-experimental-slash-tui` persists that entry. The launcher selects a terminal adapter and passes a private request/result directory, nonce, deadline and backend `LaunchSpec`; revocation is rechecked under the configuration lock.

The editor exchanges current UI protocol operations through its injected `Backend.request` boundary and uses `Backend.control` for package-manager process operations. The CLI supplies a cancellable `Backend.observe` reader for visible progress, library revision checks, samples and file diagnosis. Reads complete outside the terminal input loop, and only current results can update the view. The editor opens with the `read` revision and submits `apply` with that revision. Conflicts retain the draft. Installed frontend and backend resources must match. See [CLI reference](../reference/cli.md#protocol-and-schema-versions), [response envelopes](contracts.md#transport-and-response-envelopes) and [revision and transactions](contracts.md#revision-and-transactions).

User operations are documented in [configuration editors: terminal page regions and footer](../EDITORS.md#terminal-page-regions-and-footer). Historical parity and regression evidence remains in the [external TUI parity](history/migration/external-tui-parity.md) and [external TUI regressions](history/migration/external-tui-regressions.md) records; reconstructed terminal cells do not establish human desktop acceptance.

Core owns shortcut presets, dispatch and conflicts. Resolve editor overrides and inheritance before applying page-specific alternatives. Both adapters must keep distinguishable modifiers through capture and dispatch, including direct controls outside the shortcut map. The external editor reserves terminal columns for the labeled search field before fitting context hints and displays search input errors in the description area. The installed Linux `--editor-shortcuts` journeys below use isolated configurations to exercise shared saves and resets, cross-editor overrides and reload, modified-key rejection, catalog Redo and conflict review at minimum size. Use `--only-case` to reproduce one journey. A focused run covers only the selected case.

## Persistent installation and recovery

```bash
claude-statusline install --experimental-slash-tui --native-editor
claude-statusline doctor
```

Restart Claude Code in a trusted terminal, then use either command. `--experimental-slash-tui` and `--no-experimental-slash-tui` control only the external entry. `--native-editor` and `--no-native-editor` control only Client integration. Stable defaults both on, preserving recorded disablement; historical Python prereleases default both off. TS previews retain the stable defaults under the [TS-06 amendment](typescript-migration/ts-06/README.md). External needs 2.1.258+ and Client 2.1.287+. Older/unknown hosts suspend each independently; explicit enabling also does not fail basic installation for unsupported versions. Reinstall after upgrading restores support. External disablement saves schema-v1 false rather than deleting its file; historical absence follows the new stable default. Reinstall restores an enabled owned external skill/hook removed by older native migration. Mod no longer registers the external name or declares `primaryCommand`.

The Native marketplace source is `claude-statusline/marketplaces/statusline-native` under the selected Claude directory in the current layout and `statusline-native` in the legacy layout. The installer verifies the source inventory and installs through local marketplace commands. It binds the absolute backend and configuration paths together with the backend version. Cache reuse requires a matching owned inventory and protocol. Foreign Native resources block that integration. External collisions are checked when enabling the external entry. [File responsibilities](contracts.md#file-responsibilities)

Layout migration retains the marketplace and plugin IDs. It uses the host's marketplace operation to change the registered source and then checks the resulting registration, installed cache, backend binding and enablement. Existing Claude opt-outs survive reinstalls and disconnection. [Migration and recovery](../USER_GUIDE.md#migrate-installation-layout)

Native disablement removes only confirmed owned native plugin/marketplace resources. The external entry keeps its own preference and artifacts. Uninstall retains display configuration, preferences, backups and runtime data. Failed operations report actual disk state. Doctor checks resources, binding and enablement separately from session loading. Only tool-recorded suspension is automatically restored. Safe/bare mode, managed policy and `disableAllHooks` can prevent Mod loading. Before replacing a package with an older one, check which layouts and integrations the target can read. [Package downgrade](../PACKAGE_MANAGEMENT.md#downgrade-layout)

On older/unrecognized hosts, a verified owned native plugin is suspended under the installation lock by changing only its enabledPlugins entry and tool suspension marker, with backups and rollback. This path does not call newer Mod APIs and does not turn user disablement into tool suspension. See [user installation combinations](../USER_GUIDE.md#editor-installation-combinations-and-compatibility).

## Linux acceptance

Set `ARTIFACT` and `SOURCE_COMMIT` to the built package and its immutable commit. The current automated Linux runner uses isolated configuration and sends only local slash commands. It records terminal cells, versions and source state; captures are reconstructions of actual terminal output, not OS screenshots or human acceptance. Installed acceptance checks terminal save/cancel and shared protocol persistence; Mod acceptance validates the actual supported host and binding. These commands do not establish human focus or same-conversation desktop behavior.

```bash
npm run test:installed -- --artifact "$ARTIFACT" --commit "$SOURCE_COMMIT" --report dist/validation/native/installed.json
npm run test:mods -- --artifact "$ARTIFACT" --commit "$SOURCE_COMMIT" --report dist/validation/native/mods.json
npm run capture:native-capacity -- --editor-shortcuts --artifact "$ARTIFACT" --commit "$SOURCE_COMMIT" --output dist/validation/native/editor-shortcuts
npm run capture:native-capacity -- --component-picker --artifact "$ARTIFACT" --commit "$SOURCE_COMMIT" --output dist/validation/native/component-picker
npm run capture:native-capacity -- --editor-usability navigation-latency --artifact "$ARTIFACT" --commit "$SOURCE_COMMIT" --output dist/validation/native/navigation-latency
```

The navigation diagnostic opens an installed pane in English and Simplified Chinese. It waits for the sample, then sends single presses, timed repeats and bursts, including reversals, list boundaries and an immediate Enter. It checks the final selection, toggle target, sample request count during movement and saved file contents and modes. Each case's `navigation-latency.json` records actual writes, terminal byte offsets, observed rows and the delay from the last write to the final selection. Compare runs on the same host, terminal size and fixture. Synchronized frame markers provide explicit boundaries. Otherwise the diagnostic checks the last observation in each burst of PTY reads. Timings measure terminal output and vary with host scheduling. They do not include physical keyboard or display latency.

Verify component search by checking that the first navigation key acts on the results, Tab keeps the current tab and selected row, and the active Ctrl combination opens details straight from the query. Check that the catalog inherits the query and category. For paging, check the visible entries and selected field across a page boundary and a resize in each editor. In the catalog, check draft state and focus through disable, undo and redo. Use both component scopes and include a type with several instances.

Record each fixed candidate's real loading, initial click, Space/Enter, paging and ordering, numeric Ctrl+G, save/finish/cancel, Esc focus/close, narrow/CJK layout, preferences, conflicts and return to the same session. Windows/macOS human checks remain separate from CI.

> **Scope:** The acceptance records below are historical human-acceptance evidence for the named versions. They are not current setup or verification steps; current checks are described above. See the [acceptance records index](history/acceptance-records.md#contents-and-version-index).

## Stable acceptance record

The v1.2.0 UI passed the maintainer's Linux, Windows 11 and macOS 14.5 checklists before stable promotion. The original records remain in the v1.2.0 release documentation; unprovided architecture/terminal details remain unknown.

## v1.3.0 acceptance status

On 2026-10-04 the maintainer explicitly confirmed v1.3.0a1's redesigned native-control UI passed human acceptance on Linux, Windows and macOS. Additional architecture, terminal and host outputs were not supplied with this confirmation. The a1 and a2 human results are recorded separately.

On the same date the maintainer separately confirmed **v1.3.0a2 human acceptance passed on Linux, Windows and macOS**. No terminal, architecture, exact host versions or independent report accompanied this confirmation; those metadata remain unknown. Stable v1.3.0 retains a2 Client interaction, changing version/description and installation defaults/suspension policy. Regression, real Linux PTY, packaging and installation validate those changes separately. Automated checks are not human acceptance; no paid timer suite is run for this promotion.

## Claude Code 2.1.289 interaction report

Later on 2026-10-04 the maintainer supplied [three actual terminal screenshots](../images/archive/README.md#in-session-client-screenshots), each visibly showing Claude Code 2.1.289, and reported normal in-session Client use on Linux and Windows. On macOS the Client pane opens but interaction is not working correctly. The maintainer has not found or verified a working mouse configuration. Backend/source versions and exact OS, architecture and terminal-version metadata were not supplied for this report.

The earlier release acceptance records above retain their original scope. This later macOS result remains unresolved; an open pane or passing automated CI does not establish mouse delivery, keyboard focus or successful editing. [Official mouse reporting checks](../USER_GUIDE.md#macos-mouse-reporting-and-client-focus) are documented as suggestions, not a verified fix.

A follow-up macOS acceptance record should identify the host, backend and terminal versions, terminal mouse-reporting settings, and whether tmux/SSH is involved. Verify initial click, Tab/arrows/Space, save/reopen, discard and return to the same session before recording success. This documentation update does not supply a new macOS acceptance run.

References: [actual-build Mod types](https://code.claude.com/docs/en/plugins/mods/create), [official tests](https://code.claude.com/docs/en/plugins/mods/test), [local marketplaces](https://code.claude.com/docs/en/plugin-marketplaces).

## Phase 4 editor acceptance

> **Historical Python/Curses-era record.** This section preserves the Phase 4 editor acceptance of the pre-TypeScript implementation. The current TypeScript editor and its checks are documented above.

Main/Subagents opened scoped formats with Ctrl+E. Layout managed explicit boundaries, priorities and terminal-column widths. Settings expanded presets and imported into an unsaved draft, exported that draft separately, and unfolded actual host appearance/time/title/behavior rows. Ctrl+G restored an input or returned from a scoped form; Enter accepted fields. Curses kept legacy Enter saves and added Ctrl+S for every page, using raw input to avoid XON/XOFF swallowing the chord.

The historical check ran [`archive/python/tools/native_mod_acceptance.py`](../../archive/python/tools/native_mod_acceptance.py) `--persistent --advanced --report-dir dist/validation/<new-directory>` from an installed candidate wheel. It checked both persistent entries at 120×30 and 80×48, CJK label/path input, ANSI palette, explicit boundaries/priority/width saves, preset/export/import validation, cancellation without writes and cross-editor readback. Raw logs remained private. Human Linux/Windows and macOS available-entry acceptance was confirmed on 2026-10-05; the previously reported macOS Client input limitation remains open.

## v1.5.0 stable acceptance

On 2026-10-05 the maintainer confirmed Phase 4 human acceptance on Linux and Windows and on macOS through the standalone TUI/CLI. Exact OS, architecture, terminal and host versions were not supplied. This confirmation does not declare the earlier macOS in-session Client input problem fixed.

Stable changes package/Mod versions and release defaults; formatting, layout, portable files, host application and accepted input behavior remain those of the verified preview. Automated CI/PTYs and agent capture inspection remain independent evidence. Historical preview images keep their a1 filenames, capture hashes and original source commits.

## v1.6.0 stable acceptance

See the [historical acceptance record](history/acceptance-records.md#v160-stable-acceptance) for the maintainer's confirmation, editor defaults and macOS Client input limitation.

## Terminal background previews

Choose **Preview background (UI only)** to match the terminal’s light/dark appearance, independently of the applied Claude theme. The following reconstructed captures use explicit terminal-default and xterm-palette analysis fixtures, not newly configured physical terminals or human acceptance.

| Terminal / Claude theme | default | ANSI |
| --- | --- | --- |
| light / light | [Preview](../images/archive/python-era/tui/native/linux/preview-backgrounds/light-terminal-light-theme-default.png) | [Preview](../images/archive/python-era/tui/native/linux/preview-backgrounds/light-terminal-light-theme-ansi.png) |
| light / dark | [Preview](../images/archive/python-era/tui/native/linux/preview-backgrounds/light-terminal-dark-theme-default.png) | [Preview](../images/archive/python-era/tui/native/linux/preview-backgrounds/light-terminal-dark-theme-ansi.png) |
| dark / light | [Preview](../images/archive/python-era/tui/native/linux/preview-backgrounds/dark-terminal-light-theme-default.png) | [Preview](../images/archive/python-era/tui/native/linux/preview-backgrounds/dark-terminal-light-theme-ansi.png) |
| dark / dark | [Preview](../images/archive/python-era/tui/native/linux/preview-backgrounds/dark-terminal-dark-theme-default.png) | [Preview](../images/archive/python-era/tui/native/linux/preview-backgrounds/dark-terminal-dark-theme-ansi.png) |

[Capture provenance](../images/README.md#native-preview-background-captures).

## Interface language

Settings includes the independent **Interface language (saved immediately)** row. The host reads `read_ui_preferences` on opening/reload and executes `set_ui_language` as a separate effect. The Client retains current page/selection/search/input, and semantic messages remain renderable after a switch or frozen-port copy. Failed writes restore the prior view language; closed/old epochs cannot replace newer state. Host preference Apply and display Save remain separate. Search includes all registered languages, IDs and custom labels through a prepared local index.

The [Linux bilingual captures](../images/README.md#bilingual-terminal-captures) show all four pages and English/Chinese selectors. Persistent PTYs use an explicit light preview surface; the real host quantizes RGB to 256 colors in this multiplexer path. Direct theme PTYs separately preserve RGB. These observations do not establish new human or other-platform focus acceptance. See [language implementation](i18n.md).
