import type { Scope } from '../contracts/ui.js';
import { t, type Language } from '../i18n/messages.js';
import { previewPadding } from './preview-settings.js';

export interface PresentationEvidence {
    input: 'sample' | 'supplied';
    settings: 'draft' | 'saved';
    width: number;
    padding: number;
}

/** In a view of both scopes, padding describes the main row. Agent rows have no host padding. */
export function presentationEvidence(input: PresentationEvidence['input'], settings: PresentationEvidence['settings'],
    scope: Scope | 'both', width: number, configuredPadding: number): PresentationEvidence {
    return { input, settings, width, padding: scope === 'subagent' ? 0 : previewPadding(width, configuredPadding) };
}

export function presentationDetails(evidence: PresentationEvidence | undefined, language: Language): string[] {
    if (!evidence) return [];
    const origin = t('preview.evidence.input.' + evidence.input, language);
    const settings = t('preview.evidence.settings.' + evidence.settings, language);
    return [[origin, settings].join(' · '), t('preview.evidence.geometry', language, { width: evidence.width, padding: evidence.padding })];
}
