# Reuse of prepared multilingual fields

**English** | [简体中文](catalog-search-reuse.zh-CN.md)

This 2027-01-01 delivery reduces repeated work when editors open equivalent catalogs. Search ranking, language coverage and custom label behavior stay unchanged. No version, tag, Release or npm publication was created.

## Changes

| Area | Result |
| --- | --- |
| Editor initialization | The [shared search index](../../../../packages/core/src/editor/search.ts) reuses translations and original code-point positions when scope, ID, label, description and category match. The Native copy comes from the resource generator. |
| Label editing | The [regression](../../../../packages/core/test/editor-list-search.test.ts) checks that equivalent catalog objects share prepared entries, retain separate custom labels and pick up changed metadata. |

## Source identities

- Reference product `7ed1fe1ffa1e4a22fb251dd5620b1333584d9317`, Windows candidate package SHA-256 `b6ac28c7206f63ebde1e5939c983cb73bcd701d162fdfc0f94a6e711733df6e0`.
- Search implementation `308d5a105992c588899f3269451dc0b4546a864c`. The generated Native search module used in the diagnostic had SHA-256 `77c22def28c84c2212103da820053e4a0785275799caa85002f43842ddda08e9`. The PR records the final reviewed source and candidate.

## Validation and limits

| Check | Actual result |
| --- | --- |
| Reference Windows pair | Import review drawing took 5,594.70 ms under concurrent source and Native tests, exceeding the 5,000 ms case limit. It took 2,861.27 ms in the independent Native suite. The outer command limit was 180,000 ms. |
| Phase diagnostic | Claude Code 2.1.358 passed all 41 tests in each instrumented copy of the drawing file. Across 12 languages and six viewports, setup totaled 573.835 ms before reuse and 50.602 ms with reuse. The full case took 1,891.98 and 2,078.02 ms respectively under different loads. |
| Generation and regression | The new reuse assertion failed before the change. All four tests in the search file passed afterward. Both generation and verification covered 155 resources. |

The diagnostics isolate work during setup. They do not establish a speedup for the entire case. The original drawing file, languages, viewport list and limits remain unchanged. The six [issue #96 gaps](https://github.com/fbincon/claude-code-statusline/issues/96) remain unverified.
