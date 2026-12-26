import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { defaultItem } from '@fbincon/statusline-core/config/display';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import type { Draft } from '@fbincon/statusline-core/contracts/ui';
import { configCommand } from '../src/config/commands.js';
import { subprocess } from './final-cli-support.js';
import { jsonBytes, legacy, selected, setup } from './final-support.js';
import { allFiles } from './runtime-support.js';

function explicit(t: TestContext, rows: string[][], disabled: string[] = [], types: Record<string, string> = {}) {
    const f = setup(t, true);
    const current = f.read();
    const draft: Draft = current.draft;
    draft.display.instances = rows.flat().map(id => ({
        id, type_id: types[id] ?? id, enabled: !disabled.includes(id), text: null, options: defaultItem(),
    }));
    draft.display.layout = { mode: 'explicit', rows };
    assert.equal(f.save(current).status, 0);
    return { ...f, command: (...args: string[]) => configCommand(args, f.service) };
}

test('CLI preserves a break from older configuration when placing a component after or before Git', t => {
    const f = setup(t);
    const original = [['model', 'hostname'], ['git', 'tokens']];
    const raw = jsonBytes({ ...legacy(7), items: original.flat(), item_options: {}, layout: { mode: 'explicit', rows: original } });
    f.io.write(f.displayPath, raw);
    assert.deepEqual(f.display().layout.rows, original);

    const move = (direction: string) => {
        const result = subprocess(f.root, ['config', 'instance', 'main', 'move', 'hostname', direction, 'git']);
        assert.equal(result.status, 0, result.stderr);
    };
    move('--after');
    assert.deepEqual(f.display().layout.rows, [['model'], ['git', 'hostname', 'tokens']]);
    move('--before');
    assert.deepEqual(f.display().layout.rows, original);

    const result = subprocess(f.root, ['config', 'layout', '--by-instance', 'explicit', 'model', 'hostname,git,tokens']);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(f.display().layout.rows, [['model'], ['hostname', 'git', 'tokens']]);
});

test('an explicit type-based layout keeps its requested row starts with disabled instances interleaved', t => {
    const f = explicit(t, [['model', 'worktree', 'hostname', 'git', 'context-used', 'tokens']], ['worktree', 'hostname']);
    f.command('layout', 'explicit', 'model,git', 'context-used,tokens');
    assert.deepEqual(f.display().layout.rows, [['model', 'worktree', 'hostname', 'git'], ['context-used', 'tokens']]);
    assert.deepEqual(selected(f.display()), ['model', 'git', 'context-used', 'tokens']);
});

test('enabled-only layout keeps the existing break before a disabled spacer and can move it explicitly', t => {
    const rows = [['model', 's1', 'git'], ['s2', 'tokens']];
    const f = explicit(t, rows, ['s1', 's2'], { s1: 'spacer', s2: 'spacer' });
    f.command('layout', '--by-instance', 'explicit', 'model,git', 'tokens');
    assert.deepEqual(f.display().layout.rows, rows);

    f.command('layout', '--by-instance', 'explicit', 'model', 'git,tokens');
    assert.deepEqual(f.display().layout.rows, [['model', 's1'], ['git', 's2', 'tokens']]);
});

test('CLI group moves and valid member reordering preserve the break before the whole group', t => {
    const f = explicit(t, [['model', 'hostname'], ['git', 'branch-diff', 'tokens'], ['version']]);
    f.command('group', 'main', 'create', 'changes', '--members', 'git,branch-diff', '--primary', 'git');
    f.command('group', 'main', 'move', 'changes', '--before', 'hostname');
    assert.deepEqual(f.display().layout.rows, [['model'], ['git', 'branch-diff', 'hostname', 'tokens'], ['version']]);

    f.command('instance', 'main', 'move', 'git', '--after', 'branch-diff');
    const result = f.display();
    assert.deepEqual(result.layout.rows, [['model'], ['branch-diff', 'git', 'hostname', 'tokens'], ['version']]);
    assert.deepEqual(result.groups[0]?.member_ids, ['branch-diff', 'git']);
    assert.equal(result.groups[0]?.primary_id, 'git');

    const before = allFiles(f.root);
    assert.throws(() => f.command('instance', 'main', 'move', 'hostname', '--before', 'git'),
        error => error instanceof ConfigError && error.key === 'composition.groups.invalid');
    assert.deepEqual(allFiles(f.root), before);
});

test('CLI order preserves a disabled row-start instance through reorder and later enable', t => {
    const f = explicit(t, [['model', 'hostname'], ['git', 'branch-diff', 'tokens'], ['version']], ['git']);
    const order = ['model', 'branch-diff', 'hostname', 'tokens', 'version'];
    f.command('order', ...order);
    const expected = [['model', 'branch-diff'], ['git', 'hostname', 'tokens'], ['version']];
    assert.deepEqual(f.display().layout.rows, expected);
    assert.deepEqual(selected(f.display()), order);

    const before = allFiles(f.root);
    assert.throws(() => f.command('order', ...order.slice(1)),
        error => error instanceof ConfigError && error.key === 'errors.service.order_must_contain_every_enabled_item_exactly');
    assert.deepEqual(allFiles(f.root), before);

    f.command('instance', 'main', 'enable', 'git');
    assert.deepEqual(f.display().layout.rows, expected);
    assert.deepEqual(selected(f.display()), expected.flat());
});

for (const action of ['set-items', 'apply'] as const) {
    test(`CLI ${action} preserves disabled row starts while choosing and ordering active components`, t => {
        const f = explicit(t, [['model', 'hostname'], ['git', 'branch-diff', 'tokens'], ['session-name', 'version']], ['git']);
        const items = ['model', 'branch-diff', 'hostname', 'session-name', 'version', 'context-used'];
        if (action === 'set-items') {
            f.command('set-items', ...items);
        } else {
            f.command('apply', '--items', ...items, '--colors', 'off', '--palette', 'ansi', '--directory-style', 'basename',
                '--separator-style', 'compact', '--padding', '0', '--refresh-interval', '1', '--hide-vim-mode-indicator', 'off');
        }
        const result = f.display();
        assert.deepEqual(result.layout.rows, [['model', 'branch-diff'], ['git', 'hostname', 'tokens'], ['session-name', 'version', 'context-used']]);
        assert.deepEqual(selected(result), items);
        assert.equal(result.instances.find(node => node.id === 'tokens')?.enabled, false);
    });
}

for (const action of ['order', 'set-items', 'apply'] as const) {
    test(`CLI ${action} moves disabled and newly unselected members with the row-start group`, t => {
        const startingRows = [['model', 'hostname'], ['git', 'branch-diff', 'context-used', 'tokens']];
        const f = explicit(t, startingRows, action === 'order' ? ['branch-diff'] : []);
        f.command('group', 'main', 'create', 'changes', '--members', 'git,branch-diff', '--primary', 'git');
        const items = ['model', 'hostname', 'context-used', 'tokens', 'git'];
        if (action === 'apply') {
            f.command('apply', '--items', ...items, '--colors', 'off', '--palette', 'ansi', '--directory-style', 'basename',
                '--separator-style', 'compact', '--padding', '0', '--refresh-interval', '1', '--hide-vim-mode-indicator', 'off');
        } else {
            f.command(action, ...items);
        }
        const display = f.display();
        assert.deepEqual(display.layout.rows, [['model', 'hostname', 'context-used', 'tokens'], ['git', 'branch-diff']]);
        assert.deepEqual(display.groups[0]?.member_ids, ['git', 'branch-diff']);
        assert.deepEqual(selected(display), items);
    });
}

test('CLI order keeps an unselected instance outside the moved group and leaves wholly disabled groups in place', t => {
    const f = explicit(t, [['model', 'hostname'], ['git', 'branch-diff', 'tokens'], ['current-dir', 'project-name', 'version']],
        ['hostname', 'current-dir', 'project-name']);
    f.command('group', 'main', 'create', 'changes', '--members', 'git,branch-diff', '--primary', 'git');
    f.command('group', 'main', 'create', 'paths', '--members', 'current-dir,project-name', '--primary', 'current-dir');
    const items = ['git', 'branch-diff', 'model', 'tokens', 'version'];
    f.command('order', ...items);
    const display = f.display();
    assert.deepEqual(display.layout.rows, [['git', 'branch-diff', 'hostname', 'model', 'tokens'], ['current-dir', 'project-name', 'version']]);
    assert.deepEqual(selected(display), items);
    assert.deepEqual(display.groups.map(group => group.member_ids), [['git', 'branch-diff'], ['current-dir', 'project-name']]);
});

test('CLI order permits internal reordering around a disabled group member and rejects separating selected members', t => {
    const f = explicit(t, [['model', 'hostname'], ['git', 'branch-diff', 'context-used', 'tokens']], ['branch-diff']);
    f.command('group', 'main', 'create', 'changes', '--members', 'git,branch-diff,context-used', '--primary', 'git');
    const before = allFiles(f.root);
    assert.throws(() => f.command('order', 'model', 'hostname', 'git', 'tokens', 'context-used'),
        error => error instanceof ConfigError && error.key === 'composition.groups.invalid');
    assert.deepEqual(allFiles(f.root), before);

    const items = ['model', 'hostname', 'context-used', 'git', 'tokens'];
    f.command('order', ...items);
    const display = f.display();
    assert.deepEqual(display.layout.rows, [['model', 'hostname'], ['context-used', 'branch-diff', 'git', 'tokens']]);
    assert.deepEqual(display.groups[0]?.member_ids, ['context-used', 'branch-diff', 'git']);
    assert.deepEqual(selected(display), items);
});

test('CLI row moves keep alignment review read-only until the matching revision and repairs are accepted', t => {
    const f = explicit(t, [['model', 'hostname'], ['git', 'branch-diff'], ['tokens']]);
    const current = f.read();
    const draft: Draft = current.draft;
    draft.display.layout.alignments = [{ id: 'columns', columns: [[
        { kind: 'instance', id: 'hostname' }, { kind: 'instance', id: 'git' },
    ]] }];
    assert.equal(f.save(current).status, 0);

    const before = allFiles(f.root), mode = statSync(f.displayPath).mode;
    const move = ['instance', 'main', 'move', 'hostname', '--after', 'git'];
    assert.throws(() => f.command(...move), error => error instanceof ConfigError && error.key === 'alignment.references');
    const review = JSON.parse(f.command(...move, '--dry-run'));
    const rows = [['model'], ['git', 'hostname', 'branch-diff'], ['tokens']];
    assert.deepEqual(review.draft.display.layout.rows, rows);
    assert.deepEqual(review.repairs.map((repair: { id: string }) => repair.id), ['columns']);
    assert.throws(() => f.command(...move, '--expected-revision', '0'.repeat(64), '--accept-alignments', 'columns'),
        error => error instanceof ConfigError && error.code === 'configuration_conflict');
    assert.deepEqual(allFiles(f.root), before);
    assert.equal(statSync(f.displayPath).mode, mode);

    f.command(...move, '--expected-revision', review.expected_revision, '--accept-alignments', 'columns');
    assert.deepEqual(f.display().layout.rows, rows);
    assert.deepEqual(f.display().layout.alignments, []);
});
