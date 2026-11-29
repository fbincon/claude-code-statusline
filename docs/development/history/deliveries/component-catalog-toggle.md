# Component catalog instance controls

**English** | [简体中文](component-catalog-toggle.zh-CN.md)

This 2026-11-30 feature delivery adds reversible component controls to the Native and external editors. Version publication follows the separate [release process](../../../RELEASING.md).

## Changes

| Area | Result |
| --- | --- |
| Catalog activation | Enter and Space add an unconfigured type, switch an existing single instance, or open the list of copies. The instance list waits for an explicit selection. Its type row shows the enabled count and total. |
| Draft and navigation | A switch retains the instance ID, format, bindings, and placement. It updates the sample and records one draft step. Search and category stay selected when returning through the catalog. Explicit Save keeps its current target. |

## Source identities

- The baseline was `e22458b3b534d94bac016be0b8968a9cf1cd923c`.
- Two independent builds of implementation commit `91ae85b1c3d5b09c8cd0c371e228a2343f3bf40b` produced the same engineering package with SHA-256 `69d044980798dbccd47485b2a2c023145fc6143d4f02a628c42a177560a15d82`.

## Validation and limits

| Check | Actual result |
| --- | --- |
| `npm run check` | At the implementation commit, 2,153 tests passed and six platform-conditioned cases skipped. The check verified 129 generated resources, documentation, and archive integrity. |
| Editor and documentation checks | 118 focused Core, TUI, shortcut, and source-backed documentation tests passed. |
| Native official tests | Four focused files passed all 75 tests under the official Claude Code 2.1.332 host. Native TypeScript checks passed against that host's declarations. |
| Installed catalog PTY | All four Linux x64 journeys passed with Node 24.21.0 and Claude Code 2.1.332. Both editors covered main and subagent scopes, reversible single instances, explicit second-copy selection, preview updates, and restored filters. Save made one apply request and read back the selected copy. Discard made zero apply requests and preserved file bytes and modes. |

The PTYs used isolated configuration and made zero model requests. Physical validation retains the six unverified gaps recorded in [issue #96](https://github.com/fbincon/claude-code-statusline/issues/96).
