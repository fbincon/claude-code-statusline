# Appearance, sample scenarios and explicit file diagnosis

**English** | [简体中文](appearance-preview-diagnosis.zh-CN.md)

This page describes appearance ownership, deterministic preview scenarios and explicit file diagnosis. Original implementation and release evidence is in the [delivery record](history/deliveries/appearance-preview-diagnosis.md#appearance-sample-scenarios-and-explicit-file-diagnosis).

## Ownership and behavior

Core owns the theme registry, gradient presets, session-only preview selection, color candidates, file-diagnosis presentation and rendering decisions. Platform retains bounded read-only file access; CLI parses supplied files and orchestrates diagnosis. Both editors adapt the same pure state. Native projection sends only visible spans and text, retaining candidates, scenario definitions and complete reports in the host.

Eight themes retain `classic`, `dark`, `light`, `terminal` and add `ocean`, `ember`, `slate`, `blossom`. Eleven gradients retain the original three and add `glacier`, `lagoon`, `flame`, `copper`, `steel`, `sage`, `petal`, `twilight`. Presets persist expanded RGB stops. Color candidates preview before acceptance; accepting affects only the display draft. Display Save remains separate from host preferences and source authorization.

Deterministic sample scenarios supply observations for the current draft, quick preset, candidate or comparison. The normal and few-agent samples supply one running and one completed agent. The many-agent sample supplies 24 agents, 12 of them running. The zero and completed-agent samples supply completed agents with zero active agents. The no-agent sample supplies no agents. The main label and active-agent count use the same scenario observations. [Scenario IDs](../reference/cli.md#profiles-and-projects)

Ctrl+V cycles scenarios, Ctrl+W cycles auto/40/80/120 widths and Ctrl+N advances preview rows. Effective width never exceeds the available preview surface. Changing scenarios preserves the draft and collector settings. Replies are accepted only while the subject, scenario and effective width match the selected preview.

Core derives the input and settings labels and the geometry from the actual preview request. Main padding is bounded by the supplied width with at least two columns left for content. Subagent rows use zero host padding. The CLI's named Profile preview uses fixed samples and zero host padding. Editors use the reviewed candidate or draft's padding, or the saved snapshot's padding on a saved comparison.

`diagnose_file` reads the explicitly supplied path using the current draft, selected scope, optional capture time and `include_local:false` default. Existing CLI `diagnose` retains its cache-inclusive default and `--input-only` switch. A file operation never saves, collects, repairs or launches a source. Report origin, capture/diagnosis times, session identity and evidence range remain visible. In either editor, Ctrl+G returns from the report to its form and then to the retained editor. The terminal editor also accepts Esc.

R in the report makes another read-only request with the report’s resolved path, captured draft and target label, scope, optional input time and evidence choice. The request uses the available report width at the time of the keypress. The visible report accepts the result only for its current request. On failure, the status shows the error and the report retains the last successful details, output and diagnosis time. [File diagnosis workflow](../DIAGNOSTICS.md#diagnose-a-file-from-either-editor)

## Interfaces and compatibility

Themes, scenario previews and file diagnosis use the current display schema and editor protocol. Preview and explanation can include `scenario` metadata. File diagnosis can include per-row `style_reasons` with stable codes and primary-owner identity. Portable/profile envelopes, source stores, runtime and UI preferences retain their versions. Reads of older schemas normalize in memory; explicit saves retain backup and migration. New themes cannot be claimed under an older schema. Upgrade matching frontend/backend resources; restore a compatible backup before downgrading. Current interface versions are in the [CLI reference](../reference/cli.md#protocol-and-schema-versions); historical introduction values are in the [delivery record](history/deliveries/appearance-preview-diagnosis.md#validation-and-delivery).

Style reasons come from production rendering and distinguish disabled colors, inactive background gradients, group-owned backgrounds, threshold foregrounds, ANSI conversion and neutral contrast protection. Sample evidence remains synthetic and does not establish live availability. File diagnosis retains the established historical time and per-agent evidence rules.

The full [delivery record](history/deliveries/appearance-preview-diagnosis.md#appearance-sample-scenarios-and-explicit-file-diagnosis) is in the development history. The links below open its moved sections.

- <a id="validation-and-delivery"></a>[Validation and delivery](history/deliveries/appearance-preview-diagnosis.md#validation-and-delivery)
- <a id="source-and-required-gates"></a>[Source and required gates](history/deliveries/appearance-preview-diagnosis.md#source-and-required-gates)
- <a id="local-observations-and-machine-restoration"></a>[Local observations and machine restoration](history/deliveries/appearance-preview-diagnosis.md#local-observations-and-machine-restoration)
- <a id="published-channels"></a>[Published channels](history/deliveries/appearance-preview-diagnosis.md#published-channels)
