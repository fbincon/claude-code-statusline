import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { int, numeric, object, string, truth, type Data } from '@fbincon/statusline-core/runtime/values';
import { USAGE_SCAN_VERSION, TURN_SCAN_VERSION, usageTokenText } from '@fbincon/statusline-core/runtime/usage';
import { recent } from '@fbincon/statusline-core/runtime/render-refresh';
import { lifecycleId } from '@fbincon/statusline-core/runtime/tasks/model';
import { readPrivateState } from '@fbincon/statusline-platform/private-state';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { decodeUtf8 } from '@fbincon/statusline-platform/utf8';
import { dumpDataJson, readDataJson } from './json-data.js';
import type { RuntimeContext } from './context.js';
import { transcriptAtCursor, type RuntimeIO, type FileInfo } from './io.js';
import { guardRuntimeArtifact, runtimePath, usageLedgerName } from './artifact.js';

export const USAGE_DISPLAY_BYTES = 64 * 1024;
const MAX_WATCHES = 32, MAX_AGE_MS = 30_000;
const stamp = (file: FileInfo) => [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs ?? file.mtimeNs, file.regular].map(String).join(':');

type DisplayTotals = [string, string, string, unknown, Data];
interface DisplaySample {
    lifecycle: Data | null;
    usage: DisplayTotals | null;
}

export function usageInput(data: unknown): { session: string; path: string } | null {
    return object(data) && truth(data.session_id) && typeof data.transcript_path === 'string' && data.transcript_path ?
        { session: string(data.session_id), path: resolve(data.transcript_path) } : null;
}

export function agentRoots(path: string, session: string): [string, string] {
    return [join(path.slice(0, path.length - extname(path).length), 'subagents'), join(dirname(path), session, 'subagents')];
}

export function usageDisplayPath(context: RuntimeContext, session: string): string {
    return runtimePath(context, 'usage', 'render-' + sha256(session) + '.json');
}

export function usageLedgerPath(context: RuntimeContext): string {
    return runtimePath(context, 'usage', usageLedgerName(context));
}

export function usageDisplayScope(context: RuntimeContext): string {
    return sha256(JSON.stringify([context.configDir, context.runtimeRoot]));
}

function fileStamp(io: Pick<RuntimeIO, 'stat'>, target: string): string | null {
    try { return stamp(io.stat(target)); }
    catch (error) {
        if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return null;
        throw error;
    }
}

/** Fingerprints of exactly the transcript and directory prefixes consulted
 * by one collection. A changed input discards the entire view. */
export class UsageDisplayWatch {
    private files = new Map<string, string | null>();
    private complete = true;
    constructor(readonly io: RuntimeIO) {}
    invalidate(): void { this.complete = false; }
    file(path: string, observed: FileInfo): void { this.add(path, stamp(observed)); }
    directory(path: string): boolean | undefined {
        if (!this.complete) return;
        try {
            const identity = fileStamp(this.io, path);
            this.add(path, identity);
            return identity !== null;
        }
        catch { this.invalidate(); }
    }
    private add(path: string, value: string | null): void {
        if (!this.complete) return;
        if (this.files.size >= MAX_WATCHES && !this.files.has(path) ||
            this.files.has(path) && this.files.get(path) !== value) this.invalidate();
        else this.files.set(path, value);
    }
    publish(context: RuntimeContext, session: string, path: string, accounting: boolean, sample: DisplaySample): void {
        if (!this.complete || !this.files.get(path) || !safeIdentity(session)) return;
        try {
            const target = usageDisplayPath(context, session);
            guardRuntimeArtifact(context.cacheRoot, target, { sharedRoot: context.configDir });
            // Publish the committed prefix before releasing the shared lock.
            // The next frame may race another session and cannot be relied
            // upon to seed the new view. Unchanged frames bypass this path.
            const totals = sample.usage?.[4];
            const usage = totals && { token_observed: totals.token_observed, _raw_token_counts: totals._raw_token_counts,
                last_pt: totals.last_pt ?? null };
            const entry = sample.lifecycle;
            const lifecycle = entry && { last_pt: entry.last_pt ?? null, last_prompt_id: entry.last_prompt_id ?? null,
                last_local_command: entry.last_local_command ?? null, turn_file: entry.turn_file };
            const bytes = Buffer.from(dumpDataJson({ version: 1, turn: TURN_SCAN_VERSION, tokens: USAGE_SCAN_VERSION,
                scope: usageDisplayScope(context), session, path, accounting, checked: context.nowMs(), files: [...this.files], lifecycle, usage: usage ?? null }));
            if (bytes.length <= USAGE_DISPLAY_BYTES) this.io.write(target, bytes);
        } catch { /* This is an expendable projection of committed usage and task evidence. */ }
    }
}

function safeIdentity(session: string): boolean {
    return session !== '.' && session !== '..' && session === basename(session) && !session.includes('\0');
}

function decodeUsage(raw: unknown): DisplayTotals | null {
    if (raw === null) return null;
    if (!object(raw) || !object(raw._raw_token_counts) || Object.keys(raw._raw_token_counts).length !== 3 || !object(raw.token_observed) ||
        typeof raw.token_observed.input !== 'boolean' || typeof raw.token_observed.output !== 'boolean')
        throw new Error('Invalid usage display totals');
    const values = ['hit', 'miss', 'out'].map(key => int((raw._raw_token_counts as Data)[key]));
    if (values.some(value => value === null || value < 0n)) throw new Error('Invalid usage display count');
    const [hit, miss, out] = values;
    return [usageTokenText(hit!), usageTokenText(miss!), usageTokenText(out!), raw.last_pt ?? null, raw];
}

function decodeLifecycle(value: unknown, file: string, main: FileInfo): Data | null {
    if (value === null) return null;
    if (!object(value) || !object(value.turn_file) || value.turn_file.path !== file ||
        !transcriptAtCursor({ stat: () => main }, value.turn_file) ||
        value.last_pt !== null && !Number.isFinite(numeric(value.last_pt) ?? NaN) ||
        value.last_prompt_id !== null && lifecycleId(value.last_prompt_id) === null ||
        value.last_local_command !== null && (!object(value.last_local_command) ||
            (value.last_local_command.prompt_id !== null && lifecycleId(value.last_local_command.prompt_id) === null) ||
            !Number.isFinite(numeric(value.last_local_command.ts) ?? NaN)))
        throw new Error('Invalid lifecycle display view');
    return value;
}

export function readUsageDisplay(context: RuntimeContext, io: RuntimeIO, data: unknown, accounting: boolean): DisplaySample | null {
    const input = usageInput(data);
    if (!input || !safeIdentity(input.session)) return null;
    const { session, path } = input, roots = agentRoots(path, session);
    try {
        const target = usageDisplayPath(context, session);
        guardRuntimeArtifact(context.cacheRoot, target, { sharedRoot: context.configDir });
        const raw = readDataJson(decodeUtf8(readPrivateState(target, USAGE_DISPLAY_BYTES)));
        const checked = object(raw) ? numeric(raw.checked) : null;
        if (!object(raw) || raw.version !== 1 || raw.turn !== TURN_SCAN_VERSION || raw.tokens !== USAGE_SCAN_VERSION ||
            raw.scope !== usageDisplayScope(context) || raw.session !== session || raw.path !== path || (accounting && raw.accounting !== true) ||
            checked === null || !Number.isSafeInteger(checked) || !recent(checked, context.nowMs(), MAX_AGE_MS) ||
            !Array.isArray(raw.files) || !raw.files.length || raw.files.length > MAX_WATCHES)
            return null;
        // An explicit removal of authoritative usage also retires its read
        // view. Other sessions can update the shared file independently.
        const ledger = usageLedgerPath(context);
        guardRuntimeArtifact(context.cacheRoot, ledger, { sharedRoot: context.configDir });
        if (io.stat(ledger, false).regular === false) return null;
        const visited = new Set<string>();
        let main: FileInfo | undefined;
        for (const row of raw.files) {
            if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'string' ||
                row[0].includes('\0') || row[0] !== resolve(row[0]) || (row[1] !== null && typeof row[1] !== 'string')) return null;
            const [file, saved] = row as [string, string | null];
            if (visited.has(file) || file !== path && !roots.some(root => file === root || file.startsWith(root + sep))) return null;
            if (file === path) {
                main = io.stat(file);
                if (main.regular === false || stamp(main) !== saved) return null;
            } else if (fileStamp(io, file) !== saved) return null;
            visited.add(file);
        }
        if (!main || accounting && !roots.every(root => visited.has(root))) return null;
        return { lifecycle: decodeLifecycle(raw.lifecycle, path, main), usage: accounting ? decodeUsage(raw.usage) : null };
    } catch { return null; }
}
