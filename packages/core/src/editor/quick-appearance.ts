import {
  FORMAT_CHOICES, PALETTE_VALUES, POWERLINE_FIELDS, POWERLINE_GLYPH_VALUES, SEPARATOR_STYLE_VALUES, THEME_VALUES,
  type DisplayDraft, type Draft, type FormattingDraft, type PowerlineDraft, type Theme,
} from '../contracts/ui.js';
import { GRADIENT_PRESETS } from './gradients.js';
import { quickGroup } from './quick-catalog.js';
import { themeDefinition } from './themes.js';

const GENERAL_FIELDS = ['theme', 'use_colors', 'palette', 'separator_style'] as const;
const COLOR_MODES = POWERLINE_FIELDS.find(f => f.key === 'powerline.color_mode')!.choices;
export type QuickAppearance = Partial<Pick<DisplayDraft, typeof GENERAL_FIELDS[number] | 'powerline_glyph'>> & {
  icons?: FormattingDraft['icons'];
  color_mode?: PowerlineDraft['color_mode'];
  disableSchemeGradient?: true;
};
type Field = Exclude<keyof QuickAppearance, 'disableSchemeGradient'>;
type Control = Field | 'combine' | 'reset' | 'back';

function ownsAppearance(preset: string): boolean {
  const { id } = quickGroup(preset);
  return id !== 'inherit' && id !== 'examples';
}

/** Drawing, navigation and the footer must agree as the color and separator controls change. */
export function appearanceControls(preset: string, display: DisplayDraft): Control[] {
  const rows: Control[] = [...GENERAL_FIELDS];
  if (display.separator_style === 'powerline') {
    const { separator } = display.powerline;
    if (display.use_colors && separator === 'arrow' && ownsAppearance(preset)) rows.push('combine');
    if (separator === 'arrow' || separator === 'slash') rows.push('powerline_glyph');
    rows.push('color_mode');
  }
  return [...rows, 'icons', 'reset', 'back'];
}

export function isAppearanceField(control: Control): control is Field {
  return control !== 'combine' && control !== 'reset' && control !== 'back';
}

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

export function applyQuickAppearance(original: Draft, adjustments: QuickAppearance, preset: string): Draft {
  const { icons, color_mode, disableSchemeGradient, ...fields } = adjustments;
  const powerline = { ...original.display.powerline };
  if (color_mode) powerline.color_mode = color_mode;
  if (ownsAppearance(preset) && powerline.row_background_gradient) {
    if (disableSchemeGradient) powerline.row_background_gradient = null;
    else if (fields.theme) powerline.row_background_gradient = schemeGradient(fields.theme);
  }
  return { ...original, display: { ...original.display, ...fields, powerline,
    ...(icons && { formatting: { ...original.display.formatting, icons } }) } };
}

export function adjustQuickAppearance(current: DisplayDraft, field: Field, delta: 1 | -1): QuickAppearance {
  const next = <T>(choices: readonly T[], value: T) =>
    choices[(choices.indexOf(value) + delta + choices.length) % choices.length]!;
  switch (field) {
    case 'theme': return { theme: next(THEME_VALUES, current.theme) };
    case 'use_colors': return { use_colors: !current.use_colors };
    case 'palette': return { palette: next(PALETTE_VALUES, current.palette) };
    case 'separator_style': return { separator_style: next(SEPARATOR_STYLE_VALUES, current.separator_style) };
    case 'powerline_glyph': return { powerline_glyph: next(POWERLINE_GLYPH_VALUES, current.powerline_glyph) };
    case 'color_mode': return { color_mode: next(COLOR_MODES, current.powerline.color_mode) };
    case 'icons': return { icons: next(FORMAT_CHOICES.icons, current.formatting.icons) };
  }
}
