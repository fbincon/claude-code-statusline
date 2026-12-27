# Rendering and Unicode contracts

**English** | [简体中文](rendering.zh-CN.md)

Production main/subagent rows, shared TypeScript previews and both editors use fixed Unicode 18.0 cell widths and extended grapheme boundaries. Ambiguous characters occupy one cell. A terminal or font can choose different glyph presentation; this contract defines application layout, not every physical terminal.

## Reproducible Unicode data

`tools/unicode/data.json` retains the required wcwidth 0.9.1 tables and original module hashes. `provenance.json` records the Unicode version, data and official conformance-file hashes. The npm package and source archive carry the MIT and Unicode notices; generated Native tables retain those notices too. Product metadata declares `MIT AND Unicode-3.0`; the project's own code retains MIT.

The current generator is `tools/generation/resources.ts`. After changing its canonical inputs, run:

```bash
npm run generate
npm run generate:check
```

Ordinary generation is offline and needs no Python or wcwidth installation. Changing the pinned Unicode/reference versions requires an explicit generator change and applicable product acceptance. The [Python archive](../../archive/python/README.md) preserves the original Python generation procedure and table encoding; do not regenerate it from current main.

The printable-ASCII fast path avoids Unicode table initialization. Core and Native tests use the official Unicode 18.0 GraphemeBreakTest cases and shared terminal-width examples. Width policy applies separately to each complete grapheme: `a` followed by ZWJ and `b` must not swallow the unrelated `b`. Runtime segmentation and width do not import wcwidth or depend on the host Unicode database. Generated arrays initialize only when non-ASCII processing needs them.

## Styles and boundaries

Supported style state consists of foreground, background and bold. SGR changes accumulate; `0` resets supported attributes, `22` clears bold, and `39`/`49` restore default foreground/background independently. ANSI slots 0–255 and RGB colors are preserved. Semicolon and colon extended-color forms are supported; malformed groups cannot become unrelated commands.

Visible rows are partitioned into graphemes before styles are assigned. If SGR occurs inside a cluster, its first visible code point supplies the drawing style; subsequent transitions still affect following clusters. Cropping and wrapping never split a cluster. Styled rows restore their state and reset at the end. An indivisible cluster wider than the viewport uses an ellipsis; ordinary CJK/emoji clusters fit the two-cell production minimum.

Untrusted payload controls remain sanitized. ZWJ, variation selectors and emoji tags remain part of Unicode text without enabling ANSI injection. Validated OSC 8 links survive supported styling and fitting. Fixed sample previews never run live collectors, execute Git or write persistent state. [Shared contracts](contracts.md).

## Editor drawing and capture

The Native preview applies span backgrounds within its separate light/dark surface. Default backgrounds restore that surface, and padding uses the surface's color. The external editor uses `packages/tui/src/drawing/canvas.ts` for bounded frames and ANSI output, mapping colors to the detected 0/8/16/256-color capability. Selection reverses the visible option spans. Trailing padding uses the terminal default background. Platform terminal adapters own raw input, resizing and terminal restoration. Complete text runs and editing operations preserve graphemes, and shorter redraws clear prior rows.

The shared input viewport fits complete grapheme clusters into the terminal columns left by the localized label and other row content. Only the active editable field carries a caret range. The caret reverses the next visible grapheme in its existing cells. A single highlighted blank cell marks an empty field, the end of the value, or a position where the next grapheme is too wide for the input area. The external editor uses ANSI reverse video at all supported color depths. The Native editor uses the host theme for caret contrast.

Current capture tools live under `tools/acceptance`: `capture:editor` runs the matching installed external editor in a real PTY, and `capture:render` reconstructs recorded terminal cells with explicit fonts. Their output identifies the package/source, cell input, crop, renderer and font hashes. `capture:native-capacity` provides actual-host Native capture coverage; [candidate acceptance](testing.md#candidate-build-and-isolated-installation) and [capacity/recovery](native-capacity.md) define its separate obligations.

A reconstruction verifies recorded terminal output, not installed physical fonts or human acceptance. Read [image provenance](../images/README.md) and [SHOWCASE-01 collection](showcase.md) for method labels and sanitized reproduction inputs. Historical Python/pyte commands remain in the frozen archive and original capture records, not the current development workflow.

## Visibility and item appearance

Visibility uses the same lazy Git/live snapshots and unrounded usage values as rendering. Only complete zero/clean evidence suppresses an item; formatted text is not parsed back into observations. Theme roles supply semantic foregrounds, then per-item colors cover the complete styled value, including labels/icons. Enabled risk foregrounds take precedence. Shared color rules live in `packages/core/src/rendering/colors.ts`.

Powerline width includes separators, configured padding and end decorations. Plain, grouped and spacer-based rows use the same outer-width rules. Fitting protects the outer edges when omitting or shortening content. Each surviving run gets the padding and decorations that fit its remaining width budget. Empty runs emit no caps. The final drawing uses each block's actual edge colors and resets the terminal style at the row end. Component foreground gradients work with ordinary separators. Powerline background and continuous-row gradients require colored Powerline output. [Powerline fitting rules](../APPEARANCE.md#block-controls-and-line-colors)

The main session label is an optional prefix on the first content row. It uses the current separator style and participates in width measurement as a whole. Automatic layout keeps the full label and the first content unit together when both fit, then wraps later units. Explicit rows use spare space after fitting the content. If the label cannot fit, it leaves no extra line or separator. In Powerline the label takes the theme's semantic color by default and avoids advancing the component color sequence. An explicit label background takes precedence over the line gradient. Production, previews and diagnosis share the eligibility and layout rules with observations appropriate to each caller. [Label appearance](../APPEARANCE.md#main-session-label)

<a id="component-icons"></a>

## Component icons

The shared icon catalog maps scope and component type to the candidate glyphs. The featured style decorates the model, current directory and Git or Git branch where those types exist. Rich uses the first candidate for each eligible type. Compact uses the single-cell symbol. Counts use the fixed Unicode tables, including the space after each added glyph. Glyph drawing and alignment on a physical terminal depend on font support and the terminal's own width handling.

The renderer fits the underlying output, then uses available width for inherited decorations. A new style can keep an icon when both the instance width limit and the actual line budget allow it. Decoration leaves the baseline text, line breaks, component visibility, indicator representation and alignment intact. For Powerline this includes the space already reserved for padding and separators. Fitting uses the host's body width for each AgentRow after tree indentation. The same observations feed the unadorned and decorated output.

In a live main statusline, inherited icons use the visible host width even when the body uses the standalone width budget. [Width of the main callback](#main-callback-width)

An AgentRow batch also has a 4 MiB streaming reply limit. If automatic icons would make the frame too large, the renderer uses the same observations to draw it without those icons. It keeps personal icons, the host order, quotas and upstream row decisions. If even the underlying response is too large, Claude retains its own rows.

Fixed personal icons participate in the original fitting step and follow the normal truncation and omission rules. An inherited lifecycle marker carries state. A source's failure, stale or unavailable marker also belongs to its content and remains independent of decoration. Styling and links are applied through the shared renderer. See [icon precedence](contracts.md#icon-presets) and [adaptive indicators](adaptive-row-scenarios.md).

## Component instances and layout

`packages/core/src/config/instances.ts` owns identity, legacy mapping and pure instance edits. CLI configuration services apply those rules through existing ownership/revision transactions. `packages/core/src/rendering/components.ts` shares main/subagent fitting, including text and one flexible spacer per applicable row. Observations are reused within a frame while copies format independently. Native generated modules reuse the same pure rules. [Composition](../COMPOSITION.md) · [Shared contracts](contracts.md).

Ordinary subagent rows use the same separator rules to measure fitting candidates and paint the fitted components. The renderer chooses neighboring units after filtering empty output and handles each side of a spacer independently. Test ordinary, repeated-instance, explicit-group and adaptive paths against the same rules. Command callbacks, AgentRow batches, previews and input diagnosis all use this renderer. [Subagent renderer](../../packages/core/src/rendering/subagents.ts) · [Separator rules](../reference/cli.md#separators-and-semantic-groups)

## TypeScript development renderer

The production TypeScript entry supports `render` (UTF-8 JSON stdin, main rows on stdout) and the legacy `render-subagents` command (one compact NDJSON record per accepted ID). Both accept a UTF-8 BOM, quietly ignore invalid input and use defaults for invalid display configuration. `CLAUDE_CONFIG_DIR` selects the configuration directory for these two forms. The current editor protocol returns semantic spans for both scopes, applying host padding only to the main preview.

The npm packer uses the pinned development build of esbuild to build separate ESM entries for the renderer, its Windows client, the Git and transcript workers and the Runtime command. Node built-ins, native bindings, the lossless number library, release identity, theme registry and per-language resources stay separate. The packer records the resulting files in the existing inventory. Injected callers retain the workspace module graph and shared lock state. [Render checks](../../tools/build/test/render-command.test.ts) · [Runtime checks](../../tools/build/test/runtime-command.test.ts)

<a id="windows-main-refresh"></a>

### Periodic main-line refresh

The [refresh policy](../../packages/core/src/runtime/render-refresh.ts) covers Windows, Linux and macOS main callbacks with `CLAUDECODE=1`, a host version, a session ID and a user `statusLine` command with a refresh interval of 1–5 seconds. The interval is a hint. A matching project command can override the interval. If it omits the field, the user interval still applies. A different command, an unreadable override, a linked checkout or file-based managed settings can veto deferral. Project files alone never enable it. The callback does not receive the host’s fully merged settings. Standalone, event-only and slower invocations still collect Git and transcript data directly.

On Windows x64 the first call prints its own result and can start a detached [render worker](../../packages/cli/src/rendering/render-worker.ts). Subsequent callbacks reuse loaded code. The worker reads fresh input and configuration bytes on each frame. It can reuse parsed display and Profile data when the bytes match, and checks the project binding against the current directory each time. The worker exits after 7 seconds without a completed exchange. Periodic callbacks can therefore keep a worker in memory for the session, even between tasks. The client allows 320 ms for the exchange. A busy pipe or reply timeout selects a lighter frame from the input, task records and available snapshots. To avoid repeating slow collection, this frame shows configured source bindings as pending until a full render can verify them. Items without a binding still show the unbound warning. Other refusals use ordinary rendering. Set `CLAUDE_STATUSLINE_RENDER_WORKER=0` before starting Claude Code to disable reuse.

The [local Windows pipe](../../packages/platform/src/windows-render-pipe.ts) accepts one request per connection and refuses remote clients. The access list restricts connections to the logon session. Each side checks the peer's user, logon, elevation, integrity level and executable image. The session, installation, working directory, settings revision, terminal size and environment must match. The transport stores no payload on disk. Creating a protected directory under the local Windows profile reserves startup. The render thread loads a verified temporary copy of the Windows binding so that keeping the worker alive leaves the npm installation replaceable. The watchdog requests termination after 10 seconds without a confirmed exchange. A blocked native call may still have to return. The owner removes the copy on thread exit. [Windows process tests](../../packages/cli/test/windows-main.test.ts)

- The main line uses a private Git snapshot keyed by the configuration, working directory, Git environment, enabled query types and comparison base. With one- or two-second timers, Git refresh becomes eligible after 3 seconds. For timers of 3–5 seconds, Git can refresh after 2 seconds. This gives the next scheduled callback a chance to start a new collection even if the last one finished partway through a timer interval. Samples expire after 8 seconds. An existing sample can remain visible during a refresh. A cold request shows `Git …` and `Diff —` until another call can read the result. A branch-only layout can use a separate branch sample. Full status retains filter and submodule checks. For an ordinary Windows worktree with local `core.ignorecase=true`, no submodule entries and no explicit `core.fscache` setting, the status query can enable [Git for Windows directory caching](https://github.com/git-for-windows/git/blob/main/compat/win32/fscache.c) within that command. This leaves configuration files, the index and source-provider commands unchanged. The diff worker resolves HEAD and base candidates in one batch. A successful full status in the same worker avoids a second worktree lookup. If HEAD changed between queries the diff is unavailable. Identical commits need no diff process. Local queries ask Git to suppress lazy fetching where supported.
- A frame estimates up to 1 MiB of unread transcript data across its scans. When a scan would exceed that budget, a short-lived worker resumes the transaction from committed cursors. The private request contains the session, path and collection mode. Only its digest and the configuration path go on the command line. A busy usage lock leaves the [task clocks](timer.md#persistence-and-compatibility) free to read their own ledger.
- Short-lived workers start after layout, with no inherited terminal streams. The Windows renderer starts queued work after disconnecting the client, even if that client cancelled its request. Unclaimed requests expire after 3 seconds. Nonblocking admission and worker locks prevent duplicate collection for the same key. The Git worker uses a fixed set of lock files. Transcript replay uses the existing usage lock and a bounded wait list of hashed identities. A waiter only reserves its place. A new callback must supply the matching session and transcript before a worker can start. Neither worker runs continuously. On Linux and macOS a timed-out Git worker also checks that it leads its own session and process group before stopping any remaining helpers in that group.
- Bound sources verify their own checkout identity. Source Git queries share a 180 ms budget. A global command that needs the project can skip this lookup when it has no saved observations. A Windows renderer can briefly reuse a successful project lookup for a command with no project restriction or branch or HEAD input. It checks the directory, configuration, refs and object identity again and falls back to Git if the evidence is insufficient. A failed check makes only the affected values unavailable. A Git display snapshot cannot authorize a source or establish its branch. Command and GitHub providers still run outside rendering.

These limits control individual operations. They do not bound the host's launch time, disk latency, or the interval between visible frames. Use an installed session on each platform to compare first visible output, subsequent Git data, timer gaps, command completion and process cleanup. Include a busy lock, a long resume and a stream with tools. [Host scheduling](https://code.claude.com/docs/en/statusline#when-the-status-line-updates)

<a id="main-callback-width"></a>

### Width of the main callback

With `CLAUDECODE=1`, a host version in the payload and a usable `COLUMNS`, live main Powerline fitting uses `max(0, COLUMNS - 4 - 2 × statusLine.padding)` for content and decoration. The four cells are Claude Code's gutter, two per side. The renderer reads the user settings in the selected configuration directory and defaults to zero padding when that value is unavailable. Live host settings can differ from the user's settings file. [Claude Code terminal width](https://code.claude.com/docs/en/statusline#size-output-to-the-terminal)

Standalone output and non-Powerline content use `COLUMNS - 2` with a 118-cell fallback and a two-cell minimum. Live Powerline uses this fallback when width is missing or unusable. When the computed visible area is zero, live Powerline emits no main rows. Preview and diagnosis use the width requested by their caller. Compare main stdout separately from the host's final screen to locate host clipping.

### Subagent row integration

The AgentRow Mod maps host `kind`, `type` and `taskStatus` to the renderer's task `type`, `agentType` and `status`. It orders tasks by the host's row IDs and supplies each body width after tree indentation. The shared renderer assigns limited slots to eligible fitted rows and advances continuous Powerline colors in output order. The Mod puts the resulting styled text in `body` and leaves the pointer, connectors and row actions to the host. [Subagent rows and the three scopes](../reference/cli.md#subagent-rows-and-the-three-scopes)

For an active AgentRow layout, the Mod keeps the last complete batch while refreshing metrics in the background. That batch includes both custom text and empty bodies that hide rows. A slow batch or a token update during collection leaves the previous body available. Each layout has one batch in flight. The Mod coalesces newer inputs and follows up with the latest observation.

A change in session, installation binding, row order, width or nesting invalidates the old result. A new layout can start its batch while an obsolete request is being cancelled. The Mod drops the old body when the backend confirms that custom rows are disabled or the route has changed. The host requests and paints each row separately. It waits at most 300 ms for a new row's first answer. [Official render sites](https://code.claude.com/docs/en/plugins/mods/reference#render-sites)

A verified AgentRow session can reuse the bodies of a stable list of ended tasks when there are no project bindings and the output has no changing observations. Templates that can show external values, inherited effort or newly recorded ending times use full rendering. The backend still starts on each five-second refresh. It checks the current route and session evidence and renews reuse only when the task inputs and configuration bytes produce the same signature. Changes to tasks, bindings or display settings trigger full evaluation. Loss of session verification or renderer ownership returns control to the host.

The Mod regression with a simulated backend records one full batch and three rechecks at five, ten and fifteen seconds. The three matching rechecks preserve the visible and empty bodies and trigger zero repaints. [Mod regression](../../mods/statusline-agent-rows/tests/rows.test.ts)

`RenderEnvironment` connects clocks, paths and selected observations. Repeated components share Git, usage, live, branch-diff and task snapshots. A render batch that uses external bindings reads one source registry. It filters by component type and source scope, then discovers only the Git fields the source needs. Multiple rows can share an observation for the same source and context. A global JSON source can therefore serve tasks from several worktrees without Git discovery. Formatting never becomes accounting input. Ended agents use lifecycle or native turn evidence to freeze the duration of the latest verified execution. Subagent project-relative formatting uses the session root when the host supplies it, and preserves the original absolute path for links. The twelve small statusline language packs remain separate from UI catalogs. Unicode 18 layout data stays pinned while payload case conversion and legacy decimal parsing preserve the frozen Python 3.14/UCD 16 compatibility semantics.
