import test from 'node:test';
import assert from 'node:assert/strict';
import type { TaskDetails } from '../src/contracts/ui.js';
import { taskViewer, taskViewerKey, taskViewerRows, taskViewerView, receiveTask, readTask, replaceTaskField, taskIdentitySummary } from '../src/editor/task-viewer.js';
import { LANGUAGES, t } from '../src/i18n/messages.js';
import { displayWidth } from '../src/unicode/index.js';
const report = (): TaskDetails => ({ version: 1, session_id: 'session', prompt_id: 'prompt', captured_at: '2026-10-28T00:00:00Z', status: 'running', phase: 'main', elapsed_seconds: 0, active_seconds: null, progress: { completed: 0, total: 3 },
    agents: [{ id: 'parent', name: 'Parent', parent_id: null, status: 'running', evidence: [] }, { id: 'child', name: 'Child 👩‍💻', parent_id: 'parent', status: 'failed', evidence: [{ source: 'live_store', scope: 'subagent:child', status: 'stale', observed_at: '2026-10-27T00:00:00Z', freshness: 'stale' }] },
        { id: 'orphan', name: null, parent_id: 'missing', status: null, evidence: [] }], evidence: [{ source: 'task_store', scope: 'task', status: 'observed', observed_at: '2026-10-28T00:00:00Z', freshness: 'current' }], limitations: ['parent_not_observed', 'independent_snapshots'] });
test('pausing a task view leaves explicit reads available and editing does not re-enable polling', () => {
    const view = taskViewer('session');
    receiveTask(view, report());
    const press = (key: string) => taskViewerKey(view, { key });
    assert.equal(press('u'), null);
    assert.equal(view.paused, true);
    assert.equal(press('r'), 'read');
    receiveTask(view, report());
    assert.equal(view.paused, true);
    press('/');
    press('u');
    assert.equal(view.searchInput.value, 'u');
    press('escape');
    assert.equal(view.paused, true);
    press('U');
    assert.equal(view.paused, false);
    press('U');
    press('s');
    press('b');
    assert.equal(press('return'), 'read');
    assert.equal(view.paused, true);
    assert.equal(view.report, null);
    assert(!taskViewer('session').paused);
});

test('task filters preserve ancestor context, explicit zero, unknown status and immutable evidence', () => {
    const view = taskViewer('session'), original = report(), before = JSON.stringify(original);
    receiveTask(view, original);
    view.query = 'CHILD';
    view.status = 'failed';
    const rows = taskViewerRows(view, 120);
    assert(rows.some(row => row.agent === 'parent'));
    assert(rows.some(row => row.agent === 'child'));
    assert(!rows.some(row => row.agent === 'orphan'));
    assert(rows.some(row => row.text.includes('0/3')));
    assert(rows.some(row => row.text.includes('0.0s')));
    assert(!rows.some(row => row.text.includes('2026-10-27')));
    taskViewerView(view, 120, 18);
    view.selected = 'agent:child:0';
    taskViewerKey(view, { key: 'e' });
    assert(taskViewerRows(view, 120).some(row => row.text.includes('2026-10-27')));
    taskViewerKey(view, { key: 'e' });
    assert.equal(view.selected, 'agent:child:0');
    view.query = '';
    view.status = 'unknown';
    assert(taskViewerRows(view, 120).some(row => row.agent === 'orphan'));
    assert.equal(JSON.stringify(original), before);
});
test('collapse keeps descendants hidden and search exposes matching descendants', () => {
    const view = taskViewer('session');
    receiveTask(view, report());
    view.collapsed = ['parent'];
    assert(!taskViewerRows(view, 100).some(row => row.agent === 'child'));
    view.query = 'child';
    assert(taskViewerRows(view, 100).some(row => row.agent === 'child'));
});
test('a current-task read follows the pointer while a fixed task preserves its requested identity', async () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const following = taskViewer('session', null, language), fixed = taskViewer('session', 'task-A', language);
        const aliased = taskViewer('session', 'alias-A', language);
        let pointer = 'task-A';
        const requests: (string | null)[] = [];
        const backend = { request(operation: string, payload?: unknown) {
            if (operation === 'read_ui_preferences') return { ui_language: language, warning: null };
            const selected = (payload as { prompt_id: string | null }).prompt_id;
            requests.push(selected);
            return { ...report(), prompt_id: selected === 'alias-A' ? 'task-A' : selected ?? pointer };
        } };
        const shows = (view: typeof following, key: string, value: string) => {
            for (const [width, height] of [[32, 9], [80, 20]] as const)
                assert(taskViewerView(view, width, height).some(row => row.text.includes(t(key, language, { value }))));
        };
        await readTask(following, backend);
        await readTask(fixed, backend);
        shows(following, 'task.viewer.following', 'task-A');
        shows(fixed, 'task.viewer.fixed', 'task-A');
        pointer = 'task-B';
        await readTask(following, backend);
        await readTask(fixed, backend);
        await readTask(aliased, backend);
        shows(following, 'task.viewer.following', 'task-B');
        shows(fixed, 'task.viewer.fixed', 'task-A');
        shows(aliased, 'task.viewer.fixed', 'alias-A');
        shows(aliased, 'task.viewer.resolved_id', 'task-A');
        assert.deepEqual(requests, [null, 'task-A', null, 'task-A', 'alias-A']);
    }
});
test('compact reading always shows the selected report row and pages by its visible capacity', () => {
    const view = taskViewer('session');
    receiveTask(view, report());
    for (const height of [1, 2, 3, 4, 6]) {
        view.error = 'Refresh error';
        taskViewerKey(view, { key: 'home' });
        const first = taskViewerView(view, 76, height);
        assert.equal(first.length, height);
        assert(first.some(row => row.selected && row.key === 'status:0'));
        assert(first.some(row => row.text.includes(t('task.overview.short_retained', view.language)) ||
            row.text.includes(view.report!.captured_at)));
        const bodyKeys = new Set(view.rows.map(row => row.key));
        assert.equal(view.capacity, first.filter(row => bodyKeys.has(row.key)).length);
        taskViewerKey(view, { key: 'pagedown' });
        const page = taskViewerView(view, 76, height);
        assert(page.some(row => row.selected && row.key !== 'status:0'));
    }
});
test('a complete host text replacement keeps spaces and rejects the entire invalid edit', () => {
    const view = taskViewer('session');
    taskViewerKey(view, { key: '/' });
    assert(replaceTaskField(view, 'search', '中 文 👩‍💻'));
    assert(!replaceTaskField(view, 'search', 'x'.repeat(257)));
    assert(!replaceTaskField(view, 'search', 'a\nb'));
    assert.equal(view.searchInput.value, '中 文 👩‍💻');
    assert(replaceTaskField(view, 'search', 'ok'));
    assert.equal(view.error, null);
    taskViewerKey(view, { key: 'enter' });
    assert.equal(view.query, 'ok');
});
test('the terminal task editor budgets the active field against its translated label', () => {
    const view = taskViewer('session', 'A界👩🏽‍💻', 'ru');
    taskViewerKey(view, { key: 's' });
    taskViewerKey(view, { key: 'tab' });
    taskViewerKey(view, { key: 'left' });
    const label = t('task.viewer.prompt_optional', view.language);
    for (const width of [16, displayWidth(label) + 2, 64]) {
        const rows = taskViewerView(view, width, 12);
        const active = rows.find(row => row.caret)!;
        assert.equal(rows.filter(row => row.caret).length, 1);
        assert.equal(active.key, 'identity-prompt');
        if (width >= displayWidth(label) + 6) assert.ok(active.text.startsWith(label));
        assert.equal(active.text.slice(active.caret!.start, active.caret!.end), '👩🏽‍💻');
        assert.ok(displayWidth(active.text) <= width);
    }
    assert.equal(view.promptInput.value, 'A界👩🏽‍💻');
});
test('refresh and Unicode resize retain the selected agent, while identity change clears old results', () => {
    const view = taskViewer('session');
    receiveTask(view, report());
    taskViewerView(view, 90, 10);
    view.selected = 'agent:child:0';
    taskViewerView(view, 32, 10);
    assert.equal(view.selected, 'agent:child:0');
    receiveTask(view, { ...report(), captured_at: '2026-10-28T01:00:00Z' });
    taskViewerView(view, 80, 12);
    assert.equal(view.selected, 'agent:child:0');
    taskViewerKey(view, { key: 's' });
    taskViewerKey(view, { key: 'u', ctrl: true });
    taskViewerKey(view, { key: 'different', paste: true });
    assert.equal(taskViewerKey(view, { key: 'return' }), 'read');
    assert.equal(view.session, 'different');
    assert.equal(view.report, null);
    assert.equal(view.selected, '');
});
test('failed reads retain the last report and language; late closed replies cannot repopulate it', async () => {
    const view = taskViewer('session');
    receiveTask(view, report());
    await readTask(view, { request(operation) {
            if (operation === 'read_ui_preferences')
                return { ui_language: 'ja', warning: null };
            throw new Error('private error');
        } });
    assert.equal(view.language, 'ja');
    assert.equal(view.report?.captured_at, report().captured_at);
    assert(view.error);
    assert(!JSON.stringify(view.error).includes('private error'));
    let complete!: (value: unknown) => void;
    const pending = readTask(view, { request(operation) { return operation === 'read_ui_preferences' ? { ui_language: 'ko', warning: null } : new Promise(resolve => { complete = resolve; }); } });
    await Promise.resolve();
    taskViewerKey(view, { key: 'q' });
    complete({ ...report(), captured_at: '2099' });
    await pending;
    assert.equal(view.report?.captured_at, report().captured_at);
});
test('preference errors use the documented fallback without preventing evidence reads', async () => {
    const view = taskViewer('session', null, 'ja');
    await readTask(view, { request(operation) {
            if (operation === 'read_ui_preferences')
                throw new Error('bad preferences');
            return report();
        } });
    assert.equal(view.language, 'en');
    assert(view.warning);
    assert(view.report);
});
test('the first read failure has no retained result and errors preserve an explicit interface language', async () => {
    const view = taskViewer('session', null, 'zh-CN');
    await readTask(view, { request() { throw new Error('private failure'); } }, undefined, 'zh-CN');
    assert.equal(view.language, 'zh-CN');
    assert.equal(view.warning?.key, 'task.language_kept');
    assert.equal(view.report, null);
    const rows = taskViewerView(view, 62, 9);
    assert(rows.some(row => row.key === 'error' && row.text === t('task.viewer.first_read_failed', view.language)));
    assert(rows.some(row => row.text.includes(t('task.viewer.retry_read', view.language))));
    assert(!rows.some(row => row.key === 'retained'));

    receiveTask(view, report());
    await readTask(view, { request() { throw new Error('private failure'); } }, undefined, 'zh-CN');
    assert(taskViewerView(view, 62, 9).some(row => row.key === 'retained' && row.text.includes(report().captured_at)));
});
test('missing and conflicting current tasks show their status first and retain source evidence', () => {
    const view = taskViewer('session', null, 'zh-CN');
    for (const reason of ['no_current_task', 'ambiguous_current_task', 'ambiguous_owner']) {
        const snapshot = { ...report(), prompt_id: null, status: null, phase: null, elapsed_seconds: null, progress: null, agents: [], limitations: [reason] };
        receiveTask(view, snapshot);
        const first = taskViewerRows(view, 32);
        // The paragraph wrapper can break at the space before an identifier.
        assert.equal(first.filter(row => row.key.startsWith('current:')).map(row => row.text).join('').replace(/\s/gu, ''),
            t('task.overview.' + reason, view.language).replace(/\s/gu, ''));
        assert(first[0]!.key.startsWith('current:'));
        assert(!first.some(row => /^(elapsed|active|status|no-agents):/u.test(row.key)));
        taskViewerKey(view, { key: 'e' });
        const evidence = taskViewerRows(view, 64);
        assert(evidence.some(row => row.heading && row.text.includes('task_store')));
        assert(evidence.some(row => row.text.includes(snapshot.evidence[0]!.observed_at!)));
        taskViewerKey(view, { key: 'e' });
    }
});
test('unreadable stores retain only a successful report for the selected identity', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const view = taskViewer('session', null, language);
        const broken: TaskDetails = { ...report(), prompt_id: null, agents: [], limitations: ['no_current_task'],
            evidence: [
                { source: 'task_store', scope: 'task', status: 'source_unavailable', freshness: 'unknown', observed_at: null },
                { source: 'live_store', scope: 'session', status: 'invalid_field', freshness: 'unknown', observed_at: null },
                { source: 'native.checklist', scope: 'task', status: 'not_observed', freshness: 'unknown', observed_at: null },
            ] };
        for (let read = 0; read < 2; read++) {
            receiveTask(view, broken);
            assert.equal(view.report, null);
            const rows = taskViewerView(view, 32, 9);
            assert(rows.some(row => row.key === 'error' && row.text === t('task.viewer.first_read_failed', language)));
            assert(!rows.some(row => row.key === 'retained' || row.key.startsWith('current:')));
        }
        taskViewerKey(view, { key: 'e' });
        assert(taskViewerRows(view, 32).some(row => row.text.includes('task_store')));
        taskViewerKey(view, { key: 'e' });
        const partial = { ...report(), evidence: [report().evidence[0]!, broken.evidence[1]!] };
        receiveTask(view, partial);
        assert.equal(view.report, partial);
        assert.equal(view.error, null);
        assert(taskViewerRows(view, 80).some(row => row.text === t('task.viewer.unavailable_sources', language,
            { sources: t('task.sources.name.live_store', language) })));
        taskViewerKey(view, { key: 'e' });
        assert(taskViewerRows(view, 80).some(row => row.text.includes('live_store')));
        taskViewerKey(view, { key: 'e' });
        receiveTask(view, broken);
        assert.equal(view.report, partial);
        assert(taskViewerView(view, 80, 12).some(row => row.key === 'retained' && row.text.includes(partial.captured_at)));
        taskViewerKey(view, { key: 's' });
        replaceTaskField(view, 'prompt', 'different-id');
        taskViewerKey(view, { key: 'return' });
        receiveTask(view, { ...broken, prompt_id: 'different-id' });
        assert.equal(view.report, null);
        assert(!taskViewerView(view, 32, 9).some(row => row.key === 'retained'));
    }
});
test('a missing explicit ID leads with how to find it and keeps the complete ID readable', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const prompt = 'requested-task-'.repeat(5);
        const view = taskViewer('session', prompt, language);
        receiveTask(view, { ...report(), prompt_id: prompt, limitations: ['task_not_observed', 'explicit_task_not_found'] });
        const rows = taskViewerRows(view, 32);
        assert(rows[0]?.key.startsWith('current:'));
        assert.equal(rows.filter(row => row.key.startsWith('requested:')).map(row => row.text).join('').replace(/\s/gu, ''),
            t('task.prompt', language, { value: prompt }).replace(/\s/gu, ''));
        assert(!rows.some(row => row.key.startsWith('status:') || row.key.startsWith('no-agents:')));
    }
});

test('the six-line native pane leaves four rows for the result, elapsed time, failures and two agents', () => {
    for (const language of LANGUAGES) {
        const view = taskViewer('session', null, language);
        const snapshot = report();
        receiveTask(view, { ...snapshot, status: 'completed', elapsed_seconds: 2, progress: null,
            agents: snapshot.agents.slice(0, 2).map(agent => ({ ...agent, name: null })) });
        const rows = taskViewerView(view, 76, 4, true);
        assert.equal(rows[0]!.key, 'status:0');
        assert(rows[0]!.text.includes(t('task.value.completed', language)));
        assert(rows[0]!.text.includes(t('task.overview.elapsed', language, { value: '2.0s' })));
        assert(rows[1]!.text.includes(t('task.overview.failures', language, { count: 1 })));
        assert.equal(rows[2]!.text.split('parent').length, 2);
        assert(rows[3]!.text.includes('child') && rows[3]!.alert);
        assert(!rows.some(row => row.text.includes(snapshot.captured_at)));
        assert(rows.every(row => displayWidth(row.text) <= 76));
        taskViewerKey(view, { key: 'down' });
        assert.equal(view.selected, 'agent:parent:0');
        taskViewerKey(view, { key: 'up' });
        assert.equal(view.selected, 'status:0');
    }
});

test('the overview distinguishes stale activity, incomplete checklists and independent valid terminal values', () => {
    const view = taskViewer('session', null, 'zh-CN');
    const value = report();
    value.evidence = [
        { ...value.evidence[0]!, status: 'partial', freshness: 'stale' },
        { source: 'live_store', scope: 'session', status: 'observed', observed_at: value.captured_at, freshness: 'current' },
        { source: 'native.checklist', scope: 'task', status: 'incomplete', observed_at: value.captured_at, freshness: 'stale' },
        { source: 'native_task_timing', scope: 'task', status: 'wait_coverage_missing', observed_at: null, freshness: 'unknown' },
    ];
    receiveTask(view, { ...value, elapsed_seconds: null, progress: { completed: 0, total: 0 } });
    const old = taskViewerView(view, 62, 12);
    const status = old.find(row => row.selected)!;
    assert(status.alert && status.text.includes('当前状态未确认') && status.text.includes('上次记录为运行中'));
    assert(old.some(row => row.text.includes('0/0') && row.text.includes('清单记录不完整') && row.text.includes('上次记录')));
    assert(old.some(row => row.text.includes('等待记录不完整')));
    assert(!old.some(row => row.text.includes('0.0s') || row.text.includes('2026-10')));
    receiveTask(view, { ...value, status: 'completed', elapsed_seconds: 0, active_seconds: 0 });
    const frozen = taskViewerView(view, 62, 12);
    assert(frozen.some(row => row.text.includes('已完成') && row.text.includes('总耗时 0.0s')));
    assert(frozen.some(row => row.text.includes('活跃耗时 0.0s')));
    assert(!frozen.some(row => row.text.includes('当前状态未确认') || row.text.includes('等待记录不完整')));
});

test('no session records, no current pointer and a failed read have different next steps', () => {
    const view = taskViewer('session', null, 'zh-CN');
    const empty = { ...report(), status: null, prompt_id: null, limitations: ['no_current_task'], agents: [],
        evidence: ['task_store', 'live_store'].map(source => ({
            source, scope: source === 'task_store' ? 'task' : 'session', status: 'not_observed', observed_at: null, freshness: 'unknown' as const,
        })) };
    receiveTask(view, empty);
    assert(taskViewerRows(view, 80)[0]?.text.includes('核对完整的会话 ID'));
    receiveTask(view, { ...empty, evidence: [{ ...empty.evidence[0]!, status: 'observed' }] });
    assert(taskViewerRows(view, 80)[0]?.text.includes('可指定任务 ID'));
    const broken = taskViewer('session', null, 'zh-CN');
    receiveTask(broken, { ...empty, evidence: empty.evidence.map(row => ({ ...row, status: 'source_unavailable' })) });
    const frame = taskViewerView(broken, 28, 2, true);
    assert(frame[0]!.alert && frame[0]!.text.includes('无法读取任务详情'));
    assert(!broken.report);
});

test('search focuses the first match, retains ancestors and cannot change folding until cleared', () => {
    const view = taskViewer('session');
    receiveTask(view, report());
    const draw = () => taskViewerView(view, 64, 12);
    const press = (key: string) => { taskViewerKey(view, { key }); return draw(); };
    draw();
    press('down');
    const start = view.selected;
    press('/');
    taskViewerKey(view, { key: 'CHILD', paste: true });
    const first = press('enter');
    assert.equal(view.selected, 'agent:child:0');
    assert(first.some(row => row.key === 'controls' && row.text.includes('1/3') && row.text.includes('CHILD')));
    assert(first.some(row => row.agent === 'parent' && row.context && !row.foldable));
    press('up');
    assert.equal(view.selected, 'agent:parent:0');
    press('enter');
    assert.deepEqual(view.collapsed, []);
    taskViewerKey(view, { key: 'u', ctrl: true });
    const unfiltered = draw();
    assert.equal(view.selected, start);
    assert(unfiltered.some(row => row.agent === 'parent' && row.foldable));
    assert(unfiltered.some(row => row.agent === 'child'));
    press('down');
    press('left');
    assert.deepEqual(view.collapsed, [], 'leaf rows cannot change folding');
    press('up');
    press('left');
    assert.deepEqual(view.collapsed, ['parent']);
    const failed = press('f');
    assert.equal(view.status, 'failed');
    assert(failed.some(row => row.selected && row.agent === 'child'));
    taskViewerKey(view, { key: 'u', ctrl: true });
    assert(!draw().some(row => row.agent === 'child'));
    assert.deepEqual(view.collapsed, ['parent']);
    press('/');
    taskViewerKey(view, { key: 'not-there', paste: true });
    const none = press('enter');
    assert(none.some(row => row.text.includes('0/3')));
    assert(none.some(row => row.key === 'no-agents:0' && row.text.includes(t('task.viewer.no_matches'))));
});

test('input errors have their own lifetime and do not replace a previous read failure', () => {
    const view = taskViewer('session');
    receiveTask(view, report());
    taskViewerKey(view, { key: 'u' });
    for (const failure of [null, 'actual read error']) {
        view.error = failure;
        for (const native of [true, false]) {
            taskViewerKey(view, { key: '/' });
            if (native) assert(!replaceTaskField(view, 'search', 'a'.repeat(257)));
            else taskViewerKey(view, { key: 'a'.repeat(257), paste: true });
            assert.equal(view.inputError?.key, 'input.limit');
            assert.equal(view.error, failure);
            assert(taskViewerView(view, 64, 8).some(row => row.alert && row.text.includes('256')));
            taskViewerKey(view, { key: 'escape' });
            assert.equal(view.inputError, null);
            assert.equal(view.error, failure);
            const rows = taskViewerView(view, 64, 8);
            assert.equal(rows.some(row => row.key === 'retained'), Boolean(failure));
            assert(!rows.some(row => row.text.includes('256')));
        }
    }
    const first = taskViewer();
    taskViewerKey(first, { key: 'tab' });
    taskViewerKey(first, { key: 'return' });
    assert.equal(first.inputError?.key, 'task.viewer.invalid_id');
    const form = taskViewerView(first, 80, 10);
    assert(form[0]!.key === 'identity-session' && form[0]!.caret && form[1]!.alert);
    taskViewerKey(first, { key: 'tab' });
    assert(!first.inputError);
    assert.equal(taskViewerKey(first, { key: 'escape' }), 'close');
    assert(first.closed && !first.inputError);
});

test('batched filter, search, navigation and source actions use the current selection without a paint', () => {
    const view = taskViewer('session');
    receiveTask(view, report());
    taskViewerView(view, 64, 5);
    const press = (key: string) => taskViewerKey(view, { key });
    press('f');
    press('e');
    assert.equal(view.sourceAgent, 'child');
    const sources = taskViewerView(view, 64, 5);
    assert(sources[0]?.selected && sources[0]?.key === 'sources-title:0');
    press('e');
    press('up');
    press('e');
    assert.equal(view.sourceAgent, 'parent');
    press('e');
    taskViewerKey(view, { key: 'u', ctrl: true });
    press('/');
    taskViewerKey(view, { key: 'orphan', paste: true });
    press('enter');
    press('e');
    assert.equal(view.sourceAgent, 'orphan');
    press('e');
    taskViewerKey(view, { key: 'u', ctrl: true });
    press('e');
    assert.equal(view.sourceAgent, null);
});

test('rapid movement through a two-row report cannot jump over unseen lines to an agent', () => {
    const navigate = (redraw: boolean) => {
        const view = taskViewer('session');
        const data = report();
        receiveTask(view, { ...data, evidence: [...data.evidence, {
            ...data.evidence[0]!, source: 'native_task_timing', status: 'wait_coverage_missing',
        }] });
        taskViewerView(view, 80, 2, true);
        for (const key of ['down', 'down', 'e']) {
            taskViewerKey(view, { key });
            if (redraw) taskViewerView(view, 80, 2, true);
        }
        return { position: view.overview, agent: view.sourceAgent };
    };
    assert.deepEqual(navigate(false), navigate(true));
    assert.equal(navigate(false).agent, null);
});

test('short IDs stay intact in a docked title and durations carry tenths into minutes and hours', () => {
    const session = 'audit-task-records';
    const view = taskViewer(session);
    receiveTask(view, { ...report(), session_id: session, prompt_id: 'audit-running',
        elapsed_seconds: 3662.3, active_seconds: 59.99 });
    assert.equal(taskIdentitySummary(view, 39), 'Following audit-running');
    assert(taskIdentitySummary(view, 60).endsWith(session));
    const frame = taskViewerView(view, 76, 6, true);
    assert(frame.some(row => row.text.includes('1h 01m 02.3s')));
    assert(frame.some(row => row.text.includes('1m 00.0s')));
});

test('sibling branches and colliding names are distinguishable even when one name already includes an ordinal', () => {
    const view = taskViewer('session');
    const data = report();
    const agents = ['Parent', 'Agent', 'Agent', 'Agent #3'].map((name, index) => ({
        ...data.agents[0]!, id: String(index), parent_id: index ? '0' : null, name,
    }));
    receiveTask(view, { ...data, agents });
    const labels = taskViewerRows(view, 60).filter(row => row.agent).map(row => row.text);
    assert.equal(new Set(labels).size, 4);
    assert(labels[1]?.includes('├ ') && labels[2]?.includes('├ ') && labels[3]?.includes('└ '));
});

test('the sources page labels recognized reasons and does not repeat the read time or group heading', () => {
    const view = taskViewer('session', null, 'zh-CN');
    const data = { ...report(), captured_at: '2026-10-28T00:10:00Z' };
    receiveTask(view, { ...data, evidence: [...data.evidence, { ...data.evidence[0]!, source: 'native.checklist', status: 'ambiguous_owner' }] });
    view.error = 'Refresh failed';
    taskViewerKey(view, { key: 'e' });
    const rows = taskViewerView(view, 120, 30);
    assert.equal(rows.filter(row => row.text.includes(data.captured_at)).length, 1);
    assert.equal(rows.filter(row => row.text.includes('任务记录')).length, 1);
    assert(rows.some(row => row.text.includes('ambiguous_owner') && row.text.includes(t('task.limit.ambiguous_owner', view.language))));
});

test('source navigation is scoped, restores the agent and resets on a new task', () => {
    const view = taskViewer('session');
    const data = report();
    receiveTask(view, data);
    const render = () => taskViewerView(view, 42, 5);
    const press = (key: string) => { taskViewerKey(view, { key }); return render(); };
    render();
    press('down');
    press('down');
    assert.equal(view.selected, 'agent:child:0');
    const before = view.scroll;
    press('e');
    assert.equal(view.sourceAgent, 'child');
    assert(view.rows.some(row => row.text.includes('live_store')));
    assert(!view.rows.some(row => row.text.includes('task_store')));
    press('end');
    receiveTask(view, { ...data, elapsed_seconds: 10 });
    assert(render().some(row => row.selected));
    press('escape');
    assert.equal(view.selected, 'agent:child:0');
    assert.equal(view.scroll, before);
    assert(!view.evidence);
    press('e');
    receiveTask(view, { ...data, prompt_id: 'next' });
    render();
    assert(!view.evidence && !view.sourceAgent);
    assert.equal(view.selected, 'status:0');
    press('e');
    assert(view.rows.some(row => row.text.includes('task_store')));
    assert.equal(taskViewerKey(view, { key: 'q' }), 'close');
});

test('narrow rows distinguish long names, preserve the status column and leave full IDs on the source page', () => {
    const session = 'session-' + '畫'.repeat(120);
    const view = taskViewer(session, null, 'zh-CN');
    const value = report();
    const agents = value.agents.map((agent, index) => ({ ...agent,
        id: 'long-id-' + '👩🏽‍💻'.repeat(30) + index, parent_id: null, name: index === 2 ? null : '同名'.repeat(30), status: 'failed' }));
    receiveTask(view, { ...value, session_id: session, agents, prompt_id: 'T'.repeat(120) + '-end' });
    for (const width of [28, 32, 64, 80]) {
        const header = taskIdentitySummary(view, width);
        assert(displayWidth(header) <= width);
        assert(header.includes('跟随') && header.includes('…') && header.endsWith(width <= 28 ? '-end' : '畫'));
        const visible = taskViewerView(view, width, 20).filter(row => row.agent);
        assert.equal(visible.length, 3);
        assert.equal(new Set(visible.map(row => row.text)).size, 3);
        assert(visible.every(row => row.text.endsWith('失败') && displayWidth(row.text) <= width));
    }
    taskViewerKey(view, { key: 'end' });
    taskViewerKey(view, { key: 'e' });
    const detail = taskViewerRows(view, 32);
    assert(detail.filter(row => row.key.startsWith('sources-agent-id:')).map(row => row.text).join('').includes(agents[2]!.id));
});
for (const language of LANGUAGES)
    test(`task viewer bounds large lists and preserves complete graphemes in ${language}`, () => {
        const view = taskViewer('session', null, language), value = report();
        value.agents = Array.from({ length: 256 }, (_, index) => ({ id: 'agent-' + index, parent_id: null, name: '代理👩‍💻é'.repeat(20), status: 'running', evidence: [] }));
        receiveTask(view, value);
        for (const width of [1, 16, 32, 80, 200])
            for (const height of [6, 12, 40]) {
                const rows = taskViewerView(view, width, height);
                assert(rows.length <= height);
                assert(rows.every(row => displayWidth(row.text) <= width));
                assert(!rows.some(row => /task\.viewer\./u.test(row.text)));
            }
        taskViewerKey(view, { key: 'end' });
        const rows = taskViewerView(view, 80, 12);
        assert(rows.some(row => row.selected));
        assert.equal(value.agents.length, 256);
        assert.notEqual(t('task.viewer.help', language), 'task.viewer.help');
    });
