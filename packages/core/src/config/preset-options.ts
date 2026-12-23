import type { FormattingDraft, ItemOptionsDraft } from '../contracts/ui.js';
import { defaultItem } from './display.js';

const mainPriorities: Readonly<Record<string, number>> = {
  'model-with-effort': 100,
  'task-timer': 100,
  'context-remaining': 99,
  'context-used': 99,
  'current-dir': 89,
  git: 87,
  tokens: 65,
  'five-hour-limit': 100,
  'weekly-limit': 98,
  'spend-limit': 76,
  'session-cost': 95,
};

export function presetMainOptions(type: string, index: number): ItemOptionsDraft {
  const options = defaultItem();
  if (type === 'spacer') return options;
  options.priority = mainPriorities[type] ?? 90 - index;
  if (type === 'current-dir') options.max_width = 18;
  if (type === 'git') options.max_width = 22;
  return options;
}

const agentPriorities: Readonly<Record<string, number>> = {
  status: 100,
  'status-elapsed': 100,
  name: 99,
  elapsed: 98,
  task: 96,
  'context-remaining': 87,
  'model-with-effort': 76,
};

export function presetAgentOptions(type: string, compactTask = false): ItemOptionsDraft {
  const options = defaultItem();
  if (type === 'spacer') return options;
  options.priority = agentPriorities[type] ?? 80;
  if (type === 'name') options.max_width = 16;
  if (type === 'task' && compactTask) options.max_width = 22;
  return options;
}

export function presetFormatting(existing: FormattingDraft, complete: boolean): FormattingDraft {
  const formatting: FormattingDraft = { ...existing, model_name: 'short', number_format: 'compact' };
  if (!complete) return formatting;
  return {
    ...formatting,
    labels: 'legacy',
    icons: 'legacy',
    allowance: 'remaining',
    reset_format: 'countdown',
    reset_timezone: 'local',
    thresholds: { enabled: true, warning: 70, critical: 90 },
  };
}
