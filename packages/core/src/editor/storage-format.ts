import { t, type Language } from '../i18n/messages.js';

/** UI and text CLI only. Machine-readable results keep the original logical byte counts. */
export function storageBytes(bytes: number | null, language: Language): string {
    if (bytes === null) return t('storage.unknown', language);
    let size = bytes, unit = 0;
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
    while (size >= 1024 && unit < units.length - 1) {
        size /= 1024;
        unit++;
    }
    return (unit ? size.toFixed(1) : String(bytes)) + ' ' + units[unit];
}

export function storageAge(createdAt: string | null, language: Language, now = Date.now()): string {
    const elapsed = createdAt ? now - Date.parse(createdAt) : NaN;
    if (!Number.isFinite(elapsed) || elapsed < 0) return t('storage.unknown', language);
    const minutes = Math.floor(elapsed / 60_000);
    if (minutes < 1) return t('storage.age.recent', language);
    if (minutes < 60) return t('storage.age.minutes', language, { n: minutes });
    if (minutes < 1440) return t('storage.age.hours', language, { n: Math.floor(minutes / 60) });
    return t('storage.age.days', language, { n: Math.floor(minutes / 1440) });
}

export const storageKind = (kind: string, language: Language) => t('storage.kind.' + kind, language, {}, kind);
export const storageReason = (code: string, language: Language) => t('storage.reason.' + code, language, {}, code);
export const storageRole = (role: string, language: Language) => t('storage.role.' + role, language, {}, role);
export const restoreAction = (action: string, language: Language) => t('storage.action.' + action, language, {}, action);

/** Preserve a path's visible boundaries without handing terminal controls to the renderer. */
export function storageText(value: string): string {
    return value.replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu,
        char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
}

/** The editor shows literal recovery arguments. The CLI uses its bound launch spec. */
export function recoveryCommand(args: string[]): string {
    const windows = args.some(arg => /^(?:[A-Za-z]:\\|\\\\)/u.test(arg));
    const quote = (arg: string) => "'" + arg.replaceAll("'", windows ? "''" : "'\\''") + "'";
    return [windows ? 'claude-statusline.cmd' : 'claude-statusline',
        ...args.map(arg => /^[A-Za-z0-9._:-]+$/u.test(arg) ? arg : quote(storageText(arg)))].join(' ');
}
