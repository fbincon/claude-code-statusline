# v3.18.0 language readiness

**English** | [简体中文](v3-18-0-language-readiness.zh-CN.md)

This 2026-11-30 maintenance delivery completes the release translations for the editor and subagent changes planned for v3.18.0. The [release process](../../../RELEASING.md) handles version publication.

## Changes

| Area | Result |
| --- | --- |
| Required locales | Reviewed 294 messages in each of the ten B locales. The work covers catalog actions, draft and Profile feedback, source observations and permission prompts, package recovery, and compact controls. |
| Generation | Accepted translations for the current English source. The two superseded catalog captions are recorded in the language history. Generated resources include the accepted translations. |

## Source identities

- The freeze compared published v3.17.0 source `89d1d9d8a99abc16046cf8fd8df162b4292106bf` with catalog integration `e3529e28edff0330c2153eac996ecc6071bcd3bc`.
- Validation and acceptance bind the exact source text, translations, context, and placeholder contracts.

## Validation and limits

| Check | Actual result |
| --- | --- |
| `languages validate` and `accept` | Accepted 2,940 entries after contextual and structural review, including named placeholders and literal command examples. |
| `languages release-check` | All twelve A/B locales have 2,827 accepted messages each and zero English fallbacks. |
| `npm run generate` | Regenerated 129 owned resources. |

This review combined repository validation with contextual comparison against the editors and prior locale terminology. Physical and native-speaker review are outside this evidence.
