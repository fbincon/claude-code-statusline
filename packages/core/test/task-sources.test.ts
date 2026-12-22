import test from 'node:test';
import assert from 'node:assert/strict';
import type { TaskAgentDetail, TaskDetails, TaskEvidence } from '../src/contracts/ui.js';
import { agentStatusIsStale, taskSourceName, taskSourceRows, taskStatusText } from '../src/editor/task-sources.js';
import { taskViewer } from '../src/editor/task-viewer.js';
import { LANGUAGES, t, text } from '../src/i18n/messages.js';
import { displayWidth } from '../src/unicode/index.js';

const captured = '2026-12-22T14:36:01.000Z';
const observed = '2026-12-22T14:31:45.200Z';
const agentId = 'agent-complete-id-0123456789';
const parentId = 'parent-complete-id-0123456789';
const session = 'session-complete-id-0123456789';
const alias = 'a-task-alias-0123456789';
const prompt = 'canonical-task-id-0123456789';

function source(source: string, scope = 'task', freshness: TaskEvidence['freshness'] = 'current'): TaskEvidence {
    return { source, scope, status: 'observed', observed_at: observed, freshness };
}

function report(): TaskDetails {
    return {
        version: 1, session_id: session, prompt_id: prompt, captured_at: captured, status: 'completed', phase: 'main',
        elapsed_seconds: 0, active_seconds: null, progress: null,
        agents: [
            { id: parentId, parent_id: null, name: 'Parent Agent', status: 'completed', evidence: [source('other-agent-source', 'subagent:' + parentId)] },
            { id: agentId, parent_id: parentId, name: '修订助手👩‍💻e\u0301', status: 'running', evidence: [source('native.agent.list', 'subagent:' + agentId, 'stale')] },
        ],
        evidence: [source('task_store'), source('live_store', 'session'), source('native.checklist', 'task', 'stale'), {
            ...source('extension.record', 'new_scope'), status: 'unrecognized_status',
        }],
        limitations: ['independent_snapshots', 'unrecognized_limit'],
    };
}

test('source labels localize known values and preserve unknown codes in explanatory text', () => {
    const language = 'zh-CN';
    assert.equal(taskStatusText('running', language), t('task.value.running', language));
    assert.equal(taskStatusText(null, language), t('task.unknown', language));
    assert.equal(taskSourceName('live_store', language), t('task.sources.name.live_store', language));
    assert(!taskStatusText('\x1b[31munknown_state', language).includes('\x1b'));
    for (const [code, label] of [
        ['unrecognized_status', taskStatusText('unrecognized_status', language)],
        ['extension.record', taskSourceName('extension.record', language)],
    ] as const) {
        assert(label.includes(code));
        assert.notEqual(label, code);
        assert(!label.startsWith('task.sources.'));
    }
});

test('task sources expose the complete report and distinguish failed reads from retained evidence', () => {
    const view = taskViewer(session, alias, 'zh-CN');
    view.evidence = true;
    view.report = report();
    view.error = text('task.viewer.read_failed');
    view.failedSources = [
        { ...source('task_store'), observed_at: null, status: 'source_unavailable', freshness: 'unknown' },
        { ...source('live_store', 'session'), observed_at: null, status: 'preferences_unavailable', freshness: 'unknown' },
    ];
    const snapshot = JSON.stringify(view.report);
    const rows = taskSourceRows(view, 220);
    const failed = rows.findIndex(row => row.key === 'sources-failed:0');
    const retained = rows.findIndex(row => row.key === 'sources-retained:0');
    assert.equal(rows[0]?.text, t('task.sources.title', 'zh-CN'));
    assert(rows[0]?.heading);
    assert(failed > 0 && retained > failed);

    const newest = rows.slice(failed, retained).map(row => row.text).join('\n');
    const previous = rows.slice(retained).map(row => row.text).join('\n');
    assert(newest.includes('source_unavailable') && newest.includes('preferences_unavailable'));
    assert(!newest.includes(observed) && !newest.includes(captured));
    assert(previous.includes(observed) && previous.includes(captured));
    assert(previous.includes('native.checklist') && previous.includes('extension.record'));
    assert(previous.includes('unrecognized_status') && previous.includes('unrecognized_limit'));
    assert(!previous.includes('source_unavailable') && !previous.includes(agentId));
    assert(!previous.includes('task.sources.'));
    const identity = rows.slice(0, failed).map(row => row.text).join('\n');
    for (const id of [session, alias, prompt]) assert(identity.includes(id));
    assert(rows.some(row => row.key === 'captured:0' && row.text.includes(captured)));
    assert.equal(JSON.stringify(view.report), snapshot);
});

test('agent sources keep full identity and show only the selected agent evidence', () => {
    const view = taskViewer(session, null, 'zh-CN');
    view.evidence = true;
    view.sourceAgent = agentId;
    view.report = report();
    const rows = taskSourceRows(view, 220);
    assert.equal(rows[0]?.text, t('task.sources.agent_title', 'zh-CN'));
    const output = rows.map(row => row.text).join('\n');
    for (const value of ['修订助手👩‍💻e\u0301', agentId, 'Parent Agent', parentId, 'running', 'native.agent.list', 'subagent:' + agentId, observed])
        assert(output.includes(value), value);
    assert(!output.includes('other-agent-source') && !output.includes('native.checklist'));
    assert(rows.every(row => !row.agent));

    view.report = { ...view.report, agents: [] };
    assert(taskSourceRows(view, 220).some(row => row.text === t('task.sources.agent_missing', 'zh-CN')));
});

test('source rows keep stable keys across readings and wrap complete graphemes without terminal controls', () => {
    const view = taskViewer(session, null, 'zh-CN');
    view.evidence = true;
    view.report = report();
    const first = taskSourceRows(view, 70);
    view.report = { ...view.report, captured_at: '2026-12-22T14:38:00.000Z', evidence: view.report.evidence.map(entry => ({ ...entry })) };
    assert.deepEqual(taskSourceRows(view, 70).map(row => row.key), first.map(row => row.key));

    view.sourceAgent = agentId;
    const agent = view.report.agents.find(entry => entry.id === agentId)!;
    agent.name = '\x1b[31m修订助手👩‍💻e\u0301\x1b[0m\n';
    agent.evidence = [...agent.evidence, ...agent.evidence];
    for (const width of [2, 12, 28, 80]) {
        const rows = taskSourceRows(view, width);
        assert.equal(new Set(rows.map(row => row.key)).size, rows.length);
        assert(rows.every(row => /:\d+$/u.test(row.key) && displayWidth(row.text) <= width && !/[\p{Cc}\p{Cs}]/u.test(row.text)));
        assert(rows.some(row => row.text.includes('👩‍💻')));
        assert(rows.some(row => row.text.includes('e\u0301')));
        assert(!rows.some(row => row.text.includes('[31m')));
    }
});

test('agent age follows the status observation and ignores terminal, name, and unrelated records', () => {
    const snapshot = (name: string, freshness: TaskEvidence['freshness'], id = agentId) => source(name, 'subagent:' + id, freshness);
    const live = (freshness: TaskEvidence['freshness']) => snapshot('live_store', freshness);
    const list = (freshness: TaskEvidence['freshness']) => snapshot('native.agent.list', freshness);
    const name = (freshness: TaskEvidence['freshness']) => snapshot('supplied_agent_snapshot', freshness);
    const stale = (status: string | null, ...evidence: TaskEvidence[]) => agentStatusIsStale({ id: agentId, parent_id: null, name: null, status, evidence });

    for (const state of ['running', 'queued', 'pending', 'waiting']) assert(stale(state, live('stale'), name('current')));
    for (const state of ['completed', 'failed', 'interrupted', 'killed', null]) assert(!stale(state, live('stale')));
    assert(!stale('running', live('stale'), list('current')));
    assert(stale('running', live('current'), name('current'), list('stale')));
    assert(!stale('running', live('current'), name('stale')));
    assert(!stale('running', name('stale'), source('live_store', 'session', 'stale'), snapshot('native.agent.list', 'stale', parentId)));
    assert(!stale('running', live('unknown')));
});

test('source labels wrap before short codes, scopes and ISO timestamps even without separating spaces', () => {
    for (const language of LANGUAGES) {
        const view = taskViewer(session, alias, language);
        view.evidence = true;
        view.sourceAgent = 'worker';
        view.report = { ...report(), agents: [{
            id: 'worker', parent_id: null, name: 'Worker', status: 'running',
            evidence: [source('live_store', 'subagent:worker')],
        }] };
        for (const width of [26, 30, 62]) {
            const rows = taskSourceRows(view, width);
            assert(rows.every(row => displayWidth(row.text) <= width));
            for (const token of ['live_store', 'subagent:worker', captured, observed])
                assert(rows.some(row => row.text.includes(token)), language + ' at ' + width + ' split ' + token);
        }
    }
});
