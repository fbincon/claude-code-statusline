import { clip, clusterWidth, displayWidth, graphemes } from '../unicode/index.js';
import { t, type Language } from '../i18n/messages.js';
import type { TaskViewer } from './task-viewer.js';

export function taskText(value: string): string {
    return value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu, '').replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/gu, '');
}

/** Keep tenths for short tasks, carrying a rounded second across minutes. */
export function taskDuration(seconds: number): string {
    const tenths = Math.round(seconds * 10);
    if (!Number.isSafeInteger(tenths)) return seconds.toFixed(1) + 's';
    const minutes = Math.floor(tenths / 600);
    const rest = (tenths % 600 / 10).toFixed(1) + 's';
    if (!minutes) return rest;
    const hours = Math.floor(minutes / 60);
    const prefix = hours ? hours + 'h ' + String(minutes % 60).padStart(2, '0') : String(minutes);
    return prefix + 'm ' + rest.padStart(5, '0');
}

/** Keep both ends of an identifier. E and the identity editor expose the original. */
export function shortTaskId(id: string, width: number): string {
    const value = taskText(id);
    if (width < 5 || displayWidth(value) <= width) return clip(value, width);
    const parts = graphemes(value);
    let suffix = '', used = 0;
    const end = Math.min(8, Math.floor((width - 1) / 2));
    for (let index = parts.length - 1; index >= 0; index--) {
        const cells = clusterWidth(parts[index]!);
        if (used + cells > end) break;
        suffix = parts[index]! + suffix;
        used += cells;
    }
    return clip(value, width - used) + suffix;
}

/** Keep the right column in view, even under CJK labels or very long IDs. */
export function taskColumns(left: string, right: string, width: number): string {
    const gap = width - displayWidth(left) - displayWidth(right);
    return left + ' '.repeat(Math.max(1, gap)) + right;
}

function labeledId(language: Language, key: string, id: string, width: number): string {
    const budget = Math.min(18, width - displayWidth(t(key, language, { value: '' })));
    return clip(t(key, language, { value: shortTaskId(id, budget) }), width);
}

export function taskIdentitySummary(view: TaskViewer, width: number): string {
    const { language, prompt, session, report } = view;
    const id = prompt ?? report?.prompt_id;
    const mode = prompt === null ? 'task.viewer.following' : 'task.viewer.fixed';
    const current = t('task.viewer.current', language);
    // Prefer one complete short task ID over two ambiguous abbreviations.
    // Longer IDs keep both ends, with the full values on the sources page.
    const idWidth = id ? displayWidth(id) : 0;
    const required = id ? displayWidth(t(mode, language, { value: '' })) + (idWidth <= 18 ? idWidth : 9) : displayWidth(current);
    const sessionMin = displayWidth(t('task.session', language, { value: '' })) + Math.min(8, displayWidth(session));
    const room = session && width >= required + sessionMin + 3;
    const maximum = room ? width - sessionMin - 3 : width;
    const selection = id ? labeledId(language, mode, id, maximum) : clip(current, maximum);
    if (!room) return selection;
    const label = labeledId(language, 'task.session', session, width - displayWidth(selection) - 3);
    return selection + ' · ' + label;
}
