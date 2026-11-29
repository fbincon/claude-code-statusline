/** Strict response validation shared by the native and external source managers. */
import { SOURCE_REGISTRY_VERSION } from '../contracts/ui.js';

const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.length <= 16384 && !/[\p{Cc}\p{Cs}]/u.test(v);
const nullable = (v: unknown) => v === null || text(v);
const scalar = (v: unknown) => v === null || text(v) || typeof v === 'boolean' || typeof v === 'number' && Number.isFinite(v);
const fields = (v: unknown, keys: string[]): v is Record<string, unknown> => object(v) && Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v, key));
const id = (v: unknown) => text(v) && /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/u.test(v);
const scope = (v: unknown) => fields(v, ['project', 'session', 'agent']) && Object.values(v).every(nullable) && (v.agent === null || v.session !== null);
export const isSourceContext = (v: unknown) => fields(v, ['project', 'session', 'agent', 'branch', 'head']) && Object.values(v).every(nullable);
function definition(v: unknown, allowFollow = true): boolean {
    if (!fields(v, ['id', 'name', 'kind', 'scope', 'ttl_seconds', 'settings', 'enabled', 'revision']) || !id(v.id) || !text(v.name) || !['json', 'github', 'command'].includes(String(v.kind)) || !scope(v.scope) || !id(v.revision) || typeof v.enabled !== 'boolean' || typeof v.ttl_seconds !== 'number' || !Number.isInteger(v.ttl_seconds) || v.ttl_seconds < 1 || v.ttl_seconds > 86400 || !object(v.settings))
        return false;
    const s = v.settings;
    if (v.kind === 'json')
        return fields(s, ['path', 'pointer', 'observed_at_pointer', 'unit']) && Object.values(s).every(text);
    if (v.kind === 'github')
        return fields(s, ['host', 'repository', 'branch', 'account', 'pr']) && ['host', 'repository', 'account'].every(key => text(s[key])) &&
            (s.branch === null ? allowFollow && s.pr === null : text(s.branch)) && (s.pr === null || typeof s.pr === 'number' && Number.isSafeInteger(s.pr) && s.pr > 0);
    return fields(s, ['executable', 'args', 'cwd', 'input', 'output', 'timeout_ms']) && text(s.executable) && text(s.cwd) && Array.isArray(s.args) && s.args.length <= 128 && s.args.every(arg => typeof arg === 'string' && arg.length <= 8192 && !arg.includes('\0')) && object(s.input) && Object.entries(s.input).every(([key, value]) => /^[A-Za-z][A-Za-z0-9_]{0,63}$/u.test(key) && ['project', 'session', 'agent', 'branch', 'head'].includes(String(value))) && ['json', 'text'].includes(String(s.output)) && typeof s.timeout_ms === 'number' && Number.isInteger(s.timeout_ms) && s.timeout_ms >= 100 && s.timeout_ms <= 30000;
}
export function validSourceExecution(v:unknown):boolean {
    return fields(v,['finished_at','duration_ms','exit_code','reason','summary']) && text(v.finished_at) && Number.isFinite(Date.parse(v.finished_at)) && typeof v.duration_ms==='number' && Number.isFinite(v.duration_ms) && v.duration_ms>=0 && (v.exit_code===null||Number.isSafeInteger(v.exit_code)) && text(v.reason) && text(v.summary) && v.summary.length<=4096;
}
function job(v: unknown): boolean {
    return fields(v, ['version', 'id', 'source_id', 'source_revision', 'owner', 'context', 'started_at', 'deadline_at', 'state', 'reason', 'trigger', 'identity', 'consumers', ...(object(v)&&Object.hasOwn(v,'result')?['result']:[])]) && [3,4].includes(Number(v.version)) && (v.result===undefined||v.result===null||validSourceExecution(v.result)) && Array.isArray(v.consumers) && v.consumers.length <= 128 && new Set(v.consumers.map(c=>object(c)?c.owner:null)).size === v.consumers.length && v.consumers.every(c=>fields(c,['owner','expires_at']) && id(c.owner) && text(c.expires_at) && Number.isFinite(Date.parse(c.expires_at)) && typeof v.deadline_at==='string' && Date.parse(c.expires_at)<=Date.parse(v.deadline_at)) && ['manual', 'automatic'].includes(String(v.trigger)) && typeof v.identity === 'string' && /^[a-f0-9]{64}$/.test(v.identity) && ['id', 'source_id', 'source_revision', 'owner'].every(key => id(v[key])) && isSourceContext(v.context) && text(v.started_at) && Number.isFinite(Date.parse(v.started_at)) && text(v.deadline_at) && Number.isFinite(Date.parse(v.deadline_at)) && ['running', 'completed', 'failed', 'cancelled'].includes(String(v.state)) && text(v.reason);
}
function view(v: unknown): boolean {
    return object(v) && nullable(v.source_id) && text(v.name) && ['valid', 'missing', 'partial', 'error', 'unsupported', 'disabled', 'unbound', 'mismatch'].includes(String(v.state)) && text(v.reason) && nullable(v.observed_at) && ['current', 'stale', 'unknown'].includes(String(v.freshness)) && scalar(v.value) && nullable(v.unit) &&
        (v.value_origin === undefined || v.state === 'partial' && v.value !== null && (v.value_origin === 'current' || v.value_origin === 'last_success')) &&
        (v.fields === undefined || object(v.fields) && Object.values(v.fields).every(scalar));
}
export function isSourceResult(operation: string, value: unknown): boolean {
    if (!object(value))
        return false;
    if(operation==='source_draft')return fields(value,['revision'])&&text(value.revision);
    if(operation==='source_bindings_review'||operation==='source_bindings_cleanup')return fields(value,['revision','rows','offset','total','uncertain'])&&text(value.revision)&&typeof value.uncertain==='boolean'&&Number.isSafeInteger(value.offset)&&Number(value.offset)>=0&&Number.isSafeInteger(value.total)&&Number(value.total)>=0&&Array.isArray(value.rows)&&value.rows.length<=16&&value.rows.every(r=>fields(r,['id','source_id','references','duplicate','removable'])&&id(r.id)&&id(r.source_id)&&Array.isArray(r.references)&&r.references.length<=16&&r.references.every(text)&&typeof r.duplicate==='boolean'&&typeof r.removable==='boolean');
    if(operation==='source_inspect'){
        const {last_success,checks,checks_observed_at,checks_context,offset,total,...diagnosis}=value;
        return fields(value,['source','view','jobs','automatic','last_success','checks','checks_observed_at','checks_context','offset','total'])&&isSourceResult('source_diagnose',diagnosis)&&nullable(last_success)&&nullable(checks_observed_at)&&(checks_context===null||isSourceContext(checks_context))&&Number.isSafeInteger(offset)&&Number(offset)>=0&&Number.isSafeInteger(total)&&Number(total)>=0&&Array.isArray(checks)&&checks.length<=16&&checks.every(c=>fields(c,['name','state','bucket','url'])&&text(c.name)&&text(c.state)&&text(c.bucket)&&nullable(c.url)&&(c.url===null||/^https?:\/\//u.test(String(c.url))));
    }
    if (operation === 'source_context')
        return isSourceContext(value);
    if (operation === 'source_review')
        return fields(value, ['source', 'review_revision']) && definition(value.source) && object(value.source) && value.review_revision === value.source.revision;
    if (['source_refresh', 'source_status', 'source_release', 'source_cancel'].includes(operation))
        return job(value);
    if (operation === 'source_diagnose')
        return fields(value, ['source', 'view', 'jobs', 'automatic']) && object(value.automatic) && ['off', 'waiting', 'running', 'backoff', 'paused'].includes(String(value.automatic.state)) && text(value.automatic.reason) && ['next_at', 'last_attempt', 'last_success'].every(k => value.automatic && nullable((value.automatic as Record<string, unknown>)[k])) && typeof value.automatic.interval_seconds === 'number' && value.automatic.interval_seconds >= 60 && value.automatic.interval_seconds <= 86400 && definition(value.source) && view(value.view) && Array.isArray(value.jobs) && value.jobs.every(job);
    if (!['sources_read', 'sources_apply'].includes(operation) || !fields(value, ['version', 'sources', 'bindings', 'automatic', 'revision', ...(operation === 'sources_apply' ? ['backup_dir', ...(Object.hasOwn(value, 'binding') ? ['binding'] : [])] : [])]))
        return false;
    if (![2, 3, SOURCE_REGISTRY_VERSION].includes(Number(value.version)) || !text(value.revision) || !Array.isArray(value.sources) || value.sources.length > 128 || !value.sources.every(source => definition(source, value.version === SOURCE_REGISTRY_VERSION)) || !Array.isArray(value.bindings) || value.bindings.length > 4096)
        return false;
    if (!Array.isArray(value.automatic) || value.automatic.length > value.sources.length || !value.automatic.every(p => fields(p, ['source_id', 'enabled', 'review_revision', 'interval_seconds', 'auth_revision']) && id(p.source_id) && typeof p.enabled === 'boolean' && id(p.review_revision) && typeof p.interval_seconds === 'number' && Number.isInteger(p.interval_seconds) && p.interval_seconds >= 60 && p.interval_seconds <= 86400 && typeof p.auth_revision === 'string' && /^[a-f0-9]{64}$/.test(p.auth_revision))) return false;
    if (!value.bindings.every(b => fields(b, ['id', 'source_id']) && id(b.id) && id(b.source_id)))
        return false;
    return operation === 'sources_read' || nullable(value.backup_dir) && (value.binding === undefined || fields(value.binding, ['binding', 'hint']) && id(value.binding.binding) && text(value.binding.hint));
}
