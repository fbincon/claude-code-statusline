import { monotonicMilliseconds } from '@fbincon/statusline-platform/command';
import { configurationInputs, gitConfigPaths, projectEvidence, projectUnchanged,
    type ConfigInputs, type ProjectEvidence } from '@fbincon/statusline-platform/git-project';
import type { CheckoutProbe } from './context.js';

const MAX_AGE_MS = 4000;
// One more ordinary one-second callback, plus scheduling jitter.
const REFRESH_AHEAD_MS = 1250;

/** Private to a verified renderer. This only reuses positive display evidence
 * for a project-only command at the exact worktree root. */
export class RenderSourceCache {
    private config?: { key: string; paths: string[] | null };
    private pending?: ConfigInputs;
    private readonly projects = new Map<string, ProjectEvidence & { until: number }>();
    private readonly staged = new Map<string, ProjectEvidence & { until: number }>();
    private readonly renewals = new Map<string, () => void>();

    constructor(private readonly now = monotonicMilliseconds, private readonly environment = process.env) {}

    begin(): void {
        this.pending = undefined;
        this.staged.clear();
        this.renewals.clear();
    }

    project(cwd: string, source: string, read: () => CheckoutProbe): CheckoutProbe {
        const inputs = configurationInputs(cwd, this.environment), now = this.now();
        const paths = inputs && this.config?.key === inputs.key ? this.config.paths : null;
        const key = JSON.stringify([cwd, source]);
        const recent = paths && this.projects.get(key);
        if (recent && now < recent.until && now >= recent.until - MAX_AGE_MS && projectUnchanged(recent)) {
            // Revalidate shortly before expiry, after the caller has the
            // result. A failed check never renews a sample by elapsed time.
            if (recent.until - now <= REFRESH_AHEAD_MS) this.renewals.set(key, () => {
                this.projects.delete(key);
                const checked = this.now(), next = read();
                if ('value' in next && next.value.project === cwd && next.value.head === recent.oid &&
                    configurationInputs(cwd, this.environment)?.key === inputs?.key && projectUnchanged(recent))
                    this.staged.set(key, { ...recent, until: checked + MAX_AGE_MS });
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
                this.pending = inputs;
            }
        }
        return result;
    }

    /** Discover config paths once, after the client has received the frame. */
    delivered(): void {
        const pending = this.pending;
        if (pending) {
            const current = configurationInputs(pending.cwd, this.environment);
            if (current?.key === pending.key) {
                const paths = gitConfigPaths(pending, this.environment);
                if (configurationInputs(pending.cwd, this.environment)?.key === pending.key) {
                    this.config = { key: pending.key, paths };
                    this.projects.clear();
                }
            }
        } else {
            for (const renew of this.renewals.values()) renew();
            for (const [key, value] of this.staged) {
                this.projects.delete(key);
                this.projects.set(key, value);
                if (this.projects.size > 8) this.projects.delete(this.projects.keys().next().value!);
            }
        }
        this.begin();
    }
}
