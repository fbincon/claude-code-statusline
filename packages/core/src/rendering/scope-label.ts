import type { DisplayDraft, ScopeLabelCondition } from '../contracts/ui.js';
import type { RenderEnvironment } from './context.js';

/** Eligibility precedes width fitting. A disabled custom renderer leaves the host in charge. */
export function scopeLabelCondition(config: DisplayDraft, env: RenderEnvironment, data: unknown): ScopeLabelCondition {
    if (config.subagents.enabled && config.subagents.row_limit === 0 && env.managesAgentRows)
        return 'rows_hidden';
    const active = env.hasActiveSubagents(data);
    return active === null ? 'unknown' : active ? 'active' : 'inactive';
}
