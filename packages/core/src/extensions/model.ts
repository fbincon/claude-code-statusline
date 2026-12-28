import { FILE_RULES } from '../config/file-rules.js';
import { graphemes, clip } from '../unicode/index.js';
import { SOURCE_REGISTRY_VERSION } from '../contracts/ui.js';
import type { AutomaticPolicy, SourceContext, SourceDefinition, SourceObservation, SourceReference, SourceRegistry, SourceScope, SourceSettings, SourceView } from '../contracts/ui.js';
import { ConfigError, object, exact, integer, isSchema } from '../config/validation.js';
import { numeric } from '../runtime/values.js';
import { sameContext } from '../editor/source-compatibility.js';
export { observationContext, sameContext } from '../editor/source-compatibility.js';
export const SOURCE_FILENAME = FILE_RULES.sources.path;
export const MAX_SOURCE_BYTES = FILE_RULES.sources.maxBytes;
export const SOURCE_TYPES = ['external-value', 'github-pr', 'github-ci'];
export const INPUT_FIELDS = ['project', 'session', 'agent', 'branch', 'head'] as const;
export const emptyRegistry = (): SourceRegistry => ({ version: 2, sources: [], bindings: [], automatic: [] });
export function sourceError(reason: string): never { throw new ConfigError('sources.error.' + reason, {}, reason); }
export function sourceField<T>(sourceField: string, validate: () => T): T {
    try { return validate(); }
    catch (error) {
        if (error instanceof ConfigError)
            throw new ConfigError(error.key, { ...error.params, sourceField }, error.code);
        throw error;
    }
}
export function sourceText(value: unknown, maximum = 4096, empty = false): string {
    if (typeof value !== 'string' || (!empty && !value.trim()) || value.length > maximum || /[\p{Cc}\p{Cs}]/u.test(value))
        sourceError('invalid');
    return value;
}
export function sourceId(value: unknown): string {
    const id = sourceText(value, 96);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/u.test(id))
        sourceError('invalid');
    return id;
}
export function sourceScope(value: unknown): SourceScope {
    exact(value, ['project', 'session', 'agent'], 'source scope');
    const result = Object.fromEntries(['project', 'session', 'agent'].map(key => [key, value[key] === null ? null : sourceField(key, () => sourceText(value[key]))])) as unknown as SourceScope;
    if (result.agent && !result.session)
        sourceField('session', () => sourceError('scope'));
    return result;
}
export function sourceContext(value: unknown): SourceContext {
    exact(value, ['project', 'session', 'agent', 'branch', 'head'], 'source context');
    return { ...sourceScope({ project: value.project, session: value.session, agent: value.agent }),
        branch: value.branch === null ? null : sourceText(value.branch), head: value.head === null ? null : sourceText(value.head) };
}
export function matchesScope(scope: SourceScope, context: SourceScope): boolean {
    return (['project', 'session', 'agent'] as const).every(key => scope[key] === null || scope[key] === context[key]);
}
export function githubBranch(source: SourceDefinition, context: SourceContext):
    { branch: string } | { reason: 'not_repository' | 'detached' | 'branch_mismatch' } {
    if (!context.head)
        return { reason: 'not_repository' };
    if (!context.branch)
        return { reason: 'detached' };
    if (source.settings.branch !== null && source.settings.branch !== context.branch)
        return { reason: 'branch_mismatch' };
    return { branch: context.branch };
}
export function reference(value: unknown): SourceReference {
    exact(value, ['binding', 'hint'], 'source reference');
    return { binding: value.binding === null ? null : sourceId(value.binding), hint: sourceText(value.hint, 128, true) };
}
export function pointerParts(value: unknown): string[] {
    const text = sourceText(value, 512, true);
    if (!text)
        return [];
    if (!text.startsWith('/') || /~(?![01])/u.test(text))
        sourceError('pointer');
    const parts = text.slice(1).split('/').map(part => part.replaceAll('~1', '/').replaceAll('~0', '~'));
    if (parts.length > 32 || parts.some(part => ['__proto__', 'prototype', 'constructor'].includes(part)))
        sourceError('pointer');
    return parts;
}
export function selectPointer(value: unknown, pointer: string): unknown {
    for (const key of pointerParts(pointer)) {
        if ((!object(value) && !Array.isArray(value)) || !Object.hasOwn(value, key))
            return undefined;
        value = (value as Record<string, unknown>)[key];
    }
    return value;
}
function keys(value: Record<string, unknown>, allowed: string[]): void {
    if (Object.keys(value).some(key => !allowed.includes(key)))
        sourceError('invalid');
}
export function settings(kind: SourceDefinition['kind'], value: unknown): SourceSettings {
    if (!object(value))
        sourceError('invalid');
    if (kind === 'json') {
        keys(value, ['path', 'pointer', 'observed_at_pointer', 'unit']);
        const path = sourceField('path', () => sourceText(value.path));
        const pointer = (key: string, fallback: string) => sourceField(key, () => {
            const pointer = sourceText(value[key] ?? fallback, 512, true);
            pointerParts(pointer);
            return pointer;
        });
        return { path, pointer: pointer('pointer', '/value'), observed_at_pointer: pointer('observed_at_pointer', '/observed_at'),
            unit: sourceField('unit', () => sourceText(value.unit ?? '', 32, true)) };
    }
    if (kind === 'github') {
        keys(value, ['host', 'repository', 'branch', 'account', 'pr']);
        const checked = (key: string, raw: unknown, maximum: number, pattern: RegExp, lowercase = false) => sourceField(key, () => {
            const text = sourceText(raw, maximum);
            const normalized = lowercase ? text.toLowerCase() : text;
            if (!pattern.test(normalized)) sourceError('invalid');
            return normalized;
        });
        const host = checked('host', value.host ?? 'github.com', 253, /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/u, true);
        const repository = checked('repository', value.repository, 256, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u);
        const account = checked('account', value.account, 128, /^[A-Za-z0-9_-]+$/u);
        const branch = value.branch === null ? null : checked('branch', value.branch, 256, /^[^-]/u);
        const pr = value.pr == null ? null : sourceField('pr', () => integer(value.pr, 1, Number.MAX_SAFE_INTEGER, 'PR'));
        if (branch === null && pr !== null)
            sourceField('branch', () => sourceError('github_branch_pr'));
        return { host, repository, branch, account, pr };
    }
    if (kind !== 'command')
        sourceError('invalid');
    keys(value, ['executable', 'args', 'cwd', 'input', 'output', 'timeout_ms']);
    if (!Array.isArray(value.args) || value.args.length > 128 || value.args.some(arg => typeof arg !== 'string' || arg.length > 8192 || arg.includes('\0')))
        return sourceField('args', () => sourceError('invalid'));
    const input = value.input ?? {};
    if (!object(input) || Object.keys(input).length > 16 || Object.entries(input).some(([key, field]) => !/^[A-Za-z][A-Za-z0-9_]{0,63}$/u.test(key) || !(INPUT_FIELDS as readonly unknown[]).includes(field)))
        return sourceField('input', () => sourceError('input'));
    const output = value.output ?? 'json';
    if (output !== 'json' && output !== 'text')
        return sourceField('output', () => sourceError('invalid'));
    return { executable: sourceField('executable', () => sourceText(value.executable)), args: [...value.args] as string[],
        cwd: sourceField('cwd', () => sourceText(value.cwd)), input: { ...input } as Record<string, string>, output,
        timeout_ms: sourceField('timeout_ms', () => integer(value.timeout_ms ?? 5000, 100, 30000, 'timeout_ms')) };
}
export function definition(value: unknown): SourceDefinition {
    exact(value, ['id', 'name', 'kind', 'scope', 'ttl_seconds', 'settings', 'enabled', 'revision'], 'source');
    if (!['json', 'github', 'command'].includes(value.kind as string) || typeof value.enabled !== 'boolean')
        sourceError('invalid');
    const kind = value.kind as SourceDefinition['kind'], scope = sourceScope(value.scope);
    if (kind === 'github' && !scope.project)
        sourceField('project', () => sourceError('scope'));
    return { id: sourceField('id', () => sourceId(value.id)), name: sourceField('name', () => sourceText(value.name, 128)), kind, scope,
        ttl_seconds: sourceField('ttl_seconds', () => integer(value.ttl_seconds, 1, 86400, 'ttl_seconds')),
        settings: settings(kind, value.settings), enabled: value.enabled, revision: sourceId(value.revision) };
}
export function registry(value: unknown): SourceRegistry {
    if (!object(value)) sourceError('invalid');
    const legacy = isSchema(value.version, 1), commands = isSchema(value.version, 3), following = isSchema(value.version, SOURCE_REGISTRY_VERSION);
    exact(value, ['version', 'sources', 'bindings', ...(legacy ? [] : ['automatic'])], 'source registry');
    if (!(legacy || isSchema(value.version, 2) || commands || following) || !Array.isArray(value.sources) || !Array.isArray(value.bindings) || value.sources.length > 128 || value.bindings.length > 4096)
        sourceError('invalid');
    const sources = value.sources.map(definition), ids = new Set(sources.map(source => source.id));
    if (ids.size !== sources.length)
        sourceError('invalid');
    if (!following && sources.some(source => source.kind === 'github' && source.settings.branch === null))
        sourceError('invalid');
    const bindings = value.bindings.map(raw => { exact(raw, ['id', 'source_id'], 'source binding'); return { id: sourceId(raw.id), source_id: sourceId(raw.source_id) }; });
    if (new Set(bindings.map(binding => binding.id)).size !== bindings.length || bindings.some(binding => !ids.has(binding.source_id)))
        sourceError('invalid');
    const automatic: AutomaticPolicy[] = legacy ? [] : (() => {
        if (!Array.isArray(value.automatic) || value.automatic.length > sources.length) sourceError('invalid');
        return value.automatic.map(raw => {
            exact(raw, ['source_id', 'enabled', 'review_revision', 'interval_seconds', 'auth_revision'], 'automatic policy');
            const source = sources.find(s => s.id === raw.source_id);
            if (!source || (source.kind !== 'github' && !((commands || following) && source.kind === 'command')) || typeof raw.enabled !== 'boolean' || raw.review_revision !== source.revision || typeof raw.auth_revision !== 'string' || !/^[a-f0-9]{64}$/.test(raw.auth_revision) || raw.enabled && !source.enabled) sourceError('review');
            return { source_id: source.id, enabled: raw.enabled, review_revision: source.revision, interval_seconds: integer(raw.interval_seconds, 60, 86400, 'interval_seconds'), auth_revision: raw.auth_revision };
        });
    })();
    if (new Set(automatic.map(p => p.source_id)).size !== automatic.length) sourceError('invalid');
    return { version: following ? SOURCE_REGISTRY_VERSION : commands ? 3 : 2, sources, bindings, automatic };
}
export function stamp(value: unknown): string | null {
    if (value == null)
        return null;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(value) || !Number.isFinite(Date.parse(value)))
        sourceError('time');
    const [year, month, day, hour, minute, second] = value.match(/\d+/gu)!.slice(0, 6).map(Number) as [
        number,
        number,
        number,
        number,
        number,
        number
    ];
    if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate() || hour > 23 || minute > 59 || second > 59)
        sourceError('time');
    return new Date(value).toISOString();
}
export function scalar(value: unknown): string | number | boolean {
    if (typeof value === 'boolean')
        return value;
    if (typeof value === 'string')
        return value.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/gu, '').replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/gu, ' ').slice(0, 4096);
    const n = numeric(value);
    if (n !== null && Number.isFinite(n))
        return n;
    return sourceError('type');
}
export function emptyObservation(source: SourceDefinition, context: SourceContext, reason: string, state: SourceObservation['state'] = 'error'): SourceObservation {
    return { version: 1, source_id: source.id, source_revision: source.revision, context, observed_at: null, state, reason, value: null, unit: null };
}
export function parseObservation(raw: unknown, source: SourceDefinition, context: SourceContext, contracted = false): SourceObservation {
    const result = emptyObservation(source, context, 'missing', 'missing');
    if (contracted) {
        if (!object(raw) || !isSchema(raw.version, 1))
            sourceError('version');
        exact(raw, ['version', 'source_id', 'scope', 'observed_at', 'state', 'value', 'unit'], 'source output');
        if (raw.source_id !== source.id || !matchesScope(sourceScope(raw.scope), context) || !(['project','session','agent'] as const).every(key => sourceScope(raw.scope)[key] === source.scope[key]))
            sourceError('scope');
        if (!['valid', 'missing', 'partial', 'error', 'unsupported'].includes(raw.state as string))
            sourceError('invalid');
        result.state = raw.state as SourceObservation['state'];
        result.reason = result.state;
        result.value = raw.value === null ? null : scalar(raw.value);
        if (result.state === 'valid' && result.value === null)
            sourceError('type');
        result.observed_at = stamp(raw.observed_at);
        result.unit = raw.unit === null ? null : sourceText(raw.unit, 32, true);
    }
    else {
        if (object(raw) && Object.hasOwn(raw, 'version') && !isSchema(raw.version, 1))
            sourceError('version');
        if (object(raw) && Object.hasOwn(raw, 'source_id') && raw.source_id !== source.id)
            sourceError('scope');
        if (object(raw) && Object.hasOwn(raw, 'scope') && (!matchesScope(sourceScope(raw.scope), context) || !(['project','session','agent'] as const).every(key => sourceScope(raw.scope)[key] === source.scope[key])))
            sourceError('scope');
        const value = selectPointer(raw, source.settings.pointer ?? '/value');
        result.observed_at = stamp(selectPointer(raw, source.settings.observed_at_pointer ?? '/observed_at'));
        result.unit = source.settings.unit || null;
        if (value !== undefined && value !== null) {
            result.value = scalar(value);
            result.state = 'valid';
            result.reason = 'valid';
        }
        if (object(raw) && Object.hasOwn(raw, 'state')) {
            if (!['valid', 'missing', 'partial', 'error', 'unsupported'].includes(raw.state as string))
                sourceError('invalid');
            result.state = raw.state as SourceObservation['state'];
            result.reason = result.state;
            if (result.state === 'valid' && result.value === null)
                sourceError('type');
        }
    }
    return result;
}
/** Missing times cannot establish applicability at an explicitly supplied historical instant. */
export function observationAt(entry: SourceObservation | null, at: number): SourceObservation | null {
    return entry?.observed_at !== null && entry?.observed_at !== undefined && Date.parse(entry.observed_at) <= at ? entry : null;
}
export function incompatibleSourceView(source: SourceDefinition): SourceView {
    return { source_id: source.id, name: source.name, state: 'unsupported', reason: 'binding',
        observed_at: null, freshness: 'unknown', value: null, unit: null };
}
/** An explicit command response can withdraw applicability. Transient
 * failures and local JSON files keep the usual last-success policy. */
export function withdrawsCommandValue(source: SourceDefinition, entry: SourceObservation): boolean {
    return source.kind === 'command' && entry.state === 'unsupported' && entry.value === null;
}
export function sourceView(source: SourceDefinition | undefined, context: SourceContext, current: SourceObservation | null, good: SourceObservation | null, now: number, historicalAt?: number): SourceView {
    const result: SourceView = { source_id: source?.id ?? null, name: source?.name ?? '', state: 'unbound', reason: 'unbound', observed_at: null, freshness: 'unknown', value: null, unit: null };
    if (!source)
        return result;
    if (!source.enabled)
        return { ...result, state: 'disabled', reason: 'disabled' };
    if (!matchesScope(source.scope, context))
        return { ...result, state: 'mismatch', reason: 'scope' };
    if (source.kind === 'github') {
        const lookup = githubBranch(source, context);
        if ('reason' in lookup) {
            if (lookup.reason === 'branch_mismatch')
                return { ...result, state: 'mismatch', reason: lookup.reason, fields: { configured_branch: source.settings.branch ?? null, current_branch: context.branch } };
            return { ...result, state: 'unsupported', reason: lookup.reason };
        }
    }
    if (historicalAt !== undefined) {
        const original = [current, good], eligibleCurrent = observationAt(current, historicalAt), eligibleGood = observationAt(good, historicalAt);
        current = eligibleCurrent ?? eligibleGood;
        good = eligibleGood;
        now = historicalAt;
        if (!current) {
            const later = original.find(entry => entry?.observed_at && Date.parse(entry.observed_at) > historicalAt);
            return { ...result, state: 'missing', reason: later ? 'newer_than_input' : original.some(Boolean) ? 'association_unavailable' : 'not_refreshed', observed_at: later?.observed_at ?? null };
        }
    }
    const valid = (entry: SourceObservation | null) => entry && entry.source_id === source.id && entry.source_revision === source.revision && sameContext(entry.context, context);
    if (current && !valid(current))
        return { ...result, state: 'mismatch', reason: 'identity' };
    if (!current)
        return { ...result, state: 'missing', reason: 'not_refreshed' };
    if (['scope','identity','account'].includes(current.reason))
        return { ...result, state: 'mismatch', reason: current.reason };
    if (withdrawsCommandValue(source, current)) good = null;
    const latest = current.value !== null && ['valid', 'partial'].includes(current.state) ? current : valid(good) ? good! : { ...current, value: null, unit: null, fields: undefined };
    const time = latest.observed_at === null ? null : Date.parse(latest.observed_at), age = time === null ? null : now - time;
    return { ...result, state: current.state, reason: current.reason, value: latest.value, unit: latest.unit, observed_at: latest.observed_at,
        ...(current.state === 'partial' && latest.value !== null && { value_origin: latest === current ? 'current' : 'last_success' }),
        freshness: age === null || age < 0 ? 'unknown' : age > source.ttl_seconds * 1000 ? 'stale' : 'current', ...(latest.fields ? { fields: latest.fields } : {}) };
}

/** Bounded summaries never retain half a grapheme or terminal control sequence. */
export function executionSummary(raw:string):string {
    const clean=raw.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/gu,'').replace(/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/gu,' ');
    let bounded='';for(const cluster of graphemes(clean)){if(bounded.length+cluster.length>4096)break;bounded+=cluster;}
    return clip(bounded,2048);
}
