import { PROTOCOL_VERSION } from '@fbincon/statusline-core/contracts/ui';
import { VERSION } from '@fbincon/statusline-core/release';
import { CONFIG_FILENAME, ICON_DISPLAY_SCHEMA, LEGACY_DISPLAY_SCHEMA, SCHEMA_VERSION, SCOPE_LABEL_STYLE_SCHEMA, defaultDisplay, storageDisplay } from '@fbincon/statusline-core/config/display';
import { LANGUAGES } from '@fbincon/statusline-core/i18n/registry';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { strip } from '@fbincon/statusline-core/rendering/layout';
import { displayWidth } from '@fbincon/statusline-core/unicode/index';
import { layoutOf, layoutPath } from '@fbincon/statusline-cli/config/layout';
import { before, after } from 'node:test';
import { admitInstalledCommand } from '../../../acceptance/installed-admission.js';
import { installedCase as test } from '../../../acceptance/installed-case.js';
import { phaseSync } from '../../../acceptance/installed-supervisor.js';
import { APPEARANCE_CASE, appearancePhase, HISTORY_CASE, includesInstalledCase, LANGUAGE_CASE, physicalSelection } from '../../../acceptance/installed-plan.js';
import { verifyCandidate } from '../../../build/verify.js';
import { prepareWindowsPowerShell } from '../../../acceptance/windows-shell.js';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { join, dirname, delimiter } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync, execFileSync } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
import { installCandidate, PACKAGE } from '../package.js';
import { repoRoot, sourceHashes } from '../../ts-03/common.js';
import { mainPowerlineBaseline } from '../../ts-03/appearance-compatibility.js';
import { openPty } from './pty.js';
import { editorJourneys, installedEditorJourney } from './installed-editor-journey.js';
import { installedPreferenceRepair, installedSkillRepair, installedWriteProtection } from './installed-file-protection.js';
import { installedStorageRecovery } from './installed-storage-recovery.js';
import { installedDiagnostics } from './installed-diagnostics.js';
import { installedTaskEvidence, taskRefreshPty } from './task-refresh-pty.js';
import { startWindows } from '@fbincon/statusline-platform/terminal/launchers';
import * as bridge from '@fbincon/statusline-platform/terminal/bridge';
import { Capture } from '../capture.js';
import { POWERSHELL_FLAGS, POWERSHELL_BOOTSTRAP, powershellEnvironment, powershellIsolation, runShell, type ShellReceipt } from '../shell.js';
import { sha256 } from '../../../build/files.js';
import { installedGitPolicy } from '../../../acceptance/git-policy.js';
import { installedFirstEntry } from '../../../acceptance/first-entry.js';
import { installedLanguages } from '../../../acceptance/installed-language.js';
import { invokeInstalled, runInstalled, setupInstalled, type ColdCommand } from '../../../acceptance/installed-commands.js';
import { installedHistoryProfile, installedVersionManagement } from '../../../acceptance/version-management.js';
import { APPEARANCE_MS, APPEARANCE_SCHEMES, FIRST_ENTRY_MS, VERSION_MANAGEMENT_MS } from '../../../acceptance/budgets.js';
import { EDITOR_SHELLS, editorShell, gitBashPath } from '../../../acceptance/editor-shells.js';
let installed: ReturnType<typeof installCandidate>;
const checks = { package: false, modules: false, rendering: false, entry: false, relocation: false, shell: false, native_protocol: false, external_editor: false, recovery: false, python_upgrade: false, setup: false, extensions: false, indicators: false, groups: false, automatic_refresh: false, cost_rates: false, git_policy: false, terminal_colors: false, first_entry: false, version_management: false, selective_import: false, gradients: false, alignments: false, task_viewer: false, appearance_scenarios:false, draft_reuse: false, i18n_workflow: false };
let driver: string, report: Record<string, unknown> = {};
const shellReceipts: ShellReceipt[] = [];
const selection = physicalSelection(process.env);
const sections: Record<string, unknown> = {};
before(() => {
    phaseSync('verify-candidate', () => verifyCandidate(process.env.TS05_CANDIDATE_ARTIFACT!, process.env.TS05_CANDIDATE_COMMIT!));
    const shell = process.platform === 'win32' ? phaseSync('prepare-powershell', () => {
        const result = prepareWindowsPowerShell();
        if (process.env.TS04_INSTALLED_REPORT) fs.writeFileSync(process.env.TS04_INSTALLED_REPORT + '.shell-setup.json', JSON.stringify(result, null, 2) + '\n');
        console.log(JSON.stringify({ powershell_environment_setup: result }));
        assert.equal(result.status, 'pass', 'Windows PowerShell preparation failed before candidate invocation');
        return result;
    }) : null;
    phaseSync('install-fixture', () => {
        installed = installCandidate(undefined, undefined, process.env.TS05_RESERVED_FIXTURE);
        driver = join(installed.temporary, 'acceptance-driver.mjs');
        fs.copyFileSync(fileURLToPath(new URL('./installed-driver.js', import.meta.url)), driver);
        report = { schema_version: 1, stage: installed.packed.source.channel && installed.packed.source.channel !== 'candidate' ? 'TS-06' : 'TS-05', target: process.env.TS05_TARGET ?? 'local', node: process.version, node_sha256: sha256(fs.readFileSync(process.execPath)), platform: process.platform, process_arch: process.arch, commit: installed.packed.source.commit, source_hashes: installed.packed.source.source_hashes, harness_hashes: sourceHashes(), tarball_sha256: installed.packed.sha256, lifecycle_scripts: false, offline_install: true, initially_empty_npm_cache: true, path_excludes_python_and_compilers: true, outside_checkout: true, checks };
        report.powershell_setup = shell;
        report.execution = { run_id: process.env.GITHUB_RUN_ID ?? null, attempt: process.env.GITHUB_RUN_ATTEMPT ?? null, job: process.env.GITHUB_JOB ?? null };
        if(process.env.TS05_DIAGNOSTIC_PATTERN)report.diagnostic_only={pattern:process.env.TS05_DIAGNOSTIC_PATTERN,promotable:false};
    });
});
after(() => phaseSync('cleanup-and-report', () => {
    // Do not publish a passing receipt if teardown itself fails.
    installed?.cleanup();
    if (installed) assert(!fs.existsSync(installed.temporary), 'Installed fixture remained after cleanup');
    const path = process.env.TS05_PENDING_RECEIPT ?? process.env.TS04_INSTALLED_REPORT;
    if (path) {
        fs.mkdirSync(dirname(path), { recursive: true });
        let result: Record<string, unknown>;
        if (selection) {
            if (includesInstalledCase(selection.stage, APPEARANCE_CASE)) {
                const { i18n_workflow, version_management, ...installedChecks } = checks;
                const pass = Object.values(installedChecks).every(Boolean) && Boolean(report.source_operations);
                sections.installation = { ...report, checks: installedChecks, shell_receipts: shellReceipts, status: pass ? 'pass' : 'fail' };
                assert(pass, 'Incomplete installed product and recovery checks');
            }
            for (const [name, key] of [[LANGUAGE_CASE, 'language'], [HISTORY_CASE, 'history']] as const)
                if (includesInstalledCase(selection.stage, name)) assert(sections[key], 'Missing completed ' + key + ' section');
            result = { ...sections, status: 'pass' };
        } else {
            result = { ...report, status: !process.env.TS05_DIAGNOSTIC_PATTERN && Object.values(checks).every(Boolean) ? 'pass' : 'fail', checks, shell_receipts: shellReceipts };
        }
        fs.writeFileSync(path, JSON.stringify(result, null, 2) + '\n');
    }
}));
const invoke = (...args: Parameters<ColdCommand>) => invokeInstalled(installed, ...args);
const run: ColdCommand = (...args) => runInstalled(installed, ...args);
const setup = (name: string) => setupInstalled(installed, name);
function ui(config: string, operation: string, payload: unknown = {}, environment: NodeJS.ProcessEnv = {}) {
    const result = JSON.parse(run(['ui', '--config-dir', config], config, JSON.stringify({ protocol_version: PROTOCOL_VERSION, operation, payload }), environment));
    assert.equal(result.protocol_version, PROTOCOL_VERSION);
    assert.ok(result.result);
    return result.result;
}
test(LANGUAGE_CASE, async () => {
    let pairs: readonly unknown[] | undefined;
    const workflow = await installedLanguages(installed, selection ? observed => { pairs = observed; } : undefined);
    if (selection) sections.language = { workflow, pairs };
    else report.i18n_workflow = workflow;
    checks.i18n_workflow = true;
});
test('installed Git policy blocks repository programs without inventing a clean worktree', async () => {
    report.git_policy_cases = await installedGitPolicy(installed); checks.git_policy = true;
});
test('installed first entry uses real npm and a durable binding beyond the npx cache lifetime', {timeout:FIRST_ENTRY_MS}, async () => {
    report.first_entry_cases=await installedFirstEntry(installed);checks.first_entry=true;
});
test(HISTORY_CASE,{timeout:VERSION_MANAGEMENT_MS+60000},async()=>{
    if (selection) sections.history = await installedHistoryProfile(installed, selection.depth, undefined,
        process.env.TS04_INSTALLED_REPORT! + '.history.jsonl');
    else report.version_management = await installedVersionManagement(installed);
    checks.version_management=true;
});
test('installed terminal policy is shared by setup, configure and the Windows slash bridge', {timeout:600000}, async () => {
    const {colorCapability} = await import(pathToFileURL(join(installed.modules,'statusline-platform/dist/src/terminal/capabilities.js')).href);
    for (const [environment, colors] of [[{TERM:'xterm-256color'},256],[{NO_COLOR:'',TERM:'xterm-256color'},0],[{TERM:'xterm'},16]] as const)
        assert.equal(colorCapability({environment,platform:process.platform,tty:true,windowsVT:false}).colors,colors);
    const evidence: unknown[] = [], shellEvidence: unknown[] = [], consoleObservations: unknown[] = [];
    report.terminal_color_evidence=evidence;
    report.terminal_shell_evidence=shellEvidence;
    report.terminal_console_observations=consoleObservations;
    if (process.platform === 'win32') {
        const config = setup('terminal-colors');
        const settingsPath = join(config,'settings.json'), displayPath = layoutPath(config, CONFIG_FILENAME);
        const displayBytes = () => fs.existsSync(displayPath) ? fs.readFileSync(displayPath) : null;
        const originalSettings = fs.readFileSync(settingsPath), originalDisplay = displayBytes();
        const assertCancelled = (label: string, entry: string, saved: {
            status: number; discard_confirmed: boolean; output: string; setup_preview_frames?: string[];
        }) => {
            assert.equal(saved.status, 0, label);
            assert.equal(saved.discard_confirmed, entry !== 'setup', label + ' discard confirmation');
            if (entry === 'setup') {
                assert.deepEqual(saved.setup_preview_frames, ['checks', 'choice', 'scheme-selected', 'browse', 'appearance'], label + ' preview journey');
                const appearance = t('setup.quick', 'en') + ' · ' + t('quick.appearance', 'en');
                const theme = t('fields.global.theme.label', 'en') + ':';
                assert(saved.output.split('\x1b[H').some(frame => {
                    const visible = stripVTControlCharacters(frame);
                    return visible.includes(appearance) && visible.includes(theme);
                }), label + ' did not display the theme control in Appearance');
                assert(stripVTControlCharacters(saved.output).includes(t('setup.cancelled', 'en')), label + ' did not cancel the setup');
            }
            assert.deepEqual(fs.readFileSync(settingsPath), originalSettings, label + ' changed settings');
            assert.deepEqual(displayBytes(), originalDisplay, label + ' changed the display configuration');
        };
        const choices: [string, NodeJS.ProcessEnv, number][] = [
            ['powershell-cmd',{TERM:undefined,COLORTERM:undefined,NO_COLOR:undefined,WT_SESSION:'inherited-parent'},256],
            ['git-bash',{TERM:'xterm-256color',COLORTERM:undefined,NO_COLOR:undefined},256],
            ['explicit-16',{TERM:'xterm',COLORTERM:undefined,NO_COLOR:undefined},16],
            ['no-color',{TERM:'xterm-256color',NO_COLOR:'1'},0], ['monochrome',{TERM:'dumb',COLORTERM:'truecolor',NO_COLOR:undefined},0],
        ];
        for (const entry of ['setup','configure','slash']) for (const [name,environment,colors] of choices) {
            const invocation = entry === 'slash' ? bridge.prepare(config,{executable:installed.node,args:[installed.entry]},installed.directory) : null;
            const env = {...installed.env,...environment,...(invocation ? {[bridge.REQUEST_ENV]:invocation.path,[bridge.NONCE_ENV]:invocation.request.nonce,[bridge.RESULT_ENV]:invocation.result,[bridge.DEADLINE_ENV]:'30'} : {})};
            const receipt=join(installed.temporary,`colors-${entry}-${name}.json`);
            const child=startWindows([installed.node,driver,installed.modules,entry==='setup'?'windows-setup':'windows-editor',config,receipt,entry==='setup'?'preview-cancel':'color-cancel'],installed.directory,env);
            try {
                const stop=performance.now()+16000;
                while(child.code()===null && performance.now()<stop) await new Promise(resolve=>setTimeout(resolve,20));
                assert.equal(child.code(),0,`${entry}/${name}: `+(fs.existsSync(receipt)?fs.readFileSync(receipt,'utf8'):'No color receipt'));
                const saved=JSON.parse(fs.readFileSync(receipt,'utf8'));
                assertCancelled(`${entry}/${name}`,entry,saved);
                consoleObservations.push({entry,environment:name,before_mode:saved.before_mode,after_mode:saved.after_mode,before_output_mode:saved.before_output_mode,after_output_mode:saved.after_output_mode});
                assert.equal(saved.before_mode,saved.after_mode);assert.equal(saved.before_output_mode,saved.after_output_mode);
                if(colors===256) assert.match(saved.output,/\x1b\[(?:38|48);5;/u);
                else assert(!/\x1b\[(?:38|48);5;/u.test(saved.output));
                if(colors===0) {
                    // A cursor address such as ESC[31;1H is not an SGR color.
                    const colored=[...saved.output.matchAll(/\x1b\[[0-9;]+m/gu)].map((m:any)=>m[0]).filter((s:string)=>s.slice(2,-1).split(';').some(n=>Number(n)>=30 && Number(n)<=49 || Number(n)>=90 && Number(n)<=107));
                    assert.deepEqual(colored,[],JSON.stringify({entry,environment:name,actual:saved.environment,colors:colored.slice(0,30)}));
                }
                if(invocation) assert.equal(bridge.readResult(invocation.result,config).outcome,'cancelled');
                evidence.push({entry,environment:name,colors,restored:true});
            } finally {child.close();if(invocation)bridge.cleanup(invocation.directory);}
        }
        // Environment reproduction above is separate from actual shell launch.
        // All three shells must preserve real console handles through each entry.
        for (const entry of ['setup','configure','slash']) for (const shell of EDITOR_SHELLS) {
            const invocation = entry === 'slash' ? bridge.prepare(config,{executable:installed.node,args:[installed.entry]},installed.directory) : null;
            const env = {...installed.env,TERM:undefined,COLORTERM:undefined,NO_COLOR:undefined,WT_SESSION:'inherited-parent',...(invocation ? {[bridge.REQUEST_ENV]:invocation.path,[bridge.NONCE_ENV]:invocation.request.nonce,[bridge.RESULT_ENV]:invocation.result,[bridge.DEADLINE_ENV]:'45'} : {})};
            const receipt=join(installed.temporary,`shell-colors-${entry}-${shell}.json`);
            const launch=editorShell(shell,installed.temporary,[installed.node,driver,installed.modules,entry==='setup'?'windows-setup':'windows-editor',config,receipt,entry==='setup'?'preview-cancel':'color-cancel'],env);
            const child=startWindows(launch.argv,installed.temporary,launch.env);
            try {
                const stop=performance.now()+30000;
                while(child.code()===null && performance.now()<stop) await new Promise(resolve=>setTimeout(resolve,20));
                const shellError=join(installed.temporary,'color-shell.stderr');
                assert.equal(child.code(),0,`${shell}/${entry}: `+(fs.existsSync(receipt)?fs.readFileSync(receipt,'utf8'):'No console receipt: '+(fs.existsSync(shellError)?fs.readFileSync(shellError,'utf8'):'')));
                const saved=JSON.parse(fs.readFileSync(receipt,'utf8'));
                assertCancelled(`${shell}/${entry}`,entry,saved);assert.equal(saved.input_tty,true);
                assert.equal(saved.before_mode,saved.after_mode);assert.equal(saved.before_output_mode,saved.after_output_mode);
                assert.match(saved.output,/\x1b\[(?:38|48);5;/u);
                if(invocation) assert.equal(bridge.readResult(invocation.result,config).outcome,'cancelled');
                shellEvidence.push({entry,shell,colors:256,input_tty:true,restored:true,cancelled:true});
            } finally {child.close();if(invocation)bridge.cleanup(invocation.directory);}
        }
    }
    report.terminal_color_cases=process.platform==='win32'?15:3;
    checks.terminal_colors=true;
});
test('installed selective imports preserve unselected sections, targets and source authority', () => {
    const config = setup('selective-import'), file = join(installed.temporary, 'selected portable.json');
    const baseline = ui(config, 'read'), imported = structuredClone(baseline.draft);
    imported.display.theme = 'light'; imported.display.statusline_language = 'ja';
    imported.display.instances = [{ ...imported.display.instances[0], id: 'foreign-text', type_id: 'text', text: 'IMPORT' }];
    imported.display.subagents.row_limit = 2; imported.host.padding = 7;
    fs.writeFileSync(file, JSON.stringify({ format: 'claude-code-statusline', version: 1, draft: imported }));
    const displayPath = layoutPath(config, CONFIG_FILENAME);
    const bytes = () => fs.existsSync(displayPath) ? fs.readFileSync(displayPath) : null;
    const before = bytes();
    run(['config', 'import', file, '--select', 'theme', '--dry-run'], config);
    assert.deepEqual(bytes(), before);
    run(['config', 'import', file, '--select', 'theme'], config);
    let actual = ui(config, 'read').draft;
    assert.equal(actual.display.theme, 'light'); assert.equal(actual.host.padding, baseline.draft.host.padding);
    assert.deepEqual(actual.display.instances, baseline.draft.display.instances);
    run(['config', 'import', file, '--select', 'main'], config);
    actual = ui(config, 'read').draft;
    assert.deepEqual(actual.display.instances, imported.display.instances); assert.deepEqual(actual.display.subagents, baseline.draft.display.subagents);
    run(['config', 'profile', 'save', 'Selective target'], config);
    const library = ui(config, 'profiles_read');
    const profile = join(installed.temporary, 'selected profile.json');
    fs.writeFileSync(profile, JSON.stringify({ format: 'claude-code-statusline-profile', version: 1, name: 'Foreign', display: imported.display }));
    run(['config', 'profile', 'import', profile, '--select', 'subagent', '--profile', 'Selective target'], config);
    let target = ui(config, 'profiles_read').profiles[0];
    assert.equal(target.id, library.profiles[0].id); assert.equal(target.name, 'Selective target'); assert.equal(target.display.subagents.row_limit, 2);
    run(['config', 'profile', 'import', profile, '--select', 'main,subagent,statusline_language', '--profile', 'Selective target'], config);
    target = ui(config, 'profiles_read').profiles[0]; assert.equal(target.display.statusline_language, 'ja');
    assert.equal(ui(config, 'read').draft.display.statusline_language, baseline.draft.display.statusline_language);
    assert.deepEqual(ui(config, 'sources_read').sources, []);
    report.selective_import_cases = 4; checks.selective_import = true;
});
test('installed gradients preserve foreground, background, warning, group, Unicode and transfer behavior', () => {
    const config=setup('gradients');
    run(['config','set-items','context-used'],config);
    run(['config','set','scope-labels','off'],config);
    run(['config','set','theme','dark'],config);
    run(['config','instance','main','set','context-used','foreground-gradient','ocean'],config);
    let d=ui(config,'read').draft.display;
    assert.deepEqual(d.instances.find((n:any)=>n.id==='context-used').options.foreground_gradient,['#22d3ee','#3b82f6']);
    const payload=JSON.stringify({context_window:{used_percentage:50}});
    assert(run(['render'],config,payload).includes('38;2;34;211;238'));
    run(['config','set','separator-style','powerline'],config);
    run(['config','instance','main','set','context-used','background-gradient','#112233,#445566'],config);
    assert(run(['render'],config,payload).includes('48;2;17;34;51'));
    const current=ui(config,'read');current.draft.display.formatting.thresholds.enabled=true;
    ui(config,'apply',{draft:current.draft,expected_revision:current.revision});
    const warning=run(['render'],config,JSON.stringify({context_window:{used_percentage:95}}));
    assert(warning.includes('38;2;242;134;134'));assert(!warning.includes('38;2;34;211;238'));
    run(['config','instance','main','add','text','--text','中文 👩‍💻 é'],config);
    d=ui(config,'read').draft.display;const added=d.instances.find((n:any)=>n.type_id==='text').id;
    run(['config','instance','main','move',added,'--after','context-used'],config);
    run(['config','group','main','create','gradient-group','--members','context-used,'+added,'--primary','context-used','--powerline','on'],config);
    assert(strip(run(['render'],config,payload)).includes('中文'));
    for(const columns of [40,80,120]) {
      const preview=ui(config,'preview',{draft:ui(config,'read').draft,width:columns});
      assert(preview.main.length>0);assert(preview.main.flat().some((span:any)=>span.background?.kind==='rgb'));
    }
    const file=join(installed.temporary,'gradient-export.json');run(['config','export',file],config);
    run(['config','instance','main','set','context-used','background-gradient','off'],config);
    run(['config','import',file,'--select','main'],config);
    assert.deepEqual(ui(config,'read').draft.display.instances.find((n:any)=>n.id==='context-used').options.background_gradient,['#112233','#445566']);
    run(['config','set','theme','ocean'],config);
    run(['config','instance','main','set','context-used','foreground-gradient','glacier'],config);
    const displayPath = layoutPath(config, CONFIG_FILENAME);
    const saved=ui(config,'read'),savedBytes=fs.readFileSync(displayPath);
    assert.equal(saved.draft.display.schema_version,SCHEMA_VERSION);assert.equal(saved.draft.display.theme,'ocean');
    const scenarios=['warning','critical','missing','source-stale','source-failed','many-agents'];
    for(const scenario of scenarios){const sample=ui(config,'preview',{draft:saved.draft,width:80,scenario});assert.equal(sample.scenario,scenario);assert.equal(sample.sample,true);}
    saved.draft.display.theme='ember';
    const inputFile=join(installed.temporary,'explicit input 中文.json');fs.writeFileSync(inputFile,JSON.stringify({context_window:{used_percentage:95,remaining_percentage:5},session_id:'installed-diagnosis',version:'2.1.310'}));
    const diagnosed=ui(config,'diagnose_file',{draft:saved.draft,path:inputFile,scope:'main',width:80});
    assert.equal(diagnosed.sample,false);assert.equal(diagnosed.include_local,false);assert.equal(diagnosed.source,inputFile);assert.equal(diagnosed.observed_at,null);
    assert(diagnosed.instances.some((n:any)=>n.rows.some((row:any)=>row.style_reasons?.some((r:any)=>r.code==='threshold_critical'))));
    assert.deepEqual(fs.readFileSync(displayPath),savedBytes);
    report.appearance_preview_diagnosis={theme:'ocean',gradient:'glacier',scenarios:scenarios.length,readonly_file:true,input_only:true,unsaved_draft:true};
    verifyInstalledScopeLabel();
    report.gradient_cases=6;checks.gradients=true;
});

function verifyInstalledScopeLabel(): void {
    const config = setup('scope-label-style');
    const path = layoutPath(config, CONFIG_FILENAME), label = 'Primary session';
    const persisted = () => JSON.parse(fs.readFileSync(path, 'utf8'));
    const save = (name: string, value: string) => run(['config', 'set', name, value], config);
    run(['config', 'set-items', 'model-with-effort'], config);
    const compatibleSchema = persisted().schema_version;
    save('scope-label-text', label);
    assert.equal(persisted().schema_version, SCOPE_LABEL_STYLE_SCHEMA);
    assert.deepEqual(persisted().scope_label_style, { text: label, foreground: null, background: null });
    const opening = ui(config, 'read'), bytes = fs.readFileSync(path), mode = fs.statSync(path).mode;
    const draft = opening.draft;
    draft.display.scope_labels = 'when-subagents';
    draft.display.subagents.enabled = true;
    draft.display.subagents.row_limit = null;
    const sample = (scenario: string) => {
        const preview = ui(config, 'preview', { draft, scenario, width: 120 });
        assert.equal(preview.scenario, scenario);
        assert.equal(preview.sample, true);
        return preview.main.map((row: { text: string }[]) => row.map(span => span.text).join('')).join('\n');
    };
    assert(sample('few-agents').includes(label));
    assert(!sample('completed-agents').includes(label));
    assert(!sample('no-agents').includes(label));
    draft.display.subagents.row_limit = 0;
    assert(!sample('few-agents').includes(label));
    draft.display.scope_labels = 'always';
    assert(sample('completed-agents').includes(label));
    assert.deepEqual(fs.readFileSync(path), bytes);
    assert.equal(fs.statSync(path).mode, mode);
    save('scope-label-text', 'inherit');
    assert.equal(persisted().schema_version, compatibleSchema);
    assert(!Object.hasOwn(persisted(), 'scope_label_style'));
}

test('installed explicit-row alignment survives editing, hiding, transfers and narrow terminals', () => {
    const config = setup('alignments'), current = ui(config, 'read'), d = current.draft.display;
    d.instances = ['a','b','c','d'].map((id, index) => ({ ...structuredClone(d.instances[0]), id, type_id: 'text', enabled: true, text: ['A','BBB','CCCC','D'][index] }));
    d.groups = []; d.layout = { mode: 'explicit', rows: [['a','b'],['c','d']] };
    d.scope_labels = 'off'; d.use_colors = false; d.separator_style = 'classic';
    ui(config, 'apply', { draft: current.draft, expected_revision: current.revision });
    run(['config','alignment','set','table','--columns','instance:a,instance:c;instance:b,instance:d'], config);
    assert.equal(JSON.parse(run(['config','alignment','list'], config))[0].id, 'table');
    for (const width of [40,80,120]) {
        const reopened = ui(config, 'read'), preview = ui(config, 'preview', { draft: reopened.draft, width });
        const actual = run(['render'], config, '{}', { COLUMNS: String(width + 2) }).trimEnd().split('\n');
        assert.equal(actual.length, 2); assert.equal(actual[0]!.indexOf('BBB'), actual[1]!.indexOf('D'));
        assert.deepEqual(preview.main.map((row: any[]) => row.map(span => span.text).join('').trimEnd()), actual.map(row => row.trimEnd()));
    }
    run(['config','instance','main','disable','b'], config);
    const hidden = run(['render'], config, '{}').trimEnd().split('\n');
    assert.equal(hidden.length, 2); assert(!hidden[0]!.includes('BBB')); assert(hidden[1]!.includes('D'));
    const displayPath = layoutPath(config, CONFIG_FILENAME);
    const before = fs.readFileSync(displayPath);
    const refused = invoke(['config','instance','main','remove','b'], config);
    assert.equal(refused.status, 2); assert.match(refused.stderr + refused.stdout, /table/u);
    assert.deepEqual(fs.readFileSync(displayPath), before);
    const file = join(installed.temporary, 'alignment-export.json'); run(['config','export',file], config);
    run(['config','alignment','remove','table'], config);
    run(['config','import',file,'--select','main'], config);
    assert.equal(ui(config,'read').draft.display.layout.alignments[0].id, 'table');
    run(['config','instance','main','set','c','text','C'.repeat(70)], config);
    const input = join(installed.temporary, 'alignment-input.json'); fs.writeFileSync(input,'{}');
    const explained = run(['diagnose','--input',input,'--width','40','--json'], config);
    assert(explained.includes('alignment_collapsed'));
    const fallback = run(['render'], config, '{}', { COLUMNS: '42' });
    run(['config','alignment','remove','table'], config);
    assert.equal(run(['render'], config, '{}', { COLUMNS: '42' }), fallback);
    const receipt = join(installed.temporary, 'joint-display.json');
    admitInstalledCommand(120000);
    execFileSync(installed.node,[driver,installed.modules,'joint-display',config,receipt],{cwd:installed.directory,env:installed.env,timeout:120000});
    report.alignment_matrix = JSON.parse(fs.readFileSync(receipt,'utf8'));
    report.alignment_cases = 4; checks.alignments = true;
});
test('installed draft history, structural repairs and reuse preserve revisions across save and reopen',()=>{
    const config=setup('draft-reuse'),receipt=join(installed.temporary,'draft-reuse.json');
    admitInstalledCommand(120000);
    execFileSync(installed.node,[driver,installed.modules,'draft-reuse',config,receipt],{cwd:installed.directory,env:installed.env,timeout:120000});
    report.draft_reuse=JSON.parse(fs.readFileSync(receipt,'utf8'));checks.draft_reuse=true;
});
test('installed groups retain linked visibility, remapped copies and portable references', () => {
    const config = setup('groups');
    run(['config', 'set-items', 'context-used', 'session-cost'], config);
    run(['config', 'set', 'colors', 'off'], config);
    const current = ui(config, 'read'), metric = current.draft.display.instances.find((n: any) => n.id === 'context-used');
    current.draft.display.instances.unshift({ ...metric, id: 'decoration', type_id: 'text', text: 'DECOR', options: { ...metric.options } });
    ui(config, 'apply', { draft: current.draft, expected_revision: current.revision });
    run(['config', 'group', 'main', 'create', 'group', '--members', 'decoration,context-used', '--primary', 'context-used', '--powerline', 'on'], config);
    assert(run(['render'], config, JSON.stringify({ context_window: { used_percentage: 50 } })).includes('DECOR'));
    assert(!run(['render'], config, JSON.stringify({ cost: { total_cost_usd: 0 } })).includes('DECOR'));
    run(['config', 'group', 'main', 'copy', 'group'], config);
    const groups = JSON.parse(run(['config', 'group', 'main', 'list', '--json'], config));
    assert.equal(groups.length, 2); assert.notEqual(groups[1].primary_id, groups[0].primary_id);
    const portable = join(installed.temporary, 'groups-portable.json'); run(['config', 'export', portable], config);
    run(['config', 'group', 'main', 'ungroup', 'group'], config); run(['config', 'import', portable], config);
    assert.deepEqual(JSON.parse(run(['config', 'group', 'main', 'list', '--json'], config)), groups);
    report.group_cases = 4; checks.groups = true;
});
test('installed indicators retain defaults, independent agent values and portable options', () => {
    const config = setup('indicators');
    run(['config', 'set-items', 'context-used'], config);
    run(['config', 'set', 'colors', 'off'], config);
    run(['config', 'set', 'scope-labels', 'off'], config);
    const payload = JSON.stringify({ context_window: { used_percentage: 50 } });
    assert(!run(['render'], config, payload).includes('[####'));
    run(['config', 'instance', 'main', 'set', 'context-used', 'presentation', 'bar'], config);
    run(['config', 'instance', 'main', 'set', 'context-used', 'bar-style', 'ascii'], config);
    assert(run(['render'], config, payload).includes('[####----]'));
    run(['config', 'subagents', 'set-items', 'context-used'], config);
    run(['config', 'instance', 'subagent', 'set', 'context-used', 'presentation', 'bar'], config);
    run(['config', 'instance', 'subagent', 'set', 'context-used', 'bar-style', 'ascii'], config);
    const child = JSON.stringify({ tasks: [{ id: 'a', status: 'running', tokenCount: 25, contextWindowSize: 100 }] });
    assert(run(['render-subagents'], config, child).includes('[##------]'));
    const portable = join(installed.temporary, 'indicator-portable.json');
    run(['config', 'export', portable], config);
    run(['config', 'instance', 'main', 'set', 'context-used', 'presentation', 'numeric'], config);
    run(['config', 'import', portable], config);
    assert(run(['render'], config, payload).includes('[####----]'));
    report.indicator_cases = 3; checks.indicators = true;
});
test('installed derived rates retain denominators, the observation window and portable choices', () => {
    const config = setup('cost-rates'); run(['config', 'set-items', 'session-cost-rate'], config);
    const data = { cost: { total_cost_usd: 2, total_duration_ms: 3600000, total_api_duration_ms: 600000 } };
    const session = run(['render'], config, JSON.stringify(data)); assert(session.includes('2.00') && session.includes('session'));
    run(['config', 'instance', 'main', 'set', 'session-cost-rate', 'cost-rate-basis', 'api'], config);
    const api = run(['render'], config, JSON.stringify(data)); assert(api.includes('12.00') && api.includes('API'));
    assert(run(['render'], config, JSON.stringify({ cost: { total_cost_usd: 0, total_api_duration_ms: 60000 } })).includes('0.00'));
    assert.equal(run(['render'], config, JSON.stringify({ cost: { total_cost_usd: 1, total_api_duration_ms: 59999 } })).trim(), '');
    const file = join(installed.temporary, 'cost-rate-portable.json'); run(['config', 'export', file], config);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).draft.display.instances.find((n: any) => n.type_id === 'session-cost-rate').options.cost_rate_basis, 'api');
    report.cost_rate_cases = 4; checks.cost_rates = true;
});
test('installed automatic policies remain separate from display and unsupported lifecycle work', () => {
    const config = setup('automatic-refresh'), project = join(installed.temporary, 'automatic project');
    fs.mkdirSync(project);
    const before = fs.readFileSync(join(config, 'settings.json'));
    const mutation = (action: string, extra = {}) => ui(config, 'sources_apply', { action, id: 'forge', expected_revision: ui(config, 'sources_read').revision, ...extra });
    assert.deepEqual(ui(config, 'sources_read').automatic, []);
    mutation('add', { source: { name: 'Forge', kind: 'github', scope: { project, session: null, agent: null }, ttl_seconds: 300, settings: { repository: 'example/project', branch: 'main', account: 'example' } } });
    const reviewed = ui(config, 'source_review', { id: 'forge' }).review_revision;
    mutation('enable', { review_revision: reviewed });
    run(['source', 'auto-on', 'forge', '--review', reviewed, '--interval', '120', '--json'], config);
    assert.equal(ui(config, 'sources_read').automatic[0].interval_seconds, 120);
    assert.deepEqual(fs.readFileSync(join(config, 'settings.json')), before);
    for (const host_version of ['2.1.288', '2.1.294']) {
        const result = JSON.parse(run(['runtime'], config, JSON.stringify({ protocol_version: 3, operation: 'source_lifecycle', payload: { session_id: 'automatic-' + host_version.replaceAll('.', '-'), epoch: 'installed', seq: 0, project, host_version, event: 'tick' } })));
        assert.equal(result.result.scheduled, 0, 'unsupported hosts and projects without Git identity cannot dispatch');
    }
    run(['source', 'auto-off', 'forge', '--json'], config);
    const library = ui(config, 'sources_read');
    assert.equal(library.automatic[0].enabled, false); assert.equal(library.sources[0].enabled, true);
    const exported = join(project, 'portable.json'); run(['config', 'export', exported], config);
    assert(!fs.readFileSync(exported, 'utf8').includes('auth_revision'));
    report.automatic_refresh_cases = 4; checks.automatic_refresh = true;
});
test('installed sources preserve opt-in, literal commands, portable isolation and OSC8 output',()=>{
    const config=setup('extensions'), directory=installed.temporary, data=join(directory,'source 中文.json');fs.writeFileSync(data,'{"value":0}');
    const mutation=(action:string,id:string,extra={})=>ui(config,'sources_apply',{action,id,expected_revision:ui(config,'sources_read').revision,...extra});
    mutation('add','queue',{source:{name:'Queue',kind:'json',scope:{project:null,session:null,agent:null},ttl_seconds:300,settings:{path:data}}});
    run(['config','set-items','external-value'],config);
    run(['source','bind','queue','--instance','external-value','--json'],config);
    const payload=JSON.stringify({cwd:directory,session_id:'extension-test'});
    assert(!run(['render'],config,payload).includes('Queue: 0'));
    mutation('enable','queue',{review_revision:ui(config,'source_review',{id:'queue'}).review_revision});
    assert(run(['render'],config,payload).includes('Queue: 0'));
    run(['config','subagents','set-items','external-value'],config);
    run(['source','bind','queue','--instance','external-value','--scope','subagent','--json'],config);
    for(const columns of [40,80,120]) {
        const narrow={cwd:directory,session_id:'extension-test',columns,tasks:[{id:'child',cwd:directory,status:'running'}]};
        assert(run(['render'],config,JSON.stringify(narrow)).includes('Queue: 0'));
        assert(run(['render-subagents'],config,JSON.stringify(narrow)).includes('Queue: 0'));
    }
    const portable=join(directory,'extension-portable.json');run(['config','export',portable],config);
    const shared=JSON.parse(fs.readFileSync(portable,'utf8'));assert.equal(shared.draft.display.instances.find((node:any)=>node.type_id==='external-value').source.binding,null);
    assert(!fs.readFileSync(portable,'utf8').includes(data));
    mutation('disable','queue');assert(!run(['render'],config,payload).includes('Queue: 0'));
    // Functional installation smoke uses the existing maximum command budget.
    // Windows ARM emulation also starts the bounded PowerShell Job supervisor;
    // deadline/cancellation tests retain their separate short budgets.
    mutation('add','command',{source:{name:'Command',kind:'command',scope:{project:null,session:null,agent:null},ttl_seconds:300,settings:{executable:installed.node,args:['-p','String(42)'],cwd:directory,input:{},output:'text',timeout_ms:30000}}});
    mutation('enable','command',{review_revision:ui(config,'source_review',{id:'command'}).review_revision});
    run(['source','bind','command','--instance','external-value','--json'],config);
    const refreshed=JSON.parse(run(['source','refresh','command','--project',directory,'--json'],config));assert.equal(refreshed.state,'completed');
    assert(run(['render'],config,payload).includes('Command: 42'));
    run(['config','set-items','current-dir'],config);run(['config','instance','main','set','current-dir','link','on'],config);
    const linked=run(['render'],config,payload);assert(linked.includes('\x1b]8;;file:///'));assert(linked.includes('\x1b]8;;\x1b\\'));
    run(['config','instance','main','set','current-dir','link','off'],config);assert(!run(['render'],config,payload).includes('\x1b]8;'));
    report.extension_cases=4;checks.extensions=true;
});
test('private packed candidate contains only compiled business entry points and complete owned resources', () => {
    const manifest = JSON.parse(fs.readFileSync(join(installed.root, 'package.json'), 'utf8'));
    assert.equal(manifest.name, installed.packed.source.name);
    assert.equal(manifest.private, (installed.packed.source.channel ?? 'candidate') === 'candidate');
    assert.equal(manifest.scripts, undefined);
    assert.deepEqual(Object.keys(manifest.bin), ['claude-statusline']);
    for (const name of ['LICENSE', 'LICENSE-Unicode.txt', 'LICENSE-Wcwidth.txt'])
        assert.ok(fs.statSync(join(installed.root, name)).size > 0);
    assert.ok(installed.packed.entries.some((name: string) => name.endsWith('statusline-cli/dist/src/entry.js')));
    assert.equal(installed.packed.entries.some((name: string) => name.includes('src/claude_statusline') || name.includes('/test/')), false);
    for (const name of ['statusline-native', 'statusline-runtime']) {
        const resource = join(installed.modules, 'statusline-cli/resources', name);
        assert.ok(fs.existsSync(join(resource, 'resource-manifest.json')));
        assert.ok(fs.existsSync(join(resource, '.claude-plugin/plugin.json')));
    }
    checks.package = true;
});
test('tests.integration.test_compatibility.CompatibilityTests.test_forwarded_functions_and_types_share_identity', () => {
    const receipt = join(installed.temporary, 'modules.json');
    admitInstalledCommand(10000);
    const result = spawnSync(installed.node, [driver, installed.modules, 'modules', '', receipt], { cwd: installed.directory, env: installed.env, encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(receipt, 'utf8')), { same_binding: true, literal_argv: ['中文 & $`/entry.js'], clock_available: true, tui: true });
    checks.modules = true;
});
test('tests.integration.test_compatibility.CompatibilityTests.test_legacy_render_modules_match_cli_output', () => {
    const config = join(installed.temporary, 'golden-render');
    fs.mkdirSync(config);
    const corpus = JSON.parse(fs.readFileSync(join(repoRoot, 'tests/fixtures/migration/ts-01/cases.json'), 'utf8')), expected = JSON.parse(fs.readFileSync(join(repoRoot, 'tests/fixtures/migration/ts-01/expected.json'), 'utf8'));
    const cases = corpus.cases.filter((row: any) => row.kind === 'render');
    for (const row of cases) {
        fs.writeFileSync(join(config, 'claude-statusline.json'), JSON.stringify(corpus.configs[row.config_id]));
        const actual = run(['render'], config, JSON.stringify(row.input.payload), { COLUMNS: String(row.input.width + 2) });
        const lines: string[] = expected[row.id].value;
        const rendered = lines.map((line, index) => index === 0 ? mainPowerlineBaseline(row.id, line) : line);
        assert.equal(actual, rendered.join('\n') + (rendered.length ? '\n' : ''), row.id);
    }
    assert.ok(cases.length >= 10);
    report.render_cases = cases.length;
    const diagnosticConfig = join(installed.temporary, 'diagnostic readonly');
    const payload = { version: '2.1.296', session_id: 'synthetic-session', prompt_id: 'synthetic-prompt', workspace: { git_worktree: 'feature-linked' },
        prompt_cache: { misses: 2, hit_ratio: 0.91, cache_write_tokens: 352000, last_miss_cause: { causes: ['tools_changed', 'future_cause'], tools_added: 0, tools_removed: 2, system_char_delta: -12 } } };
    assert.equal(JSON.parse(run(['diagnose', '--input', '-', '--input-only', '--json'], diagnosticConfig, JSON.stringify(payload))).sample, false);
    assert.equal(fs.existsSync(diagnosticConfig), false);
    run(['config', 'set-items', 'worktree', 'cache-miss-reason', 'prompt-cache'], diagnosticConfig);
    const inputPath = join(installed.temporary, '输入 snapshot.json');
    fs.writeFileSync(inputPath, JSON.stringify(payload));
    const snapshot = () => Object.fromEntries(fs.readdirSync(diagnosticConfig, { recursive: true }).map(String)
        .filter(name => fs.statSync(join(diagnosticConfig, name)).isFile()).sort().map(name => [name, fs.readFileSync(join(diagnosticConfig, name)).toString('hex')]));
    for (const language of LANGUAGES) {
        run(['config', 'set', 'statusline-language', language], diagnosticConfig);
        const before = snapshot();
        for (const width of [40, 80, 120]) {
            const args = ['--language', language, 'diagnose', '--input', inputPath, '--width', String(width)];
            const diagnosis = JSON.parse(run([...args, '--json'], diagnosticConfig));
            assert.equal(diagnosis.sample, false);
            assert.equal(diagnosis.host_fields.worktree.selected_source, 'workspace.git_worktree');
            assert.equal(diagnosis.host_fields.cache_miss.tools_added, 0);
            assert.ok(diagnosis.output.length > 0);
            assert.ok(!JSON.stringify(diagnosis.output).includes('statusline.'));
            assert.ok(!run(args, diagnosticConfig).includes('diagnose.'));
        }
        assert.deepEqual(snapshot(), before);
    }
    const before = snapshot(), invalid = invoke(['diagnose', '--input', '-', '--json'], diagnosticConfig, '{');
    assert.equal(invalid.status, 2); assert.ok(JSON.parse(invalid.stdout).error); assert.deepEqual(snapshot(), before);
    report.diagnostic_cases = 20;
    checks.rendering = true;
});
test('tests.integration.test_compatibility.CompatibilityTests.test_legacy_terminal_entry_point_preserves_error_exit_code', () => {
    const result = invoke(['configure', '--config-dir', join(installed.temporary, 'non-tty')], join(installed.temporary, 'non-tty'));
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /terminals/u);
    assert.equal(fs.existsSync(join(installed.temporary, 'non-tty')), false);
    checks.entry = true;
});
test('tests.integration.test_compatibility.CompatibilityTests.test_terminal_script_uses_package_root_after_relocation', () => {
    const config = setup('relocation-config'), previous = JSON.parse(fs.readFileSync(join(config, 'settings.json'), 'utf8')).statusLine.command;
    const directory = join(installed.temporary, 'moved prefix 中文 &');
    fs.renameSync(installed.directory, directory);
    installed.directory = directory;
    installed.root = join(directory, 'node_modules', installed.packed.source.name);
    installed.modules = join(installed.root, 'node_modules/@fbincon');
    installed.entry = join(installed.modules, 'statusline-cli/dist/src/entry.js');
    installed.bin = join(directory, 'node_modules/.bin/claude-statusline');
    assert.equal(run(['--version'], config).trim(), `claude-statusline ${VERSION}`);
    run(['install', '--config-dir', config], config);
    const saved = JSON.parse(fs.readFileSync(join(config, 'settings.json'), 'utf8'));
    assert.notEqual(saved.statusLine.command, previous);
    assert.equal(saved.env.KEEP, 'unchanged');
    assert.ok(saved.statusLine.command.includes('moved prefix'));
    checks.relocation = true;
});
test('tests.integration.test_windows_shells.WindowsShellSmokeTests.test_installed_main_and_subagent_commands_match_in_both_shells', () => {
    const config = setup('shell-config'), payload = JSON.stringify({ model: { id: 'claude-installed' }, columns: 80, tasks: [{ id: 'child', name: '中文 child', status: 'completed', description: 'done' }] });
    for (const operation of ['render', 'render-subagents']) {
        const expected = run([operation], config, payload);
        assert.ok(expected.length > 0);
        if (operation === 'render-subagents')
            assert.equal(JSON.parse(expected.trim()).id, 'child');
        if (process.platform === 'win32') {
            const ps = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
            const input = join(installed.temporary, 'shell-input.json');
            fs.writeFileSync(input, payload);
            const checkpoint = join(installed.temporary, `powershell-${operation}.phases`);
            const mark = (phase: string) => `[IO.File]::AppendAllText(${quote(checkpoint)}, ${quote(phase + '\n')}); `;
            const readInput = `$source = [IO.File]::ReadAllText(${quote(input)}, [Text.Encoding]::UTF8); `;
            const encoding = `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); $OutputEncoding = [Text.UTF8Encoding]::new($false); `;
            const command = mark('started') + POWERSHELL_BOOTSTRAP + mark('modules') + powershellIsolation(installed.env) + encoding + mark('encoding') + readInput + mark('read') + `$source | & ${quote(installed.bin + '.ps1')} ${operation}; $status = $LASTEXITCODE; ` + mark('completed') + `exit $status`;
            admitInstalledCommand(20000);
            const executed = runShell(ps, [...POWERSHELL_FLAGS, command], operation, powershellEnvironment({ ...installed.env, CLAUDE_CONFIG_DIR: config }));
            report.powershell_profile = 'OS profile with -NoProfile, explicit built-in Management/Utility, no automatic module search; isolated product paths restored before Node';
            shellReceipts.push(executed.receipt);
            const result = executed.result;
            report.powershell_phases = { ...(report.powershell_phases as object ?? {}), [operation]: fs.existsSync(checkpoint) ? fs.readFileSync(checkpoint, 'utf8').trim().split('\n') : [] };
            if (result.status !== 0) {
                const traceModule = join(installed.temporary, 'node-stdin-trace.cjs');
                fs.writeFileSync(traceModule, `const fs = require('node:fs');
const record = event => fs.appendFileSync(process.env.TS05_NODE_TRACE, JSON.stringify({ event, pid: process.pid, at: Date.now() }) + '\\n');
record('node-start');
const original = fs.readFileSync;
fs.readFileSync = function(file, ...args) { if (file === 0) record('stdin-start'); const result = original.call(this, file, ...args); if (file === 0) record('stdin-end:' + result.length); return result; };
require('node:module').syncBuiltinESMExports();
process.on('exit', code => record('exit:' + code));
`);
                const traced = (name: string) => powershellEnvironment({ ...installed.env, CLAUDE_CONFIG_DIR: config, NODE_OPTIONS: '--import=' + pathToFileURL(traceModule).href, TS05_NODE_TRACE: join(installed.temporary, name + '.node-trace') });
                const direct = encoding + readInput + `$source | & ${quote(installed.node)} ${quote(installed.entry)} ${operation}; exit $LASTEXITCODE`;
                const commands = [
                    { name: 'isolated-startup', text: '[Console]::WriteLine("ready")', env: { ...installed.env } },
                    { name: 'original-startup', text: '[Console]::WriteLine("ready")', env: { ...process.env } },
                    { name: 'original-input', text: `$source = Get-Content -LiteralPath ${quote(input)} -Raw -Encoding UTF8; [Console]::WriteLine($source.Length)`, env: { ...process.env } },
                    { name: 'node-version', text: `& ${quote(installed.node)} --version; exit $LASTEXITCODE`, env: { ...installed.env } },
                    { name: 'original-node', text: direct, env: { ...process.env, CLAUDE_CONFIG_DIR: config } },
                    { name: 'direct-node', text: POWERSHELL_BOOTSTRAP + powershellIsolation(installed.env) + direct, env: traced('direct-node') },
                    { name: 'shim-traced', text: command, env: traced('shim-traced') },
                ];
                report.shell_diagnostics = commands.map(probe => {
                    const observed = runShell(ps, [...POWERSHELL_FLAGS, probe.text], probe.name, probe.env);
                    const trace = join(installed.temporary, probe.name + '.node-trace');
                    return { ...observed.receipt, stdout: observed.result.stdout, node_trace: fs.existsSync(trace) ? fs.readFileSync(trace, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [] };
                });
            }
            assert.equal(result.status, 0, JSON.stringify(executed.receipt));
            assert.equal(result.stdout.replaceAll('\r\n', '\n'), expected);
            const bash = gitBashPath();
            admitInstalledCommand(20000);
            const executedBash = runShell(bash, ['--noprofile', '--norc', '-c', 'export PATH="$(cygpath -u "$TS04_NODE_DIR"):/usr/bin"; "$(cygpath -u "$TS04_BIN")" "$TS04_OPERATION"'], operation, { ...installed.env, CLAUDE_CONFIG_DIR: config, TS04_NODE_DIR: installed.nodeDir, TS04_BIN: installed.bin, TS04_OPERATION: operation }, payload);
            shellReceipts.push(executedBash.receipt);
            const shell = executedBash.result;
            assert.equal(shell.status, 0, JSON.stringify(executedBash.receipt));
            assert.equal(shell.stdout, expected);
        }
        else {
            admitInstalledCommand(10000);
            const result = spawnSync(installed.bin, [operation], { env: { ...installed.env, CLAUDE_CONFIG_DIR: config }, input: payload, encoding: 'utf8', timeout: 10000 });
            assert.equal(result.status, 0, result.stderr);
            assert.equal(result.stdout, expected);
        }
    }
    report.shells = process.platform === 'win32' ? ['PowerShell .ps1', 'Git Bash npm shim'] : ['POSIX npm bin'];
    checks.shell = true;
});
test('installed native-editor protocol supports describe, preview, revision-bound save and portable export', () => {
    const freshTarget = join(installed.temporary, 'fresh installation preview');
    const freshPreview = run(['--language', 'en', 'install', '--dry-run', '--no-native-editor', '--no-native-timing'], freshTarget);
    assert(freshPreview.includes(join(freshTarget, 'claude-statusline', 'config', 'display.json')), freshPreview);
    assert.equal(fs.existsSync(freshTarget), false);

    const config = setup('native-protocol');
    assert.equal(layoutOf(config), 'current');
    assert.ok(fs.statSync(join(config, 'claude-statusline')).isDirectory());
    assert.equal(fs.existsSync(join(config, CONFIG_FILENAME)), false);
    assert.equal(fs.existsSync(join(config, 'statusline_runtime')), false);
    const pathEnv = { PATH: dirname(installed.bin) + delimiter + installed.env.PATH };
    const settingsPath = join(config, 'settings.json'), settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    settings.statusLine.command = 'claude-statusline render';
    if (settings.subagentStatusLine) settings.subagentStatusLine.command = 'claude-statusline render-subagents';
    fs.writeFileSync(settingsPath, JSON.stringify(settings));
    const diagnostic = invoke(['doctor', '--config-dir', config], config, '', pathEnv);
    assert.equal(diagnostic.status, 0, diagnostic.stdout + diagnostic.stderr);
    assert.ok(!diagnostic.stdout.includes('PATH selects another entry'));
    const described = ui(config, 'describe');
    assert.equal(described.backend_version, VERSION);
    const current = ui(config, 'read', {}, pathEnv);
    current.draft.display.use_colors = false;
    current.draft.host.padding = 4;
    const preview = ui(config, 'preview', { draft: current.draft, width: 80 });
    assert.ok(preview);
    ui(config, 'apply', { draft: current.draft, expected_revision: current.revision }, pathEnv);
    assert.equal(ui(config, 'read', {}, pathEnv).draft.host.padding, 4);
    // Return to the explicit binding for the remaining independent assertions.
    run(['install', '--config-dir', config, '--no-native-editor', '--no-native-timing', '--no-live-metrics'], config);
    assert.equal(JSON.parse(fs.readFileSync(join(config, 'settings.json'), 'utf8')).env.KEEP, 'unchanged');
    const stale = invoke(['ui', '--config-dir', config], config, JSON.stringify({ protocol_version: PROTOCOL_VERSION, operation: 'apply', payload: { draft: current.draft, expected_revision: current.revision } }));
    assert.equal(stale.status, 2);
    assert.equal(JSON.parse(stale.stdout).error.code, 'configuration_conflict');
    const exported = join(installed.temporary, 'portable.json');
    run(['config', '--config-dir', config, 'export', exported], config);
    assert.ok(fs.statSync(exported).size > 0);
    const project = join(installed.temporary, 'bound project 中文'), nested = join(project, 'nested'), outside = join(installed.temporary, 'unbound project');
    fs.mkdirSync(nested, { recursive: true }); fs.mkdirSync(outside);
    const library = ui(config, 'profiles_read'), candidate = structuredClone(ui(config, 'read').draft.display);
    candidate.statusline_language = 'ko';
    const created = ui(config, 'profiles_apply', { action: 'save', name: 'Installed scheme', display: candidate, bind_path: project, expected_revision: library.revision });
    const scoped = ui(config, 'read', { target: { kind: 'project', path: nested } });
    assert.equal(scoped.configuration.profile_name, 'Installed scheme'); assert.equal(scoped.draft.display.statusline_language, 'ko');
    assert.notEqual(ui(config, 'read').draft.display.statusline_language, 'ko');
    assert.equal(JSON.parse(run(['config','project','resolve',outside,'--json'],config)).reason, 'unbound');
    scoped.draft.display.statusline_language = 'ja';
    ui(config,'apply',{draft:scoped.draft,expected_revision:scoped.revision,target:{kind:'project',path:nested}});
    assert.equal(ui(config,'profiles_read').profiles[0].display.statusline_language,'ja');
    const schemeFile=join(installed.temporary,'scheme export.json');
    run(['config','profile','export','Installed scheme',schemeFile],config);
    assert.equal(JSON.parse(run(['config','profile','import',schemeFile,'--dry-run'],config)).display.statusline_language,'ja');
    const diagnosis=JSON.parse(run(['diagnose','--input','-','--input-only','--json'],config,JSON.stringify({cwd:nested,model:{id:'installed'}})));
    assert.equal(diagnosis.configuration.profile_id,created.profiles[0].id);
    const missingTasks=join(installed.temporary,'task readonly missing');
    const task=JSON.parse(run(['task','show','--session-id','synthetic-session','--json'],missingTasks));
    assert.equal(task.prompt_id,null); assert.equal(task.version,1); assert.equal(fs.existsSync(missingTasks),false);
    verifyInstalledIconPresets(config);
    report.installed_write_protection = installedWriteProtection(installed, config, scoped.configuration.profile_name);
    report.installed_diagnostics = installedDiagnostics(installed, setup('Structured diagnostics 中文 &'));
    report.profile_project_task_cases = 8;
    checks.native_protocol = true;
});

function verifyInstalledIconPresets(config: string): void {
    const path = layoutPath(config, CONFIG_FILENAME), readDisplay = () => JSON.parse(fs.readFileSync(path, 'utf8'));
    const data = JSON.stringify({ model: { id: 'claude-icons' }, effort: { level: 'high' },
        context_window: { used_percentage: 27, remaining_percentage: 73 } });
    const render = (columns: number) => strip(run(['render'], config, data, { COLUMNS: String(columns) })).trim();
    const setIcons = (mode: string) => run(['config', 'set', 'icons', mode], config);

    assert.equal(readDisplay().formatting.icons, 'featured');
    assert.equal(readDisplay().schema_version, ICON_DISPLAY_SCHEMA);
    assert.match(render(120), /🤖 claude-icons high/u);

    run(['config', 'set-items', 'model-with-effort', 'context-remaining'], config);
    run(['config', 'layout', 'explicit', 'model-with-effort,context-remaining'], config);
    setIcons('off');
    const baseline = render(120), narrow = displayWidth(baseline) + 2;
    assert.match(baseline, /claude-icons high.*73%/u);
    assert.equal(readDisplay().schema_version, LEGACY_DISPLAY_SCHEMA);
    for (const [mode, model, context] of [
        ['featured', '🤖', ''], ['compact', '✦', '◔'], ['rich', '🤖', '📊'],
    ] as const) {
        setIcons(mode);
        assert.equal(readDisplay().schema_version, ICON_DISPLAY_SCHEMA);
        const wide = render(120);
        assert.equal(wide, model + ' ' + (context ? baseline.replace(' | ', ' | ' + context + ' ') : baseline));
        assert.equal(render(narrow), baseline, mode + ' yields its inherited icons before losing content');
    }

    run(['config', 'subagents', 'set-items', 'status', 'model-with-effort'], config);
    const child = JSON.stringify({ columns: 120, tasks: [{ id: 'agent', model: 'claude-sonnet-5', effort: 'high', status: 'failed' }] });
    const row = JSON.parse(run(['render-subagents'], config, child));
    assert.equal(row.id, 'agent');
    assert.match(strip(row.content), /✗.*🤖 .*sonnet-5.*high/u);

    run(['config', 'instance', 'main', 'set', 'model-with-effort', 'icon', '🧠'], config);
    const fixed = '🧠 ' + baseline;
    assert.equal(render(displayWidth(fixed) + 2), fixed);
    setIcons('off');
    assert.equal(render(120), fixed);
    assert.equal(readDisplay().schema_version, LEGACY_DISPLAY_SCHEMA);
    const before = fs.readFileSync(path), mode = fs.statSync(path).mode;
    run(['install', '--config-dir', config, '--no-native-editor', '--no-native-timing', '--no-live-metrics'], config);
    assert.deepEqual(fs.readFileSync(path), before);
    assert.equal(fs.statSync(path).mode, mode);
}
test('installed task viewer is available without installation and shares registered-language bounded reading', async () => {
    const config=join(installed.temporary,'task-viewer-readonly');
    assert(run(['task','--help'],config).includes('view --session-id'));
    const nonTty=invoke(['task','view','--session-id','session'],config);
    assert.equal(nonTty.status,2);assert(nonTty.stderr.includes('task show'));assert(!fs.existsSync(config));
    const viewerURL=pathToFileURL(join(installed.modules,'statusline-core/dist/src/editor/task-viewer.js')).href;
    const frameURL=pathToFileURL(join(installed.modules,'statusline-tui/dist/src/task-viewer.js')).href;
    const program = `
import assert from 'node:assert/strict';
import {taskViewer,receiveTask,taskViewerKey} from ${JSON.stringify(viewerURL)};
import {taskFrame} from ${JSON.stringify(frameURL)};
const languages = ${JSON.stringify(LANGUAGES)};
const captured = '2026-10-28T00:00:00Z';
for (const language of languages) {
    const view = taskViewer('session', null, language);
    receiveTask(view, {
        version: 1, session_id: 'session', prompt_id: 'prompt', captured_at: captured,
        status: 'running', phase: 'main', elapsed_seconds: 0, active_seconds: null, progress: {completed: 0, total: 1},
        agents: [{id: 'agent', parent_id: null, name: 'Worker', status: 'running', evidence: [
            {source: 'live_store', scope: 'subagent:agent', status: 'observed', observed_at: captured, freshness: 'current'},
        ]}], evidence: [], limitations: ['independent_snapshots'],
    });
    taskFrame(view, 80, 16);
    taskViewerKey(view, {key: 'down'});
    const anchor = view.selected;
    assert.equal(view.rows.find(row => row.key === anchor)?.agent, 'agent', language);
    taskViewerKey(view, {key: 'e'});
    for (const width of [32, 80, 120]) {
        const frame = taskFrame(view, width, 16);
        assert.equal(frame.rows.length, 16);
        assert(view.rows.some(row => row.text.includes('live_store')), language + ' lost the source identifier');
        assert(view.rows.some(row => row.text.includes(captured)), language + ' lost the source time');
    }
    taskViewerKey(view, {key: 'e'});
    taskFrame(view, 32, 16);
    assert.equal(view.selected, anchor, language + ' lost the subagent selection after resizing and closing sources');
}
console.log(JSON.stringify({languages,views:languages.length*3}));`;
    admitInstalledCommand(30000);
    const result=spawnSync(installed.node,['--input-type=module','-e',program],{cwd:installed.directory,env:installed.env,encoding:'utf8',timeout:30000});
    assert.equal(result.status,0,result.stderr);assert.equal(JSON.parse(result.stdout).views,LANGUAGES.length*3);assert(!fs.existsSync(config));
    const foreground = process.platform === 'win32' ? null : await taskRefreshPty(setup('task-viewer-foreground'),
        { executable: installed.node, args: [installed.entry] }, installed.directory, installed.env);
    Object.assign(report, installedTaskEvidence(LANGUAGES.length, foreground));
    checks.task_viewer = true;
});
test('installed setup checks, previews, cancels, saves and integrates in a real terminal', { timeout: 90000 }, async () => {
    const readonly = join(installed.temporary, 'setup readonly');
    const dry = invoke(['setup', '--dry-run'], readonly);
    assert([0,1].includes(dry.status!), dry.stdout + dry.stderr);
    assert.equal(fs.existsSync(readonly), false);
    assert.equal(invoke(['setup'], readonly).status, 2);
    assert.equal(fs.existsSync(readonly), false);
    for (const choice of ['cancel','save','integrate']) {
        const config = join(installed.temporary, 'setup ' + choice);
        fs.mkdirSync(config);
        fs.writeFileSync(join(config,'claude-statusline-native.json'),'{"schema_version":1,"native_editor":false}', { mode: 0o600 });
        fs.writeFileSync(join(config,'claude-statusline-features.json'),'{"schema_version":1,"experimental_slash_tui":false}', { mode: 0o600 });
        if (process.platform === 'win32') {
            const receipt=join(installed.temporary,'setup-console-'+choice+'.json');
            const child=startWindows([installed.node,driver,installed.modules,'windows-setup',config,receipt,choice],installed.directory,installed.env);
            try {
                const stop=performance.now()+20000;
                while(child.code()===null && performance.now()<stop) await new Promise(resolve=>setTimeout(resolve,20));
                assert.equal(child.code(),0,fs.existsSync(receipt)?fs.readFileSync(receipt,'utf8'):'No setup console receipt');
                const result=JSON.parse(fs.readFileSync(receipt,'utf8'));
                assert.equal(result.status,0);assert.equal(result.before_mode,result.after_mode);assert.equal(result.before_output_mode,result.after_output_mode);
            } finally { child.close(); }
        } else {
            const pty=openPty(config,100,30,installed.env,'en',{executable:installed.node,args:[driver,installed.modules,'setup-console',config],cwd:installed.directory});
            try {
                const press = async (keys: string, label: string) => {
                    pty.send(keys);
                    await pty.wait(output => strip(output.slice(output.lastIndexOf('\x1b[H'))).includes(t(label, 'en')));
                };
                await pty.wait(text=>text.includes('Environment and configuration checks'));
                if(choice==='cancel') pty.send('\x1b');
                else {
                    const files = fs.readdirSync(config).sort().map(name => {
                        const path = join(config, name);
                        return [name, fs.readFileSync(path), fs.statSync(path).mode] as const;
                    });
                    await press('\r', 'setup.choice');
                    await press('\r', 'preview.subject.preset');
                    await press('a', 'fields.global.theme.label');
                    await press('\x7f', 'quick.scenario');
                    await press('c', 'preview.subject.opening-draft');
                    await press('c', 'preview.subject.preset');
                    await press('\r', 'setup.review');
                    assert.deepEqual(fs.readdirSync(config).sort(), files.map(([name]) => name));
                    for (const [name, bytes, mode] of files) {
                        const path = join(config, name);
                        assert.deepEqual(fs.readFileSync(path), bytes);
                        assert.equal(fs.statSync(path).mode, mode);
                    }
                    pty.send((choice==='save'?'\x1b[B':'')+'\r');
                }
                await pty.exited();assert.equal(pty.child.exitCode,0,pty.captured().toString('utf8').slice(-3000));
                assert.deepEqual(pty.attributes(),pty.before);
            } finally { pty.close(); }
        }
        const displayPath=layoutPath(config, CONFIG_FILENAME);
        assert.equal(fs.existsSync(displayPath),choice!=='cancel');
        assert.equal(fs.existsSync(join(config,'settings.json')),choice==='integrate');
        if(choice!=='cancel') {
            const display=JSON.parse(fs.readFileSync(displayPath,'utf8'));
            assert.equal(display.schema_version,ICON_DISPLAY_SCHEMA);assert.equal(display.theme,'terminal');
            assert.equal(display.formatting.icons,'featured');
            assert.equal(display.instances.find((node:any)=>node.type_id==='session-cost').enabled,false);
        }
    }
    report.setup_cases=3;report.setup_host_version='synthetic 2.1.258; file integration and terminal journey';checks.setup=true;
});
test('installed external editor saves and cancels in a real native terminal', { timeout: 45000 }, async () => {
    const config = setup('external-editor');
    const settingsPath = join(config, 'settings.json'), settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    const displayPath = layoutPath(config, CONFIG_FILENAME);
    settings.statusLine.command = 'claude-statusline render';
    fs.writeFileSync(settingsPath, JSON.stringify(settings));
    fs.writeFileSync(displayPath, JSON.stringify(storageDisplay(defaultDisplay())), { mode: 0o600 });
    const pathEnv = { ...installed.env, PATH: dirname(installed.bin) + delimiter + installed.env.PATH };
    const journeyModule = join(installed.temporary, 'installed-editor-journey.mjs');
    if (process.platform === 'win32') fs.copyFileSync(fileURLToPath(new URL('./installed-editor-journey.js', import.meta.url)), journeyModule);
    for (const choice of editorJourneys) {
        const before = fs.readFileSync(displayPath), beforeMode = fs.statSync(displayPath).mode;
        const settingsBefore = fs.readFileSync(settingsPath), settingsMode = fs.statSync(settingsPath).mode;
        let output: string, columns = 100, rows = 30;
        if (process.platform === 'win32') {
            const invocation = bridge.prepare(config, { executable: installed.node, args: [installed.entry] }, installed.directory);
            const env = { ...pathEnv, [bridge.REQUEST_ENV]: invocation.path, [bridge.NONCE_ENV]: invocation.request.nonce, [bridge.RESULT_ENV]: invocation.result, [bridge.DEADLINE_ENV]: '30' };
            const receipt = join(installed.temporary, 'console-' + choice + '.json'), child = startWindows([installed.node, driver, installed.modules, 'windows-editor', config, receipt, choice, journeyModule], installed.directory, env);
            try {
                const stop = performance.now() + 16000;
                while (child.code() === null && performance.now() < stop)
                    await new Promise(resolve => setTimeout(resolve, 20));
                assert.equal(child.code(), 0, fs.existsSync(receipt) ? fs.readFileSync(receipt, 'utf8') : 'No Windows console receipt');
                const saved = JSON.parse(fs.readFileSync(receipt, 'utf8'));
                assert.equal(saved.before_mode, saved.after_mode);
                assert.equal(saved.before_output_mode, saved.after_output_mode);
                output = saved.output;
                columns = saved.columns;
                rows = saved.rows;
                assert.equal(bridge.started(invocation.directory, config, invocation.request.nonce).pid > 0, true);
                assert.equal(bridge.readResult(invocation.result, config).outcome, choice === 'cancel' ? 'cancelled' : 'updated');
                report.windows_bridge = { request: true, started: true, result: true, save: true, cancel: true };
            }
            finally {
                child.close();
                bridge.cleanup(invocation.directory);
            }
        }
        else {
            const p = openPty(config, 100, 30, pathEnv, 'en', { executable: installed.node, args: [installed.entry, '--language', 'en', 'configure', '--config-dir', config] });
            try {
                const journey = installedEditorJourney(choice, t('preview.subject.draft', 'en'), name => layoutPath(config, name));
                while (!journey.complete) {
                    let keys: string | null = null;
                    await p.wait(value => { keys = journey.next(value); return keys !== null; });
                    p.send(keys!);
                }
                await p.exited();
                assert.equal(p.child.exitCode, 0);
                assert.deepEqual(p.attributes(), p.before);
                output = p.captured().toString('utf8');
            }
            finally {
                await p.close();
            }
        }
        assert.ok(strip(output).includes(t('preview.subject.draft', 'en')));
        assert.ok(output.includes('\x1b[?1049l'));
        const capture = new Capture(columns, rows);
        capture.feed(output);
        const lastFrame = (capture.lastAlternate ?? capture.buffer).map(row => row.map(cell => cell.data).join('')).join('\n');
        assert.ok(lastFrame.includes(choice === 'cancel' ? 'Discard unsaved configuration changes?' : t('preview.subject.draft', 'en')));
        if (choice !== 'cancel') {
            const expected = defaultDisplay();
            expected.instances.find(item => item.id === 'model-with-effort')!.enabled = choice === 'restore';
            assert.deepEqual(JSON.parse(fs.readFileSync(displayPath, 'utf8')), storageDisplay(expected));
        } else {
            assert.deepEqual(fs.readFileSync(displayPath), before);
            assert.equal(fs.statSync(displayPath).mode, beforeMode);
        }
        assert.deepEqual(fs.readFileSync(settingsPath), settingsBefore);
        assert.equal(fs.statSync(settingsPath).mode, settingsMode);
    }
    checks.external_editor = true;
});
test('installed recovery restores interrupted editor publication without Python', () => {
    const config = setup('recover-config');
    run(['config', '--config-dir', config, 'set', 'colors', 'on'], config);
    const files = [join(config, 'settings.json'), layoutPath(config, CONFIG_FILENAME)];
    const before = files.map(path => fs.readFileSync(path));
    admitInstalledCommand(15000);
    const result = spawnSync(installed.node, [driver, installed.modules, 'crash', config], { cwd: installed.directory, env: installed.env, timeout: 15000 });
    assert.equal(result.error, undefined);
    assert.notEqual(result.status, 0);
    const directory = layoutPath(config, 'statusline_runtime/transactions');
    assert.equal(fs.readdirSync(directory).filter(name => name.endsWith('.json')).length, 1);
    run(['recover', '--config-dir', config, '--dry-run'], config);
    run(['recover', '--config-dir', config], config);
    for (const [index, path] of files.entries()) assert.deepEqual(fs.readFileSync(path), before[index]);
    assert.deepEqual(fs.readdirSync(directory), []);
    assert.match(run(['recover', '--config-dir', config], config), /No unfinished/u);
    report.installed_preference_repair = installedPreferenceRepair(installed, config);
    report.installed_skill_repair = installedSkillRepair(installed, setup('skill repair'));
    report.installed_storage_recovery = installedStorageRecovery(installed, setup('Storage recovery 中文 &'));
    checks.recovery = true;
});
test('installed candidate upgrades owned Python entry bytes while preserving opt-outs and the old environment', () => {
    const config = join(installed.temporary, 'python-upgrade'), python = join(installed.temporary, 'retained-pipx', process.platform === 'win32' ? 'claude-statusline.exe' : 'claude-statusline');
    fs.mkdirSync(dirname(python));
    fs.writeFileSync(python, 'old environment stays available');
    fs.mkdirSync(config);
    const raw = JSON.stringify({ statusLine: { type: 'command', command: JSON.stringify(python.replaceAll('\\', '/')) + ' render', padding: 2 }, env: { KEEP: 'yes' } });
    fs.writeFileSync(join(config, 'settings.json'), raw, { mode: 0o600 });
    const corpus = JSON.parse(fs.readFileSync(join(repoRoot, 'tests/fixtures/migration/ts-01/cases.json'), 'utf8'));
    const fixture = corpus.cases.find((row: any) => row.id === 'production-en-40');
    const display = JSON.stringify(corpus.configs[fixture.config_id]);
    fs.writeFileSync(join(config, 'claude-statusline.json'), display, { mode: 0o600 });
    fs.writeFileSync(join(config, 'claude-statusline-features.json'), '{"schema_version":1,"experimental_slash_tui":false}\n', { mode: 0o600 });
    run(['install', '--config-dir', config, '--no-native-editor', '--no-native-timing', '--no-live-metrics'], config);
    const value = JSON.parse(fs.readFileSync(join(config, 'settings.json'), 'utf8'));
    assert.equal(value.statusLine.padding, 2);
    assert.equal(value.env.KEEP, 'yes');
    assert.ok(value.statusLine.command.includes('entry.js'));
    assert.equal(fs.existsSync(join(config, 'skills/statusline-configure/SKILL.md')), false);
    assert.equal(fs.readFileSync(python, 'utf8'), 'old environment stays available');
    const backups = join(config, 'backups/statusline');
    const settingsBackup = fs.readdirSync(backups).map(name => join(backups, name, 'settings.json.before')).find(path => fs.existsSync(path) && fs.readFileSync(path, 'utf8') === raw);
    assert.ok(settingsBackup);
    run(['config', '--config-dir', config, 'set', 'colors', 'off'], config);
    const displayBackup = fs.readdirSync(backups).map(name => join(backups, name, 'claude-statusline.json.before')).find(path => fs.existsSync(path) && fs.readFileSync(path, 'utf8') === display);
    assert.ok(displayBackup);
    run(['uninstall', '--config-dir', config], config);
    // Deliberate downgrade: select the exact compatible before-images after
    // removing owned TS integration. Python is only the historical test oracle;
    // none of the candidate operations above had it on PATH.
    fs.copyFileSync(settingsBackup, join(config, 'settings.json'));
    fs.copyFileSync(displayBackup, join(config, 'claude-statusline.json'));
    const original = JSON.parse(fs.readFileSync(join(repoRoot, 'tests/fixtures/migration/ts-01/expected.json'), 'utf8'))[fixture.id].value;
    assert.equal(original.length, 1);
    const expected = mainPowerlineBaseline(fixture.id, original[0]) + '\n';
    assert.equal(run(['render'], config, JSON.stringify(fixture.input.payload), { COLUMNS: String(fixture.input.width + 2) }), expected);
    assert.equal(fs.readFileSync(join(config, 'settings.json'), 'utf8'), raw);
    assert.equal(fs.readFileSync(join(config, 'claude-statusline.json'), 'utf8'), display);
    report.compatible_backup_golden_replay = true;
    report.compatible_backup = { settings: raw, display, payload: fixture.input.payload, columns: fixture.input.width + 2, expected };
    checks.python_upgrade = true;
});

test('installed source operations approve commands separately and protect reviewed binding cleanup',async()=>{
    const config=setup('source-operations'),project=join(installed.temporary,'command project');fs.mkdirSync(project);
    const mode=join(project,'mode.txt'),gate=join(project,'release.txt');fs.writeFileSync(mode,'good');
    const before=fs.readFileSync(join(config,'settings.json'));
    const mutation=(action:string,extra={})=>ui(config,'sources_apply',{action,id:'periodic',expected_revision:ui(config,'sources_read').revision,...extra});
    // Keep the command alive until the consumer assertion has actually run.
    // Cross-platform CLI startup time must not decide whether it is still busy.
    const script='const fs=require("node:fs"),end=Date.now()+25000;function wait(){if(!fs.existsSync(process.argv[2])){if(Date.now()>end){process.exitCode=8;return;}setTimeout(wait,25);return;}setTimeout(()=>{if(fs.readFileSync(process.argv[1],"utf8")==="bad")process.exitCode=7;else process.stdout.write("42");},1500);}wait();';
    mutation('add',{source:{name:'Periodic',kind:'command',scope:{project,session:null,agent:null},ttl_seconds:1,settings:{executable:installed.node,args:['-e',script,mode,gate],cwd:project,input:{project:'project'},output:'text',timeout_ms:30000}}});
    const reviewed=ui(config,'source_review',{id:'periodic'}).review_revision;mutation('enable',{review_revision:reviewed});
    const context=ui(config,'source_context',{project,session:null,agent:null});
    const lifecycle=(session:string,seq:number,event='tick')=>JSON.parse(run(['runtime'],config,JSON.stringify({protocol_version:3,operation:'source_lifecycle',payload:{session_id:session,epoch:'installed',seq,project,host_version:'2.1.294',event}}))).result;
    assert.equal(lifecycle('one',0).scheduled,0);mutation('auto-on',{review_revision:reviewed});
    assert.equal(ui(config,'sources_read').version,3);assert.equal(ui(config,'sources_read').automatic[0].interval_seconds,300);
    assert.equal(lifecycle('one',1).scheduled,1);assert.equal(lifecycle('two',0).scheduled,0);
    const joined=ui(config,'source_refresh',{id:'periodic',context,owner:'installed-manual'});mutation('auto-off');assert.equal(ui(config,'source_status',{id:joined.id}).state,'running');
    fs.writeFileSync(gate,'release');
    const finish=async(id:string)=>{const end=Date.now()+40000;let job=ui(config,'source_status',{id});while(job.state==='running'&&Date.now()<end){await new Promise(resolve=>setTimeout(resolve,100));job=ui(config,'source_status',{id});}return job;};
    const good=await finish(joined.id);assert.equal(good.state,'completed');assert.equal(good.result.exit_code,0);assert.equal(good.result.summary,'42');
    fs.writeFileSync(mode,'bad');const failure=ui(config,'source_refresh',{id:'periodic',context,owner:'installed-failure'});assert.equal((await finish(failure.id)).state,'failed');
    const inspection=ui(config,'source_inspect',{id:'periodic',context,offset:0});assert.equal(inspection.view.value,'42');assert.equal(inspection.view.freshness,'stale');assert(inspection.last_success);assert.equal(inspection.jobs[0].result.exit_code,7);
    const binding=mutation('bind').binding;assert.equal(mutation('bind').binding.binding,binding.binding);
    ui(config,'source_draft',{owner:'installed-draft',bindings:[binding.binding],close:false});let inventory=ui(config,'source_bindings_review',{offset:0});assert.equal(inventory.rows.find((r:any)=>r.id===binding.binding).removable,false);
    ui(config,'source_draft',{owner:'installed-draft',bindings:[],close:true});inventory=ui(config,'source_bindings_review',{offset:0});assert.equal(inventory.rows.find((r:any)=>r.id===binding.binding).removable,true);
    ui(config,'source_bindings_cleanup',{revision:inventory.revision,ids:[binding.binding]});assert.equal(ui(config,'sources_read').bindings.length,0);assert.equal(ui(config,'sources_read').sources[0].enabled,true);assert.deepEqual(fs.readFileSync(join(config,'settings.json')),before);
    lifecycle('one',2,'end');lifecycle('two',1,'end');
    reportInstalledSourceOperations();
    function reportInstalledSourceOperations(){report.source_operations={separate_approval:true,interval_300:true,ttl_independent:true,non_git:true,manual_consumer_preserved:true,last_success_after_failure:true,execution_summary:true,bindings_reused:true,drafts_protected:true,reviewed_cleanup:true,settings_unchanged:true,model_calls:0};}
});

test('installed adaptive indicators and scene schemes retain semantic and persistence contracts',()=>{
    const config=phaseSync(appearancePhase('setup'), () => setup('appearance-scenarios')), schemes=APPEARANCE_SCHEMES;
    const common={languages:LANGUAGES,widths:[40,80,120],semantic_fitting:true,scenario_previews:true,round_trip:true,save_reopen:true,installed_modules:true,model_calls:0};
    const parts: {schemes:string[]}[]=[],executions: {scheme:string;timeout_ms:number;elapsed_ms:number;status:string}[]=[];
    report.appearance_scenario_executions=executions;
    // Each scene retains all registered languages, five samples and three widths.
    // The 120-second subprocess deadline bounds one scene, not all 450 previews.
    for(const scheme of schemes) phaseSync(appearancePhase(scheme), () => {
        const receipt=join(installed.temporary,'appearance-'+scheme+'.json'),started=performance.now();
        const execution={scheme,timeout_ms:APPEARANCE_MS,elapsed_ms:0,status:'running'};executions.push(execution);
        process.stdout.write(JSON.stringify({appearance_scenario:{scheme,phase:'start',timeout_ms:execution.timeout_ms}})+'\n');
        try{
            execFileSync(installed.node,[driver,installed.modules,'appearance-scenarios',config,receipt,scheme],{cwd:installed.directory,env:installed.env,timeout:execution.timeout_ms});
            const part=JSON.parse(fs.readFileSync(receipt,'utf8'));assert.deepEqual(part,{...common,schemes:[scheme]});parts.push(part);execution.status='pass';
        }catch(error){execution.status='fail';throw error;}
        finally{execution.elapsed_ms=performance.now()-started;process.stdout.write(JSON.stringify({appearance_scenario:execution})+'\n');}
    });
    phaseSync(appearancePhase('verify'), () => {
        const combined={...common,schemes:parts.flatMap(part=>part.schemes)};assert.deepEqual(combined,{...common,schemes});
        report.appearance_scenarios=combined;checks.appearance_scenarios=true;
    });
});
