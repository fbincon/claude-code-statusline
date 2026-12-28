import { monotonicMilliseconds } from '@fbincon/statusline-platform/command';
import { SOURCE_CHECKOUT_MS } from '@fbincon/statusline-core/runtime/render-refresh';
import { configurationInputs, gitConfigPaths, projectEvidence, projectUnchanged,
    type ConfigInputs, type ProjectEvidence } from '@fbincon/statusline-platform/git-project';
import { SourceCheckouts, type CheckoutProbe } from './context.js';

const MAX_AGE_MS = 4000;
// One more ordinary one-second callback, plus scheduling jitter.
const REFRESH_AHEAD_MS = 1250;

/** Private to a verified renderer. This only reuses positive display evidence
 * for a project-only command at the exact worktree root. */
export class RenderSourceCache {
    private config?: { key: string; paths: string[] | null };
    private pending?: ConfigInputs & { source: string };
    private readonly projects = new Map<string, ProjectEvidence & { until: number }>();
    private readonly staged = new Map<string, ProjectEvidence & { until: number }>();
    private readonly renewals = new Map<string, () => void>();

    constructor(private readonly now = monotonicMilliseconds, private readonly environment = process.env) {}

    begin(): void {
        this.pending = undefined;
        this.staged.clear();
        this.renewals.clear();
    }

    private verify(key: string, inputs: ConfigInputs, before: ProjectEvidence, read: () => CheckoutProbe): void {
        const checked = this.now(), next = read();
        if ('value' in next && next.value.project === inputs.cwd && next.value.head === before.oid &&
            configurationInputs(inputs.cwd, this.environment)?.key === inputs.key && projectUnchanged(before))
            this.staged.set(key, { ...before, until: checked + MAX_AGE_MS });
    }

    project(cwd: string, source: string, read: () => CheckoutProbe): CheckoutProbe {
        const inputs = configurationInputs(cwd, this.environment), now = this.now();
        const paths = inputs && this.config?.key === inputs.key ? this.config.paths : null;
        const key = JSON.stringify([cwd, source]);
        const recent = paths && this.projects.get(key);
        if (recent && now < recent.until && now >= recent.until - MAX_AGE_MS && projectUnchanged(recent)) {
            // Revalidate shortly before expiry, after the caller has the
            // result. A failed check never renews a sample by elapsed time.
            if (inputs && recent.until - now <= REFRESH_AHEAD_MS) this.renewals.set(key, () => {
                this.projects.delete(key);
                this.verify(key, inputs, recent, read);
            });
            return { value: { project: cwd, head: recent.oid } };
        }
        this.projects.delete(key);
        const before = paths && projectEvidence(cwd, paths);
        const result = read();
        if ('value' in result && result.value.project === cwd && result.value.head) {
            if (before && result.value.head === before.oid && projectUnchanged(before)) {
                this.staged.set(key, { ...before, until: now + MAX_AGE_MS });
            } else if (inputs && this.config?.key !== inputs.key && projectEvidence(cwd, [])?.oid === result.value.head) {
                this.pending = { ...inputs, source };
            }
        }
        return result;
    }

    /** Discover config paths once, after the client has received the frame.
     * The first probe predates discovery, so seed the next callback with a
     * new check bracketed by the complete set of filesystem observations. */
    delivered(): void {
        const pending = this.pending;
        if (pending) {
            this.staged.clear();
            const current = configurationInputs(pending.cwd, this.environment);
            if (current?.key === pending.key) {
                const paths = gitConfigPaths(pending, this.environment);
                if (configurationInputs(pending.cwd, this.environment)?.key === pending.key) {
                    this.config = { key: pending.key, paths };
                    this.projects.clear();
                    const before = paths && projectEvidence(pending.cwd, paths);
                    if (before) {
                        this.verify(JSON.stringify([pending.cwd, pending.source]), pending, before,
                            () => new SourceCheckouts(SOURCE_CHECKOUT_MS).checkout(pending.cwd));
                    }
                }
            }
        } else {
            for (const renew of this.renewals.values()) renew();
        }
        for (const [key, value] of this.staged) {
            this.projects.delete(key);
            this.projects.set(key, value);
            if (this.projects.size > 8) this.projects.delete(this.projects.keys().next().value!);
        }
        this.begin();
    }
}
