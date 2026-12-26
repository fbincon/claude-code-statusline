/** Frozen selection vocabulary. New display fields require an explicit selection decision. */
import type { Draft } from '../contracts/ui.js';

export const IMPORT_FIELDS = [
  'main', 'subagent', 'use_colors', 'palette', 'theme', 'directory_style', 'separator_style', 'scope_labels', 'scope_label_style',
  'powerline.row_background_gradient', 'powerline_glyph', 'powerline.padding', 'powerline.separator', 'powerline.start_cap', 'powerline.end_cap', 'powerline.color_mode',
  'statusline_language', 'formatting.model_name', 'formatting.number_format', 'formatting.labels', 'formatting.icons',
  'formatting.allowance', 'formatting.reset_format', 'formatting.reset_timezone', 'formatting.thresholds',
] as const;
export type ImportField = typeof IMPORT_FIELDS[number];
export function importSelection(value: unknown): ImportField[] {
  if (!Array.isArray(value) || value.some(key => !IMPORT_FIELDS.includes(key)) || new Set(value).size !== value.length)
    throw new Error('review.selection.invalid');
  return IMPORT_FIELDS.filter(key => value.includes(key));
}
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Inputs have already passed full schema/reference validation. Scopes own independent ID namespaces. */
export function selectImport(base: Draft, incoming: Draft, requested: unknown): Draft {
  const selection = importSelection(requested), result = copy(base), source = copy(incoming.display);
  // Only imported scopes lose local bindings; retained scopes remain untouched.
  for (const area of [source, source.subagents]) for (const node of area.instances)
    if (node.source) node.source.binding = null;
  for (const key of selection) {
    if (key === 'main') {
      result.display.instances = source.instances; result.display.groups = source.groups;
      result.display.layout = source.layout; result.display.metrics = source.metrics;
    } else if (key === 'subagent') result.display.subagents = source.subagents;
    else {
      const parts = key.split('.');
      let target = result.display as unknown as Record<string, unknown>, origin = source as unknown as Record<string, unknown>;
      for (const part of parts.slice(0, -1)) { target = target[part] as Record<string, unknown>; origin = origin[part] as Record<string, unknown>; }
      target[parts.at(-1)!] = origin[parts.at(-1)!];
    }
  }
  if (result.display.powerline.row_background_gradient === undefined) delete result.display.powerline.row_background_gradient;
  return result;
}
