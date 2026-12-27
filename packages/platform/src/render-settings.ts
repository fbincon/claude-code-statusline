import { lstatSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { readDiagnosticFile } from './diagnostic-files.js';
import { isLinkOrReparse } from './files.js';
import { projectPaths } from './project-paths.js';

const managedRoot = process.platform === 'win32' ? 'C:\\Program Files\\ClaudeCode'
    : process.platform === 'darwin' ? '/Library/Application Support/ClaudeCode' : '/etc/claude-code';
const metadata = (path: string) => lstatSync(path, { throwIfNoEntry: false });

/** A host payload doesn't advertise the effective refresh interval. Files in
 * the project can veto a timer but never enable background work or supply a
 * command. Do not interpret managed policy, links or unusual file types here. */
export function allowsPeriodicRender(launch: string | null, agrees: (raw: Buffer) => boolean,
    policyRoot = managedRoot): boolean {
    try {
        if (metadata(join(policyRoot, 'managed-settings.json')) || metadata(join(policyRoot, 'managed-settings.d'))) return false;
        const start = launch ?? process.cwd();
        if (!isAbsolute(start) || process.platform === 'win32' && !/^[a-z]:[\\/]/iu.test(start)) return false;
        // Check both the launch directory and the enclosing Git project.
        // Avoid running Git (including when only a timer is enabled).
        const canonical = projectPaths.canonical(start);
        if (!canonical || process.platform === 'win32' && !/^[a-z]:\\/iu.test(canonical)) return false;
        let directory = canonical;
        for (let depth = 0; depth < 32; depth++) {
            const marker = join(directory, '.git'), git = metadata(marker);
            // Linked worktrees may take local settings from another checkout.
            // A marker file cannot establish that no such override exists.
            if (git && (!git.isDirectory() || isLinkOrReparse(marker, git))) return false;
            if (depth === 0 || git) {
                const local = join(directory, '.claude');
                const folder = metadata(local);
                if (folder) {
                    if (!folder.isDirectory() || isLinkOrReparse(local, folder)) return false;
                    for (const name of ['settings.json', 'settings.local.json']) {
                        const file = join(local, name), info = metadata(file);
                        if (!info) continue;
                        if (!info.isFile() || info.size > 1024 * 1024) return false;
                        const raw = readDiagnosticFile(file);
                        if (!raw || !agrees(raw)) return false;
                    }
                }
            }
            const parent = dirname(directory);
            if (git || parent === directory) return true;
            directory = parent;
        }
    } catch { /* Uncertain local settings keep the synchronous path. */ }
    return false;
}
