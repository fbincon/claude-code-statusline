import test from 'node:test';
import assert from 'node:assert/strict';
import { repoRoot } from '../../migration/ts-03/common.js';
import { saveReadbackScenarios } from '../editor-usability/save-readback.js';
import { parseInstalledJourneys, readInstalledJourneys, selectInstalledJourneys, verifyJourneyCheckpoints } from '../editor-usability/installed-journeys.js';

function fixture() {
    return {
        schema_version: 1,
        kind: 'installed-journeys',
        host_minimum: '2.1.289',
        suites: {
            tasks: {
                actions: ['tasks', 'additional-task'],
                editors: ['native', 'external'],
                languages: ['en', 'zh-CN'],
                platforms: { 'linux-x64': 'all', 'win32-x64': ['native-en-tasks'] },
                native_entry: '/statusline-task',
                evidence: 'task-details',
                checkpoints: ['task-read'],
            },
        },
        defaults: {
            'linux-x64': [{ suite: 'tasks', case: 'native-en-tasks' }],
            'win32-x64': [{ suite: 'tasks', case: 'native-en-tasks' }],
        },
    };
}

test('installed journeys derive the exact suite and platform sets from the product registry', () => {
    const registry = parseInstalledJourneys(fixture());
    const linux = selectInstalledJourneys(registry, 'linux-x64', 'tasks');
    assert.equal(linux.length, 8);
    assert(linux.some(row => row.name === 'external-zh-CN-additional-task'));
    const windows = selectInstalledJourneys(registry, 'win32-x64', 'tasks');
    assert.deepEqual(windows.map(row => row.name), ['native-en-tasks']);
    assert.throws(() => selectInstalledJourneys(registry, 'win32-x64', 'tasks', 'external-en-tasks'), /win32-x64/u);
});

test('installed journey declarations refuse unsupported versions and an unavailable default', () => {
    assert.throws(() => parseInstalledJourneys({ ...fixture(), schema_version: 2 }), /schema/u);
    const document = fixture();
    document.defaults['win32-x64'][0]!.case = 'external-en-tasks';
    assert.throws(() => parseInstalledJourneys(document), /default/u);
});

test('the installed registry selects every save readback implementation variant', () => {
    const registry = readInstalledJourneys(repoRoot);
    const rows = selectInstalledJourneys(registry, 'linux-x64', 'save-readback');
    assert.deepEqual([...new Set(rows.map(row => row.action))], saveReadbackScenarios.map(scenario => 'save-readback-' + scenario));
});

test('installed checkpoints allow added events and reject omitted or reordered evidence', () => {
    const registry = parseInstalledJourneys(fixture());
    const [journey] = selectInstalledJourneys(registry, 'win32-x64', 'tasks');
    const ids = ['host-ready', 'journey-ready', 'extra-event', 'task-read', 'journey-finished', 'host-pane-closed', 'host-exited'];
    const rows = (names: string[]) => names.map((id, elapsed_ms) => ({ id, elapsed_ms }));
    verifyJourneyCheckpoints(rows(ids), journey!, true);
    for (const wrong of [ids.slice(0, -1), [...ids, 'extra-event'], [ids[1]!, ids[0]!, ...ids.slice(2)]])
        assert.throws(() => verifyJourneyCheckpoints(rows(wrong), journey!, true), /checkpoint/u);
});
