import { clip, clusterWidth, displayWidth, graphemes } from '../unicode/index.js';
import { prependLine, type EditorLine } from './hints.js';
import { itemDetailWindow, wrapItemDetailRows } from './item-detail.js';

/** Offsets always lie on extended-grapheme boundaries; values retain their original bytes. */
export interface TextInput { value: string; cursor: number; scroll: number }
export interface TextKey { key: string; ctrl?: boolean; shift?: boolean; meta?: boolean; paste?: boolean; text?: boolean; overflow?: boolean }
export type TextAction = { kind: 'insert'; value: string } | { kind: 'left' | 'right' | 'home' | 'end' | 'backspace' | 'delete' | 'clear' };
export function textInput(value: string): TextInput { return { value, cursor: value.length, scroll: 0 }; }
function boundaries(value: string): number[] {
  let position = 0;
  return [0, ...graphemes(value).map(cluster => position += cluster.length)];
}
export function textAction(event: TextKey): TextAction | null {
  if (event.paste || event.text) return { kind: 'insert', value: event.key };
  if (event.meta) return null;
  if (event.ctrl) return event.key.toLowerCase() === 'u' ? { kind: 'clear' } : null;
  if (['left', 'right', 'home', 'end', 'backspace', 'delete'].includes(event.key))
    return { kind: event.key as 'left' };
  return [...event.key].length === 1 ? { kind: 'insert', value: event.key } : null;
}
export function editText(state: TextInput, action: TextAction, limit: number): { state: TextInput; error?: 'invalid' | 'limit' } {
  const points = boundaries(state.value), index = Math.max(0, points.indexOf(state.cursor));
  let value = state.value, cursor = points[index]!;
  switch (action.kind) {
    case 'home': cursor = 0; break;
    case 'end': cursor = value.length; break;
    case 'left': cursor = points[Math.max(0, index - 1)]!; break;
    case 'right': cursor = points[Math.min(points.length - 1, index + 1)]!; break;
    case 'clear': value = ''; cursor = 0; break;
    case 'backspace': {
      const before = points[Math.max(0, index - 1)]!;
      value = value.slice(0, before) + value.slice(cursor); cursor = before; break;
    }
    case 'delete': value = value.slice(0, cursor) + value.slice(points[Math.min(points.length - 1, index + 1)]!); break;
    case 'insert':
      if (/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(action.value)) return { state, error: 'invalid' };
      value = value.slice(0, cursor) + action.value + value.slice(cursor);
      if ([...value].length > limit) return { state, error: 'limit' };
      cursor += action.value.length;
      break;
  }
  // Insertion/deletion can join adjacent clusters (combining marks, flags or ZWJ).
  cursor = boundaries(value).find(point => point >= cursor) ?? value.length;
  return { state: { value, cursor, scroll: Math.min(state.scroll, cursor) } };
}
export function inputKey(value: string, previous: TextInput | undefined, event: TextKey, limit: number) {
  const state = previous?.value === value ? previous : textInput(value), action = textAction(event);
  return action ? editText(state, action, limit) : { state };
}
/** Mark the next visible grapheme without adding a cell inside the text. */
export function inputView(state: TextInput, width: number): EditorLine {
  width = Math.max(0, Math.trunc(width));
  if (!width) return { text: '' };

  // Match the terminal span sanitization without changing the editable value or offsets.
  const value = state.value.replace(/[\p{Cc}\p{Cs}]/gu, ' ');
  const clusters = graphemes(value), points = [0], columns = [0];
  for (const cluster of clusters) {
    points.push(points.at(-1)! + cluster.length);
    columns.push(columns.at(-1)! + clusterWidth(cluster));
  }
  const cursor = Math.max(0, points.findLastIndex(point => point <= state.cursor));
  const cursorColumn = columns[cursor]!;
  let target = cursor;
  while (target < clusters.length && columns[target + 1] === cursorColumn) target++;
  const targetWidth = columns[target + 1] === undefined ? 0 : columns[target + 1]! - cursorColumn;
  const blank = targetWidth === 0 || targetWidth > width;
  const beforeCaret = width - (blank ? 1 : targetWidth);

  const fullWidth = columns.at(-1)! + Number(target === clusters.length);
  const previous = Math.max(0, points.findLastIndex(point => point <= state.scroll));
  let start = fullWidth <= width ? 0 : Math.min(cursor, previous);
  while (cursorColumn - columns[start]! > beforeCaret) start++;
  const offset = points[start]!;
  state.scroll = value === state.value ? offset : boundaries(state.value).findLast(point => point <= offset)!;
  const caretStart = points[target]! - offset;
  if (blank) {
    const text = value.slice(offset, points[target]) + ' ';
    // A trailing prepend character can join the blank in the rendered line.
    const finalCluster = graphemes(text).at(-1)!;
    return { text, caret: { start: text.length - finalCluster.length, end: text.length } };
  }

  let end = target + 1;
  while (end < clusters.length && columns[end + 1]! - columns[start]! <= width) end++;
  return { text: value.slice(offset, points[end]), caret: { start: caretStart, end: points[target + 1]! - offset } };
}

/** Leave room for the active field when its translated label fills the row. */
export function prefixedInputView(prefix: string, state: TextInput, width: number): EditorLine {
  const label = clip(prefix, width - 1);
  return prependLine(label, inputView(state, width - displayWidth(label)));
}

/** Keep the current path and caret in view while reading a wrapped failure. */
export function pathInputWindow(label: string, input: TextInput, problem: string, width: number, height: number, scroll: number, key?: string) {
  const fields = [{ text: clip(label, width) }, inputView({ ...input }, width)];
  const details = problem ? wrapItemDetailRows([{ kind: 'error', text: problem }], width) : [];
  const available = Math.max(0, height - fields.length);
  const showPosition = details.length > available && available > 1;
  const capacity = Math.max(1, available - Number(showPosition));
  const page = itemDetailWindow(details, scroll, capacity, key);
  return {
    rows: [...fields, ...page.rows, ...(showPosition ? [{ text: page.summary }] : [])].slice(0, height),
    start: page.start, capacity, length: details.length,
  };
}
