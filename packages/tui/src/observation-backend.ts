import type { PackageControl, ResultFor } from '@fbincon/statusline-core/contracts/ui';
import type { Backend } from './session.js';

export type ObserveOperation = 'task_details' | 'read_ui_preferences' | 'package_review_status' |
    'package_execute_status' | 'source_status' | 'source_inspect' | 'sources_read' | 'profiles_read' |
    'preview' | 'explain' | 'diagnose_file' | 'preset';
export interface ObserveOptions {
    /** Automatic profile comparisons can reuse the last host version. */
    automatic?: boolean;
}

/** Production sessions inject a cancellable reader. In-process backends use the same operations. */
export async function observeBackend<O extends ObserveOperation>(
    backend: Backend, operation: O, payload: unknown, signal: AbortSignal, control?: PackageControl, options?: ObserveOptions,
): Promise<ResultFor<O>> {
    signal.throwIfAborted();
    if (backend.observe) return backend.observe(operation, payload, signal, control, options);
    const result = control && backend.control
        ? await backend.control(control, operation, payload)
        : await backend.request(operation, payload);
    signal.throwIfAborted();
    return result;
}
