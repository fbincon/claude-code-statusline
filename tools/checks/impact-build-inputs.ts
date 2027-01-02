/** Observe workspace and compiler configuration ownership in an immutable Git tree. */
import { posix } from 'node:path';
import ts from 'typescript';
import type { Blob } from './impact-content.ts';
import { productPath } from './typescript-projects.ts';

type SourceTree = ReadonlyMap<string, Blob>;
const ROOT = '/checkout';
const isRegular = (blob: Blob | undefined) => blob?.mode === '100644' || blob?.mode === '100755';

function workspaceDirectories(entries: SourceTree): Set<string> {
    const manifest = entries.get('package.json');
    if (!manifest || !isRegular(manifest)) return new Set();
    const workspaces = JSON.parse(manifest.bytes().toString('utf8')).workspaces;
    const patterns = Array.isArray(workspaces) ? workspaces : workspaces?.packages;
    if (!Array.isArray(patterns)) return new Set();
    const available = new Set([...entries].filter(([path, blob]) => path.endsWith('/package.json') && isRegular(blob))
        .map(([path]) => posix.dirname(path)));
    const selected = new Set<string>();
    for (const pattern of patterns) {
        if (typeof pattern !== 'string') continue;
        const excluded = pattern.startsWith('!'), glob = excluded ? pattern.slice(1) : pattern;
        if (!productPath(glob)) continue;
        for (const directory of available) {
            if (!posix.matchesGlob(directory, glob)) continue;
            if (excluded) selected.delete(directory);
            else selected.add(directory);
        }
    }
    return selected;
}

function projectConfigurationFiles(entries: SourceTree): Set<string> {
    if (!isRegular(entries.get('tsconfig.json'))) return new Set();
    const configurations = new Set<string>(), visited = new Set<string>(), directories = new Set([ROOT]);
    for (const name of entries.keys()) {
        for (let directory = posix.dirname(ROOT + '/' + name); !directories.has(directory); directory = posix.dirname(directory))
            directories.add(directory);
    }
    const resolve = (absolute: string) => {
        const name = absolute.startsWith(ROOT + '/') && absolute.slice(ROOT.length + 1);
        return productPath(name) && isRegular(entries.get(name)) ? name : undefined;
    };
    const host = {
        getCurrentDirectory: () => ROOT,
        useCaseSensitiveFileNames: true,
        fileExists: (absolute: string) => resolve(absolute) !== undefined,
        directoryExists: (absolute: string) => directories.has(absolute),
        readFile(absolute: string) {
            const name = resolve(absolute);
            if (!name) return undefined;
            configurations.add(name);
            return entries.get(name)!.bytes().toString('utf8');
        },
        // The planner follows configuration and references only. The real
        // compiler later resolves source files, options and installed dependencies.
        readDirectory: () => [],
        onUnRecoverableConfigFileDiagnostic: () => undefined,
    };
    function visit(absolute: string) {
        if (!resolve(absolute) || visited.has(absolute)) return;
        visited.add(absolute);
        const parsed = ts.getParsedCommandLineOfConfigFile(absolute, {}, host);
        for (const reference of parsed?.projectReferences ?? []) visit(ts.resolveProjectReferencePath(reference));
    }
    visit(ROOT + '/tsconfig.json');
    return configurations;
}

export function buildInputsAt(entries: SourceTree): Set<string> {
    const workspaces = workspaceDirectories(entries), inputs = projectConfigurationFiles(entries);
    for (const directory of workspaces) inputs.add(directory + '/package.json');
    for (const path of entries.keys()) {
        for (let directory = posix.dirname(path); directory !== '.'; directory = posix.dirname(directory)) {
            if (!workspaces.has(directory)) continue;
            if (/^(?:src|resources)\//u.test(path.slice(directory.length + 1))) inputs.add(path);
            break;
        }
    }
    return inputs;
}
