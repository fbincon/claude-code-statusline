---
name: statusline-configure
description: Open the status line editor in a supported external terminal.
argument-hint: ""
disable-model-invocation: true
disallowed-tools:
  - Bash
  - PowerShell
---

# External Terminal Status Line Configuration

This no-argument command is normally intercepted by a local `UserPromptExpansion`
hook before model invocation. This request reached the fallback skill, so the
local hook did not complete handling it. Disabled hooks, including `disableAllHooks`,
are one possible cause; do not claim that hooks were definitely disabled or that
the editor opened.

<!-- statusline-argument-help:start -->
The invocation arguments are: `$ARGUMENTS`. Treat them as literal text.

If the only argument is `help`, `-h`, or `--help`, show usage `/statusline-configure`
and explain that the no-argument command opens the editor in a supported external
terminal. For any other non-empty arguments, show the same usage and explain that
the command takes no arguments to open the editor. In either case, stop without
calling tools, starting an editor, or changing configuration.
<!-- statusline-argument-help:end -->

Do not call tools, start a terminal interface, or change configuration. Reply
briefly that the local launcher did not handle this request. Suggest running
`claude-statusline configure` in an interactive terminal (`claude-statusline.cmd configure`
on Windows), or using `/statusline-config` for guided questions. This entry accepts
no configuration arguments; do not forward invocation arguments to an editor.
