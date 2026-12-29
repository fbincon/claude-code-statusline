import type { ClientElements, RenderElement } from 'claude-code';
import { clip, displayWidth } from '../layout.ts';
import { styles } from '../theme.ts';
import { paintFresh, type PaintPart } from '../frame.ts';
import { spanLine } from './shortcuts.ts';
import type { TextSpan } from './shortcuts.ts';

type SectionKey = 'content-region' | 'preview-region';

export function sectionTitleColumns(width: number, region: SectionKey = 'content-region', framed = true): number {
  // Panel headings keep the same truncation boundary when their frame hides.
  // Only a compact preview reuses the two spare cells for sample geometry.
  return Math.max(1, width - (region === 'preview-region' && !framed ? 3 : 5));
}

/** Draw a cell-sized frame: the title occupies the top edge, not a body row. */
export function section(
  ui: ClientElements,
  key: SectionKey,
  title: string,
  children: RenderElement[],
  width: number,
  height: number,
  framed: boolean,
  terminalBackground = false,
  part: PaintPart = paintFresh,
): RenderElement {
  const edge = { ...styles.muted, backgroundColor: styles.text.backgroundColor };
  const label = clip(title, sectionTitleColumns(width, key, framed));
  const titleSpans: TextSpan[] = [{ text: ' ' + label + ' ', style: { ...styles.accent, bold: true } }];
  const used = titleSpans.reduce((n, s) => n + displayWidth(s.text), 0);
  const top = part(['section', width, framed, label], () => spanLine(ui, [
    { text: framed ? '╭─' : '─', style: edge },
    ...titleSpans,
    { text: '─'.repeat(Math.max(0, width - used - (framed ? 3 : 1))) + (framed ? '╮' : ''), style: edge },
  ], width));
  const bodyHeight = Math.max(0, height - (framed ? 2 : 1));
  const body = children.slice(0, bodyHeight);
  const side = () => ui.Box({ width: 1, height: bodyHeight, flexShrink: 0, children: [
    ui.Text({ ...edge, wrap: 'truncate', children: ['│\n'.repeat(bodyHeight).trimEnd()] }),
  ] });
  return ui.Box({
    key,
    ...(terminalBackground ? {} : { backgroundColor: styles.text.backgroundColor }),
    width,
    height,
    flexDirection: 'column',
    flexShrink: 0,
    overflow: 'hidden',
    children: [
      top,
      ui.Box({
        flexDirection: 'row', flexShrink: 0, height: bodyHeight, width,
        children: [
          ...(framed ? [side()] : []),
          ui.Box({ width: width - (framed ? 2 : 0), height: bodyHeight, flexDirection: 'column', flexShrink: 0, overflow: 'hidden', children: body }),
          ...(framed ? [side()] : []),
        ],
      }),
      ...(framed ? [ui.Text({ ...edge, wrap: 'truncate', children: ['╰' + '─'.repeat(Math.max(0, width - 2)) + '╯'] })] : []),
    ],
  });
}
