/** Semantic alternatives are generated before layout; fitting never slices a retained indicator. */
import { displayWidth } from './layout.js';

export interface IconVariant {
  text: string;
  iconText?: string;
  priority?: number;
}

export interface Representation extends IconVariant { stage: 0 | 1 | 2 }
export interface Fittable extends IconVariant { adaptive?: readonly Representation[]; onAdapt?: (stage: Representation['stage']) => void }

/** Spend the remaining space after the original layout has selected and sized its content. */
export function fitIcons<T extends IconVariant>(values: readonly T[], columns: number, occupied: (values: readonly T[]) => number): readonly T[] {
  const choices = values.flatMap((value, index) => value.text && value.iconText ? [{ value, index, text: value.iconText }] : []);
  if (!choices.length) return values;
  const spare = columns - occupied(values);
  if (spare <= 0) return values;
  let remaining = spare;
  choices.sort((a, b) => (b.value.priority ?? 50) - (a.value.priority ?? 50) || a.index - b.index);
  const selected = [...values];
  for (const { value, index, text } of choices) {
    const cost = displayWidth(text) - displayWidth(value.text);
    if (cost <= 0 || cost > remaining) continue;
    selected[index] = { ...value, text };
    remaining -= cost;
    if (remaining === 0) break;
  }
  // Measure the final text too, since graphemes can span boundaries when components touch.
  return remaining < spare && occupied(selected) <= columns ? selected : values;
}

export function adapt(values: readonly Fittable[], columns: number, occupied: () => number): void {
  const ordered = values.map((value, index) => ({ value, index })).sort((a, b) => (a.value.priority ?? 50) - (b.value.priority ?? 50) || b.index - a.index);
  for (const stage of [0, 1, 2] as const) for (const { value } of ordered) {
    for (const candidate of value.adaptive ?? []) {
      if (occupied() <= columns) return;
      if (candidate.stage !== stage || displayWidth(candidate.text) >= displayWidth(value.text)) continue;
      value.text = candidate.text;
      if (candidate.iconText) value.iconText = candidate.iconText;
      else delete value.iconText;
      value.onAdapt?.(stage);
    }
  }
}

export function limitIcon(value: IconVariant, columns: number): void {
  if (value.iconText && (!value.text || displayWidth(value.iconText) > columns)) delete value.iconText;
}

export function bounded(value: Fittable, columns: number): void {
  const occupied = () => displayWidth(value.text);
  if (value.adaptive) for (const candidate of value.adaptive) limitIcon(candidate, columns);
  adapt([value], columns, occupied);
  if (value.adaptive && displayWidth(value.text) > columns) value.text = '';
  limitIcon(value, columns);
}
