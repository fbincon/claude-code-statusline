import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { rolePath } from '@fbincon/statusline-cli/config/layout';
import { strip } from '@fbincon/statusline-core/rendering/layout';
import { sha256 } from '@fbincon/statusline-platform/hash';

export type RefreshWorkload = 'natural' | 'slow' | 'token';
export const OBSERVATION_MS = 21_000;
export const QUIET_MS = 15;
export const POLL_MS = 6;
const REFRESH_PERIOD_MS = 5000;
const FIRST_PAINT_MS = 150;
const SLOW_DELAY_MS = 150;
const SHORT_GATE_MS = 56;

interface Row {
    label: string;
    text: string;
    custom: boolean;
    foreign: boolean;
}
interface Frame {
    at: number;
    offset: number;
    boundary: 'synchronized' | 'quiescent';
    rows: Row[];
}

/** Replayable views of completed draws, keyed by the stable fixture label. */
export function refreshTimeline() {
    const frames: Frame[] = [];
    let signature: string | undefined;
    return {
        frames,
        observe(frame: Frame) {
            const next = JSON.stringify(frame.rows);
            if (next === signature) return;
            signature = next;
            frames.push(frame);
        },
    };
}

const readJson = (path: string) => JSON.parse(fs.readFileSync(path, 'utf8'));
function fileRecords<T>(path: string, marker?: string): T[] {
    if (!fs.existsSync(path)) return [];
    return fs.readFileSync(path, 'utf8').trimEnd().split('\n').flatMap(line => {
        const offset = marker ? line.indexOf(marker) : 0;
        if (offset < 0 || !line.endsWith('}')) return [];
        return [JSON.parse(line.slice(offset + (marker?.length ?? 0))) as T];
    });
}
const now = () => performance.timeOrigin + performance.now();

export interface BatchTrace {
    pid: number;
    started: number;
    received?: number;
    emitted?: number;
    ended: number;
    task?: { id: string; tokenCount: number };
    renderedTokens?: string;
    updated?: boolean;
    rows?: number;
    mode?: string;
}
export interface RowObservation { at: number; id: string; count: number; size: number }
const tokenText = (text?: string) => text === undefined ? undefined : strip(text).match(/\b\d+(?:\.\d+)?[KM]?\s+tokens\b/iu)?.[0];

interface HostProcess { kind: string; started: number; ended?: number; duration?: number }

/** Pinned host trace formats for the one-shot and streaming process APIs. */
function hostProcesses(path: string): Map<number, HostProcess> {
    const processes = new Map<number, HostProcess>();
    const lines = fs.readFileSync(path, 'utf8').matchAll(
        /^([^ ]+) \[DEBUG\] \$\.process\.(run|spawn) \(statusline-agent-rows\): ([^\n]+)$/gmu);
    for (const [, stamp, kind, line] of lines) {
        const at = Date.parse(stamp!);
        const pid = /\(pid (\d+)\)$/u.exec(line!);
        if (pid) {
            processes.set(Number(pid[1]), { kind: kind!, started: at });
            continue;
        }
        const end = /(?:exited 0|ended \(0\)) in (\d+)ms,/u.exec(line!);
        if (!end) continue;
        const duration = Number(end[1]), estimatedStart = at - duration;
        const matches = [...processes.values()].filter(call => call.kind === kind && call.ended === undefined &&
            Math.abs(call.started - estimatedStart) <= 15);
        const nearest = matches.sort((left, right) =>
            Math.abs(left.started - estimatedStart) - Math.abs(right.started - estimatedStart))[0];
        if (nearest) Object.assign(nearest, { ended: at, duration });
    }
    return processes;
}

function routeEvidence(directory: string, id: string) {
    const route = readJson(rolePath(directory, 'agent-route'));
    const evidence = readJson(rolePath(directory, 'agent-evidence'));
    const session = evidence.sessions.find((entry: { session: string }) => entry.session === sha256(id));
    return { mode: route.mode as string, host: route.hostVersion as string,
        installation_matches: route.installationId === evidence.installationId,
        loaded: session?.loadedAt != null, verified: session?.verifiedAt != null };
}

/** Validate the measured stimulus separately from the stability of the rendered rows. */
export function evaluateWarmRows(frames: readonly Frame[], firstAt: number, labels: readonly string[]) {
    const missing: number[] = [], hidden: number[] = [], native: number[] = [], mixed: number[] = [], duplicate: number[] = [];
    const painted: number[] = [];
    let lastPaint = firstAt;
    for (const frame of frames.filter(item => item.at >= firstAt)) {
        const present = new Set(frame.rows.filter(row => row.custom && !row.foreign).map(row => row.label));
        if (labels.some(label => !present.has(label))) missing.push(frame.offset);
        if (frame.rows.some(row => !labels.includes(row.label))) hidden.push(frame.offset);
        if (frame.rows.some(row => !row.custom && !row.foreign)) native.push(frame.offset);
        if (frame.rows.some(row => row.custom) && frame.rows.some(row => !row.custom && !row.foreign)) mixed.push(frame.offset);
        if (new Set(frame.rows.map(row => row.label)).size !== frame.rows.length) duplicate.push(frame.offset);
        if (present.size === labels.length && frame.rows.length === labels.length && frame.at - lastPaint >= REFRESH_PERIOD_MS * 0.8) {
            painted.push(frame.at);
            lastPaint = frame.at;
        }
    }
    return { missing, hidden, native, mixed, duplicate, painted };
}

/** In tests that need timing control, keep the original launch binding and entry's imports.
 * The slow shim waits after normal rendering; the token shim delegates only batches to the
 * already loaded installed handler so Node startup leaves room for a real host metric update. */
export async function prepareRefresh(workload: RefreshWorkload, entry: string, config: string, output: string) {
    const batchFile = join(output, 'batches.ndjson');
    const batches: BatchTrace[] = [];
    let firstPaint: number | undefined, lastUpdate = 0;
    let provenance: { entry_sha256: string; shim_sha256: string; warmed_handler_sha256?: string } | undefined;
    const handler = join(dirname(entry), 'integration', 'agent-row-command.js');
    const render = workload === 'token' ?
        (await import(pathToFileURL(handler).href)).agentRowCommand as
            (args: readonly string[], directory?: string, stdin?: () => string) => Promise<string>
        : undefined;
    return {
        workload,
        firstPaint(at: number) { firstPaint = at; },
        batch: render && (async (pid: number, started: number, input: string, update: () => boolean) => {
            const received = now();
            const { tasks } = JSON.parse(input) as { tasks: BatchTrace['task'][] };
            const stdout = await render(['--agent-row-batch', '--config-dir', config], undefined, () => input);
            const reply = JSON.parse(stdout) as { mode: string; rows: { id: string; body?: string }[] };
            const first = tasks[0];
            const eligible = firstPaint !== undefined && received - (lastUpdate || firstPaint) >= REFRESH_PERIOD_MS * 0.8 &&
                tasks.length === 5 && reply.mode === 'mod';
            const emitted = eligible ? now() : undefined;
            const updated = eligible && update();
            if (updated) lastUpdate = received;
            // Hold only the qualifying replies; a follow-up can present the newer metric immediately.
            if (updated) await wait(Math.max(0, SHORT_GATE_MS - (now() - received)));
            batches.push({ pid, started, received, emitted, ended: now(), task: first && { id: first.id, tokenCount: first.tokenCount },
                renderedTokens: tokenText(reply.rows.find(row => row.id === first?.id)?.body), updated, mode: reply.mode, rows: reply.rows.length });
            return stdout;
        }),
        attach(providerUrl: string) {
            if (workload === 'natural') return () => {};
            const original = fs.readFileSync(entry);
            const production = join(dirname(entry), 'entry-row-fixture-production.js');
            const shim = workload === 'slow' ? [
                "import { appendFileSync } from 'node:fs';",
                "const batch = process.argv.includes('--agent-row-batch');",
                "const started = performance.timeOrigin;",
                "await import(" + JSON.stringify('./' + basename(production)) + ");",
                "if (batch) await new Promise(resolve => setTimeout(resolve, " + SLOW_DELAY_MS + "));",
                "if (batch) appendFileSync(" + JSON.stringify(batchFile) + ", JSON.stringify({pid:process.pid,started,ended:performance.timeOrigin+performance.now()})+'\\n', {mode:0o600});",
            ].join('\n') : [
                "import { request } from 'node:http';",
                "import { appendFileSync, readFileSync } from 'node:fs';",
                "if (process.argv.includes('--agent-row-batch')) {",
                "  const input = readFileSync(0);",
                "  const child = request(" + JSON.stringify(providerUrl + '/fixture/batch') + ", {method:'POST',headers:{'Content-Length':input.length,'X-Fixture-Pid':process.pid,'X-Fixture-Started-At':performance.timeOrigin}}, res => {",
                "    if (res.statusCode !== 200) process.exitCode=1;",
                "    res.once('end', () => appendFileSync(" + JSON.stringify(batchFile) + ", JSON.stringify({pid:process.pid,ended:performance.timeOrigin+performance.now()})+'\\n', {mode:0o600}));",
                "    res.pipe(process.stdout);",
                "  });",
                "  child.once('error', error => { process.stderr.write(String(error)); process.exitCode=1; });",
                "  child.end(input);",
                "} else await import(" + JSON.stringify('./' + basename(production)) + ");",
            ].join('\n');
            fs.renameSync(entry, production);
            try {
                fs.writeFileSync(entry, shim, { flag: 'wx', mode: fs.statSync(production).mode });
                provenance = { entry_sha256: sha256(original), shim_sha256: sha256(shim),
                    ...(render ? { warmed_handler_sha256: sha256(fs.readFileSync(handler)) } : {}) };
            } catch (error) {
                fs.renameSync(production, entry);
                throw error;
            }
            return () => {
                fs.renameSync(production, entry);
                assert.deepEqual(fs.readFileSync(entry), original, 'Production entry was not restored');
            };
        },
        assess(hostLog: string, hostSessionId: string, frames: Frame[], labels: string[], agentIds: Record<string, string>, elapsed: number,
               providerRounds: ReadonlyMap<string, number>) {
            assert(firstPaint !== undefined && elapsed >= OBSERVATION_MS, 'Warm observation window did not complete');
            const observed = fileRecords<RowObservation>(hostLog, 'ROW_REFRESH_OBSERVE ');
            const exits = new Map(fileRecords<{ pid: number; ended: number }>(batchFile).map(row => [row.pid, row.ended]));
            const processes = hostProcesses(hostLog);
            const traces = workload === 'slow' ? fileRecords<BatchTrace>(batchFile) : batches;
            const warm = traces.filter(batch => batch.started >= firstPaint!);
            const rows = evaluateWarmRows(frames, firstPaint, labels);
            const qualified = warm.flatMap(batch => {
                const ended = exits.get(batch.pid);
                const call = processes.get(batch.pid);
                if (!batch.updated || !batch.emitted || !batch.task || ended === undefined || !call?.ended || call.duration === undefined ||
                    Math.max(ended, call.ended) - call.started >= FIRST_PAINT_MS || call.duration >= FIRST_PAINT_MS) return [];
                const newer = observed.find(event => event.size === 5 && event.id === batch.task!.id &&
                    event.count !== batch.task!.tokenCount && event.at > batch.emitted! && event.at < batch.ended);
                return newer ? [{ ...batch, host_started: call.started, host_ended: call.ended, child_ended: ended,
                    host_to_stdout_ms: ended - call.started, host_reported_ms: call.duration, observation: newer }] : [];
            });
            const slow = warm.filter(batch => batch.ended - batch.started > FIRST_PAINT_MS);
            const evidence = routeEvidence(config, hostSessionId);
            const tokens = (frame: Frame) => tokenText(frame.rows.find(row => row.label === labels[0])?.text);
            const firstTokens = tokens(frames.find(frame => frame.at === firstPaint)!);
            const lastTokens = tokens(frames.at(-1)!);
            const report = { workload, first_custom_epoch_ms: firstPaint, duration_ms: elapsed,
                poll_ms: POLL_MS, quiescent_ms: QUIET_MS, installed_entry_fixture: provenance ?? null, session: evidence,
                agent_ids: agentIds, visible_labels: labels, changes: rows, first_tokens: firstTokens, last_tokens: lastTokens,
                observed_batches: traces.length, slow_batches: slow, qualifying_short_batches: qualified,
                host_processes: [...processes.entries()].filter(([, call]) => call.started >= firstPaint!)
                    .map(([pid, call]) => ({ pid, ...call })),
                provider_rounds: Object.fromEntries(providerRounds) };
            fs.writeFileSync(join(output, 'refresh.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
            if (workload === 'token') fs.writeFileSync(join(output, 'batch-transport.ndjson'),
                traces.map(entry => JSON.stringify(entry)).join('\n') + '\n', { mode: 0o600 });
            assert(evidence.mode === 'mod' && evidence.installation_matches && evidence.loaded && evidence.verified, 'Mod route was not verified for the observed session');
            if (workload === 'natural') assert(providerRounds.size === 5 && [...providerRounds.values()].every(round => round > 1), 'Five agents did not all advance through real tool rounds');
            if (workload === 'slow') assert(slow.length >= 3, 'Fewer than three hot batches took more than 150 ms');
            if (workload === 'token') assert(qualified.length >= 3, 'Fewer than three hot batches finished below 150 ms with an intervening host token update');
            assert.equal(rows.native.length + rows.mixed.length + rows.hidden.length + rows.missing.length + rows.duplicate.length, 0,
                'Warm rows fell back, disappeared, mixed with native rows, duplicated, or showed a hidden agent');
            assert(rows.painted.length >= 3, 'Fewer than three subsequent refreshed terminal draws across the warm window');
            if (workload !== 'slow') assert(firstTokens && lastTokens && firstTokens !== lastTokens, 'Latest tokens never reached the terminal');
            if (workload === 'token') {
                const newest = qualified.at(-1)!.observation;
                const updated = warm.find(batch => batch.task?.id === newest.id && batch.task.tokenCount >= newest.count &&
                    batch.ended > newest.at && batch.renderedTokens === lastTokens);
                assert(updated, 'Terminal did not paint a checked post-update token value');
            }
            return report;
        },
    };
}
