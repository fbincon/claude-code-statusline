/** Canonical scoped catalog; initialized from the frozen Python v2.0.0 definitions. */
export const catalogData = [
  {
    "scope": "main",
    "id": "model-with-effort",
    "label": "Model and effort",
    "description": "Current model identifier with session reasoning effort when available",
    "group": "model",
    "sources": [
      "model.id",
      "effort.level"
    ],
    "examples": [
      "claude-opus high"
    ],
    "default_position": 0,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": true,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "model",
    "label": "Model",
    "description": "Current model identifier, or display name when the identifier is absent",
    "group": "model",
    "sources": [
      "model.id",
      "model.display_name"
    ],
    "examples": [
      "claude-opus"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "effort",
    "label": "Effort",
    "description": "Session reasoning effort reported by Claude Code",
    "group": "model",
    "sources": [
      "effort.level"
    ],
    "examples": [
      "high"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "fast-mode",
    "label": "Fast mode",
    "description": "Indicates fast mode is active",
    "group": "model",
    "sources": [
      "fast_mode"
    ],
    "examples": [
      "fast"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field",
        "fast_mode"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "thinking",
    "label": "Thinking",
    "description": "Indicates extended thinking is enabled",
    "group": "model",
    "sources": [
      "thinking.enabled"
    ],
    "examples": [
      "thinking"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field",
        "thinking"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "current-dir",
    "label": "Directory",
    "description": "Current working directory",
    "group": "location",
    "sources": [
      "workspace.current_dir",
      "cwd",
      "worktree.path",
      "workspace.project_dir"
    ],
    "examples": [
      "~/projects/statusline/src"
    ],
    "default_position": 1,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style",
      "directory-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": true,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    },
    "capabilities": {
      "formats": [
        "labels",
        "icons"
      ],
      "visibility": [
        "always"
      ],
      "link": true,
      "source": "none",
      "preview": "current-dir",
      "explanation": "current-dir"
    }
  },
  {
    "scope": "main",
    "id": "project-name",
    "label": "Project",
    "description": "Project directory name",
    "group": "location",
    "sources": [
      "workspace.project_dir"
    ],
    "examples": [
      "Project statusline"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    },
    "capabilities": {
      "formats": [
        "labels",
        "icons"
      ],
      "visibility": [
        "always"
      ],
      "link": true,
      "source": "none",
      "preview": "project-name",
      "explanation": "project-name"
    }
  },
  {
    "scope": "main",
    "id": "hostname",
    "label": "Hostname",
    "description": "Local hostname",
    "group": "location",
    "sources": [
      "local_hostname"
    ],
    "examples": [
      "Host devbox"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "local_system"
      ],
      "measurement_scope": "local",
      "requirements": [],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "git",
    "label": "Git",
    "description": "Git branch, divergence, and working-tree changes",
    "group": "repository",
    "sources": [
      "local_git"
    ],
    "examples": [
      "Git main ↑1 ~2 ?1"
    ],
    "default_position": 2,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": true,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "local_git"
      ],
      "measurement_scope": "repository",
      "requirements": [
        "git_repository"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "git-branch",
    "label": "Git branch",
    "description": "Current Git branch or detached HEAD identifier",
    "group": "repository",
    "sources": [
      "local_git.branch"
    ],
    "examples": [
      "Git main"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "local_git"
      ],
      "measurement_scope": "repository",
      "requirements": [
        "git_repository"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "git-changes",
    "label": "Git changes",
    "description": "Staged, unstaged, conflicted and untracked file counts, or a clean worktree",
    "group": "repository",
    "sources": [
      "local_git.staged",
      "local_git.unstaged",
      "local_git.conflicts",
      "local_git.untracked"
    ],
    "examples": [
      "Git ~2 ?1"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "local_git"
      ],
      "measurement_scope": "repository",
      "requirements": [
        "git_repository"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "git-ahead-behind",
    "label": "Git ahead/behind",
    "description": "Commit difference from the configured upstream, including a gone upstream",
    "group": "repository",
    "sources": [
      "local_git.upstream",
      "local_git.ahead",
      "local_git.behind",
      "local_git.upstream_gone"
    ],
    "examples": [
      "Git ↑1 ↓0"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "local_git"
      ],
      "measurement_scope": "repository",
      "requirements": [
        "git_repository",
        "git_upstream"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "branch-diff",
    "label": "Committed branch diff",
    "description": "Files and added/deleted lines from merge-base(base, HEAD) to HEAD; excludes uncommitted edits",
    "group": "repository",
    "sources": [
      "git.merge-base",
      "git.diff.numstat"
    ],
    "examples": [
      "Diff 3 files +42/-7"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "local_git"
      ],
      "measurement_scope": "repository",
      "requirements": [
        "git_repository",
        "git_base"
      ],
      "setup": [
        "claude-statusline config set branch-diff-base <ref>",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "pr",
    "label": "Pull request",
    "description": "Open pull or merge request on the current branch",
    "group": "repository",
    "sources": [
      "pr.number",
      "pr.review_state"
    ],
    "examples": [
      "PR #42 · approved"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "repository",
      "requirements": [
        "observed_field",
        "pull_request"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    },
    "capabilities": {
      "formats": [
        "labels",
        "icons"
      ],
      "visibility": [
        "always"
      ],
      "link": true,
      "source": "none",
      "preview": "pr",
      "explanation": "pr"
    }
  },
  {
    "scope": "main",
    "id": "repo",
    "label": "Repository",
    "description": "Remote repository owner and name",
    "group": "repository",
    "sources": [
      "workspace.repo.owner",
      "workspace.repo.name"
    ],
    "examples": [
      "Repo example/statusline"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "repository",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "worktree",
    "label": "Worktree",
    "description": "Claude worktree session name, falling back to the current linked Git worktree",
    "group": "repository",
    "sources": [
      "worktree.name",
      "workspace.git_worktree"
    ],
    "examples": [
      "Worktree feature"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "repository",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "context-remaining",
    "label": "Context remaining",
    "description": "Context remaining (%) reported by Claude Code",
    "group": "context",
    "sources": [
      "context_window.remaining_percentage"
    ],
    "examples": [
      "Context 73% left"
    ],
    "default_position": 3,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": true,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main_context",
      "requirements": [
        "observed_field",
        "context_observation"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    },
    "capabilities": {
      "formats": [
        "labels",
        "icons"
      ],
      "visibility": [
        "always",
        "used-at-least"
      ],
      "link": false,
      "source": "none",
      "preview": "context-remaining",
      "explanation": "context-remaining",
      "indicator": true
    }
  },
  {
    "scope": "main",
    "id": "context-used",
    "label": "Context used",
    "description": "Context used (%) reported by Claude Code",
    "group": "context",
    "sources": [
      "context_window.used_percentage"
    ],
    "examples": [
      "Context 27% used"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main_context",
      "requirements": [
        "observed_field",
        "context_observation"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    },
    "capabilities": {
      "formats": [
        "labels",
        "icons"
      ],
      "visibility": [
        "always",
        "used-at-least"
      ],
      "link": false,
      "source": "none",
      "preview": "context-used",
      "explanation": "context-used",
      "indicator": true
    }
  },
  {
    "scope": "main",
    "id": "context-window-size",
    "label": "Context window",
    "description": "Full context capacity of the model",
    "group": "context",
    "sources": [
      "context_window.context_window_size"
    ],
    "examples": [
      "200K window"
    ],
    "default_position": 4,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": true,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main_context",
      "requirements": [
        "observed_field",
        "context_observation"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "context-tokens",
    "label": "Context tokens",
    "description": "Current input tokens, including cache reads and writes, versus full context capacity",
    "group": "context",
    "sources": [
      "context_window.current_usage",
      "context_window.total_input_tokens",
      "context_window.context_window_size"
    ],
    "examples": [
      "Context 54K / 200K"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main_context",
      "requirements": [
        "observed_field",
        "context_observation"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "five-hour-limit",
    "label": "Five-hour allowance",
    "description": "Five-hour usage allowance (%) used or remaining",
    "group": "limits",
    "sources": [
      "rate_limits.five_hour.used_percentage"
    ],
    "examples": [
      "5h 82% left"
    ],
    "default_position": 5,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": true,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field",
        "valid_window"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    },
    "capabilities": {
      "formats": [
        "labels",
        "icons",
        "allowance"
      ],
      "visibility": [
        "always",
        "used-at-least"
      ],
      "link": false,
      "source": "none",
      "preview": "five-hour-limit",
      "explanation": "five-hour-limit",
      "indicator": true
    }
  },
  {
    "scope": "main",
    "id": "five-hour-reset",
    "label": "Five-hour reset",
    "description": "Countdown to the five-hour allowance reset",
    "group": "limits",
    "sources": [
      "rate_limits.five_hour.resets_at"
    ],
    "examples": [
      "5h reset 2h 13m"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field",
        "valid_window"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "weekly-limit",
    "label": "Weekly allowance",
    "description": "Seven-day usage allowance (%) used or remaining",
    "group": "limits",
    "sources": [
      "rate_limits.seven_day.used_percentage"
    ],
    "examples": [
      "weekly 64% left"
    ],
    "default_position": 6,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": true,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field",
        "valid_window"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    },
    "capabilities": {
      "formats": [
        "labels",
        "icons",
        "allowance"
      ],
      "visibility": [
        "always",
        "used-at-least"
      ],
      "link": false,
      "source": "none",
      "preview": "weekly-limit",
      "explanation": "weekly-limit",
      "indicator": true
    }
  },
  {
    "scope": "main",
    "id": "weekly-reset",
    "label": "Weekly reset",
    "description": "Countdown to the seven-day allowance reset",
    "group": "limits",
    "sources": [
      "rate_limits.seven_day.resets_at"
    ],
    "examples": [
      "weekly reset 6d 2h"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field",
        "valid_window"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "spend-limit",
    "label": "Gateway allowance",
    "description": "Gateway spending allowance (%) used or remaining",
    "group": "limits",
    "sources": [
      "rate_limits.spend_limit.used_percentage"
    ],
    "examples": [
      "spend 91% left"
    ],
    "default_position": 7,
    "minimum_version": "2.1.251",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": true,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field",
        "valid_window",
        "gateway"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    },
    "capabilities": {
      "formats": [
        "labels",
        "icons",
        "allowance"
      ],
      "visibility": [
        "always",
        "used-at-least"
      ],
      "link": false,
      "source": "none",
      "preview": "spend-limit",
      "explanation": "spend-limit",
      "indicator": true
    }
  },
  {
    "scope": "main",
    "id": "spend-amount",
    "label": "Gateway spend amount",
    "description": "Estimated gateway spend and USD limit, updated separately from the percentage",
    "group": "limits",
    "sources": [
      "rate_limits.spend_limit.used_usd",
      "rate_limits.spend_limit.limit_usd"
    ],
    "examples": [
      "Spend $31.50 / $350.00"
    ],
    "default_position": null,
    "minimum_version": "2.1.284",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field",
        "valid_window",
        "gateway_284"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "spend-period",
    "label": "Gateway spend period",
    "description": "Optional daily, weekly, or monthly gateway spending period",
    "group": "limits",
    "sources": [
      "rate_limits.spend_limit.period"
    ],
    "examples": [
      "Spend monthly"
    ],
    "default_position": null,
    "minimum_version": "2.1.284",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field",
        "valid_window",
        "gateway_284"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "tokens",
    "label": "Tokens",
    "description": "Cumulative session tokens from cache reads, fresh input plus cache writes, and output",
    "group": "usage",
    "sources": [
      "conversation_transcript"
    ],
    "examples": [
      "hit 1.2M · miss 87.5K · out 22.4K"
    ],
    "default_position": 8,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": true,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "transcript",
        "local_state"
      ],
      "measurement_scope": "all_sessions",
      "requirements": [
        "usage_records"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "input-tokens",
    "label": "Cumulative input tokens",
    "description": "Recorded cumulative input including cache reads/writes for the main conversation and subagents",
    "group": "usage",
    "sources": [
      "conversation_transcript",
      "subagent_transcripts",
      "cost-state.modelUsage"
    ],
    "examples": [
      "in 1.29M"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "transcript",
        "local_state"
      ],
      "measurement_scope": "all_sessions",
      "requirements": [
        "usage_records"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "output-tokens",
    "label": "Cumulative output tokens",
    "description": "Recorded cumulative output for the main conversation and subagents",
    "group": "usage",
    "sources": [
      "conversation_transcript",
      "subagent_transcripts",
      "cost-state.modelUsage"
    ],
    "examples": [
      "out 22.4K"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "transcript",
        "local_state"
      ],
      "measurement_scope": "all_sessions",
      "requirements": [
        "usage_records"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "prompt-cache",
    "label": "Prompt cache",
    "description": "Main conversation cache-read ratio and total tokens written to cache",
    "group": "usage",
    "sources": [
      "prompt_cache.hit_ratio",
      "prompt_cache.cache_write_tokens"
    ],
    "examples": [
      "cache 91% · 352K w"
    ],
    "default_position": null,
    "minimum_version": "2.1.251",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "cache-state",
    "label": "Cache state",
    "description": "Main-conversation cache warmth, expiry or unobserved caching",
    "group": "usage",
    "sources": [
      "prompt_cache.warm",
      "prompt_cache.caching_observed",
      "prompt_cache.expires_at"
    ],
    "examples": [
      "Cache warm"
    ],
    "default_position": null,
    "minimum_version": "2.1.251",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "cache-expires",
    "label": "Cache expiry",
    "description": "TTL countdown of an observed warm main-conversation cache",
    "group": "usage",
    "sources": [
      "prompt_cache.warm",
      "prompt_cache.caching_observed",
      "prompt_cache.expires_at"
    ],
    "examples": [
      "Cache TTL 4m 20s"
    ],
    "default_position": null,
    "minimum_version": "2.1.251",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field",
        "warm_cache"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "cache-misses",
    "label": "Cache misses",
    "description": "Count of main conversation requests with host-diagnosed cache misses",
    "group": "usage",
    "sources": [
      "prompt_cache.misses"
    ],
    "examples": [
      "Cache miss 2"
    ],
    "default_position": null,
    "minimum_version": "2.1.251",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "cache-miss-reason",
    "label": "Cache miss reason",
    "description": "Host-reported likely cause of the latest main-conversation cache miss",
    "group": "usage",
    "sources": [
      "prompt_cache.last_miss_cause"
    ],
    "examples": [
      "Cache cause? tools changed"
    ],
    "default_position": null,
    "minimum_version": "2.1.260",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "api-requests",
    "label": "API requests",
    "description": "Official recorded API request count for the main conversation only",
    "group": "usage",
    "sources": [
      "prompt_cache.requests"
    ],
    "examples": [
      "API requests 14"
    ],
    "default_position": null,
    "minimum_version": "2.1.251",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "task-timer",
    "label": "Task total time",
    "description": "Total elapsed time and outcome of the latest human task, including queue and agents",
    "group": "usage",
    "sources": [
      "lifecycle_hooks",
      "conversation_transcript"
    ],
    "examples": [
      "✓ 1m 42s"
    ],
    "default_position": 9,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": true,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "lifecycle",
        "transcript"
      ],
      "measurement_scope": "task",
      "requirements": [
        "task_observation"
      ],
      "setup": [
        "claude-statusline install",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "task-active-timer",
    "label": "Task execution time",
    "description": "Execution elapsed time, excluding verified user waits; requires complete native coverage",
    "group": "usage",
    "sources": [
      "native_task_timing"
    ],
    "examples": [
      "✓ Active 1m 30s"
    ],
    "default_position": null,
    "minimum_version": "2.1.289",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "native_timing_disabled",
      "not_observed",
      "incomplete",
      "wait_coverage_missing",
      "abnormal_clock",
      "stale"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "native_timing"
      ],
      "measurement_scope": "task",
      "requirements": [
        "native_timing",
        "complete_waits"
      ],
      "setup": [
        "claude-statusline install --native-timing",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "version",
    "label": "Host version",
    "description": "Claude Code version",
    "group": "session",
    "sources": [
      "version"
    ],
    "examples": [
      "v2.1.288"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "session",
    "label": "Session",
    "description": "Session name, or the session identifier prefix",
    "group": "session",
    "sources": [
      "session_name",
      "session_id"
    ],
    "examples": [
      "Session demo-session"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "session-name",
    "label": "Session name",
    "description": "Observed custom or generated session name",
    "group": "session",
    "sources": [
      "session_name"
    ],
    "examples": [
      "Session demo-session"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "session-id",
    "label": "Session ID",
    "description": "Full session identifier",
    "group": "session",
    "sources": [
      "session_id"
    ],
    "examples": [
      "ID demo-session"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "session-id-short",
    "label": "Short session ID",
    "description": "First eight characters of the session identifier",
    "group": "session",
    "sources": [
      "session_id"
    ],
    "examples": [
      "ID demo-ses"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "output-style",
    "label": "Output style",
    "description": "Official current output style name",
    "group": "session",
    "sources": [
      "output_style.name"
    ],
    "examples": [
      "Style Default"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "cost",
    "label": "Session totals",
    "description": "Estimated session cost, elapsed time, and line changes",
    "group": "usage",
    "sources": [
      "cost.total_cost_usd",
      "cost.total_duration_ms",
      "cost.total_lines_added",
      "cost.total_lines_removed"
    ],
    "examples": [
      "Total $0.12 · 12m 30s · +156/-23"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "session",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "session-cost",
    "label": "Session cost",
    "description": "Estimated session cost in US dollars reported by Claude Code",
    "group": "usage",
    "sources": [
      "cost.total_cost_usd"
    ],
    "examples": [
      "Cost $0.12"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "session",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "session-cost-rate",
    "label": "Session cost rate",
    "description": "Hourly estimate from Claude Code session cost and the selected session or API duration",
    "group": "usage",
    "sources": [
      "cost.total_cost_usd",
      "cost.total_duration_ms",
      "cost.total_api_duration_ms"
    ],
    "examples": [
      "Rate $0.58/h (session)",
      "Rate $5.76/h (API)"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "session",
      "requirements": [
        "observed_field",
        "cost_rate"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    },
    "capabilities": {
      "formats": [
        "labels",
        "icons",
        "number_format"
      ],
      "visibility": [
        "always"
      ],
      "link": false,
      "source": "none",
      "preview": "session-cost-rate",
      "explanation": "cost-rate"
    }
  },
  {
    "scope": "main",
    "id": "session-duration",
    "label": "Session runtime",
    "description": "Official cumulative session runtime, distinct from task duration",
    "group": "usage",
    "sources": [
      "cost.total_duration_ms"
    ],
    "examples": [
      "Session 12m 30s"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "session",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "api-duration",
    "label": "API duration",
    "description": "Official cumulative API request duration, distinct from session and task duration",
    "group": "usage",
    "sources": [
      "cost.total_api_duration_ms"
    ],
    "examples": [
      "API 1m 15s"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "session",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "lines-changed",
    "label": "Lines changed",
    "description": "Claude's cumulative session line additions/removals, distinct from Git working-tree changes",
    "group": "usage",
    "sources": [
      "cost.total_lines_added",
      "cost.total_lines_removed"
    ],
    "examples": [
      "+156/-23"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "session",
      "requirements": [
        "observed_field"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "agent",
    "label": "Agent",
    "description": "Agent name in --agent sessions",
    "group": "modes",
    "sources": [
      "agent.name"
    ],
    "examples": [
      "Agent reviewer"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field",
        "agent_mode"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "vim-mode",
    "label": "Vim mode",
    "description": "Current Vim mode",
    "group": "modes",
    "sources": [
      "vim.mode"
    ],
    "examples": [
      "vim NORMAL"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "main",
      "requirements": [
        "observed_field",
        "vim_mode"
      ],
      "setup": [
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "run-state",
    "label": "Run state",
    "description": "Verified lifecycle/native phase of the observed user task",
    "group": "activity",
    "sources": [
      "live.lifecycle"
    ],
    "examples": [
      "State waiting agents"
    ],
    "default_position": null,
    "minimum_version": "2.1.289",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met",
      "runtime_disabled",
      "stale",
      "incomplete",
      "ambiguous_owner",
      "observed_only"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "lifecycle",
        "live_metrics"
      ],
      "measurement_scope": "task",
      "requirements": [
        "live_metrics",
        "task_observation"
      ],
      "setup": [
        "claude-statusline install --live-metrics",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "permission-mode",
    "label": "Permission mode",
    "description": "Actual observed permission mode; a hook snapshot is marked recent, not a live settings default",
    "group": "activity",
    "sources": [
      "live.permission"
    ],
    "examples": [
      "Mode plan*"
    ],
    "default_position": null,
    "minimum_version": "2.1.289",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met",
      "runtime_disabled",
      "stale",
      "incomplete",
      "ambiguous_owner",
      "observed_only"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "lifecycle",
        "live_metrics"
      ],
      "measurement_scope": "main",
      "requirements": [
        "live_metrics",
        "task_observation"
      ],
      "setup": [
        "claude-statusline install --live-metrics",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "active-agents",
    "label": "Active agents",
    "description": "Verified running/waiting agents of the user task, including nested agents; uncertain ownership is partial",
    "group": "activity",
    "sources": [
      "native.agent.list"
    ],
    "examples": [
      "Agents 2"
    ],
    "default_position": null,
    "minimum_version": "2.1.289",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met",
      "runtime_disabled",
      "stale",
      "incomplete",
      "ambiguous_owner",
      "observed_only"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "live_metrics"
      ],
      "measurement_scope": "task",
      "requirements": [
        "live_metrics",
        "task_observation",
        "owned_agents"
      ],
      "setup": [
        "claude-statusline install --live-metrics",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "task-progress",
    "label": "Checklist progress",
    "description": "Completed versus total observed session checklist entries, not elapsed-task percentage",
    "group": "activity",
    "sources": [
      "native.task_tools"
    ],
    "examples": [
      "Tasks 3/5"
    ],
    "default_position": null,
    "minimum_version": "2.1.289",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met",
      "runtime_disabled",
      "stale",
      "incomplete",
      "ambiguous_owner",
      "observed_only"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "live_metrics"
      ],
      "measurement_scope": "main",
      "requirements": [
        "live_metrics",
        "task_observation",
        "checklist_events"
      ],
      "setup": [
        "claude-statusline install --live-metrics",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "last-tool",
    "label": "Last tool",
    "description": "Most recently started main-thread tool and its observed outcome",
    "group": "activity",
    "sources": [
      "native.tool.call"
    ],
    "examples": [
      "Tool Read success"
    ],
    "default_position": null,
    "minimum_version": "2.1.289",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met",
      "runtime_disabled",
      "stale",
      "incomplete",
      "ambiguous_owner",
      "observed_only"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "live_metrics"
      ],
      "measurement_scope": "main",
      "requirements": [
        "live_metrics",
        "task_observation",
        "tool_events"
      ],
      "setup": [
        "claude-statusline install --live-metrics",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "ttft",
    "label": "Host-observed TTFT",
    "description": "Latest main request: turn.step entry to first real text/thinking/tool content, in seconds",
    "group": "requests",
    "sources": [
      "native.turn.step"
    ],
    "examples": [
      "TTFT(host) 0.420s"
    ],
    "default_position": null,
    "minimum_version": "2.1.289",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "runtime_disabled",
      "stale",
      "incomplete",
      "ambiguous_owner",
      "missing_stream",
      "synthetic_response",
      "abnormal_clock",
      "inconsistent_request",
      "request_join_unavailable"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "live_metrics"
      ],
      "measurement_scope": "latest_request",
      "requirements": [
        "live_metrics",
        "task_observation",
        "complete_stream"
      ],
      "setup": [
        "claude-statusline install --live-metrics",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "output-rate",
    "label": "Observed output rate",
    "description": "Official output tokens divided by the complete observed latest main request duration, including first-content wait",
    "group": "requests",
    "sources": [
      "native.turn.step"
    ],
    "examples": [
      "Rate 36.5 tok/s"
    ],
    "default_position": null,
    "minimum_version": "2.1.289",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "runtime_disabled",
      "stale",
      "incomplete",
      "ambiguous_owner",
      "missing_stream",
      "synthetic_response",
      "abnormal_clock",
      "inconsistent_request",
      "request_join_unavailable"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "live_metrics"
      ],
      "measurement_scope": "latest_request",
      "requirements": [
        "live_metrics",
        "task_observation",
        "complete_stream"
      ],
      "setup": [
        "claude-statusline install --live-metrics",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "prompt-input-tokens",
    "label": "Task input tokens",
    "description": "Cache-inclusive official request input of the human task, including verified agents and main wrap-up; partial coverage marked",
    "group": "requests",
    "sources": [
      "native.requests"
    ],
    "examples": [
      "Prompt in 48K*"
    ],
    "default_position": null,
    "minimum_version": "2.1.289",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "runtime_disabled",
      "stale",
      "incomplete",
      "ambiguous_owner",
      "missing_stream",
      "synthetic_response",
      "abnormal_clock",
      "inconsistent_request",
      "request_join_unavailable"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "live_metrics"
      ],
      "measurement_scope": "task",
      "requirements": [
        "live_metrics",
        "task_observation",
        "owned_agents",
        "request_coverage"
      ],
      "setup": [
        "claude-statusline install --live-metrics",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "prompt-output-tokens",
    "label": "Task output tokens",
    "description": "Official request output of the human task, including verified agents and main wrap-up; partial coverage marked",
    "group": "requests",
    "sources": [
      "native.requests"
    ],
    "examples": [
      "Prompt out 2K*"
    ],
    "default_position": null,
    "minimum_version": "2.1.289",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "runtime_disabled",
      "stale",
      "incomplete",
      "ambiguous_owner",
      "missing_stream",
      "synthetic_response",
      "abnormal_clock",
      "inconsistent_request",
      "request_join_unavailable"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "live_metrics"
      ],
      "measurement_scope": "task",
      "requirements": [
        "live_metrics",
        "task_observation",
        "owned_agents",
        "request_coverage"
      ],
      "setup": [
        "claude-statusline install --live-metrics",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "main",
    "id": "prompt-cost",
    "label": "Task estimated cost",
    "description": "Official attributed api_request estimates only; no local price estimation or telemetry exporter changes",
    "group": "requests",
    "sources": [
      "otel.api_request"
    ],
    "examples": [
      "Prompt cost $0.0123*"
    ],
    "default_position": null,
    "minimum_version": "2.1.289",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "runtime_disabled",
      "stale",
      "incomplete",
      "ambiguous_owner",
      "missing_stream",
      "synthetic_response",
      "abnormal_clock",
      "inconsistent_request",
      "request_join_unavailable"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "live_metrics",
        "telemetry"
      ],
      "measurement_scope": "task",
      "requirements": [
        "live_metrics",
        "task_observation",
        "owned_agents",
        "request_coverage",
        "existing_telemetry"
      ],
      "setup": [
        "claude-statusline install --live-metrics",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "subagent",
    "id": "status-elapsed",
    "label": "Status and elapsed",
    "description": "Task status icon combined with elapsed time",
    "group": "task",
    "sources": [
      "tasks.status",
      "tasks.startTime"
    ],
    "examples": [
      "● 1m 18s"
    ],
    "default_position": 0,
    "minimum_version": "2.1.205",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": true,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "subagent",
      "requirements": [
        "subagent_rows",
        "observed_field"
      ],
      "setup": [
        "claude-statusline install",
        "claude-statusline config set subagent-statusline on",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "subagent",
    "id": "status",
    "label": "Status",
    "description": "Task status icon",
    "group": "task",
    "sources": [
      "tasks.status"
    ],
    "examples": [
      "●"
    ],
    "default_position": null,
    "minimum_version": "2.1.205",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "subagent",
      "requirements": [
        "subagent_rows",
        "observed_field"
      ],
      "setup": [
        "claude-statusline install",
        "claude-statusline config set subagent-statusline on",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "subagent",
    "id": "name",
    "label": "Agent name",
    "description": "Agent name, agent type or task type",
    "group": "task",
    "sources": [
      "tasks.name",
      "tasks.agentType",
      "tasks.type"
    ],
    "examples": [
      "Explore"
    ],
    "default_position": 1,
    "minimum_version": "2.1.205",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": true,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "subagent",
      "requirements": [
        "subagent_rows",
        "observed_field"
      ],
      "setup": [
        "claude-statusline install",
        "claude-statusline config set subagent-statusline on",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "subagent",
    "id": "model-with-effort",
    "label": "Agent model and effort",
    "description": "Agent model with configured effort or recent session effort",
    "group": "model",
    "sources": [
      "tasks.model",
      "tasks.effort"
    ],
    "examples": [
      "claude-sonnet-5 high"
    ],
    "default_position": 2,
    "minimum_version": "2.1.205",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": true,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "subagent",
      "requirements": [
        "subagent_rows",
        "observed_field",
        "agent_effort_optional"
      ],
      "setup": [
        "claude-statusline install",
        "claude-statusline config set subagent-statusline on",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "subagent",
    "id": "model",
    "label": "Agent model",
    "description": "Resolved agent model identifier",
    "group": "model",
    "sources": [
      "tasks.model"
    ],
    "examples": [
      "sonnet-5"
    ],
    "default_position": null,
    "minimum_version": "2.1.205",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "subagent",
      "requirements": [
        "subagent_rows",
        "observed_field"
      ],
      "setup": [
        "claude-statusline install",
        "claude-statusline config set subagent-statusline on",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "subagent",
    "id": "effort",
    "label": "Agent effort",
    "description": "Configured agent effort or numeric budget, with recent session effort as fallback",
    "group": "model",
    "sources": [
      "tasks.effort"
    ],
    "examples": [
      "high"
    ],
    "default_position": null,
    "minimum_version": "2.1.214",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "subagent",
      "requirements": [
        "subagent_rows",
        "observed_field",
        "agent_effort_optional"
      ],
      "setup": [
        "claude-statusline install",
        "claude-statusline config set subagent-statusline on",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "subagent",
    "id": "context-remaining",
    "label": "Agent context remaining",
    "description": "Percentage of the agent context window remaining",
    "group": "context",
    "sources": [
      "tasks.tokenCount",
      "tasks.contextWindowSize"
    ],
    "examples": [
      "58% left"
    ],
    "default_position": 3,
    "minimum_version": "2.1.205",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": true,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "subagent_context",
      "requirements": [
        "subagent_rows",
        "observed_field",
        "agent_context"
      ],
      "setup": [
        "claude-statusline install",
        "claude-statusline config set subagent-statusline on",
        "claude-statusline doctor"
      ]
    },
    "capabilities": {
      "formats": [
        "labels",
        "icons"
      ],
      "visibility": [
        "always",
        "used-at-least"
      ],
      "link": false,
      "source": "none",
      "preview": "context-remaining",
      "explanation": "context-remaining",
      "indicator": true
    }
  },
  {
    "scope": "subagent",
    "id": "context-used",
    "label": "Agent context used",
    "description": "Percentage of the agent context window used",
    "group": "context",
    "sources": [
      "tasks.tokenCount",
      "tasks.contextWindowSize"
    ],
    "examples": [
      "42% used"
    ],
    "default_position": null,
    "minimum_version": "2.1.205",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "subagent_context",
      "requirements": [
        "subagent_rows",
        "observed_field",
        "agent_context"
      ],
      "setup": [
        "claude-statusline install",
        "claude-statusline config set subagent-statusline on",
        "claude-statusline doctor"
      ]
    },
    "capabilities": {
      "formats": [
        "labels",
        "icons"
      ],
      "visibility": [
        "always",
        "used-at-least"
      ],
      "link": false,
      "source": "none",
      "preview": "context-used",
      "explanation": "context-used",
      "indicator": true
    }
  },
  {
    "scope": "subagent",
    "id": "context-tokens",
    "label": "Agent context tokens",
    "description": "Agent context token count versus its model's window capacity",
    "group": "context",
    "sources": [
      "tasks.tokenCount",
      "tasks.contextWindowSize"
    ],
    "examples": [
      "Context 84K / 200K"
    ],
    "default_position": null,
    "minimum_version": "2.1.205",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "subagent_context",
      "requirements": [
        "subagent_rows",
        "observed_field",
        "agent_context"
      ],
      "setup": [
        "claude-statusline install",
        "claude-statusline config set subagent-statusline on",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "subagent",
    "id": "context-window-size",
    "label": "Agent context window",
    "description": "Resolved agent model's context window capacity",
    "group": "context",
    "sources": [
      "tasks.contextWindowSize"
    ],
    "examples": [
      "200K window"
    ],
    "default_position": null,
    "minimum_version": "2.1.205",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "subagent_context",
      "requirements": [
        "subagent_rows",
        "observed_field",
        "agent_context"
      ],
      "setup": [
        "claude-statusline install",
        "claude-statusline config set subagent-statusline on",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "subagent",
    "id": "elapsed",
    "label": "Elapsed",
    "description": "Elapsed time for this agent task",
    "group": "task",
    "sources": [
      "tasks.startTime"
    ],
    "examples": [
      "1m 18s"
    ],
    "default_position": null,
    "minimum_version": "2.1.205",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "subagent",
      "requirements": [
        "subagent_rows",
        "observed_field"
      ],
      "setup": [
        "claude-statusline install",
        "claude-statusline config set subagent-statusline on",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "subagent",
    "id": "task",
    "label": "Task label",
    "description": "Dynamic task label or description",
    "group": "task",
    "sources": [
      "tasks.label",
      "tasks.description"
    ],
    "examples": [
      "searching auth flow"
    ],
    "default_position": 4,
    "minimum_version": "2.1.205",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": true,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "subagent",
      "requirements": [
        "subagent_rows",
        "observed_field"
      ],
      "setup": [
        "claude-statusline install",
        "claude-statusline config set subagent-statusline on",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "subagent",
    "id": "tokens",
    "label": "Agent tokens",
    "description": "Agent task token count",
    "group": "context",
    "sources": [
      "tasks.tokenCount"
    ],
    "examples": [
      "84K tokens"
    ],
    "default_position": null,
    "minimum_version": "2.1.205",
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "subagent_context",
      "requirements": [
        "subagent_rows",
        "observed_field",
        "agent_context"
      ],
      "setup": [
        "claude-statusline install",
        "claude-statusline config set subagent-statusline on",
        "claude-statusline doctor"
      ]
    }
  },
  {
    "scope": "subagent",
    "id": "current-dir",
    "label": "Agent directory",
    "description": "Agent working directory",
    "group": "location",
    "sources": [
      "tasks.cwd"
    ],
    "examples": [
      "/project/src"
    ],
    "default_position": null,
    "minimum_version": "2.1.205",
    "format_options": [
      "colors",
      "palette",
      "separator-style",
      "directory-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "not_observed",
      "unsupported_host",
      "unknown_host_version",
      "source_unavailable",
      "condition_not_met"
    ],
    "default_enabled": false,
    "minimum_version_status": "verified",
    "guidance": {
      "source_kinds": [
        "official_input"
      ],
      "measurement_scope": "subagent",
      "requirements": [
        "subagent_rows",
        "observed_field"
      ],
      "setup": [
        "claude-statusline install",
        "claude-statusline config set subagent-statusline on",
        "claude-statusline doctor"
      ]
    },
    "capabilities": {
      "formats": [
        "labels",
        "icons"
      ],
      "visibility": [
        "always"
      ],
      "link": true,
      "source": "none",
      "preview": "current-dir",
      "explanation": "current-dir"
    }
  },
  {
    "scope": "main",
    "id": "text",
    "label": "Static text",
    "description": "Literal text or symbols with independent styling",
    "group": "layout",
    "sources": [
      "configuration"
    ],
    "examples": [
      "Project ◆"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "foreground",
      "background",
      "max_width"
    ],
    "excludes": [],
    "unavailable_reasons": [],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "configuration"
      ],
      "measurement_scope": "local",
      "requirements": [],
      "setup": []
    }
  },
  {
    "scope": "main",
    "id": "spacer",
    "label": "Flexible spacer",
    "description": "Fill unused row cells between left and right content",
    "group": "layout",
    "sources": [
      "configuration"
    ],
    "examples": [
      "left … right"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [],
    "excludes": [],
    "unavailable_reasons": [],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "configuration"
      ],
      "measurement_scope": "local",
      "requirements": [],
      "setup": []
    }
  },
  {
    "scope": "subagent",
    "id": "text",
    "label": "Static text",
    "description": "Literal text or symbols with independent styling",
    "group": "layout",
    "sources": [
      "configuration"
    ],
    "examples": [
      "Project ◆"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "foreground",
      "background",
      "max_width"
    ],
    "excludes": [],
    "unavailable_reasons": [],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "configuration"
      ],
      "measurement_scope": "local",
      "requirements": [],
      "setup": []
    }
  },
  {
    "scope": "subagent",
    "id": "spacer",
    "label": "Flexible spacer",
    "description": "Fill unused row cells between left and right content",
    "group": "layout",
    "sources": [
      "configuration"
    ],
    "examples": [
      "left … right"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [],
    "excludes": [],
    "unavailable_reasons": [],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "configuration"
      ],
      "measurement_scope": "local",
      "requirements": [],
      "setup": []
    }
  },
  {
    "scope": "main",
    "id": "external-value",
    "label": "External value",
    "description": "An explicitly bound local source value",
    "group": "extensions",
    "sources": [
      "local_source_observation"
    ],
    "examples": [
      "42"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "source_unavailable"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "local_state"
      ],
      "measurement_scope": "local",
      "requirements": [],
      "setup": [
        "claude-statusline source list"
      ]
    },
    "capabilities": {
      "formats": [
        "number_format",
        "labels",
        "icons"
      ],
      "visibility": [
        "always"
      ],
      "link": false,
      "source": "external",
      "preview": "external-value",
      "explanation": "external-value"
    }
  },
  {
    "scope": "subagent",
    "id": "external-value",
    "label": "External value",
    "description": "An explicitly bound value for this agent",
    "group": "extensions",
    "sources": [
      "local_source_observation"
    ],
    "examples": [
      "42"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "source_unavailable"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "local_state"
      ],
      "measurement_scope": "subagent",
      "requirements": [],
      "setup": [
        "claude-statusline source list"
      ]
    },
    "capabilities": {
      "formats": [
        "number_format",
        "labels",
        "icons"
      ],
      "visibility": [
        "always"
      ],
      "link": false,
      "source": "external",
      "preview": "external-value",
      "explanation": "external-value"
    }
  },
  {
    "scope": "main",
    "id": "github-pr",
    "label": "GitHub PR",
    "description": "Explicitly refreshed GitHub pull request",
    "group": "extensions",
    "sources": [
      "local_source_observation"
    ],
    "examples": [
      "GitHub PR: #42 · APPROVED"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "source_unavailable"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "local_state"
      ],
      "measurement_scope": "local",
      "requirements": [],
      "setup": [
        "claude-statusline source list"
      ]
    },
    "capabilities": {
      "formats": [
        "labels",
        "icons"
      ],
      "visibility": [
        "always"
      ],
      "link": true,
      "source": "github",
      "preview": "github-pr",
      "explanation": "github-pr"
    }
  },
  {
    "scope": "main",
    "id": "github-ci",
    "label": "GitHub CI",
    "description": "Explicitly refreshed GitHub checks",
    "group": "extensions",
    "sources": [
      "local_source_observation"
    ],
    "examples": [
      "GitHub CI: passed"
    ],
    "default_position": null,
    "minimum_version": null,
    "format_options": [
      "colors",
      "palette",
      "separator-style"
    ],
    "excludes": [],
    "unavailable_reasons": [
      "source_unavailable"
    ],
    "default_enabled": false,
    "minimum_version_status": "unknown",
    "guidance": {
      "source_kinds": [
        "local_state"
      ],
      "measurement_scope": "local",
      "requirements": [],
      "setup": [
        "claude-statusline source list"
      ]
    },
    "capabilities": {
      "formats": [
        "labels",
        "icons"
      ],
      "visibility": [
        "always"
      ],
      "link": true,
      "source": "github",
      "preview": "github-ci",
      "explanation": "github-ci"
    }
  }
];
