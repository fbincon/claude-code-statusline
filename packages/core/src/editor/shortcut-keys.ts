import type { TextKey } from './text-input.js';

const reservedControl = new Set(['Ctrl+C', 'Ctrl+G', 'Ctrl+H', 'Ctrl+I', 'Ctrl+J', 'Ctrl+K', 'Ctrl+M', 'Ctrl+U']);

/** Preserve case-insensitive letters, shifted punctuation, reverse Tab and the two undo spellings. */
export function isUnsupportedShortcut(event: TextKey): boolean {
  if (event.text || event.paste || event.overflow) return false;
  if (event.meta) return true;
  const { key, ctrl, shift } = event;
  if (ctrl) {
    if (key === '_' || !shift && key === '/' || shift && key === '-') return false;
    return !!shift || !/^[a-z]$/i.test(key);
  }
  return !!shift && key !== 'tab' && (key.length !== 1 || key === ' ');
}

export function keyToken(event: TextKey): string | null {
  if (event.text || event.paste || event.overflow || isUnsupportedShortcut(event)) return null;
  const { key } = event;
  if (event.ctrl) {
    if (key === '/' || key === '_' || key === '-') return 'Ctrl+/';
    return 'Ctrl+' + key.toUpperCase();
  }
  switch (key) {
    case ' ': case 'space': return 'Space';
    case 'return': case 'enter': return 'Enter';
    case 'left': return 'Left';
    case 'right': return 'Right';
    case 'escape': case 'esc': return 'Esc';
    case 'delete': return 'Delete';
    default:
      if (functionKey(key.toUpperCase())) return key.toUpperCase();
      return key.length === 1 && /^[!-~]$/.test(key) ? key.toUpperCase() : null;
  }
}

export function functionKey(key: string): boolean {
  return /^F(?:[1-9]|1[0-2])$/.test(key);
}

export function extendedKey(key: string): boolean {
  return key === 'Delete' || key === 'Ctrl+/' || functionKey(key);
}

export function assignableKey(key: string): boolean {
  if (key.length === 1) return /^[!-`{-~]$/.test(key);
  return ['Space', 'Enter', 'Left', 'Right'].includes(key) || extendedKey(key) ||
    key.length === 6 && /^Ctrl\+[A-Z]$/.test(key) && !reservedControl.has(key);
}
