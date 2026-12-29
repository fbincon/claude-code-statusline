import { join, resolve } from 'node:path';
import { DEFAULT_RUNTIME_DIRECTORY } from '@fbincon/statusline-core/config/file-rules';
import { nonBlankPath } from '@fbincon/statusline-core/integration/binding';
import { sample } from '@fbincon/statusline-platform/clocks';
import { processToken } from '@fbincon/statusline-platform/processes';
import { resolveConfigDirectory } from '@fbincon/statusline-platform/commands';
import type { Sample } from '@fbincon/statusline-core/timing/sample';
import { layoutOf, type Layout } from '../config/layout.js';
export interface RuntimeDirectories {
    configDir: string;
    runtimeRoot: string;
    cacheRoot: string;
    sessionsDir: string;
    layout?: Layout;
    runtimeOverride?: true;
}
export interface RuntimeContext extends RuntimeDirectories {
    sample(): Sample;
    nowMs(): number;
    processToken(pid: number): string | null;
}
export function runtimeDirectories(configDir?: string, environment: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): RuntimeDirectories {
    const directory = resolveConfigDirectory(configDir, environment.CLAUDE_CONFIG_DIR, cwd);
    const runtime = nonBlankPath(environment.CLAUDE_STATUSLINE_RUNTIME_DIR);
    const sessions = nonBlankPath(environment.CLAUDE_STATUSLINE_SESSIONS_DIR);
    const override = runtime === undefined ? undefined : resolve(cwd, runtime);
    const layout = layoutOf(directory);
    return {
        configDir: directory,
        runtimeRoot: override ?? (layout === 'current' ? directory : join(directory, DEFAULT_RUNTIME_DIRECTORY)),
        cacheRoot: override ?? directory,
        sessionsDir: sessions === undefined ? join(directory, 'sessions') : resolve(cwd, sessions),
        ...(layout === 'current' ? { layout, ...(override !== undefined ? { runtimeOverride: true as const } : {}) } : {}),
    };
}
export function runtimeContext(configDir?: string, environment: NodeJS.ProcessEnv = process.env): RuntimeContext {
    return { ...runtimeDirectories(configDir, environment),
        ...(nonBlankPath(environment.CLAUDE_STATUSLINE_RUNTIME_DIR) === undefined ? {} : { runtimeOverride: true as const }),
        sample, nowMs: () => Date.now(), processToken };
}
