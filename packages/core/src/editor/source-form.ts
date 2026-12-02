import type { SourceContext, SourceDefinition, SourcesResult } from '../contracts/ui.js';
import { t, text, type Language } from '../i18n/messages.js';
import { BackendError } from './backend.js';
import { semantic } from './history.js';
import { textInput, type TextInput } from './text-input.js';

type Kind = SourceDefinition['kind'];

export interface SourceFormField { key: string; input: TextInput }

export const requiredSourceFields = { json: ['id', 'path'], github: ['id', 'project', 'repository', 'account'], command: ['id', 'executable', 'cwd'] };

export function sourceFormFields(kind: Kind, context: SourceContext | null, current?: SourceDefinition): SourceFormField[] {
    const settings = current?.settings ?? {};
    const project = current ? current.scope.project ?? '' : context?.project ?? '';
    const common = { name: current?.name ?? '', project, session: current?.scope.session ?? '', agent: current?.scope.agent ?? '',
        ttl_seconds: current?.ttl_seconds ?? 300 };
    const fields = kind === 'json' ? {
        path: settings.path ?? '', pointer: settings.pointer ?? '/value', ...common,
        observed_at_pointer: settings.observed_at_pointer ?? '/observed_at', unit: settings.unit ?? '',
    } : kind === 'github' ? {
        project, repository: settings.repository ?? '', account: settings.account ?? '', branch: settings.branch ?? '',
        ...Object.fromEntries(Object.entries(common).filter(([key]) => key !== 'project')),
        host: settings.host ?? 'github.com', pr: settings.pr ?? '',
    } : {
        executable: settings.executable ?? '', cwd: settings.cwd ?? context?.project ?? '',
        ...common, args: JSON.stringify(settings.args ?? []), input: JSON.stringify(settings.input ?? {}),
        output: settings.output ?? 'json', timeout_ms: settings.timeout_ms ?? 5000,
    };
    return [{ key: 'id', input: textInput(current?.id ?? '') },
        ...Object.entries(fields).map(([key, value]) => ({ key, input: textInput(String(value)) }))];
}

export function sourceFormPayload(kind: Kind, fields: SourceFormField[], editing: boolean): Record<string, unknown> {
    const values = Object.fromEntries(fields.map(field => [field.key, field.input.value]));
    const required = requiredSourceFields[kind].find(key => !values[key]?.trim());
    if (required) throw new BackendError('invalid', text('sources.error.required', { sourceField: required }));
    const { id, name, project, session, agent, ttl_seconds, ...settings } = values;
    const parsed: Record<string, unknown> = { ...settings };
    for (const key of ['args', 'input']) {
        if (!(key in parsed)) continue;
        try { parsed[key] = JSON.parse(String(parsed[key])); }
        catch { throw new BackendError('invalid', text('sources.error.invalid_json', { sourceField: key })); }
    }
    if ('timeout_ms' in parsed) parsed.timeout_ms = Number(parsed.timeout_ms);
    if ('pr' in parsed) parsed.pr = parsed.pr === '' ? null : Number(parsed.pr);
    if ('branch' in parsed && parsed.branch === '') parsed.branch = null;
    return { action: editing ? 'edit' : 'add', id, source: {
        name: name || id, kind, scope: { project: project || null, session: session || null, agent: agent || null },
        ttl_seconds: Number(ttl_seconds), settings: parsed,
    } };
}

interface FormChange { key: string; saved: string | null; entered: string | null }

export interface SourceFormReview {
    library: SourcesResult;
    fields: SourceFormField[] | null;
    changes: FormChange[];
    changed: boolean;
    duplicate: boolean;
    disables: boolean;
    removesPolicy: boolean;
}

export function reviewSourceForm(
    kind: Kind, fields: SourceFormField[], context: SourceContext | null, original: SourceDefinition | undefined, library: SourcesResult,
): SourceFormReview {
    const current = original && library.sources.find(source => source.id === original.id && source.kind === original.kind);
    const saved = current ? sourceFormFields(kind, context, current) : null;
    const opened = sourceFormFields(kind, context, original);
    const changes = fields.flatMap((field, index) => {
        const initial = opened[index]!.input.value;
        const currentValue = saved?.[index]?.input.value ?? null;
        const entered = field.input.value === initial ? null : field.input.value;
        return entered !== null || currentValue !== null && currentValue !== initial
            ? [{ key: field.key, saved: currentValue, entered }] : [];
    });
    return { library, changes,
        fields: original ? saved?.map((field, index) => fields[index]!.input.value !== opened[index]!.input.value
            ? fields[index]! : field) ?? null : fields,
        duplicate: !original && library.sources.some(source => source.id === fields[0]?.input.value),
        changed: !!current && semantic(current) !== semantic(original),
        disables: current?.enabled === true,
        removesPolicy: !!current && library.automatic.some(policy => policy.source_id === current.id),
    };
}

export function sourceFormReviewLines(review: SourceFormReview, language: Language): string[] {
    const intro = !review.fields ? 'form_conflict_missing'
        : review.duplicate ? 'form_conflict_duplicate' : review.changed ? 'form_conflict_changed' : 'form_conflict_ready';
    const value = (label: string, content: string) => t(label, language, { value: content || t('review.value.unset', language) });
    return [t('sources.' + intro, language),
        ...(review.changed ? [t('sources.form_merge_saved', language)] : []),
        ...(!review.fields ? [] : [
            ...(review.disables ? [t('sources.form_save_disables', language)] : []),
            ...(review.removesPolicy ? [t('sources.form_save_removes_policy', language)] : []),
        ]),
        ...review.changes.flatMap(change => [
            t('sources.field.' + change.key, language),
            ...(change.saved === null ? [] : [value('sources.form_saved', change.saved)]),
            ...(change.entered === null ? [] : [value('sources.form_entered', change.entered)]),
        ]),
    ];
}
