/** Canonical editor protocol and static descriptors. Emit Mod copies with the TS resource generator. */
import { THEME_IDS } from "../editor/themes.js";
import { LANGUAGES } from "../i18n/registry.js";
import type { Language } from "../i18n/registry.js";
import { MAIN_ITEM_IDS as generatedMAIN_ITEM_IDS, SUBAGENT_ITEM_IDS as generatedSUBAGENT_ITEM_IDS, PRESETS as generatedPRESETS } from "./generated-catalog.js";
import type { BackupRestoreReview, StorageActionResult, StorageInventory } from './storage.js';
export * from './storage.js';
export const PROTOCOL_VERSION = 37 as const;
export const DIAGNOSTIC_PATH_MAX_CODE_POINTS = 4096;
export const SCOPE_LABEL_TEXT_MAX_CODE_POINTS = 64;
export const EDITOR_SHORTCUTS_SCHEMA_VERSION = 2 as const;
export const EDITOR_SHORTCUTS_FILENAME = 'statusline-shortcuts.json';
export const ITEM_DEFAULTS = {"label": null, "icon": null, "priority": 50, "max_width": null, "formatting": {}, "foreground": null, "background": null, "visibility": "always", "visibility_threshold": 70};
export const VISIBILITY_ITEMS = {"main": {"git": "git-dirty", "git-changes": "git-dirty", "active-agents": "nonzero", "task-progress": "nonzero", "context-used": "used-at-least", "context-remaining": "used-at-least", "five-hour-limit": "used-at-least", "weekly-limit": "used-at-least", "spend-limit": "used-at-least"}, "subagent": {"context-used": "used-at-least", "context-remaining": "used-at-least"}} as const;
export const GUIDANCE_KEYS = {"source_kinds": ["configuration", "official_input", "local_git", "local_system", "transcript", "local_state", "lifecycle", "native_timing", "live_metrics", "telemetry"], "scopes": ["main", "main_context", "session", "all_sessions", "task", "subagent", "subagent_context", "repository", "local", "latest_request"], "requirements": ["observed_field", "subagent_rows", "agent_context", "configured_effort", "agent_effort_optional", "git_repository", "git_upstream", "git_base", "pull_request", "worktree_session", "usage_records", "task_observation", "native_timing", "complete_waits", "live_metrics", "owned_agents", "checklist_events", "tool_events", "complete_stream", "request_coverage", "existing_telemetry", "gateway", "gateway_284", "valid_window", "warm_cache", "fast_mode", "thinking", "agent_mode", "vim_mode", "context_observation", "cost_rate"]} as const;
export const POWERLINE_FIELDS = [
  { key: "powerline.row_background_gradient", label: "Continuous row background", group: "Appearance", kind: "text", choices: [], minimum: 0, maximum: 256, nullable: true },
  {
    "key": "powerline.padding",
    "label": "Block padding",
    "group": "Appearance",
    "kind": "choice",
    "choices": [
      "none",
      "left",
      "right",
      "both"
    ],
    "minimum": 0,
    "maximum": 10000,
    "nullable": false
  },
  {
    "key": "powerline.separator",
    "label": "Block separator",
    "group": "Appearance",
    "kind": "choice",
    "choices": [
      "arrow",
      "slash",
      "bar",
      "none"
    ],
    "minimum": 0,
    "maximum": 10000,
    "nullable": false
  },
  {
    "key": "powerline.start_cap",
    "label": "Start decoration",
    "group": "Appearance",
    "kind": "boolean",
    "choices": [],
    "minimum": 0,
    "maximum": 10000,
    "nullable": false
  },
  {
    "key": "powerline.end_cap",
    "label": "End decoration",
    "group": "Appearance",
    "kind": "boolean",
    "choices": [],
    "minimum": 0,
    "maximum": 10000,
    "nullable": false
  },
  {
    "key": "powerline.color_mode",
    "label": "Block colors across lines",
    "group": "Appearance",
    "kind": "choice",
    "choices": [
      "semantic",
      "continuous",
      "restart"
    ],
    "minimum": 0,
    "maximum": 10000,
    "nullable": false
  }
] as const;
export const SCOPE_LABEL_FIELDS = [
  { key: "scope_label_style.text", label: "Main session label text", group: "Appearance",
    kind: "text", choices: [], minimum: 0, maximum: SCOPE_LABEL_TEXT_MAX_CODE_POINTS, nullable: true },
  { key: "scope_label_style.foreground", label: "Main session label foreground", group: "Appearance",
    kind: "text", choices: [], minimum: 0, maximum: 10000, nullable: true },
  { key: "scope_label_style.background", label: "Main session label Powerline background", group: "Appearance",
    kind: "text", choices: [], minimum: 0, maximum: 10000, nullable: true },
] as const;
export const EDITOR_FIELDS = {
  "global": [
    {
      "key": "theme",
      "label": "Statusline theme",
      "group": "Appearance",
      "kind": "choice",
      "choices": THEME_IDS,
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    ...SCOPE_LABEL_FIELDS,
    {
      "key": "powerline_glyph",
      "label": "Powerline separator",
      "group": "Appearance",
      "kind": "choice",
      "choices": [
        "ascii",
        "powerline"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    ...POWERLINE_FIELDS,
    {
      "key": "statusline_language",
      "label": "Statusline language (save with display settings)",
      "group": "Appearance",
      "kind": "choice",
      "choices": LANGUAGES,
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "metrics.branch_diff_base_ref",
      "label": "Branch diff base (inherit = auto)",
      "group": "Git metrics",
      "kind": "text",
      "choices": [],
      "minimum": 0,
      "maximum": 10000,
      "nullable": true
    },
    {
      "key": "formatting.model_name",
      "label": "Model Name",
      "group": "Formatting",
      "kind": "choice",
      "choices": [
        "original",
        "short"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "formatting.number_format",
      "label": "Number Format",
      "group": "Formatting",
      "kind": "choice",
      "choices": [
        "legacy",
        "compact",
        "full",
        "grouped"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "formatting.labels",
      "label": "Labels",
      "group": "Formatting",
      "kind": "choice",
      "choices": [
        "legacy",
        "short",
        "off"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "formatting.icons",
      "label": "Icons",
      "group": "Formatting",
      "kind": "choice",
      "choices": [
        "legacy",
        "unicode",
        "ascii",
        "off",
        "featured",
        "rich",
        "compact"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "formatting.allowance",
      "label": "Allowance",
      "group": "Formatting",
      "kind": "choice",
      "choices": [
        "remaining",
        "used"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "formatting.reset_format",
      "label": "Reset Format",
      "group": "Formatting",
      "kind": "choice",
      "choices": [
        "countdown",
        "time",
        "datetime"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "formatting.reset_timezone",
      "label": "Reset Timezone",
      "group": "Formatting",
      "kind": "choice",
      "choices": [
        "local",
        "UTC"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "formatting.thresholds.enabled",
      "label": "Threshold colors",
      "group": "Risk colors",
      "kind": "boolean",
      "choices": [],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "formatting.thresholds.warning",
      "label": "Warning (%)",
      "group": "Risk colors",
      "kind": "integer",
      "choices": [],
      "minimum": 0,
      "maximum": 100,
      "nullable": false
    },
    {
      "key": "formatting.thresholds.critical",
      "label": "Critical (%)",
      "group": "Risk colors",
      "kind": "integer",
      "choices": [],
      "minimum": 0,
      "maximum": 100,
      "nullable": false
    },
    {
      "key": "subagents.visibility",
      "label": "Visible agents",
      "group": "Subagent visibility",
      "kind": "choice",
      "choices": [
        "all",
        "running"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "subagents.hide_completed",
      "label": "Hide completed",
      "group": "Subagent visibility",
      "kind": "boolean",
      "choices": [],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "subagents.row_limit",
      "label": "Agent row limit",
      "group": "Subagent visibility",
      "kind": "integer",
      "choices": [],
      "minimum": 0,
      "maximum": 10000,
      "nullable": true
    },
    {
      "key": "subagents.task_max_width",
      "label": "Task text width",
      "group": "Subagent visibility",
      "kind": "integer",
      "choices": [],
      "minimum": 2,
      "maximum": 10000,
      "nullable": true
    }
  ],
  "item": [
    {
      "key": "foreground",
      "label": "Foreground (inherit/default/ansi:N/#RRGGBB)",
      "group": "Item colors",
      "kind": "text",
      "choices": [],
      "minimum": 0,
      "maximum": 10000,
      "nullable": true
    },
    {
      "key": "background",
      "label": "Background (inherit/default/ansi:N/#RRGGBB)",
      "group": "Item colors",
      "kind": "text",
      "choices": [],
      "minimum": 0,
      "maximum": 10000,
      "nullable": true
    },
    {
      "key": "visibility",
      "label": "Visibility rule",
      "group": "Conditional visibility",
      "kind": "choice",
      "choices": [
        "always",
        "git-dirty",
        "nonzero",
        "used-at-least"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "visibility_threshold",
      "label": "Minimum used (%)",
      "group": "Conditional visibility",
      "kind": "integer",
      "choices": [],
      "minimum": 0,
      "maximum": 100,
      "nullable": false
    },
    {
      "key": "label",
      "label": "Label (inherit = default)",
      "group": "Item format",
      "kind": "text",
      "choices": [],
      "minimum": 0,
      "maximum": 10000,
      "nullable": true
    },
    {
      "key": "icon",
      "label": "Icon (inherit = default)",
      "group": "Item format",
      "kind": "text",
      "choices": [],
      "minimum": 0,
      "maximum": 10000,
      "nullable": true
    },
    {
      "key": "priority",
      "label": "Priority",
      "group": "Item fitting",
      "kind": "integer",
      "choices": [],
      "minimum": 0,
      "maximum": 100,
      "nullable": false
    },
    {
      "key": "max_width",
      "label": "Maximum width",
      "group": "Item fitting",
      "kind": "integer",
      "choices": [],
      "minimum": 2,
      "maximum": 10000,
      "nullable": true
    },
    {
      "key": "model_name",
      "label": "Model Name",
      "group": "Item format",
      "kind": "choice",
      "choices": [
        "inherit",
        "original",
        "short"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "number_format",
      "label": "Number Format",
      "group": "Item format",
      "kind": "choice",
      "choices": [
        "inherit",
        "legacy",
        "compact",
        "full",
        "grouped"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "labels",
      "label": "Labels",
      "group": "Item format",
      "kind": "choice",
      "choices": [
        "inherit",
        "legacy",
        "short",
        "off"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "icons",
      "label": "Icons",
      "group": "Item format",
      "kind": "choice",
      "choices": [
        "inherit",
        "legacy",
        "unicode",
        "ascii",
        "off",
        "featured",
        "rich",
        "compact"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "allowance",
      "label": "Allowance",
      "group": "Item format",
      "kind": "choice",
      "choices": [
        "inherit",
        "remaining",
        "used"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "reset_format",
      "label": "Reset Format",
      "group": "Item format",
      "kind": "choice",
      "choices": [
        "inherit",
        "countdown",
        "time",
        "datetime"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    },
    {
      "key": "reset_timezone",
      "label": "Reset Timezone",
      "group": "Item format",
      "kind": "choice",
      "choices": [
        "inherit",
        "local",
        "UTC"
      ],
      "minimum": 0,
      "maximum": 10000,
      "nullable": false
    }
  ]
} as const;
export const PRESETS = generatedPRESETS;
export const FORMAT_CHOICES = {"model_name": ["original", "short"], "number_format": ["legacy", "compact", "full", "grouped"], "labels": ["legacy", "short", "off"], "icons": ["legacy", "unicode", "ascii", "off", "featured", "rich", "compact"], "allowance": ["remaining", "used"], "reset_format": ["countdown", "time", "datetime"], "reset_timezone": ["local", "UTC"]} as const;
export const FORMAT_DEFAULTS = {"model_name": "original", "number_format": "legacy", "labels": "legacy", "icons": "legacy", "allowance": "remaining", "reset_format": "countdown", "reset_timezone": "local", "thresholds": {"enabled": false, "warning": 70, "critical": 90}} as const;
export type MainItemId = typeof MAIN_ITEM_IDS[number];
export type SubagentItemId = typeof SUBAGENT_ITEM_IDS[number];
export type Palette = "default" | "ansi";
export type Theme = typeof THEME_VALUES[number];
export type PowerlineGlyph = "ascii" | "powerline";
export type VisibilityRule = "always" | "git-dirty" | "nonzero" | "used-at-least";
export type DirectoryStyle = "full" | "home" | "project-relative" | "basename";
export type SeparatorStyle = "classic" | "compact" | "powerline";
export type ScopeLabels = "off" | "when-subagents" | "always";

export function isScopeLabelText(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 2 * SCOPE_LABEL_TEXT_MAX_CODE_POINTS &&
    [...value].length <= SCOPE_LABEL_TEXT_MAX_CODE_POINTS &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value);
}
export type StatuslineLanguage = Language;
export type Scope = "main" | "subagent";
export type UnavailableReason = "not_observed" | "unsupported_host" | "unknown_host_version" | "source_unavailable" | "condition_not_met" | "runtime_disabled" | "native_timing_disabled" | "wait_coverage_missing" | "stale" | "incomplete" | "ambiguous_owner" | "observed_only" | "missing_stream" | "synthetic_response" | "abnormal_clock" | "inconsistent_request" | "request_join_unavailable";
export const MAIN_ITEM_IDS = generatedMAIN_ITEM_IDS;
export const SUBAGENT_ITEM_IDS = generatedSUBAGENT_ITEM_IDS;
export const PALETTE_VALUES = ["default", "ansi"] as const;
export const THEME_VALUES = THEME_IDS;
export const POWERLINE_GLYPH_VALUES = ["ascii", "powerline"] as const;
export const VISIBILITY_RULE_VALUES = ["always", "git-dirty", "nonzero", "used-at-least"] as const;
export const DIRECTORY_STYLE_VALUES = ["full", "home", "project-relative", "basename"] as const;
export const SEPARATOR_STYLE_VALUES = ["classic", "compact", "powerline"] as const;
export const SCOPE_LABELS_VALUES = ["off", "when-subagents", "always"] as const;
export const STATUSLINE_LANGUAGE_VALUES = LANGUAGES;
export const UNAVAILABLE_REASON_VALUES = ["not_observed", "unsupported_host", "unknown_host_version", "source_unavailable", "condition_not_met", "runtime_disabled", "native_timing_disabled", "wait_coverage_missing", "stale", "incomplete", "ambiguous_owner", "observed_only", "missing_stream", "synthetic_response", "abnormal_clock", "inconsistent_request", "request_join_unavailable"] as const;
export const OPERATIONS = ['storage_inventory', 'storage_cleanup', 'backup_review', 'backup_restore', 'review_reuse', 'package_execute_start', 'package_execute_detach', 'package_execute_status', 'package_cleanup_review', 'package_cleanup_apply', 'source_inspect', 'source_bindings_review', 'source_bindings_cleanup', 'source_draft', 'package_status', 'package_review_start', 'package_review_status', 'package_review_cancel', 'sources_read', 'sources_apply', 'source_review', 'source_context', 'source_refresh', 'source_status', 'source_release', 'source_cancel', 'source_diagnose', 'describe', 'read', 'preview', 'apply', 'import', 'export', 'preset', 'read_ui_preferences', 'set_ui_language', 'read_editor_shortcuts', 'set_editor_shortcuts', 'review_import', 'explain', 'diagnose', 'diagnose_file', 'profiles_read', 'profiles_apply', 'profile_import', 'profile_export', 'task_details'] as const;
export type Operation = typeof OPERATIONS[number];
export interface ItemGuidance {
  source_kinds: string[];
  measurement_scope: string;
  requirements: string[];
  setup: string[];
}
export interface CatalogItem {
  scope: Scope;
  id: string;
  label: string;
  description: string;
  group: string;
  sources: string[];
  examples: string[];
  default_position: number | null;
  minimum_version: string | null;
  format_options: string[];
  excludes: string[];
  unavailable_reasons: UnavailableReason[];
  default_enabled: boolean;
  minimum_version_status: "verified" | "unknown";
  guidance: ItemGuidance;
  capabilities?: ItemCapability;
}
export interface ItemCapability {
  indicator?: boolean;
  formats: string[];
  visibility: string[];
  link: boolean;
  source: 'none' | 'external' | 'github';
  preview: string;
  explanation: string;
}
export interface ChoiceOptions {
  choices: (string | boolean)[];
}
export interface RangeOptions {
  minimum: number;
  maximum: number;
}
export interface RefreshOptions {
  minimum: number;
  maximum: number;
  special: "event";
}
export interface ConfigurationOptions {
  colors: ChoiceOptions;
  palette: ChoiceOptions;
  theme: ChoiceOptions;
  "powerline-glyph": ChoiceOptions;
  "powerline-row-background-gradient": ChoiceOptions;
  "powerline-padding": ChoiceOptions;
  "powerline-separator": ChoiceOptions;
  "powerline-start-cap": ChoiceOptions;
  "powerline-end-cap": ChoiceOptions;
  "powerline-color-mode": ChoiceOptions;
  "directory-style": ChoiceOptions;
  "separator-style": ChoiceOptions;
  "scope-labels": ChoiceOptions;
  "statusline-language": ChoiceOptions;
  "subagent-statusline": ChoiceOptions;
  padding: RangeOptions;
  "refresh-interval": RefreshOptions;
  "hide-vim-mode-indicator": ChoiceOptions;
}
export const POWERLINE_OPTIONS = Object.fromEntries(POWERLINE_FIELDS.map(field => [
  field.key.replaceAll('.', '-').replaceAll('_', '-'),
  { choices: field.kind === 'boolean' ? [true, false] : [...field.choices] },
])) as Pick<ConfigurationOptions, 'powerline-row-background-gradient' | 'powerline-padding' | 'powerline-separator' | 'powerline-start-cap' | 'powerline-end-cap' | 'powerline-color-mode'>;
export interface Capabilities {
  host_version: string | null;
  subagent_rows: "unknown" | "supported" | "unsupported";
  native_mod: "unknown" | "unverified" | "unsupported";
  native_mod_loaded: null;
  data_observation: "not_observed";
}
export interface ThresholdDraft {
  enabled: boolean;
  warning: number;
  critical: number;
}
export interface FormattingDraft {
  model_name: "original" | "short";
  number_format: "legacy" | "compact" | "full" | "grouped";
  labels: "legacy" | "short" | "off";
  icons: typeof FORMAT_CHOICES.icons[number];
  allowance: "remaining" | "used";
  reset_format: "countdown" | "time" | "datetime";
  reset_timezone: "local" | "UTC";
  thresholds: ThresholdDraft;
}
export type GradientDraft = string[];
export interface ItemOptionsDraft {
  foreground_gradient?: GradientDraft | null;
  background_gradient?: GradientDraft | null;
  presentation?: "numeric" | "bar" | "adaptive";
  bar_width?: number;
  cost_rate_basis?: 'session' | 'api';
  effort_fallback?: 'off' | 'session';
  bar_style?: "auto" | "unicode" | "ascii";
  link?: 'off' | 'auto' | 'on';
  label: string | null;
  icon: string | null;
  priority: number;
  max_width: number | null;
  formatting: Record<string, string>;
  foreground: string | null;
  background: string | null;
  visibility: VisibilityRule;
  visibility_threshold: number;
}
export interface InstanceDraft {
  source?: SourceReference;
  id: string;
  type_id: string;
  enabled: boolean;
  options: ItemOptionsDraft;
  text: string | null;
}
export interface GroupDraft {
  id: string; member_ids: string[]; primary_id: string; link_visibility: boolean; shared_powerline: boolean;
}
export interface AlignmentRef { kind: 'instance' | 'group'; id: string }
export interface AlignmentDraft { id: string; columns: AlignmentRef[][] }
export interface LayoutDraft {
  alignments?: AlignmentDraft[];
  mode: "auto" | "explicit";
  rows: string[][];
}
export interface SubagentDraft {
  groups: GroupDraft[];
  enabled: boolean;
  instances: InstanceDraft[];
  visibility: "all" | "running";
  hide_completed: boolean;
  row_limit: number | null;
  task_max_width: number | null;
}
export interface MetricsDraft {
  branch_diff_base_ref: string | null;
}
export interface PowerlineDraft {
  row_background_gradient?: GradientDraft | null;
  padding: "none" | "left" | "right" | "both";
  separator: "arrow" | "slash" | "bar" | "none";
  start_cap: boolean;
  end_cap: boolean;
  color_mode: "semantic" | "continuous" | "restart";
}
export interface ScopeLabelStyle {
  text: string | null;
  foreground: string | null;
  background: string | null;
}
export interface DisplayDraft {
  groups: GroupDraft[];
  schema_version: 19;
  statusline_language: StatuslineLanguage;
  instances: InstanceDraft[];
  use_colors: boolean;
  palette: Palette;
  theme: Theme;
  powerline_glyph: PowerlineGlyph;
  powerline: PowerlineDraft;
  directory_style: DirectoryStyle;
  separator_style: SeparatorStyle;
  scope_labels: ScopeLabels;
  scope_label_style: ScopeLabelStyle;
  subagents: SubagentDraft;
  formatting: FormattingDraft;
  layout: LayoutDraft;
  metrics: MetricsDraft;
}
export interface HostDraft {
  padding: number;
  refresh_interval: number | "event";
  hide_vim_mode_indicator: boolean;
}
export interface Draft {
  display: DisplayDraft;
  host: HostDraft;
}
export interface Foreground {
  kind: "rgb" | "ansi";
  value: string | number;
}
export interface Span {
  link?: string;
  text: string;
  bold: boolean;
  foreground: Foreground | null;
  background: Foreground | null;
}

/** Machine-local source authorization is never part of a portable display. */
export interface SourceReference { binding: string | null; hint: string }
export type SourceKind = 'json' | 'github' | 'command';
export const SOURCE_REGISTRY_VERSION = 4 as const;
export interface SourceScope { project: string | null; session: string | null; agent: string | null }
export interface SourceContext extends SourceScope { branch: string | null; head: string | null }
export interface SourceSettings {
  path?: string;
  pointer?: string;
  observed_at_pointer?: string;
  unit?: string;
  executable?: string;
  args?: string[];
  cwd?: string;
  input?: Record<string, string>;
  output?: 'json' | 'text';
  timeout_ms?: number;
  host?: string;
  repository?: string;
  branch?: string | null;
  account?: string;
  pr?: number | null;
}
export interface SourceDefinition {
  id: string; name: string; kind: SourceKind; scope: SourceScope;
  ttl_seconds: number; settings: SourceSettings; enabled: boolean; revision: string;
}
export interface SourceBinding { id: string; source_id: string }
export interface AutomaticPolicy { source_id: string; enabled: boolean; review_revision: string; interval_seconds: number; auth_revision: string }
export interface AutomaticStatus { state: 'off' | 'waiting' | 'running' | 'backoff' | 'paused'; reason: string; next_at: string | null; last_attempt: string | null; last_success: string | null; interval_seconds: number }
export interface SourceRegistry { version: 2 | 3 | typeof SOURCE_REGISTRY_VERSION; sources: SourceDefinition[]; bindings: SourceBinding[]; automatic: AutomaticPolicy[] }
export interface SourcesResult extends SourceRegistry { revision: string }
export type SourceState = 'valid' | 'missing' | 'partial' | 'error' | 'unsupported';
export interface SourceObservation {
  version: 1; source_id: string; source_revision: string; context: SourceContext;
  observed_at: string | null; state: SourceState; reason: string;
  value: string | number | boolean | null; unit: string | null;
  fields?: Record<string, string | number | boolean | null>;
  checks?: SourceCheck[];
  execution?: SourceExecutionResult;
  identity?: { host: string; repository: string; account: string; auth_revision: string };
}
export interface SourceView {
  source_id: string | null; name: string; state: SourceState | 'disabled' | 'unbound' | 'mismatch';
  reason: string; observed_at: string | null; freshness: 'current' | 'stale' | 'unknown';
  value: string | number | boolean | null; unit: string | null;
  /** Partial observations can contain a value or fall back to an earlier success. */
  value_origin?: 'current' | 'last_success';
  fields?: Record<string, string | number | boolean | null>;
}
export interface SourceJob {
  version: 3 | 4; id: string; source_id: string; source_revision: string; owner: string; trigger: 'manual' | 'automatic'; identity: string;
  consumers: { owner: string; expires_at: string }[];
  context: SourceContext; started_at: string; deadline_at: string;
  state: 'running' | 'completed' | 'failed' | 'cancelled'; reason: string;
  result?: SourceExecutionResult | null;
}
export interface SourceExecutionResult { finished_at: string; duration_ms: number; exit_code: number | null; reason: string; summary: string }
export interface SourceCheck { name: string; state: string; bucket: string; url: string | null }
export interface SourceInspection {
  source: SourceDefinition; view: SourceView; automatic: AutomaticStatus; jobs: SourceJob[];
  last_success: string | null; checks: SourceCheck[]; checks_observed_at: string | null; checks_context: SourceContext | null;
  offset: number; total: number;
}
export interface BindingReview {
  revision: string; rows: { id: string; source_id: string; references: string[]; duplicate: boolean; removable: boolean }[];
  offset: number; total: number; uncertain: boolean;
}
export interface SourceReview { source: SourceDefinition; review_revision: string }
export interface SourceMutationResult extends SourcesResult { binding?: SourceReference; backup_dir: string | null }
export interface PreviewResult {
  sample: true;
  scenario?: string;
  main: Span[][];
  subagents: Span[][];
}
export const SAMPLE_REASONS = ['sample_group_hidden','sample_visible','sample_empty','sample_condition_hidden','sample_truncated','sample_priority_omitted','sample_width_omitted','sample_row_hidden','sample_spacer'] as const;
export type SampleReason = typeof SAMPLE_REASONS[number];
export const EXPLAIN_REASONS = ['collector_session_unobserved','diagnostic_input_missing_session','alignment_active','alignment_collapsed','cost_rate_session','cost_rate_api','indicator_bar','source_bound','source_unbound','configured_on','configured_off','scope_disabled','installation_owned','installation_absent','installation_foreign','installation_unknown','unknown_host_version','host_supported','unsupported_host','host_requirement_unknown','collector_unknown','native_timing_on','native_timing_off','live_metrics_on','live_metrics_off','actual_not_observed'] as const;
export interface ExplainReason { code: string; origin: 'configuration' | 'local_configuration' | 'host_capability' | 'unknown'; }
export interface InstanceSample { row_id: string; outcome: SampleReason; truncated: boolean; style_reasons?:StyleDecision[]; }
export interface ExplainInstance {
  id: string; type_id: string; enabled: boolean;
  reasons: ExplainReason[];
  samples: InstanceSample[];
}
export interface ExplainResult {
  sample: true;
  scope: Scope;
  width: number;
  actual_availability: 'not_observed';
  preview: PreviewResult;
  instances: ExplainInstance[];
}
export const LAYOUT_REASONS = ['group_hidden','visible','empty','condition_hidden','priority_omitted','width_omitted','row_hidden','spacer'] as const;
export type LayoutReason = typeof LAYOUT_REASONS[number];
export const STYLE_REASONS = ['adaptive_label_shortened','adaptive_bar_shortened','adaptive_numeric','row_background_gradient','row_gradient_overridden','colors_disabled','background_gradient_requires_powerline','group_background_owned','threshold_warning','threshold_critical','color_quantized','contrast_protected'] as const;
export interface StyleDecision {code: typeof STYLE_REASONS[number];owner_id:string|null}
export interface InstanceLayout { row_id: string; outcome: LayoutReason; truncated: boolean; style_reasons?:StyleDecision[]; }
export const EVIDENCE_STATUSES = ['observed','not_observed','invalid_field','source_unavailable','association_unavailable','session_mismatch','prompt_mismatch','stale','partial','collector_off','input_only','newer_than_input','unsupported_host','no_misses','unidentified'] as const;
export type EvidenceStatus = typeof EVIDENCE_STATUSES[number];
export interface DiagnosticEvidence {
  source: string;
  scope: string;
  status: EvidenceStatus;
  observed_at: string | null;
  freshness: 'current' | 'stale' | 'unknown' | 'newer_than_input';
  fields: { path: string; status: 'observed' | 'not_observed' | 'invalid_field' }[];
}
export interface DiagnoseInstance {
  id: string; type_id: string; enabled: boolean;
  reasons: ExplainReason[];
  evidence: DiagnosticEvidence[];
  rows: InstanceLayout[];
}
export type ScopeLabelCondition = 'active' | 'inactive' | 'unknown' | 'rows_hidden';
export interface DiagnoseResult {
  sample: false;
  scope: Scope;
  scope_label_condition?: ScopeLabelCondition;
  width: number;
  source: string;
  observed_at: string | null;
  diagnosed_at: string;
  session_id: string | null;
  prompt_id: string | null;
  host_version: string | null;
  include_local: boolean;
  configuration?: ResolvedConfiguration;
  output: { id: string; spans: Span[] }[];
  instances: DiagnoseInstance[];
  host_fields: {
    worktree: { session_name: string | null; git_name: string | null; selected_source: string | null };
    cache_miss: { status: string; causes: string[]; last_miss_at: number | null; tools_added: number | null; tools_removed: number | null; system_char_delta: number | null };
  };
}
export interface LocalizedMessage {
  key: string;
  params: Record<string, unknown>;
  fallback: string;
}
export interface UiPreferencesResult {
  schema_version: 1;
  ui_language: StatuslineLanguage;
  warning: LocalizedMessage | null;
}

export const SHORTCUT_GROUPS = {
  editor: [
    'save', 'finish', 'close', 'reload',
    'retry-preview', 'history', 'undo', 'redo',
  ],
  components: [
    'add-item', 'copy-item', 'remove-item', 'toggle-item',
    'move-left', 'move-right', 'item-details', 'search',
    'category', 'close-picker',
  ],
  tools: [
    'quick-setup', 'profiles', 'groups', 'sources',
    'diagnose', 'preview-scenario', 'preview-width', 'preview-row',
    'show-host-preferences', 'apply-host-preferences', 'event-refresh',
  ],
  review: [
    'close-history', 'compare-saved', 'export-draft', 'discard-to-saved',
    'accept-repair', 'accept-import', 'cancel-import', 'select-import',
    'full-import',
  ],
  managers: [
    'apply-color', 'reload-profiles', 'reload-sources', 'save-source',
    'close-reuse', 'accept-reuse', 'reuse-references', 'reuse-layout',
    'reuse-sources', 'close-packages', 'refresh-package', 'reload-packages',
    'cancel-package-review', 'pause-progress',
  ],
  tasks: [
    'close-tasks', 'reload-tasks', 'task-identity', 'task-search',
    'task-evidence', 'task-filter',
  ],
} as const;

export type EditorSurface = 'terminal' | 'native';
export type ShortcutScope = 'shared' | EditorSurface;
export type ShortcutAction = typeof SHORTCUT_GROUPS[keyof typeof SHORTCUT_GROUPS][number];
export type ShortcutOverrides = Partial<Record<ShortcutAction, string | null>>;

/** Top-level actions are shared. A missing per-editor entry inherits, null uses the local preset. */
export type ShortcutBindings = Partial<Record<ShortcutAction, string>> & Partial<Record<EditorSurface, ShortcutOverrides>>;

export interface ShortcutDocument {
  schema_version: 1 | typeof EDITOR_SHORTCUTS_SCHEMA_VERSION;
  bindings: ShortcutBindings;
}

export interface EditorShortcutsResult extends ShortcutDocument {
  revision: string | null;
  warning: LocalizedMessage | null;
}
export interface ProtocolError {
  code: string;
  message: string;
  localization: LocalizedMessage | null;
}
export interface ReadResult {
  draft: Draft;
  revision: string;
  installed: boolean;
  installation: Record<string, unknown>;
  capabilities: Capabilities;
  backend_version: string;
  configuration?: ResolvedConfiguration;
  target_summary?: ConfigurationTargetSummary;
}
export type ConfigTarget = { kind: "user" } | { kind: "profile"; id: string } | { kind: "project"; path: string };
export interface DisplayProfile { id: string; name: string; display: DisplayDraft }
export interface ProjectBinding { root: string; profile_id: string }
export interface ProfileCollection { version: 1; profiles: DisplayProfile[]; bindings: ProjectBinding[] }
export interface ResolvedConfiguration {
  target: ConfigTarget;
  profile_id: string | null;
  profile_name: string | null;
  project_root: string | null;
  reason: string;
  shared_projects: string[];
}
export const SHARED_HOST_SETTING_FIELDS = ['padding', 'refreshInterval', 'hideVimModeIndicator'] as const;
/** Editing a saved display and resolving what a project renders are independent. */
export interface ConfigurationTargetSummary {
  config_dir: string;
  user_default_path: string;
  editing: Omit<ResolvedConfiguration, 'reason' | 'shared_projects'>;
  project: (Omit<ResolvedConfiguration, 'target' | 'shared_projects'> & { path: string }) | null;
  shared_host_fields: typeof SHARED_HOST_SETTING_FIELDS;
  display_effect: 'next_refresh' | 'after_integration';
}
export interface ProfileProjectReview { root: string; bindings: ProjectBinding[]; revision: string }
export interface ProfilesResult extends ProfileCollection {
  revision: string;
  changed?: boolean;
  backup_dir?: string | null;
  project_review?: ProfileProjectReview;
}
export interface ProfileImportResult { name: string; display: DisplayDraft }
export interface TaskEvidence {
  source: string;
  scope: string;
  status: string;
  observed_at: string | null;
  freshness: "current" | "stale" | "unknown" | "newer_than_input";
}
export interface TaskAgentDetail {
  id: string;
  parent_id: string | null;
  name: string | null;
  status: string | null;
  evidence: TaskEvidence[];
}
export interface TaskDetails {
  version: 1;
  session_id: string;
  prompt_id: string | null;
  captured_at: string;
  status: string | null;
  phase: string | null;
  elapsed_seconds: number | null;
  active_seconds: number | null;
  progress: { completed: number; total: number } | null;
  agents: TaskAgentDetail[];
  evidence: TaskEvidence[];
  limitations: string[];
}
export interface PackageControl { executable: string; args: string[]; config_dir: string }
export interface PackageExecution {
  version: 1; id: string; transaction_id: string | null; action: PackageReviewRequest['action']; prefix: string;
  state: 'running' | 'complete' | 'failed' | 'interrupted'; stage: string; started_at: string; updated_at: string;
  finished_at: string | null; error: string | null; running: boolean | null;
  results: { package: boolean | null; integration: boolean | null; configuration: boolean | null };
  integration_progress?: PackageIntegrationProgress;
  control: PackageControl;
}
export interface PackageCleanupReview {
  version: 1; revision: string; prefix: string; offset: number; total: number; uncertain: boolean;
  rows: { id: string; removable: boolean; reasons: string[]; version: string | null }[];
}
export const PACKAGE_BUILD_STATES = ['verified', 'unverified', 'conflict'] as const;
export const PACKAGE_LOCATION_SOURCES = ['explicit', 'npm-default', 'running', 'path', 'claude'] as const;
export const PACKAGE_LOCATION_STATES = ['verified', 'empty', 'unverified', 'ignored'] as const;
export const PACKAGE_PLUGIN_ACTIONS = [
  'stage-resources', 'remove-resources', 'validate', 'register-marketplace', 'refresh-marketplace', 'remove-marketplace',
  'install', 'uninstall', 'update', 'configure', 'enable', 'disable', 'verify',
] as const;
export const PACKAGE_PLUGIN_STAGE_STATES = ['installed', 'disabled', 'plugin-disabled', 'suspended', 'blocked', 'skipped'] as const;
export type PackagePluginAction = typeof PACKAGE_PLUGIN_ACTIONS[number];
export type PackagePluginStageState = typeof PACKAGE_PLUGIN_STAGE_STATES[number];
export interface PackageIntegrationProgress {
  files: string[];
  backups: string[];
  plugins: { plugin: string; state: PackagePluginStageState; completed: PackagePluginAction[] }[];
}
export interface PackagePluginReview {
  plugin: string;
  requested: boolean;
  hostDisabled: boolean;
  compatibility: 'compatible' | 'suspended' | 'unknown';
  registration: 'present' | 'absent' | 'unverified';
  source: 'current' | 'different' | 'absent' | 'unverified';
  cache: 'current' | 'different' | 'absent' | 'unverified';
  loadedAt: number | null;
  usedAt: number | null;
  actions: PackagePluginAction[];
}
export interface PackageTargetBuild {
  state: typeof PACKAGE_BUILD_STATES[number];
  inventory_sha256: string | null;
}
export interface PackageLocationEvidence {
  source: typeof PACKAGE_LOCATION_SOURCES[number];
  prefix: string | null;
  entry: string | null;
  state: typeof PACKAGE_LOCATION_STATES[number];
}
export interface PackageSharedBinding {
  config_dir: string;
  node: string;
  entry: string;
  backend_version: string;
}
export interface PackageInstallationEvidence extends PackageTargetBuild {
  node: string;
  bound_node: string | null;
  registry: string | null;
  integrity: string | null;
  locations: PackageLocationEvidence[];
  shared_bindings: PackageSharedBinding[];
  shared_bindings_verified: boolean;
  shared_bindings_unavailable?: string[];
  shared_bindings_detached?: string[];
  shared_bindings_incomplete?: boolean;
  migration_needed: boolean;
  plugins?: PackagePluginReview[];
}
export interface PackageIntegrationReview {
  files: string[];
  settings_fields: string[];
  backups: string[];
  plugins: string[];
  collection: string[];
  restart_required: boolean;
  host_verified: boolean;
  plugin_reviews?: PackagePluginReview[];
}
/** Read-only package inspection. These views do not grant installation authority. */
export interface PackageStatus {
  execution?: PackageExecution | null;
  installation?: PackageInstallationEvidence;
  version: 1;
  backend_version: string;
  captured_at: string;
  revision: string;
  prefix: string | null;
  entry: string | null;
  config_dir: string;
  current: string | null;
  previous: string | null;
  channel: 'latest' | 'beta' | null;
  node_version: string;
  host: string | null;
  compatible: boolean;
  reasons: string[];
  pending: PackageHistoryRow | null;
  history: PackageHistoryRow[];
  offset: number;
  total: number;
}
export interface PackageHistoryRow {
  id: string;
  version: string | null;
  created: string | null;
  stage: string;
  backup: 'verified' | 'missing' | 'invalid';
  running: boolean | null;
}
export interface PackageReviewRequest {
  action: 'check' | 'update' | 'rollback' | 'recover-package' | 'restore-config';
  prefix: string;
  expected_revision: string;
  target: string | null;
  channel: 'latest' | 'beta' | null;
  backup_id: string | null;
  expected_integrity: string | null;
  /** A client with this capability can review build identity and integration evidence. */
  installation_details?: true;
}
export interface PackageReviewView {
  action: PackageReviewRequest['action'];
  current: string | null;
  target: string | null;
  prefix: string;
  entry: string | null;
  config_dir: string;
  channel: 'latest' | 'beta' | null;
  registry: string | null;
  integrity: string | null;
  node_engine: string | null;
  host: string | null;
  artifact_verified: boolean;
  compatible: boolean;
  reasons: string[];
  configuration_conflicts: string[];
  backup_id: string | null;
  files: string[];
  installation?: PackageInstallationEvidence;
  target_build?: PackageTargetBuild;
  unchanged?: boolean;
  replace_build?: boolean;
  changes?: PackageIntegrationReview;
}
export interface PackageReviewJob {
  version: 1;
  id: string;
  owner: string;
  state: 'running' | 'complete' | 'failed' | 'cancelled';
  started_at: string;
  finished_at: string | null;
  request: PackageReviewRequest;
  review: PackageReviewView | null;
  error: string | null;
}
export interface EditorField {
  key: string;
  label: string;
  group: string;
  kind: "choice" | "boolean" | "integer" | "text";
  choices: string[];
  minimum: number;
  maximum: number;
  nullable: boolean;
}
export interface PresetDescription {
  purpose_key: string;
  requirements_key: string;
  example: boolean;
  id: string;
  label: string;
  rows: string[][];
  layout_mode: "auto" | "explicit";
}
export interface TransferResult {
  draft: Draft;
}
export interface ImportChange {
  section: "main" | "subagent" | "formatting" | "layout" | "language" | "host";
  kind: "add" | "remove" | "enable" | "disable" | "reorder" | "change";
  scope: Scope | null;
  item_id: string | null;
  path: string[];
  before: unknown;
  after: unknown;
  label: LocalizedMessage;
}
export interface ImportReviewResult {
  draft: Draft;
  changes: ImportChange[];
}
export type ReuseRequest = { kind: 'style'; scope: Scope; from_scope: Scope; from_id: string; to_ids: string[]; fields: string[] }
  | { kind: 'groups'; scope: Scope; group_ids: string[]; references: 'review' | 'expand' | 'exclude'; explicit: boolean };
export interface ReuseReviewResult extends ImportReviewResult {
  mappings: { instances: Record<string, string>; groups: Record<string, string>; alignments: Record<string, string> };
  dependencies: string[]; unresolved: { scope: Scope; id: string; hint: string }[]; blocked: string[];
}
export interface ExportResult {
  path: string;
}
export interface DescribeResult {
  catalog: CatalogItem[];
  options: ConfigurationOptions;
  capabilities: Capabilities;
  backend_version: string;
  operations: string[];
  formatting_options: Record<string, string[]>;
  presets: PresetDescription[];
  editor_fields: Record<string, EditorField[]>;
}
export interface ApplyResult extends ReadResult {
  changed: boolean;
  backup_dir: string | null;
}
export interface ResultMap {
  storage_inventory: StorageInventory;
  storage_cleanup: StorageActionResult;
  backup_review: BackupRestoreReview;
  backup_restore: StorageActionResult;
  package_execute_detach: PackageExecution;
  package_execute_start: PackageExecution;
  package_execute_status: PackageExecution;
  package_cleanup_review: PackageCleanupReview;
  package_cleanup_apply: PackageCleanupReview;
  package_status: PackageStatus;
  package_review_start: PackageReviewJob;
  package_review_status: PackageReviewJob;
  package_review_cancel: PackageReviewJob;
  sources_read: SourcesResult;
  sources_apply: SourceMutationResult;
  source_inspect: SourceInspection;
  source_bindings_review: BindingReview;
  source_bindings_cleanup: BindingReview;
  source_draft: { revision: string };
  source_review: SourceReview;
  source_context: SourceContext;
  source_refresh: SourceJob;
  source_status: SourceJob;
  source_release: SourceJob;
  source_cancel: SourceJob;
  source_diagnose: { source: SourceDefinition; view: SourceView; jobs: SourceJob[]; automatic: AutomaticStatus };
  describe: DescribeResult;
  read: ReadResult;
  preview: PreviewResult;
  explain: ExplainResult;
  diagnose: DiagnoseResult;
  diagnose_file: DiagnoseResult;
  apply: ApplyResult;
  import: TransferResult;
  review_import: ImportReviewResult;
  review_reuse: ReuseReviewResult;
  export: ExportResult;
  preset: TransferResult;
  read_ui_preferences: UiPreferencesResult;
  set_ui_language: UiPreferencesResult;
  read_editor_shortcuts: EditorShortcutsResult;
  set_editor_shortcuts: EditorShortcutsResult;
  profiles_read: ProfilesResult;
  profiles_apply: ProfilesResult;
  profile_import: ProfileImportResult;
  profile_export: ExportResult;
  task_details: TaskDetails;
}
export type ResultFor<O extends Operation> = ResultMap[O];
export interface Request {
  protocol_version: typeof PROTOCOL_VERSION;
  operation: Operation;
  payload: unknown;
}
export type Result = ResultMap[Operation];
export type Response = { protocol_version: typeof PROTOCOL_VERSION; result: Result } | { protocol_version: typeof PROTOCOL_VERSION; error: ProtocolError };
