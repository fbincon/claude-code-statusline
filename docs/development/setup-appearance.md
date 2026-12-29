# Setup and complete appearance implementation

**English** | [简体中文](setup-appearance.zh-CN.md)

This page describes first-use setup, review and saving of complete display schemes, and Powerline rules. Original verification and release evidence is in the [delivery record](history/deliveries/setup-appearance.md#setup-and-complete-appearance-implementation).

## Implementation

- The CLI setup service inspects files without write probes or installation locks, fingerprints reviewed resources, and saves the user-default display before independently applying integration. `ConfigurationService.saveDisplay` neither requires existing integration nor applies host preferences. The installer rechecks reviewed resources under its file lock. Durable backups and recovery journals retain partial-commit truth.
- The terminal wizard uses the shared Quick setup browser for candidate selection, draft comparison and appearance adjustments. Confirming a candidate opens the wizard's separate review for saving the display and applying integration. Both configuration editors reuse the same browser, then use their normal save flow or save a named copy.
- The preset registry drives CLI expansion and the single-profile JSON examples for complete schemes. The generator produces deterministic examples containing only display settings. Saved copies retain their identities and settings when built-in schemes are updated. See [current scheme groups and behavior](../SCHEMES.md).
- Powerline uses common geometry for explicit rows, automatic wraps, spacers and subagents. Color sequence is assigned after fitting and scoped to one render. Legacy semantic colors and geometry remain defaults. ASCII task/agent indicators retain distinguishable states.

## First-use icon style

The installer and setup wizard detect first use in the selected configuration directory. Automatic initialization requires an absent display file, Profile library and installation binding. Existing main or subagent status-line settings also prevent it, including historical integration and third-party commands under review for replacement. An owned skill marker or an uninstall backup with a verified prior binding for the same directory also counts as a previous installation. An empty backup directory or a failed first attempt alone does not. An older install can lack a display file. Its implicit style stays `legacy`, which is also the rendering fallback for a missing or unreadable display configuration.

On first use, `install` can save `featured` in the user default as part of its installation transaction. The wizard shows it in the candidate that the user reviews, including when starting from a complete scheme. Preset expansion outside first use follows the regular scheme rules. Existing display values and project bindings are preserved by reinstall or managed update. An apparent new directory with all past installation evidence removed is treated like a fresh directory.

Layout selection is separate from the choice of initial icon style. Setup previews the product directory for a fresh installation, then claims it when first saving a preference or the display. It carries the reviewed layout through the integration step. Direct `install` also selects the layout during review and claims the new directory before writing. Standalone configuration commands in an empty, uninstalled Claude directory still use legacy paths. A directory with existing statusline data keeps its layout pending an explicit migration. [Layout selection and recovery](contracts.md#layout-migration)

Setup fingerprints the observed configuration for the revision check. Its sample can show a new style before any file changes. The final save uses the same disk representation as the other configuration writes, then checks that the installer still has the reviewed bytes. Cancelling before save and installation dry runs preserve the display file. See [display storage](contracts.md#display-storage-and-downgrade).

The setup service supplies the shared target summary with the user-default destination and the current project's saved selection. A stale review before the display commit returns to confirmation with the retained display draft, refreshed host values and Cancel selected. If one stage already committed, the result identifies the completed stage and its recovery entry. [Setup checks and application](../SETUP.md)

## Interfaces and compatibility

Current display schema and editor protocol versions are tracked in the [protocol and schema versions](../reference/cli.md#protocol-and-schema-versions).

The full [delivery record](history/deliveries/setup-appearance.md#setup-and-complete-appearance-implementation) is in the development history. The links below open its moved sections.

- <a id="verification-and-delivery"></a>[Verification and delivery](history/deliveries/setup-appearance.md#verification-and-delivery)
- <a id="release-identity-and-automated-gates"></a>[Release identity and automated gates](history/deliveries/setup-appearance.md#release-identity-and-automated-gates)
- <a id="installed-artifacts-and-capture-evidence"></a>[Installed artifacts and capture evidence](history/deliveries/setup-appearance.md#installed-artifacts-and-capture-evidence)
- <a id="public-delivery"></a>[Public delivery](history/deliveries/setup-appearance.md#public-delivery)
- <a id="corrections-and-recovery"></a>[Corrections and recovery](history/deliveries/setup-appearance.md#corrections-and-recovery)
