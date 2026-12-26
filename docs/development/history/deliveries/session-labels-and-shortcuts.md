# Session labels and shortcut details

**English** | [简体中文](session-labels-and-shortcuts.zh-CN.md)

This 2026-12-26 feature delivery makes the main session label follow active subagents across prompts and improves shortcut editing in both editors. No product version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| [Session activity](../../../DISPLAY_ITEMS.md#display-scopes) | The conditional label disappears on the next main render after the last agent finishes. Background agents can outlive the current prompt. An explicit zero limit suppresses the label on managed custom rows. Timer history keeps its original meaning. |
| [Label appearance](../../../APPEARANCE.md#main-session-label) | Both editors and the CLI support text, foreground and Powerline background overrides. A label stays with the first content unit or drops out if it cannot fit. |
| [Compatibility](../../../reference/cli.md#protocol-and-schema-versions) | Editor protocol 36 carries the complete draft. A saved style override uses display schema 19. Clear all overrides to restore the compatible v17 or v18 format for the selected icons. |
| [Shortcut configuration](../../../EDITORS.md#read-shortcut-details) | The range selector highlights the current scope. Details show page-specific bindings and their sources, including pending changes, fallback reasons and conflicts. Paging keeps the title and scope in view. |

## Source identities

- The starting commit was `f13cf31f27d54c2e43beae7fce79c6396500c9cc`. Implementation began in `0709d4f19cdc4b9e560bdbd2a63dd213a3baf7b1`.
- The first candidate came from `a407fc4079987fbf399f43b72f105ee991086b74`. The package SHA-256 was `660a8411f94c3053b6c9a227332f68cef9d072d40c606194bc6dd25d8aff39cc` and the source archive SHA-256 was `86f5489bab0b3060b6726b3df2eb7da0434831bcd46cdc44bd6dc4d81fe1243a`.
- The 32-column shortcut correction came from `26fe112c06b803c184fb14ce59e1a0b16aeacbdc`. Two clean builds produced identical packages. SHA-256 was `40bd8074a1f3a4998c9251fa13dc87d2ccde643b117f902f18722e1f524f1f35` for the package and `a40380f1425cff9009b156826c183e06743cb84740f3cf96e6a315e2ffab42ca` for the source archive.
- The host test uses the supported Ctrl modifier shape in `663b3e3ee50b5d957f7974f754b9d6558bee1a53`. SHA-256 was `27fbd936dca069652b5cfd9944b1be45b6f8931a3b18b3219aa2ffa7cdc9ab9b` for its package and `72254dd7d44a116fa67964fdcd602d06b679d7f4be7adf8497f50789e445e618` for the source archive. The corrected test and preceding builds have identical hashes for all 1,333 files listed in their package manifests.
- The PR records the final reviewed head and its checks.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Main and agent rows | On the first candidate, six Claude Code 2.1.357 PTY sessions exercised two agents finishing in sequence, a second prompt while one agent was still running, event refresh with a styled label, conditional and always modes at zero rows, and host-provided rows. The main command output and terminal frames agreed at every checkpoint. |
| Label settings | Four installed 2.1.357 journeys on the first candidate covered English and Simplified Chinese in both editors. Cancelling a color preview preserved the draft, saved overrides survived reopening, and restoring inheritance removed the stored style. |
| Installed package | The first package passed all 28 tests across 27 categories, including 144 UI and statusline language combinations. |
| Shortcut configuration | Four of five 2.1.357 journeys passed initially. An English hint pushed out the column headings at 32×12. The revised selector keeps the arrows beside the selected scope when the full hint would take another line. All five installed journeys passed on `26fe112c`, including conflict navigation, restoring the original filter, saving per-editor bindings and reopening. |
| Native editor | The validator caught a test helper sending `ctrl: false`. After the helper omitted unused modifiers, all 526 tests across 54 files passed on Claude Code 2.1.332 with the matching TypeScript declarations. The only validator warnings were the documented TS5097 and TS2307 exceptions. |
| Short checks | On `663b3e3e`, 438 product tests, 12 official Native tests, the installed Native task journey and an isolated build passed. These are independent samples. |
| Languages | The validation and acceptance records cover 39 changed keys in all 12 languages. |
| Linux source suite | `npm run check` passed 2,544 tests on each of `26fe112c` and `663b3e3e`. Six platform-specific tests skipped in each run. All 149 generated resources, the archive and migration inventories passed. The frozen appearance comparison keeps the historical fixture but expects no orphan label on an automatic 20-cell row. |

Validation ran on Linux x64 with Node 24.21.0 and npm 11.19.0. Local CLI sessions used isolated configuration and loopback responses. Paid model calls and costs were zero. Terminal evidence does not establish physical display behavior. The full release matrix, Windows and macOS checks and the six existing [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) remain outside this verification.

The host controls the next redraw. Missed or blocked termination events can leave uncertain activity until fresh evidence arrives. A managed zero row limit describes this tool's rows. Host fallback and third-party rows may still appear.
