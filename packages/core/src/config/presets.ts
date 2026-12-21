import { SCENARIO_ROWS, SCENARIO_SCHEMES, scenarioPreset } from './scenario-presets.js';
import type { DisplayDraft, InstanceDraft } from '../contracts/ui.js';
import { defaultSubagents } from './display.js';
import { updateDisplay } from './instances.js';
import { fail } from './validation.js';
import { DEFAULT_POWERLINE } from './defaults.js';
import { presetAgentOptions, presetFormatting, presetMainOptions } from './preset-options.js';

export const ROWS = {
  ...SCENARIO_ROWS,
  'left-right': [['model-with-effort', 'git', 'spacer', 'context-remaining']],
  'repeated-metrics': [['input-tokens', 'input-tokens']],
  minimal: [['model-with-effort', 'current-dir', 'context-remaining', 'task-timer']],
  developer: [['model-with-effort', 'current-dir', 'git'], ['context-remaining', 'tokens', 'task-timer', 'session-cost']],
  monitoring: [['context-used', 'five-hour-limit', 'weekly-limit', 'spend-limit'], ['five-hour-reset', 'weekly-reset', 'cache-state', 'cache-expires'], ['session-cost', 'session-duration', 'api-duration', 'api-requests', 'cache-misses']],
  'multi-agent': [['model-with-effort', 'current-dir', 'git'], ['context-remaining', 'tokens', 'task-timer']],
  'daily-development': [['model-with-effort', 'current-dir', 'git', 'context-remaining', 'task-timer'], ['session-cost']],
  'agent-focus': [['task-timer', 'context-remaining', 'git'], ['run-state', 'task-progress', 'active-agents']],
  'quota-watch': [['context-used', 'five-hour-limit', 'weekly-limit'], ['five-hour-reset', 'weekly-reset'], ['session-cost', 'spend-limit', 'cache-state', 'cache-expires']],
} as const;
export const COMPLETE_SCHEMES = ['daily-development', 'agent-focus', 'quota-watch', ...SCENARIO_SCHEMES] as const;
/** Ordered presentation metadata extends the existing preset registry. */
export const PRESET_PRESENTATION = ['developer', 'minimal', 'monitoring', 'multi-agent', 'left-right', 'repeated-metrics', ...COMPLETE_SCHEMES].map(id => ({
  id, purpose_key: 'quick.purpose.' + id, requirements_key: 'quick.requirements.' + id,
  example: id === 'left-right' || id === 'repeated-metrics',
}));

// Prefer the two quota windows in narrow rows and the request count in session statistics.
const monitoringPriorities: Readonly<Record<string, number>> = {
  'context-used': 92,
  'session-cost': 100,
  'api-requests': 99,
  'session-duration': 93,
  'api-duration': 64,
};
const quotaFields = new Set(['five-hour-limit', 'five-hour-reset', 'weekly-limit', 'weekly-reset', 'spend-limit']);
const focusedAgentItems = ['status', 'name', 'model-with-effort', 'context-remaining', 'elapsed', 'task'];

export function applyPreset(config: DisplayDraft, name: string, nextId: () => string): DisplayDraft {
  if (!Object.hasOwn(ROWS, name)) fail('errors.presets.unknown_preset_choose', { value0: Object.keys(ROWS).join(', ') });
  if (SCENARIO_SCHEMES.includes(name as keyof typeof SCENARIO_ROWS)) return scenarioPreset(config, name as keyof typeof SCENARIO_ROWS);
  const complete = (COMPLETE_SCHEMES as readonly string[]).includes(name);
  const nodes: InstanceDraft[] = [];
  const rows = ROWS[name as keyof typeof ROWS].map(row => row.map(type_id => {
    const id = nodes.every(node => node.id !== type_id) ? type_id : nextId();
    const options = presetMainOptions(type_id, nodes.length);
    switch (name) {
      case 'daily-development':
        if (type_id === 'current-dir') options.max_width = 12;
        if (type_id === 'git') options.max_width = 15;
        break;
      case 'developer':
        if (type_id === 'git') options.priority = 92;
        break;
      case 'left-right':
        if (type_id === 'git') options.max_width = 17;
        break;
      case 'monitoring':
        options.priority = monitoringPriorities[type_id] ?? options.priority;
        if (quotaFields.has(type_id)) options.formatting.labels = 'legacy';
        break;
      case 'quota-watch':
        if (type_id === 'context-used') options.priority = 90;
        break;
      case 'repeated-metrics':
        // A single input label identifies both values. Keep the labeled value when only one fits.
        options.priority = nodes.length ? 99 : 100;
        options.formatting = nodes.length ? { number_format: 'compact', labels: 'off' } : { number_format: 'full', labels: 'legacy' };
        break;
    }
    nodes.push({ id, type_id, enabled: !(name === 'daily-development' && type_id === 'session-cost'), options, text: null });
    return id;
  }));
  const subagents = defaultSubagents();
  subagents.enabled = config.subagents.enabled;
  const agentItems = name === 'left-right' ? ['status', 'name', 'spacer', 'elapsed']
    : name === 'agent-focus' ? focusedAgentItems : subagents.instances.map(node => node.type_id);
  subagents.instances = agentItems.map(type_id => ({
    id: type_id, type_id, enabled: true, text: null, options: presetAgentOptions(type_id, complete),
  }));
  if (name === 'multi-agent') Object.assign(subagents, { hide_completed: true, row_limit: 6, task_max_width: 48 });
  if (name === 'agent-focus') Object.assign(subagents, { hide_completed: true, row_limit: null, task_max_width: 48 });
  return updateDisplay(config, { instances: nodes, subagents, groups: [],
    ...(complete ? { theme: 'terminal', palette: 'default', separator_style: 'compact', directory_style: 'project-relative',
      powerline_glyph: 'ascii', powerline: { ...DEFAULT_POWERLINE }, use_colors: true } : {}),
    layout: { mode: name === 'minimal' ? 'auto' : 'explicit', rows: name === 'minimal' ? [] : rows },
    formatting: presetFormatting(config.formatting, complete),
  });
}
