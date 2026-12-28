import type { Operation, PackageControl, ResultFor } from '../contracts/ui.js';
import { text, type LocalizedText } from '../i18n/messages.js';
import { BackendError } from './backend.js';
import { semantic } from './history.js';
import {
    packageProgress, packageProgressInterval, readPackageExecution, receivePackageReview, samePackageExecution, type PackageManager,
} from './package-manager.js';

type PackageRead = Extract<Operation, 'package_review_status' | 'package_execute_status'>;
interface PackageReader {
    request<O extends PackageRead>(operation: O, payload: unknown, control?: PackageControl): ResultFor<O> | Promise<ResultFor<O>>;
}

const errors = new WeakMap<PackageManager, { id: string; message: LocalizedText }>();

export function packageRefreshError(view: PackageManager): LocalizedText | null {
    const failure = errors.get(view);
    return failure && failure.id === packageProgress(view)?.id && !view.closed && !view.input ? failure.message : null;
}

/** Poll an existing execution or review without changing its owner or control binding. */
export function packageObservationTarget(view: PackageManager) {
    const { owner, generation, mode } = view;
    const progress = packageProgress(view);
    if (!progress || view.closed || view.input || view.busy) return null;
    const paused = Boolean(view.paused);
    const control = view.execution?.control;
    const interval = packageProgressInterval(view);
    const current = () => !view.closed && !view.input && !view.busy && Boolean(view.paused) === paused &&
        view.mode === mode && view.owner === owner && view.generation === generation && packageProgress(view) === progress &&
        view.execution?.control === control;
    const identityError = () => new BackendError('identity', text('package.reason_identity'));
    return {
        owner: view, key: JSON.stringify([generation, owner, mode, progress.id]), interval, paused,
        async read(backend: PackageReader, manual: boolean, active: () => boolean = current): Promise<() => boolean> {
            if ((!manual && (paused || interval === null)) || !active() || !current()) return () => false;
            let accept: () => boolean;
            if ('control' in progress) {
                const next = await readPackageExecution(view, progress,
                    payload => backend.request('package_execute_status', payload, progress.control),
                    () => current() && active());
                if (!samePackageExecution(progress, next)) throw identityError();
                accept = () => {
                    view.execution = next;
                    return progress.state !== next.state || progress.stage !== next.stage || progress.running !== next.running ||
                        progress.transaction_id !== next.transaction_id || progress.error !== next.error ||
                        semantic(progress.results) !== semantic(next.results) ||
                        semantic(progress.integration_progress) !== semantic(next.integration_progress);
                };
            } else {
                if (progress.owner !== owner) throw identityError();
                const next = await backend.request('package_review_status', { id: progress.id, owner }, control);
                if (next.id !== progress.id || next.owner !== owner || semantic(next.request) !== semantic(progress.request)) throw identityError();
                accept = () => {
                    const previousMessage = view.message;
                    receivePackageReview(view, next);
                    return previousMessage !== view.message || progress.state !== next.state || progress.error !== next.error ||
                        semantic(progress.review) !== semantic(next.review);
                };
            }
            return () => {
                if (!active() || !current()) return false;
                const hadError = packageRefreshError(view) !== null;
                errors.delete(view);
                return accept() || hadError;
            };
        },
        failed(error: unknown): boolean {
            if (!current()) return false;
            const message = error instanceof BackendError && error.localization ? error.localization : text('package.reason_io_error');
            const changed = semantic(packageRefreshError(view)) !== semantic(message);
            errors.set(view, { id: progress.id, message });
            return changed;
        },
    };
}
