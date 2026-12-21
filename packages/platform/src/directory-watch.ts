import { watch } from 'node:fs';

/** Directory events are only hints. The caller still reads its normal guarded snapshot. */
export function watchDirectoryEntries(directory: string, filenames: readonly string[], hint: () => void): () => void {
    const names = new Set(filenames);
    let active = true;
    try {
        // Watching the parent keeps atomic edit-by-rename visible, without following any file.
        const watcher = watch(directory, { persistent: false }, (_event, filename) => {
            if (active && filename !== null && names.has(filename)) hint();
        });
        const close = () => {
            if (!active) return;
            active = false;
            watcher.close();
        };
        watcher.on('error', close);
        watcher.on('close', () => { active = false; });
        return close;
    } catch {
        return () => {};
    }
}
