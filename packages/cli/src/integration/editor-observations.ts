import { isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { detectClaudeVersion, parseClaudeVersion } from '@fbincon/statusline-platform/commands';
import { ObservationProcess } from '@fbincon/statusline-platform/observation-process';
import { runSourceProcess } from '@fbincon/statusline-platform/source-process';
import type { Operation, PackageControl, PackageExecution, PackageReviewJob, ResultFor } from '@fbincon/statusline-core/contracts/ui';
import { BackendError, parseResponse, readRetainedExecutionStatus, requestText } from '@fbincon/statusline-core/editor/backend';
import { text } from '@fbincon/statusline-core/i18n/messages';
import type { ObserveOperation, ObserveOptions } from '@fbincon/statusline-tui/session';
import type { ConfigurationContext } from '../config/service.js';
import type { RuntimeContext } from '../runtime/context.js';
import { packageHistoryPaths } from '../management/store.js';
import { isLocalRead, needsHostSnapshot, type ObservationMessage, type ObservationReply, type VerifyControlMessage } from './observation-message.js';

// Amortize version probes across automatic comparisons. Explicit profile reads
// need the current version before offering a revision for a write.
const HOST_SNAPSHOT_MS = 30_000;
const controlIdentityError = () => new BackendError('identity', text('package.reason_identity'));
type ReviewIdentity = Pick<PackageReviewJob, 'id' | 'owner' | 'request'> & { executionId: string | null };

function matchesReview(review: ReviewIdentity, result: PackageReviewJob): boolean {
    return result.id === review.id && result.owner === review.owner && isDeepStrictEqual(result.request, review.request);
}

/** Installed editors can outlive their original package. Only a verified handoff supplies the control. */
export class EditorObservations {
    private readonly reader = new ObservationProcess(new URL('./observation-worker.js', import.meta.url));
    private readonly lifetime = new AbortController();
    private readonly activeReads = new Set<Promise<unknown>>();
    private execution?: Pick<PackageExecution, 'id' | 'control'>;
    private review?: ReviewIdentity;
    private hostSnapshot?: { version: readonly number[] | null; expiresAt: number };

    constructor(private readonly context: ConfigurationContext, private readonly runtime?: RuntimeContext,
        private readonly now: () => number = () => performance.now()) {}

    remember<O extends Operation>(operation: O, result: ResultFor<O>): ResultFor<O> {
        const execution = operation === 'package_execute_start' ? result as PackageExecution
            : operation === 'package_status' ? (result as ResultFor<'package_status'>).execution : null;
        if (execution) this.execution = { id: execution.id, control: { ...execution.control, args: [...execution.control.args] } };
        if (operation === 'package_review_start') this.rememberReview(result as PackageReviewJob, null);
        if (operation === 'describe' || operation === 'read' || operation === 'apply') {
            const { host_version: version } = (result as ResultFor<'describe' | 'read' | 'apply'>).capabilities;
            this.rememberHostVersion(version === null ? null : parseClaudeVersion(version));
        }
        return result;
    }

    private rememberReview({ id, owner, request }: PackageReviewJob, executionId: string | null): void {
        this.review = { id, owner, request: { ...request }, executionId };
    }

    private rememberHostVersion(version: readonly number[] | null): readonly number[] | null {
        const snapshot = version && [...version];
        this.hostSnapshot = { version: snapshot, expiresAt: this.now() + HOST_SNAPSHOT_MS };
        return snapshot;
    }

    private cachedHostVersion(): readonly number[] | null | undefined {
        if (this.hostSnapshot && this.now() < this.hostSnapshot.expiresAt) return this.hostSnapshot.version;
        return undefined;
    }

    private track<T>(request: Promise<T>): Promise<T> {
        this.activeReads.add(request);
        return request.finally(() => this.activeReads.delete(request));
    }

    control<O extends Operation>(control: PackageControl, operation: O, payload: unknown): Promise<ResultFor<O>> {
        if (operation === 'package_review_status')
            return this.read(operation, payload, this.lifetime.signal, control) as Promise<ResultFor<O>>;
        return this.track(this.requestControl(control, operation, payload, this.lifetime.signal));
    }

    private acquiredExecution(control: PackageControl) {
        const saved = this.execution;
        if (!saved || !/^execution-[0-9a-f-]{36}$/u.test(saved.id) ||
            control.config_dir !== this.context.configDir || control.config_dir !== saved.control.config_dir ||
            control.executable !== saved.control.executable || !isAbsolute(control.executable) ||
            control.args.length !== 1 || control.args[0] !== saved.control.args[0]) {
            throw controlIdentityError();
        }
        return saved;
    }

    private reviewIdentity(payload: unknown): ReviewIdentity {
        const review = this.review;
        if (!review || !/^review-[0-9a-f-]{36}$/u.test(review.id) ||
            typeof payload !== 'object' || payload === null || !('id' in payload) || !('owner' in payload) ||
            payload.id !== review.id || payload.owner !== review.owner) throw controlIdentityError();
        return review;
    }

    private async requestControl<O extends Operation>(control: PackageControl, operation: O, payload: unknown, signal: AbortSignal): Promise<ResultFor<O>> {
        signal.throwIfAborted();
        const saved = this.acquiredExecution(control);
        const review = operation === 'package_review_status' ? this.reviewIdentity(payload) : undefined;
        if (review && review.executionId !== saved.id) throw controlIdentityError();
        if (operation === 'package_execute_status' || operation === 'package_execute_detach') {
            if (typeof payload !== 'object' || payload === null || !('id' in payload) || payload.id !== saved.id)
                throw controlIdentityError();
        }
        const allowed = packageHistoryPaths(control.config_dir, 'executions', saved.id)
            .some(folder => control.args[0] === join(folder, 'runner', 'bin', 'claude-statusline.js'));
        if (!allowed) throw controlIdentityError();
        const verify: VerifyControlMessage = {
            operation: 'verify_retained_control', configDir: this.context.configDir, id: saved.id,
            entry: saved.control.args[0]!, executable: saved.control.executable,
        };
        const verifyEntry = async () => {
            const verification = await this.reader.request(verify, signal) as ObservationReply;
            signal.throwIfAborted();
            if (!('result' in verification) || verification.result !== true || this.execution !== saved ||
                review && this.review !== review) throw controlIdentityError();
        };
        await verifyEntry();
        const exchange = async (input: string) => {
            signal.throwIfAborted();
            if (this.execution !== saved) throw controlIdentityError();
            // Reconnected runs can record a different Node installation.
            // Execute the verified JS entry using this editor's Node.
            const result = await runSourceProcess({ executable: process.execPath,
                args: [saved.control.args[0]!, 'ui', '--config-dir', saved.control.config_dir],
                cwd: process.cwd(), environment: process.env, input, timeoutMs: 30_000, signal });
            signal.throwIfAborted();
            const complete = result.reason === 'completed' || result.reason === 'exit';
            return { exitCode: result.code ?? 2, stdout: complete ? result.stdout : '', stderr: result.reason,
                isStdoutTruncated: result.reason === 'output_limit' };
        };
        const value = operation === 'package_execute_status'
            ? await readRetainedExecutionStatus(payload, exchange, verifyEntry) as ResultFor<O>
            : parseResponse(operation, await exchange(requestText(operation, payload)));
        if (operation === 'package_execute_status' || operation === 'package_execute_detach') {
            const execution = value as PackageExecution;
            if (!isDeepStrictEqual(this.execution, saved) ||
                execution.id !== saved.id || !isDeepStrictEqual(execution.control, saved.control))
                throw controlIdentityError();
        }
        if (review && (this.review !== review || this.execution !== saved || !matchesReview(review, value as PackageReviewJob)))
            throw controlIdentityError();
        if (operation === 'package_review_start') {
            const job = value as PackageReviewJob;
            if (this.execution !== saved || typeof payload !== 'object' || payload === null || !('owner' in payload) ||
                !('request' in payload) || job.owner !== payload.owner || !isDeepStrictEqual(job.request, payload.request))
                throw controlIdentityError();
            this.rememberReview(job, saved.id);
            return value;
        }
        return this.remember(operation, value);
    }

    read<O extends ObserveOperation>(operation: O, payload: unknown, signal = this.lifetime.signal, control?: PackageControl,
        options?: ObserveOptions): Promise<ResultFor<O>> {
        const active = signal === this.lifetime.signal ? signal : AbortSignal.any([signal, this.lifetime.signal]);
        return this.track(this.query(operation, payload, active, control, options));
    }

    private async query<O extends ObserveOperation>(operation: O, payload: unknown, signal: AbortSignal, control?: PackageControl,
        options?: ObserveOptions): Promise<ResultFor<O>> {
        signal.throwIfAborted();
        if (operation === 'package_execute_status' && control) return this.requestControl(control, operation, payload, signal);
        if (!isLocalRead(operation) || control && operation !== 'package_review_status')
            throw new BackendError('unsupported_operation', 'Unsupported observation');
        let originalReview: ReviewIdentity | undefined;
        if (control) {
            this.acquiredExecution(control);
            const review = this.reviewIdentity(payload);
            if (review.executionId !== null) return this.requestControl(control, operation, payload, signal);
            // The review began before the handoff. Keep its original backend.
            originalReview = review;
        }
        const { configDir, launch, hostVersion } = this.context;
        const message: ObservationMessage = { operation, payload, configDir, launch };
        const useHostSnapshot = needsHostSnapshot(operation);
        const useCachedHostVersion = operation === 'explain' || operation === 'profiles_read' && options?.automatic === true;
        const version = useCachedHostVersion ? this.cachedHostVersion() : undefined;
        if (version !== undefined) message.hostVersion = version;
        if (operation === 'task_details' && this.runtime) {
            const { runtimeRoot, cacheRoot, sessionsDir, layout, runtimeOverride } = this.runtime;
            message.taskRuntime = { runtimeRoot, cacheRoot, sessionsDir, layout, runtimeOverride,
                now: this.runtime.nowMs(), sample: this.runtime.sample() };
        }
        const exchange = async () => {
            const reply = await this.reader.request(message, signal) as ObservationReply;
            signal.throwIfAborted();
            return reply;
        };
        let reply = await exchange();
        if ('hostProbe' in reply) {
            if (!useHostSnapshot && operation !== 'package_review_status' || message.hostVersion !== undefined)
                throw new Error('Unexpected observation probe');
            let resolved = useCachedHostVersion ? this.cachedHostVersion() : undefined;
            if (resolved === undefined) {
                resolved = null;
                if (hostVersion !== detectClaudeVersion) resolved = hostVersion();
                else if (reply.hostProbe) {
                    const probe = await runSourceProcess({ ...reply.hostProbe, args: [...reply.hostProbe.args, '--version'],
                        cwd: process.cwd(), environment: process.env, input: '', timeoutMs: 5000, signal });
                    signal.throwIfAborted();
                    if (probe.reason === 'completed') resolved = parseClaudeVersion(probe.stdout);
                }
                if (useHostSnapshot) resolved = this.rememberHostVersion(resolved);
            }
            message.hostVersion = resolved;
            reply = await exchange();
            if ('hostProbe' in reply) throw new Error('Observation repeated its host version probe');
        }
        if ('error' in reply) throw new BackendError(reply.error.code, reply.error.message, reply.error.localization);
        if (originalReview && (this.review !== originalReview || !matchesReview(originalReview, reply.result as PackageReviewJob)))
            throw controlIdentityError();
        return reply.result as ResultFor<O>;
    }

    async close(): Promise<void> {
        this.lifetime.abort();
        await Promise.allSettled([this.reader.close(), ...this.activeReads]);
    }
}
