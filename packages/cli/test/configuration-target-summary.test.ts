import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_FILENAME, defaultDisplay } from '@fbincon/statusline-core/config/display';
import { PROFILES_FILENAME } from '@fbincon/statusline-core/config/profiles';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { SHARED_HOST_SETTING_FIELDS, type ConfigurationTargetSummary, type Operation, type ResultFor } from '@fbincon/statusline-core/contracts/ui';
import { BackendError, parseResponse, requestText } from '@fbincon/statusline-core/editor/backend';
import { Editor } from '@fbincon/statusline-core/editor/draft';
import { openProfiles, performProfileAction, profilesKey, profilesView } from '@fbincon/statusline-core/editor/profile-manager';
import { SetupState } from '@fbincon/statusline-core/editor/setup';
import { commandFor } from '@fbincon/statusline-platform/commands';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { configCommand } from '../src/config/commands.js';
import { rolePath } from '../src/config/layout.js';
import { ProfileService } from '../src/config/profiles.js';
import { ConfigurationService } from '../src/config/service.js';
import { createStorage, jsonBytes } from '../src/config/storage.js';
import { installContext } from '../src/integration/install.js';
import { applySetup, inspectSetup } from '../src/integration/setup-service.js';
import { displayForRender } from '../src/rendering/main.js';
import { ConfigurationProtocol } from '../src/ui/protocol.js';

function fixture(t: TestContext) {
    const root = fs.mkdtempSync(join(tmpdir(), 'statusline-target-summary-'));
    t.after(() => { removeTree(root); assert.equal(fs.existsSync(root), false); });
    const configDir = join(root, 'Claude 配置 & home');
    const project = join(root, '项目 & tree'), child = join(project, 'component');
    fs.mkdirSync(configDir);
    fs.mkdirSync(child, { recursive: true });
    const settings = join(configDir, 'settings.json'), displayPath = join(configDir, CONFIG_FILENAME);
    const launch = { executable: process.execPath, args: [fileURLToPath(new URL('../src/entry.js', import.meta.url))] };
    const version = [2, 1, 296], context = { configDir, launch, hostVersion: () => version };
    const io = createStorage(), service = new ConfigurationService(context, io);
    fs.writeFileSync(settings, jsonBytes({ statusLine: { type: 'command', command: commandFor(launch, 'render') }, theme: 'light' }), { mode: 0o600 });
    fs.writeFileSync(displayPath, jsonBytes(defaultDisplay()), { mode: 0o600 });
    const profiles = new ProfileService(service, () => 'project-scheme');
    const addBinding = () => profiles.mutate({ action: 'save', name: '项目方案', display: defaultDisplay(),
        bind_path: project, expected_revision: profiles.read().revision });
    const setup = installContext(configDir, launch, version, io, () => ({
        run() { assert.fail('setup inspection must not run a host command'); },
        listing() { assert.fail('setup inspection must not query the host'); },
    }));
    return { root, configDir, settings, displayPath, project, child, context, service, profiles, addBinding, setup };
}

function snapshot(directory: string) {
    return fs.readdirSync(directory, { recursive: true }).map(String).sort().map(name => {
        const path = join(directory, name), stat = fs.lstatSync(path);
        return { name, mode: stat.mode, bytes: stat.isFile() ? fs.readFileSync(path) : null };
    });
}

interface ReviewedUser {
    review_revision: string;
    target_summary: ConfigurationTargetSummary;
}

function reviewed(service: ConfigurationService, project: string): ReviewedUser {
    return JSON.parse(configCommand(['show', '--json', '--target-summary', '--project', project], service)) as ReviewedUser;
}

function applyArgs(review: ReviewedUser, project: string) {
    return ['apply', '--expected-revision', review.review_revision, '--project', project,
        '--items', 'model', '--colors', 'off', '--palette', 'default', '--directory-style', 'full', '--separator-style', 'classic',
        '--padding', '2', '--refresh-interval', 'event', '--hide-vim-mode-indicator', 'off'];
}

function conflict(error: unknown): boolean {
    return error instanceof ConfigError && error.code === 'configuration_conflict' && error.key === 'configuration_target.conflict';
}

test('CLI explains why a bound project keeps the saved scheme after modifying the user default', t => {
    const f = fixture(t), library = f.addBinding(), before = snapshot(f.configDir);
    const review = reviewed(f.service, f.child);
    const known = review.target_summary;
    assert.equal(known.user_default_path, f.displayPath);
    assert.deepEqual(known.editing, { target: { kind: 'user' }, profile_id: null, profile_name: null, project_root: null });
    assert.deepEqual(known.project, { path: f.child, profile_id: 'project-scheme', profile_name: '项目方案',
        project_root: library.bindings[0]!.root, reason: 'profile' });
    assert.deepEqual(known.shared_host_fields, SHARED_HOST_SETTING_FIELDS);
    assert.equal(known.display_effect, 'next_refresh');
    assert.match(review.review_revision, /^[a-f0-9]{64}$/u);
    assert.deepEqual(snapshot(f.configDir), before);
    const text = configCommand(['show', '--target-summary', '--project', f.child], f.service, 'en');
    assert.match(text, /The project binding selects 项目方案/u);
    assert.match(text, /Display edits save to User default/u);
    const previous = JSON.parse(configCommand(['show', '--json'], f.service));
    assert.ok(!Object.hasOwn(previous, 'target_summary') && !Object.hasOwn(previous, 'review_revision'));

    const profilesPath = rolePath(f.configDir, 'profiles'), profileBytes = fs.readFileSync(profilesPath);
    const result = configCommand(applyArgs(review, f.child), f.service, 'zh-CN');
    assert.match(result, /当前项目绑定到方案 项目方案/u);
    assert.deepEqual(fs.readFileSync(profilesPath), profileBytes);
    assert.equal(f.service.read().display.use_colors, false);
    assert.equal(f.service.read().host.padding, 2);
    const bound = f.profiles.readTarget({ kind: 'project', path: f.child });
    assert.equal(bound.configuration.profile_id, 'project-scheme');
    assert.equal(bound.display.use_colors, true);
    assert.equal(bound.host.padding, 2);
    assert.equal(displayForRender(f.configDir, { cwd: f.child }).use_colors, true);
    assert.equal(displayForRender(f.configDir, { cwd: f.root }).use_colors, false);
    assert.equal(JSON.parse(fs.readFileSync(f.settings, 'utf8')).theme, 'light');
    const after = reviewed(f.service, f.child);
    assert.notEqual(after.review_revision, review.review_revision);
    assert.deepEqual(after.target_summary.project, known.project);
});

test('guarded apply rejects a changed setting, binding or reviewed project and keeps the bytes and modes', t => {
    const f = fixture(t);
    f.addBinding();
    const initial = reviewed(f.service, f.child);
    configCommand(['set', 'statusline-language', 'ja'], f.service);
    let before = snapshot(f.configDir);
    assert.throws(() => configCommand(applyArgs(initial, f.child), f.service), conflict);
    assert.deepEqual(snapshot(f.configDir), before);

    const concurrent = reviewed(f.service, f.child);
    f.profiles.mutate({ action: 'unbind', path: f.project, expected_revision: f.profiles.read().revision });
    before = snapshot(f.configDir);
    assert.throws(() => configCommand(applyArgs(concurrent, f.child), f.service), conflict);
    assert.deepEqual(snapshot(f.configDir), before);

    const latest = reviewed(f.service, f.child);
    assert.equal(latest.target_summary.project?.reason, 'unbound');
    assert.throws(() => configCommand(applyArgs(latest, f.project), f.service), conflict);
    assert.deepEqual(snapshot(f.configDir), before);

    assert.throws(() => configCommand(applyArgs(latest, f.child).map(arg => arg === latest.review_revision ? 'wrong' : arg), f.service),
        /--expected-revision/u);
    assert.deepEqual(snapshot(f.configDir), before);
    configCommand(applyArgs(latest, f.child), f.service);
    assert.equal(f.service.read().display.statusline_language, 'ja');
    assert.equal(f.service.read().display.use_colors, false);
});

test('review of a fresh target leaves even its configuration directory absent', t => {
    const f = fixture(t), directory = join(f.root, 'absent configuration');
    const service = new ConfigurationService({ ...f.context, configDir: directory });
    const review = reviewed(service, f.child);
    assert.equal(review.target_summary.display_effect, 'after_integration');
    assert.equal(review.target_summary.project?.reason, 'unbound');
    assert.equal(fs.existsSync(directory), false);
});

test('editor protocol binds an additional active project only when requested', t => {
    const f = fixture(t);
    f.addBinding();
    const protocol = new ConfigurationProtocol(f.service), target = { kind: 'user' };
    function send<O extends Operation>(operation: O, payload = {}): ResultFor<O> {
        const result = protocol.handle(requestText(operation, payload), error => assert.fail(String(error)));
        return parseResponse(operation, { stdout: JSON.stringify(result.response), stderr: '', exitCode: result.status });
    }
    const legacy = send('read', { target });
    const current = send('read', { target, active_project: f.child });
    assert.equal(legacy.revision, f.profiles.readTarget(target).revision);
    assert.notEqual(legacy.revision, current.revision);
    assert.equal(legacy.target_summary, undefined);
    assert.equal(current.target_summary?.project?.profile_name, '项目方案');
    assert.equal(current.target_summary?.editing.profile_id, null);
    assert.throws(() => send('read', { target, active_project: '/bad\0path' }),
        error => error instanceof BackendError && error.code === 'invalid_request');
    const unchanged = snapshot(f.configDir);
    f.service.io.lock(f.configDir, () => {
        assert.throws(() => send('read', { target, active_project: f.child }),
            error => error instanceof BackendError && error.code === 'configuration_conflict' &&
                error.localization?.key === 'configuration_target.unavailable');
    });
    assert.deepEqual(snapshot(f.configDir), unchanged);

    const candidate = { ...current.draft, display: { ...current.draft.display, use_colors: false } };
    const saved = send('apply', { target, draft: candidate, expected_revision: current.revision, active_project: f.child });
    assert.equal(saved.target_summary?.project?.profile_name, '项目方案');
    assert.equal(saved.changed, true);
    assert.equal(saved.draft.display.use_colors, false);
    assert.equal(saved.revision, send('read', { target, active_project: f.child }).revision);
});

for (const scoped of [true, false]) {
    test('a changed project resolution invalidates the ' + (scoped ? 'explicit' : 'implicit') + ' user-default review', t => {
        const f = fixture(t);
        f.addBinding();
        const project = join(f.root, 'observed project');
        fs.mkdirSync(project);
        const protocol = new ConfigurationProtocol(f.service);
        const context = { ...(scoped && { target: { kind: 'user' } }), active_project: project };
        function send<O extends Operation>(operation: O, payload: object = {}): ResultFor<O> {
            const result = protocol.handle(requestText(operation, { ...context, ...payload }), error => assert.fail(String(error)));
            return parseResponse(operation, { stdout: JSON.stringify(result.response), stderr: '', exitCode: result.status });
        }
        const opening = send('read'), before = snapshot(f.configDir);
        assert.equal(opening.target_summary?.project?.reason, 'unbound');
        fs.renameSync(f.project, join(f.root, 'former binding'));
        fs.symlinkSync(project, f.project, process.platform === 'win32' ? 'junction' : 'dir');
        const current = send('read');
        assert.equal(current.target_summary?.project?.profile_id, 'project-scheme');
        assert.notEqual(opening.revision, current.revision);
        const draft = { ...opening.draft, display: { ...opening.draft.display, use_colors: false } };
        assert.throws(() => send('apply', { draft, expected_revision: opening.revision }), error =>
            error instanceof BackendError && error.code === (scoped ? 'profile_conflict' : 'configuration_conflict'));
        assert.deepEqual(snapshot(f.configDir), before);
        const saved = send('apply', { draft, expected_revision: current.revision });
        assert.equal(saved.changed, true);
        assert.equal(saved.revision, send('read').revision);
        assert.equal(saved.target_summary?.project?.profile_id, 'project-scheme');
    });
}

for (const surface of ['native', 'terminal'] as const) test(`${surface} target summary reads current project evidence without changing the user's draft`, async t => {
    const f = fixture(t);
    f.addBinding();
    const protocol = new ConfigurationProtocol(f.service), operations: Operation[] = [];
    const backend = { request<O extends Operation>(operation: O, payload: unknown = {}): ResultFor<O> {
        operations.push(operation);
        const request = operation === 'read' ? { ...payload as object, active_project: f.child } : payload;
        const result = protocol.handle(requestText(operation, request), error => assert.fail(String(error)));
        return parseResponse(operation, { stdout: JSON.stringify(result.response), stderr: '', exitCode: result.status });
    } };
    const base = backend.request('read', { target: { kind: 'user' } });
    const editor = new Editor(backend.request('describe'), base, surface);
    const baseline = editor.baseline;
    const draft = { ...base.draft, display: { ...base.draft.display, use_colors: false } };
    assert.equal(editor.replaceDraft(draft), true);
    const generation = editor.mutationGeneration;
    openProfiles(editor);
    await performProfileAction(editor, backend);
    profilesKey(editor, { key: 'home' });
    profilesKey(editor, { key: 'down' });
    assert.equal(profilesKey(editor, { key: 'enter' }), 'profiles');
    await performProfileAction(editor, backend);
    assert.equal(editor.profiles?.page, 'summary');
    const body = () => profilesView(editor, 'en', 78, 18).map(row => row.text).join('\n');
    assert.match(body(), /The project binding selects 项目方案/u);
    assert.match(body(), /Display edits save to User default/u);
    assert.equal(editor.baseline, baseline);
    assert.deepEqual(editor.draft, draft);

    f.profiles.mutate({ action: 'unbind', path: f.project, expected_revision: f.profiles.read().revision });
    const before = snapshot(f.configDir);
    assert.equal(profilesKey(editor, { key: 'r' }), 'profiles');
    await performProfileAction(editor, backend);
    assert.match(body(), /No project binding; using user default/u);
    assert.match(body(), /Saved configuration has changed/u);
    profilesKey(editor, { key: 'g', ctrl: true });
    assert.equal(editor.profiles?.page, 'list');
    assert.equal(editor.mutationGeneration, generation);
    assert.equal(editor.baseline, baseline);
    assert.deepEqual(editor.draft, draft);
    assert.deepEqual(snapshot(f.configDir), before);
    assert.ok(operations.every(operation => ['read', 'describe', 'profiles_read'].includes(operation)));
});

test('setup refuses a stale reviewed binding and reopens the same display candidate for explicit confirmation', t => {
    const f = fixture(t);
    f.addBinding();
    const original = inspectSetup(f.setup, f.child);
    assert.equal(original.targetSummary?.project?.profile_name, '项目方案');
    const candidate = { ...original.draft!, display: { ...original.draft!.display, use_colors: false } };
    f.profiles.mutate({ action: 'unbind', path: f.project, expected_revision: f.profiles.read().revision });
    const before = snapshot(f.configDir), result = applySetup(f.setup, original, candidate, false);
    assert.equal(result.stage, 'review');
    assert.equal(result.errorCode, 'configuration_conflict');
    assert.deepEqual(snapshot(f.configDir), before);

    const fresh = inspectSetup(f.setup, f.child);
    assert.equal(fresh.targetSummary?.project?.reason, 'unbound');
    const state = new SetupState(fresh, 'en');
    state.restoreReview(candidate);
    assert.equal(state.choices[state.selected], 'cancel');
    assert.deepEqual(state.candidate?.display, candidate.display);
    assert.equal(state.key('return'), 'cancel');
    assert.deepEqual(snapshot(f.configDir), before);
    assert.equal(applySetup(f.setup, fresh, state.candidate!, false).error, null);
    assert.equal(f.service.read().display.use_colors, false);
    assert.equal(JSON.parse(fs.readFileSync(join(f.configDir, PROFILES_FILENAME), 'utf8')).bindings.length, 0);
});
