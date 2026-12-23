import type { Elements } from 'claude-code';
import { draftContextLine, pendingCloseParts } from '../lib/client/draft-context.ts';
import { t } from '../lib/i18n/index.ts';
import type { View } from '../lib/session.ts';
import { clip, MIN_COLUMNS } from './layout.ts';
import { styles } from './theme.ts';

export function drawClosePrompt(
  { Box, Text, Button }: Pick<Elements['terminal'], 'Box' | 'Text' | 'Button'>, view: View, width: number, height: number,
  keyboard: boolean, keep: () => Promise<void>, discard: () => Promise<void>,
) {
  const tr = (key: string) => t(key, view.language);
  const pending = pendingCloseParts(view);
  const text = (value: string) => Text({ ...styles.text, wrap: 'truncate', children: [clip(value, width)] });
  const keepButton = Button({ key: 'keep-editing', ...(keyboard ? { hotkey: 'c', plain: true as const } : {}),
    label: tr('native.close.keep'), autoFocus: true, onPress: keep });
  const complete = width >= MIN_COLUMNS && height >= pending.length + 5;
  return Box({ width, height: Math.max(24, height), flexDirection: 'column', backgroundColor: styles.text.backgroundColor, children: [
    text(tr('native.close.title')),
    ...(complete ? [text(draftContextLine(view, width)), text(tr('native.close.losses')),
      ...pending.map(part => text(tr('native.close.loss.' + part)))] : [text(tr('native.close.enlarge'))]),
    keepButton,
    ...(complete ? [Button({ key: 'discard-and-close', ...(keyboard ? { hotkey: 'd', plain: true as const } : {}),
      label: tr('native.close.discard'), onPress: discard })] : []),
  ] });
}
