# Search navigation in both editors

**English** | [简体中文](editor-search-navigation.zh-CN.md)

This 2026-11-30 feature delivery adds direct result navigation from component search and a labeled search field in the external editor. It delivers source and bilingual documentation at the existing product version, with no tag, Release or npm publication.

## Changes

| Area | Result |
| --- | --- |
| Search navigation | Up, Down and the page keys keep the query and move through results on the same press. Tab and Enter return to the current result list with the selection retained. |
| Custom controls | The active item details Ctrl combination opens the visible selection directly from search. The configured list opens format and the catalog opens read-only requirements. Bound printable characters stay in the query while the field has focus. |
| Search field | The external editor shows a persistent label, a bracketed field and the active edit key. The caret and key labels remain available on narrow terminals, including with long queries and notices. |

## Source identities

- Baseline before the task: `dc139c15ccd5cb863ce5c0bb1a732eb06d51d8fb`.
- Reviewed product changes: `bf4161894937f1694ad4d6ef6d99012ff8b654b3`. The PTY assertion correction `27e14829d7d0b24ade44fbe43d090e41e80c9221` changed only the collector.
- The isolated engineering candidate for `27e14829d7d0b24ade44fbe43d090e41e80c9221` has SHA-256 `4fef72e2e9a575b728ddbe0aaa765f235e839e4b5cb093f27039e0e681d2576e`. The source archive has SHA-256 `153775333f1fbcde3d1d218ef209d3cef291768f635fc925c262228cfa2c7390`. The PR records the final documentation head and its local checks.

## Validation and limits

| Check | Actual result |
| --- | --- |
| `npm run check` on Linux x64, Node 24.21.0 | At the reviewed product source, 2,146 tests passed with six platform-conditioned skips. Generation, documentation, archive and migration checks passed. |
| Language and terminal layout | All 48 changed message values were accepted in the twelve interface languages. The narrow external and Native checks covered search affordances, custom bindings, Unicode caret placement, notices and the visible result controls. |
| Official Native host | Claude Code 2.1.332 passed all 422 Native source tests. Type checking used declarations emitted by the same host version. |
| Engineering candidate | Two independent builds produced identical bytes. Candidate verification checked 1,219 files. |
| Installed editor PTYs | The two focused suites passed six journeys and 639 steps on Claude Code 2.1.332 with zero model requests. They exercised result navigation without Enter, the remapped format shortcut, catalog inheritance and explicit saves. Each picker save issued one apply. Both discard paths issued zero and preserved display bytes and modes. |

The first installed picker run assumed that a same-rank query would replace the selected item. The captured screens showed the eligible selection being retained. The corrected collector checks the first Down and the subsequent Up against that retained selection. The original failures were retained with the passing reruns.

The checks used isolated installations and configuration directories. Terminal evidence comes from Linux PTYs and reconstructed cells. Human desktop interaction and IME pre-edit stay outside this evidence. [Issue #96](https://github.com/fbincon/claude-code-statusline/issues/96) tracks the six existing unverified gaps.
