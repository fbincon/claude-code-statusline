/** Unicode 18.0 cells and extended graphemes; mirrors rendering/text.py. */
import * as data from './generated-unicode.js';

const PRINTABLE_ASCII = /^[\x20-\x7e]*$/u;
const CACHE_ENTRIES = 512;
const MAX_CACHED_TEXT = 128;
const cellWidths = new Map<number, number>();
const breakProperties = new Map<number, number>();
const textWidths = new Map<string, number>();

function remember<K>(cache: Map<K, number>, key: K, value: number): number {
  if (cache.size >= CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
  return value;
}

type Ranges = readonly (readonly [number, number])[];
function contains(code: number, ranges: Ranges): boolean {
  let low = 0, high = ranges.length;
  while (low < high) {
    const middle = (low + high) >>> 1, range = ranges[middle]!;
    if (code < range[0]) high = middle;
    else if (code > range[1]) low = middle + 1;
    else return true;
  }
  return false;
}
export function cellWidth(character: string): number {
  return character ? codePointWidth(character.codePointAt(0)!) : 0;
}
function codePointWidth(code: number): number {
  if (32 <= code && code < 127) return 1;
  if (code < 32 || (0x7f <= code && code < 0xa0) || (0xd800 <= code && code <= 0xdfff)) return 0;
  const cached = cellWidths.get(code);
  if (cached !== undefined) return cached;
  const width = contains(code, data.ZERO_WIDTH()) ? 0 : contains(code, data.WIDE_EASTASIAN()) ? 2 : 1;
  return remember(cellWidths, code, width);
}
function property(code: number): number {
  if (32 <= code && code < 127) return 0;
  if (0xac00 <= code && code <= 0xd7a3) return (code - 0xac00) % 28 === 0 ? 12 : 13;
  const cached = breakProperties.get(code);
  if (cached !== undefined) return cached;
  const ranges = data.BREAK_PROPERTIES();
  let low = 0, high = ranges.length;
  while (low < high) {
    const middle = (low + high) >>> 1, range = ranges[middle]!;
    if (code < range[0]) high = middle;
    else if (code > range[1]) low = middle + 1;
    else return remember(breakProperties, code, range[2]);
  }
  return remember(breakProperties, code, 0);
}
export function graphemes(text: string): string[] {
  const chars = [...text];
  if (PRINTABLE_ASCII.test(text)) return chars;
  const groups: string[] = [];
  let start = 0, previous = property(chars[0]!.codePointAt(0)!), regional = Number(previous === 6);
  for (let index = 1; index < chars.length; index++) {
    const code = chars[index]!.codePointAt(0)!, current = property(code);
    let boundary = true;
    if (previous === 1 && current === 2) boundary = false;
    else if ((previous >= 1 && previous <= 3) || (current >= 1 && current <= 3)) { /* GB4/5 */ }
    else if ((previous === 9 && [9, 10, 12, 13].includes(current)) ||
      ([10, 12].includes(previous) && [10, 11].includes(current)) ||
      ([11, 13].includes(previous) && current === 11)) boundary = false;
    else if (current === 4 || current === 5 || current === 8 || previous === 7) boundary = false;
    else if (code >= 0x80 && contains(code, data.INCB_CONSONANT())) {
      let cursor = index - 1;
      while (cursor >= start && contains(chars[cursor]!.codePointAt(0)!, data.INCB_EXTEND())) cursor--;
      if (cursor >= start && contains(chars[cursor]!.codePointAt(0)!, data.INCB_LINKER())) boundary = false;
    }
    if (boundary && previous === 5 && contains(code, data.EXTENDED_PICTOGRAPHIC())) {
      let cursor = index - 2;
      while (cursor >= start && property(chars[cursor]!.codePointAt(0)!) === 4) cursor--;
      if (cursor >= start && contains(chars[cursor]!.codePointAt(0)!, data.EXTENDED_PICTOGRAPHIC())) boundary = false;
    }
    if (previous === 6 && current === 6) boundary = regional % 2 === 0;
    if (boundary) {
      groups.push(index === start + 1 ? chars[start]! : chars.slice(start, index).join(''));
      start = index;
    }
    regional = current === 6 && previous === 6 ? regional + 1 : Number(current === 6);
    previous = current;
  }
  groups.push(start === chars.length - 1 ? chars[start]! : chars.slice(start).join(''));
  return groups;
}
export function clusterWidth(cluster: string): number {
  const first = cluster.codePointAt(0);
  if (first === undefined) return 0;
  if (cluster.length === (first > 0xffff ? 2 : 1)) return codePointWidth(first);
  const chars = [...cluster];
  let total = 0, pending = 0, lastCode = -1, lastWidth = 0, base = false, virama = false, regional = 0;
  for (let index = 0; index < chars.length; index++) {
    const code = chars[index]!.codePointAt(0)!;
    if (code === 0x200d) {
      if (!virama && index + 1 < chars.length) index++;
      if (!virama) lastWidth = 0;
      continue;
    }
    if (code === 0xfe0f && base) {
      if (contains(lastCode, data.VS16_NARROW_TO_WIDE())) pending = 2;
      base = false; continue;
    }
    if (code === 0xfe0e && base) {
      if (contains(lastCode, data.VS15_WIDE_TO_NARROW()) && lastWidth === 2) pending = Math.max(0, pending - 1);
      base = false; continue;
    }
    if (code >= 0x1f1e6 && code <= 0x1f1ff) {
      regional++;
      if (regional % 2 === 0) { lastCode = code; continue; }
    } else if (code >= 0x1f3fb && code <= 0x1f3ff &&
      (contains(lastCode, data.EXTENDED_PICTOGRAPHIC()) || (lastCode >= 0x1f1e6 && lastCode <= 0x1f1ff))) continue;
    const width = codePointWidth(code);
    if (width) {
      if (virama) pending = 2;
      else { total += pending; pending = width; }
      lastCode = code; lastWidth = width; base = true; virama = false;
    } else if (contains(code, data.VIRAMA())) virama = true;
    else if (base && contains(code, data.CATEGORY_MC())) { pending = 2; base = false; virama = false; }
    else virama = false;
  }
  return total + pending;
}
export function displayWidth(text: string): number {
  if (PRINTABLE_ASCII.test(text)) return text.length;
  // Repeated labels and hints share measurements. Large snippets stay out of the cache.
  const cacheable = text.length <= MAX_CACHED_TEXT;
  const cached = cacheable ? textWidths.get(text) : undefined;
  if (cached !== undefined) return cached;
  let width = 0;
  for (const cluster of graphemes(text)) width += clusterWidth(cluster);
  return cacheable ? remember(textWidths, text, width) : width;
}
export function clip(text: string, width: number, ellipsis = '…'): string {
  width = Math.max(0, Math.floor(width));
  if (!width) return '';
  const ascii = PRINTABLE_ASCII.test(text);
  const known = ascii ? text.length : text.length <= MAX_CACHED_TEXT ? textWidths.get(text) : undefined;
  if (known !== undefined && known <= width) return text;
  let suffixWidth = displayWidth(ellipsis);
  if (suffixWidth > width) { ellipsis = ''; suffixWidth = 0; }
  if (ascii) return text.slice(0, width - suffixWidth) + ellipsis;
  // Measure unknown text once. Keep the last whole-cluster cut for the
  // suffix, but only use it if the full text would actually overflow.
  let used = 0, end = 0;
  for (const cluster of graphemes(text)) {
    used += clusterWidth(cluster);
    if (used <= width - suffixWidth) end += cluster.length;
    else if (known !== undefined || used > width) return text.slice(0, end) + ellipsis;
  }
  if (text.length <= MAX_CACHED_TEXT) remember(textWidths, text, used);
  return text;
}
