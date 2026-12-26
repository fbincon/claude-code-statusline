import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import type { DisplayDraft } from '@fbincon/statusline-core/contracts/ui';
import { displayWidth } from '@fbincon/statusline-core/rendering/layout';
import { setup } from './final-support.js';
import { agentConfig, config, task } from './render-support.js';

function fixture(t: TestContext) {
    const f = setup(t);
    const save = (draft: DisplayDraft) => writeFileSync(f.displayPath, JSON.stringify(draft));
    const render = (input: unknown, columns?: string, insideClaude = true, command: 'render' | 'render-subagents' = 'render') => {
        const result = spawnSync(f.launch.executable, [...f.launch.args, command], {
            encoding: 'utf8',
            env: { ...process.env, CLAUDE_CONFIG_DIR: f.root, CLAUDECODE: insideClaude ? '1' : '', COLUMNS: columns },
            input: JSON.stringify(input),
            timeout: 10_000,
        });
        assert.ifError(result.error);
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stderr, '');
        return result.stdout;
    };
    return { ...f, save, render };
}

const version = '2.1.357';
const mainInput = (id: string) => ({ model: { id }, version });
const decoration = { padding: 'both', separator: 'arrow', start_cap: true, end_cap: true } as const;
function display(mode: 'auto' | 'explicit' = 'explicit'): DisplayDraft {
    const draft = config(['model'], { separator_style: 'powerline', powerline_glyph: 'ascii' });
    draft.instances = draft.instances.filter(instance => instance.enabled);
    draft.formatting.icons = 'legacy';
    Object.assign(draft.powerline, decoration);
    draft.layout = mode === 'auto' ? { mode, rows: [] } : { mode, rows: [['model']] };
    return draft;
}

test('live main Powerline counts the host gutters and both padding sides with a fixed icon', (t) => {
    const f = fixture(t), draft = display();
    draft.instances[0]!.options.icon = '🧠';
    f.save(draft);

    const wide = mainInput('W'.repeat(69));
    const wideRow = '< 🧠 ' + wide.model.id + ' >';
    assert.equal(displayWidth(wideRow), 76);
    assert.equal(f.render(wide, '80'), wideRow + '\n');

    const settings = '{"statusLine":{"padding":2}}\n';
    writeFileSync(f.settingsPath, settings, { mode: 0o600 });
    const mode = statSync(f.settingsPath).mode;
    const narrow = mainInput('N'.repeat(65));
    const narrowRow = '< 🧠 ' + narrow.model.id + ' >';
    assert.equal(displayWidth(narrowRow), 72);
    assert.equal(f.render(narrow, '80'), narrowRow + '\n');
    const fitted = f.render(wide, '80');
    assert.match(fitted, /^<.*>\n$/u);
    assert(displayWidth(fitted.trimEnd()) <= 72);
    assert.equal(f.render(wide, '80', false), wideRow + '\n');
    assert.equal(f.render({ model: wide.model }, '80'), wideRow + '\n');
    assert.equal(readFileSync(f.settingsPath, 'utf8'), settings);
    assert.equal(statSync(f.settingsPath).mode, mode);
});

test('live main Powerline adds inherited icons within the same visible width as the body', (t) => {
    const f = fixture(t), draft = display();
    draft.formatting.icons = 'featured';
    f.save(draft);
    writeFileSync(f.settingsPath, '{"statusLine":{"padding":2}}');

    const input = mainInput('model');
    assert.equal(f.render(input, '19'), '< model >\n');
    assert.equal(f.render(input, '20'), '< 🤖 model >\n');
});

test('live main Powerline renders within zero, one and two visible cells', (t) => {
    const f = fixture(t);
    writeFileSync(f.settingsPath, '{"statusLine":{"padding":2}}');
    for (const layout of ['explicit', 'auto'] as const) {
        f.save(display(layout));
        assert.equal(f.render(mainInput('A'), '8'), '');
        assert.equal(f.render(mainInput('A'), '9'), 'A\n');
        assert.equal(f.render(mainInput('界'), '9'), '…\n');
        assert.equal(f.render(mainInput('界'), '10'), '界\n');
    }
});

test('main Powerline uses the standalone text budget when terminal columns are unknown', (t) => {
    const f = fixture(t);
    f.save(display());
    writeFileSync(f.settingsPath, '{"statusLine":{"padding":2}}');
    const input = mainInput('X'.repeat(114)), row = '< ' + input.model.id + ' >';
    assert.equal(displayWidth(row), 118);
    for (const columns of [undefined, '', 'oops', '0', '9007199254740992']) {
        assert.equal(f.render(input, columns), row + '\n');
    }
});

test('unusable settings fall back to the host gutters and other render modes keep their own body widths', (t) => {
    const f = fixture(t), draft = display();
    const input = mainInput('W'.repeat(78));
    const row = '< ' + 'W'.repeat(72) + ' >';
    const safeBody = mainInput('W'.repeat(72));
    f.save(draft);
    for (const settings of ['{broken', '{"statusLine":{"padding":33}}']) {
        writeFileSync(f.settingsPath, settings);
        assert.equal(f.render(safeBody, '80'), row + '\n');
        assert.equal(readFileSync(f.settingsPath, 'utf8'), settings);
    }

    writeFileSync(f.settingsPath, '{"statusLine":{"padding":2}}');
    for (const separator_style of ['classic', 'compact'] as const) {
        f.save({ ...draft, separator_style });
        assert.equal(f.render(input, '80'), input.model.id + '\n');
    }

    const agents = agentConfig(['name'], {}, { ...draft });
    f.save(agents);
    const payload = { version, columns: 24, tasks: [task()] };
    const agent = f.render(payload, '5', true, 'render-subagents');
    assert.equal(agent, f.render(payload, '80', false, 'render-subagents'));
    const { id, content } = JSON.parse(agent) as { id: string; content: string };
    assert.equal(id, 'task-1');
    assert.match(content, /Explore/u);
    assert(displayWidth(content) <= 24);
});
