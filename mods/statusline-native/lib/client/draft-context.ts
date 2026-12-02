import { renderMessage, t } from '../i18n/index.ts';
import { colorCandidateModified } from '../editor/color-manager.ts';
import { sourceFormModified } from '../editor/source-manager.ts';
import { preferenceChanged } from '../preferences.ts';
import type { View } from '../session.ts';
import { clip as clipGraphemes, graphemes } from '../unicode.ts';
import { clip, displayWidth } from '../../ui/layout.ts';

type PendingPart = 'display' | 'preferences' | 'shortcuts' | 'field' | 'source' | 'color' | 'target';

export function pendingCloseParts(view: View): PendingPart[] {
  const { editor, input, preferences } = view;
  const pending: PendingPart[] = [];
  if (editor?.draftModified) pending.push('display');
  if (preferences.some(preferenceChanged)) pending.push('preferences');
  if (editor?.shortcuts.modified) pending.push('shortcuts');
  if (input?.kind === 'field' && input.original !== undefined && input.buffer !== input.original) pending.push('field');
  if (editor && sourceFormModified(editor)) pending.push('source');
  if (editor && colorCandidateModified(editor)) pending.push('color');
  if (editor?.profileDecision) pending.push('target');
  return pending;
}

export function draftContextLine(view: View, width: number): string {
  const { editor } = view;
  if (!editor) return '';
  const language = view.language ?? 'en';
  const configuration = editor.baseline.configuration;
  const name = editor.profileDecision ? renderMessage(editor.profileDecision.name, language)
    : configuration?.profile_name ?? t('profiles.user', language);
  const key = editor.profileDecision ? 'native.draft.detached'
    : configuration?.target.kind === 'project' ? 'native.draft.project' : 'native.draft.target';
  const status = view.uncertain ? t('native.draft.check_save', language)
    : !view.busy && pendingCloseParts(view).some(part => part !== 'target') ? t('native.draft.unsaved', language) : '';
  const headingWidth = displayWidth(t(key, language, { name: '' }));
  const suffix = status && headingWidth + displayWidth(status) + 8 <= width ? ' · ' + status : '';
  const available = width - headingWidth - displayWidth(suffix);
  return clip(t(key, language, { name: fitName(name, available) }) + suffix, width);
}

function fitName(name: string, width: number): string {
  if (width < 5 || displayWidth(name) <= width) return clip(name, width);
  const first = clipGraphemes(name, Math.ceil((width - 1) / 2), '');
  const last = clipGraphemes(graphemes(name).reverse().join(''), width - displayWidth(first) - 1, '');
  return first + '…' + graphemes(last).reverse().join('');
}
