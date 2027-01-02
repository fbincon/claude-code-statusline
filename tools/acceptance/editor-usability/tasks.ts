import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rolePath } from '@fbincon/statusline-cli/config/layout';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { atomicWrite } from '@fbincon/statusline-platform/files';
import type { TaskDetails } from '@fbincon/statusline-core/contracts/ui';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { empty } from '@fbincon/statusline-core/runtime/live/state';
import { mirrorState, newRecord, type TaskStore } from '@fbincon/statusline-core/runtime/tasks/model';
import { applyPrompt, finishRecord } from '@fbincon/statusline-core/runtime/tasks/transitions';
import { taskFixture } from '../task-fixture.js';
import { nativeTaskControl } from '../task-input-pty.js';
import { back, clear, down, end, enter, snapshot, up, type EditorJourney } from './terminal.js';

export function checkTaskHostCallbacks(log: string): void {
    const missed = /^.*\[ERROR\].*?\bstatusline-native did not answer within (\d+)ms/imu.exec(log);
    if (missed) throw new Error('Native task callback missed the host deadline (' + missed[1] + ' ms)');
}

// A manual Native refresh reads preferences and task details in sequence.
// Match each process budget in hooks/host.ts. The host's shorter UI callback
// deadline is checked independently, including after the final output drain.
export async function waitForWindowsTaskRead(j: Pick<EditorJourney, 'until' | 'requests'>,
    name: string, previous: number): Promise<void> {
    const completed = (operation: string) => j.requests().slice(previous).some(row =>
        row.operation === operation && row.phase === 'complete' && row.status === 0);
    await j.until(() => completed('read_ui_preferences'), name + ' preferences', 30_000);
    await j.until(() => completed('task_details'), name + ' backend', 30_000);
}

export async function taskDetailsJourney(j: EditorJourney, selectedReportRow: (label: string) => boolean): Promise<void> {
    const tr = (key: string, params: Record<string, unknown> = {}) => t(key, j.language, params);
    const session = 'audit-task-records', missing = 'missing-audit-task';
    const turns = taskFixture(j.config, session);
    const liveFolder = rolePath(j.config, 'live');
    mkdirSync(liveFolder, { recursive: true });
    const live = join(liveFolder, sha256(session) + '.json'), healthyLive = JSON.stringify(empty(session));
    writeFileSync(live, '{', { flag: 'wx', mode: 0o600 });
    writeFileSync(turns.path, '{');
    const files = () => [rolePath(j.config, 'display'), turns.path, live].map(snapshot);
    const preferences = () => (['settings', 'ui-language', 'shortcuts'] as const)
        .map(role => snapshot(rolePath(j.config, role)));
    const originalPreferences = preferences();
    const originalDisplay = snapshot(rolePath(j.config, 'display'));
    const sessionField = () => j.until(screen => screen.includes(tr('task.viewer.session_required')) &&
        (j.external || screen.includes('⏎')), 'task identity field is ready');
    const taskCalls = () => j.requests().filter(event => event.operation === 'task_details');
    const readResults = () => taskCalls().filter(event => event.phase === 'complete' && event.status === 0);
    const reads = () => readResults().length;
    const readRequest = () => taskCalls().findLast(event => event.phase === 'request')?.payload;
    const lastReport = () => readResults().at(-1)?.result as TaskDetails;
    const press = (key: string, label: string) => j.external ? j.key(key, label) : nativeTaskControl(j, key, label);
    const writes = j.requestCount('apply');
    const windows = !j.external && process.platform === 'win32';
    const loading = tr('profiles.loading');
    const stages: Record<string, unknown>[] = [];
    const inspect = async (name: string, action: () => Promise<void>, shown: (text: string) => boolean, prompt?: string) => {
        const saved = files(), count = reads(), before = windows ? j.requests().length : 0;
        await action();
        if (windows) await waitForWindowsTaskRead(j, name, before);
        const ready = (screen: string) => reads() > count && shown(screen) && (!windows || !screen.includes(loading));
        await j.until(ready, name);
        j.frame(name);
        const screen = j.read();
        if (windows) assert(ready(screen), name + ' lost the completed task frame');
        const wire = JSON.parse(j.cli(['task', 'show', '--session-id', session, ...(prompt ? ['--prompt-id', prompt] : []), '--json'])) as TaskDetails;
        assert.equal(wire.session_id, session);
        assert.equal(readRequest()?.session_id, session);
        assert.equal(readRequest()?.prompt_id ?? null, prompt ?? null);
        const displayed = lastReport();
        assert.equal(displayed.session_id, session);
        assert.equal(displayed.prompt_id, wire.prompt_id);
        assert.deepEqual(files(), saved);
        stages.push({ name, requested_task: prompt ?? null, resolved_task: wire.prompt_id, evidence: wire.evidence,
            limits: wire.limitations, completed_reads: reads() - count,
            files: saved.map(file => ({ sha256: sha256(file!.bytes), mode: file!.mode })) });
        j.checkpoint(name);
        return { screen, wire, displayed };
    };
    const refresh = () => press('r', 'reread the selected task');
    const automatic = tr('ui.refresh.auto'), paused = tr('ui.refresh.paused');
    const completed = tr('task.value.completed'), elapsed = tr('task.overview.elapsed', { value: '2.0s' });
    const following = (prompt: string) => tr('task.viewer.following', { value: prompt });
    if (j.external) {
        j.resize(64, 18);
        await j.key('\t\t\t', 'open settings');
        await j.key(end, 'find the inspection group near the bottom of Settings');
        const taskEntry = tr('settings.task-details');
        for (let index = 0; index < 30 && !j.selected(taskEntry); index++) await j.key(up, 'find task details');
        assert(j.selected(taskEntry));
        const beforeCancel = j.requestCount('task_details');
        await j.key(enter, 'open task details without a session');
        await sessionField();
        await j.key('\x1b', 'cancel the first task selection once');
        await j.until(screen => j.selected(taskEntry) && !screen.includes(tr('task.viewer.session_required')),
            'one cancel returns to the same Settings entry');
        assert.equal(j.requestCount('task_details'), beforeCancel);
        await j.key(enter, 'reopen task details');
    } else {
        const beforeEntry = reads(), previous = windows ? j.requests().length : 0;
        await j.key('/statusline-task\r', 'open the native task command');
        if (windows) await waitForWindowsTaskRead(j, 'initial task', previous);
        await j.until(screen => reads() > beforeEntry && screen.includes('q: ') &&
            !screen.includes(loading), 'active host session is loaded');
        await press('s', 'edit task identity');
    }
    await sessionField();
    const retained = tr('task.overview.retained', { time: '' }).trim();
    const firstFailure = (screen: string) => screen.includes(tr('task.viewer.first_read_failed')) && !screen.includes(retained);
    const first = await inspect('task-first-unreadable', async () => {
        if (j.external) await j.key(clear, 'clear the session ID');
        else {
            await j.key('\x05', 'move to the end of the host session field');
            await j.key('\x7f'.repeat(80), 'clear the host session ID');
        }
        await j.key(session, 'enter the isolated session');
        await j.key(enter, 'read the two unreadable records');
    }, firstFailure);
    assert.deepEqual(first.wire.evidence.map(source => source.status), ['source_unavailable', 'source_unavailable']);
    await j.until(screen => screen.includes(automatic), 'task details initially offers automatic refresh');
    await press('u', 'pause automatic refresh for the manual reads');
    await j.until(screen => screen.includes(paused), 'manual stages start with automatic refresh paused');
    await inspect('task-repeat-unreadable', refresh, firstFailure);

    writeFileSync(turns.path, turns.bytes);
    const missingLive = tr('task.viewer.unavailable_sources', { sources: tr('task.sources.name.live_store') });
    const partial = await inspect('task-partial', refresh, screen => screen.includes('captured-task') &&
        screen.includes(completed) && screen.includes(missingLive));
    assert.equal(partial.wire.status, 'completed');
    assert.equal(partial.wire.evidence.find(source => source.source === 'live_store')?.status, 'source_unavailable');
    assert(!partial.screen.includes('live_store'), 'The overview displays the localized name of the unavailable source');
    writeFileSync(live, healthyLive);
    const healthy = await inspect('task-readable', refresh, screen => screen.includes(following('captured-task')) &&
        screen.includes(completed) && screen.includes(elapsed) && !screen.includes(missingLive));
    const captured = healthy.displayed.captured_at;
    assert(!healthy.screen.includes(captured), 'The read time belongs with the source records');
    assert(selectedReportRow(completed), 'A readable task starts on its status row');
    const beforeSources = j.requestCount('task_details');
    await press('e', 'open the sources for the selected task');
    const sourceTitle = tr('task.sources.title');
    await j.until(screen => screen.includes(sourceTitle) && screen.includes(captured) &&
        screen.includes('task_store') && screen.includes(session), 'task sources show full identity, read time and original source code');
    j.frame('task-sources');
    await press('e', 'return from the sources');
    await j.until(screen => screen.includes(elapsed) && selectedReportRow(completed) &&
        !screen.includes(captured), 'return retained the overview selection');
    assert.equal(j.requestCount('task_details'), beforeSources, 'Opening and closing sources requested a read while paused');

    await press(j.external ? '/' : 'g', 'open subagent search');
    if (!j.external) await j.until(screen => screen.includes('⏎'), 'the Native search field has focus');
    const tooLong = tr('input.limit', { limit: 256 });
    await j.key('\x1b[200~' + 'x'.repeat(257) + '\x1b[201~', 'paste an oversized search query');
    await j.until(screen => screen.includes(tooLong), 'search validation shows the input limit');
    if (!j.external) await j.key('\t', 'move to Cancel in the Native form');
    await j.key(j.external ? back : enter, 'cancel the invalid search');
    await j.until(screen => screen.includes(elapsed) && !screen.includes(tooLong) &&
        !screen.includes(retained), 'cancel clears the field error without marking a valid report as old');
    assert.equal(j.requestCount('task_details'), beforeSources, 'Cancelling search requested a read while paused');
    j.frame('task-cancelled-search');
    j.checkpoint('task-search-cancelled');
    writeFileSync(turns.path, '{');
    writeFileSync(live, '{');
    const retainedReport = await inspect('task-retains-success', refresh, screen => screen.includes(tr('task.viewer.read_failed')) &&
        screen.includes('captured-task') && screen.includes(tr('task.overview.retained', { time: captured })));
    assert.equal(retainedReport.screen.split(captured).length - 1, 1, 'The last successful read time appears once');

    writeFileSync(turns.path, turns.bytes);
    writeFileSync(live, healthyLive);
    turns.advance();
    const followingB = await inspect('task-following-after-pointer', refresh,
        screen => screen.includes(tr('task.viewer.following', { value: 'next-task' })));
    assert.equal(followingB.wire.prompt_id, 'next-task');
    writeFileSync(turns.path, turns.bytes);
    const notFound = tr('task.limit.explicit_task_not_found').split(/[.。]/u)[0]!;
    const checked = await inspect('task-explicit-not-found', async () => {
        await press('s', 'edit task identity');
        await sessionField();
        await j.key('\t', 'focus the optional task ID');
        await j.key(missing, 'enter an unmatched task ID');
        await j.key(enter, 'read the explicit task ID');
    }, screen => screen.includes(missing) && screen.includes(notFound) && !screen.includes(retained), missing);
    assert(checked.wire.limitations.includes('explicit_task_not_found'));
    assert.equal(checked.wire.prompt_id, missing);

    const changeSelection = (previous: string, requested?: string) => async () => {
        await press('s', 'edit task selection');
        await sessionField();
        await j.key('\t', 'focus the task ID');
        await j.key(j.external ? clear : '\x05' + '\x7f'.repeat(previous.length), 'clear the fixed ID');
        if (requested) await j.key(requested, 'enter the fixed ID');
        await j.key(enter, 'read using the selected mode');
    };
    const fixedA = tr('task.viewer.fixed', { value: 'captured-task' });
    await inspect('task-fixed-a', changeSelection(missing, 'captured-task'), screen => screen.includes(fixedA), 'captured-task');
    turns.advance();
    const pinned = await inspect('task-fixed-after-pointer', refresh, screen => screen.includes(fixedA), 'captured-task');
    assert.equal(pinned.wire.prompt_id, 'captured-task');
    const followed = await inspect('task-follow-after-pointer', changeSelection('captured-task'),
        screen => screen.includes(tr('task.viewer.following', { value: 'next-task' })));
    assert.equal(followed.wire.prompt_id, 'next-task');
    await j.until(screen => screen.includes(paused), 'editing task identity kept the pause for this page');

    const now = () => BigInt(Date.now()) * 1_000_000n;
    const initial = now(), runningId = 'audit-running', nextId = 'audit-next';
    const turn = newRecord(runningId, { wall_ns: initial - 2_000_000_000n, boot_ns: null, boot_id: null });
    const trackedAgent = 'agent-auto';
    turn.agent_ids = [trackedAgent];
    const store: TaskStore = { schema: 4, session_id: session, current_prompt_id: runningId, turns: [turn], updated_wall_ns: initial };
    let publishedFiles = files();
    const publish = () => {
        assert.deepEqual(files(), publishedFiles);
        store.updated_wall_ns = now();
        atomicWrite(turns.path, pythonJson(mirrorState(session, store)));
        publishedFiles = files();
    };
    const statusRow = (state: string, phase: string) => state === 'running'
        ? tr('task.value.running') + ' · ' + tr('task.value.' + phase)
        : tr('task.value.' + state);
    const running = statusRow('running', 'main');
    const observed: Record<string, unknown>[] = [];
    const observe = async (name: string, prompt: string, state: string, phase: string, mode: string, count: number) => {
        await j.until(screen => reads() > count && lastReport().prompt_id === prompt &&
            [following(prompt), mode, statusRow(state, phase)].every(label => screen.includes(label)), name, 20000);
        const request = readRequest(), report = lastReport();
        assert.equal(request?.session_id, session);
        assert.equal(request?.prompt_id ?? null, null, 'Automatic reads still follow the current task');
        assert.equal(report.prompt_id, prompt);
        assert.equal(report.status, state);
        assert.equal(report.phase, phase);
        assert.deepEqual(files(), publishedFiles);
        observed.push({ name, prompt, state, phase, completed_reads: reads() - count });
        j.frame(name);
        j.checkpoint(name);
    };
    publish();
    const beforeRunning = reads();
    await press('u', 'resume automatic refresh of the current task');
    await observe('task-auto-running', runningId, 'running', 'main', automatic, beforeRunning);
    assert(selectedReportRow(running), 'Following a new task selected its summary');
    await press(j.external ? down : 'n', 'select the tracked subagent');
    await j.until(() => selectedReportRow(trackedAgent), 'one navigation key selects the subagent');

    await press('u', 'pause automatic refresh while the task is running');
    await j.until(screen => screen.includes(paused), 'task status shows paused refresh');
    const beforePause = j.requestCount('task_details');
    turn.phase = 'resuming_main';
    turn.updated_wall_ns = now();
    publish();
    const pauseStarted = performance.now();
    await j.until(screen => {
        assert.equal(j.requestCount('task_details'), beforePause, 'Paused view issued an automatic read');
        assert(screen.includes(paused) && screen.includes(following(runningId)) && screen.includes(running) &&
            selectedReportRow(trackedAgent));
        return performance.now() - pauseStarted >= 4000;
    }, 'paused view kept its task and selection through the active polling interval');
    assert.deepEqual(files(), publishedFiles);
    j.frame('task-auto-paused');

    const beforeManual = reads();
    await refresh();
    await observe('task-paused-manual-read', runningId, 'running', 'resuming_main', paused, beforeManual);
    assert.equal(j.requestCount('task_details'), beforePause + 1);
    assert(selectedReportRow(trackedAgent), 'The manual read kept the same subagent selected');

    const beforeResume = reads();
    await press('u', 'resume while retaining the selected subagent');
    await observe('task-auto-resumed', runningId, 'running', 'resuming_main', automatic, beforeResume);
    assert(selectedReportRow(trackedAgent), 'Resuming kept the same subagent selected');

    // From completion through the next prompt the fixture is the only input.
    const beforeCompletion = reads();
    assert(finishRecord(turn, 'completed', now(), null, null, 'hook_stop', 'stop'));
    publish();
    await observe('task-auto-completed', runningId, 'completed', 'main', automatic, beforeCompletion);
    assert(selectedReportRow(trackedAgent), 'Completion kept the same subagent selected');
    const beforePointer = reads();
    assert(applyPrompt(store, nextId, now()));
    publish();
    await observe('task-auto-next-prompt', nextId, 'running', 'main', automatic, beforePointer);
    assert(selectedReportRow(running), 'Following a new task returned to the new status row');
    await press('q', 'close task details');
    if (j.external) await j.until(() => j.selected(tr('settings.task-details')), 'closing the report returns to its Settings entry');
    assert.equal(j.requestCount('apply'), writes);
    assert.deepEqual(snapshot(rolePath(j.config, 'display')), originalDisplay);
    assert.deepEqual(preferences(), originalPreferences);
    j.evidence('task-reads', { stages, display_writes: 0 });
    j.evidence('task-auto-refresh', { observed, paused_automatic_requests: 0, paused_manual_requests: 1,
        preferences_preserved: true });
    j.checkpoint('task-closed');
}
