import { test, expect, mock } from 'claude-code/testing';
import { setup, START, RUN, PANE, keys, selectSetting, output, reply, visibleText, previewDraft, presentation } from '../fixtures.ts';
import { LANGUAGES, t } from '../../lib/i18n/index.ts';
import { PROTOCOL_VERSION, type PackageExecution, type PackageStatus, type PackageReviewJob } from '../../lib/generated-contracts.ts';
import { IDLE_REFRESH_MS } from '../../lib/editor/refresh-policy.ts';
const status: PackageStatus = { version: 1, backend_version: 'test', captured_at: '2026-10-28T00:00:00Z', revision: 'a'.repeat(64), prefix: '/prefix', entry: '/prefix/entry', config_dir: '/config', current: '3.10.0', previous: '3.9.2', channel: 'latest', node_version: '24.21.0', host: '2.1.310', compatible: true, reasons: [], pending: null, history: [], offset: 0, total: 0 };
for (const language of LANGUAGES)
    test(`version page is local on entry and separates metadata review in ${language}`, { timeoutMs: 20000 }, async ($, on) => {
        const f = setup(on, undefined, { mockClock: true });
        const clock = mock.clock(on);
        f.store.uiLanguage = language;
        let job: PackageReviewJob | null = null;
        f.behavior.process = (request, next) => {
            if (request.operation === 'package_status')
                return { value: reply(status) };
            if (request.operation === 'package_review_start') {
                job = { version: 1, id: 'review-00000000-0000-0000-0000-000000000000', owner: request.payload.owner, state: 'running', started_at: status.captured_at, finished_at: null, request: request.payload.request, review: null, error: null };
                return { value: reply(job) };
            }
            if (request.operation === 'package_review_status')
                return { value: reply({ ...job!, state: 'complete', finished_at: status.captured_at, review: { action: 'check', current: '3.10.0', target: '3.11.0', prefix: '/prefix', entry: '/prefix/entry', config_dir: '/config', channel: 'latest', registry: 'https://registry.npmjs.org/', integrity: 'sha512-' + 'A'.repeat(86) + '==', node_engine: '>=22', host: '2.1.310', artifact_verified: false, compatible: true, reasons: [], configuration_conflicts: [], backup_id: null, files: [] } }) };
            if (request.operation === 'package_review_cancel')
                return { value: reply({ ...job!, state: 'cancelled' }) };
            return next();
        };
        await $.session.start(START);
        await $.command.run(RUN);
        const ui = await $.ui.mount(PANE);
        await keys(ui, 'd');
        await clock.advance(200);
        const saved = JSON.stringify(f.store.draft), draft = JSON.stringify(previewDraft(f));
        const writes = f.calls.filter(call => call.operation === 'apply').length;
        await keys(ui, '4');
        await selectSetting(ui, 'package-management');
        expect(await visibleText(ui)).toContain(t('settings.package-management', language));
        await keys(ui, 'return');
        expect(f.calls.filter(call => call.operation === 'package_status').length).toBe(1);
        expect(f.calls.some(call => call.operation === 'package_review_start')).toBe(false);
        expect((await visibleText(ui)).replace(/\s+/gu,' ')).toContain(t('package.ui.local_notice', language));
        const checkSelected = async () => (await visibleText(ui)).replace(/\s+/gu, ' ').includes('› Enter · ' + t('package.ui.check', language));
        for (let step = 0; step < 80 && !(await checkSelected()); step++)
            await keys(ui, 'down');
        expect(await checkSelected()).toBe(true);
        await keys(ui, 'return');
        expect(f.calls.find(call => call.operation === 'package_review_start')?.payload.request.action).toBe('check');
        await keys(ui, 'r');
        await clock.settle();
        expect(await visibleText(ui)).toContain(t('package.ui.unverified', language));
        await keys(ui, 'q');
        expect(await checkSelected()).toBe(true);
        expect(f.calls.some(call => call.operation === 'package_review_cancel')).toBe(false);
        await keys(ui, 'q');
        expect(f.calls.filter(call => call.operation === 'apply').length).toBe(writes);
        expect(f.calls.some(call => call.operation === 'package_review_cancel')).toBe(true);
        expect(JSON.stringify(previewDraft(f))).toBe(draft);
        expect(JSON.stringify(f.store.draft)).toBe(saved);
        expect(f.store.uiLanguage).toBe(language);
        expect(f.configCalls.length).toBe(0);
        await ui.unmount();
    });

test('native execution tracks retained progress, backs off on identity mismatch and parks while hidden', { timeoutMs: 20000 }, async ($, on) => {
    const f = setup(on, undefined, { mockClock: true });
    const clock = mock.clock(on);
    let shown = true;
    f.behavior.panes = () => [{ id: PANE.requestId, title: 'Editor', isPlaced: true, isShown: shown, isFocused: false }];
    const control = { executable: '/retained runner/claude-statusline', args: ['literal control argument'], config_dir: '/config' };
    const execution: PackageExecution = {
        version: 1, id: 'execution-00000000-0000-4000-8000-000000000007', transaction_id: null, action: 'update', prefix: '/prefix',
        state: 'running', stage: 'installing', started_at: status.captured_at, updated_at: status.captured_at, finished_at: null, error: null,
        running: null, results: { package: null, integration: null, configuration: null }, control,
    };
    const reads = () => f.calls.filter(call => call.operation === 'package_execute_status');
    f.behavior.process = (request, next) => {
        if (request.operation === 'package_status') return { value: reply({ ...status, execution }) };
        if (request.operation !== 'package_execute_status') return next();
        expect(request.payload).toEqual({ id: execution.id });
        switch (reads().length) {
            case 1: return { value: reply({ ...execution, stage: 'complete', control: { ...control, executable: '/wrong' } }) };
            case 2: return { value: reply({ ...execution, stage: 'integrating' }) };
            default: return { value: reply({ ...execution, state: 'complete', stage: 'complete', running: false }) };
        }
    };
    const screen = async (ui: Parameters<typeof visibleText>[0]) => (await visibleText(ui)).replace(/\s+/gu, ' ');
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount({ ...PANE, viewport: { columns: 142, rows: 28 }, props: { ...PANE.props, bodyColumns: 130 } });
    await keys(ui, '4');
    await selectSetting(ui, 'package-management');
    await keys(ui, 'return');
    await clock.advance(IDLE_REFRESH_MS - 1);
    expect(reads().length).toBe(0);
    await clock.advance(1);
    expect(reads().length).toBe(1);
    expect(await screen(ui)).toContain(t('package.reason_identity', 'en'));
    expect(await screen(ui)).toContain(t('package.ui.stage_installing', 'en'));
    await clock.advance(IDLE_REFRESH_MS);
    expect(reads().length).toBe(1);

    await keys(ui, 'u');
    await clock.advance(3 * IDLE_REFRESH_MS);
    expect(reads().length).toBe(1);
    await keys(ui, 'r');
    await clock.settle();
    expect(reads().length).toBe(2);
    expect(await screen(ui)).toContain(t('package.ui.stage_integrating', 'en'));
    expect(await screen(ui)).not.toContain(t('package.reason_identity', 'en'));

    shown = false;
    await keys(ui, 'u');
    await clock.advance(3 * IDLE_REFRESH_MS);
    expect(reads().length).toBe(2);
    shown = true;
    await ui.resize({ columns: 140, rows: 29 });
    await clock.settle();
    expect(await screen(ui)).toContain(t('package.ui.execution_state_complete', 'en'));
    await clock.advance(3 * IDLE_REFRESH_MS);
    expect(reads().map(call => call.argv)).toEqual(Array.from({ length: 3 }, () => [control.executable, ...control.args, 'ui', '--config-dir', control.config_dir]));
    expect(f.calls.some(call => ['package_review_start', 'package_execute_start', 'apply'].includes(call.operation))).toBe(false);
    await ui.unmount();
});

test('native reconnects to previous protocol progress only after verifying the same retained entry', { timeoutMs: 20000 }, async ($, on) => {
    const f = setup(on, '/installed/claude-statusline', { mockClock: true, configuredDirectory: '/config' });
    const clock = mock.clock(on);
    f.behavior.panes = () => [{ id: PANE.requestId, title: 'Editor', isPlaced: true, isShown: true, isFocused: false }];
    const id = 'execution-00000000-0000-4000-8000-000000000009';
    const control = { executable: '/node', args: ['/config/recovery/executions/' + id + '/runner/bin/claude-statusline.js'], config_dir: '/config' };
    const execution: PackageExecution = {
        version: 1, id, transaction_id: null, action: 'rollback', prefix: '/prefix',
        state: 'running', stage: 'installing', started_at: status.captured_at, updated_at: status.captured_at, finished_at: null,
        error: null, running: true, results: { package: null, integration: null, configuration: null }, control,
    };
    const mismatch = output(JSON.stringify({ protocol_version: 36, error: { code: 'unsupported_protocol', message: 'Expected 36' } }), 2);
    const reads: { protocol: number; verify: boolean }[] = [];
    let original = false;
    f.behavior.process = (request, next) => {
        if (request.operation === 'package_status') return { value: reply({ ...status, execution }) };
        if (request.operation === 'package_execute_detach') return { value: mismatch };
        if (request.operation !== 'package_execute_status') return next();
        const verify = request.payload.verify_retained_control === true;
        reads.push({ protocol: request.protocol_version, verify });
        if (verify) return { value: reply(original ? execution : { ...execution, control: { ...control, args: ['/changed'] } }) };
        if (request.protocol_version !== 36) return { value: mismatch };
        return { value: output(JSON.stringify({ protocol_version: 36,
            result: { ...execution, state: 'complete', stage: 'complete', running: false } })) };
    };
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount({ ...PANE, viewport: { columns: 142, rows: 28 }, props: { ...PANE.props, bodyColumns: 130 } });
    await keys(ui, '4');
    await selectSetting(ui, 'package-management');
    await keys(ui, 'return');
    await keys(ui, 'u');
    expect(reads).toEqual([]);
    await keys(ui, 'r');
    await clock.settle();
    const initial = [{ protocol: PROTOCOL_VERSION, verify: false }, { protocol: PROTOCOL_VERSION, verify: true }];
    expect(reads).toEqual(initial);
    expect((await visibleText(ui)).replace(/\s+/gu, ' ')).toContain(t('package.reason_identity', 'en'));
    original = true;
    await keys(ui, 'r');
    await clock.settle();
    expect(reads).toEqual([...initial, ...initial, { protocol: 36, verify: false }]);
    expect((await visibleText(ui)).replace(/\s+/gu, ' ')).toContain(t('package.ui.execution_state_complete', 'en'));
    expect(f.calls.filter(call => call.operation === 'package_execute_status').map(call => call.argv[0])).toEqual([
        control.executable, '/installed/claude-statusline', control.executable, '/installed/claude-statusline', control.executable,
    ]);
    await ui.unmount();
});

test('native review shows its submitted identity before the worker acknowledges and after failure', { timeoutMs: 20000 }, async ($, on) => {
    const f = setup(on);
    const prefix = '/my-audit-install';
    let ready!: () => void, finish!: (value: ReturnType<typeof reply>) => void;
    const began = new Promise<void>(resolve => { ready = resolve; });
    const pending = new Promise<ReturnType<typeof reply>>(resolve => { finish = resolve; });
    let job: PackageReviewJob | null = null;
    f.behavior.process = async (request, next) => {
        if (request.operation === 'package_status') return { value: reply({ ...status, prefix }) };
        if (request.operation === 'package_review_start') {
            job = { version: 1, id: 'review-00000000-0000-4000-8000-000000000003', owner: request.payload.owner,
                started_at: status.captured_at, finished_at: status.captured_at, state: 'failed', error: 'registry',
                request: request.payload.request, review: null };
            ready();
            return { value: await pending };
        }
        if (request.operation === 'package_review_cancel') return { value: reply({ ...job!, state: 'cancelled' }) };
        return next();
    };
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount(PANE);
    await keys(ui, '4');
    await selectSetting(ui, 'package-management');
    await keys(ui, 'return', 'down', 'down');
    const review = keys(ui, 'return');
    await began;
    try {
        const screen = (await visibleText(ui)).replace(/\s+/gu, ' ');
        expect(screen).toContain(t('package.ui.state_starting', 'en'));
        expect(screen).toContain(t('package.ui.request_action.check', 'en'));
        expect(screen).toContain(prefix);
    } finally { finish(reply(job!)); }
    await review;
    const failed = (await visibleText(ui)).replace(/\s+/gu, ' ');
    expect(failed).toContain(t('package.ui.state_failed', 'en'));
    expect(failed).toContain(prefix);
    await keys(ui, 'c');
    expect(await visibleText(ui)).toContain(t('package.ui.request_action.check', 'en'));
    expect(await visibleText(ui)).toContain(t('package.ui.state_cancelled', 'en'));
    expect(f.calls.some(call => call.operation === 'package_execute_start' || call.operation === 'package_cleanup_apply')).toBe(false);
    await ui.unmount();
});

test('native channel selection exposes its Enter action and restores the row at 32×12', { timeoutMs: 20000 }, async ($, on) => {
    const f = setup(on);
    f.store.uiLanguage = 'zh-CN';
    f.store.shortcuts = { schema_version: 1, bindings: { 'close-packages': 'Z' }, revision: '3'.repeat(64), warning: null };
    f.behavior.process = (request, next) => request.operation === 'package_status' ? { value: reply(status) } : next();
    const screen = async () => (await visibleText(ui)).replace(/\s+/gu, ' ');
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount(PANE);
    await keys(ui, '4');
    await selectSetting(ui, 'package-management');
    await keys(ui, 'return');
    expect(await screen()).toContain('› Enter 编辑 · 目标版本');
    expect(await screen()).toContain('─ ' + t('package.ui.version_options', 'zh-CN') + ' ─');
    await keys(ui, 'down');
    expect(await screen()).toContain('› Enter 选择 · 渠道');
    await keys(ui, 'return', 'end');
    expect(await screen()).toContain('› Enter · beta');
    expect(await screen()).toContain('Z/Ctrl+G');
    await ui.resize({ columns: 32, rows: 12 });
    await keys(ui, 'z');
    expect(await screen()).toContain('› Enter 选择 · 渠道');
    expect(await screen()).toContain('3.10.0');
    await keys(ui, 'return', 'end', 'return');
    expect(await screen()).toContain('渠道：beta');
    await keys(ui, 'return', 'home', { key: 'g', ctrl: true });
    expect(await screen()).toContain('渠道：beta');
    expect(await screen()).toContain('› Enter 选择 · 渠道');
    expect(f.calls.filter(call => call.operation.startsWith('package_')).map(call => call.operation)).toEqual(['package_status']);
    await ui.unmount();
});

for (const [columns, rows] of [[32, 12], [72, 26]] as const) for (const language of ['en', 'zh-CN'] as const) {
    test(`version review follows the selected action and identifies a current target at ${columns}×${rows} in ${language}`, { timeoutMs: 20000 }, async ($, on) => {
        const f = setup(on);
        f.store.uiLanguage = language;
        let target = '3.11.0', job: PackageReviewJob | null = null;
        const prefix = '/fixture/' + 'installation prefix/'.repeat(6) + 'END-PREFIX';
        f.behavior.process = (request, next) => {
            if (request.operation === 'package_status') return { value: reply({ ...status, prefix }) };
            if (request.operation === 'package_review_start') {
                job = { version: 1, id: 'review-00000000-0000-4000-8000-000000000003', owner: request.payload.owner,
                    started_at: status.captured_at, finished_at: status.captured_at, state: 'complete', error: null,
                    request: request.payload.request, review: { action: 'update', current: status.current, target, prefix,
                        entry: status.entry, config_dir: status.config_dir, channel: 'latest', registry: 'https://registry.npmjs.org/',
                        integrity: 'sha512-' + 'A'.repeat(86) + '==', node_engine: '>=22', host: status.host,
                        artifact_verified: true, compatible: true, reasons: [], configuration_conflicts: [], backup_id: null, files: [] } };
                return { value: reply(job) };
            }
            if (request.operation === 'package_review_cancel') return { value: reply({ ...job!, state: 'cancelled' }) };
            return next();
        };
        await $.session.start(START);
        await $.command.run(RUN);
        const ui = await $.ui.mount({ ...PANE, viewport: { columns: 160, rows: 50 },
            props: { ...PANE.props, bodyColumns: columns, scroll: { offset: 0, bodyRows: rows } } });
        expect((await presentation(ui)).displayColumns).toBe(columns);
        expect((await presentation(ui)).displayRows).toBe(rows);
        const screen = async () => (await visibleText(ui)).replace(/\s+/gu, ' ');
        const select = async (label: string) => {
            const marker = '› Enter · ' + label.slice(0, 14);
            for (let step = 0; step < 80 && !(await screen()).includes(marker); step++) await keys(ui, 'down');
            expect(await screen()).toContain(marker);
        };
        await keys(ui, '4');
        await selectSetting(ui, 'package-management');
        await keys(ui, 'return');
        await select(t('package.ui.update', language));
        await keys(ui, 'return');
        const initial = await screen();
        expect(initial).toContain(t('package.ui.verified', language));
        expect(initial.includes('Enter ' + t('ui.hints.select', language))).toBe(false);
        await keys(ui, 'return');
        expect(await screen()).toBe(initial);
        await select(t('package.ui.confirm_title.update', language));
        expect(await screen()).toContain('Enter ' + t('ui.hints.confirm', language));
        await keys(ui, 'return');
        expect(await screen()).toContain('› Enter · ' + t('ui.hints.cancel', language));
        let details = await screen();
        for (let page = 0; page < 15 && !details.includes('END-PREFIX'); page++) {
            await keys(ui, 'pagedown');
            details += await screen();
        }
        expect(details).toContain('END-PREFIX');
        await keys(ui, 'return', 'q');
        target = status.current!;
        await select(t('package.ui.update', language));
        await keys(ui, 'return');
        const unchanged = t('management.current', language, { version: target });
        expect(await screen()).toContain(unchanged);
        await keys(ui, 'return');
        expect(await screen()).toContain(unchanged);
        expect(f.calls.some(call => call.operation === 'package_execute_start')).toBe(false);
        await ui.unmount();
    });
}

test('native review distinguishes a same-version build and shows the selected integration and shared root', { timeoutMs: 20000 }, async ($, on) => {
    const f = setup(on);
    const prefix = '/verified-user-prefix', other = '/another-claude-directory';
    const file = '/reviewed-config/skills/statusline-config/SKILL.md';
    const installation = {
        state: 'conflict' as const, node: '/node', bound_node: '/bound-node', inventory_sha256: '1'.repeat(64),
        registry: null, integrity: null, locations: [{ source: 'npm-default' as const, state: 'empty' as const, prefix: '/empty', entry: null }],
        shared_bindings: [{ config_dir: other, node: '/node', entry: '/entry', backend_version: status.current! }],
        shared_bindings_verified: true, migration_needed: true,
    };
    let job: PackageReviewJob | null = null;
    f.behavior.process = (request, next) => {
        if (request.operation === 'package_status') return { value: reply({ ...status, prefix, installation }) };
        if (request.operation === 'package_review_start') {
            const submitted = request.payload.request;
            expect(submitted.installation_details).toBe(true);
            expect(submitted.prefix).toBe(prefix);
            job = {
                version: 1, id: 'review-00000000-0000-4000-8000-000000000013', owner: request.payload.owner, request: submitted,
                state: 'complete', started_at: status.captured_at, finished_at: status.captured_at, error: null,
                review: {
                    action: 'update', current: status.current, target: status.current, prefix, entry: '/entry', config_dir: '/reviewed-config',
                    channel: 'latest', registry: 'https://registry.npmjs.org/', integrity: 'sha512-' + 'A'.repeat(86) + '==',
                    node_engine: '>=22', host: status.host, artifact_verified: true, compatible: true, reasons: [],
                    configuration_conflicts: [], backup_id: null, files: [], installation, unchanged: false, replace_build: true,
                    target_build: { state: 'conflict', inventory_sha256: '2'.repeat(64) },
                    changes: { files: [file], settings_fields: [], backups: ['/recovery/snapshot'], plugins: [], collection: [],
                        restart_required: true, host_verified: false },
                },
            };
            return { value: reply(job) };
        }
        if (request.operation === 'package_review_cancel') return { value: reply({ ...job!, state: 'cancelled' }) };
        return next();
    };
    await $.session.start(START);
    await $.command.run(RUN);
    const ui = await $.ui.mount({ ...PANE, viewport: { columns: 132, rows: 35 }, props: { ...PANE.props, bodyColumns: 120 } });
    const screen = async () => (await visibleText(ui)).replace(/\s+/gu, ' ');
    const select = async (label: string) => {
        const marker = '› Enter · ' + label;
        for (let step = 0; step < 80 && !(await screen()).includes(marker); step++) await keys(ui, 'down');
        expect(await screen()).toContain(marker);
    };
    await keys(ui, '4');
    await selectSetting(ui, 'package-management');
    await keys(ui, 'return');
    await select(t('package.ui.update', 'en'));
    await keys(ui, 'return');
    expect(await screen()).toContain(t('package.ui.replace_build', 'en'));
    await keys(ui, 'end');
    expect(await screen()).toContain(file);
    expect(await screen()).toContain(other);
    await keys(ui, 'home');
    await select(t('package.ui.confirm_replace_build', 'en'));
    await keys(ui, 'return');
    expect(await screen()).toContain('› Enter · ' + t('ui.hints.cancel', 'en'));
    await ui.resize({ columns: 32, rows: 12 });
    expect(await screen()).toContain('› Enter · ' + t('ui.hints.cancel', 'en'));
    await keys(ui, 'return');
    expect(f.calls.some(call => call.operation === 'package_execute_start' || call.operation === 'apply')).toBe(false);
    await ui.unmount();
});
