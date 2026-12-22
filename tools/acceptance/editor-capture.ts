import { taskFixture } from './task-fixture.js';
/** Capture the installed external editor in a real PTY; reconstruct cells, never an OS screenshot. */
import * as fs from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { release } from 'node:os';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import assert from 'node:assert/strict';
import { installCandidate } from './install.js';
import { verifyDelivery } from '../build/verify.js';
import { sha256 } from '../build/files.js';
import { sourceHashes } from '../migration/ts-03/common.js';
import { createAcceptanceEnvelope, validateAcceptanceEnvelope } from '../checks/receipt.ts';
import { openPty } from '../migration/ts-04/test/pty.js';
import { Capture, TERMINAL_THEMES, XTERM_PALETTE, cellColumn, showsInputCaret, verifyColors } from '../migration/ts-04/capture.js';
import { renderCapture } from './render-capture.js';
import { LANGUAGES } from '@fbincon/statusline-core/i18n/registry';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { COMPLETE_SCHEMES } from '@fbincon/statusline-core/config/presets';
import { EDITOR_PAGES } from '@fbincon/statusline-core/editor/draft';
import { QUICK_ORDER } from '@fbincon/statusline-core/editor/quick-setup';
import { dimensions } from '@fbincon/statusline-tui/layout';
import { Canvas, ansiFrame } from '@fbincon/statusline-tui/drawing/canvas';
import { PROTOCOL_VERSION, type PreviewResult } from '@fbincon/statusline-core/contracts/ui';

const { values } = parseArgs({ options: { artifact: { type: 'string' }, commit: { type: 'string' }, output: { type: 'string' }, font: { type: 'string', multiple: true }, extended: { type: 'boolean' } } });
if (!values.artifact || !values.commit || !values.output || !values.font?.length)
    throw new Error('Require --artifact TGZ --commit FULL_SHA --output NEW_DIRECTORY --font FILE [--font FILE]');
if (process.platform === 'win32') throw new Error('POSIX PTY capture; Windows requires its console acceptance');
const artifact = verifyDelivery(resolve(values.artifact), values.commit);
assert.deepEqual(artifact.source.source_hashes, sourceHashes(), 'Capture tools differ from the installed source');
const output = resolve(values.output), fonts = values.font.map(path => resolve(path));
fs.mkdirSync(output);
const installed = installCandidate(values.artifact, values.commit), captures: Record<string, unknown>[] = [];
const monochrome: Record<string, unknown>[] = [];
const columns = 120, rows = 32;
try {
    const config = installed.env.CLAUDE_CONFIG_DIR;
    const run = (args: string[], input = '') => execFileSync(installed.node, [installed.entry, ...args], { cwd: installed.temporary, env: installed.env, input, timeout: 30000 });
    run(['install', '--no-native-editor', '--no-experimental-slash-tui', '--no-live-metrics']);
    run(['config', 'set', 'directory-style', 'home']);
    const sourceSpec = join(installed.temporary, 'capture-source.json');
    fs.writeFileSync(sourceSpec, JSON.stringify({ name: 'Sample JSON · 中文 日本語 한글', kind: 'json', settings: { path: join(installed.temporary, 'explicit-source.json') } }));
    run(['source', 'add', 'capture', '--file', sourceSpec]);
    fs.writeFileSync(sourceSpec, JSON.stringify({ name: 'Sample GitHub', kind: 'github', scope: { project: installed.temporary, session: null, agent: null }, settings: { repository: 'example/project', branch: 'main', account: 'example' } }));
    run(['source', 'add', 'capture-github', '--file', sourceSpec]);
    const githubReview = JSON.parse(run(['source', 'review', 'capture-github', '--json']).toString()).review_revision;
    run(['source', 'enable', 'capture-github', '--review', githubReview]);
    const sources = fs.readFileSync(join(config, 'claude-statusline-sources.json'));
    const settings = fs.readFileSync(join(config, 'settings.json'));
    const taskEvidence=taskFixture(config,'capture-session');
    for (const language of LANGUAGES) {
        run(['config', 'set', 'statusline-language', language]);
        run(['config', 'profile', 'save', 'Capture scheme', '--overwrite']);
        const display = fs.readFileSync(join(config, 'claude-statusline.json'));
        const profiles = fs.readFileSync(join(config, 'claude-statusline-profiles.json'));
        let pty = openPty(config, columns, rows, installed.env, language, { executable: installed.node, args: [installed.entry, '--language', language, 'configure'], cwd: installed.temporary });
        try {
            await pty.wait(text => text.includes(`\x1b[${rows};1H`));
            const latestScreen = (raw: Buffer | string, width = columns, height = rows) => {
                const screen = new Capture(width, height);
                screen.feed(raw.slice(Math.max(0, raw.lastIndexOf('\x1b[H'))));
                return screen;
            };
            const key = async (value: string, contains?: string) => {
                const length = pty.captured().length;
                pty.send(value);
                await pty.wait(text => Buffer.byteLength(text) > length &&
                    text.slice(text.lastIndexOf('\x1b[H')).includes(`\x1b[${rows};1H`) &&
                    (!contains || latestScreen(text).buffer.some(row => cellColumn(row, contains) >= 0)));
            };
            const capture = (page: string, width = columns, height = rows, expectedPreview?: Capture['buffer']) => {
                const raw = pty.captured();
                const screen = latestScreen(raw, width, height);
                const directory = join(output, language);
                fs.mkdirSync(directory, { recursive: true });
                fs.writeFileSync(join(directory, page + '.ansi'), raw);
                if (width >= 64 && height >= 18) {
                    for (const [foreground, background] of Object.values(TERMINAL_THEMES)) {
                        verifyColors(screen.buffer, width, height, foreground, background, {
                            colorSwatches: ['gradient-selector', 'theme-selector', 'row-background-selector'].includes(page),
                            fullReport: page.startsWith('task-'), expectedPreview,
                        });
                    }
                    const panel = dimensions(width, height).content;
                    for (const line of screen.buffer.slice(panel.innerY, panel.innerY + panel.innerHeight)) {
                        if (line[panel.innerX]?.data !== '─' || line[panel.innerX + 1]?.data !== ' ') continue;
                        assert(line.slice(panel.innerX, panel.innerX + panel.innerWidth)
                            .every(cell => cell.fg === 'cyan' && cell.bold), 'A group separator lost its heading style');
                    }
                }
                for (const [theme, [foreground, background]] of Object.entries(TERMINAL_THEMES)) {
                    if (!values.extended && theme !== 'dark') continue;
                    // Render named ANSI colors with the same palette used by verifyColors.
                    const cells = { columns: width, rows: height, cells: screen.buffer,
                        terminal_foreground: foreground, terminal_background: background, terminal_palette: XTERM_PALETTE };
                    const name = page + (theme === 'light' ? '-light' : '');
                    const json = JSON.stringify(cells);
                    fs.writeFileSync(join(directory, name + '.json'), json);
                    const image = renderCapture(cells, [0, 0, width, height], fonts);
                    fs.writeFileSync(join(directory, name + '.png'), image.png);
                    captures.push({ language, page, theme, columns: width, rows: height,
                        ansi_sha256: sha256(raw), cells_sha256: sha256(json), png_sha256: sha256(image.png),
                        width: image.width, height: image.height });
                }
                return screen.buffer.map(row => row.map(cell => cell.data).join(''));
            };
            const inputPosition = async (value: string, beforeCaret: string, label?: string) => {
                const { innerX, innerY, innerHeight } = dimensions(columns, rows).content;
                let location: { x: number; y: number } | undefined;
                await pty.wait(raw => {
                    const { buffer } = latestScreen(raw);
                    for (let y = innerY; y < innerY + innerHeight; y++) {
                        const row = buffer[y]!, marker = row[innerX];
                        if (marker?.data !== '›' || !marker.reverse || (label && cellColumn(row, '› ' + label + ':') !== innerX)) continue;
                        const x = cellColumn(row, value);
                        if (!showsInputCaret(row, x, value, beforeCaret, cell => !cell.reverse)) continue;
                        location = { x, y };
                        return true;
                    }
                    return false;
                });
                return location!;
            };
            const schemePreview = (id: string) => {
                const request=(operation:string,payload:unknown={})=>JSON.parse(run(['ui'],JSON.stringify({protocol_version:PROTOCOL_VERSION,operation,payload})).toString()).result;
                const candidate=request('preset',{preset:id,draft:request('read').draft}).draft;
                assert(candidate,'Preset must return a candidate draft');
                const { preview: panel, secondaryPreview } = dimensions(columns, rows, true);
                const { main, subagents } = request('preview', { draft: candidate, width: panel.innerWidth }) as PreviewResult;
                const split = secondaryPreview;
                const capacity = panel.innerHeight - (split ? 2 : 0);
                const primary = main.slice(0, main.length > capacity && capacity > 1 ? capacity - 1 : capacity);
                assert(primary.length, 'No production sample for ' + id);
                const samples = primary.map((spans, index) => ({ index, spans }));
                if (split && subagents[0]) samples.push({ index: capacity + 1, spans: subagents[0] });
                const canvas = new Canvas(columns, rows);
                for (const { index, spans } of samples) canvas.content(panel, index, spans.map(span => ({ ...span, reverse: false })));
                const expected=new Capture(columns,rows);expected.feed(ansiFrame(canvas.frame()));
                const check = () => pty.wait(raw => {
                    const actual = latestScreen(raw);
                    return samples.every(({ index }) => {
                        const y = panel.innerY + index;
                        const first = panel.innerX, last = first + panel.innerWidth;
                        return actual.buffer[y]!.slice(first, last).every((cell, i) => {
                            const wanted = expected.buffer[y]![first + i]!;
                            return cell.data === wanted.data && cell.bg === wanted.bg;
                        });
                    });
                });
                return { check, buffer: expected.buffer };
            };
            const selectRow = async (label: string) => {
                await key('\x1b[H');
                for (let index = 0; index < 64; index++) {
                    const screen = latestScreen(pty.captured());
                    if (screen.buffer.some(row => row.some(cell => cell.reverse) && cellColumn(row, label) >= 0)) return;
                    await key('\x1b[B');
                }
                throw new Error('Row not found in installed editor: ' + label);
            };
            // Match through the separator. Some languages start the block
            // padding label with the entire label for the host padding field.
            const selectSetting = (name: string) =>
                selectRow('› ' + t(name.startsWith('fields.') ? name : 'settings.' + name, language) + ':');
            for (const [index, page] of EDITOR_PAGES.entries()) {
                if (index) await key('\t');
                capture(page);
            }
            if (values.extended) {
                // Inspect the task from Settings before changing the display draft.
                await selectSetting('task-details');
                await key('\r', t('task.viewer.session_required', language));
                capture('task-identity');
                await key('capture-session');
                await key('\r', t('task.overview.elapsed', language, { value: '2.0s' }));
                const summary = capture('task-summary');
                assert(summary.some(row => row.includes('captured-task')));
                assert(summary.some(row => row.includes(t('task.value.completed', language))));
                assert(summary.some(row => row.includes('agent-beta')));
                await key('/agent-alpha\r', 'agent-alpha');
                await key('e', t('task.sources.agent_title', language));
                const evidence = capture('task-evidence');
                assert(evidence.some(row => row.includes(t('task.sources.agent_id', language, { value: 'agent-alpha' }))));
                assert(!evidence.some(row => row.includes('agent-beta')));
                await key('r');
                await key('e', t('task.overview.elapsed', language, { value: '2.0s' }));
                assert(latestScreen(pty.captured()).buffer.some(row =>
                    cellColumn(row, '›') >= 0 && cellColumn(row, 'agent-alpha') >= 0));
                await key('q', t('settings.task-details', language));
                assert.deepEqual(fs.readFileSync(taskEvidence.path), taskEvidence.bytes);

                await key('\x1b[Z');
                await key('\x1b[H');
                await key('\x1b[B\x1b[B ', t('layout.review_title', language));
                await key('a', t('settings.row-alignment', language));
                await key('\x1b[H\x1b[B\r', t('alignment.title', language)); capture('alignment-list');
                await key('\r'); await key('\x1b[B\x1b[C\x1b[B\x1b[C'); capture('alignment-form');
                await key('\x1b[F\r'); capture('alignment-draft');
                await key('\r\x1b[B\r', t('composition.structure.keep', language));
                await key('\x1b[B\r', t('alignment.create', language));
                await key('\x07');
                await key('\x1b[H\x1b[D', t('layout.review_auto_title', language));
                await key('a', t('settings.row-alignment', language));
                await key('\t\t');
                await key('\x02', t('composition.groups.title', language));
                capture('groups-list');
                await key('\x1b[B\r'); capture('groups-form');
                await key('\x1b[F\r'); capture('groups-draft');
                await key('\r\x1b[F\r', t('composition.structure.keep', language));
                await key('\x1b[B\r', t('composition.groups.create', language));
                await key('\x07');
                for (const type of ['context-used', 'session-cost-rate']) {
                    await key('\x01'); await key('/');
                    for (const character of type) await key(character);
                    await key('\r'); await key('\r');
                    await key('\x07'); // Leave the catalog before editing the configured instance.
                    await key('\x05');
                    await selectSetting(type === 'context-used' ? 'fields.item.presentation.label' : 'fields.item.cost_rate_basis.label');
                    await key('\x1b[C');
                    const screen = capture(type === 'context-used' ? 'indicator-controls' : 'cost-rate-controls');
                    const preview = dimensions(columns, rows).preview;
                    assert(screen.slice(preview.innerY, preview.innerY + preview.innerHeight).some(line => line.includes(type === 'context-used' ? '[' : '5.76')), 'The selected representation did not reach the installed preview');
                    if (type === 'context-used') {
                        await selectSetting('fields.item.foreground_gradient.label'); await key('\x1b[C'); capture('foreground-gradient');
                        await selectSetting('fields.item.background_gradient.label'); await key('\x1b[C'); capture('background-gradient');
                        await key('\r'); capture('gradient-selector'); await key('\x1b[H');
                        for(let index=0;index<12;index++)await key('\x1b[B');
                        await key('\r'); await key('\x15'); await key('#112233,#445566,#778899'); capture('gradient-custom'); await key('\r'); await key('\x13');
                    }
                    await key('\x07'); await key('\x18'); await key('\x1b[H');
                }
                await key('\x19', 'Sample JSON');
                capture('sources-list');
                await selectRow('Sample JSON');
                await key('\r', t('sources.review', language));
                capture('sources-actions');
                await selectRow(t('sources.review', language));
                await key('\r', t('sources.review_title', language));
                capture('sources-review');
                await key('\x1b[6~');
                capture('sources-review-details');
                await key('\x07');
                await selectRow(t('sources.diagnose', language));
                await key('\r', t('sources.diagnose', language));
                capture('source-summary');
                await key('\x07');
                await key('\x07', 'Sample GitHub');
                await selectRow(t('sources.bindings', language));
                await key('\r', t('sources.bindings', language));
                capture('source-bindings');
                await key('\x07', 'Sample GitHub');
                await selectRow('Sample GitHub');
                await key('\r', t('sources.auto-review', language));
                await selectRow(t('sources.auto-review', language));
                await key('\r', t('sources.policy_unsaved', language));
                capture('automatic-review');
                await key('\x1b[C'); capture('automatic-interval');
                await key('\x07');
                await key('\x07', 'Sample GitHub');
                await selectRow(t('sources.add', language));
                await key('\r', t('sources.command', language));
                capture('sources-kinds');
                await selectRow(t('sources.command', language));
                await key('\r');
                capture('sources-command');
                await key('\x07'); await key('\x07'); await key('\x07');
                const browsePreset = async (id: string) => {
                    await key('\x1b[H');
                    const index = QUICK_ORDER.indexOf(id);
                    assert(index >= 0, 'Missing built-in scheme in browser: ' + id);
                    for (let step = 0; step < index; step++) await key('\x1b[B');
                    const label = t('presets.' + id, language);
                    await pty.wait(raw => latestScreen(raw).buffer.some(row => cellColumn(row, '› ' + label) >= 0));
                };
                for (const id of COMPLETE_SCHEMES) {
                    await key('\x10', t('quick.title', language));
                    await browsePreset(id);
                    const expected = schemePreview(id);
                    await expected.check();
                    capture('scheme-' + id, columns, rows, expected.buffer);
                    await key('\r', t('quick.title', language) + ' · ' + t('quick.review', language));
                    await key('\x1b[B\x1b[B', t('quick.copy', language));
                    // The named-copy form fills the pane. Verify the production
                    // preview at review, then match that candidate in the form.
                    await expected.check();
                    const heading = t('quick.candidate_heading', language, { preset: t('presets.' + id, language) });
                    await key('\r', heading);
                    const copy = capture('scheme-copy-' + id);
                    assert(copy.some(row => row.includes(t('profiles.field.name', language))));
                    await key('\x07'); await key('\x07');
                }
                await key('\x10', t('quick.title', language));
                await browsePreset('daily-development');
                const expected = schemePreview('daily-development');
                await expected.check();
                capture('quick-scenario', columns, rows, expected.buffer);
                await key('a', t('fields.global.theme.label', language));
                capture('quick-appearance', columns, rows, expected.buffer);
                await key('\x7f');
                await key('\r', t('quick.title', language) + ' · ' + t('quick.review', language));
                capture('quick-review', columns, rows, expected.buffer);
                await key('\x07');
                await key('\x0f',t('profiles.title',language));
                capture('profiles-list');
                await key('\x1b[B\r',t('profiles.action.edit',language));
                capture('profiles-actions');
                await key('\x1b[B\x1b[B\r',t('profiles.field.name',language));
                capture('profiles-rename');
                await key('\x07'); await key('\x07');
                await key(' ');
                await key('\x0f',t('profiles.title',language));
                await selectRow('Capture scheme');
                await key('\r', t('profiles.action.edit', language));
                await key('\r', t('profiles.switch_title', language));
                const switching = capture('profiles-dirty-switch');
                assert(switching.some(row => row.includes('Capture scheme')));
                assert(switching.some(row => row.includes(t('profiles.discard', language))));
                await key('\x07'); await key('\x07'); await key(' ');
                // Exercise catalog guidance and semantic text focus through installed keys.
                for (const scope of ['main', 'subagent'] as const) {
                    const type = scope === 'main' ? 'task-active-timer' : 'status';
                    await key('\x01');
                    await key('/');
                    for (const character of type) await key(character);
                    await key('\r');
                    await key('\x05', t('guidance.title', language));
                    const guidance = capture('picker-guidance-' + scope);
                    const { innerY } = dimensions(columns, rows).content;
                    assert(guidance[innerY]!.includes(t(`items.${scope}.${type}.label`, language)));
                    await key('\x1b');
                    await key('\x1b');
                    await key('\x01');
                    await key('/');
                    for (const character of 'text') await key(character);
                    await key('\r');
                    await key('\r');
                    await key('\x07');
                    await key('\x05');
                    await key('\r');
                    await key('\x15');
                    const literal = '中文 日本語 한글 é 👩🏽‍💻';
                    await key(literal, '👩🏽‍💻');
                    await key('\r');
                    const body = capture('text-body-' + scope);
                    const preview = dimensions(columns, rows).preview;
                    assert(body.slice(preview.innerY, preview.innerY + preview.innerHeight).some(line => line.includes(literal)), 'Text body did not reach production preview');
                    await key('\x07');
                    await key(scope === 'main' ? '\t' : '\x1b[Z');
                }
                await key('\x06');
                assert(capture('category')[3]!.includes(t('catalog.search.choose_category', language)));
                await key('\x1b');
                await key('\x01');
                assert(capture('picker').at(-2)!.includes('Enter/Space ' + t('ui.hints.disable_component', language)));
                await key('/');
                for (const character of 'git') await key(character);
                await key('\r');
                capture('search');
                await key('\x1b');
                await key('\x05');
                const detail = capture('detail');
                assert.equal(detail.find(line => line.includes(t('settings.item-guidance', language)))?.match(/Enter/gu)?.length, 1);
                await key('\r');
                await key('\x15');
                const input = '中文 é 👩🏽‍💻';
                await key(input, '👩🏽‍💻');
                assert(capture('text-edit')[0]!.includes('*'));
                const textPosition = await inputPosition(input, input);
                await key('\x1b[D');
                assert.deepEqual(await inputPosition(input, '中文 é '), textPosition, 'Moving onto the emoji moved the input');
                await key('\x1b[H\x1b[C');
                assert.deepEqual(await inputPosition(input, '中'), textPosition, 'Moving onto the wide character moved the input');
                await key('标');
                assert.deepEqual(await inputPosition('中标文 é 👩🏽‍💻', '中标'), textPosition, 'Inserting in the middle moved the input start');
                capture('text-cursor');
                await key('\x1b');
                await key('\x1b[H');
                await key('\r',t('explain.title',language));
                capture('explanation');
                await key('\x07');
                await key('\x1b[B\r',t('guidance.title',language));
                capture('guidance');
                await key('\x1b');
                await key('\x07');
                await key('\x1b[Z');
                await selectSetting('fields.global.theme.label');await key('\r',t('colors.title',language));capture('theme-selector');await key('\x07');
                await selectSetting('fields.global.powerline.row_background_gradient.label');await key('\r',t('colors.title',language));capture('row-background-selector');await key('\x07');
                await key('\x16');capture('sample-warning');await key('\x17');capture('sample-width');
                await key('\x0c',t('diagnosis.title',language));capture('file-diagnosis-form');await key('\x07');
                for (const option of ['padding', 'separator', 'start_cap', 'end_cap', 'color_mode']) {
                    await selectSetting('fields.global.powerline.' + option + '.label');
                    await key('\x1b[C');
                }
                capture('powerline-controls');
                await selectSetting('padding');
                await key('9');
                await inputPosition('9', '9', t('settings.padding', language));
                capture('numeric');
                await key('9');
                capture('numeric-error');
                await key('\x1b');
                run(['config', 'export', 'statusline.json', '--overwrite']);
                const portablePath = join(installed.temporary, 'statusline.json');
                const portable = JSON.parse(fs.readFileSync(portablePath, 'utf8'));
                portable.draft.host.padding = 2;
                fs.writeFileSync(portablePath, JSON.stringify(portable));
                await selectSetting('package-management');await key('\r',t('package.ui.title',language));capture('package-local');
                await key('\x1b[F');capture('package-local-details');await key('q');
                await selectSetting('import-file');
                await key('\r');
                await key('\r', t('shortcuts.import-help', language, { select: 'S', full: 'F', accept: 'A' }));
                capture('review');
                await key('\r');
                capture('review-expanded');
                await key('s'); capture('review-selection-empty');
                await key('\x1b[B\x1b[B\x1b[B\x1b[B '); capture('review-selection-theme');
                await key('\r'); capture('review-selection-differences');
                await key('\x1b');
                await key('\x1b[H');
                for (let index = 0; index < 15; index++) await key('\x1b[B');
                const selected = capture('settings-focus').find(line => line.includes('› '));
                await key('\x1b[Z');
                await key('\x1b[F');
                capture('layout-focus');
                await key('\t');
                assert.equal(capture('settings-restored').find(line => line.includes('› ')), selected);
                await key('\t');
                for (const [width, height] of [[32, 12], [64, 18], [64, 19], [64, 20], [80, 24], [120, 30], [80, 48]]) {
                    const length = pty.captured().length;
                    pty.resize(width!, height!);
                    await pty.wait(text => Buffer.byteLength(text) > length &&
                        text.slice(text.lastIndexOf('\x1b[H')).includes(`\x1b[${height};1H`));
                    capture(`boundary-${width}x${height}`, width, height);
                }
            }
            pty.send('\x1b');
            if (values.extended) {
                await pty.wait(text => text.includes(t('ui.exit.unsaved', language)) && text.includes('› ' + t('ui.exit.keep', language)));
                pty.send('\x1b[B\r');
            }
            await pty.exited();
            assert.equal(pty.child.exitCode, 0);
            assert.deepEqual(pty.attributes(), pty.before, 'Terminal attributes were not restored');
            if(values.extended){
                await pty.close();
                pty=openPty(config,columns,rows,installed.env,language,{executable:installed.node,args:[installed.entry,'--language',language,'task','view','--session-id','capture-session'],cwd:installed.temporary});
                await pty.wait(text => text.includes('captured-task') &&
                    text.includes(t('task.overview.elapsed', language, { value: '2.0s' })) && text.includes(`\x1b[${rows};1H`));
                capture('task-standalone');
                pty.send('q');await pty.exited();assert.equal(pty.child.exitCode,0);assert.deepEqual(pty.attributes(),pty.before);
                assert.deepEqual(fs.readFileSync(taskEvidence.path),taskEvidence.bytes);
            }

            assert.deepEqual(fs.readFileSync(join(config, 'settings.json')), settings, 'Capture changed configuration');
            assert.deepEqual(fs.readFileSync(join(config, 'claude-statusline-sources.json')), sources, 'Cancelled automatic review changed source policy');
            assert.deepEqual(fs.readFileSync(join(config, 'claude-statusline.json')), display, 'Capture changed display configuration');
            assert.deepEqual(fs.readFileSync(join(config, 'claude-statusline-profiles.json')), profiles, 'Capture changed scheme collection');
        } finally { await pty.close(); }
    }
    if (values.extended) {
        const config = installed.env.CLAUDE_CONFIG_DIR;
        const display = fs.readFileSync(join(config, 'claude-statusline.json'));
        for (const TERM of ['vt100', 'vt220', 'xterm-mono', 'dumb']) {
            let pty = openPty(config, 80, 24, { ...installed.env, TERM, COLORTERM: 'truecolor', NO_COLOR: undefined }, 'en',
                { executable: installed.node, args: [installed.entry, '--language', 'en', 'configure'], cwd: installed.temporary });
            try {
                const supported = TERM !== 'dumb';
                await pty.wait(text => text.includes(supported ? '\x1b[24;1H' : 'Interactive configuration requires an ANSI/VT terminal'));
                const raw = pty.captured();
                assert(!/\x1b\[(?:3[0-9]|4[0-9]|9[0-7]|10[0-7])(?:;|m)/u.test(raw.toString('utf8')), TERM + ' emitted explicit colors');
                fs.writeFileSync(join(output, TERM + '.ansi'), raw);
                monochrome.push({ TERM, COLORTERM: 'truecolor', supported, explicit_colors: false, ansi_sha256: sha256(raw) });
                if (supported) pty.send('\x1b');
                await pty.exited();
                assert.equal(pty.child.exitCode, supported ? 0 : 2);
                assert.deepEqual(pty.attributes(), pty.before);
                assert.deepEqual(fs.readFileSync(join(config, 'claude-statusline.json')), display);
            } finally { await pty.close(); }
        }
    }
    const receiptSource = artifact.source.source_hashes['tools/checks/receipt.ts'];
    assert(receiptSource, 'Missing receipt module source identity');
    const envelope = createAcceptanceEnvelope({
        schema_version: 1, kind: 'acceptance-envelope', status: 'pass',
        producer: { kind: 'installed PTY terminal-cell reconstruction; not an OS screenshot' },
        source: { commit: values.commit, files_sha256: artifact.source.source_manifest_sha256 },
        artifact: { sha256: artifact.sha256, filename: basename(values.artifact), version: artifact.source.application_version },
        runtime: { node: process.version, platform: process.platform, arch: process.arch, os_release: release() },
        checks: [{ name: 'installed PTY terminal-cell reconstruction', status: 'pass' }],
        limitations: ['Installed PTY terminal-cell reconstruction; not an OS screenshot or human acceptance.'],
    });
    validateAcceptanceEnvelope(envelope);
    const report = { status: 'pass', kind: 'installed PTY terminal-cell reconstruction; not an OS screenshot', commit: values.commit, tarball_sha256: artifact.sha256,
        application_version: artifact.source.application_version, platform: process.platform, arch: process.arch, os_release: release(), node: process.version,
        collector_sha256: artifact.source.source_hashes['tools/acceptance/editor-capture.ts'], collector_dependencies: { 'tools/checks/receipt.ts': receiptSource },
        model_calls: 0, terminal_restored: true, extended: values.extended === true,
        sample_configuration: { directory_style: 'home', statusline_language: 'matches the interface language', data: 'fixed production preview samples' },
        font_sha256: Object.fromEntries(fonts.map(path => [basename(path), sha256(fs.readFileSync(path))])), captures, monochrome, envelope };
    fs.writeFileSync(join(output, 'editor-capture.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ status: 'pass', captures: captures.length, commit: values.commit, tarball_sha256: artifact.sha256 }));
} finally { installed.cleanup(); }
