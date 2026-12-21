/** Display-only scenarios. No local binding, installation or source authorization is created. */
import type { DisplayDraft, InstanceDraft, Theme } from '../contracts/ui.js';
import { defaultSubagents } from './display.js';
import { updateDisplay } from './instances.js';
import { DEFAULT_POWERLINE } from './defaults.js';
import { presetAgentOptions, presetFormatting, presetMainOptions } from './preset-options.js';
import { supportsIndicator } from '../editor/indicators.js';
import { schemeGradient } from '../editor/quick-appearance.js';

export const SCENARIO_ROWS = {
  'powerline-daily': [['model-with-effort', 'current-dir', 'git'], ['context-remaining', 'task-timer', 'session-cost']],
  'agent-workbench': [['task-timer', 'context-remaining', 'git'], ['run-state', 'task-progress', 'active-agents']],
  'quota-cost': [['five-hour-limit', 'weekly-limit'], ['five-hour-reset', 'weekly-reset'], ['context-used', 'spend-limit'], ['session-cost', 'session-cost-rate']],
  'narrow-terminal': [['model-with-effort', 'current-dir', 'context-remaining', 'task-timer']],
  'light-readable': [['model-with-effort', 'current-dir', 'git'], ['context-remaining', 'task-timer', 'session-cost']],
} as const;
export const SCENARIO_SCHEMES = Object.keys(SCENARIO_ROWS) as (keyof typeof SCENARIO_ROWS)[];
export function scenarioPreset(config: DisplayDraft, name: keyof typeof SCENARIO_ROWS): DisplayDraft {
  const narrow = name === 'narrow-terminal', agent = name === 'agent-workbench';
  const themes: Record<typeof name, Theme> = { 'powerline-daily': 'ocean', 'agent-workbench': 'slate', 'quota-cost': 'ember', 'narrow-terminal': 'terminal', 'light-readable': 'light' };
  const instances: InstanceDraft[] = SCENARIO_ROWS[name].flat().map((type_id, index) => {
    const options = presetMainOptions(type_id, index);
    if (type_id === 'current-dir') options.max_width = 12;
    if (supportsIndicator('main', type_id)) {
      options.presentation = 'adaptive';
      options.bar_width = narrow ? 4 : 6;
    }
    return { id: type_id, type_id, enabled: true, text: null, options };
  });
  const subagents = defaultSubagents(); subagents.enabled = config.subagents.enabled;
  subagents.instances = (narrow ? ['status', 'name', 'context-remaining', 'elapsed'] : ['status', 'name', 'model-with-effort', 'context-remaining', 'elapsed', 'task']).map(type_id => ({
    id: type_id, type_id, enabled: true, text: null,
    options: { ...presetAgentOptions(type_id, true),
      ...(supportsIndicator('subagent', type_id) ? { presentation: 'adaptive' as const, bar_width: 4 } : {}) },
  }));
  if (agent) { subagents.hide_completed = true; subagents.row_limit = 6; subagents.task_max_width = 48; }
  const groups = agent ? [{ id: 'agent-activity', member_ids: ['run-state', 'task-progress', 'active-agents'], primary_id: 'run-state', link_visibility: true, shared_powerline: true }]
    : name === 'quota-cost' ? [{ id: 'context-spend', member_ids: ['context-used', 'spend-limit'], primary_id: 'context-used', link_visibility: false, shared_powerline: true }] : [];
  return updateDisplay(config, { instances, subagents, groups, theme: themes[name], use_colors: true, palette: 'default',
    separator_style: narrow ? 'compact' : 'powerline', directory_style: 'project-relative', powerline_glyph: 'ascii',
    powerline: { ...DEFAULT_POWERLINE, ...(narrow ? {} : { row_background_gradient: schemeGradient(themes[name]) }) },
    layout: { mode: narrow ? 'auto' : 'explicit', rows: narrow ? [] : SCENARIO_ROWS[name].map(row => [...row]),
      ...(name === 'quota-cost' ? { alignments: [{ id: 'quota-reset-columns', columns: [
        [{ kind: 'instance' as const, id: 'five-hour-limit' }, { kind: 'instance' as const, id: 'five-hour-reset' }],
        [{ kind: 'instance' as const, id: 'weekly-limit' }, { kind: 'instance' as const, id: 'weekly-reset' }],
      ] }] } : {}) },
    formatting: presetFormatting(config.formatting, true),
  });
}
