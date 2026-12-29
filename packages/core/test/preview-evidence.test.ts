import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultDisplay } from '../src/config/display.js';
import { DEFAULT_HOST } from '../src/config/draft.js';
import { presentationEvidence } from '../src/editor/preview-evidence.js';
import { previewCaption, secondaryPreviewCaption } from '../src/editor/preview-view.js';
import { LANGUAGES, t } from '../src/i18n/messages.js';
import { displayWidth } from '../src/unicode/index.js';

test('preview captions keep input kind, width and effective padding in the minimum Native title', () => {
    const draft = { display: defaultDisplay(), host: { ...DEFAULT_HOST, padding: 32 } };
    for (const language of LANGUAGES) for (const scope of ['main', 'subagent'] as const) {
        const preview = { draft, scope, scenario: 'long-content', subject: 'opening-draft', width: 32 } as const;
        const padding = scope === 'main' ? 30 : 0;
        const caption = previewCaption(preview, language, 27);
        assert(caption.includes(t('preview.evidence.sample_short', language)), language);
        assert(caption.includes('32c'), language);
        assert(caption.includes(t('preview.evidence.padding_short', language, { padding })), language);
        assert(displayWidth(caption) <= 27, caption);
        const secondaryScope = scope === 'main' ? 'subagent' : 'main';
        const secondary = secondaryPreviewCaption(preview, secondaryScope, language);
        assert(secondary.includes(t('preview.evidence.padding_short', language, { padding: 30 - padding })), language);
    }
});

test('the unframed 32-column Native title keeps recognizable Chinese subjects and scenarios', () => {
    const draft = { display: defaultDisplay(), host: { ...DEFAULT_HOST, padding: 7 } };
    for (const [subject, scope, scenario, name, label] of [
        ['import', 'main', 'normal', '导入', '正常'],
        ['import', 'subagent', 'normal', '导入', '正常'],
        ['opening-draft', 'main', 'warning', '草稿', '警告'],
        ['whole-draft', 'subagent', 'warning', '草稿', '警告'],
        ['saved', 'subagent', 'normal', '已保存', '正常'],
    ] as const) {
        const title = previewCaption({ draft, scope, scenario, subject, width: 32 }, 'zh-CN', 29);
        assert(displayWidth(title) <= 29, title);
        for (const part of ['样例', name, label, '32c', scope === 'main' ? '距7' : '距0']) assert(title.includes(part), title);
    }
    const title = previewCaption({ draft, scope: 'main', scenario: 'normal', subject: 'import', width: 32 }, 'zh-CN', 27);
    assert(title.includes('导入') && title.includes('正常'), title);
});

test('presentation evidence reserves two main columns and never applies host padding to agent rows', () => {
    assert.deepEqual(presentationEvidence('supplied', 'draft', 'main', 2, 32),
        { input: 'supplied', settings: 'draft', width: 2, padding: 0 });
    assert.deepEqual(presentationEvidence('sample', 'saved', 'both', 12, 32),
        { input: 'sample', settings: 'saved', width: 12, padding: 10 });
    assert.deepEqual(presentationEvidence('supplied', 'saved', 'subagent', 80, 32),
        { input: 'supplied', settings: 'saved', width: 80, padding: 0 });
});
