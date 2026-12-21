import type { ClientElements, RenderElement } from 'claude-code';
import type { Draft, Span } from '../../lib/generated-contracts.ts';
import { spanColor } from '../../lib/backend.ts';
import type { PreviewBackground } from '../../lib/preview-preferences.ts';
import { displayWidth } from '../layout.ts';
import { clipSpans } from '../styled-text.ts';
import { t } from '../../lib/i18n/index.ts';
import type { Language } from '../../lib/i18n/index.ts';

/** Production foregrounds on the chosen preview background, without host text roles. */
export function previewLine(ui: ClientElements, spans: readonly Span[], width: number, background: PreviewBackground = 'dark'): RenderElement {
  let remaining = Math.max(0, width);
  const children: RenderElement[] = [];
  const runs: { text: string; color: ReturnType<typeof spanColor>; background: ReturnType<typeof spanColor>; bold: boolean }[] = [];
  for (const span of clipSpans(spans, width)) {
    if (remaining <= 0) break;
    const text = span.text;
    if (!text) continue;
    const color = spanColor(span);
    const spanBackground = spanColor(span, 'background');
    const previous = runs[runs.length - 1];
    if (previous && previous.color === color && previous.background === spanBackground && previous.bold === span.bold) previous.text += text;
    else runs.push({ text, color, background: spanBackground, bold: span.bold });
    remaining -= displayWidth(text);
  }
  for (const run of runs) children.push(ui.Text({
    ...(run.color === undefined ? {} : { color: run.color }),
    ...(run.background === undefined ? {} : { backgroundColor: run.background }),
    bold: run.bold, dimColor: false, children: [run.text],
  }));
  // Explicit spaces erase old sample cells after a shorter or empty redraw.
  if (remaining) children.push(ui.Text({ children: [' '.repeat(remaining)] }));
  return ui.Box({
    width, height: 1, flexShrink: 0, overflow: 'hidden',
    backgroundColor: background === 'light' ? '#ffffff' : '#17191e',
    children: [ui.Text({ wrap: 'truncate', bold: false, dimColor: false, children })],
  });
}

export function previewText(ui: ClientElements, text: string, width: number, background: PreviewBackground = 'dark'): RenderElement {
  return previewLine(ui, [{ text, bold: false, foreground: null, background: null }], width, background);
}

export function previewAppearance(display: Draft['display'], background: PreviewBackground, language: Language, localizedPalette = false): string[] {
  const palette = localizedPalette ? t('values.' + display.palette, language) : display.palette;
  return [display.use_colors ? t('native.preview.palette', language, { palette }) : t('ui.drawing.colors_off', language),
    t('preview.appearance.background', language, { background: t('values.' + background, language) })];
}
