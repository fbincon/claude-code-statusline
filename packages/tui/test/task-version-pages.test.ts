import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import type { ReadStream, WriteStream } from 'node:tty';
import { LANGUAGES, t } from '@fbincon/statusline-core/i18n/messages';
import type { PackageReviewJob, PackageReviewRequest, PackageStatus, SourceContext, SourceJob, TaskDetails } from '@fbincon/statusline-core/contracts/ui';
import { packageManager } from '@fbincon/statusline-core/editor/package-manager';
import { packageView } from '@fbincon/statusline-core/editor/package-view';
import { openSources } from '@fbincon/statusline-core/editor/source-manager';
import { textInput } from '@fbincon/statusline-core/editor/text-input';
import { frame } from '../src/drawing.js';
import { dimensions } from '../src/layout.js';
import { fixture, plain } from './fixtures.js';
import { Session, type Backend } from '../src/session.js';
import { runTaskViewer, taskFrame } from '../src/task-viewer.js';
import { receiveTask, taskViewer, taskViewerKey } from '@fbincon/statusline-core/editor/task-viewer';
import { taskRefresh } from '../src/report-refresh.js';

const report: TaskDetails = {
    version: 1, session_id: 'session', prompt_id: 'prompt', captured_at: '2026-11-27T00:00:00Z',
    status: 'running', phase: 'main', elapsed_seconds: 1, active_seconds: null, progress: null,
    agents: Array.from({ length: 50 }, (_, index) => ({
        id: 'agent-' + index, name: null, parent_id: null, status: 'running', evidence: [],
    })), evidence: [], limitations: [],
};
const reviewing: PackageReviewJob = {
    version: 1, id: 'review-example', owner: 'owner', state: 'running', started_at: report.captured_at,
    finished_at: null, review: null, error: null, request: {
        action: 'check', prefix: '/prefix', expected_revision: 'revision', target: null, channel: null,
        backup_id: null, expected_integrity: null,
    },
};

test('a four-row standalone viewer displays field errors while keeping the editable row', () => {
    const view = taskViewer();
    taskViewerKey(view, { key: 'enter' });
    const frame = taskFrame(view, 100, 4);
    const line = (index: number) => frame.rows[index]!.map(span => span.text).join('');
    assert(line(0).includes(t('task.viewer.invalid_id')));
    assert(frame.rows[0]!.every(span => span.foreground === null && span.background === null));
    assert(line(1).includes(t('task.viewer.session_required')));
    assert(line(2).includes('Enter'));
    assert(line(3).includes('Tab'));
});

test('task outcomes, failure counts and source selections retain terminal contrast in both viewers', () => {
    const state = fixture('zh-CN');
    const view = state.editor.taskViewer = taskViewer('session', null, 'zh-CN');
    receiveTask(view, { ...report, agents: [{ ...report.agents[0]!, status: 'failed' }] });
    for (const sources of [false, true]) {
        if (sources) taskViewerKey(view, { key: 'e' });
        for (const screen of [frame(state, 64, 18), taskFrame(view, 64, 18)]) {
            const row = screen.rows.find(spans => spans.some(span => span.text.includes('› ')))!;
            const selected = row.filter(span => span.reverse);
            assert.equal(selected.map(span => span.text).join(''), row.map(span => span.text).join('').trim());
            assert(selected.every(span => span.foreground === null && span.background === null));
            assert(selected.some(span => span.bold && span.text.includes(sources ? '来源与时间' : '运行中')));
            if (sources) assert.ok(row.at(-1)!.reverse === false && /^ +$/u.test(row.at(-1)!.text));
            if (!sources) assert(screen.rows.flat().some(span =>
                span.text.includes('1 个失败') && span.bold && !span.reverse && span.foreground === null && span.background === null));
        }
    }
});

for (const language of LANGUAGES)
    test(`task viewer and version page retain unsaved editor state in ${language}`, async () => {
        const state = fixture(language);
        state.editor.draft.display.use_colors = false;
        state.editor.page = 'settings';
        state.editor.setting = 'task-details';
        const before = JSON.stringify({ draft: state.editor.draft, baseline: state.editor.baseline });
        state.key({ key: 'return' }, 120, 40);
        assert(state.editor.taskViewer);
        for (const size of [[64, 18], [120, 40], [220, 80]])
            assert(plain(state, ...size as [
                number,
                number
            ]).every(line => !line.includes('task.viewer.')));
        state.key({ key: 'escape' }, 120, 40);
        assert.equal(state.editor.taskViewer, null);
        assert.equal(JSON.stringify({ draft: state.editor.draft, baseline: state.editor.baseline }), before);
        state.editor.packages = packageManager();
        packageView(state.editor.packages, language, 80, 10);
        const session = new Session(state, { request() { throw new Error('No backend call is needed to close an unopened page'); } });
        assert.equal(await session.key({ key: 'q' }, 120, 40), null);
        assert.equal(state.editor.packages, null);
        assert.equal(JSON.stringify({ draft: state.editor.draft, baseline: state.editor.baseline }), before);
        const view = taskViewer('session', null, language);
        const frame = taskFrame(view, 32, 8);
        assert.equal(frame.rows.length, 8);
        assert(frame.rows[6]!.some(span => span.bold && span.text === 'R'));
        const standalone = taskFrame(view, 160, 20).rows.flat().map(span => span.text).join('');
        assert(standalone.includes(t('ui.refresh.auto', language)));
        assert(!standalone.includes(t('task.readonly', language)));
    });

test('embedded reports use the preview space and retain the settings selection and page', () => {
    const state = fixture(), e = state.editor;
    e.page = 'settings';
    e.setting = 'task-details';
    const original = plain(state, 64, 18);
    const view = e.taskViewer = taskViewer('session');
    receiveTask(view, report);
    for (const [width, height] of [[64, 18], [80, 24], [120, 40]] as const) {
        const layout = dimensions(width, height);
        const screen = plain(state, width, height);
        assert.equal(layout.report.y, 2);
        assert.equal(layout.report.innerHeight, layout.content.innerHeight + layout.preview.height + 2);
        assert.equal(layout.report.y + layout.report.height, layout.actionsY);
        assert(!screen.some(line => line.includes(t('preview.subject.draft', 'en'))));
        assert(!screen.some(line => line.includes('👩🏽‍💻')));
        assert(view.capacity > 0 && view.capacity <= layout.report.innerHeight - 1);
        assert.equal(e.setting, 'task-details');
    }

    plain(state, 80, 24);
    state.key({ key: 'home' }, 80, 24);
    state.key({ key: 'pagedown' }, 80, 24);
    const resizedCapacity = view.capacity, resizedSelection = view.selected;
    plain(state, 64, 18);
    assert.notEqual(view.capacity, resizedCapacity);
    // Read navigation can arrive for the new size before the first resized frame.
    state.key({ key: 'home' }, 80, 24);
    state.key({ key: 'pagedown' }, 80, 24);
    assert.equal(view.capacity, resizedCapacity);
    assert.equal(view.selected, resizedSelection);
    state.key({ key: 'escape' }, 32, 8);
    assert.deepEqual(plain(state, 64, 18), original);

    const packages = e.packages = packageManager();
    packages.job = reviewing;
    packages.selected = 'job';
    const screen = plain(state, 80, 24);
    assert.equal(packages.capacity, dimensions(80, 24).report.innerHeight - 1);
    assert.equal(packages.selected, 'job');
    assert(!screen.some(line => line.includes('👩🏽‍💻')));
    state.key({ key: 'pagedown' }, 64, 18);
    assert.equal(packages.capacity, dimensions(64, 18).report.innerHeight - 1);
    assert.equal(e.setting, 'task-details');
});

test('narrow task entry explains the required session ID and the actual read key', () => {
    for (const language of ['en', 'zh-CN'] as const) {
        const state = fixture(language);
        state.editor.page = 'settings';
        state.editor.setting = 'task-details';
        assert.equal(state.key({ key: 'return' }, 64, 18), null);
        const screen = plain(state, 64, 18);
        assert(screen.some(row => row.includes('session_id')));
        assert(screen.at(-2)!.includes('Enter ' + t('task.controls.read_report', language)));
        assert(screen.at(-1)!.includes('Tab ' + t('task.viewer.switch_id', language)));
        state.key({ key: 'escape' }, 64, 18);
        assert.equal(state.editor.taskViewer, null);
        assert.equal(state.editor.page, 'settings');
        assert.equal(state.editor.setting, 'task-details');
    }
});

test('reopening task details prefills only explicitly submitted IDs and waits for confirmation', () => {
    const state = fixture(), e = state.editor;
    e.page = 'settings';
    e.setting = 'task-details';
    e.draft.display.use_colors = false;
    const before = JSON.stringify({ draft: e.draft, baseline: e.baseline });
    const open = () => {
        state.key({ key: 'return' }, 64, 18);
        const view = e.taskViewer;
        assert(view);
        return view;
    };
    const first = open();
    state.key({ key: 'session-a', paste: true }, 64, 18);
    state.key({ key: 'tab' }, 64, 18);
    state.key({ key: 'task-b', paste: true }, 64, 18);
    assert.equal(state.key({ key: 'return' }, 64, 18), 'tasks');
    assert.deepEqual([first.session, first.prompt], ['session-a', 'task-b']);
    state.key({ key: 'q' }, 64, 18);
    assert.equal(e.taskViewer, null);

    const reopened = open();
    assert.deepEqual([reopened.sessionInput.value, reopened.promptInput.value], ['session-a', 'task-b']);
    assert.equal(reopened.session, '');
    assert.equal(reopened.input, 'session');
    assert.equal(taskRefresh(reopened, {
        request() { throw new Error('Unconfirmed IDs must never be read'); },
    }), null);
    state.key({ key: 'u', ctrl: true }, 64, 18);
    state.key({ key: 'cancelled-id', paste: true }, 64, 18);
    state.key({ key: 'escape' }, 64, 18);
    assert.equal(e.taskViewer, null);

    const afterCancel = open();
    assert.deepEqual([afterCancel.sessionInput.value, afterCancel.promptInput.value], ['session-a', 'task-b']);
    assert.equal(state.key({ key: 'return' }, 64, 18), 'tasks');
    assert.deepEqual([afterCancel.session, afterCancel.prompt], ['session-a', 'task-b']);
    assert.equal(JSON.stringify({ draft: e.draft, baseline: e.baseline }), before);
});

test('a remapped pause is local to a progress page, survives a read and appears in the visible controls', () => {
    for (const language of LANGUAGES) {
        const state = fixture(language), e = state.editor;
        e.shortcuts.snapshot.bindings = { 'pause-progress': 'M' };
        const view = e.taskViewer = taskViewer('session', null, language);
        receiveTask(view, report);
        const screen = () => plain(state, 64, 18).join('\n');
        assert(screen().includes('M ' + t('ui.refresh.pause', language)), language);
        state.key({ key: 'u' }, 64, 18);
        assert(!view.paused);
        state.key({ key: 'm' }, 64, 18);
        assert(screen().includes('M ' + t('ui.refresh.resume', language)));
        assert(screen().includes(t('ui.refresh.paused', language)));
        assert.equal(state.key({ key: 'r' }, 64, 18), 'tasks');
        assert(view.paused);
        const independent = taskFrame(view, 80, 24).rows[22]!.map(span => span.text).join('');
        assert(independent.includes('U ' + t('ui.refresh.resume', language)));
        state.key({ key: 'q' }, 64, 18);
        const pkg = e.packages = packageManager();
        pkg.job = reviewing;
        assert(!pkg.paused);
        state.key({ key: 'm' }, 64, 18);
        assert(pkg.paused);
        assert(screen().includes('M ' + t('ui.refresh.resume', language)), language);
        assert(screen().includes(t('ui.refresh.paused', language)), language);
    }
});

test('report controls follow embedded remaps, input and confirmation; standalone uses its own defaults', () => {
    const state = fixture(), e = state.editor;
    e.shortcuts.snapshot.bindings = {
        'reload-tasks': 'X', 'close-tasks': 'Z', 'refresh-package': 'V', 'close-packages': 'Q',
        'reload-packages': 'J', 'cancel-package-review': 'B',
    };
    const view = e.taskViewer = taskViewer('session', null, 'zh-CN');
    receiveTask(view, report);
    const taskScreen = plain(state, 120, 40);
    assert(taskScreen.at(-2)!.includes('X ' + t('ui.refresh.read_now', 'zh-CN')));
    assert(taskScreen.at(-2)!.includes('Z/Esc'));
    state.key({ key: '/' }, 120, 40);
    assert.equal(view.input, 'search');
    const editing = plain(state, 120, 40).join('\n');
    assert(!editing.includes(t('ui.refresh.auto', 'zh-CN')));
    assert(!editing.includes(t('ui.refresh.read_now', 'zh-CN')));
    assert(editing.includes(t('ui.hints.move_cursor', 'zh-CN')));
    state.key({ key: 'escape' }, 120, 40);
    const separate = taskFrame(view, 80, 16).rows[14]!.map(span => span.text).join('');
    assert(separate.includes('R ' + t('ui.refresh.read_now', 'zh-CN')));

    e.taskViewer = null;
    const pkg = e.packages = packageManager();
    pkg.job = reviewing;
    const packageScreen = plain(state, 120, 40);
    assert(packageScreen.at(-2)!.includes('V ' + t('ui.refresh.read_now', 'en')));
    assert(packageScreen.at(-1)!.includes('J ' + t('ui.hints.reload', 'en')));
    assert(packageScreen.at(-1)!.includes('B ' + t('ui.hints.cancel', 'en')));
    assert(packageScreen.some(line => line.includes(t('ui.refresh.auto', 'en'))));
    assert(!packageScreen.some(line => line.includes('checks progress') || line.includes('R progress')));
    assert(packageView(pkg, 'en', 180, 100).some(row => row.text.includes('R checks progress')));
    pkg.mode = 'execute-confirm';
    assert(!plain(state, 120, 40).some(line => line.includes(t('ui.refresh.auto', 'en'))));
    pkg.mode = 'status';
    pkg.editing = 'target';
    pkg.input = textInput('draft-target');
    const packageInput = plain(state, 120, 40);
    assert(!packageInput.at(-2)!.includes(t('ui.refresh.read_now', 'en')));
    assert(packageInput.at(-1)!.includes(t('ui.hints.move_cursor', 'en')));
});

test('the narrow task page keeps primary shortcuts visible and Tab exposes secondary shortcuts without moving selection', () => {
    for (const language of ['en', 'zh-CN', 'de'] as const) {
        const state = fixture(language), e = state.editor;
        e.shortcuts.snapshot.bindings = {
            'reload-tasks': 'X', 'task-search': 'W', 'task-filter': 'G', 'task-evidence': 'B', 'task-identity': 'V',
        };
        const view = e.taskViewer = taskViewer('session', null, language);
        receiveTask(view, report);
        const hints = () => frame(state, 64, 18).rows.slice(-2).flat().filter(span => span.bold).map(span => span.text);
        const defaultKeys = hints();
        for (const key of ['X', 'B', 'W', 'G', 'Tab']) assert(defaultKeys.includes(key), language + ' omitted ' + key);
        const selected = view.selected;
        state.key({ key: 'tab' }, 64, 18);
        const moreKeys = hints();
        assert(moreKeys.includes('V'));
        assert(moreKeys.includes('Tab'));
        assert(!moreKeys.includes('W'));
        assert.equal(view.selected, selected);
        state.key({ key: 'tab' }, 64, 18);
        assert.deepEqual(hints(), defaultKeys);
        assert.equal(view.selected, selected);
        state.key({ key: 'w' }, 64, 18);
        assert.equal(view.input, 'search');
        state.key({ key: 'escape' }, 64, 18);
        assert.equal(e.taskViewer, view);
        state.key({ key: 'b' }, 64, 18);
        assert(view.evidence);
        assert(hints().includes('B/Esc'));
        state.key({ key: 'escape' }, 64, 18);
        assert(!view.evidence);
        assert.equal(view.selected, selected);
    }
});

test('embedded and standalone task identity inputs style the same grapheme without shifting the suffix', () => {
    const state = fixture('de');
    const view = state.editor.taskViewer = taskViewer('', null, 'de');
    const value = 'ab 中👩🏽‍💻z';
    state.key({ key: value, paste: true });
    state.key({ key: 'left' });
    state.key({ key: 'left' });
    for (const rendered of [frame(state, 64, 18), taskFrame(view, 32, 8)]) {
        const row = rendered.rows.find(row => row.some(span => span.reverse && span.text === '👩🏽‍💻'));
        assert.ok(row);
        assert.deepEqual(row.filter(span => span.reverse).map(span => span.text), ['👩🏽‍💻']);
        if (rendered.columns >= 40) assert(row.map(span => span.text).join('').includes('👩🏽‍💻z'));
    }
    state.key({ key: 'return' });
    assert.equal(view.session, value);
});

test('task input overflow stays beside the field and cannot label a healthy report as retained', () => {
    const state = fixture('zh-CN'), view = state.editor.taskViewer = taskViewer('session', null, 'zh-CN');
    receiveTask(view, report);
    const readTime = t('task.overview.retained', view.language, { time: report.captured_at });
    state.key({ key: '/' }, 64, 18);
    state.key({ key: 'input-overflow', overflow: true }, 64, 18);
    const editing = frame(state, 64, 18);
    const notice = t('input.overflow', view.language);
    assert(editing.rows.flat().some(span => span.text.includes(notice) && span.bold));
    assert.equal(view.error, null);
    assert.equal(state.message, '');
    state.key({ key: 'escape' }, 64, 18);
    assert.equal(view.inputError, null);
    const screen = plain(state, 64, 18).join('\n');
    assert(!screen.includes(notice));
    assert(!screen.includes(readTime));
    assert.equal(view.report, report);
});

test('external version navigation shows the current controls and returns to the original row after resize', async () => {
    const state = fixture('zh-CN'), editor = state.editor;
    editor.page = 'settings';
    editor.setting = 'package-management';
    editor.shortcuts.snapshot.bindings = { 'close-packages': 'Z' };
    const originalDraft = JSON.stringify(editor.draft);
    const local: PackageStatus = {
        version: 1, backend_version: 'test', captured_at: report.captured_at, revision: 'a'.repeat(64),
        prefix: '/prefix', entry: '/prefix/path with spaces/中文/cli.js', config_dir: '/config',
        current: '3.17.0', previous: '3.16.5', channel: 'latest', node_version: '24.21.0', host: '2.1.332',
        compatible: true, reasons: [], pending: null, history: [], offset: 0, total: 0,
    };
    const calls: string[] = [];
    const sample = state.preview;
    const session = new Session(state, { request(operation) {
        calls.push(operation);
        if (operation === 'preview') return sample;
        assert.equal(operation, 'package_status');
        return local;
    } } as Backend);
    await session.key({ key: 'return' }, 64, 18);
    const view = editor.packages!;
    assert(view);
    const overview = plain(state, 64, 18).join('\n');
    assert(overview.includes('3.17.0') && overview.includes('Enter 编辑') && overview.includes('Enter 选择'));
    assert(overview.includes('─ ' + t('package.ui.version_options', 'zh-CN') + ' ─'));
    const wide = plain(state, 120, 30);
    for (const group of ['version_options', 'version_actions', 'installation_actions'])
        assert(wide.some(row => row.includes('─ ' + t('package.ui.' + group, 'zh-CN') + ' ─')));
    assert(!overview.includes(local.entry!));
    await session.key({ key: 'down' }, 64, 18);
    assert.equal(view.selected, 'channel');
    await session.key({ key: 'return' }, 64, 18);
    assert.equal(view.mode, 'channel');
    const choosing = plain(state, 64, 18);
    assert(choosing.some(line => line.includes('latest')) && choosing.some(line => line.includes('beta')));
    assert(choosing.at(-2)!.includes('Z/Esc ' + t('ui.hints.back', 'zh-CN')));
    await session.key({ key: 'end' }, 80, 26);
    await session.key({ key: 'return' }, 80, 26);
    assert.equal(view.channel, 'beta');
    assert.equal(view.selected, 'channel');
    await session.key({ key: 'return' }, 64, 18);
    await session.key({ key: 'home' }, 64, 18);
    await session.key({ key: 'escape' }, 64, 18);
    assert.equal(view.channel, 'beta');
    assert.equal(view.selected, 'channel');
    assert(plain(state, 64, 18).some(line => line.includes('› Enter 选择') && line.includes('beta')));
    await session.key({ key: 'z' }, 64, 18);
    assert.equal(editor.packages, null);
    assert.equal(editor.setting, 'package-management');
    assert.equal(JSON.stringify(editor.draft), originalDraft);
    assert.deepEqual(calls, ['package_status', 'preview']);
});

test('external terminal draws the software review identity while the start request is pending', { timeout: 5000 }, async () => {
    const state = fixture(), view = state.editor.packages = packageManager();
    const prefix = '/fixture/install';
    view.status = { version: 1, backend_version: 'test', captured_at: report.captured_at, revision: 'a'.repeat(64),
        prefix, entry: prefix + '/entry.js', config_dir: '/fixture/config', current: '3.17.0', previous: '3.16.0',
        channel: 'latest', node_version: '24.21.0', host: '2.1.334', compatible: true, reasons: [],
        pending: null, history: [], offset: 0, total: 0 };
    view.target = '3.18.0';
    view.selected = 'check';
    view.effect = null;
    const input = Object.assign(new PassThrough(), {
        isTTY: true, isRaw: false, setRawMode(raw: boolean) { this.isRaw = raw; return this; },
    });
    const output = Object.assign(new PassThrough(), { isTTY: true, columns: 64, rows: 18 });
    let screen = '';
    output.on('data', bytes => { screen += String(bytes).replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu, ''); });
    let submitted: PackageReviewRequest | undefined;
    let accept!: () => void, ready!: () => void;
    const acknowledged = new Promise<void>(resolve => { accept = resolve; });
    const started = new Promise<void>(resolve => { ready = resolve; });
    const backend = { async request(operation: string, payload: { request?: PackageReviewRequest }) {
        if (operation === 'package_review_cancel') return { ...reviewing, state: 'cancelled' };
        assert.equal(operation, 'package_review_start');
        submitted = payload.request;
        ready();
        await acknowledged;
        return { ...reviewing, request: submitted!, state: 'failed', error: 'registry' };
    } } as Backend;
    const run = new Session(state, backend).run({
        term: 'xterm', input: input as unknown as ReadStream, output: output as unknown as WriteStream,
    }, 0);
    try {
        await new Promise(resolve => setImmediate(resolve));
        input.write('\r');
        await started;
        assert.equal(submitted?.prefix, prefix);
        assert.equal(submitted?.target, '3.18.0');
        assert(screen.includes(t('package.ui.state_starting', 'en')));
        assert(screen.includes(t('package.ui.request_action.check', 'en')));
        assert(screen.includes(t('package.ui.target', 'en', { value: '3.18.0' })));
        assert(screen.includes(t('package.ui.request_prefix', 'en', { value: prefix })));
    } finally {
        accept();
        input.end();
        await run;
        output.destroy();
    }
});

test('external version review keeps the same-version replacement tied to the reviewed identity', async () => {
    const state = fixture('zh-CN'), editor = state.editor, view = editor.packages = packageManager();
    const configDir = '/selected-config', prefix = '/custom-npm-prefix';
    const version = '3.18.0', revision = 'a'.repeat(64);
    const local: PackageStatus = {
        version: 1, backend_version: version, captured_at: report.captured_at, revision, prefix, entry: '/verified-entry',
        config_dir: configDir, current: version, previous: '3.17.0', channel: 'latest', node_version: '24.21.0', host: '2.1.358',
        compatible: true, reasons: [], pending: null, history: [], offset: 0, total: 0,
        installation: {
            state: 'conflict', inventory_sha256: 'a'.repeat(64), node: '/node', bound_node: '/node', integrity: null, registry: null,
            locations: [{ source: 'npm-default', state: 'empty', prefix: '/empty-default', entry: null }],
            shared_bindings: [{ config_dir: '/other-config', node: '/node', entry: '/verified-entry', backend_version: version }],
            shared_bindings_verified: true, migration_needed: false,
        },
    };
    view.status = local;
    view.prefix = prefix;
    view.inferredPrefix = prefix;
    view.mode = 'review';
    view.selected = 'review-state';
    view.effect = null;
    const file = configDir + '/skills/statusline-config/SKILL.md';
    view.job = {
        ...reviewing, id: 'review-00000000-0000-4000-8000-000000000014', owner: view.owner, state: 'complete',
        request: { ...reviewing.request, prefix, target: version, action: 'update', expected_revision: revision, installation_details: true },
        review: {
            action: 'update', current: version, target: version, prefix, entry: local.entry, config_dir: configDir, channel: 'latest',
            registry: 'https://registry.npmjs.org/', integrity: null, node_engine: null, host: local.host, artifact_verified: true,
            compatible: true, reasons: [], configuration_conflicts: [], backup_id: null, files: [], installation: local.installation,
            target_build: { state: 'conflict', inventory_sha256: 'b'.repeat(64) }, unchanged: false, replace_build: true,
            changes: { files: [file], settings_fields: [], backups: ['/selected-config/recovery/snapshot'],
                restart_required: true, host_verified: false, plugins: [], collection: [] },
        },
    };
    const requests: string[] = [];
    const session = new Session(state, {
        request(operation: string, payload: unknown) {
            requests.push(operation);
            assert.equal(operation, 'package_status');
            assert.deepEqual(payload, { prefix: null, offset: 0, installation_details: true });
            return { ...local, revision: 'b'.repeat(64) };
        },
    } as Backend);
    const draw = () => plain(state, 120, 30).join('\n');
    assert(draw().includes(t('package.ui.replace_build', 'zh-CN')));
    assert(draw().includes(file));
    assert(draw().includes('/other-config'));
    view.selected = 'execute';
    draw();
    await session.key({ key: 'return' }, 64, 18);
    assert.equal(view.mode, 'execute-confirm');
    assert.equal(view.selected, 'confirm-cancel');
    assert.deepEqual(requests, []);
    await session.key({ key: 'return' }, 64, 18);
    assert.equal(view.mode, 'review');
    await session.key({ key: 'l' }, 64, 18);
    assert.equal(view.reviewInvalidated, true);
    assert.equal(view.job?.state, 'failed');
    draw();
    assert(!view.rows.some(row => row.key === 'execute'));
    assert.deepEqual(requests, ['package_status']);
});

test('standalone paging uses the current terminal size for every key in a decoded chunk', async () => {
    const view = taskViewer('session');
    receiveTask(view, report);
    const resized = taskViewer('session');
    receiveTask(resized, report);
    taskFrame(resized, 80, 24);
    taskViewerKey(resized, { key: 'home' });
    taskFrame(resized, 80, 24);
    taskViewerKey(resized, { key: 'pagedown' });
    const input = Object.assign(new PassThrough(), {
        isTTY: true, isRaw: false, setRawMode(raw: boolean) { this.isRaw = raw; return this; },
    });
    const output = Object.assign(new PassThrough(), { isTTY: true, columns: 80, rows: 12 });
    output.resume();
    const backend = { request(operation: string) {
        if (operation === 'read_ui_preferences') return { ui_language: 'en', warning: null };
        if (operation === 'task_details') return report;
        throw new Error('Unexpected report operation ' + operation);
    } } as Backend;
    const run = runTaskViewer(view, backend, {
        term: 'xterm', input: input as unknown as ReadStream, output: output as unknown as WriteStream,
    });
    try {
        await new Promise(resolve => setImmediate(resolve));
        const initialCapacity = view.capacity;
        output.rows = 24;
        // The new dimensions are already visible before SIGWINCH or another draw.
        input.write('\x1b[H\x1b[6~q');
        assert.equal(await run, 0);
        assert(initialCapacity < resized.capacity);
        assert.equal(view.capacity, resized.capacity);
        assert.equal(view.selected, resized.selected);
    } finally {
        input.end();
        output.destroy();
    }
});

test('observed source jobs show progress, provisional timeouts and manual reads in place', () => {
    const state = fixture(), e = state.editor;
    openSources(e);
    const m = e.sources!, context: SourceContext = { project: null, branch: null, head: null, session: null, agent: null };
    const source = { id: 'build', revision: 'version', name: 'Build', kind: 'command' as const, scope: context,
        enabled: true, ttl_seconds: 60, settings: {} };
    m.library = { version: 4, revision: 'registry', sources: [source], bindings: [], automatic: [] };
    m.page = 'diagnose';
    m.selected = source.id;
    m.observation = { id: source.id, revision: source.revision, context };
    const job: SourceJob = { version: 4, id: 'job-1', source_id: source.id, source_revision: source.revision,
        owner: 'viewer', trigger: 'manual', identity: 'identity', consumers: [], context,
        started_at: report.captured_at, deadline_at: report.captured_at, state: 'running', reason: 'running' };
    m.jobs = [job];
    e.shortcuts.snapshot.bindings = { 'reload-sources': 'X' };
    const current = plain(state, 120, 40);
    assert(current.some(line => line.includes(t('sources.refresh_progress', 'en'))));
    assert(current.some(line => line.includes(source.name)));
    assert(current.at(-1)!.includes('X ' + t('ui.refresh.read_now', 'en')));
    m.page = 'actions';
    assert(plain(state, 120, 40).some(line => line.includes(t('sources.status', 'en'))));
    assert(!plain(state, 120, 40).some(line => line.includes(t('sources.refresh', 'en'))));
    m.page = 'diagnose';
    job.state = 'failed';
    job.reason = 'timeout';
    assert(plain(state, 120, 40).some(line => line.includes(t('ui.refresh.checking_timeout', 'en'))));
    job.state = 'completed';
    job.reason = 'completed';
    const settled = plain(state, 120, 40);
    assert(settled.some(line => line.includes(t('sources.refresh_outcome', 'en', { state: 'completed', reason: 'completed' }))));
    assert(!settled.some(line => line.includes(t('sources.refresh_progress', 'en'))));
    m.page = 'review';
    assert(!plain(state, 120, 40).at(-1)!.includes(t('ui.refresh.read_now', 'en')));
});
