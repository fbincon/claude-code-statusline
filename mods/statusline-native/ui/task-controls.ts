import type { Elements } from 'claude-code';
import { t, type Language } from '../lib/i18n/index.ts';
import { clip, displayWidth } from './layout.ts';
import { recoveryButton } from './theme.ts';
import { graphemes } from '../lib/unicode.ts';

/** A backend error can contain a single very long combining sequence. Leave
 * space for both complete identity values even on an extremely wide surface. */
export function taskNotice(value: string, width: number): string {
  const line = clip(value, Math.min(width, 512));
  if (line.length <= 1024) return line;
  let prefix = '';
  for (const cluster of graphemes(line)) {
    if (prefix.length + cluster.length > 1023) break;
    prefix += cluster;
  }
  return prefix + '…';
}

interface TaskControl {
  id: string;
  hotkey: string;
  label: string;
  symbol: string;
  width: number;
}

export interface TaskControlState {
  hasAgents: boolean;
  paused: boolean;
  evidence: boolean;
  filtered: boolean;
  fold: 'fold' | 'unfold' | null;
}

function controlsWidth(controls: readonly TaskControl[]): number {
  // The plain button draws its hotkey, a colon and a space before its label.
  return controls.reduce((width, control) => width + 3 + control.width, 0) +
    Math.max(0, controls.length - 1);
}

function fitControls(controls: readonly TaskControl[], width: number): TaskControl[] {
  const fitted = controls.slice();
  // The close symbol is familiar. Keep the More label for as long as possible.
  const order = [fitted.length - 1, ...fitted.slice(0, -1).map((_, index) => index)];
  for (const index of order) {
    if (controlsWidth(fitted) <= width) break;
    const control = fitted[index]!;
    const symbolWidth = displayWidth(control.symbol);
    if (symbolWidth < control.width) fitted[index] = { ...control, label: control.symbol, width: symbolWidth };
  }
  return fitted;
}

function taskControlPages(language: Language, width: number, state: TaskControlState): TaskControl[][] {
  const translated = (id: string, hotkey: string, key: string, symbol: string, other?: string): TaskControl => {
    const label = t(key, language);
    // Reserve space for either wording of a toggle so that pressing it keeps
    // the same button on the same group.
    const reserved = other ? displayWidth(t(other, language)) : 0;
    return { id, hotkey, label, symbol, width: Math.max(displayWidth(label), reserved) };
  };
  const glyph = (id: string, hotkey: string, symbol: string): TaskControl =>
    ({ id, hotkey, label: symbol, symbol, width: displayWidth(symbol) });
  const [previous, next] = [glyph('previous', 'p', '↑'), glyph('next', 'n', '↓')];
  const refresh = translated('refresh', 'r', 'profiles.refresh', '↻');
  const more = translated('more', 'm', 'task.controls.more', '≡');
  const back = translated('more', 'm', 'task.controls.back', '←');
  const close = translated('close', 'q', 'task.close', '×');
  const search = translated('search', 'g', 'task.controls.search', '⌕');
  const identity = translated('identity', 's', 'task.controls.identity', 'ID');
  const pause = translated('pause', 'u', state.paused ? 'ui.refresh.resume' : 'ui.refresh.pause', state.paused ? '▷' : 'Ⅱ',
    state.paused ? 'ui.refresh.pause' : 'ui.refresh.resume');
  const evidence = translated('evidence', 'e', state.evidence ? 'task.controls.back' : 'task.controls.evidence', state.evidence ? '←' : '≣',
    state.evidence ? 'task.controls.evidence' : 'task.controls.back');

  // Browsing to a child and opening or closing its sources should not need a
  // trip through More. An empty report starts with the task picker instead.
  const agents = state.hasAgents || state.filtered;
  const essential = agents ? [previous, next, evidence] : [identity];
  const withRefresh = fitControls([...essential, refresh, more, close], width);
  const canRefresh = controlsWidth(withRefresh) <= width;
  const first = canRefresh ? withRefresh : fitControls([...essential, more, close], width);
  const primary = first.slice(0, essential.length);
  const primaryEnd = first.slice(essential.length);
  const overflow: TaskControl[] = canRefresh ? [] : [refresh];
  const common = agents ? [[search], [pause], [identity]] : [[pause], [evidence], [previous, next]];
  for (const group of common) {
    if (controlsWidth([...primary, ...group, ...primaryEnd]) <= width) primary.push(...group);
    else overflow.push(...group);
  }
  if (!agents) overflow.push(search);
  overflow.push(translated('filter', 'f', 'task.controls.filter', '▽'));
  if (state.filtered) overflow.push(translated('clear', 'c', 'task.controls.clear', '⊘'));
  if (state.fold) overflow.push(translated('fold', 'z', 'task.controls.' + state.fold, state.fold === 'fold' ? '▸' : '▾',
    state.fold === 'fold' ? 'task.controls.unfold' : 'task.controls.fold'));
  overflow.push(glyph('up', 'k', '⇞'), glyph('down', 'j', '⇟'));

  const pages = [[...primary, ...primaryEnd]];
  // Reserve enough width for either navigation label. At least one complete
  // action goes on each page, with a symbol only when its word cannot fit.
  const navigation = displayWidth(more.label) >= displayWidth(back.label) ? more : back;
  let actions: TaskControl[] = [];
  for (const control of overflow) {
    if (controlsWidth([...actions, control, navigation, close]) <= width) {
      actions.push(control);
      continue;
    }
    if (actions.length) {
      pages.push([...actions, navigation, close]);
      actions = [];
    }
    if (controlsWidth([control, navigation, close]) <= width) actions.push(control);
    else pages.push(fitControls([control, navigation, close], width));
  }
  if (actions.length) pages.push([...actions, navigation, close]);
  return pages.map((page, index) => {
    const step = index === pages.length - 1 ? back : more;
    return page.map(control => control.id === 'more'
      ? { ...step, label: control.label === control.symbol ? step.symbol : step.label }
      : control);
  });
}

export function taskReadingFocus(language: Language, width: number, state: TaskControlState): string {
  return 'task-' + taskControlFocus(taskControlPages(language, width, state)[0]!);
}

function taskControlFocus(controls: readonly TaskControl[]): string {
  if (controls.some(control => control.id === 'search')) return 'search';
  if (controls.some(control => control.id === 'identity')) return 'identity';
  return 'more';
}

export function taskControls(ui: Elements['terminal'], language: Language, width: number, state: TaskControlState,
  page: number, press: (key: string) => void) {
  const pages = taskControlPages(language, width, state);
  const index = page % pages.length;
  const visible = pages[index]!;
  const focus = taskControlFocus(visible);
  return {
    index,
    element: ui.Box({ flexDirection: 'row', columnGap: 1, children: visible.map(({ id, hotkey, label }) => ui.Button({
      ...recoveryButton, key: 'task-' + id, hotkey, plain: true, label,
      ...(id === focus ? { autoFocus: true } : {}), onPress: () => press(hotkey),
    })) }),
  };
}
