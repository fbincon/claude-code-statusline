import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { newInstance } from '@fbincon/statusline-core/editor/instances';
import type { DiagnoseResult, PreviewResult, Span } from '@fbincon/statusline-core/contracts/ui';
import type { PresentationEvidence } from '@fbincon/statusline-core/editor/preview-evidence';
import { main } from '../src/main.js';
import { ProfileService } from '../src/config/profiles.js';
import { runtimeContext } from '../src/runtime/context.js';
import { setup, jsonBytes } from './final-support.js';
import { config } from './render-support.js';
import { allFiles } from './runtime-support.js';

function literalDisplay(value: string) {
    const display = config([]);
    display.instances = [{ ...newInstance('text', []), text: value }];
    display.subagents.enabled = false;
    return display;
}

const rowText = (row: Span[]) => row.map(span => span.text).join('');

test('CLI previews label the sample and supplied input, the saved settings and the effective layout', async tctx => {
    const f = setup(tctx, true), profiles = new ProfileService(f.service, () => 'observed');
    const settings = JSON.parse(readFileSync(f.settingsPath, 'utf8'));
    settings.statusLine.padding = 17;
    writeFileSync(f.settingsPath, jsonBytes(settings));
    writeFileSync(f.displayPath, jsonBytes(literalDisplay('NO')));
    profiles.mutate({ action: 'save', name: 'Observed', display: literalDisplay('OK'), bind_path: f.root,
        expected_revision: profiles.read().revision });
    const bytes = allFiles(f.root);
    const fileModes = () => Object.fromEntries(readdirSync(f.root, { recursive: true, encoding: 'utf8' })
        .map(path => [path, statSync(join(f.root, path)).mode]));
    const modes = fileModes();
    const input = { workspace: { current_dir: f.root, project_dir: f.root }, model: { id: 'supplied' } };
    const call = async (args: string[]) => {
        let stdout = '', stderr = '';
        const status = await main(args, { ...f.context, runtime: runtimeContext(f.root, {}),
            stdin: () => JSON.stringify(input), stdout: line => { stdout += line; }, stderr: line => { stderr += line; } });
        assert.equal(status, 0, stderr);
        assert.equal(stderr, '');
        return stdout;
    };
    const preview = ['config', 'profile', 'preview', 'Observed', '--width', '5', '--scenario', 'zero'];
    const sample = JSON.parse(await call([...preview, '--json'])) as PreviewResult & { presentation: PresentationEvidence };
    assert.equal(sample.sample, true);
    assert.equal(sample.scenario, 'zero');
    assert.deepEqual(sample.presentation, { input: 'sample', settings: 'saved', width: 5, padding: 0 });
    assert.deepEqual(sample.main.map(rowText), ['OK']);
    const caption = (await call(['--language', 'zh-CN', ...preview])).split('\n')[0]!;
    assert(caption.includes(t('preview.evidence.input.sample', 'zh-CN')));
    assert(caption.includes(t('preview.evidence.settings.saved', 'zh-CN')));
    assert(caption.includes(t('preview.evidence.geometry', 'zh-CN', { width: 5, padding: 0 })));

    const diagnose = ['diagnose', '--input', '-', '--input-only', '--width', '5'];
    const report = JSON.parse(await call([...diagnose, '--json'])) as DiagnoseResult & { presentation: PresentationEvidence };
    assert.equal(report.sample, false);
    assert.equal(report.configuration?.profile_name, 'Observed');
    assert.deepEqual(report.presentation, { input: 'supplied', settings: 'saved', width: 5, padding: 3 });
    assert.deepEqual(report.output.map(row => rowText(row.spans)), ['   OK']);
    const subagents = JSON.parse(await call([...diagnose, '--scope', 'subagent', '--json']));
    assert.deepEqual(subagents.presentation, { input: 'supplied', settings: 'saved', width: 5, padding: 0 });
    assert.deepEqual(allFiles(f.root), bytes);
    assert.deepEqual(fileModes(), modes);
});
