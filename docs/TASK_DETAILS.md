# Read-only task details

**English** | [简体中文](TASK_DETAILS.zh-CN.md)

Check the task status, timing, checklist progress and agents. The report uses existing records and shows which sources support its values.

## Open a task report

With the native editor installed, run `/statusline-task` in a supported Claude Code terminal. It opens details for the current session. If the conversation input still has focus, press **Ctrl+X then Tab** to focus the pane or click a control. Click the report body to use body shortcuts.

In the external editor, open **Settings → Task details**. Copy the full session ID (`session_id`) from the **Session ID** statusline item or your existing session metadata. Press Tab to switch to the optional task ID and Enter to read. Reopening from Settings in the same editor process fills in the last submitted IDs for you to confirm. Closing the viewer returns to the same Settings item and preserves the display draft, editing target and unresolved save state.

To open the standalone viewer, run either command in an interactive terminal. This entry does not require the installed native or external editor.

```sh
claude-statusline task view --session-id SESSION_ID
claude-statusline --language zh-CN task view --session-id SESSION_ID --prompt-id PROMPT_ID --config-dir "/path/to/config"
```

For noninteractive output, use `task show`.

```sh
claude-statusline task show --session-id SESSION_ID
claude-statusline task show --session-id SESSION_ID --prompt-id PROMPT_ID --json
claude-statusline task show --session-id SESSION_ID --config-dir "/path/to/config"
```

Pass the session ID explicitly to the CLI. The task ID in the interface corresponds to `--prompt-id`. Leave it blank to follow the current task recorded for the session, or supply an ID to keep viewing that task. To pin a task you are viewing, find its full ID in **Sources & times** and enter it using the task selection key (S by default). The task sources also show the resolved ID when you enter an alias.

Command descriptions and initial titles use the loaded interface language. The viewer loads preferences on the first report read and on immediate refresh. Automatic reads use the current interface language, including when a task read fails. When preferences are unreadable, the native pane and interactive `task view` show guidance and use English as the default. An explicit language selection remains in use. `task show` falls back to English silently.

## Reading controls

The overview starts with the status, followed by timing, checklist progress and the agent tree. In **Settings → Task details**, the footer shows the active bindings. Use Tab when the terminal footer offers more shortcuts. Use M to cycle through native control groups. A narrow pane may show symbols in place of some button labels.

The task can finish even if one of its agents fails. The first row shows the task result. The agent heading counts failures separately. To inspect a failure, select the agent with P/N in the native controls or ↑/↓ in the terminal, then press E. Press E again to return to that agent. Long IDs are shortened in the overview. The sources page shows the full values.

| Action | Native pane controls | Native report body / terminal default |
| --- | --- | --- |
| Search agent names or IDs | G | `/` |
| Cycle through observed agent statuses | F | F |
| Clear search and status filters | C | Ctrl+U |
| Open sources or return to the overview | E | E |
| Review or change the selected IDs | S | S |
| Move through the report | P/N | ↑/↓, or Home/End for the first/last row |
| Page up/down | K/J | Page Up/Down or K/J |
| Expand or collapse an agent's children | Z | ←/→ or Enter |
| Read the latest published state | R | R |
| Pause/resume automatic reads | U | U |
| Close the viewer | Q | Q |

Native control shortcuts work when the controls have focus and the button is visible. With body focus you can use the body shortcuts directly. Esc gives focus back to Claude. After opening a native field, click it or press Ctrl+X then Tab. When the ⏎ hint appears, type or paste your value, including spaces, then press Enter. To cancel, Tab to **Cancel** and press Enter.

In a terminal viewer, Esc or Ctrl+G cancels an active field, returns from the sources page to the overview, or closes from the overview. If you have yet to confirm a session in Settings, one press returns to Settings. Q closes from the overview or the sources page. While editing IDs, Tab switches fields.

Agent search is case-insensitive. Search and status filters keep the parents of matching agents visible. The count shows matches out of all recorded agents. Clear the filters to restore the previous position and expand or collapse the tree again. Agents without a known name appear by ID. Refresh and resizing keep a selected row that still exists. Selecting another task resets the task's reading position. Native panes page through the report within the available height and host capacity.

Leave the report visible to follow updates. While a task is running, the terminal viewer reads about every 2 seconds and the native pane every 2.5 seconds. Completed tasks and unavailable states are checked about every 10 seconds. Automatic reads pause while a field is open. While paused, use the read key for a single update. See [follow task and job progress](EDITORS.md#follow-task-and-job-progress).

## Read the evidence

If there is no current task or its records disagree, the overview explains the problem. If an entered task ID has no match, verify both IDs before reading again. When both records are unreadable, check the session ID or retry after correcting the files. If a failed refresh keeps an earlier report for the same selection, its original read time is available on the sources page. The report can still show values from a source that is readable.

Use the sources key (E by default) to open **Sources & times** for the task, or **Subagent sources** when an agent row is selected. Press the same key to return to the overview at your previous reading position for that task. The sources page lists each source and its scope, status, observation time and freshness. The report's read time tells you when the viewer read the records. Each observation keeps its own timestamp.

- **Total time** is time since the task started, including waits. Once a task ends, the report retains its recorded duration.
- **Active time** uses execution and wait records. If an agent keeps working while the main task waits for it, that time still counts. Overlapping work counts once. The value is unavailable when starts or waits are missing or the clock is unreliable.
- **Checklist progress**, such as `3/5`, counts completed checklist items out of the recorded total. The overview flags incomplete or stale checklist records.
- **Agents** lists identities attributable to the selected task. The tree shows known parent relationships. **Record limitations** in the task sources explains missing parents and inconsistent relationships.

The viewer labels stale running states as the last recorded state. A heartbeat for a different task cannot make that state current or advance its displayed elapsed time. A recorded end describes the task outcome. Earlier events may still be missing.

When you open or explicitly refresh a report for the current Claude session, the native pane may read agent names from the host. Automatic refresh reuses that snapshot with its original observation time. The pane attaches those names only to agents already attributed to the task and keeps them in memory. Sources identifies them as names supplied by Claude Code. The terminal viewer or CLI may show IDs where the pane can show names.

Heartbeats are labelled with session scope. Agent and checklist evidence retain their own timestamps and ages; future checklist counts are unavailable. Future native prompt or turn observations cannot supply current status or refresh task timing. Independently valid frozen history remains available. An observed terminal lifecycle event takes precedence over agent-list snapshots.

The response is a read model over existing task and live stores; current versions are in [protocol and schema versions](reference/cli.md#protocol-and-schema-versions). Source files are independent snapshots, so this is neither an atomic cross-file snapshot nor a complete task history. Data pruned from the existing bounded stores cannot be reconstructed here.

## Boundaries and troubleshooting

Inspection reads bounded known files. It does not scan transcripts, reconcile or repair stores, perform network queries, make model calls, enable collectors or change timing/attribution rules. Existing collector opt-outs remain effective. Disabled or missing collection may leave parts of the report unavailable.

Reinstall after upgrading to register the native command. If the pane asks for more space, enlarge the terminal. Use the CLI if the native editor is disabled or the host cannot place the pane. Native UI validation covers specific terminal hosts only.

For renderer visibility or supplied-input association, use [input diagnosis](DIAGNOSTICS.md). For status and reason codes in `task show`, see the [CLI task output](reference/cli.md#task-show) and [live-state views](development/live.md#state-views). For display schemes and project selection, see [profiles](PROFILES.md).
