# Configuration experience: shared editing, quick setup and explanation

**English** | [简体中文](configuration-experience.zh-CN.md)

The public entry points are `configure` and `/statusline-configure-native`; see the [user workflow](../USER_GUIDE.md#quick-setup-and-explanation) and [protocol](contracts.md#configuration-and-sample-explanation-protocol). Original implementation and release evidence is in the [delivery record](history/deliveries/configuration-experience.md#configuration-experience-shared-editing-quick-setup-and-explanation).

## Responsibilities and behavior

- `core/editor/text-input` owns original text, grapheme boundaries, insertion/deletion and the visible caret window. TUI and Client adapters translate input and draw the result. Complete text insertions are rejected atomically on invalid controls or field limits.
- `core/config/presets` owns preset expansion. `core/editor/quick-catalog` groups the same IDs for browsing and supplies their localized presentation. `core/editor/quick-setup` keeps the opening draft, selected candidate and manual appearance adjustments separate. Both editors use the shared menu, comparison and review before calling the existing draft and save paths.
- The editor adapters load the preset on selection and render it with the read-only sample operation. They only present results that match the current browse session, selection and sample settings. The Native hooks keep candidate data in the host and pass visible rows to the pane. Cancel retains the opening draft. Accepting a changed candidate uses one history transition, and Save as uses the existing profile flow.
- Both editors use the Core icon catalog and localized names in the component details. Preview evaluates the selected glyph against the current instance and draft. Browsing and cancellation preserve history. Accepting a changed glyph writes the same scoped literal option as the text input and goes through the shared history transition. Save applies the draft to its selected target. See [icon precedence](contracts.md#icon-presets).
- `core/rendering/trace` records decisions inside the existing main, subagent, component and Powerline renderers. The normal path does not construct a trace. `core/rendering/explain` combines those sample decisions with explicit configuration facts.
- `cli/ui/explain` reads installation ownership and collector preferences without locks or writes. Host capability is distinct from actual field observation. Unreadable sources remain unknown. No transcripts, runtime stores, Git queries or network calls supply explanation data.
- `core/editor/explanation` pairs catalog reference examples with sample outcomes for the selected instance ID. Both editors draw the instance identity and state from the draft before the explanation request finishes. Scope, instance, draft, scenario and width guard the asynchronous result. Native effects run in hooks and external effects run in Session.
- `core/editor/guidance` uses catalog data for source, scope and activation requirements. Core derives a common detail viewport, labels the entry as a type or draft instance and preserves the configured-instance or catalog context. The editors apply their own heading and body styles and use the available body rows for paging.
- Source, file and confirmation pages share their state and action availability in Core. The adapters use the full editor body for these pages where applicable and pass the same viewport to drawing and key handling. Report details page through complete graphemes and keep the current action and its target visible.
- The shortcut panel uses Core to resolve the keys by editor and page, group conflicts and measure the detail viewport. Both editors use that viewport for painting and key handling, and draw the current scope with a marker and selection style. Opening details, paging and jumping to a conflicting action stay within the shortcut draft. [Shortcut details](../EDITORS.md#read-shortcut-details)

New modules are generated into the self-contained native Mod; generated copies are not separately maintained. Tests live with the owning packages, with end-to-end PTY cases under the existing acceptance tools.

## Compatibility and limitations

The editor protocol and display schema carry `explain` and preset presentation metadata; current interface versions are in the [CLI reference](../reference/cli.md#protocol-and-schema-versions). Actual display saves retain revision, ownership, backup and rollback checks; external save failures leave the terminal and draft open. UI-language persistence and Claude preference Apply stay independent.

The native Client API provides keys without a paste-origin flag. Recognizable multi-character input remains atomic text, and input-queue overflow is reported. Host-split single-character paste cannot reliably be identified, and native Escape remains a focus action. These restrictions are disclosed rather than described as verified improvements.

Sample outcomes distinguish configured-off instances, condition hiding, clipping, priority/legacy width omission, empty values, spacers and hidden sample-agent rows. Automatic wrapping preserves content; preview-panel row capacity is an independent UI limit. No live availability diagnosis is claimed.

The full [delivery record](history/deliveries/configuration-experience.md#configuration-experience-shared-editing-quick-setup-and-explanation) is in the development history. The links below open its moved sections.

- <a id="validation-and-release-evidence"></a>[Validation and release evidence](history/deliveries/configuration-experience.md#validation-and-release-evidence)
- <a id="release-validation--2026-10-19"></a>[Release validation — 2026-10-19](history/deliveries/configuration-experience.md#release-validation--2026-10-19)
- <a id="published-delivery"></a>[Published delivery](history/deliveries/configuration-experience.md#published-delivery)
