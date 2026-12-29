import * as fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { LEGACY_DISPLAY_SCHEMA } from '@fbincon/statusline-core/config/display';
import { PRIVATE_FILE_MODE } from '@fbincon/statusline-core/config/file-rules';
import { SOURCE_FILENAME } from '@fbincon/statusline-core/extensions/model';
import { layoutPath } from '@fbincon/statusline-cli/config/layout';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { claudeLaunch } from '@fbincon/statusline-platform/commands';
import { installCandidate, officialEnvironment } from './package.js';
import { openPty } from './test/pty.js';
import { Capture, checkedItemClick, selectedInFrame } from './capture.js';
import { taskFixture } from '../../acceptance/task-fixture.js';
if (process.platform === 'win32')
    throw new Error('This local host interaction probe uses the POSIX PTY; Windows has native console acceptance');
const reportPath = resolve(process.argv[2] ?? 'dist/validation/typescript-migration/ts-04/04-e/host-smoke.json');
fs.mkdirSync(dirname(reportPath), { recursive: true });
const f = installCandidate(), host = claudeLaunch(process.env.TS05_CLAUDE);
const hostVersion = spawnSync(host.executable, [...host.args, '--version'], { encoding: 'utf8', timeout: 10000 });
const version = hostVersion.status === 0 ? hostVersion.stdout.match(/(\d+)\.(\d+)\.(\d+)/u)?.slice(1).map(Number) : null;
const config = join(f.temporary, 'host-config'), project = join(f.temporary, 'project 中文 &'), receipt = join(f.temporary, 'backend.jsonl'), shim = join(f.temporary, 'backend-entry.mjs');
const session = randomUUID();
let p: ReturnType<typeof openPty> | undefined, report: Record<string, unknown> = { status: 'unverified', model_calls: 0 };
try {
    if (!version || version[2]! < 289)
        throw new Error('The free local host probe needs both supported Mods');
    fs.mkdirSync(config);
    fs.mkdirSync(project);
    fs.writeFileSync(join(config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark', projects: { [project]: { hasTrustDialogAccepted: true } } }));
    const main = pathToFileURL(join(f.modules, 'statusline-cli/dist/src/main.js')).href;
    fs.writeFileSync(shim, `import fs from 'node:fs';
import {main} from ${JSON.stringify(main)};
const args = process.argv.slice(2);
const raw = ['ui', 'runtime', 'render', 'render-subagents', 'hook', 'slash-hook'].includes(args[0]) ? fs.readFileSync(0, 'utf8') : '';
let operation = null, preset, taskSession;
try {
    const request = JSON.parse(raw);
    operation = request.operation ?? null;
    preset = operation === 'preset' ? request.payload?.preset : undefined;
    taskSession = operation === 'task_details' ? request.payload?.session_id === ${JSON.stringify(session)} : undefined;
} catch { /* Only JSON requests have operations. */ }
const record = event => fs.appendFileSync(${JSON.stringify(receipt)}, JSON.stringify({argv: args, operation, preset, taskSession, ...event}) + '\\n', {mode: 0o600});
record({phase: 'request'});
process.exitCode = await main(args, {launch: {executable: process.execPath, args: [${JSON.stringify(shim)}]}, hostVersion: () => ${JSON.stringify(version)}, stdin: () => raw});
record({phase: 'complete', status: process.exitCode});
`);
    const request = join(f.temporary, 'host-request.json'), driver = join(f.temporary, 'prepare-host.mjs');
    fs.writeFileSync(request, JSON.stringify({ host, version, launch: { executable: f.node, args: [shim] } }));
    fs.copyFileSync(fileURLToPath(new URL('./test/installed-driver.js', import.meta.url)), driver);
    const env = { ...officialEnvironment(f), CLAUDE_CONFIG_DIR: config, HOME: f.temporary, USERPROFILE: f.temporary };
    delete (env as NodeJS.ProcessEnv).CLAUDECODE;
    const prepared = spawnSync(f.node, [driver, f.modules, 'prepare-host', config, join(f.temporary, 'prepared.json'), request], { cwd: project, env, encoding: 'utf8', timeout: 180000 });
    if (prepared.status !== 0)
        throw new Error(prepared.stderr);
    const sourceSpec = join(f.temporary, 'source-spec.json');
    fs.writeFileSync(sourceSpec, JSON.stringify({name:'Sample local source',kind:'json',settings:{path:join(project,'explicit.json')}}));
    const added = spawnSync(f.node,[shim,'source','add','sample','--file',sourceSpec],{cwd:project,env,encoding:'utf8',timeout:30000});
    if (added.status !== 0) throw new Error('Source fixture creation failed: '+added.stderr);
    const sources = layoutPath(config, SOURCE_FILENAME), originalSources = fs.readFileSync(sources), sourceMode = fs.statSync(sources).mode;
    p = openPty(config, 120, 36, env, 'en', { executable: host.executable, args: [...host.args, '--session-id', session, '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}'], cwd: project });
    let offset = 0, confirmed = false, sent = false;
    let sourceStep: 'focus' | 'list' | 'actions' | 'review' | 'return-actions' | 'return-list' | 'editor' | 'done' = 'focus';
    let quickOpened = false, quickSelected = false, quickReviewed = false, quickStaged = false, saved = false, taskRendered = false;
    let task: ReturnType<typeof taskFixture> | undefined;
    const dailyLabel = t('presets.daily-development', 'en'), quotaLabel = t('presets.quota-watch', 'en');
    const screen = new Capture(120, 36);
    let byteOffset = 0;
    const start = Date.now();
    let records: {
        argv: string[];
        operation: string | null;
        preset?: string;
        taskSession?: boolean;
        phase?: string;
        status?: number;
    }[] = [];
    const completed = (operation: string) => records.some(row => row.operation === operation && row.phase === 'complete' && row.status === 0);
    while (Date.now() - start < 40000 && p.child.exitCode === null) {
        const bytes = p.captured(), output = bytes.toString('utf8'), next = output.slice(offset);
        screen.feed(bytes.subarray(byteOffset)); byteOffset = bytes.length;
        const visible = screen.buffer.map(row => row.map(cell => cell.data).join('')).join('\n');
        offset = output.length;
        if (next.includes('\x1b[6n'))
            p.send('\x1b[1;1R');
        if (!confirmed && output.includes('ANTHROPIC_API_KEY')) {
            p.send('\x1b[A\r');
            confirmed = true;
        }
        if (!sent && Date.now() - start > 5000) {
            p.send('/statusline-configure-native\r');
            sent = true;
        }
        const log = fs.existsSync(receipt) ? fs.readFileSync(receipt, 'utf8') : '';
        records = log.slice(0, log.lastIndexOf('\n') + 1).split('\n').filter(Boolean).map(line => JSON.parse(line));
        const focus = sourceStep === 'focus' && visible.includes('Click') ? checkedItemClick(screen.buffer) : null;
        const reviewSelected = selectedInFrame(screen, t('sources.review', 'en'));
        const sourceList = visible.includes(t('sources.title', 'en')) && visible.includes('Sample local source');
        if (focus && records.some(row => row.argv[0] === 'ui' && row.operation === 'preview')) {
            p.send(focus);
            await new Promise(resolve => setTimeout(resolve, 200));
            p.send('\x19');
            sourceStep = 'list';
        } else if (sourceStep === 'list' && sourceList && completed('sources_read')) {
            p.send('\r');
            sourceStep = 'actions';
        } else if (sourceStep === 'actions' && reviewSelected) {
            // A disabled source opens on Review. Do not navigate by a fixed
            // menu index or confirm the subsequent permission prompt.
            p.send('\r');
            sourceStep = 'review';
        } else if (sourceStep === 'review' && visible.includes(t('sources.review_title', 'en')) && completed('source_review')) {
            fs.writeFileSync(reportPath.replace(/\.json$/u, '.sources.cells.json'), JSON.stringify({
                columns: 120, rows: 36, cells: screen.buffer, terminal_foreground: '#d8dee9', terminal_background: '#171a1f',
            }));
            p.send('\x07');
            sourceStep = 'return-actions';
        } else if (sourceStep === 'return-actions' && reviewSelected) {
            p.send('\x07');
            sourceStep = 'return-list';
        } else if (sourceStep === 'return-list' && sourceList && !reviewSelected) {
            p.send('\x07');
            sourceStep = 'editor';
        } else if (sourceStep === 'editor' && checkedItemClick(screen.buffer)) {
            p.send('\x0f');
            sourceStep = 'done';
        }
        if (sourceStep === 'done' && !quickOpened && completed('profiles_read') && visible.includes(t('profiles.title', 'en'))) {
            // Escape releases the native Client focus; Ctrl+G closes its overlay.
            p.send('\x07');
            await new Promise(resolve => setTimeout(resolve, 200));
            p.send('\x10');
            quickOpened = true;
        }
        if (quickOpened && !quickSelected && selectedInFrame(screen, dailyLabel)) {
            p.send('\x1b[C\x1b[C');
            quickSelected = true;
        }
        if (quickSelected && !quickReviewed && selectedInFrame(screen, quotaLabel) &&
            records.some(row => row.operation === 'preset' && row.preset === 'quota-watch' && row.phase === 'complete' && row.status === 0)) {
            p.send('\r');
            quickReviewed = true;
        }
        if (quickReviewed && !quickStaged && selectedInFrame(screen, t('quick.fine_tune', 'en'))) {
            p.send('\r');
            quickStaged = true;
        }
        if (quickStaged && !saved && visible.includes(t('preset.staged', 'en', { preset: quotaLabel, save: 'S' }))) {
            p.send('f');
            saved = true;
        }
        if (saved && !task && !visible.includes('Configure Status Line') && completed('apply')) {
            // Give this isolated host session a known completed task without
            // sending a prompt. Verify both its visible result and read-only use.
            task = taskFixture(config, session);
            p.send('/statusline-task\r');
        }
        taskRendered = !!task && visible.includes(t('task.viewer.following', 'en', { value: 'captured-task' })) &&
            visible.includes(t('task.value.completed', 'en')) && visible.includes(t('task.overview.elapsed', 'en', { value: '2.0s' })) &&
            records.some(row => row.operation === 'task_details' && row.taskSession && row.phase === 'complete' && row.status === 0);
        if (taskRendered && records.some(row => row.argv[0] === 'runtime'))
            break;
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    const commands = [...new Set(records.map(row => row.argv[0]))], operations = [...new Set(records.filter(row => row.argv[0] === 'ui').map(row => row.operation))];
    const display = layoutPath(config, 'claude-statusline.json');
    const savedDisplay = fs.existsSync(display) ? JSON.parse(fs.readFileSync(display, 'utf8')) : null;
    const completeSchemeSaved = savedDisplay?.schema_version === LEGACY_DISPLAY_SCHEMA && savedDisplay.theme === 'terminal'
        && JSON.stringify(savedDisplay.layout.rows[0]) === JSON.stringify(['context-used', 'five-hour-limit', 'weekly-limit']);
    const sourcesPreserved = !operations.includes('sources_apply') && fs.readFileSync(sources).equals(originalSources) && fs.statSync(sources).mode === sourceMode;
    const taskPreserved = !!task && fs.readFileSync(task.path).equals(task.bytes) &&
        (fs.statSync(task.path).mode & 0o777) === PRIVATE_FILE_MODE;
    const passed = taskRendered && taskPreserved && sourcesPreserved && commands.includes('runtime') &&
        ['apply', 'profiles_read', 'preset', 'task_details', 'sources_read', 'source_review'].every(completed) && completeSchemeSaved;
    report = {
        status: passed ? 'pass' : 'unverified', host: version, source: f.packed.source, tarball_sha256: f.packed.sha256,
        installed_resources: true, real_host_commands: commands, native_operations: operations, source_registry_preserved: sourcesPreserved,
        display_saved: fs.existsSync(display), complete_scheme_saved: completeSchemeSaved, task_pane_rendered: taskRendered,
        synthetic_task_preserved: taskPreserved, model_calls: 0, credentials: 'synthetic key and unreachable loopback API',
        physical_visual_acceptance: false,
    };
    fs.writeFileSync(reportPath.replace(/\.json$/u, '.terminal.bin'), p.captured());
    fs.writeFileSync(reportPath.replace(/\.json$/u, '.cells.json'), JSON.stringify({ columns: 120, rows: 36, cells: screen.buffer,
        terminal_foreground: '#d8dee9', terminal_background: '#171a1f' }) + '\n');
    if (report.status !== 'pass')
        throw new Error('Installed host interaction is unverified; inspect private terminal capture');
}
catch (error) {
    report.error = String(error);
    process.exitCode = 1;
}
finally {
    if (p) {
        try {
            process.kill(-p.child.pid!, 'SIGTERM');
        }
        catch { /* Already ended. */ }
        const stop = Date.now() + 2000;
        while (p.child.exitCode === null && Date.now() < stop) {
            p.captured();
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        try {
            process.kill(-p.child.pid!, 'SIGKILL');
        }
        catch { /* Already ended. */ }
        await p.close();
    }
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
    f.cleanup();
}
console.log(JSON.stringify({ status: report.status, commands: report.real_host_commands, operations: report.native_operations, error: report.error }));
