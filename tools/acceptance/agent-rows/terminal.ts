import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Capture, cellColumn, type Cell } from '../../migration/ts-04/capture.js';
import { openPty } from '../../migration/ts-04/test/pty.js';
import { AGENTS, REFRESH_AGENTS, openProvider, type ProbeAgent } from './provider.js';
import { OBSERVATION_MS, POLL_MS, QUIET_MS, refreshTimeline, type prepareRefresh } from './refresh.js';

export const NAME_COLOR = '14afd2';
export const NAME_BACKGROUND = '312a70';
export const TASK_GRADIENT = ['ff006e', '5e60ce'] as const;
export const FOREIGN = 'FOREIGN-ROW';
type Appearance = 'custom' | 'default' | 'foreign';
export interface ExpectedRows { appearance: Appearance; count: number }
type Paint = Pick<Cell, 'fg' | 'bg' | 'bold'>;
interface RowStyle { name: Paint; task: Paint[] }
export interface VisibleRow { label: string; text: string; custom: boolean; foreign: boolean; body: string; style?: RowStyle }
const paint = ({ fg, bg, bold }: Cell): Paint => ({ fg, bg, bold });

export function visibleRows(buffer: Cell[][], nameColor = NAME_COLOR, agents: readonly ProbeAgent[] = AGENTS): VisibleRow[] {
    const candidateName = 'General Purpose';
    return buffer.flatMap(cells => {
        const text = cells.map(cell => cell.data).join('').trimEnd();
        const agent = agents.find(item => text.includes(item.label));
        if (!agent) return [];
        const nameColumn = cellColumn(cells, candidateName);
        // A cursor move can leave the visible space in the name at the default colour.
        const custom = nameColumn >= 0 && cells.slice(nameColumn, nameColumn + candidateName.length)
            .every(cell => cell.data === ' ' || cell.fg === nameColor);
        const foreign = text.includes(FOREIGN);
        // Capture only actual row bodies. A tool notice or command output can mention a task's label too.
        if (!custom && !foreign && !/general-purpose\s+/u.test(text)) return [];
        const name = custom && cells[nameColumn];
        const task = cells.filter(cell => cell.data !== '' && [...agent.label].includes(cell.data)).map(paint);
        return [{ label: agent.label, text: text.trimStart(), custom, foreign, body: custom ? text.slice(text.indexOf(candidateName)) : '',
            ...(name ? { style: { name: paint(name), task } } : {}) }];
    });
}

export function colouredLikeFixture(style?: RowStyle): boolean {
    if (!style || style.name.fg !== NAME_COLOR || style.name.bg !== NAME_BACKGROUND || !style.name.bold) return false;
    const colours = style.task.map(cell => cell.fg);
    return colours.length === 3 && colours[0] === TASK_GRADIENT[0] && colours[2] === TASK_GRADIENT[1] &&
        new Set(colours).size === 3 && style.task.every(cell => cell.bold);
}

export function matchRows(rows: readonly Pick<VisibleRow, 'label' | 'custom' | 'foreign'>[], expected: ExpectedRows): boolean {
    if (rows.length !== expected.count || new Set(rows.map(row => row.label)).size !== expected.count) return false;
    return rows.every(row => expected.appearance === 'custom' ? row.custom && !row.foreign :
        expected.appearance === 'foreign' ? row.foreign && !row.custom : !row.custom && !row.foreign);
}

// The token probe inspects host inputs and forwards them unchanged. Custom cells
// must come from the installed candidate or the deliberately seeded foreign callback.
function writeLauncher(directory: string, agents: readonly ProbeAgent[], observeTokens: boolean) {
    fs.mkdirSync(join(directory, '.claude-plugin'), { recursive: true });
    fs.mkdirSync(join(directory, 'hooks'));
    fs.writeFileSync(join(directory, '.claude-plugin/plugin.json'), JSON.stringify({ name: 'row-acceptance-launcher', version: '1.0.0' }));
    fs.writeFileSync(join(directory, 'hooks/hooks.json'), JSON.stringify({ modules: ['./launch.ts'] }));
    fs.writeFileSync(join(directory, 'hooks/launch.ts'), `
export function register(on) {
    on('session.start', async ($, event, next) => {
        await $.command.register({ name: 'verify-agent-rows', description: 'Launch local probe agents' });
        $.ui.log('ROW_ACCEPTANCE_READY', {to:'debug'});
        return next(event);
    });
    on('command.run', {command:'verify-agent-rows'}, async ($) => {
        const ids = [];
        for (const agent of ${JSON.stringify(agents)}) {
            const result = await $.agent.spawn({prompt:agent.prompt, description:agent.label, subagentType:'general-purpose'});
            if (!result.agentId) throw new Error('Fixture agent was not started');
            ids.push(result.agentId);
        }
        $.ui.log('ROW_ACCEPTANCE_STARTED ' + JSON.stringify(ids), {to:'debug'});
        return {text:'Started the fixture agents'};
    });
    ${observeTokens ? `
    on('ui.render', {component:'AgentRow', surface:'terminal'}, ($, event, next) => {
        const { id, tokenCount, rowIds } = event.props;
        $.ui.log('ROW_REFRESH_OBSERVE '+JSON.stringify({at:Date.now(), id, count:tokenCount, size:rowIds.length}), {to:'debug'});
        return next(event);
    });
    on('tool.call', {tool:'Read'}, ($, event, next) => {
        $.ui.invalidate('ui.render');
        for (const ms of [5, 15, 30]) $.clock.after(ms, () => $.ui.invalidate('ui.render'));
        return next(event);
    });
    ` : ''}
}
`.trimStart());
}

interface Session {
    executable: string; config: string; project: string; env: NodeJS.ProcessEnv; output: string;
    expected: ExpectedRows; settingsOverride?: Record<string, unknown>;
    readyAfterRender?: () => boolean;
    setNameColor?: (colour: string) => void;
    verifyColours?: boolean;
    refresh?: Awaited<ReturnType<typeof prepareRefresh>>;
}
const COLUMNS = 154, HEIGHT = 45;
export const SAMPLE_KEY = 'local-test-key-for-agent-row-fixtures';

export async function inspectSession(session: Session) {
    const plugin = join(session.output, 'launcher'), debug = join(session.output, 'host.log');
    const refresh = session.refresh;
    const columns = refresh ? 120 : COLUMNS;
    const agents = refresh ? REFRESH_AGENTS : AGENTS;
    const workload = refresh?.workload;
    const readFixture = refresh && join(session.project, 'probe.txt');
    if (readFixture) fs.writeFileSync(readFixture, 'Contents for the isolated AgentRow probe.\n', { mode: 0o600 });
    writeLauncher(plugin, agents, workload === 'token');
    const provider = await openProvider({ agents, readFixture, natural: workload === 'natural', batch: refresh?.batch });
    const env = { ...session.env, ANTHROPIC_API_KEY: SAMPLE_KEY, ANTHROPIC_BASE_URL: provider.url,
        ...(refresh && { DISABLE_PROMPT_CACHING: '1' }) };
    const args = ['--permission-mode', 'default', '--plugin-dir', plugin, '--debug-file', debug, '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}'];
    const hostSessionId = randomUUID();
    if (refresh) args.push('--session-id', hostSessionId);
    if (session.settingsOverride) args.push('--settings', JSON.stringify(session.settingsOverride));
    let pty: ReturnType<typeof openPty>;
    let restore: (() => void) | undefined;
    try {
        restore = refresh?.attach(provider.url);
        pty = openPty(session.config, columns, HEIGHT, env, 'en', { executable: session.executable, args, cwd: session.project });
    } catch (error) {
        try { restore?.(); } finally { await provider.close(); }
        throw error;
    }
    const screen = new Capture(columns, HEIGHT);
    const timeline = refreshTimeline();
    const syncStart = Buffer.from('\x1b[?2026h'), syncEnd = Buffer.from('\x1b[?2026l');
    let synchronized = false, dirty = false, lastBytes = 0;
    let suffix: Uint8Array = Buffer.alloc(0);
    const rowsNow = (colour = NAME_COLOR) => visibleRows(screen.buffer, colour, agents);
    const snapshot = (boundary: 'synchronized' | 'quiescent', byteOffset: number) => {
        timeline.observe({ at: performance.timeOrigin + performance.now(), boundary, offset: byteOffset, rows: rowsNow() });
    };
    let offset = 0, acceptedKey = false;
    const sample = () => {
        const captured = pty.captured(), added = captured.subarray(offset);
        if (refresh && added.length) {
            const combined = Buffer.concat([suffix, added]);
            const originalOffset = offset - suffix.length;
            let start = 0;
            while (start < combined.length) {
                const opening = combined.indexOf(syncStart, start), closing = combined.indexOf(syncEnd, start);
                const boundary = opening === -1 ? closing : closing === -1 ? opening : Math.min(opening, closing);
                if (boundary === -1) break;
                screen.feed(combined.subarray(start, boundary + syncStart.length));
                start = boundary + syncStart.length;
                synchronized = boundary === opening;
                if (!synchronized) snapshot('synchronized', originalOffset + start);
            }
            const tail = combined.subarray(start);
            let keep = Math.min(syncStart.length - 1, tail.length);
            while (keep && !syncStart.subarray(0, keep).equals(tail.subarray(-keep)) &&
                !syncEnd.subarray(0, keep).equals(tail.subarray(-keep))) keep--;
            screen.feed(tail.subarray(0, tail.length - keep));
            suffix = tail.subarray(tail.length - keep);
            dirty = true;
            lastBytes = performance.now();
        } else if (!refresh) screen.feed(added);
        offset = captured.length;
        if (refresh && !synchronized && dirty && performance.now() - lastBytes >= QUIET_MS) {
            dirty = false;
            snapshot('quiescent', offset - suffix.length);
        }
        if (added.includes(Buffer.from('\x1b[6n'))) pty.send('\x1b[1;1R');
        const text = screen.buffer.map(row => row.map(cell => cell.data).join('')).join('\n');
        if (!acceptedKey && text.includes('Do you want to use this API key?')) {
            pty.send('\x1b[A\r'); acceptedKey = true;
        }
        return text;
    };
    const log = () => fs.existsSync(debug) ? fs.readFileSync(debug, 'utf8') : '';
    try {
        await pty.wait(() => {
            const screenText = sample();
            return log().includes('ROW_ACCEPTANCE_READY') && screenText.includes('❯');
        }, 45_000);
        pty.send('/verify-agent-rows');
        await pty.wait(() => sample().includes('/verify-agent-rows'), 5000);
        pty.send('\r');
        let warmAt: number | undefined;
        let warmLabels: string[] = [];
        if (refresh) {
            const startupDeadline = performance.now() + 50_000;
            while (performance.now() < (warmAt === undefined ? startupDeadline : warmAt - performance.timeOrigin + OBSERVATION_MS)) {
                sample();
                if (warmAt === undefined && provider.allConnectedAt !== undefined) {
                    const frame = timeline.frames.at(-1);
                    if (frame && frame.at >= provider.allConnectedAt && matchRows(frame.rows, session.expected)) {
                        warmAt = frame.at;
                        warmLabels = frame.rows.map(row => row.label);
                        refresh.firstPaint(warmAt);
                    }
                }
                if (pty.child.exitCode !== null) throw new Error('Host exited before the warm observation window finished');
                await wait(POLL_MS);
            }
            sample();
            assert(warmAt !== undefined, 'The first expected custom rows did not paint');
        } else {
            let stableSince = 0;
            await pty.wait(() => {
                const screenText = sample();
                const hidden = session.expected.count > 0 || agents.every(agent => !screenText.includes(agent.label));
                const correct = hidden && provider.received.size === agents.length &&
                    matchRows(rowsNow(), session.expected) && (session.readyAfterRender?.() ?? true);
                if (!correct) { stableSince = 0; return false; }
                if (!stableSince) stableSince = performance.now();
                // Sample past the first-result window, including when the second row is deliberately hidden.
                return performance.now() - stableSince >= 1500;
            }, 50_000);
        }
        const agentIds = JSON.parse(log().match(/ROW_ACCEPTANCE_STARTED (\[[^\n]*?\])/u)?.[1] ?? '[]') as string[];
        assert.equal(new Set(agentIds).size, agents.length, 'Host did not confirm distinct agent ids');
        const refreshResult = refresh && refresh.assess(debug, hostSessionId, timeline.frames, warmLabels,
            Object.fromEntries(agents.map(({ label }, index) => [label, agentIds[index]!])),
            performance.timeOrigin + performance.now() - warmAt!, provider.rounds);
        let changeObserved = false;
        if (session.setNameColor) {
            // Prove a new frame is painted in the same session after the owned legacy key was retired.
            for (const colour of ['7dc36a', NAME_COLOR]) {
                session.setNameColor(colour);
                await pty.wait(() => {
                    sample();
                    return matchRows(rowsNow(colour), session.expected) && session.readyAfterRender!();
                }, 25_000);
            }
            changeObserved = true;
        }
        const rows = rowsNow();
        assert(matchRows(rows, session.expected));
        if (session.verifyColours) assert(rows.every(row => colouredLikeFixture(row.style)), 'The terminal changed the configured name or gradient');
        return { columns, rows, agent_ids: agentIds, local_requests: [...provider.requests],
            ...(refreshResult && { refresh: refreshResult }),
            name_colour: rows.some(row => row.custom) ? '#' + NAME_COLOR : null, same_session_recolour_after_handoff: changeObserved,
            fake_requests_with_distinct_prompts: provider.received.size, external_model_calls: 0, billed_usd: 0 };
    } finally {
        try {
            sample();
            fs.writeFileSync(join(session.output, 'terminal.ansi'), pty.captured(), { mode: 0o600 });
            fs.writeFileSync(join(session.output, 'terminal.txt'), screen.buffer.map(row => row.map(cell => cell.data).join('').trimEnd()).join('\n'), { mode: 0o600 });
            if (refresh) fs.writeFileSync(join(session.output, 'row-timeline.ndjson'),
                timeline.frames.map(frame => JSON.stringify(frame)).join('\n') + '\n', { mode: 0o600 });
        } finally {
            try {
                if (pty.child.pid && pty.child.exitCode === null) {
                    try { process.kill(-pty.child.pid, 'SIGTERM'); }
                    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
                }
                await pty.close();
            } finally {
                try { await provider.close(); } finally { restore?.(); }
            }
        }
    }
}
