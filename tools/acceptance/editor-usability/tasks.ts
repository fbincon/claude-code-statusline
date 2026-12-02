import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from '@fbincon/statusline-platform/hash';
import type { TaskDetails } from '@fbincon/statusline-core/contracts/ui';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { empty } from '@fbincon/statusline-core/runtime/live/state';
import { taskFixture } from '../task-fixture.js';
import { clear, down, enter, home, snapshot, type EditorJourney } from './terminal.js';

export async function taskDetailsJourney(j: EditorJourney): Promise<void> {
    const tr = (key: string, params: Record<string, unknown> = {}) => t(key, j.language, params);
    const session = 'audit-task-records', missing = 'missing-audit-task';
    const turns = taskFixture(j.config, session);
    const liveFolder = join(j.config, 'statusline_runtime', 'live');
    mkdirSync(liveFolder, { recursive: true });
    const live = join(liveFolder, sha256(session) + '.json'), healthyLive = JSON.stringify(empty(session));
    writeFileSync(live, '{', { flag: 'wx', mode: 0o600 });
    writeFileSync(turns.path, '{');
    const files = () => [join(j.config, 'claude-statusline.json'), turns.path, live].map(snapshot);
    const sessionField = () => j.until(screen => j.external
        ? screen.includes(tr('task.viewer.session_help').slice(0, 16))
        : screen.includes('⏎') && screen.includes(tr('task.viewer.session_required')), 'task identity field is ready');
    const reads = () => j.requests().filter(event => event.operation === 'task_details' && event.phase === 'complete' && event.status === 0).length;
    const writes = j.requestCount('apply');
    const stages: Record<string, unknown>[] = [];
    const inspect = async (name: string, action: () => Promise<void>, shown: (text: string) => boolean, prompt?: string) => {
        const saved = files(), count = reads();
        await action();
        await j.until(screen => reads() > count && screen.includes(session) && shown(screen), name);
        j.frame(name);
        const screen = j.read();
        const wire = JSON.parse(j.cli(['task', 'show', '--session-id', session, ...(prompt ? ['--prompt-id', prompt] : []), '--json'])) as TaskDetails;
        assert.equal(wire.session_id, session);
        assert.deepEqual(files(), saved);
        stages.push({ name, requested_task: prompt ?? null, resolved_task: wire.prompt_id, evidence: wire.evidence,
            limits: wire.limitations, completed_reads: reads() - count,
            files: saved.map(file => ({ sha256: sha256(file!.bytes), mode: file!.mode })) });
        return { screen, wire };
    };
    const refresh = () => j.key('r', 'reread the selected task');
    if (j.external) {
        j.resize(64, 18);
        await j.key('\t\t\t', 'open settings');
        await j.key(home, 'select first setting');
        const label = tr('settings.task-details');
        for (let index = 0; index < 100 && !j.selected(label); index++) await j.key(down, 'find task details');
        assert(j.selected(label));
        await j.key(enter, 'open task details');
    } else {
        await j.key('/statusline-task\r', 'open the native task command');
        await j.until(screen => screen.includes(tr('task.captured', { value: '' }).trim()), 'active host session is loaded');
        await j.key('s', 'edit task identity');
    }
    await sessionField();
    const retained = tr('task.viewer.retained', { time: '' }).trim();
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
    await inspect('task-repeat-unreadable', refresh, firstFailure);

    writeFileSync(turns.path, turns.bytes);
    const partial = await inspect('task-partial', refresh, screen => screen.includes('captured-task') &&
        screen.includes(tr('task.viewer.unavailable_sources', { sources: 'live_store' })));
    assert.equal(partial.wire.status, 'completed');
    assert.equal(partial.wire.evidence.find(source => source.source === 'live_store')?.status, 'source_unavailable');
    writeFileSync(live, healthyLive);
    const healthy = await inspect('task-readable', refresh, screen => screen.includes(tr('task.viewer.following', { value: 'captured-task' })) &&
        !screen.includes(tr('task.viewer.unavailable_sources', { sources: 'live_store' })));
    const captured = healthy.screen.match(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/u)?.[0];
    assert(captured, 'The successful read needs its capture time');
    writeFileSync(turns.path, '{');
    writeFileSync(live, '{');
    await inspect('task-retains-success', refresh, screen => screen.includes(tr('task.viewer.read_failed')) &&
        screen.includes('captured-task') && screen.includes(tr('task.viewer.retained', { time: captured })));

    writeFileSync(turns.path, turns.bytes);
    writeFileSync(live, healthyLive);
    turns.advance();
    const followingB = await inspect('task-following-after-pointer', refresh,
        screen => screen.includes(tr('task.viewer.following', { value: 'next-task' })));
    assert.equal(followingB.wire.prompt_id, 'next-task');
    writeFileSync(turns.path, turns.bytes);
    const notFound = tr('task.limit.explicit_task_not_found').split(/[.。]/u)[0]!;
    const checked = await inspect('task-explicit-not-found', async () => {
        await j.key('s', 'edit task identity');
        await sessionField();
        await j.key('\t', 'focus the optional task ID');
        await j.key(missing, 'enter an unmatched task ID');
        await j.key(enter, 'read the explicit task ID');
    }, screen => screen.includes(missing) && screen.includes(notFound) && !screen.includes(retained), missing);
    assert(checked.wire.limitations.includes('explicit_task_not_found'));
    assert.equal(checked.wire.prompt_id, missing);

    const changeSelection = (previous: string, requested?: string) => async () => {
        await j.key('s', 'edit task selection');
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
    await j.key('q', 'close task details');
    assert.equal(j.requestCount('apply'), writes);
    j.evidence('task-reads', { stages, display_writes: 0 });
}
