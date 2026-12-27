import { grouped } from './numeric-format.js';
import type { InstanceDraft, SourceView, FormattingDraft, Scope } from '../contracts/ui.js';
import type { RenderEnvironment } from './context.js';
import { safeLink } from '../terminal/links.js';
import { sanitizePayloadText } from './formatters.js';
import { autoIcon } from '../icons.js';
export function externalPresentation(node: InstanceDraft, view: SourceView | undefined, env: RenderEnvironment, format?: FormattingDraft, showAutoIcon = true, scope: Scope = 'main'): {
    text: string;
    target: string | null;
} {
    const value = view ?? { state: 'unbound', reason: 'unbound', freshness: 'unknown', value: null, unit: null, name: '' };
    const tr = (key: string) => env.language.text('source.' + key);
    let label = node.options.label ?? (node.type_id === 'github-pr' ? 'GitHub PR' : node.type_id === 'github-ci' ? 'GitHub CI' : value.name || node.source?.hint || tr('value'));
    label = sanitizePayloadText(label) ?? tr('value');
    let text = value.value === null ? '—' : String(value.value);
    if (typeof value.value === 'number' && format?.number_format === 'grouped')
        text = grouped(text);
    if (typeof value.value === 'number' && format?.number_format === 'compact' && Math.abs(value.value) >= 1000) {
        const divisor = Math.abs(value.value) >= 1000000 ? 1000000 : 1000;
        text = String(Math.round(value.value / divisor * 10) / 10) + (divisor === 1000000 ? 'M' : 'K');
    }
    let target: string | null = null;
    if (view?.fields && view.value !== null) {
        if (node.type_id === 'github-ci')
            text = tr(String(view.fields.ci ?? 'unknown_checks'));
        if (node.type_id === 'github-pr')
            text = typeof view.fields.pr === 'number' ? '#' + view.fields.pr + (view.fields.review ? ' · ' + view.fields.review : '') : tr(view.reason);
        target = safeLink(node.type_id === 'github-ci' ? view.fields.ci_url : view.fields.url);
    }
    const branchMismatch = view?.state === 'mismatch' && view.reason === 'branch_mismatch';
    if (branchMismatch && typeof view.fields?.configured_branch === 'string')
        text = env.language.text('source.fixed_branch', { branch: view.fields.configured_branch });
    const state = branchMismatch ? 'branch_mismatch' : value.state === 'valid' ? value.freshness === 'current' ? null : value.freshness : value.state;
    const pending = !view && env.sourcesDeferred && node.source?.binding;
    const marker = pending ? '[' + tr('pending') + '] ' : state ? '! [' + tr(state) + '] ' : '';
    const unit = value.unit ? ' ' + (sanitizePayloadText(value.unit) ?? '') : '';
    // Status is part of the value: hiding labels or overriding an icon cannot conceal it.
    let icon = node.options.icon;
    if (icon === null && format) {
        if (format.icons === 'ascii') icon = '>';
        else if (format.icons === 'unicode') icon = '◇';
        else if (showAutoIcon) icon = autoIcon(scope, node.type_id, format.icons);
    }
    return { text: marker + (icon ? icon + ' ' : '') + (format?.labels === 'off' && node.options.label === null ? '' : label + ': ') + (sanitizePayloadText(text) ?? '—') + unit, target };
}
export function sampleSource(node: InstanceDraft): SourceView {
    return { source_id: 'sample', name: 'Sample', state: 'valid', reason: 'valid', observed_at: '2026-01-01T00:00:00.000Z', freshness: 'current', value: 42, unit: null,
        ...(node.type_id.startsWith('github-') ? { fields: { pr: 42, ci: 'success', review: 'APPROVED', url: 'https://github.com/example/project/pull/42', ci_url: 'https://github.com/example/project/pull/42/checks' } } : {}) };
}
