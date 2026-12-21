import type { ExplainResult, Scope } from '../contracts/ui.js';
import { t, type Language } from '../i18n/messages.js';
import type { Editor } from './draft.js';
import { itemDetailBullet, itemDetailSection, wrapItemDetailRows, type ItemDetailBlock, type ItemDetailRow } from './item-detail.js';

export interface ExplanationView {
  scope: Scope;
  id: string;
  scroll: number;
  result: ExplainResult | null;
  error: string;
}

export function openExplanation(scope: Scope, id: string): ExplanationView {
  return { scope, id, scroll: 0, result: null, error: '' };
}

function sampleRowLabel(id: string, language: Language): string {
  if (id === 'main' || id === 'preview-running' || id === 'preview-completed') return t('explain.row.' + id, language);
  const number = Number(/^preview-agent-(\d+)$/u.exec(id)?.[1]) + 1;
  return Number.isSafeInteger(number) ? t('explain.row.preview-agent', language, { number }) : t('explain.row.other', language, { id });
}

export function explanationRows(editor: Editor, language: Language, width: number, includeName = true, showResult = true): ItemDetailRow[] {
  const view = editor.explanation;
  if (!view) return [];
  const tr = (key: string, params: Record<string, unknown> = {}) => t('explain.' + key, language, params);
  const def = editor.definition(view.scope, view.id);
  const rows: ItemDetailBlock[] = includeName ? [{ kind: 'heading', text: editor.instanceLabel(view.scope, view.id, language) }] : [];
  if (def?.examples.length) {
    rows.push({ kind: 'heading', text: tr('examples') });
    for (const example of def.examples) rows.push({ kind: 'example', text: example, prefix: 'indent' });
  }

  const result = showResult ? view.result : null;
  const error = showResult ? view.error : '';
  const item = result?.instances.find(instance => instance.id === view.id);
  const draft = editor.instance(view.scope, view.id);
  const configuration = draft ? [itemDetailBullet(tr(draft.enabled ? 'reason.configured_on' : 'reason.configured_off'))] : [];
  if (draft && view.scope === 'subagent' && !editor.draft.display.subagents.enabled)
    configuration.push(itemDetailBullet(tr('reason.scope_disabled')));
  for (const { code, origin } of item?.reasons ?? []) {
    if (origin === 'configuration' && !['configured_on', 'configured_off', 'scope_disabled'].includes(code))
      configuration.push(itemDetailBullet(tr('reason.' + code)));
  }
  rows.push(...itemDetailSection(tr('configuration'), configuration));
  const identity: ItemDetailBlock = { kind: 'note', text: t('component_detail.instance_id', language, { id: `${view.scope}:${view.id}` }) };
  if (error || !result || !item) {
    const status = error || (result ? tr('unavailable') : tr('loading'));
    const feedback: ItemDetailBlock = { kind: error || result ? 'error' : 'note', text: status };
    if (includeName) rows.push({ kind: 'body', text: '' }, feedback);
    else rows.unshift(feedback);
    rows.push(identity);
    return wrapItemDetailRows(rows, width);
  }

  const scenario = result.preview.scenario ?? editor.previewScenario;
  const outcomes: ItemDetailBlock[] = [];
  for (const sample of item.samples) {
    outcomes.push({ kind: 'heading', text: sampleRowLabel(sample.row_id, language) }, itemDetailBullet(tr('reason.' + sample.outcome)));
    if (sample.truncated) outcomes.push(itemDetailBullet(tr('reason.sample_truncated')));
    for (const reason of sample.style_reasons ?? []) {
      const owner = reason.owner_id ? ' (' + reason.owner_id + ')' : '';
      outcomes.push(itemDetailBullet(tr('style.' + reason.code) + owner));
    }
  }
  if (!outcomes.length) {
    const reason = !item.enabled ? 'no_sample'
      : item.reasons.some(({ code }) => code === 'scope_disabled') ? 'no_sample_scope_disabled'
      : view.scope === 'subagent' && (scenario === 'no-agents' || scenario === 'missing') ? 'no_sample_agents'
      : 'no_sample_result';
    outcomes.push({ kind: 'body', text: tr(reason) });
  }
  rows.push(...itemDetailSection(tr('sample_result', { scenario: t('preview.scenario.' + scenario, language), width: result.width }), outcomes));

  const evidence = item.reasons.filter(({ origin }) => origin !== 'configuration').map(({ code }) => itemDetailBullet(tr('reason.' + code)));
  rows.push(...itemDetailSection(tr('requirements'), evidence));
  rows.push({ kind: 'body', text: '' }, { kind: 'note', text: tr('panel_note') }, identity);
  return wrapItemDetailRows(rows, width);
}
