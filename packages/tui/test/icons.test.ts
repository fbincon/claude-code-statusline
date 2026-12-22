import test from 'node:test';
import assert from 'node:assert/strict';
import type { Draft, Scope } from '@fbincon/statusline-core/contracts/ui';
import { t } from '@fbincon/statusline-core/i18n/messages';
import type { Key } from '@fbincon/statusline-core/terminal/key';
import { Session, type Backend } from '../src/session.js';
import { paint } from '../src/theme.js';
import { fixture, plain } from './fixtures.js';

function statusLine(draft: Draft, scope: Scope): string {
    const { display } = draft;
    const instances = scope === 'main' ? display.instances : display.subagents.instances;
    return instances.map(({ options }) =>
        [options.icon, options.label].filter(Boolean).join(' ')).join(' | ');
}

for (const [scope, language] of [['main', 'en'], ['subagent', 'zh-CN']] as const) {
    test(`external editor ${scope} previews, fixes and reopens the selected icon at 64×18`, async () => {
        const seed = fixture(language).editor;
        let stored = structuredClone(seed.baseline);
        stored.draft.display.formatting.icons = 'off';
        const section = (draft: Draft) => scope === 'main' ? draft.display : draft.display.subagents;
        const model = section(stored.draft).instances.find(node => node.type_id === 'model-with-effort')!;
        section(stored.draft).instances = [
            { ...model, id: 'primary-model', options: { ...model.options, label: 'Primary', icon: '◆' } },
            { ...model, id: 'review-model', options: { ...model.options, label: 'Review', icon: null } },
        ];
        const initial = structuredClone(stored.draft);
        const previews: Draft[] = [];
        const applied: { draft: Draft; expected_revision?: string }[] = [];
        const backend = { request(operation: string, payload: { draft: Draft; expected_revision?: string }) {
            if (operation === 'describe') return seed.description;
            if (operation === 'read') return structuredClone(stored);
            if (operation === 'read_ui_preferences') return { schema_version: 1, ui_language: language, warning: null };
            if (operation === 'read_editor_shortcuts') return { schema_version: 1, bindings: {}, revision: null, warning: null };
            if (operation === 'preview') {
                previews.push(payload.draft);
                return { sample: true, main: [[paint(statusLine(payload.draft, 'main'))]],
                    subagents: [[paint(statusLine(payload.draft, 'subagent'))]] };
            }
            if (operation === 'apply') {
                applied.push(payload);
                stored = { ...stored, draft: structuredClone(payload.draft), revision: '1'.repeat(64) };
                return { ...stored, changed: true, backup_dir: null };
            }
            throw new Error('Unexpected editor operation ' + operation);
        } } as Backend;
        let session = await Session.open(backend);
        const current = () => session.state.editor;
        const screen = () => plain(session.state, 64, 18).join('\n');
        const previewIcon = () => section(previews.at(-1)!).instances[1]!.options.icon;
        const icon = () => current().instance(scope, 'review-model')!.options.icon;
        const press = (key: string, modifiers: Partial<Key> = {}) =>
            session.key({ key, ...modifiers }, 64, 18);
        const chooseIcon = async () => {
            if (scope === 'subagent') await press('tab');
            await press('down');
            await press('e', { ctrl: true });
            assert.deepEqual(current().detail, { scope, id: 'review-model' });
            await press('home');
            for (const _ of session.state.rows()) {
                if (current().setting === 'choose-icon') break;
                await press('down');
            }
            assert.equal(current().setting, 'choose-icon');
            assert.ok(screen().includes(t('icons.choose', language)));
            await press('return');
        };
        const candidate = '🧠';
        const activeCandidate = '› ' + candidate + ' ' + (language === 'en' ? 'Brain' : '大脑');
        await chooseIcon();
        assert.ok(screen().includes('› ' + t('icons.inherit', language)));
        await press('down');
        await press('down');
        assert.ok(screen().includes(activeCandidate));
        assert.ok(screen().includes('◆ Primary | ' + candidate + ' Review'));
        assert.equal(previewIcon(), candidate);
        assert.deepEqual(current().draft, initial);
        assert.equal(current().history.undo.length, 0);
        assert.equal(applied.length, 0);

        await press('escape');
        assert.equal(current().setting, 'choose-icon');
        assert.equal(previewIcon(), null);
        assert.ok(screen().includes('◆ Primary | Review'));
        await press('return');
        await press('down');
        await press('down');
        await press('return');
        assert.equal(icon(), candidate);
        assert.equal(current().instance(scope, 'primary-model')!.options.icon, '◆');
        assert.equal(current().draft.display.formatting.icons, 'off');
        assert.equal(current().history.undo.length, 1);
        await press('z', { ctrl: true });
        assert.deepEqual(current().draft, initial);
        await press('r', { ctrl: true });
        assert.equal(icon(), candidate);
        assert.equal(applied.length, 0);

        assert.equal(await press('s', { ctrl: true }), 'save');
        assert.equal((await session.save()).outcome, 'updated');
        assert.equal(applied.length, 1);
        assert.equal(applied[0]!.expected_revision, '0'.repeat(64));
        assert.equal(section(stored.draft).instances[1]!.options.icon, candidate);
        session = await Session.open(backend);
        await chooseIcon();
        assert.ok(screen().includes(activeCandidate));

        await press('end');
        await press('up');
        assert.equal(previewIcon(), '');
        await press('return');
        assert.equal(icon(), '');
        await press('return');
        await press('home');
        assert.equal(previewIcon(), null);
        await press('return');
        assert.equal(icon(), null);

        await press('return');
        await press('end');
        await press('return');
        await press('u', { ctrl: true });
        await press('👩🏽‍💻', { paste: true });
        await press('return');
        assert.equal(icon(), '👩🏽‍💻');
        assert.equal(applied.length, 1);
    });
}
