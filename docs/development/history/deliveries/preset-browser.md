# Preset browsing and Quick setup in both editors

**English** | [简体中文](preset-browser.zh-CN.md)

This 2026-12-21 feature delivery unifies browsing and previewing built-in status lines in the Native and external editors. It keeps existing configuration files, command arguments and preset IDs compatible. No new version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| Browsing | One Settings action and the Quick setup shortcut open five groups of 14 layouts. The highlighted scheme and the opening draft have distinct samples. The fixed sample keeps its source, scope, scenario and column count in view. |
| Layout and appearance | The new layouts preserve quota windows, agent details and left/right alignment at constrained widths. Only manual adjustments follow a change of selection. Themes coordinate with built-in Powerline gradients. Reset restores the selected scheme. |
| Editing and saving | Review separates one undoable draft edit, saving to a target and writing a named copy. Detached drafts show the target decision. First setup requires a visible review before a save or Claude integration can be confirmed. |
| Resources | The two editors share the catalog, review and temporary appearance rules. Twelve interface languages have updated descriptions and receipts. The eight complete examples and the generated Native resources use the canonical core definitions. |

## Source identities

- The baseline before this task was `778c394f69124b451d4088326ef9ee92410461cb`.
- The first engineering package from `f8f06c2ba43edae689ebde7f0829b418164c429e` had SHA-256 `58b6fa937e37e92c3bada829e24c3d2364f4b1d24b8d819edff8dbe36bb86085`.
- The reviewed implementation was `d2475b18b977d14aaf34b70ff754f45786ee54dc`. The local product-name package had SHA-256 `0d35b664e281974bd36fffa7b706cc447587caf9567eef91e80335db7b3c87f2` and the source archive had SHA-256 `93d37b798915e5c8bb096438a2164bfabb08ee339d104cffbf7fd2e96669206d`.
- [PR #337](https://github.com/fbincon/claude-code-statusline/pull/337) tracks the final reviewed head, verification results and integration.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Generation and focused regressions | The consistency check verified 136 generated resources. All 106 affected keys resolved in each registered language. Targeted checks covered rapid navigation, late results, draft history, detached targets, copy receipts and the review confirmation boundary. |
| Host and terminal | Claude Code 2.1.332 passed the focused drawing, preview and configuration suites with 46 tests, including minimum 32×12 body coverage. The standalone capacity probe on this host stopped at strict validation on TS5097 warnings. The project checker classified all 456 warnings as explicit TypeScript imports. Claude Code 2.1.294 passed strict validation and all 313 capacity cases across seven files. The PR records the separate 2.1.332 diagnostics. |
| Packages | Two independent builds matched for each of the above packages. The first installed suite passed 26 of 28 tests. First entry and historical updates require the product package name. The build instructions now distinguish these inputs. |
| Installed preset journeys | On the second package, four English and Simplified Chinese Linux PTY journeys passed 426 steps. Native samples resized from 70 to 48 columns and back. External samples used 116, 76 and 62 columns. The checks compared file bytes, modes, bindings, save requests, undo and the reopened draft. |

These probes made zero paid model calls. Automated frames cannot establish physical terminal rendering, keyboard or IME behavior. The six [issue #96](https://github.com/fbincon/claude-code-statusline/issues/96) gaps remain unverified. Frozen images, older delivery records and release notes were unchanged.
