import { homedir } from 'node:os';
import { CONFIG_FILENAME } from '@fbincon/statusline-core/config/display';
import { MAX_PROFILES_BYTES, PROFILES_FILENAME } from '@fbincon/statusline-core/config/profiles';
import { object } from '@fbincon/statusline-core/runtime/values';
import { supportsLinks } from '@fbincon/statusline-core/terminal/links';
import { revision, sha256 } from '@fbincon/statusline-platform/hash';
import { readBoundedRegularFile } from '@fbincon/statusline-platform/regular-file';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import type { RenderConfigurationFiles } from '../rendering/main.js';
import { layoutPath } from '../config/layout.js';
import { safeTarget } from './paths.js';

export const AGENT_ROW_PROTOCOL_BYTES = 8 * 1024 * 1024;
const TERMINAL = new Set(['completed', 'failed', 'killed', 'interrupted']);

/** Reuse binds the exact configuration bytes supplied to the render. */
export function retainedAgentRowInputs(directory: string, data: Record<string, unknown>) {
    const { reuse: _reuse, tasks, ...input } = data;
    if (!Array.isArray(tasks) || !tasks.length || tasks.some(task => !object(task) || !TERMINAL.has(task.status as string))) return;
    try {
        const read = (name: string, maximum: number) => {
            const path = layoutPath(directory, name);
            safeTarget(directory, path);
            return readBoundedRegularFile(path, maximum);
        };
        const files: RenderConfigurationFiles = {
            display: read(CONFIG_FILENAME, 32 * 1024 * 1024),
            profiles: read(PROFILES_FILENAME, MAX_PROFILES_BYTES),
        };
        const digest = (bytes: Buffer | null) => bytes === null ? null : sha256(bytes);
        const key = revision([directory, input, tasks, digest(files.display), digest(files.profiles),
            homedir(), supportsLinks(process.env), Boolean(process.env.WSL_INTEROP || process.env.WSL_DISTRO_NAME)]);
        return { files, key };
    } catch {
        // An input we cannot verify still has the normal rendering path.
        return undefined;
    }
}

export function noProjectBindings(bytes: Buffer | null) {
    if (bytes === null) return true;
    try {
        const value: unknown = JSON.parse(decodeUtf8(bytes));
        return object(value) && Array.isArray(value.bindings) && !value.bindings.length;
    } catch { return false; }
}
