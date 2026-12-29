import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { main } from '@fbincon/statusline-cli/main';
import { baseEnvironment, presentation } from '@fbincon/statusline-cli/rendering/environment';
import { render } from '@fbincon/statusline-cli/rendering/main';
import { ProfileService } from '@fbincon/statusline-cli/config/profiles';
import { ConfigurationService } from '@fbincon/statusline-cli/config/service';
import { createStorage, jsonBytes } from '@fbincon/statusline-cli/config/storage';
import { SourceService } from '@fbincon/statusline-cli/sources/service';
import { refreshGithub } from '@fbincon/statusline-cli/sources/providers';
import { contextFor } from '@fbincon/statusline-cli/sources/context';
import { commandFor, resolvedPath, splitCommand } from '@fbincon/statusline-platform/commands';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { CONFIG_FILENAME, defaultDisplay, defaultItem, ICON_DISPLAY_SCHEMA, SCOPE_LABEL_STYLE_SCHEMA, storageDisplay } from '@fbincon/statusline-core/config/display';
import { roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { NATIVE_FILENAME } from '@fbincon/statusline-core/config/backend-preferences';
import { ITEMS } from '@fbincon/statusline-core/config/catalog';
import { autoIcon } from '@fbincon/statusline-core/icons';
import { Editor, copyDraft } from '@fbincon/statusline-core/editor/draft';
import { changesKey } from '@fbincon/statusline-core/editor/change-review';
import { editGroup } from '@fbincon/statusline-core/editor/groups';
import { configuredRows } from '@fbincon/statusline-core/rendering/items';
import { strip } from '@fbincon/statusline-core/rendering/layout';
import { rowSpans } from '@fbincon/statusline-core/rendering/spans';
import { EDITOR_SHORTCUTS_FILENAME, PROTOCOL_VERSION, SOURCE_REGISTRY_VERSION, type DescribeResult, type PreviewResult, type ReadResult, type Span } from '@fbincon/statusline-core/contracts/ui';
import type { BackupRestoreReview, StorageActionResult, StorageInventory } from '@fbincon/statusline-core/contracts/storage';
import { DIAGNOSTIC_REPORT_VERSION, type DiagnosticReport } from '@fbincon/statusline-core/diagnostics/report';
import { contentDocuments, displayExample, example, setupReplacementPreview, shortcutPreferenceExample, sourceExample, storageRestoreExample } from '../docs-content.js';

const pages = contentDocuments(process.cwd());
type Reply = { code: number; out: string; err: string };
function fixture(t: TestContext) {
    const root = mkdtempSync(join(tmpdir(), 'docs examples 中文 ')), configDir = join(root, 'Claude Config'), project = join(root, 'Example Project');
    mkdirSync(configDir, { mode: 0o700 }); mkdirSync(project);
    const keys = ['GH_CONFIG_DIR', 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'CLAUDE_STATUSLINE_RUNTIME_DIR', 'CLAUDE_STATUSLINE_SESSIONS_DIR'];
    const previous = keys.map(key => [key, process.env[key]] as const);
    for (const key of keys) delete process.env[key];
    process.env.GH_CONFIG_DIR = join(root, 'isolated-gh');
    t.after(() => {
        for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
        removeTree(root); assert(!existsSync(root), 'Owned fixture must actually be removed');
    });
    // The real CLI creates the durable job. Its detached launch is harmless;
    // the controlled worker below settles it through the production service.
    const launch = { executable: process.execPath, args: ['-e', 'process.exit(0)'] };
    writeFileSync(join(configDir, 'settings.json'), jsonBytes({ statusLine: { type: 'command', command: commandFor(launch, 'render') } }), { mode: 0o600 });
    writeFileSync(join(configDir, 'claude-statusline.json'), jsonBytes({ ...defaultDisplay(), use_colors: false, instances: [] }), { mode: 0o600 });
    const context = { configDir, launch, hostVersion: () => [2, 1, 294] };
    const configuration = new ConfigurationService(context, createStorage());
    let githubResult: 'success' | 'no_checks' | 'no_pr' | 'account' | 'identity' = 'success', queries = 0;
    const worker = new SourceService(configuration, Date.now, () => {}, (source, actual, signal) => refreshGithub(source, actual, signal, async options => {
        queries++;
        assert.equal(options.executable, 'gh');
        assert.equal(options.cwd, actual.project);
        const args = options.args;
        if (args[0] === 'api') return { code: 0, reason: 'completed', stdout: JSON.stringify({ login: githubResult === 'account' ? 'other-login' : source.settings.account }) };
        assert(args.includes('github.com/owner/repository'), 'Every PR/check query stays bound to the documented repository');
        if (args[1] === 'checks') return { code: 0, reason: 'completed', stdout: JSON.stringify(githubResult === 'no_checks' ? [] : [{ bucket: 'pass', name: 'docs', state: 'SUCCESS', link: 'https://github.com/owner/repository/actions/runs/1' }]) };
        if (args[1] === 'list') {
            assert(args.includes('--head=' + actual.branch), 'The lookup follows the checked-out PR head branch');
            return { code: 0, reason: 'completed', stdout: JSON.stringify(githubResult === 'no_pr' ? [] : [{ number: 7, url: 'https://github.com/owner/repository/pull/7', headRefName: actual.branch, headRefOid: githubResult === 'identity' ? 'f'.repeat(40) : actual.head }]) };
        }
        assert.equal(args[1], 'view');
        return { code: 0, reason: 'completed', stdout: JSON.stringify({ headRefOid: actual.head }) };
    }));
    const values = new Map<string, string>([
        ['/absolute/project', project], ['/absolute/path/queue.json', join(project, 'queue.json')],
        ['forge-source.json', join(project, 'forge-source.json')], ['answer-source.json', join(project, 'answer-source.json')],
        ['C:\\Users\\Example\\Claude Config', configDir], ['C:\\Work\\Example Project', project],
        ['C:\\Work\\Example Project\\answer-source.json', join(project, 'answer-source.json')],
        ['source.json', join(project, 'source.json')], ['input.json', join(project, 'input.json')],
        ['statusline-input.json', join(project, 'statusline-input.json')], ['SESSION_ID', 'docs-session'],
    ]);
    const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=' + join(root, 'no-hooks'), '-c', 'commit.gpgsign=false', '-C', project, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const call = async (argv: string[], stdin = ''): Promise<Reply> => {
        let out = '', err = '', done = false;
        const prior = new Set(worker.jobs().map(job => job.id));
        const pending = main(argv, { ...context, stdin: () => stdin, stdout: text => { out += text; }, stderr: text => { err += text; } }).finally(() => { done = true; });
        if (argv[0] === 'source' && argv.includes('refresh')) {
            const end = Date.now() + 5000;
            while (!done && Date.now() < end) {
                const job = worker.jobs().find(job => !prior.has(job.id) && job.state === 'running');
                if (job) { await worker.work(job.id); break; }
                await new Promise(resolve => setTimeout(resolve, 10));
            }
        }
        return { code: await pending, out, err };
    };
    const line = (text: string) => {
        const tokens = splitCommand(text); assert(tokens?.length && /^claude-statusline(?:\.cmd)?$/u.test(tokens[0]!), text);
        const argv = tokens.slice(1).map(token => values.get(token) ?? token);
        assert(['source', 'config', 'setup', 'migrate', 'recover', 'diagnose', 'task', 'storage', 'doctor'].includes(argv[0]!),
            'Only fixture-bound documentation commands are admitted');
        for (const token of argv) assert(!/^(?:REVIEW_REVISION|(?:PR_|CI_)?INSTANCE_ID|TARGET_REV|SOURCE_REV|ALIGNMENT_IDS|SESSION_ID|BACKUP_ID|STORAGE_REVISION)$/u.test(token),
            'Unresolved placeholder ' + token);
        return argv;
    };
    return { root, configDir, project, configuration, worker, git, values, line, call,
        result: (value: typeof githubResult) => { githubResult = value; }, queries: () => queries };
}
function snapshot(root: string): unknown {
    return readdirSync(root, { recursive: true }).map(String).filter(path => !path.split(/[\\/]/u).includes('.git')).sort().map(path => {
        const full = join(root, path), stat = statSync(full);
        return [path, stat.mode, stat.isFile() ? readFileSync(full).toString('base64') : null];
    });
}
function saveSource(f: ReturnType<typeof fixture>, body: string, kind: 'github' | 'command') {
    sourceExample(body, kind);
    const spec = JSON.parse(example(body, kind + '-source', 'json'));
    // A documentation change must never turn a validation test into arbitrary execution.
    if (kind === 'command') {
        assert.equal(spec.settings.executable, 'node');
        assert.deepEqual(spec.settings.args, ['-p', 'String(42)']);
        assert.equal(spec.settings.output, 'text');
        assert.deepEqual(spec.settings.input, {});
    }
    spec.scope.project = f.values.get(spec.scope.project) ?? spec.scope.project;
    if (kind === 'command') spec.settings.cwd = f.values.get(spec.settings.cwd) ?? spec.settings.cwd;
    writeFileSync(f.values.get(kind === 'github' ? 'forge-source.json' : 'answer-source.json')!, JSON.stringify(spec));
}
async function workflow(f: ReturnType<typeof fixture>, body: string, kind: 'github' | 'command', powershell = false) {
    const sourceId = kind === 'github' ? 'forge' : 'answer';
    saveSource(f, body, kind);
    const lines = example(body, powershell ? 'source-powershell' : kind + '-workflow', powershell ? 'powershell' : 'text').split('\n');
    for (const line of lines) {
        const argv = f.line(line);
        if (argv.includes('refresh')) {
            assert.equal(f.worker.jobs().length, 0, 'Registration, enablement and binding do not execute');
            for (const node of f.configuration.read().display.instances) assert.equal(f.worker.view(node.source, contextFor(f.project)).reason, 'not_refreshed');
        }
        const reply = await f.call(argv);
        assert.equal(reply.code, 0, line + '\n' + reply.out + reply.err);
        if (argv.includes('review')) f.values.set('REVIEW_REVISION', JSON.parse(reply.out).review_revision);
        if (argv[0] === 'config' && argv.includes('add')) {
            const type = argv.at(-1)!, id = reply.out.trim().split(/\r?\n/u).at(-1)!;
            assert(f.configuration.read().display.instances.some(node => node.id === id && node.type_id === type));
            f.values.set(type === 'github-pr' ? 'PR_INSTANCE_ID' : type === 'github-ci' ? 'CI_INSTANCE_ID' : 'INSTANCE_ID', id);
        }
        if (argv.includes('diagnose')) {
            const diagnosis = JSON.parse(reply.out); assert.equal(diagnosis.view.state, 'valid');
            if (kind === 'command') assert.equal(diagnosis.view.value, '42');
            else assert.equal(diagnosis.view.fields.ci, 'success');
            assert.equal(diagnosis.automatic.state, 'off');
        }
    }
    assert.equal(f.worker.source(sourceId).enabled, true);
    const render = await f.call(['render'], JSON.stringify({ cwd: f.project }));
    assert.equal(render.code, 0); assert.match(render.out, kind === 'command' ? /42/u : /7/u);
    return lines;
}

test('source add defaults to following while edits explicitly choose a GitHub branch mode', async t => {
    const f = fixture(t);
    f.git('init', '--initial-branch=main');
    f.git('-c', 'user.name=Docs Test', '-c', 'user.email=docs@example.invalid', 'commit', '--allow-empty', '-m', 'fixture');
    const path = f.values.get('forge-source.json')!;
    saveSource(f, pages.get('docs/EXTENSIONS.md')!, 'github');
    const spec = JSON.parse(readFileSync(path, 'utf8'));
    delete spec.settings.branch;
    writeFileSync(path, JSON.stringify(spec));
    const added = await f.call(['source', 'add', 'forge', '--file', path, '--json']);
    assert.equal(added.code, 0, added.out);
    assert.equal(JSON.parse(added.out).version, SOURCE_REGISTRY_VERSION);
    assert.equal(f.worker.source('forge').settings.branch, null);
    const first = f.worker.review('forge').review_revision;
    const apply = (verb: string) => f.call(['source', verb, 'forge', '--review', first, '--json']);
    assert.equal((await apply('enable')).code, 0);
    assert.equal((await apply('auto-on')).code, 0);
    const change = () => f.call(['source', 'edit', 'forge', '--file', path, '--json']);
    const before = snapshot(f.configDir);
    assert.equal(JSON.parse((await change()).out).error.code, 'invalid');
    assert.deepEqual(snapshot(f.configDir), before);

    spec.settings.branch = null;
    spec.settings.pr = 7;
    writeFileSync(path, JSON.stringify(spec));
    assert.equal(JSON.parse((await change()).out).error.code, 'github_branch_pr');
    assert.deepEqual(snapshot(f.configDir), before);

    spec.settings.branch = 'current';
    writeFileSync(path, JSON.stringify(spec));
    assert.equal((await change()).code, 0);
    assert.equal(f.worker.source('forge').settings.branch, 'current');
    assert.equal(f.worker.source('forge').enabled, false);
    assert.deepEqual(f.worker.read().automatic, []);
    assert.equal(JSON.parse((await apply('enable')).out).error.code, 'review');
    assert.equal(f.queries(), 0);
});

for (const suffix of ['', '.zh-CN']) {
    test(`documented command workflow executes and renders 42 with isolated files (${suffix || 'en'})`, async t => {
        const f = fixture(t), body = pages.get(`docs/EXTENSIONS${suffix}.md`)!;
        await workflow(f, body, 'command');
        const before = snapshot(f.root), unknown = await f.call(['source', 'reviev', 'answer', '--json']);
        assert.equal(unknown.code, 2); assert.equal(JSON.parse(unknown.out).error.code, 'invalid'); assert.deepEqual(snapshot(f.root), before);
        const old = f.values.get('REVIEW_REVISION')!, spec = f.values.get('answer-source.json')!;
        const changed = JSON.parse(readFileSync(spec, 'utf8')); changed.name += ' changed'; writeFileSync(spec, JSON.stringify(changed));
        assert.equal((await f.call(['source', 'edit', 'answer', '--file', spec, '--json'])).code, 0);
        const edited = snapshot(f.root), stale = await f.call(['source', 'enable', 'answer', '--review', old, '--json']);
        assert.equal(stale.code, 2); assert.equal(JSON.parse(stale.out).error.code, 'review'); assert.equal(f.worker.source('answer').enabled, false); assert.deepEqual(snapshot(f.root), edited);
    });
    test(`documented GitHub workflow binds both components and preserves non-success meanings (${suffix || 'en'})`, async t => {
        const f = fixture(t); f.git('init', '--initial-branch=feature/example');
        f.git('-c', 'user.name=Docs Test', '-c', 'user.email=docs@example.invalid', 'commit', '--allow-empty', '-m', 'fixture');
        await workflow(f, pages.get(`docs/EXTENSIONS${suffix}.md`)!, 'github');
        assert.equal(f.worker.source('forge').settings.branch, null);
        assert(f.queries() >= 4);
        for (const [mode, reason, ci] of [['no_checks', 'valid', 'no_checks'], ['no_pr', 'no_pr', undefined], ['account', 'account', undefined], ['identity', 'identity', undefined]] as const) {
            f.result(mode);
            const reply = await f.call(['source', 'refresh', 'forge', '--project', f.project, '--json']), job = JSON.parse(reply.out);
            const failed = mode === 'account' || mode === 'identity';
            assert.equal(reply.code, failed ? 2 : 0, mode); assert.equal(job.state, failed ? 'failed' : 'completed', mode); assert.equal(job.reason, reason, mode);
            const current = f.worker.diagnose('forge', contextFor(f.project));
            assert.equal(current.view.reason, reason, mode);
            if (ci) assert.equal(current.view.fields?.ci, ci);
            else assert.notEqual(current.view.fields?.ci, 'success', mode);
        }
    });
    test(`PowerShell source and setup argv preserve quoted paths (${suffix || 'en'})`, async t => {
        const f = fixture(t);
        await workflow(f, pages.get(`docs/EXTENSIONS${suffix}.md`)!, 'command', true);
        const lines = example(pages.get(`docs/SETUP${suffix}.md`)!, 'setup-powershell', 'powershell').split('\n');
        const before = snapshot(f.root);
        const dry = await f.call(f.line(lines[0]!)); assert([0, 1].includes(dry.code), dry.err);
        assert.deepEqual(snapshot(f.root), before, 'Setup dry-run preserves bytes and modes');
        const nonTty = await f.call(f.line(lines[1]!)); assert.equal(nonTty.code, 2);
        assert.deepEqual(snapshot(f.root), before, 'Non-TTY setup preserves bytes and modes');
    });
    test(`documented third-party replacement preview reports the settings path and preserves the installation (${suffix || 'en'})`, async t => {
        const f = fixture(t);
        const settings = join(f.configDir, 'settings.json');
        writeFileSync(settings, jsonBytes({ statusLine: { type: 'command', command: 'third-party-status-line' } }));
        const before = snapshot(f.root);
        const argv = setupReplacementPreview(pages.get(`docs/SETUP${suffix}.md`)!)
            .map(token => token === '/path with spaces/claude' ? f.configDir : token);
        const reply = await f.call(argv);
        assert.equal(reply.code, 0, reply.err);
        assert(reply.out.includes(settings), reply.out);
        assert.deepEqual(snapshot(f.root), before, 'A replacement preview may only read the fixture');
    });
    for (const base of ['COMPOSITION', 'DRAFT_HISTORY']) test(`documented ${base} review requires exact approval and retains state on conflict (${suffix || 'en'})`, async t => {
        const f = fixture(t), draft = f.configuration.read();
        const display = { ...defaultDisplay(), instances: ['a', 'b', 'c', 'd'].map(id => ({ id, type_id: 'text', text: id, enabled: true, options: defaultItem() })) };
        display.layout = { mode: 'explicit', rows: [['a', 'b'], ['c', 'd']], alignments: [{ id: 'table', columns: [[{ kind: 'instance', id: 'a' }, { kind: 'instance', id: 'c' }], [{ kind: 'instance', id: 'b' }, { kind: 'instance', id: 'd' }]] }] };
        f.configuration.apply({ display, host: draft.host }, draft.revision);
        const baseline: ReadResult = { draft: { display, host: draft.host }, revision: draft.revision, installed: true, installation: {}, backend_version: 'docs-test', capabilities: {} as ReadResult['capabilities'] };
        const editor = new Editor({ catalog: [...ITEMS], options: {} } as DescribeResult, baseline), candidate = copyDraft(baseline.draft);
        candidate.display.instances.splice(1, 1); candidate.display.layout.rows[0] = ['a'];
        for (const key of ['q', 'escape']) {
            assert(editor.applyStructure(candidate));
            changesKey(editor, { key }, 'en', 80, 18);
            assert.deepEqual(editor.draft, baseline.draft); assert.equal(editor.history.undo.length, 0); assert.equal(editor.structureProposal, null);
        }
        assert(editor.applyStructure(candidate)); changesKey(editor, { key: 'a' }, 'en', 80, 18);
        assert.equal(editor.history.undo.length, 1); assert(editor.undo()); assert.deepEqual(editor.draft, baseline.draft);
        f.values.set('INSTANCE_ID', 'b');
        const lines = example(pages.get(`docs/${base}${suffix}.md`)!, 'alignment-review', 'text').split('\n');
        const preview = f.line(lines[0]!), before = snapshot(f.root);
        assert.equal((await f.call(preview.filter(arg => arg !== '--dry-run'))).code, 2); assert.deepEqual(snapshot(f.root), before);
        const review = await f.call(preview); assert.equal(review.code, 0);
        assert.deepEqual(snapshot(f.root), before, 'Not accepting a review leaves bytes/modes unchanged');
        const proposal = JSON.parse(review.out); assert.equal(proposal.repairs.length, 1);
        f.values.set('TARGET_REV', proposal.expected_revision); f.values.set('ALIGNMENT_IDS', proposal.repairs.map((repair: { id: string }) => repair.id).join(','));
        const accept = f.line(lines[1]!);
        assert.equal((await f.call(accept.map(arg => arg === 'table' ? 'other' : arg))).code, 2); assert.deepEqual(snapshot(f.root), before);
        assert.equal((await f.call(accept)).code, 0);
        const saved = f.configuration.read().display; assert.deepEqual(saved.instances.map(node => node.id), ['a', 'c', 'd']); assert.equal(saved.layout.alignments![0]!.columns.length, 1);
        const after = snapshot(f.root); assert.equal((await f.call(accept)).code, 2); assert.deepEqual(snapshot(f.root), after);
    });
}

for (const suffix of ['', '.zh-CN']) {
    test(`documented USER_GUIDE recipes and dry runs execute in isolation (${suffix || 'en'})`, async t => {
        const f = fixture(t), body = pages.get(`docs/USER_GUIDE${suffix}.md`)!;
        f.values.set('statusline.json', join(f.project, 'statusline.json'));
        for (const [id, language] of [
            ['guide-recipes', 'bash'],
            ['guide-context', 'bash'],
            ['guide-preset-import', 'bash'],
            ['guide-language', 'text'],
        ] as const) {
            const lines = example(body, id, language).split('\n').filter(Boolean);
            if (id === 'guide-preset-import')
                assert(lines.every(line => line.includes('--dry-run') || line.includes('config export ')), 'Guide preset/import example must stay dry-run/export-only');
            for (const line of lines) {
                const argv = f.line(line), before = argv.includes('--dry-run') ? snapshot(f.root) : undefined;
                const reply = await f.call(argv);
                assert.equal(reply.code, 0, line + '\n' + reply.out + reply.err);
                if (before) assert.deepEqual(snapshot(f.root), before, 'Documented dry run preserves bytes and modes');
            }
        }
        const refusals = body.match(/`config (apply)`(?: and | 与 )`config (set)`[^\n]*`--dry-run`/u);
        assert(refusals, 'Guide must distinguish commands without dry-run support');
        for (const action of refusals.slice(1)) {
            const before = snapshot(f.root);
            const reply = await f.call(['config', action, ...(action === 'set' ? ['padding', '0'] : []), '--dry-run']);
            assert.equal(reply.code, 2); assert.match(reply.err, /--dry-run/u);
            assert.deepEqual(snapshot(f.root), before, 'Unsupported dry run preserves bytes and modes');
        }
    });
}

for (const suffix of ['', '.zh-CN']) {
    const body = pages.get(`docs/reference/cli${suffix}.md`)!;
    const lines = (id: string) => example(body, id, 'text').split('\n');
    test(`documented separator example matches production rendering (${suffix || 'en'})`, async () => {
        const display = defaultDisplay(), ids = ['model', 'thinking', 'fast-mode', 'context-tokens', 'context-used'];
        display.statusline_language = suffix ? 'zh-CN' : 'en';
        display.use_colors = false;
        display.scope_labels = 'off';
        display.instances = ids.map(id => ({ id, type_id: id, enabled: true, text: null, options: defaultItem() }));
        display.instances.find(node => node.id === 'context-used')!.options.presentation = 'bar';
        display.layout = { mode: 'explicit', rows: [ids] };
        const grouped = editGroup(display, 'main', {
            action: 'create', member_ids: ['context-tokens', 'context-used'], primary_id: 'context-tokens',
        }, () => 'context-block');
        const input = {
            model: { id: 'Sonnet' }, thinking: { enabled: true }, fast_mode: true,
            context_window: { total_input_tokens: 50000, context_window_size: 200000, used_percentage: 25 },
        };
        const env = baseEnvironment(await presentation(display.statusline_language));
        assert.deepEqual(configuredRows(input, grouped, 120, env), lines('cli-semantic-separators'));
    });
    test(`CLI reference sorting and compatible layouts preserve configured disabled instances (${suffix || 'en'})`, async t => {
        const f = fixture(t), initial = f.configuration.read();
        f.configuration.apply({ display: defaultDisplay(), host: initial.host }, initial.revision);
        for (const line of lines('cli-order')) {
            const reply = await f.call(f.line(line)); assert.equal(reply.code, 0, reply.err);
        }
        assert.deepEqual(f.configuration.read().display.instances.filter(n => n.enabled).map(n => n.id), ['git', 'current-dir', 'model-with-effort', 'task-timer']);
        for (const line of lines('cli-layout')) {
            const argv = f.line(line), reply = await f.call(argv); assert.equal(reply.code, 0, reply.err);
            if (argv.includes('explicit')) {
                const display = f.configuration.read().display;
                assert(display.instances.some(node => !node.enabled));
                assert.deepEqual(display.layout.rows.flat(), display.instances.map(node => node.id));
                assert.deepEqual(display.layout.rows[0], ['model', 'current-dir']);
            }
        }
        assert.equal(f.configuration.read().display.layout.mode, 'auto');
    });
    test(`documented shortcut preference formats read without changing storage (${suffix || 'en'})`, async t => {
        const f = fixture(t), path = join(f.configDir, EDITOR_SHORTCUTS_FILENAME);
        for (const scope of ['shared', 'scoped'] as const) {
            const document = shortcutPreferenceExample(body, scope);
            const supplied = Buffer.from(example(body, 'editor-shortcuts-' + scope, 'json') + '\n');
            writeFileSync(path, supplied, { mode: 0o600 });
            const before = snapshot(f.configDir);
            const read = await f.call(['ui'], JSON.stringify({ protocol_version: PROTOCOL_VERSION, operation: 'read_editor_shortcuts', payload: {} }));
            assert.equal(read.code, 0, read.err);
            assert.deepEqual(JSON.parse(read.out), {
                protocol_version: PROTOCOL_VERSION,
                result: { ...document, revision: createHash('sha256').update(supplied).digest('hex'), warning: null },
            });
            assert.deepEqual(snapshot(f.configDir), before, 'Reading shortcut preferences preserves configuration files and modes');
        }
    });
    test(`documented shortcut editing and reviewed transfer use the public CLI (${suffix || 'en'})`, async t => {
        const f = fixture(t), target = join(f.root, 'Target Claude Config');
        const exported = join(f.root, 'Shortcut backup 中文.json');
        const preference = join(f.configDir, EDITOR_SHORTCUTS_FILENAME), targetPreference = join(target, EDITOR_SHORTCUTS_FILENAME);
        f.values.set('/path/to/shortcut config', f.configDir);
        f.values.set('/path/to/target shortcut config', target);
        f.values.set('./shortcut backup.json', exported);
        const command = (line: string, directory: string, ...args: string[]) => {
            const argv = f.line(line);
            assert.deepEqual(argv, ['config', '--config-dir', directory, 'shortcuts', ...args, '--json']);
            return argv;
        };
        const json = async (argv: string[], status = 0) => {
            const reply = await f.call(argv);
            assert.equal(reply.code, status, argv.join(' ') + '\n' + reply.out + reply.err);
            assert.equal(reply.err, '');
            return JSON.parse(reply.out);
        };
        const revision = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
        const protectedFiles = () => ['settings.json', CONFIG_FILENAME].map(name => {
            const file = join(f.configDir, name);
            return [readFileSync(file), statSync(file).mode];
        });
        const initialDisplay = protectedFiles();
        const edit = lines('cli-shortcuts-edit');
        assert.equal(edit.length, 6);
        const initial = snapshot(f.configDir);
        const defaults = await json(command(edit[0]!, f.configDir, 'show', 'save'));
        assert.equal(defaults.revision, null);
        assert.deepEqual(defaults.effective.save.terminal.list, ['Ctrl+S']);
        assert.deepEqual(defaults.effective.save.native.list, ['S']);
        const empty = await json(command(edit[1]!, f.configDir, 'check'));
        assert.equal(empty.valid, true);
        assert.equal(empty.revision, null);
        assert.equal(empty.warning, null);
        const setPreview = await json(command(edit[2]!, f.configDir, 'set', 'save', 'z', '--dry-run', '--expected-revision', 'absent'));
        assert.equal(setPreview.dry_run, true);
        assert.equal(setPreview.changed, true);
        assert.equal(setPreview.expected_revision, null);
        assert.deepEqual(setPreview.bindings, { save: 'Z' });
        assert.deepEqual(snapshot(f.configDir), initial, 'Showing and previewing shortcuts preserve all configuration bytes and modes');
        const saved = await json(command(edit[3]!, f.configDir, 'set', 'save', 'z', '--expected-revision', 'absent'));
        assert.equal(saved.revision, revision(preference));
        await json(command(edit[4]!, f.configDir, 'reset', 'save', '--scope', 'native', '--preset'));
        const scoped = await json(command(edit[5]!, f.configDir, 'show', 'save'));
        assert.deepEqual(scoped.bindings, { save: 'Z', native: { save: null } });
        assert.deepEqual(scoped.effective.save.terminal.list, ['Z']);
        assert.deepEqual(scoped.effective.save.native.list, ['S']);
        assert.deepEqual(protectedFiles(), initialDisplay);

        mkdirSync(target, { mode: 0o700 });
        writeFileSync(targetPreference, example(body, 'editor-shortcuts-shared', 'json') + '\n', { mode: 0o600 });
        const transfer = lines('cli-shortcuts-transfer');
        assert.equal(transfer.length, 4);
        const sourceConfig = snapshot(f.configDir), initialTarget = snapshot(target);
        const exportedResult = await json(command(transfer[0]!, f.configDir, 'export', exported));
        assert.equal(exportedResult.path, exported);
        const backup = readFileSync(exported), backupMode = statSync(exported).mode;
        const exportedDocument = { schema_version: scoped.schema_version, bindings: scoped.bindings };
        assert.deepEqual(JSON.parse(backup.toString('utf8')), exportedDocument);
        const checkArgs = command(transfer[1]!, target, 'check', exported);
        const checked = await json(checkArgs);
        assert.equal(checked.valid, true);
        assert.equal(checked.source_revision, revision(exported));
        const previewArgs = command(transfer[2]!, target, 'import', exported, '--dry-run');
        const review = await json(previewArgs);
        assert.equal(review.dry_run, true);
        assert.equal(review.changed, true);
        assert.equal(review.requires_overwrite, true);
        assert.equal(review.expected_revision, revision(targetPreference));
        assert.equal(review.source_revision, checked.source_revision);
        assert.equal(review.schema_version, exportedDocument.schema_version);
        assert.deepEqual(review.bindings, exportedDocument.bindings);
        for (const argv of [checkArgs, previewArgs]) {
            const reply = await f.call(argv.slice(0, -1));
            assert.equal(reply.code, 0, reply.err);
            assert(reply.out.includes('--source-revision') && reply.out.includes(review.source_revision));
            if (argv === previewArgs) assert.match(reply.out, /\bsave\b[^\n]*→/u);
        }
        assert.deepEqual(snapshot(target), initialTarget, 'Checking and reviewing imports preserve the destination');
        f.values.set('TARGET_REV', review.expected_revision);
        f.values.set('SOURCE_REV', review.source_revision);
        const apply = command(transfer[3]!, target, 'import', exported, '--overwrite',
            '--expected-revision', review.expected_revision, '--source-revision', review.source_revision);
        assert.equal((await json(apply.filter(arg => arg !== '--overwrite'), 2)).error.localization.key, 'shortcuts.cli-overwrite');
        assert.deepEqual(snapshot(target), initialTarget);
        writeFileSync(exported, Buffer.concat([backup, Buffer.from('\n')]));
        assert.equal((await json(apply, 2)).error.localization.key, 'shortcuts.cli-source-changed');
        assert.deepEqual(snapshot(target), initialTarget);
        writeFileSync(exported, backup);
        const committed = await json(apply);
        assert.equal(committed.dry_run, false);
        assert.equal(committed.changed, true);
        assert.equal(committed.revision, revision(targetPreference));
        assert.deepEqual(JSON.parse(readFileSync(targetPreference, 'utf8')), exportedDocument);
        const committedTarget = snapshot(target);
        assert.equal((await json(apply, 2)).error.code, 'configuration_conflict');
        assert.deepEqual(snapshot(target), committedTarget);
        assert.deepEqual(snapshot(f.configDir), sourceConfig, 'Transfer preserves the exported configuration');
        assert.deepEqual(readFileSync(exported), backup, 'Applying an import preserves the source bytes');
        assert.equal(statSync(exported).mode, backupMode);
    });
    test(`documented editor read and CLI icon examples preserve the compatible display format (${suffix || 'en'})`, async t => {
        const f = fixture(t);
        const path = join(f.configDir, CONFIG_FILENAME);
        const expectedDisplay = displayExample(body);
        const supplied = Buffer.from(example(body, 'display-config', 'json') + '\n');
        writeFileSync(path, supplied);
        const mode = statSync(path).mode;
        const request = example(pages.get(`docs/development/contracts${suffix}.md`)!, 'editor-read', 'json');
        const read = await f.call(['ui'], request);
        assert.equal(read.code, 0, read.err);
        const envelope = JSON.parse(read.out) as { protocol_version: number; result: ReadResult };
        assert.equal(envelope.protocol_version, PROTOCOL_VERSION);
        assert.deepEqual(envelope.result.draft.display, expectedDisplay);
        assert.deepEqual(readFileSync(path), supplied);
        assert.equal(statSync(path).mode, mode);

        const commands = lines('cli-icons').map(f.line);
        const instance = ['config', 'instance', 'main', 'set', 'model-with-effort'];
        assert.deepEqual(commands, [
            ['config', 'set', 'icons', 'featured'],
            [...instance, 'icons', 'compact'],
            [...instance, 'icon', '🤖'],
            [...instance, 'icon', 'inherit'],
            [...instance, 'icons', 'inherit'],
        ]);
        const legacy = storageDisplay(defaultDisplay()).schema_version;
        const persistedSchema = () => JSON.parse(readFileSync(path, 'utf8')).schema_version;
        const env = baseEnvironment(await presentation(expectedDisplay.statusline_language));
        const value = 'docs-model';
        const output = () => configuredRows({ model: { id: value } }, f.configuration.read().display, 120, env).map(strip).join('\n');
        const featured = autoIcon('main', 'model-with-effort', 'featured');
        const compact = autoIcon('main', 'model-with-effort', 'compact');
        assert(featured && compact && featured !== compact);
        const change = async (argv: string[], schema: number, text: string) => {
            const reply = await f.call(argv);
            assert.equal(reply.code, 0, reply.err);
            assert.equal(persistedSchema(), schema);
            assert.equal(output(), text);
        };
        assert.equal(persistedSchema(), ICON_DISPLAY_SCHEMA);
        assert.equal(output(), featured + ' ' + value);
        await change(['config', 'set', 'icons', 'legacy'], legacy, value);
        await change(commands[0]!, ICON_DISPLAY_SCHEMA, featured + ' ' + value);
        await change(commands[1]!, ICON_DISPLAY_SCHEMA, compact + ' ' + value);
        await change(commands[2]!, ICON_DISPLAY_SCHEMA, '🤖 ' + value);
        await change(['config', 'set', 'icons', 'legacy'], ICON_DISPLAY_SCHEMA, '🤖 ' + value);
        await change(commands[3]!, ICON_DISPLAY_SCHEMA, compact + ' ' + value);
        await change(commands[4]!, legacy, value);
    });
    test(`documented scope label colors render in the preview and status line (${suffix || 'en'})`, async t => {
        const f = fixture(t);
        const path = join(f.configDir, CONFIG_FILENAME);
        const supplied = Buffer.from(example(body, 'scope-label-style-config', 'json') + '\n');
        writeFileSync(path, supplied);
        const mode = statSync(path).mode;
        const display = displayExample(body, 'scope-label-style-config');
        assert.equal(JSON.parse(supplied.toString()).schema_version, SCOPE_LABEL_STYLE_SCHEMA);
        const { text, foreground, background } = display.scope_label_style;
        assert(text && foreground && background);
        const draft = { display, host: f.configuration.read().host };
        const reply = await f.call(['ui'], JSON.stringify({ protocol_version: PROTOCOL_VERSION, operation: 'preview', payload: { draft, width: 120 } }));
        assert.equal(reply.code, 0, reply.err);
        const preview = JSON.parse(reply.out).result as PreviewResult;
        const rendered = await render(() => JSON.stringify({ model: { id: 'docs-model' } }), { configDir: f.configDir }, false, '124');
        const firstRows: Span[][] = [preview.main[0] ?? [], rowSpans(rendered.split('\n')[0]!)];
        for (const row of firstRows) {
            const label: Span | undefined = row.find(span => span.text.includes(text));
            assert.deepEqual(label?.foreground, { kind: 'rgb', value: foreground });
            assert.deepEqual(label?.background, { kind: 'rgb', value: background });
        }
        assert.deepEqual(readFileSync(path), supplied);
        assert.equal(statSync(path).mode, mode);
    });
    test(`CLI reference separates user defaults from project Profiles across reset (${suffix || 'en'})`, async t => {
        const f = fixture(t), profiles = new ProfileService(f.configuration);
        let library: Buffer | undefined, resolutions = 0;
        for (const line of lines('cli-profile-target')) {
            const argv = f.line(line), reply = await f.call(argv); assert.equal(reply.code, 0, reply.err);
            if (argv[1] === 'show') {
                const current = JSON.parse(reply.out); assert.equal(current.scope, 'user');
                assert.deepEqual(current.display.instances.filter((n: {enabled: boolean}) => n.enabled).map((n: {id: string}) => n.id), ['current-dir']);
                library = readFileSync(join(f.configDir, 'claude-statusline-profiles.json'));
            }
            if (argv.includes('resolve')) {
                resolutions++; assert.equal(JSON.parse(reply.out).profile_name, 'Work');
                const target = profiles.readTarget({ kind: 'project', path: f.project });
                assert.deepEqual(target.display.instances.filter(n => n.enabled).map(n => n.id), ['model']);
            }
            if (argv[1] === 'reset') {
                assert(library); assert.deepEqual(readFileSync(join(f.configDir, 'claude-statusline-profiles.json')), library);
                assert(!existsSync(join(f.configDir, 'claude-statusline.json')));
            }
        }
        assert.equal(resolutions, 2);
        writeFileSync(f.values.get('input.json')!, JSON.stringify({cwd:f.project,model:{id:'docs-model'}}));
        const before = snapshot(f.root), diagnosed = await f.call(f.line(lines('cli-diagnose')[0]!));
        assert.equal(diagnosed.code, 0, diagnosed.err); assert.equal(JSON.parse(diagnosed.out).configuration.profile_name, 'Work');
        assert.deepEqual(snapshot(f.root), before);
        writeFileSync(join(f.configDir, 'claude-statusline.json'), '{');
        const corrupted = snapshot(f.root), rendered = await f.call(['render'], JSON.stringify({cwd:f.project}));
        assert.equal(rendered.code, 0); assert.equal(rendered.out, '', 'The bound model-only Profile remains selected, rather than default directory/Git items');
        assert.equal((await f.call(['config', 'show', '--json'])).code, 2);
        assert.deepEqual(snapshot(f.root), corrupted, 'Fallback rendering and failed inspection preserve the invalid file');
    });
    for (const kind of ['style', 'group']) test(`CLI ${kind} reuse example enforces reviewed source and target revisions (${suffix || 'en'})`, async t => {
        const f = fixture(t), commands = lines('cli-' + kind + '-reuse');
        for (const line of commands.slice(0, -1)) {
            const argv = f.line(line);
            if (['import', 'export'].includes(argv[1]!)) assert.equal(argv[2], f.values.get('source.json'), 'Transfer stays inside the fixture');
            const before = snapshot(f.root), reply = await f.call(argv); assert.equal(reply.code, 0, reply.err);
            if (argv.includes('--dry-run')) {
                assert.deepEqual(snapshot(f.root), before);
                const review = JSON.parse(reply.out); assert.deepEqual(review.blocked, []);
                f.values.set('TARGET_REV', review.expected_revision); f.values.set('SOURCE_REV', review.source_revision);
            }
        }
        const commit = () => f.line(commands.at(-1)!);
        assert.equal(commit()[2], f.values.get('source.json'));
        const source = f.values.get('source.json')!, original = readFileSync(source), modified = JSON.parse(original.toString('utf8'));
        modified.draft.display.theme = 'dark'; writeFileSync(source, JSON.stringify(modified));
        let before = snapshot(f.root), reply = await f.call(commit());
        assert.equal(reply.code, 2); assert.deepEqual(snapshot(f.root), before, 'Changed source refuses without touching bytes or modes');
        writeFileSync(source, original);
        assert.equal((await f.call(['config', 'set', 'colors', 'on'])).code, 0);
        before = snapshot(f.root); reply = await f.call(commit());
        assert.equal(reply.code, 2); assert.deepEqual(snapshot(f.root), before, 'Changed target refuses without touching bytes or modes');
        const preview = f.line(commands.at(-2)!), reviewed = await f.call(preview); assert.equal(reviewed.code, 0, reviewed.err);
        assert.deepEqual(snapshot(f.root), before);
        const review = JSON.parse(reviewed.out); f.values.set('TARGET_REV', review.expected_revision); f.values.set('SOURCE_REV', review.source_revision);
        reply = await f.call(commit()); assert.equal(reply.code, 0, reply.err);
        const display = f.configuration.read().display;
        if (kind === 'style') {
            assert.equal(display.instances.find(n => n.id === 'current-dir')!.options.foreground, '#123456');
            assert.equal(display.instances.find(n => n.id === 'model')!.options.foreground, null);
        } else {
            const mappings = JSON.parse(reply.out).mappings;
            assert.deepEqual(display.instances.map(n => n.type_id), ['model', 'current-dir', 'model', 'current-dir']);
            assert.deepEqual(display.groups[0]!.member_ids, [mappings.instances.model, mappings.instances['current-dir']]);
            assert.equal(display.groups[0]!.primary_id, mappings.instances.model);
            assert.notEqual(mappings.instances.model, 'model');
        }
    });
    test(`CLI recovery preview, diagnosis and task JSON retain report and failure boundaries (${suffix || 'en'})`, async t => {
        const f = fixture(t), recovery = f.line(lines('cli-recover')[0]!);
        assert.deepEqual(recovery, ['recover', '--dry-run']);
        let before = snapshot(f.root), reply = await f.call(recovery); assert.equal(reply.code, 0, reply.err);
        assert(reply.out.trim()); assert.deepEqual(snapshot(f.root), before);
        writeFileSync(f.values.get('input.json')!, JSON.stringify({model:{id:'docs-model'}}));
        const diagnose = f.line(lines('cli-diagnose')[0]!); assert.equal(diagnose[2], f.values.get('input.json'));
        before = snapshot(f.root); reply = await f.call(diagnose); assert.equal(reply.code, 0, reply.err);
        assert.equal(JSON.parse(reply.out).source, f.values.get('input.json')); assert.deepEqual(snapshot(f.root), before);
        reply = await f.call(diagnose.map(arg => arg === f.values.get('input.json') ? '-' : arg), '{');
        assert.equal(reply.code, 2); assert.equal(JSON.parse(reply.out).error.code, 'invalid_json'); assert.deepEqual(snapshot(f.root), before);
        const task = f.line(lines('cli-task')[0]!); assert.deepEqual(task, ['task', 'show', '--session-id', 'docs-session', '--json']);
        reply = await f.call(task); assert.equal(reply.code, 0, reply.err);
        const details = JSON.parse(reply.out); assert.equal(details.version, 1); assert.equal(details.prompt_id, null); assert(details.limitations.includes('no_current_task'));
        reply = await f.call(task.filter(arg => !['--session-id', 'docs-session'].includes(arg)));
        assert.equal(reply.code, 2); assert.equal(JSON.parse(reply.out).error.code, 'invalid_request'); assert.deepEqual(snapshot(f.root), before);
        assert.equal(f.worker.jobs().length, 0);
    });
    test(`documented layout migration previews the destination without writing (${suffix || 'en'})`, async t => {
        const f = fixture(t);
        const [line, ...extra] = lines('cli-migrate-layout');
        assert(line);
        assert.deepEqual(extra, []);
        const args = f.line(line);
        assert.deepEqual(args, ['migrate', '--dry-run', '--json']);
        const before = snapshot(f.root);
        const reply = await f.call(args);
        assert.equal(reply.code, 0, reply.err + reply.out);
        assert.equal(reply.err, '');
        const report = JSON.parse(reply.out) as {
            schema_version: number; config_dir: string; from: string; to: string; dry_run: boolean;
            expected_revision: string; conflicts: string[];
            entries: Array<{ role: string; source: string; target: string; action: string }>;
        };
        assert.equal(report.schema_version, 1);
        assert.equal(report.dry_run, true);
        assert.equal(report.from, 'legacy');
        assert.equal(report.to, 'current');
        assert.equal(resolvedPath(report.config_dir), resolvedPath(f.configDir));
        assert.deepEqual(report.conflicts, []);
        assert.match(report.expected_revision, /^[a-f0-9]{64}$/u);
        const display = report.entries.find(entry => entry.role === 'display');
        assert(display);
        assert.equal(display.action, 'copy');
        assert.equal(display.source, join(report.config_dir, roleRelative('display', 'legacy')));
        assert.equal(display.target, join(report.config_dir, roleRelative('display', 'current')));
        assert.deepEqual(snapshot(f.root), before, 'Preview preserves paths, bytes and permissions');
    });
    test(`documented ordinary restore preserves state during review and rejects stale confirmation (${suffix || 'en'})`, async t => {
        const f = fixture(t);
        const [list, preview, confirm] = storageRestoreExample(body);
        const display = join(f.configDir, roleRelative('display', 'legacy'));
        const original = readFileSync(display);
        const originalMode = statSync(display).mode;
        assert.equal((await f.call(['config', 'set', 'colors', 'on'])).code, 0);
        assert.equal(f.configuration.read().display.use_colors, true);
        const before = snapshot(f.root);
        const listed = await f.call(f.line(list!));
        assert.equal(listed.code, 0, listed.err);
        assert.equal(listed.err, '');
        const inventory: StorageInventory = JSON.parse(listed.out);
        assert.equal(inventory.version, 1);
        assert.equal(resolvedPath(inventory.config_dir), resolvedPath(f.configDir));
        const row = inventory.rows.find(entry => entry.kind === 'backup' && entry.restorable);
        assert(row, 'Expected the backup from changing the display');
        assert.match(row.id, /^legacy:cli-config-/u);
        f.values.set('BACKUP_ID', row.id);
        const inspect = async () => {
            const saved = snapshot(f.root);
            const result = await f.call(f.line(preview!));
            assert.equal(result.code, 0, result.out + result.err);
            assert.equal(result.err, '');
            const review: BackupRestoreReview = JSON.parse(result.out);
            assert.equal(review.id, row.id);
            assert.match(review.revision, /^[a-f0-9]{64}$/u);
            const file = review.files.find(entry => entry.role === 'display');
            assert(file);
            assert.equal(file.state, 'before');
            assert.equal(file.action, 'replace');
            assert.equal(file.proposed, createHash('sha256').update(original).digest('hex'));
            assert.deepEqual(snapshot(f.root), saved);
            return review.revision;
        };
        f.values.set('STORAGE_REVISION', await inspect());
        assert.deepEqual(snapshot(f.root), before, 'Inventory and preview preserve bytes and permissions');
        assert.equal((await f.call(['config', 'set', 'directory-style', 'basename'])).code, 0);
        const changed = snapshot(f.root);
        const stale = await f.call(f.line(confirm!));
        assert.equal(stale.code, 2);
        assert.equal(JSON.parse(stale.out).error.code, 'configuration_conflict');
        assert.deepEqual(snapshot(f.root), changed, 'Stale confirmation preserves intervening writes and backups');
        f.values.set('STORAGE_REVISION', await inspect());
        const applied = await f.call(f.line(confirm!));
        assert.equal(applied.code, 0, applied.out + applied.err);
        assert.equal(applied.err, '');
        const result: StorageActionResult = JSON.parse(applied.out);
        assert.equal(result.action, 'restore');
        assert.equal(result.id, row.id);
        assert.equal(result.changed, true);
        assert(result.backup_dir && existsSync(result.backup_dir));
        assert.deepEqual(readFileSync(display), original);
        assert.equal(statSync(display).mode, originalMode);
    });
    test(`documented reviewed user-default save preserves the active project Profile (${suffix || 'en'})`, async t => {
        const f = fixture(t);
        const [show, apply, ...extra] = lines('cli-config-target-review');
        assert(show && apply);
        assert.deepEqual(extra, []);
        const initial = f.configuration.read();
        const profiles = new ProfileService(f.configuration);
        profiles.mutate({ action: 'save', expected_revision: profiles.read().revision,
            name: 'Docs Profile', bind_path: f.project, display: { ...initial.display, directory_style: 'full' } });
        const library = join(f.configDir, roleRelative('profiles', 'legacy'));
        const originalLibrary = readFileSync(library);
        assert.deepEqual(f.line(show), ['config', 'show', '--target-summary', '--project', f.project, '--json']);
        async function inspect() {
            const before = snapshot(f.root);
            const result = await f.call(f.line(show!));
            assert.equal(result.code, 0, result.out + result.err);
            const { target_summary: target, review_revision: revision } = JSON.parse(result.out);
            assert.equal(target.editing.target.kind, 'user');
            assert.equal(resolvedPath(target.project.path), resolvedPath(f.project));
            assert.equal(target.project.profile_name, 'Docs Profile');
            assert.match(revision, /^[a-f0-9]{64}$/u);
            assert.deepEqual(snapshot(f.root), before, 'Reading the target summary leaves storage intact');
            f.values.set('REVIEW_REVISION', revision);
            const argv = f.line(apply!);
            assert.deepEqual(argv, ['config', 'apply', '--project', f.project, '--expected-revision', revision,
                '--items', 'model-with-effort', '--colors', 'off', '--palette', 'default', '--directory-style', 'basename',
                '--separator-style', 'classic', '--padding', '0', '--refresh-interval', '1', '--hide-vim-mode-indicator', 'off']);
            return argv;
        }
        const stale = await inspect();
        assert.equal((await f.call(['config', 'set', 'colors', 'on'])).code, 0);
        const changed = snapshot(f.root), refused = await f.call(stale);
        assert.equal(refused.code, 2);
        assert.deepEqual(snapshot(f.root), changed);
        const updated = await f.call(await inspect());
        assert.equal(updated.code, 0, updated.err);
        assert.equal(f.configuration.read().display.directory_style, 'basename');
        assert.equal(profiles.readTarget({ kind: 'project', path: f.project }).display.directory_style, 'full');
        assert.deepEqual(readFileSync(library), originalLibrary);
    });
    test(`documented diagnostic reports keep stable findings and redact local evidence (${suffix || 'en'})`, async t => {
        const f = fixture(t);
        const [local, share, input, ...extra] = lines('cli-diagnostic-redaction');
        assert(local && share && input);
        assert.deepEqual(extra, []);
        const runtime = join(f.root, 'private-runtime-fixture');
        const captured = f.values.get('statusline-input.json')!;
        writeFileSync(runtime, 'runtime must be a directory', { mode: 0o600 });
        process.env.CLAUDE_STATUSLINE_RUNTIME_DIR = runtime;
        const model = 'docs-private-model';
        writeFileSync(captured, JSON.stringify({ cwd: f.project, model: { id: model } }), { mode: 0o600 });
        const argv = [f.line(local), f.line(share), f.line(input)];
        assert.deepEqual(argv, [
            ['doctor', '--json'],
            ['doctor', '--redact'],
            ['diagnose', '--input', captured, '--input-only', '--width', '80', '--redact'],
        ]);
        const before = snapshot(f.root);
        async function report(args: string[], status: number, command: 'doctor' | 'diagnose', redacted: boolean) {
            const reply = await f.call(args);
            assert.equal(reply.code, status, reply.out + reply.err);
            assert.equal(reply.err, '');
            const diagnostic: DiagnosticReport = JSON.parse(reply.out).diagnostics;
            assert.equal(diagnostic.schema_version, DIAGNOSTIC_REPORT_VERSION);
            assert.equal(diagnostic.command, command);
            assert.equal(diagnostic.redacted, redacted);
            if (redacted) {
                for (const privateValue of [runtime, captured, f.project, model]) {
                    assert(!reply.out.includes(JSON.stringify(privateValue).slice(1, -1)), 'Shared report leaked a fixture value');
                }
                assert(diagnostic.checks.every(check => check.target.path === undefined && check.evidence.details === undefined));
            }
            assert.deepEqual(snapshot(f.root), before, 'These probes leave no lasting fixture edits');
            return diagnostic;
        }
        const inspected = await report(argv[0]!, 1, 'doctor', false);
        const failure = inspected.checks.find(check => check.severity === 'error' && check.target.path !== undefined &&
            resolvedPath(check.target.path) === resolvedPath(runtime));
        assert(failure && failure.next_action);
        assert.equal(failure.code, 'storage_not_directory');
        assert.equal(failure.target.role, 'runtime-root');
        const redacted = await report(argv[1]!, 1, 'doctor', true);
        assert(redacted.checks.some(check => check.code === failure.code && check.severity === 'error'));
        const diagnosed = await report(argv[2]!, 0, 'diagnose', true);
        assert(diagnosed.checks.some(check => check.code === 'input_accepted'));
    });
    test(`documented preference repair previews the exact replacement without writing (${suffix || 'en'})`, async t => {
        const f = fixture(t), path = join(f.configDir, NATIVE_FILENAME);
        writeFileSync(path, '{damaged preference', { mode: 0o600 });
        const [line, ...extra] = lines('cli-repair-preference');
        assert(line);
        assert.deepEqual(extra, []);
        const preview = f.line(line);
        assert.deepEqual(preview, ['recover', '--repair-preference', 'native-editor', '--dry-run']);
        const before = snapshot(f.root), reply = await f.call(preview);
        assert.equal(reply.code, 0, reply.err);
        assert.equal(reply.err, '');
        assert(reply.out.includes(path));
        assert(reply.out.includes(join(f.configDir, 'backups', 'statusline')));
        assert.match(reply.out, /"native_editor": false/u);
        assert.match(reply.out, /--expected-revision [a-f0-9]{64} --yes/u);
        assert(!reply.out.includes('--dry-run'), 'The printed command applies the reviewed repair');
        assert.deepEqual(snapshot(f.root), before, 'Preview preserves paths, bytes and permissions');
    });
    test(`documented local JSON source can publish subagent observation caches (${suffix || 'en'})`, async t => {
        const f = fixture(t), source = JSON.parse(example(pages.get(`docs/EXTENSIONS${suffix}.md`)!, 'local-source', 'json'));
        const input = f.values.get('/absolute/path/queue.json')!, definition = join(f.project, 'queue-source.json');
        source.settings.path = input; writeFileSync(definition, JSON.stringify(source));
        writeFileSync(input, JSON.stringify({value:42, observed_at:new Date().toISOString()}));
        const payload = JSON.stringify({cwd:f.project,columns:120,tasks:[{id:'agent',name:'Audit',status:'running',startTime:Date.now()-1000}]}), before = snapshot(f.root);
        assert.equal((await f.call(['render-subagents'], payload)).code, 0); assert.deepEqual(snapshot(f.root), before);
        assert.equal((await f.call(['source', 'add', 'queue', '--file', definition, '--json'])).code, 0);
        const reviewed = await f.call(['source', 'review', 'queue', '--json']); assert.equal(reviewed.code, 0);
        assert.equal((await f.call(['source', 'enable', 'queue', '--review', JSON.parse(reviewed.out).review_revision, '--json'])).code, 0);
        const added = await f.call(['config', 'instance', 'subagent', 'add', 'external-value']); assert.equal(added.code, 0);
        const id = added.out.trim().split(/\r?\n/u).at(-1)!;
        assert.equal((await f.call(['source', 'bind', 'queue', '--instance', id, '--scope', 'subagent', '--json'])).code, 0);
        const observations = join(f.configDir, 'statusline_runtime', 'sources', 'observations'); assert(!existsSync(observations));
        const reply = await f.call(['render-subagents'], payload); assert.equal(reply.code, 0); assert.match(JSON.parse(reply.out).content, /42/u);
        const files = readdirSync(observations); assert.equal(files.length, 1);
        const stored = JSON.parse(readFileSync(join(observations, files[0]!), 'utf8'));
        assert.equal(stored.current.state, 'valid'); assert.equal(stored.current.value, 42);
        assert.equal(f.worker.jobs().length, 0); assert.equal(f.queries(), 0);
        assert.equal((await f.call(['config', 'set', 'subagent-statusline', 'off'])).code, 0);
        const disabled = snapshot(f.root), hidden = await f.call(['render-subagents'], payload);
        assert.equal(hidden.code, 0); assert.equal(hidden.out, ''); assert.deepEqual(snapshot(f.root), disabled);
    });
}
