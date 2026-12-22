import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { ReadStream, WriteStream } from 'node:tty';
import { fileURLToPath } from 'node:url';
import { defaultDisplay } from '@fbincon/statusline-core/config/display';
import { applyPreset, ROWS } from '@fbincon/statusline-core/config/presets';
import { SetupState } from '@fbincon/statusline-core/editor/setup';
import { LANGUAGES } from '@fbincon/statusline-core/i18n/registry';
import { t as translated } from '@fbincon/statusline-core/i18n/messages';
import { previewRows, samplePreviewData, SampleRenderState, SAMPLE_NOW } from '@fbincon/statusline-core/rendering/preview';
import { configuredRows } from '@fbincon/statusline-core/rendering/items';
import { previewRows as agentPreview, renderPayload } from '@fbincon/statusline-core/rendering/subagents';
import { displayWidth, strip } from '@fbincon/statusline-core/rendering/layout';
import { runSetup } from '@fbincon/statusline-tui/setup';
import { baseEnvironment, presentation } from '../src/rendering/environment.js';
import { previewAdapter } from '../src/rendering/preview.js';
import { installContext } from '../src/integration/install.js';
import { renderSkill } from '../src/integration/resources.js';
import { inspectSetup, applySetup, setupConnection } from '../src/integration/setup-service.js';
import { setLanguage } from '../src/config/preferences.js';
import { createStorage, jsonBytes } from '../src/config/storage.js';
import { recover } from '../src/recovery/service.js';
import { observeTransactions } from '../src/recovery/journal.js';
import { main } from '../src/main.js';

function fixture(t: TestContext, existing = true) {
    const root = fs.mkdtempSync(join(tmpdir(), 'statusline-setup-')), config = join(root, '配置 with spaces');
    t.after(() => fs.rmSync(root, {recursive:true,force:true}));
    const context = installContext(config, { executable: process.execPath, args: [fileURLToPath(new URL('../src/entry.js', import.meta.url))] }, [2,1,258], createStorage(), () => ({
        run() { assert.fail('disabled plugin called'); }, listing() { assert.fail('disabled plugin listed'); },
    }));
    if (existing) {
        fs.mkdirSync(config);
        fs.writeFileSync(join(config,'claude-statusline-native.json'),jsonBytes({schema_version:1,native_editor:false}));
        fs.writeFileSync(join(config,'claude-statusline-features.json'),jsonBytes({schema_version:1,experimental_slash_tui:false}));
    }
    return {root,config,context};
}
test('setup dry-run and non-TTY mode leave an absent configuration tree absent', async t => {
    const f=fixture(t,false); let output='';
    const environment={configDir:f.config,launch:f.context.launch,hostVersion:()=>[2,1,258],stdout:(v:string)=>output+=v,stderr:(v:string)=>output+=v};
    assert.equal(await main(['setup','--config-dir',f.config,'--dry-run'],environment),0);
    assert.match(output,/Read-only/); assert(!fs.existsSync(f.config));
    assert(output.includes(translated('setup.display_defaults', 'en')));
    assert(output.includes(translated('setup.connection.absent', 'en')));
    assert.equal(await main(['setup','--config-dir',f.config],environment),2);
    assert(!fs.existsSync(f.config));
    for(const version of [null,[2,1,1]]) {
        const inspected=inspectSetup({...f.context,version}); assert(inspected.canSave);assert(!inspected.canIntegrate);assert(!fs.existsSync(f.config));
    }
});
test('display-only setup distinguishes materializing defaults from an already-current disconnected display', t => {
    const f = fixture(t), initial = inspectSetup(f.context);
    assert.equal(initial.hasDisplay, false);
    assert.equal(initial.connection, 'absent');
    const target = join(f.config, 'claude-statusline.json');
    const stages: [string, boolean][] = [];
    const report = (stage: string, changed: boolean) => { stages.push([stage, changed]); };
    const applied = applySetup(f.context, initial, initial.draft!, false, report);
    assert.equal(applied.error, null);
    assert.equal(setupConnection(applied.saved!.effective), 'absent');
    const existing = inspectSetup(f.context);
    assert.equal(existing.hasDisplay, true);
    assert.equal(existing.connection, 'absent');
    const bytes = fs.readFileSync(target), mode = fs.statSync(target).mode;
    const repeated = applySetup(f.context, existing, existing.draft!, false, report);
    assert.equal(repeated.error, null);
    assert.deepEqual(stages, [['display', true], ['display', false]]);
    assert.deepEqual(fs.readFileSync(target), bytes);
    assert.equal(fs.statSync(target).mode, mode);
    assert(!fs.existsSync(join(f.config, 'settings.json')));
});
test('a blocked setup prints an executable replacement preview for this installation and configuration', async t => {
    const f = fixture(t);
    const settings = join(f.config, 'settings.json');
    fs.writeFileSync(settings, JSON.stringify({ statusLine: { type: 'command', command: 'third-party' } }), { mode: 0o600 });
    const snapshot = () => fs.readdirSync(f.config).sort().map(name => {
        const path = join(f.config, name);
        return { name, bytes: fs.readFileSync(path).toString('hex'), mode: fs.statSync(path).mode };
    });
    const before = snapshot();
    for (const language of ['en', 'zh-CN']) {
        let output = '';
        const code = await main(['--language', language, 'setup', '--dry-run', '--config-dir', f.config], {
            launch: f.context.launch, hostVersion: () => [2, 1, 258], stdout: value => { output += value; },
        });
        assert.equal(code, 1);
        const preview = output.split('\n').find(line => !line.startsWith('[') && line.includes(' install --force --dry-run --config-dir '));
        assert(preview, output);
        assert(output.split('\n').some(line => line.startsWith('[ERROR]') && line.endsWith(preview)));
        const result = process.platform === 'win32'
            ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', preview], { encoding: 'utf8' })
            : spawnSync('/bin/sh', ['-c', preview], { encoding: 'utf8' });
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /settings\.json/);
        assert.deepEqual(snapshot(), before);
    }
});
test('setup saves before integration, verifies resources, and can be repeated without resetting opt-outs', t => {
    const f=fixture(t), inspected=inspectSetup(f.context);assert(inspected.canIntegrate,JSON.stringify(inspected));
    const candidate={...inspected.draft!,display:applyPreset(inspected.draft!.display,'daily-development',()=> 'new')};
    const first=applySetup(f.context,inspected,candidate,true);
    assert.equal(first.error,null,JSON.stringify(first));assert.equal(first.stage,'verified');
    const settings=fs.readFileSync(join(f.config,'settings.json'));
    const next=inspectSetup(f.context), repeat=applySetup(f.context,next,next.draft!,true);
    assert.equal(next.hasDisplay, true);
    assert.equal(next.connection, 'owned');
    const displayOnly = applySetup(f.context, inspectSetup(f.context), next.draft!, false);
    assert.equal(setupConnection(displayOnly.saved!.effective), 'owned');
    assert.equal(displayOnly.saved?.changed, false);
    assert.equal(repeat.error,null);assert.equal(repeat.saved!.changed,false);assert.deepEqual(fs.readFileSync(join(f.config,'settings.json')),settings);
    assert.equal(JSON.parse(fs.readFileSync(join(f.config,'claude-statusline-native.json'),'utf8')).native_editor,false);
    assert(!fs.existsSync(join(f.config,'claude-statusline-runtime.json')));
});
test('setup installs the menu in the UI language selected after opening setup', t => {
    const f = fixture(t);
    const path = join(f.config, 'skills', 'statusline-config', 'SKILL.md');
    const beforeSave = inspectSetup(f.context);
    setLanguage(f.config, 'zh-CN', f.context.io);
    const displayOnly = applySetup(f.context, beforeSave, beforeSave.draft!, false);
    assert.equal(displayOnly.error, null);
    assert.equal(fs.existsSync(path), false);

    setLanguage(f.config, 'en', f.context.io);
    const beforeInstall = inspectSetup(f.context);
    setLanguage(f.config, 'zh-CN', f.context.io);
    const integrated = applySetup(f.context, beforeInstall, beforeInstall.draft!, true);
    assert.equal(integrated.error, null);
    assert.equal(integrated.stage, 'verified');
    const installed = fs.readFileSync(path);
    assert.deepEqual(installed, renderSkill(f.context.launch, false, 'zh-CN'));
    assert.notDeepEqual(installed, renderSkill(f.context.launch));
});
test('foreign integration allows display-only save and protects profile bindings and original host bytes', t => {
    const f=fixture(t), settings=Buffer.from('{"statusLine":{"type":"command","command":"other-renderer"},"theme":"light"}\n');
    fs.writeFileSync(join(f.config,'settings.json'),settings);
    const profiles=jsonBytes({version:1,profiles:[{id:'shared',name:'Shared',display:defaultDisplay()}],bindings:[{root:f.root,profile_id:'shared'}]});
    fs.writeFileSync(join(f.config,'claude-statusline-profiles.json'),profiles);
    const inspected=inspectSetup(f.context,f.root); assert(inspected.canSave);assert(!inspected.canIntegrate);
    assert.equal(inspected.connection, 'foreign');
    assert.equal(applySetup(f.context,inspected,inspected.draft!,true).stage,'review');
    const saved=applySetup(f.context,inspected,{...inspected.draft!,display:applyPreset(inspected.draft!.display,'quota-watch',()=> 'new')},false);
    assert.equal(saved.error,null);assert.equal(saved.stage,'display');
    assert.equal(setupConnection(saved.saved!.effective), 'foreign');
    assert.deepEqual(fs.readFileSync(join(f.config,'settings.json')),settings);
    assert.deepEqual(fs.readFileSync(join(f.config,'claude-statusline-profiles.json')),profiles);
});
test('setup checks do not migrate schema 8; explicit save backs up original bytes and detects stale reviews', t => {
    const f=fixture(t), {powerline:_,groups,subagents,...display}=defaultDisplay();
    const {groups:agentGroups,...oldAgents}=subagents, raw=jsonBytes({...display,subagents:oldAgents,schema_version:8});
    fs.writeFileSync(join(f.config,'claude-statusline.json'),raw);
    const inspected=inspectSetup(f.context);assert.deepEqual(fs.readFileSync(join(f.config,'claude-statusline.json')),raw);
    fs.writeFileSync(join(f.config,'settings.json'),'{}');
    assert.equal(applySetup(f.context,inspected,inspected.draft!,false).stage,'review');
    assert.deepEqual(fs.readFileSync(join(f.config,'claude-statusline.json')),raw);
    const next=inspectSetup(f.context),saved=applySetup(f.context,next,next.draft!,false);
    assert.equal(saved.error,null);assert.deepEqual(fs.readFileSync(join(saved.saved!.backup_dir!,'claude-statusline.json.before')),raw);
    assert.equal(JSON.parse(fs.readFileSync(join(f.config,'claude-statusline.json'),'utf8')).schema_version,17);
});
test('foreign linked integration resources permit saving display without following or modifying the link', t => {
    const f = fixture(t), foreign = join(f.root, 'foreign');
    fs.mkdirSync(foreign);
    fs.writeFileSync(join(foreign, 'preserve.txt'), 'foreign bytes');
    fs.symlinkSync(foreign, join(f.config, 'statusline-native'), process.platform === 'win32' ? 'junction' : 'dir');
    const inspected = inspectSetup(f.context);
    assert(inspected.canSave); assert(!inspected.canIntegrate);
    const saved = applySetup(f.context, inspected, inspected.draft!, false);
    assert.equal(saved.error, null); assert.equal(saved.stage, 'display');
    assert.deepEqual(fs.readdirSync(foreign), ['preserve.txt']);
    assert.equal(fs.readFileSync(join(foreign, 'preserve.txt'), 'utf8'), 'foreign bytes');
    assert(fs.lstatSync(join(f.config, 'statusline-native')).isSymbolicLink());
});
test('official plugin failure retains the saved display and reports the committed integration stage', t => {
    const f = fixture(t), calls: string[][] = [];
    fs.writeFileSync(join(f.config, 'claude-statusline-native.json'), jsonBytes({schema_version:1,native_editor:true}));
    const context = { ...f.context, version: [2, 1, 294], host: () => ({
        listing: (): [Record<string, unknown>[], Record<string, unknown>[]] => [[], []],
        run: (args: readonly string[]) => { calls.push([...args]); throw new Error('injected official validation failure'); },
    }) };
    const inspected = inspectSetup(context);
    assert(inspected.canIntegrate, JSON.stringify(inspected)); assert.equal(calls.length, 0);
    assert(inspected.notes.some(note => note.key === 'setup.plugins' && (note.params.native as {key:string}).key === 'setup.value.requested'), JSON.stringify(inspected.notes));
    const result = applySetup(context, inspected, inspected.draft!, true);
    assert.equal(result.stage, 'integration', JSON.stringify({result,calls})); assert(result.error); assert(result.installed!.failed);
    assert(calls.some(args => args[0] === 'validate'));
    assert(fs.existsSync(join(f.config, 'claude-statusline.json')));
    assert(fs.existsSync(join(f.config, 'settings.json')));
    assert(result.installed!.messages.length);
});
test('setup protects damaged configurations and rejects unowned local Mod resources before integration', t => {
    const f=fixture(t);
    fs.mkdirSync(join(f.config,'statusline-native'));
    const foreign=inspectSetup(f.context);assert(foreign.canSave);assert(!foreign.canIntegrate);
    assert.equal(applySetup(f.context,foreign,foreign.draft!,true).stage,'review');
    assert(!fs.existsSync(join(f.config,'claude-statusline.json')));
    fs.writeFileSync(join(f.config,'claude-statusline.json'),'{broken');
    const damaged=inspectSetup(f.context);assert(!damaged.canSave);
    assert.equal(fs.readFileSync(join(f.config,'claude-statusline.json'),'utf8'),'{broken');
    assert(!fs.existsSync(join(f.config,'statusline_runtime')));
});
test('setup reports partial installation failures and preserves display for a safe retry', t => {
    const f=fixture(t);let failed=false;
    f.context.io={...f.context.io,write(path,bytes){if(path===join(f.config,'settings.json')&&!failed){failed=true;throw new Error('injected installation write failure');} createStorage().write(path,bytes);}};
    const inspected=inspectSetup(f.context), result=applySetup(f.context,inspected,inspected.draft!,true);
    assert(result.error);assert.equal(result.stage,'display');assert(fs.existsSync(join(f.config,'claude-statusline.json')));
    recover(f.context);
    const next=inspectSetup(f.context);assert.equal(applySetup(f.context,next,next.draft!,true).stage,'verified');
});
test('a pending transaction blocks setup without recovery writes; explicit recovery permits retry', t => {
    const f=fixture(t),inspected=inspectSetup(f.context);
    const restore=observeTransactions(stage=>{if(stage==='prepared') throw new Error('interrupt after durable preparation');});
    try { assert(applySetup(f.context,inspected,inspected.draft!,false).error); } finally {restore();}
    assert(!inspectSetup(f.context).canSave);
    recover(f.context);
    const next=inspectSetup(f.context);assert(next.canSave);assert.equal(applySetup(f.context,next,next.draft!,false).error,null);
});
const sampleHome = '/sample';
test('setup previews solid Powerline arrows and saves the reviewed appearance', { timeout: 8000 }, async t => {
    const f = fixture(t), path = join(f.config, 'claude-statusline.json');
    const before = jsonBytes(defaultDisplay());
    fs.writeFileSync(path, before, { mode: 0o600 });
    const mode = fs.statSync(path).mode;
    const inspection = inspectSetup(f.context);
    assert(inspection.canSave && inspection.canIntegrate);
    const state = new SetupState(inspection, 'en');
    const render = await previewAdapter(sampleHome);
    const terminalInput = Object.assign(new PassThrough(), {
        isTTY: true, isRaw: false,
        setRawMode(value: boolean) { this.isRaw = value; return this; },
    });
    const terminalOutput = Object.assign(new PassThrough(), { isTTY: true, columns: 80, rows: 24 });
    const frames: string[] = [];
    terminalOutput.on('data', bytes => {
        const frame = String(bytes);
        if (frame.startsWith('\x1b[H')) frames.push(strip(frame)
            .replace(/\x1b\[\d+;1H/gu, '\n').replace(/\x1b\[[0-?]*[ -/]*[@-~]/gu, ''));
    });
    const running = runSetup(state, {
        preset: (draft, id) => ({ ...draft, display: applyPreset(draft.display, id, () => assert.fail('Duplicate built-in instance')) }),
        preview: (draft, width, scenario) => render(draft, width, undefined, scenario),
        review: () => [],
        language: () => assert.fail('Unexpected language change'),
    }, {
        input: terminalInput as unknown as ReadStream, output: terminalOutput as unknown as WriteStream,
        environment: { TERM: 'xterm-256color' }, deadline: performance.now() + 5000,
    });
    const turn = () => new Promise<void>(resolve => setImmediate(resolve));
    const show = async (keys: string) => {
        const prior = frames.length;
        terminalInput.write(keys);
        await turn();
        assert(frames.length > prior, 'Setup did not draw a new frame');
        return frames.at(-1)!;
    };
    const down = '\x1b[B';
    const settings = join(f.config, 'settings.json');
    const assertReadOnly = () => {
        assert.deepEqual(fs.readFileSync(path), before);
        assert.equal(fs.statSync(path).mode, mode);
        assert(!fs.existsSync(settings));
    };
    try {
        await turn();
        const ascii = await show('\r' + down + '\r' + down);
        assert.equal(state.quick?.preset, 'powerline-daily');
        assert.match(ascii, /Opus[^\n]*>/u);
        assert.doesNotMatch(ascii, /\ue0b0/u);
        const initial = state.quick!.candidate;
        assert(initial.display.powerline.row_background_gradient?.length);
        const menu = await show('a' + down.repeat(4));
        assert(menu.includes('› ' + translated('quick.powerline.apply', 'en')));
        assert(menu.includes(translated('quick.powerline.disable_gradient', 'en')));
        const solid = await show('\r');
        assert.match(solid, /Opus[^\n]*\ue0b0/u);
        const agents = await show('\t');
        assert.match(agents, /Explore[^\n]*\ue0b0/u);
        await show('\x7f\r');
        assert.equal(state.phase, 'review');
        const candidate = state.candidate!;
        assert.deepEqual(candidate, { ...initial, display: { ...initial.display, powerline_glyph: 'powerline',
            powerline: { ...initial.display.powerline, color_mode: 'continuous', row_background_gradient: null } } });
        assertReadOnly();
        const review = await show(down);
        assert(review.includes('> ' + translated('setup.save', 'en')));
        assert(review.includes(translated('quick.powerline.gradient_off', 'en')));
        assert(review.includes(translated('quick.powerline.font', 'en')));
        terminalInput.write('\r');
        assert.equal(await running, 'save');
        assertReadOnly();
        const saved = applySetup(f.context, inspection, candidate, false);
        assert.equal(saved.error, null);
        assert.equal(saved.stage, 'display');
        assert.deepEqual(inspectSetup(f.context).draft, candidate);
        assert(!fs.existsSync(settings));
    } finally {
        terminalInput.end();
        try { await running; } finally { terminalOutput.destroy(); }
    }
});

test('all 14 presets fit their actual layout and agent rows under the registered output languages', async () => {
    for (const language of LANGUAGES) {
        const env = baseEnvironment(await presentation(language), { now: () => SAMPLE_NOW, home: sampleHome });
        for (const id of Object.keys(ROWS)) {
            const scheme = applyPreset({ ...defaultDisplay(), statusline_language: language }, id, () => 'compact-input');
            const check = (lines: readonly string[], width: number, state: string) => {
                for (const line of lines) assert(displayWidth(line) <= width && !line.includes('\uFFFD'),
                    `${id}/${language}/${width}/${state}: ${strip(line)}`);
            };
            for (const width of [40, 80, 120]) {
                for (const separator_style of new Set([scheme.separator_style, 'compact', 'powerline'] as const)) {
                    const draft = { ...scheme, separator_style };
                    check(previewRows(draft, width, env, sampleHome), width, separator_style);
                    check(agentPreview(draft, width, env), width, separator_style);
                }
            }
            if (['en', 'zh-CN', 'de'].includes(language)) {
                for (const scene of ['zero', 'missing', 'critical', 'long-content', 'no-agents'] as const) {
                    check(previewRows(scheme, 40, env, sampleHome, 0, scene), 40, scene);
                    const agents = agentPreview(scheme, 40, env, scene);
                    check(agents, 40, scene);
                    if (scene === 'no-agents' || scene === 'missing') assert.deepEqual(agents, []);
                }
            }
        }
    }
});

test('presets retain the fields that distinguish their purpose at narrow widths', async () => {
    for (const lang of ['en', 'zh-CN'] as const) {
        const language = await presentation(lang), env = baseEnvironment(language, { home: sampleHome });
        const scheme = (id: string) => applyPreset({ ...defaultDisplay(), statusline_language: lang }, id, () => 'compact-input');
        const main = (id: string, width: number) => previewRows(scheme(id), width, env, sampleHome).map(strip);
        const context = language.text('context.remaining', { percentage: 73 });
        const cost = language.text('cost.session', { value: '0.12' });

        const daily = main('daily-development', 64);
        assert.equal(daily.length, 1);
        for (const value of ['Opus', 'src', 'feature/', context, '1m 42s'])
            assert(daily[0]!.includes(value), daily[0]);
        assert(!daily[0]!.includes(cost));
        for (const id of ['powerline-daily', 'light-readable']) {
            const rows = main(id, 40);
            assert(rows[0]?.includes('Opus') && rows[0].includes('src') && rows[0].includes('feature/'));
            assert(rows[1]?.includes('73%') && rows[1].includes('1m 42s') && rows[1].includes(cost));
        }
        const narrow = main('narrow-terminal', 40);
        assert(narrow.length > 1);
        for (const value of ['Opus', 'src', '73%', '1m 42s'])
            assert(narrow.some(row => row.includes(value)), narrow.join('\n'));

        const leftRight = main('left-right', 40)[0]!;
        assert(leftRight.includes('Opus') && / {2,}/u.test(leftRight) && leftRight.endsWith(context), leftRight);
        const repeated = main('repeated-metrics', 80)[0]!;
        assert(repeated.endsWith(language.text('tokens.in', { value: 1287500 }) + ' · 1.29M'), repeated);
    }
});

test('retained quota percentages identify their windows and distinguish stale or missing data from zero use', async () => {
    for (const lang of ['en', 'zh-CN'] as const) {
        const language = await presentation(lang), env = baseEnvironment(language, { now: () => SAMPLE_NOW, home: sampleHome });
        for (const id of ['monitoring', 'quota-watch', 'quota-cost']) {
            const scheme = applyPreset({ ...defaultDisplay(), statusline_language: lang }, id, () => assert.fail('duplicate built-in instance'));
            const quotaLabels = [language.text('limit.five_hour'), language.text('limit.weekly')];
            const plain = (width: number) => previewRows(scheme, width, env, sampleHome).map(strip)[0] ?? '';
            for (const [index, value] of [82, 64].entries()) {
                const named = language.text('limit.remaining', { label: quotaLabels[index], value });
                const phrase = language.text('indicator.remaining', { percentage: value });
                assert(plain(40).includes(named), `${lang}/${id}: ${plain(40)}`);
                for (const width of [16, 24, 32, 64, 80, 120]) {
                    const row = plain(width);
                    if (row.includes(phrase)) assert(row.includes(named), `${lang}/${id}/${width}: ${row}`);
                }
            }
            const data = samplePreviewData(sampleHome);
            const render = () => configuredRows(data, scheme, 40, env, (...args) => new SampleRenderState(...args));
            data.rate_limits = {};
            const unavailable = render();
            const at = (resets_at: number) => ({ used_percentage: 0, resets_at });
            data.rate_limits = { five_hour: at(SAMPLE_NOW - 1), seven_day: at(SAMPLE_NOW - 1) };
            assert.deepEqual(render(), unavailable);
            data.rate_limits = { five_hour: at(SAMPLE_NOW + 60), seven_day: at(SAMPLE_NOW + 60) };
            const zero = render().map(strip).join('\n');
            for (const label of quotaLabels) assert(zero.includes(language.text('limit.remaining', { label, value: 100 })), zero);
        }
    }
});

test('agent schemes keep task identity, time and content in a 40-cell row and retain failures', async () => {
    for (const lang of ['en', 'zh-CN'] as const) {
        const env = baseEnvironment(await presentation(lang), { now: () => SAMPLE_NOW, home: sampleHome });
        for (const id of ['agent-focus', 'agent-workbench']) {
            const scheme = applyPreset({ ...defaultDisplay(), statusline_language: lang }, id, () => assert.fail('duplicate built-in instance'));
            const first = strip(agentPreview(scheme, 40, env)[0]!);
            for (const field of ['⏱', 'Explore', '1m 18s', 'searching auth flow'])
                assert(first.includes(field), `${id}/${lang}: ${first}`);

            const tasks = ['running', 'completed', 'failed'].map(status => ({
                id: status, status, name: status, startTime: SAMPLE_NOW * 1000 - 1000,
                _frozen_duration_ms: 1000, model: 'claude-sonnet', label: 'Sample task',
            }));
            const preview = (icons: 'legacy' | 'ascii') => {
                const display = { ...scheme, formatting: { ...scheme.formatting, icons } };
                return Object.fromEntries(renderPayload({ columns: 80, tasks }, display, env, SAMPLE_NOW * 1000)
                    .map(row => [row.id, strip(row.content)]));
            };
            const legacy = preview('legacy'), ascii = preview('ascii');
            assert(legacy.failed?.includes('✗'));
            assert(ascii.failed?.trimStart().startsWith('fail'));
            assert.equal(legacy.completed, '');
            assert.equal(ascii.completed, '');
        }
    }
});
