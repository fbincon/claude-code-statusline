/** A render must use one layout for display, profiles and any requested
 * observations. The read path has no dependency on installation or writers. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { join } from 'node:path';
import { PRODUCT_ROOT, roleRelative, type Layout } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { readLayoutRecord, type LayoutRecord } from './layout.js';
export type { Layout };

const selection = new AsyncLocalStorage<{ directory: string; layout: Layout }>();

export function selectedLayout(directory: string): Layout | undefined {
    const current = selection.getStore();
    return current?.directory === directory ? current.layout : undefined;
}

export function layoutRecord(directory: string): LayoutRecord | null {
    try { return readLayoutRecord(directory); }
    catch {
        throw new ConfigError('migration.ownership', { path: join(directory, PRODUCT_ROOT) }, 'configuration_conflict');
    }
}

/** An unmarked installation still uses its original paths. */
export function layoutOf(directory: string): Layout {
    return selectedLayout(directory) ?? layoutRecord(directory)?.active ?? 'legacy';
}

export function withLayout<T>(directory: string, layout: Layout, action: () => T): T {
    return selection.run({ directory, layout }, action);
}

export function renderFilePath(directory: string, role: 'display' | 'profiles'): string {
    return join(directory, roleRelative(role, layoutOf(directory)));
}
