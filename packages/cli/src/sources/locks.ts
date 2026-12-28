import { join } from 'node:path';
import { roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { usesLegacyLocks } from '../config/layout.js';

export type SourceLock = 'observations' | 'terminal-jobs';

/** Migrated installations keep using the lock files that their old writers know. */
export function sourceLockPath(configDir: string, lock: SourceLock, legacy = usesLegacyLocks(configDir)): string {
    const base = legacy ? roleRelative('source-state', 'legacy')
        : join(roleRelative('runtime-locks', 'current'), 'sources');
    return join(configDir, base, lock + '.lock');
}
