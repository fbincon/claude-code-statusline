import type { Draft, PreviewResult, Scope, Span } from '../contracts/ui.js';
import { t, type Language } from '../i18n/messages.js';
import { clip, displayWidth } from '../unicode/index.js';
import { changePreview } from './change-review.js';
import { colorDraft } from './color-manager.js';
import type { Editor } from './draft.js';
import { iconPickerDraft } from './icon-picker.js';
import { reviewShortcutContext } from './import-review.js';
import { presentationEvidence } from './preview-evidence.js';
import { previewRows, previewScope, previewWidth, type PreviewScenario } from './preview-settings.js';
import { quickPreviewDraft } from './quick-setup.js';
import type { ShortcutContext } from './shortcut-map.js';

type PreviewSubject = 'draft' | 'whole-draft' | 'opening-draft' | 'candidate' | 'import' | 'preset' | 'saved';

interface PreviewSelection { draft: Draft; subject: PreviewSubject }
interface EditorPreview extends PreviewSelection { scope: Scope | 'both'; scenario: PreviewScenario; width: number }

function selectedPreview(editor: Editor): PreviewSelection {
    if (editor.changeReview) {
        const { kind, comparison, external } = editor.changeReview;
        return { draft: changePreview(editor), subject: kind === 'structure' ? 'candidate' : comparison === 1 && external ? 'saved' : 'draft' };
    }
    if (editor.reuse?.page === 'review' && editor.reuse.result && !editor.reuse.result.blocked.length)
        return { draft: editor.reuse.result.draft, subject: 'candidate' };
    if (editor.colors) return { draft: colorDraft(editor), subject: 'candidate' };
    if (editor.iconPicker) return { draft: iconPickerDraft(editor), subject: 'candidate' };
    if (editor.profiles?.candidate) return { draft: { ...editor.draft, display: editor.profiles.candidate }, subject: 'candidate' };
    if (editor.quick) return { draft: quickPreviewDraft(editor.quick), subject: editor.quick.compare ? 'opening-draft' : 'preset' };
    if (editor.review) return { draft: editor.review.result.draft,
        subject: editor.review.selective && !editor.review.selection?.length ? 'draft' : 'import' };
    return { draft: editor.draft, subject: editor.explanation || editor.guidanceScroll !== null ? 'whole-draft' : 'draft' };
}

export function editorPreviewDraft(editor: Editor): Draft {
    return selectedPreview(editor).draft;
}

export function editorPreview(editor: Editor, availableWidth: number): EditorPreview {
    return { ...selectedPreview(editor), scope: previewScope(editor), scenario: editor.previewScenario,
        width: previewWidth(availableWidth, editor.previewWidth) };
}

function geometryBadge(preview: EditorPreview, scope: Scope | 'both', language: Language): string {
    const { width, padding } = presentationEvidence('sample', preview.subject === 'saved' ? 'saved' : 'draft',
        scope, preview.width, preview.draft.host.padding);
    const key = scope === 'both' ? 'preview.evidence.main_padding_short' : 'preview.evidence.padding_short';
    return width + 'c ' + t(key, language, { padding });
}

export function secondaryPreviewCaption(preview: EditorPreview, scope: Scope, language: Language): string {
    return t('preview.scope.' + scope, language) + ' · ' + geometryBadge(preview, scope, language);
}

/** Leave room for input, settings, scope, scenario and geometry before adding optional actions. */
export function previewCaption(preview: EditorPreview, language: Language, limit: number, optional: readonly string[] = []): string {
    const subject = 'preview.subject.' + preview.subject, scope = 'preview.scope.' + preview.scope;
    const scenario = t('preview.scenario.' + preview.scenario, language);
    const geometry = geometryBadge(preview, preview.scope, language);
    const full = [t(subject, language), t(scope, language), scenario, geometry].join(' · ');
    if (displayWidth(full) > limit) {
        const input = t('preview.evidence.sample_short', language);
        const name = t(subject + '.short', language);
        const shortScenario = t('preview.scenario_short.' + preview.scenario, language, {}, scenario);
        const labelRoom = limit - displayWidth(input) - displayWidth(geometry) - 4;
        const scenarioGoal = Math.min(4, displayWidth(shortScenario));
        const nameGoal = preview.subject === 'saved' ? displayWidth(name) : Math.min(4, displayWidth(name));
        const scopeName = t(scope + '.short', language);
        const shortScope = preview.scope === 'both' ? scopeName :
            t('native.tabs.short.' + (preview.scope === 'main' ? 'main' : 'subagents'), language);
        // Preserve the complete short scope on the quick comparison page.
        // For longer localized labels use at least two cells each for the
        // opening draft and scenario before falling back to the tab name.
        const opening = preview.subject === 'opening-draft';
        const scopeRoom = Math.max(1, labelRoom - (opening ? 4 : nameGoal + scenarioGoal));
        const region = displayWidth(scopeName) <= scopeRoom || displayWidth(shortScope) >= displayWidth(scopeName) ?
            clip(scopeName, Math.max(1, labelRoom - 4)) : clip(shortScope, Math.max(1, labelRoom - 4));
        const available = labelRoom - displayWidth(region);
        const nameRoom = Math.min(opening ? available - 2 : available, Math.max(nameGoal, available - scenarioGoal));
        const compactName = displayWidth(name) > nameRoom &&
            (preview.subject === 'opening-draft' || preview.subject === 'whole-draft') ?
            t('preview.subject.draft.short', language) : name;
        // Four cells can hold two CJK characters. An ellipsis would replace
        // the second character and can obscure the entire word.
        const subjectLabel = clip(compactName, nameRoom, nameRoom <= 4 ? '' : '…');
        const scenarioRoom = available - displayWidth(subjectLabel);
        const scenarioLabel = clip(shortScenario, scenarioRoom, scenarioRoom <= 4 ? '' : '…');
        return [input, subjectLabel, region, scenarioLabel, geometry].filter(Boolean).join(' ');
    }
    let result = full;
    for (const detail of optional) if (detail && displayWidth(result + ' · ' + detail) <= limit) result += ' · ' + detail;
    return result;
}

export function previewRowBinding(editor: Editor, preview: PreviewResult | null, page: ShortcutContext): string {
    if (!preview || editor.packageLocked || editor.saveState === 'pending' || editor.colors?.input ||
        editor.quick && !editor.quick.compare && editor.quick.load !== 'ready') return '';
    if (preview.scenario && preview.scenario !== editor.previewScenario) return '';
    const rows = previewScope(editor) === 'main' ? preview.main : preview.subagents;
    if (rows.length < 2) return '';
    const context = editor.quick ? 'quick' : editor.review ? reviewShortcutContext(editor.review) : editor.groupManager ? 'groups'
        : editor.colors ? 'colors' : editor.iconPicker ? 'icon-picker' : editor.inDraftView ? page : null;
    return context ? editor.shortcuts.hint(context, 'preview-row') : '';
}

export function previewRowHint(editor: Editor, preview: PreviewResult | null, language: Language, page: ShortcutContext): string {
    const key = previewRowBinding(editor, preview, page);
    return key ? t('preview.next_row_hint', language, { key }) : '';
}

export function samplePreview(editor: Editor, display: Draft['display'], preview: PreviewResult | null, language: Language,
    status: { busy?: boolean; error?: string; scope?: Scope } = {}): { rows: Span[][]; empty: string } {
    const tr = (key: string) => t(key, language);
    if (editor.quick?.stale) return { rows: [], empty: tr('history.stale') };
    if (editor.quick && !editor.quick.compare && editor.quick.load !== 'ready')
        return { rows: [], empty: tr(editor.quick.load === 'pending' ? 'quick.wait' : 'quick.failed') };
    if (status.busy) return { rows: [], empty: tr('native.ui.client.draw.loading_sample_preview') };
    if (status.error) return { rows: [], empty: status.error };
    if (!preview || preview.scenario && preview.scenario !== editor.previewScenario)
        return { rows: [], empty: tr('native.ui.client.draw.loading_sample_preview') };
    const rows = status.scope ? status.scope === 'main' ? preview.main : preview.subagents : previewRows(editor, preview);
    if (rows.length) return { rows, empty: '' };
    const subagents = (status.scope ?? previewScope(editor)) === 'subagent';
    if (subagents && !display.subagents.enabled) return { rows, empty: tr('preview.empty_subagents_off') };
    const instances = subagents ? display.subagents.instances : display.instances;
    if (!instances.some(item => item.enabled)) return { rows, empty: tr('ui.drawing.no_enabled_items') };
    const noAgents = subagents && ['no-agents', 'missing'].includes(editor.previewScenario);
    return { rows, empty: tr(noAgents ? 'preview.empty_no_agents' : 'preview.empty_no_values') };
}
