import type { RenderTrace } from './trace.js';
import type { InstanceDraft, SourceView } from '../contracts/ui.js';
import type { Data } from '../runtime/values.js';
import type { Sample } from '../timing/sample.js';
import type { SessionTokenCounts } from '../runtime/usage.js';
import type { DirectoryStyle } from '../contracts/ui.js';
import type { Presentation } from './language.js';
import type { DateFormatter } from './preferences.js';
import type { SessionEffortReader } from './subagent-effort.js';
import type { AgentEndEvidence } from '../runtime/live/agent-endings.js';
export interface UsageObservation {
    hit: string | null;
    miss: string | null;
    out: string | null;
    last_prompt: unknown;
    entry: Data;
    counts: SessionTokenCounts | null;
}
export interface TaskObservation {
    state: Data | null;
    sample: Sample;
    displaySeconds?: number;
}
/** The renderer calls only selected sources; providers own all platform effects. */
export interface RenderEnvironment {
    links?: boolean;
    source?(node: InstanceDraft, input: unknown, agent?: string): SourceView;
    /** A busy frame intentionally skipped verification of configured bindings. */
    sourcesDeferred?: boolean;
    trace?: RenderTrace;
    /** Space visible inside the live host's gutters. Never reduces the underlying text layout. */
    mainIconColumns?: number;
    sessionEffort?: SessionEffortReader;
    /** Already-attributed task evidence for read-only views; no transcript collection. */
    taskSnapshot?: TaskObservation;
    language: Presentation;
    compactStaged: boolean;
    now(): number;
    directory(value: string, style: DirectoryStyle, project?: string | null): string;
    basename(value: string): string;
    formatDate: DateFormatter;
    hostname(): string | null;
    git(cwd: string, session: unknown): Data;
    branchDiff(cwd: string | null, base: string | null): Data;
    usage(data: unknown): UsageObservation | null;
    task(data: unknown): TaskObservation | null;
    activePoint(data: unknown): Data;
    /** Session activity is independent of the current prompt's live counter. */
    hasActiveSubagents(data: unknown): boolean | null;
    managesAgentRows?: boolean;
    live(data: unknown, nowMs: number): Data;
    agentEndings(session: string): Readonly<Record<string, AgentEndEvidence>>;
}
