# Adaptive indicators and continuous row scenarios

**English** | [简体中文](adaptive-row-scenarios.zh-CN.md)

This page describes adaptive indicator fitting, continuous row backgrounds and the five display scenarios. Implementation and release evidence is in the [delivery record](history/deliveries/adaptive-row-scenarios.md#adaptive-indicators-and-continuous-row-scenarios).

## Shared representation and final paint

Display schema 17 introduced `presentation=adaptive` and optional `powerline.row_background_gradient`. The editor protocol carries the corresponding descriptors. Earlier schemas reject these options. Reads normalize older files in memory and preserve their effective appearance. Explicit writes retain revision checks, locks, backups and atomic publication. See [display storage](contracts.md#display-storage-and-downgrade).

Adaptive indicators retain structured percentages and used/remaining phrases. Fixed rows shorten eligible built-in labels, reduce bars to four cells, then use numeric presentation before existing priority omission. Lower-priority indicators adapt first within each stage. With labels enabled, adaptive quotas retain the localized short window name through numeric fallback and drop the whole metric if it cannot fit. Custom labels and icons remain whole, and explicit label hiding still applies. `max_width`, groups and both scopes use this rule. Automatic layout retains ordinary wrapping and adapts only units wider than a complete row. Diagnosis and sample explanations record the same adaptation transitions for an item's own width bound and report complete omission as `width_omitted`.

In featured, rich and compact styles, an inherited decoration uses only the space left after the indicator representation is selected. The decoration cannot force a shorter bar or numeric fallback. A fixed personal icon participates in the original width calculation. See [component icon fitting](rendering.md#component-icons).

Powerline reserves space for enabled outer padding and end decorations when selecting a representation. If the only surviving indicator needs that space to show its complete numeric fallback, Powerline can relax its decorations for that row. [Powerline fitting](../APPEARANCE.md#block-controls-and-line-colors)

The row gradient is opt-in and only active in colored Powerline output. Existing `color_mode=continuous` retains palette-sequence meaning. Final bodies are painted after visibility, fitting, grouping and wrapping. Shared-background groups form one block. Explicit component/primary backgrounds and independent background gradients override the row gradient and break its run. Spacers break runs; alignment padding remains uncolored and consumes no gradient cells. Aligned units retain body metadata until the complete row is painted. Separators and caps use actual edge colors. Warning foregrounds retain priority and contrast protection; links and complete graphemes survive.

## Display scenarios

The following five schemes exercise adaptive indicators and continuous backgrounds. For all fourteen entries in display order, see the [scheme catalog](../SCHEMES.md).

| ID | Display intent |
| --- | --- |
| `powerline-daily` | Ocean daily work, continuous background and adaptive context |
| `agent-workbench` | Slate task/activity groups and agent rows |
| `quota-cost` | Ember quota/reset alignment, grouped context/spend and cost rate |
| `narrow-terminal` | Compact separators, ordinary wrapping and four-cell adaptive bars |
| `light-readable` | Light theme, pale continuous background and protected risk colors |

Core definitions drive setup, both editors, CLI and [portable examples](../../examples/schemes/). Highlighting previews a candidate. Accepting a changed candidate is one draft-history transition. The candidate retains display language and subagent enablement. Expanding a scheme leaves installation, credentials, source bindings and collection choices alone. Missing observations follow each component's unavailable-data rules.

The [adaptive-scenario gallery](../images/adaptive-row-scenarios/README.md) shows these five scenes as rendered by the original installed artifact. Use the [current Quick setup workflow](../SCHEMES.md#editor-quick-setup) to compare current samples at the same width and with the same observations.

## Native presentation and localization

Complete editor state remains in the host. Props, the outer Pane and Client drawing retain independent 48,000-character / 10,000-value / depth-16 preflights, with bounded visible pages, selected content, Unicode and colored previews. Capacity and language coverage are tracked in [native-capacity.md](native-capacity.md) and [i18n.md](i18n.md). Saved, pending and unknown save recovery remains separate from drawing failures.

## Supported signature verification

> **Scope:** The `release:signatures` procedure is current. The `3.14.0` version and artifact below are the original delivery example; substitute the release under verification. See [publication, signatures and public bytes](history/deliveries/adaptive-row-scenarios.md#publication-signatures-and-public-bytes).

Use the pinned development toolchain and an exact downloaded package:

```bash
npm run release:signatures -- --version 3.14.0 --commit FULL_SOURCE_SHA --artifact /path/to/fbincon-claude-code-statusline-3.14.0.tgz --output /path/to/new-signatures.json
```

The tool reuses npm 11.19.0's TUF, registry signature and Sigstore verification, checks package SHA-512 and every file, then binds provenance to the exact repository, source commit, tag and publisher workflow. All six bundled public dependencies are separately signature/integrity verified; their shipped files match the signed upstream archives exactly or through the deterministic lifecycle-scripts removal used for new packages, so historical artifacts remain verifiable. The four private workspace packages are covered by the signed outer archive and complete inventory; they are never queried as unpublished registry releases. Missing dependency provenance is reported as absent, while the outer package requires source provenance.

This is a dedicated, explicitly scoped verification flow. Native `npm audit signatures` still traverses private bundled workspace dependencies and may return E404. It is not reported as passed. Published releases gain a fixed-toolchain signature job beside the six existing public-download jobs.

The full [delivery record](history/deliveries/adaptive-row-scenarios.md#adaptive-indicators-and-continuous-row-scenarios) is in the development history. The links below open its moved sections.

- <a id="acceptance-and-delivery"></a>[Acceptance and delivery](history/deliveries/adaptive-row-scenarios.md#acceptance-and-delivery)
- <a id="local-candidate-evidence"></a>[Local candidate evidence](history/deliveries/adaptive-row-scenarios.md#local-candidate-evidence)
- <a id="final-source-and-release-identity"></a>[Final source and release identity](history/deliveries/adaptive-row-scenarios.md#final-source-and-release-identity)
- <a id="checks-retries-and-evidence-boundaries"></a>[Checks, retries and evidence boundaries](history/deliveries/adaptive-row-scenarios.md#checks-retries-and-evidence-boundaries)
- <a id="publication-signatures-and-public-bytes"></a>[Publication, signatures and public bytes](history/deliveries/adaptive-row-scenarios.md#publication-signatures-and-public-bytes)
- <a id="actual-machine-and-closure"></a>[Actual machine and closure](history/deliveries/adaptive-row-scenarios.md#actual-machine-and-closure)
