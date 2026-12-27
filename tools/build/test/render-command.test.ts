import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { defaultDisplay, CONFIG_FILENAME } from '@fbincon/statusline-core/config/display';
import { updateDisplay } from '@fbincon/statusline-core/config/instances';
import { LANGUAGES } from '@fbincon/statusline-core/i18n/registry';
import { render } from '@fbincon/statusline-cli/rendering/main';
import { repoRoot } from '../../migration/ts-03/common.js';
import { bundleCollectors, bundleRenderCommand, bundleWindowsClient } from '../render-command.js';

test('the installed Windows client loads the renderer only on fallback', async t => {
    const scratch = mkdtempSync(join(repoRoot, 'dist', 'Windows client 中文 '));
    t.after(() => { removeTree(scratch); assert(!existsSync(scratch)); });
    const file = join(scratch, 'windows-main.js');
    await bundleWindowsClient(repoRoot, scratch);
    const source = readFileSync(file, 'utf8');
    assert(source.includes('import("@fbincon/statusline-cli/rendering/command")'));
    assert(!source.includes('generated-locales.js') && !source.includes('configuredRows('));
    assert(source.includes('render-worker.js'));
    await bundleWindowsClient(repoRoot, scratch);
    assert.equal(readFileSync(file, 'utf8'), source);
    const { windowsMain } = await import(pathToFileURL(file).href);
    const frames: string[] = [];
    await windowsMain(Buffer.from('{'), (text: string) => frames.push(text));
    assert.deepEqual(frames, ['']);
});

test('standalone collection workers bundle reproducibly without display catalogs or the main renderer', async t => {
    const scratch = mkdtempSync(join(repoRoot, 'dist', 'collectors 中文 '));
    t.after(() => { removeTree(scratch); assert(!existsSync(scratch)); });
    const paths = ['git-display-worker.js', 'usage-replay-worker.js'].map(name => join(scratch, name));
    await bundleCollectors(repoRoot, scratch);
    const contents = paths.map(file => readFileSync(file, 'utf8'));
    for (const code of contents) {
        assert(!code.includes('configuredRows(') && !code.includes('generated-locales.js'));
        assert(!code.includes(repoRoot));
    }
    await bundleCollectors(repoRoot, scratch);
    assert.deepEqual(paths.map(file => readFileSync(file, 'utf8')), contents);
});

test('packed render command is reproducible, relocatable and agrees with the shared renderer', async t => {
    // The scratch module resolves precisely the checkout's locked dependencies.
    const scratch = mkdtempSync(join(repoRoot, 'dist', 'render bundle 中文 '));
    t.after(() => { removeTree(scratch); assert(!existsSync(scratch)); });
    const file = join(scratch, 'command.js');
    await bundleRenderCommand(repoRoot, scratch);
    const bytes = readFileSync(file), map = readFileSync(file + '.map');
    assert(!bytes.includes(resolve(repoRoot)) && !map.includes(resolve(repoRoot)));
    assert(!bytes.includes('generated-locales.js'));
    assert(bytes.includes('@fbincon/statusline-core/editor/themes'));
    assert(bytes.includes('@fbincon/statusline-core/release'));
    assert(bytes.includes('git-display-worker.js'));
    await bundleRenderCommand(repoRoot, scratch);
    assert.deepEqual(readFileSync(file), bytes);
    assert.deepEqual(readFileSync(file + '.map'), map);

    const command = await import(pathToFileURL(file).href) as { render: typeof render };
    const options = { configDir: scratch };
    const main = JSON.stringify({ model: { id: 'model-测试' }, effort: { level: 'high' }, context_window: { used_percentage: 28 } });
    const agents = JSON.stringify({ columns: 80, tasks: [{ id: '1', name: 'Explore', type: 'local_agent',
        status: 'running', description: 'read files', model: 'demo' }] });
    for (const language of LANGUAGES) {
        const display = updateDisplay(defaultDisplay(), { items: ['model-with-effort', 'context-used'], statusline_language: language });
        writeFileSync(join(scratch, CONFIG_FILENAME), JSON.stringify(display));
        for (const [subagents, input] of [[false, main], [true, agents]] as const) {
            const expected = await render(() => input, options, subagents, '72');
            assert(expected.trim().length);
            assert.equal(await command.render(() => input, options, subagents, '72'), expected);
        }
    }
    for (const invalid of ['{', Buffer.from([0xff])])
        assert.equal(await command.render(() => invalid, options), '');
});
