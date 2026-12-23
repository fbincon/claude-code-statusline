import { clusterWidth, graphemes } from '../unicode/index.js';

type BreakBefore = (prefix: string, next: string) => boolean;

export function wrapLineEnd(text: string, width: number, breakBefore?: BreakBefore): number {
  const limit = Math.max(2, width);
  let prefix = '', used = 0, boundary = 0;
  for (const character of graphemes(text)) {
    const cells = clusterWidth(character);
    if (used + cells > limit) break;
    if (breakBefore?.(prefix, character)) boundary = prefix.length;
    prefix += character;
    used += cells;
  }
  if (prefix === text) return text.length;
  const end = Math.max(boundary, prefix.lastIndexOf(' '));
  return end > 0 ? end : prefix.length || [...text][0]!.length;
}

/** Read-only paragraph wrapping with existing terminal cell semantics. */
export function wrapText(paragraphs: readonly string[], width: number, breakBefore?: BreakBefore): string[] {
  const lines: string[] = [];
  for (let text of paragraphs) {
    if (!text) lines.push('');
    while (text) {
      const cut = wrapLineEnd(text, width, breakBefore);
      lines.push(text.slice(0, cut)); text = text.slice(cut).replace(/^ +/, '');
    }
  }
  return lines;
}
