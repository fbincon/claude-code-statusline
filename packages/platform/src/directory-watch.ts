import { existsSync, watch } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { guardArtifactPath } from './file-access.js';
import { isLinkOrReparse } from './files.js';

/** Directory events are only hints. The caller still reads its normal guarded snapshot. */
export function watchDirectoryEntries(directory: string, filenames: readonly string[], hint: (name: string) => void): () => void {
    const names = new Set(filenames);
    let active = true;
    try {
        // Watching the parent keeps atomic edit-by-rename visible, without following any file.
        const watcher = watch(directory, { persistent: false }, (_event, filename) => {
            if (active && filename !== null && names.has(filename)) hint(filename);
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

/** Reopen watches when a managed parent is created or replaced. A missing
 * directory is normal before the first save or while choosing a layout. */
export function watchNestedDirectoryEntries(root: string, files: ReadonlyMap<string, readonly string[]>, hint: () => void): () => void {
    root = resolve(root);
    const groups = new Map<string, { files: Set<string>; children: Set<string> }>();
    function group(path: string) {
        let names = groups.get(path);
        if (!names) groups.set(path, names = { files: new Set(), children: new Set() });
        return names;
    }
    for (const [path, names] of files) {
        const directory = resolve(path), child = relative(root, directory);
        if (isAbsolute(child) || child === '..' || child.startsWith('..' + sep)) continue;
        for (const name of names) group(directory).files.add(name);
        for (let path = directory; path !== root; path = dirname(path))
            group(dirname(path)).children.add(basename(path));
    }
    const directories = [...groups].sort(([left], [right]) => left.length - right.length);
    const watches: (() => void)[] = [];
    let active = true;
    function clear() { for (const close of watches.splice(0)) close(); }
    function subscribe() {
        clear();
        if (!active) return;
        let nearest = root, next = basename(root);
        while (!existsSync(nearest) && nearest !== dirname(nearest)) {
            next = basename(nearest);
            nearest = dirname(nearest);
        }
        if (nearest !== root) {
            watches.push(watchDirectoryEntries(nearest, [next], () => { subscribe(); hint(); }));
            return;
        }
        for (const [directory, names] of directories) {
            try {
                if (directory !== root) guardArtifactPath(root, directory);
                else if (isLinkOrReparse(directory)) continue;
            } catch { continue; }
            watches.push(watchDirectoryEntries(directory, [...names.files, ...names.children], name => {
                if (names.children.has(name)) subscribe();
                hint();
            }));
        }
    }
    subscribe();
    return () => { active = false; clear(); };
}
