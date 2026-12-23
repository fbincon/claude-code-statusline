import type { BindingReview, Scope, SourceDefinition, SourcesResult } from '../contracts/ui.js';
import { t, type Language } from '../i18n/messages.js';
import { displayWidth } from '../unicode/index.js';
import type { Editor } from './draft.js';
import { compactInstanceName } from './instances.js';
import type { SourceManager } from './source-manager.js';

export interface SourceTarget { scope: Scope; id: string }

export function reviewedBinding(m: SourceManager): BindingReview['rows'][number] | undefined {
    const row = m.bindingReview?.rows.find(row => row.id === m.bindingSelection && row.removable);
    if (row && m.bindingLibrary?.bindings.some(binding => binding.id === row.id && binding.source_id === row.source_id)) return row;
    return undefined;
}

export function componentLabel(editor: Editor, target: SourceTarget, language: Language): string {
    return t('sources.component', language, { scope: t('sources.scope_' + target.scope, language),
        name: editor.instanceLabel(target.scope, target.id, language) });
}

export function sourceOrdinal(current: SourceDefinition, library: SourcesResult | null): number | undefined {
    const same = library?.sources.filter(entry => entry.name === current.name);
    if (!same || same.length < 2) return undefined;
    const index = same.findIndex(entry => entry.id === current.id);
    return index >= 0 ? index + 1 : undefined;
}

function sourceLabel(current: SourceDefinition, library: SourcesResult | null): string {
    return sourceOrdinal(current, library) ? current.name + ' [' + current.id + ']' : current.name;
}

export function bindingCandidateLabel(editor: Editor, target: SourceTarget, language: Language, width?: number): string {
    const info = editor.instanceIdentity(target.scope, target.id, language);
    if (!info) return componentLabel(editor, target, language);
    const scope = t('sources.scope_' + target.scope, language);
    const prefix = t(info.enabled ? 'values.on' : 'values.off', language) + ' · ' + scope + ' · ';
    const ordinal = info.count > 1 ? info.ordinal : undefined;
    const name = width === undefined ? editor.instanceLabel(target.scope, target.id, language)
        : compactInstanceName(info.name, ordinal, width - displayWidth(prefix));
    return prefix + name;
}

export function bindingTransition(editor: Editor, target: SourceTarget, candidate: SourceDefinition | undefined, language: Language, width?: number): string[] {
    const m = editor.sources!;
    const reference = editor.instance(target.scope, target.id)?.source;
    const mapping = m.library?.bindings.find(entry => entry.id === reference?.binding);
    const prior = m.library?.sources.find(entry => entry.id === mapping?.source_id);
    const none = t('sources.binding_none', language);
    const unresolved = !prior && reference?.binding
        ? t('sources.binding_unresolved', language, { id: mapping?.source_id ?? reference.binding }) : none;
    const label = (key: string, source: SourceDefinition | undefined, fallback: string) => {
        const full = t(key, language, { source: source ? sourceLabel(source, m.library) : fallback });
        if (!source || width === undefined || displayWidth(full) <= width) return full;
        const budget = width - displayWidth(t(key, language, { source: '' }));
        return t(key, language, { source: compactInstanceName(source.name, sourceOrdinal(source, m.library), budget) });
    };
    return [
        label('sources.binding_from', prior, unresolved),
        label('sources.binding_to', m.page === 'bind' ? candidate : undefined, none),
    ];
}

export function bindingCleanupFacts(m: SourceManager, language: Language, width: number): string[] {
    const row = reviewedBinding(m);
    if (!row) return [t('sources.binding_review_changed', language)];
    const current = m.bindingLibrary?.sources.find(entry => entry.id === row.source_id);
    const name = current ? compactInstanceName(current.name, sourceOrdinal(current, m.bindingLibrary), width)
        : t('sources.binding_unresolved', language, { id: row.source_id });
    return [
        name,
        t('sources.field.id', language) + ': ' + row.source_id,
        t('sources.binding_id', language, { id: row.id }),
        ...(current && name.includes('…') ? [current.name] : []),
    ];
}
