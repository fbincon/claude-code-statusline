import { PALETTE_VALUES, SEPARATORSTYLE_VALUES, THEME_VALUES, type DisplayDraft, type Draft, type Theme } from '../contracts/ui.js';
import { GRADIENT_PRESETS } from './gradients.js';
import { themeDefinition } from './themes.js';

export const APPEARANCE_FIELDS = ['theme', 'use_colors', 'palette', 'separator_style'] as const;
export type QuickAppearance = Partial<Pick<DisplayDraft, typeof APPEARANCE_FIELDS[number]>>;

/** Built-in row backgrounds use portable stops. Never infer provenance from a user's RGB values. */
export function schemeGradient(theme: Theme): string[] {
  switch (theme) {
    case 'light': return [...GRADIENT_PRESETS.petal];
    case 'ocean': return [...GRADIENT_PRESETS.lagoon];
    case 'slate': return [...GRADIENT_PRESETS.sage];
    case 'ember': return [...GRADIENT_PRESETS.copper];
    case 'blossom': return [...GRADIENT_PRESETS.twilight];
    default: {
      const colors = themeDefinition(theme).backgrounds;
      return [colors[0]!, colors[2]!, colors[5]!];
    }
  }
}

export function applyQuickAppearance(original: Draft, adjustments: QuickAppearance, builtIn: boolean): Draft {
  const display = { ...original.display, ...adjustments };
  if (builtIn && adjustments.theme && original.display.powerline.row_background_gradient) {
    display.powerline = { ...original.display.powerline, row_background_gradient: schemeGradient(adjustments.theme) };
  }
  return { ...original, display };
}

export function adjustQuickAppearance(current: DisplayDraft, field: typeof APPEARANCE_FIELDS[number], delta: 1 | -1): QuickAppearance {
  const next = <T>(choices: readonly T[], value: T) =>
    choices[(choices.indexOf(value) + delta + choices.length) % choices.length]!;
  switch (field) {
    case 'theme': return { theme: next(THEME_VALUES, current.theme) };
    case 'use_colors': return { use_colors: !current.use_colors };
    case 'palette': return { palette: next(PALETTE_VALUES, current.palette) };
    case 'separator_style': return { separator_style: next(SEPARATORSTYLE_VALUES, current.separator_style) };
  }
}
