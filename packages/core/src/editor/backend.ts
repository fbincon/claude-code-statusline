import { isPackageResult } from './package-validation.js';
import { isStorageResult } from './storage-validation.js';
import { isShortcutDocument, readShortcutBindings, shortcutSchema } from './shortcut-map.js';
import { isScenario } from './preview-settings.js';
import { validAlignments } from './alignments.js';
import { GRADIENT_KEYS, validGradient } from './gradients.js';
import { validCostRateOptions } from './cost-rate.js';
import { validEffortFallback } from './effort-fallback.js';
import { validGroups } from './groups.js';
import { INDICATOR_KEYS, validIndicatorOptions } from './indicators.js';
import { STYLE_REASONS, SAMPLE_REASONS, EXPLAIN_REASONS, LAYOUT_REASONS, EVIDENCE_STATUSES } from '../contracts/ui.js';
import { text as localizedText } from '../i18n/messages.js';
/** Protocol parsing only. Host calls stay in the hooks entry for static analysis. */
import {
  PROTOCOL_VERSION, OPERATIONS, EDITOR_SHORTCUTS_SCHEMA_VERSION, SHARED_HOST_SETTING_FIELDS,
  MAIN_ITEM_IDS,
  SUBAGENT_ITEM_IDS,
  PALETTE_VALUES, THEME_VALUES, POWERLINE_GLYPH_VALUES,
  DIRECTORY_STYLE_VALUES,
  SEPARATOR_STYLE_VALUES,
  SCOPE_LABELS_VALUES, isScopeLabelText,
  STATUSLINE_LANGUAGE_VALUES,
  UNAVAILABLE_REASON_VALUES,
  FORMAT_CHOICES, PRESETS, EDITOR_FIELDS, POWERLINE_FIELDS, GUIDANCE_KEYS, ITEM_DEFAULTS,
} from '../contracts/ui.js';
import type {
  Capabilities,
  CatalogItem,
  ConfigurationOptions,
  Draft,
  Operation,
  ResultFor,
  Span,
} from '../contracts/ui.js';
import { validColor, visibilityChoices } from './appearance.js';
import { isSourceResult } from './source-validation.js';
import { isLocalizedText } from '../i18n/messages.js';
import type { LocalizedText } from '../i18n/messages.js';

export class BackendError extends Error {
  constructor(
    public readonly code: string,
    message: string | LocalizedText,
    public readonly localization: LocalizedText | null = typeof message === 'string' ? null : message,
  ) {
    super(typeof message === 'string' ? message : message.fallback);
  }
}

function fileErrno(error: unknown): number | undefined {
  if (!(error instanceof BackendError) || error.code !== 'io_error') return undefined;
  const errno = /^\[Errno (\d+)\]/u.exec(error.message);
  return errno ? Number(errno[1]) : undefined;
}

export function isFileExistsError(error: unknown): boolean {
  return fileErrno(error) === 17 || error instanceof BackendError && error.code === 'io_error' &&
    error.localization?.key === 'errors.transfer.export_exists';
}

export function fileActionFailure(error: unknown): LocalizedText {
  if (error instanceof BackendError && error.localization) return error.localization;
  switch (fileErrno(error)) {
    case 1: case 13: return localizedText('history.file_permission');
    case 2: return localizedText('history.file_missing');
    case 17: return localizedText('history.file_exists');
    default: return localizedText('history.failed', { detail: error instanceof Error ? error.message : String(error) });
  }
}

export function processFailure(error: unknown): BackendError {
  if (error instanceof BackendError) return error;
  const message =
    error instanceof Error
      ? error.message
      : 'The backend process could not run.';
  const timedOut =
    error instanceof Error &&
    (error.name === 'TimeoutError' || /timed?\s*out|timeout/i.test(message));
  return new BackendError(
    timedOut ? 'backend_timeout' : 'backend_process',
    message,
  );
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(): never {
  throw new BackendError(
    'invalid_backend_result',
    localizedText("native.lib.backend.the_backend_returned_an_invalid_configuration_result"),
  );
}

function exact(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => key in value)
  );
}

function text(value: unknown): value is string {
  return typeof value === 'string' && !/[\p{Cc}\p{Cs}]/u.test(value);
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(text);
}

function selection(value: unknown, ids: readonly string[]): value is string[] {
  return (
    strings(value) &&
    value.every((id) => ids.includes(id)) &&
    new Set(value).size === value.length
  );
}

function range(value: unknown, min: number, max: number, nullable = false): boolean {
  return (nullable && value === null) ||
    (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max);
}

function formatOverrides(value: unknown): boolean {
  if (!object(value)) return false;
  return Object.entries(value).every(([key, v]) =>
    key in FORMAT_CHOICES && typeof v === 'string' &&
    (FORMAT_CHOICES[key as keyof typeof FORMAT_CHOICES] as readonly string[]).includes(v));
}

function itemOptions(value: unknown, ids: readonly string[], scope: "main" | "subagent"): boolean {
  if (!object(value)) return false;
  return Object.entries(value).every(([id, option]) => ids.includes(id) && object(option) &&
    exact(option, [...GRADIENT_KEYS.filter(key => Object.hasOwn(option, key)), 'label', 'icon', 'priority', 'max_width', 'formatting', 'foreground', 'background', 'visibility', 'visibility_threshold', ...(option.link !== undefined ? ['link'] : []), ...INDICATOR_KEYS.filter(key => Object.hasOwn(option, key)), ...['cost_rate_basis', 'effort_fallback'].filter(key => Object.hasOwn(option, key))]) && (option.link === undefined || ['off','auto','on'].includes(String(option.link))) &&
    (option.label === null || (text(option.label) && [...option.label].length <= 256)) &&
    (option.icon === null || (text(option.icon) && [...option.icon].length <= 256)) &&
    GRADIENT_KEYS.every(key => option[key] === undefined || id !== 'spacer' && validGradient(option[key])) && validIndicatorOptions(option, scope, id) && validCostRateOptions(option, scope, id) && validEffortFallback(option, scope, id) && range(option.priority, 0, 100) && range(option.max_width, 2, 10000, true) &&
    formatOverrides(option.formatting) && validColor(option.foreground) && validColor(option.background) &&
    typeof option.visibility === "string" && visibilityChoices(scope, id).includes(option.visibility) &&
    range(option.visibility_threshold, 0, 100));
}

function formatting(value: unknown): boolean {
  if (!object(value) || !exact(value, [...Object.keys(FORMAT_CHOICES), 'thresholds'])) return false;
  const { thresholds, ...choices } = value;
  return formatOverrides(choices) && object(thresholds) &&
    exact(thresholds, ['enabled', 'warning', 'critical']) &&
    typeof thresholds.enabled === 'boolean' && range(thresholds.warning, 0, 100) &&
    range(thresholds.critical, 0, 100) && Number(thresholds.warning) < Number(thresholds.critical);
}

function scopeLabelStyle(value: unknown): boolean {
  if (!object(value) || !exact(value, ['text', 'foreground', 'background'])) return false;
  return (value.text === null || isScopeLabelText(value.text) && value.text.trim().length > 0) &&
    validColor(value.foreground) && validColor(value.background);
}

function instanceList(value: unknown, ids: readonly string[], scope: "main" | "subagent"): value is import('../contracts/ui.js').InstanceDraft[] {
  if (!Array.isArray(value)) return false;
  const seen = new Set<string>();
  return value.every(node => {
    if (!object(node) || !exact(node,['id','type_id','enabled','options','text', ...(node.source !== undefined ? ['source'] : [])]) || node.source !== undefined && (!object(node.source) || !exact(node.source,['binding','hint']) || !(node.source.binding === null || text(node.source.binding)) || !text(node.source.hint)) ||
        typeof node.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(node.id) || seen.has(node.id) ||
        typeof node.type_id !== 'string' || !ids.includes(node.type_id) || typeof node.enabled !== 'boolean' ||
        !itemOptions({[node.type_id]: node.options},ids,scope)) return false;
    seen.add(node.id);
    const option = node.options as Record<string,unknown>;
    if (node.type_id === 'spacer') {
      if (JSON.stringify(option) !== JSON.stringify(ITEM_DEFAULTS)) {
        if (Object.entries(ITEM_DEFAULTS).some(([key,v]) => JSON.stringify(option[key]) !== JSON.stringify(v))) return false;
      }
    }
    if (['text','spacer'].includes(node.type_id) && (option.visibility !== 'always' || Object.keys(option.formatting as object).length)) return false;
    return node.type_id === 'text' ? text(node.text) && [...node.text].length <= 256 : node.text === null;
  });
}

export function isDraft(value: unknown): value is Draft {
  if (
    !object(value) ||
    !exact(value, ['display', 'host']) ||
    !object(value.display) ||
    !object(value.host)
  )
    return false;
  const d = value.display;
  const h = value.host;
  if (
    !exact(d, [
      'schema_version', 'groups',
      'statusline_language',
      'instances',
      'use_colors',
      'palette', 'theme', 'powerline_glyph', 'powerline',
      'directory_style',
      'separator_style',
      'scope_labels', 'scope_label_style',
      'subagents',
      'formatting', 'layout', 'metrics',
    ]) ||
    !exact(h, ['padding', 'refresh_interval', 'hide_vim_mode_indicator'])
  )
    return false;
  if (
    d.schema_version !== 19 ||
    !scopeLabelStyle(d.scope_label_style) ||
    !object(d.powerline) || !exact(d.powerline, POWERLINE_FIELDS.filter(f => f.key !== 'powerline.row_background_gradient' || Object.hasOwn(d.powerline as object, 'row_background_gradient')).map(f => f.key.slice(10))) ||
    !POWERLINE_FIELDS.every(f => f.kind === 'text' ? validGradient((d.powerline as Record<string, unknown>)[f.key.slice(10)] ?? null) : f.kind === 'boolean' ? typeof (d.powerline as Record<string, unknown>)[f.key.slice(10)] === 'boolean' :
      (f.choices as readonly unknown[]).includes((d.powerline as Record<string, unknown>)[f.key.slice(10)])) ||
    !THEME_VALUES.some(x => x === d.theme) || !POWERLINE_GLYPH_VALUES.some(x => x === d.powerline_glyph) ||
    !STATUSLINE_LANGUAGE_VALUES.some((x) => x === d.statusline_language) ||
    !object(d.metrics) || !exact(d.metrics, ['branch_diff_base_ref']) ||
    !(d.metrics.branch_diff_base_ref === null || (text(d.metrics.branch_diff_base_ref) && [...d.metrics.branch_diff_base_ref].length <= 256 &&
      d.metrics.branch_diff_base_ref.length > 0 && !/[\s]|^-/.test(d.metrics.branch_diff_base_ref))) ||
    !formatting(d.formatting) ||
    typeof d.use_colors !== 'boolean' ||
    !instanceList(d.instances, MAIN_ITEM_IDS, "main") ||
    !PALETTE_VALUES.some((x) => x === d.palette) ||
    !DIRECTORY_STYLE_VALUES.some((x) => x === d.directory_style) ||
    !SEPARATOR_STYLE_VALUES.some((x) => x === d.separator_style) ||
    !SCOPE_LABELS_VALUES.some((x) => x === d.scope_labels)
  )
    return false;
  const sub = d.subagents;
  if (
    !object(sub) ||
    !exact(sub, ['enabled', 'instances', 'groups', 'visibility', 'hide_completed', 'row_limit', 'task_max_width']) ||
    !['all', 'running'].includes(String(sub.visibility)) ||
    typeof sub.hide_completed !== 'boolean' || !range(sub.row_limit, 0, 10000, true) ||
    !range(sub.task_max_width, 2, 10000, true) ||
    typeof sub.enabled !== 'boolean' ||
    !instanceList(sub.instances, SUBAGENT_ITEM_IDS, "subagent")
  )
    return false;
  if (sub.instances.filter(i => i.type_id === 'spacer').length > 1) return false;
  const ids = d.instances.map(i=>i.id);
  const spacers = new Set(d.instances.filter(i=>i.type_id==='spacer').map(i=>i.id));
  const layout = d.layout;
  if (!object(layout) || !exact(layout, ['mode', 'rows', ...(Object.hasOwn(layout, 'alignments') ? ['alignments'] : [])]) ||
      !['auto', 'explicit'].includes(String(layout.mode)) || !Array.isArray(layout.rows) ||
      !layout.rows.every((r) => selection(r, ids) && r.length > 0 && r.filter(id => spacers.has(id)).length <= 1) ||
      (layout.mode === 'auto' ? layout.rows.length !== 0 || spacers.size > 0 :
        JSON.stringify(layout.rows.flat()) !== JSON.stringify(ids))) return false;
  if (!validGroups(d.groups, d.instances, layout as unknown as import('../contracts/ui.js').LayoutDraft) || !validGroups(sub.groups, sub.instances)) return false;
  if (!validAlignments(layout.alignments, layout as unknown as import('../contracts/ui.js').LayoutDraft, d.instances, d.groups)) return false;
  // Exclusions come from describe; the backend remains the final draft validator.
  return (
    typeof h.padding === 'number' &&
    Number.isInteger(h.padding) &&
    h.padding >= 0 &&
    h.padding <= 32 &&
    typeof h.hide_vim_mode_indicator === 'boolean' &&
    (h.refresh_interval === 'event' ||
      (typeof h.refresh_interval === 'number' &&
        Number.isInteger(h.refresh_interval) &&
        h.refresh_interval >= 1 &&
        h.refresh_interval <= 3600))
  );
}

export function isSpan(value: unknown): value is Span {
  if (!object(value) || !text(value.text) || typeof value.bold !== 'boolean')
    return false;
  return [value.foreground, value.background].every(color =>
    color === null ||
    (object(color) &&
      ((color.kind === 'rgb' && typeof color.value === 'string' && /^#[0-9a-f]{6}$/i.test(color.value)) ||
       (color.kind === 'ansi' && typeof color.value === 'number' && Number.isInteger(color.value) &&
        color.value >= 0 && color.value <= 255))));
}

function isCapabilities(value: unknown): value is Capabilities {
  return (
    object(value) &&
    (value.host_version === null || text(value.host_version)) &&
    ['unknown', 'supported', 'unsupported'].includes(
      String(value.subagent_rows),
    ) &&
    ['unknown', 'unverified', 'unsupported'].includes(
      String(value.native_mod),
    ) &&
    value.native_mod_loaded === null &&
    value.data_observation === 'not_observed'
  );
}

function isGuidance(value: unknown): boolean {
  return object(value) && selection(value.source_kinds, GUIDANCE_KEYS.source_kinds) && value.source_kinds.length > 0 &&
    GUIDANCE_KEYS.scopes.some(scope => scope === value.measurement_scope) &&
    selection(value.requirements, GUIDANCE_KEYS.requirements) && strings(value.setup);
}

function isImportChange(value: unknown): boolean {
  if (!object(value) || !exact(value, ['section', 'kind', 'scope', 'item_id', 'path', 'before', 'after', 'label']) ||
      !['main','subagent','formatting','layout','language','host'].includes(String(value.section)) ||
      !['add','remove','enable','disable','reorder','change'].includes(String(value.kind)) ||
      !(value.scope === null || value.scope === 'main' || value.scope === 'subagent') ||
      !strings(value.path) || !value.path.length || value.path.length > 8 ||
      !['display','host'].includes(value.path[0]!) || !isLocalizedText(value.label)) return false;
  if (value.item_id !== null && (typeof value.item_id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(value.item_id))) return false;
  if (value.kind === 'enable' || value.kind === 'disable')
    return value.item_id !== null && value.before === (value.kind === 'disable') && value.after === (value.kind === 'enable');
  if (value.kind === 'add' || value.kind === 'remove')
    return value.item_id !== null && (value.kind === 'add' ? value.before === null && object(value.after) : object(value.before) && value.after === null);
  if (value.kind === 'reorder')
    return value.item_id === null && strings(value.before) && strings(value.after) &&
      new Set(value.before).size === value.before.length && new Set(value.after).size === value.after.length &&
      value.before.length === value.after.length && value.before.every(id => (value.after as string[]).includes(id));
  return true;
}

function isCatalog(value: unknown): value is CatalogItem[] {
  if (
    !Array.isArray(value) ||
    value.length !== MAIN_ITEM_IDS.length + SUBAGENT_ITEM_IDS.length
  )
    return false;
  const seen = new Set<string>();
  return value.every((item) => {
    if (
      !object(item) ||
      !text(item.id) ||
      !text(item.label) ||
      !text(item.description) ||
      !text(item.group) ||
      !strings(item.sources) ||
      !strings(item.examples) ||
      !strings(item.format_options) ||
      !strings(item.unavailable_reasons) ||
      !isGuidance(item.guidance) ||
      typeof item.default_enabled !== 'boolean' ||
      !(item.minimum_version === null || text(item.minimum_version)) ||
      !(
        item.default_position === null ||
        (typeof item.default_position === 'number' &&
          Number.isInteger(item.default_position) &&
          item.default_position >= 0)
      ) ||
      item.default_enabled !== (item.default_position !== null) ||
      item.minimum_version_status !==
        (item.minimum_version ? 'verified' : 'unknown')
    )
      return false;
    const ids =
      item.scope === 'main'
        ? MAIN_ITEM_IDS
        : item.scope === 'subagent'
          ? SUBAGENT_ITEM_IDS
          : [];
    const key = `${item.scope}:${item.id}`;
    if (
      !ids.some((id) => id === item.id) ||
      !selection(item.excludes, ids) ||
      item.excludes.includes(item.id) ||
      seen.has(key)
    )
      return false;
    seen.add(key);
    return item.unavailable_reasons.every((reason) =>
      UNAVAILABLE_REASON_VALUES.some((known) => known === reason),
    );
  });
}

function isOptions(value: unknown): value is ConfigurationOptions {
  if (!object(value)) return false;
  const choices: Record<string, readonly (string | boolean)[]> = {
    colors: [true, false],
    palette: PALETTE_VALUES,
    theme: THEME_VALUES,
    "powerline-glyph": POWERLINE_GLYPH_VALUES,
    ...Object.fromEntries(POWERLINE_FIELDS.map(f => [f.key.replaceAll('.', '-').replaceAll('_', '-'), f.kind === 'boolean' ? [true, false] : f.choices])),
    'directory-style': DIRECTORY_STYLE_VALUES,
    'separator-style': SEPARATOR_STYLE_VALUES,
    'scope-labels': SCOPE_LABELS_VALUES,
    'statusline-language': STATUSLINE_LANGUAGE_VALUES,
    'subagent-statusline': [true, false],
    'hide-vim-mode-indicator': [true, false],
  };
  for (const [key, allowed] of Object.entries(choices)) {
    const option = value[key];
    if (
      !object(option) ||
      !Array.isArray(option.choices) ||
      option.choices.length !== allowed.length ||
      new Set(option.choices).size !== option.choices.length ||
      !option.choices.every((choice) => allowed.includes(choice))
    )
      return false;
  }
  for (const [key, minimum, maximum] of [
    ['padding', 0, 32],
    ['refresh-interval', 1, 3600],
  ] as const) {
    const option = value[key];
    if (
      !object(option) ||
      option.minimum !== minimum ||
      option.maximum !== maximum
    )
      return false;
    if (key === 'refresh-interval' && option.special !== 'event') return false;
  }
  return true;
}

export function requestText(
  operation: Operation,
  payload: unknown = {},
): string {
  return JSON.stringify({
    protocol_version: PROTOCOL_VERSION,
    operation,
    payload,
  });
}

/** The retained package execution record still uses its version 1 result. */
export const RETAINED_STATUS_PROTOCOL = 36;

interface BackendOutput {
  exitCode: number;
  stdout: string;
  stderr: string;
  isStdoutTruncated?: boolean;
}

export function parseResponse<O extends Operation>(
  operation: O,
  process: BackendOutput,
): ResultFor<O> {
  return parseVersionedResponse(operation, process, PROTOCOL_VERSION);
}

/** Only an explicitly rejected progress read can be repeated at a verified
 * retained entry. Full editor traffic and mutations stay on their protocol. */
export async function readRetainedExecutionStatus(
  payload: unknown,
  exchange: (stdin: string) => Promise<BackendOutput>,
  verifyAgain: () => Promise<void>,
): Promise<ResultFor<'package_execute_status'>> {
  const operation = 'package_execute_status';
  const response = await exchange(requestText(operation, payload));
  try {
    return parseResponse(operation, response);
  } catch (error) {
    if (!(error instanceof BackendError && error.code === 'protocol_mismatch') ||
        !previousProtocolRefusal(response)) throw error;
  }
  await verifyAgain();
  const previous = await exchange(JSON.stringify({ protocol_version: RETAINED_STATUS_PROTOCOL, operation, payload }));
  return parseVersionedResponse(operation, previous, RETAINED_STATUS_PROTOCOL);
}

function previousProtocolRefusal(output: BackendOutput): boolean {
  if (output.exitCode !== 2 || output.isStdoutTruncated) return false;
  try {
    parseVersionedResponse('package_execute_status', output, RETAINED_STATUS_PROTOCOL);
  } catch (error) {
    return error instanceof BackendError && error.code === 'unsupported_protocol';
  }
  return false;
}

function parseVersionedResponse<O extends Operation>(
  operation: O,
  process: BackendOutput,
  protocol: number,
): ResultFor<O> {
  if (process.isStdoutTruncated) {
    throw new BackendError(
      'backend_output_truncated',
      localizedText("native.lib.backend.the_backend_json_was_truncated_by_the_host"),
    );
  }
  let response: unknown;
  try {
    response = JSON.parse(process.stdout);
  } catch {
    const message =
      process.exitCode !== 0
        ? `The backend exited with status ${process.exitCode}.`
        : 'The backend did not return complete JSON.';
    throw new BackendError(
      process.exitCode !== 0 ? 'backend_exit' : 'invalid_backend_json',
      localizedText("native.lib.backend.check_the_bound_backend_executable_and_reinstall_matching", {message: message}),
    );
  }
  if (!object(response) || response.protocol_version !== protocol) {
    throw new BackendError(
      'protocol_mismatch',
      localizedText("native.lib.backend.the_frontend_and_backend_protocol_versions_do_not"),
    );
  }
  if (
    'error' in response === 'result' in response ||
    !exact(response, [
      'protocol_version',
      'error' in response ? 'error' : 'result',
    ])
  )
    fail();
  if ('error' in response) {
    if (
      !object(response.error) ||
      !exact(response.error, ['code', 'message', ...('localization' in response.error ? ['localization'] : [])]) ||
      !text(response.error.code) ||
      typeof response.error.message !== 'string' ||
      !(!('localization' in response.error) || response.error.localization === null || isLocalizedText(response.error.localization))
    )
      fail();
    throw new BackendError(response.error.code, response.error.message, isLocalizedText(response.error.localization) ? response.error.localization : null);
  }
  if (process.exitCode !== 0) {
    throw new BackendError(
      'backend_exit',
      localizedText("native.lib.backend.the_backend_exited_with_status", {exitCode: process.exitCode}),
    );
  }
  const result = response.result;
  if (!object(result)) fail();
  if (operation === 'read_ui_preferences' || operation === 'set_ui_language') {
    if (!exact(result, ['schema_version', 'ui_language', 'warning']) || result.schema_version !== 1 ||
        !STATUSLINE_LANGUAGE_VALUES.some(language => language === result.ui_language) ||
        !(result.warning === null || isLocalizedText(result.warning))) fail();
  } else if (operation === 'read_editor_shortcuts' || operation === 'set_editor_shortcuts') {
    const bindings = result.bindings;
    if (!exact(result, ['schema_version', 'bindings', 'revision', 'warning']) ||
        result.schema_version !== 1 && result.schema_version !== EDITOR_SHORTCUTS_SCHEMA_VERSION ||
        !object(bindings) ||
        !(result.revision === null ? result.schema_version === 1 && !Object.keys(bindings).length
          : typeof result.revision === 'string' && result.revision.length === 64 && /^[a-f0-9]{64}$/u.test(result.revision)) ||
        !(result.warning === null || operation === 'read_editor_shortcuts' && isLocalizedText(result.warning))) fail();
    const skipped = isLocalizedText(result.warning) && result.warning.key === 'shortcuts.ignored-bindings'
      ? result.warning.params.keys : undefined;
    if (operation === 'read_editor_shortcuts' && result.schema_version === 1 && (result.warning === null || typeof skipped === 'string')) {
      const decoded = readShortcutBindings(bindings, typeof skipped === 'string' ? skipped.split(', ') : []);
      if (!decoded) fail();
      result.bindings = decoded.bindings;
      result.warning = decoded.warning ?? result.warning;
    } else {
      const document = { schema_version: result.schema_version, bindings };
      if (!isShortcutDocument(document) || skipped !== undefined) fail();
      if (operation === 'set_editor_shortcuts' &&
          (shortcutSchema(document.bindings) !== result.schema_version || !Object.keys(bindings).length && result.revision !== null)) fail();
    }
  } else if (operation === 'read' || operation === 'apply') {
    if (result.configuration !== undefined && !isConfiguration(result.configuration)) fail();
    if (result.target_summary !== undefined && !isTargetSummary(result.target_summary, result.installed)) fail();
    if (
      !isDraft(result.draft) ||
      typeof result.revision !== 'string' ||
      !/^[0-9a-f]{64}$/.test(result.revision) ||
      typeof result.installed !== 'boolean' ||
      !object(result.installation) ||
      !isCapabilities(result.capabilities) ||
      !text(result.backend_version) ||
      !result.backend_version
    )
      fail();
    if (
      operation === 'apply' &&
      (typeof result.changed !== 'boolean' ||
        !(result.backup_dir === null || typeof result.backup_dir === 'string'))
    )
      fail();
  } else if (operation === 'review_reuse') {
    if (!exact(result, ['draft','changes','mappings','dependencies','unresolved','blocked']) || !isDraft(result.draft) || !Array.isArray(result.changes) || !result.changes.every(isImportChange) ||
      !object(result.mappings) || !exact(result.mappings,['instances','groups','alignments']) || !Object.values(result.mappings).every(m => object(m) && Object.entries(m).every(([key,value]) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/u.test(key) && typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/u.test(value))) ||
      !strings(result.dependencies) || !strings(result.blocked) || !Array.isArray(result.unresolved) || !result.unresolved.every(v => object(v) && exact(v,['scope','id','hint']) && ['main','subagent'].includes(String(v.scope)) && text(v.id) && text(v.hint))) fail();
  } else if (operation === 'review_import') {
    if (!exact(result, ['draft','changes']) || !isDraft(result.draft) || !Array.isArray(result.changes) || !result.changes.every(isImportChange)) fail();
  } else if (operation === 'import' || operation === 'preset') {
    if (!isDraft(result.draft)) fail();
  } else if (operation.startsWith('storage_') || operation.startsWith('backup_')) {
    if (!isStorageResult(operation, result)) fail();
  } else if (operation.startsWith('package_')) {
    if (!isPackageResult(operation,result)) fail();
  } else if (operation.startsWith('source')) {
    if (!isSourceResult(operation,result)) fail();
  } else if (operation === 'profiles_read' || operation === 'profiles_apply') {
    if (!isProfiles(result) || operation === 'profiles_apply' && (typeof result.changed !== 'boolean' || !(result.backup_dir === null || text(result.backup_dir)))) fail();
  } else if (operation === 'profile_import') {
    if (!exact(result, ['name','display']) || !text(result.name) || !displayDraft(result.display)) fail();
  } else if (operation === 'task_details') {
    if (!isTaskDetails(result)) fail();
  } else if (operation === 'export' || operation === 'profile_export') {
    if (!text(result.path) || !result.path) fail();
  } else if (operation === 'explain') {
    if (!exact(result,['sample','scope','width','actual_availability','preview','instances']) || result.sample!==true ||
        !['main','subagent'].includes(String(result.scope)) || !Number.isInteger(result.width) || Number(result.width)<2 || Number(result.width)>10000 || result.actual_availability!=='not_observed' ||
        !object(result.preview) || result.preview.scenario!==undefined&&!isScenario(result.preview.scenario) || result.preview.sample!==true || !Array.isArray(result.preview.main) || !Array.isArray(result.preview.subagents) ||
        ![...result.preview.main,...result.preview.subagents].every(row=>Array.isArray(row)&&row.every(isSpan)) ||
        !Array.isArray(result.instances) || result.instances.length>10000) fail();
    const ids=new Set<string>();
    for(const item of result.instances as unknown[]) {
      if(!object(item)||!exact(item,['id','type_id','enabled','reasons','samples'])||!text(item.id)||ids.has(item.id)||!text(item.type_id)||typeof item.enabled!=='boolean'||!Array.isArray(item.reasons)||!Array.isArray(item.samples)) fail();
      ids.add(item.id as string);
      if(!item.reasons.every((reason:unknown)=>object(reason)&&exact(reason,['code','origin'])&&EXPLAIN_REASONS.includes(reason.code as typeof EXPLAIN_REASONS[number])&&['configuration','local_configuration','host_capability','unknown'].includes(String(reason.origin)))) fail();
      if(!item.samples.every((row:unknown)=>object(row)&&exact(row,['row_id','outcome','truncated',...(row.style_reasons!==undefined?['style_reasons']:[])])&&text(row.row_id)&&SAMPLE_REASONS.includes(row.outcome as typeof SAMPLE_REASONS[number])&&typeof row.truncated==='boolean'&&validStyleReasons(row.style_reasons))) fail();
    }
  } else if (operation === 'diagnose'||operation==='diagnose_file') {
    if (!isDiagnosis(result)) fail();
  } else if (operation === 'preview') {
    if (
      result.sample !== true || result.scenario!==undefined&&!isScenario(result.scenario) ||
      !Array.isArray(result.main) ||
      !Array.isArray(result.subagents) ||
      ![...result.main, ...result.subagents].every(
        (row) => Array.isArray(row) && row.every(isSpan),
      )
    )
      fail();
  } else if (operation === 'describe') {
    if (
      !text(result.backend_version) ||
      !result.backend_version ||
      !isOptions(result.options) ||
      !isCapabilities(result.capabilities) ||
      !selection(result.operations, OPERATIONS) ||
      result.operations.length !== OPERATIONS.length ||
      JSON.stringify(result.editor_fields) !== JSON.stringify(EDITOR_FIELDS) ||
      JSON.stringify(result.presets) !== JSON.stringify(PRESETS) ||
      !object(result.formatting_options) ||
      JSON.stringify(result.formatting_options) !== JSON.stringify(FORMAT_CHOICES) ||
      !isCatalog(result.catalog)
    )
      fail();
  }
  return result as unknown as ResultFor<O>;
}

function displayDraft(display: unknown): boolean {
  return isDraft({ display, host: { padding: 0, refresh_interval: 'event', hide_vim_mode_indicator: false } });
}
function isConfigTarget(target: unknown): boolean {
  return object(target) && (target.kind === 'user' && exact(target, ['kind']) ||
    target.kind === 'profile' && exact(target, ['kind', 'id']) && text(target.id) ||
    target.kind === 'project' && exact(target, ['kind', 'path']) && text(target.path));
}
const selectionFields = ['profile_id', 'profile_name', 'project_root'] as const;
function selectionInfo(value: Record<string, unknown>): boolean {
  return selectionFields.every(k => value[k] === null || text(value[k]));
}
function isConfiguration(value: unknown): boolean {
  return object(value) && exact(value, ['target', ...selectionFields, 'reason', 'shared_projects']) &&
    isConfigTarget(value.target) && selectionInfo(value) && text(value.reason) && strings(value.shared_projects);
}
function isTargetSummary(value: unknown, installed: unknown): boolean {
  if (!object(value) || !exact(value, ['config_dir', 'user_default_path', 'editing', 'project', 'shared_host_fields', 'display_effect']) ||
    !text(value.config_dir) || !value.config_dir || !text(value.user_default_path) || !value.user_default_path ||
    !object(value.editing) || !exact(value.editing, ['target', ...selectionFields]) || !isConfigTarget(value.editing.target) ||
    !selectionInfo(value.editing) || !selection(value.shared_host_fields, SHARED_HOST_SETTING_FIELDS) ||
    value.shared_host_fields.length !== SHARED_HOST_SETTING_FIELDS.length ||
    value.display_effect !== (installed === true ? 'next_refresh' : 'after_integration')) return false;
  const { project } = value;
  return project === null || object(project) && exact(project, ['path', ...selectionFields, 'reason']) &&
    text(project.path) && Boolean(project.path) && selectionInfo(project) &&
    ['profile', 'unbound', 'path_unavailable', 'missing_profile', 'ambiguous_binding', 'invalid_collection'].includes(String(project.reason));
}
function isProfiles(value: Record<string, unknown>): boolean {
  if (value.version !== 1 || !text(value.revision) || !/^[a-f0-9]{64}$/u.test(value.revision) ||
      !Array.isArray(value.profiles) || !Array.isArray(value.bindings) || value.profiles.length > 128 || value.bindings.length > 512) return false;
  const ids = new Set<string>(), names = new Set<string>(), roots = new Map<string, string>();
  const valid = value.profiles.every(p => {
    if (!object(p) || !exact(p,['id','name','display']) || !text(p.id) || !text(p.name) || ids.has(p.id) || names.has(p.name) || !displayDraft(p.display)) return false;
    ids.add(p.id); names.add(p.name); return true;
  }) && value.bindings.every(b => {
    if (!object(b) || !exact(b,['root','profile_id']) || !text(b.root) || !text(b.profile_id) || roots.has(b.root)) return false;
    roots.set(b.root, b.profile_id); return true;
  });
  const review = value.project_review;
  if (!valid || review === undefined) return valid;
  if (!object(review) || !exact(review, ['root', 'revision', 'bindings']) || !text(review.root) || !review.root ||
      !text(review.revision) || !/^[a-f0-9]{64}$/u.test(review.revision) || !Array.isArray(review.bindings) || review.bindings.length > roots.size) return false;
  return review.bindings.every(binding => {
    if (!exact(binding, ['root', 'profile_id']) || !text(binding.root) || !text(binding.profile_id) || roots.get(binding.root) !== binding.profile_id) return false;
    roots.delete(binding.root); return true;
  });
}
function isTaskDetails(value: Record<string, unknown>): boolean {
  const nullable = (v: unknown) => v === null || text(v);
  const count = (v: unknown) => v === null || typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const stamp = (v: unknown) => v === null || text(v) && Number.isFinite(Date.parse(v));
  const evidence = (v: unknown) => object(v) && exact(v,['source','scope','status','observed_at','freshness']) && text(v.source) &&
    text(v.scope) && text(v.status) && stamp(v.observed_at) && ['current','stale','unknown','newer_than_input'].includes(String(v.freshness));
  if (!exact(value,['version','session_id','prompt_id','captured_at','status','phase','elapsed_seconds','active_seconds','progress','agents','evidence','limitations']) ||
      value.version !== 1 || !text(value.session_id) || !nullable(value.prompt_id) || !text(value.captured_at) || !stamp(value.captured_at) ||
      !nullable(value.status) || !nullable(value.phase) || !count(value.elapsed_seconds) || !count(value.active_seconds) ||
      !Array.isArray(value.evidence) || !value.evidence.every(evidence) || !strings(value.limitations) || !Array.isArray(value.agents)) return false;
  if (value.progress !== null && (!object(value.progress) || !exact(value.progress,['completed','total']) || !range(value.progress.completed,0,100000) ||
      !range(value.progress.total,0,100000) || Number(value.progress.completed) > Number(value.progress.total))) return false;
  const ids = new Set<string>();
  return value.agents.every(agent => {
    if (!object(agent) || !exact(agent,['id','parent_id','name','status','evidence']) || !text(agent.id) || ids.has(agent.id) ||
        !nullable(agent.parent_id) || !nullable(agent.name) || !nullable(agent.status) || !Array.isArray(agent.evidence) || !agent.evidence.every(evidence)) return false;
    ids.add(agent.id); return true;
  });
}

function isDiagnosis(value: Record<string, unknown>): boolean {
  const nullable = (v: unknown) => v === null || text(v);
  const stamp = (v: unknown) => v === null || typeof v === 'string' && Number.isFinite(Date.parse(v));
  const condition = value.scope_label_condition;
  if (condition !== undefined && (value.scope !== 'main' || typeof condition !== 'string' ||
      !['active','inactive','unknown','rows_hidden'].includes(condition))) return false;
  if (!exact(value, ['sample','scope','width','source','observed_at','diagnosed_at','session_id','prompt_id','host_version','include_local','output','instances','host_fields',
      ...(condition !== undefined ? ['scope_label_condition'] : []), ...(value.configuration !== undefined ? ['configuration'] : [])]) ||
      value.configuration !== undefined && !isConfiguration(value.configuration) ||
      value.sample !== false || !['main','subagent'].includes(String(value.scope)) || !range(value.width,2,10000) || !text(value.source) ||
      !stamp(value.observed_at) || value.diagnosed_at === null || !stamp(value.diagnosed_at) || !nullable(value.session_id) || !nullable(value.prompt_id) ||
      !nullable(value.host_version) || typeof value.include_local !== 'boolean' || !Array.isArray(value.output) || !Array.isArray(value.instances) || !object(value.host_fields)) return false;
  if (!value.output.every(row => object(row) && exact(row,['id','spans']) && text(row.id) && Array.isArray(row.spans) && row.spans.every(isSpan))) return false;
  const ids = new Set<string>();
  if (!value.instances.every(item => {
    if (!object(item) || !exact(item,['id','type_id','enabled','reasons','evidence','rows']) || !text(item.id) || ids.has(item.id) || !text(item.type_id) || typeof item.enabled !== 'boolean' || !Array.isArray(item.reasons) || !Array.isArray(item.evidence) || !Array.isArray(item.rows)) return false;
    ids.add(item.id);
    return item.reasons.every((reason: unknown) => object(reason) && exact(reason,['code','origin']) && EXPLAIN_REASONS.includes(reason.code as typeof EXPLAIN_REASONS[number]) && ['configuration','local_configuration','host_capability','unknown'].includes(String(reason.origin))) &&
      item.evidence.every((e: unknown) => object(e) && exact(e,['source','scope','status','observed_at','freshness','fields']) && text(e.source) && text(e.scope) && EVIDENCE_STATUSES.includes(e.status as typeof EVIDENCE_STATUSES[number]) && stamp(e.observed_at) && ['current','stale','unknown','newer_than_input'].includes(String(e.freshness)) && Array.isArray(e.fields) && e.fields.every((f: unknown) => object(f) && exact(f,['path','status']) && text(f.path) && ['observed','not_observed','invalid_field'].includes(String(f.status)))) &&
      item.rows.every((row: unknown) => object(row) && exact(row,['row_id','outcome','truncated',...(row.style_reasons!==undefined?['style_reasons']:[])]) && text(row.row_id) && LAYOUT_REASONS.includes(row.outcome as typeof LAYOUT_REASONS[number]) && typeof row.truncated === 'boolean');
  })) return false;
  const tree = value.host_fields.worktree, cache = value.host_fields.cache_miss;
  return exact(value.host_fields,['worktree','cache_miss']) && object(tree) && exact(tree,['session_name','git_name','selected_source']) && nullable(tree.session_name) && nullable(tree.git_name) && [null,'worktree.name','workspace.git_worktree'].includes(tree.selected_source as string | null) &&
    object(cache) && exact(cache,['status','causes','last_miss_at','tools_added','tools_removed','system_char_delta']) && ['observed','not_observed','no_misses','unidentified','invalid_field'].includes(String(cache.status)) && strings(cache.causes) &&
    ['last_miss_at','tools_added','tools_removed','system_char_delta'].every(key => cache[key] === null || typeof cache[key] === 'number' && Number.isFinite(cache[key]));
}

export function spanColor(span: Span, channel: 'foreground' | 'background' = 'foreground'): string | undefined {
  const color = span[channel];
  if (color?.kind === 'rgb') return String(color.value);
  if (color?.kind === 'ansi')
    return `ansi256(${Number(color.value)})`;
  return undefined;
}

function validStyleReasons(value:unknown):boolean {return value===undefined||Array.isArray(value)&&value.every(r=>object(r)&&exact(r,['code','owner_id'])&&STYLE_REASONS.includes(r.code as typeof STYLE_REASONS[number])&&(r.owner_id===null||text(r.owner_id)));}
