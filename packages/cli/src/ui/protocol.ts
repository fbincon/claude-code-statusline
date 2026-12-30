import { reuseDraft, reuseRequest } from '@fbincon/statusline-core/editor/reuse';
import { startExecution, executionStatus, detachExecution } from '../management/execution.js';
import { packageHistoryPaths } from '../management/store.js';
import { reviewHistory, cleanupHistory } from '../management/history.js';
import { dispatchStorage } from '../recovery/storage-protocol.js';
import { PackageError } from '@fbincon/statusline-core/management/package';
import { inspectPackage, packageReason } from '../management/inspection.js';
import { startPackageReview, packageReviewJob } from '../management/review-jobs.js';
import { diagnosticInputFile } from '../diagnostics/input.js';
import { isScenario, type PreviewScenario } from '@fbincon/statusline-core/editor/preview-settings';
import { SourceService } from '../sources/service.js';
import { contextFor } from '../sources/context.js';
import { sourceContext } from '@fbincon/statusline-core/extensions/model';
import { RenderTrace } from '@fbincon/statusline-core/rendering/trace';
import { explain } from '@fbincon/statusline-core/rendering/explain';
import { explanationFacts } from './explain.js';
import type { Diagnose } from '../diagnostics/service.js';
import { VERSION } from '@fbincon/statusline-core/release';
import { RETAINED_STATUS_PROTOCOL } from '@fbincon/statusline-core/editor/backend';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizedPath, resolvedPath } from '@fbincon/statusline-platform/commands';
import { productIdentity, productRoot } from '@fbincon/statusline-platform/npm';
import * as contracts from '@fbincon/statusline-core/contracts/ui';
import type { Draft } from '@fbincon/statusline-core/contracts/ui';
import { requestObject, validateDraft } from '@fbincon/statusline-core/config/draft';
import { isSchema } from '@fbincon/statusline-core/config/display';
import { ConfigError, object } from '@fbincon/statusline-core/config/validation';
import { ITEMS } from '@fbincon/statusline-core/config/catalog';
import { applyPreset } from '@fbincon/statusline-core/config/presets';
import { differences } from '@fbincon/statusline-core/config/import-review';
import { selectImport } from '@fbincon/statusline-core/editor/import-selection';
import { text } from '@fbincon/statusline-core/i18n/messages';
import { readJson, JsonSyntaxError } from '@fbincon/statusline-core/json-read';
import { safeInteger } from '@fbincon/statusline-core/json';
import { ConfigurationService, atLeast, draft, type EffectiveConfig } from '../config/service.js';
import { readPreferences, setLanguage } from '../config/preferences.js';
import { readEditorShortcuts, setEditorShortcuts } from '../config/editor-shortcuts.js';
import { importFile, exportFile } from '../config/transfer.js';
import { localizedError } from '../errors.js';
import { errorDescription } from '@fbincon/statusline-platform/errors';
import { ProfileService } from '../config/profiles.js';
import { summaryProject } from '../config/target-summary.js';
import { taskAdapter } from '../tasks/service.js';
import { agentRowCapabilities } from '@fbincon/statusline-core/integration/agent-row-capabilities';
import { evidenceRequest, recordPluginEvidence } from '../integration/plugin-evidence.js';
import { NATIVE } from '../integration/model.js';
import { safeTarget } from '../integration/paths.js';
export const BACKEND_VERSION = VERSION;
export const OPERATIONS = contracts.OPERATIONS;
export type Preview = (draft: Draft, width: number, trace?: RenderTrace, scenario?: PreviewScenario) => contracts.PreviewResult;
export function capabilities(version: readonly number[] | null): contracts.Capabilities {
    const rows = agentRowCapabilities(version);
    return {
        host_version: version?.join('.') ?? null,
        subagent_rows: version === null ? 'unknown' : rows.mod || rows.legacy ? 'supported' : 'unsupported',
        native_mod: version === null ? 'unknown' : atLeast(version, [2, 1, 287]) ? 'unverified' : 'unsupported',
        native_mod_loaded: null, data_observation: 'not_observed',
    };
}
export function configurationOptions(): contracts.ConfigurationOptions {
    return {
        colors: { choices: [true, false] }, palette: { choices: [...contracts.PALETTE_VALUES] }, theme: { choices: [...contracts.THEME_VALUES] },
        'powerline-glyph': { choices: [...contracts.POWERLINE_GLYPH_VALUES] }, 'directory-style': { choices: [...contracts.DIRECTORY_STYLE_VALUES] },
        'separator-style': { choices: [...contracts.SEPARATOR_STYLE_VALUES] }, 'scope-labels': { choices: [...contracts.SCOPE_LABELS_VALUES] },
        'statusline-language': { choices: [...contracts.STATUSLINE_LANGUAGE_VALUES] }, 'subagent-statusline': { choices: [true, false] },
        ...contracts.POWERLINE_OPTIONS,
        padding: { minimum: 0, maximum: 32 }, 'refresh-interval': { minimum: 1, maximum: 3600, special: 'event' }, 'hide-vim-mode-indicator': { choices: [true, false] },
    };
}
/** Pure production description, shared with generated native acceptance fixtures. */
export function configurationDescription(version: readonly number[] | null) {
    return { presets: contracts.PRESETS, editor_fields: contracts.EDITOR_FIELDS, catalog: [...ITEMS], options: configurationOptions(), capabilities: capabilities(version), backend_version: BACKEND_VERSION, operations: [...OPERATIONS], formatting_options: contracts.FORMAT_CHOICES };
}

function packageReviewForClient(job: contracts.PackageReviewJob): contracts.PackageReviewJob {
    if (job.request.installation_details === true || !job.review) return job;
    const { installation, target_build, unchanged, replace_build, changes, ...review } = job.review;
    // A client that only knows versions cannot safely confirm a same-version replacement.
    if (replace_build || unchanged === false && review.target !== null && review.target === review.current) {
        review.compatible = false;
        review.reasons = [...review.reasons, 'identity'];
    }
    review.reasons = [...new Set(review.reasons.map(reason => reason === 'replace_build' ? 'identity' : reason))];
    return { ...job, review };
}

function basicPackageExecution({ integration_progress, ...execution }: contracts.PackageExecution): contracts.PackageExecution {
    return execution;
}

function retainedRunner(configDir: string, execution: contracts.PackageExecution): string {
    const entry = execution.control.args[0]!;
    safeTarget(configDir, entry);
    const identity = productIdentity(dirname(dirname(entry)));
    if (!identity) throw new PackageError('identity');
    return identity.root;
}

export class ConfigurationProtocol {
    constructor(public readonly service: ConfigurationService, public readonly preview?: Preview, public readonly nextId: () => string = () => randomUUID().replaceAll('-', ''), public readonly diagnose?: Diagnose,
        private readonly readTask = taskAdapter(service.context.configDir)) { }
    readResult(effective: EffectiveConfig & { configuration?: contracts.ResolvedConfiguration }): Record<string, unknown> {
        return { draft: draft(effective), revision: effective.review_revision ?? effective.revision,
            installed: effective.installed, installation: effective.installation, capabilities: capabilities(this.service.context.hostVersion()), backend_version: BACKEND_VERSION,
            ...(effective.configuration ? { configuration: effective.configuration } : {}),
            ...(effective.target_summary ? { target_summary: effective.target_summary } : {}) };
    }
    dispatch(request: unknown): unknown {
        // A separately signaled Mod callback can carry evidence. Ordinary
        // describe, read and preference requests have no additional effects.
        const pluginEvidence = object(request) && (request.operation === 'read' || request.operation === 'read_ui_preferences')
            ? evidenceRequest(request.plugin_evidence) : null;
        requestObject(request, ['protocol_version', 'operation', 'payload', ...(pluginEvidence ? ['plugin_evidence'] : [])], 'request');
        if (!isSchema(request.protocol_version, contracts.PROTOCOL_VERSION))
            throw new ConfigError('errors.protocol.unsupported_protocol', { version: contracts.PROTOCOL_VERSION }, 'unsupported_protocol');
        const operation = request.operation;
        if (typeof operation !== 'string' || !(OPERATIONS as readonly string[]).includes(operation))
            throw new ConfigError('errors.protocol.unsupported_configuration_operation', {}, 'unsupported_operation');
        const payload = request.payload;
        if (operation.startsWith('storage_') || operation.startsWith('backup_'))
            return dispatchStorage(this.service, operation, payload);
        if (operation.startsWith('package_')) {
            const context={configDir:this.service.context.configDir,origin:this.service.context.launch.args[0]??this.service.context.launch.executable,hostVersion:this.service.context.hostVersion};
            try {
                if (operation === 'package_execute_start') {
                    const confirmBuild = object(payload) && Object.hasOwn(payload, 'confirm_replace_build');
                    requestObject(payload, ['id', 'owner', ...(confirmBuild ? ['confirm_replace_build'] : [])], 'payload');
                    if (confirmBuild && payload.confirm_replace_build !== true) throw new PackageError('arguments');
                    return basicPackageExecution(startExecution(context, payload.id, payload.owner, confirmBuild));
                }
                if (operation === 'package_execute_status' || operation === 'package_execute_detach') {
                    const detach = operation === 'package_execute_detach';
                    const detailed = !detach && object(payload) && Object.hasOwn(payload, 'installation_details');
                    const verify = !detach && object(payload) && Object.hasOwn(payload, 'verify_retained_control');
                    requestObject(payload, ['id', ...(detach ? ['owner'] : []), ...(detailed ? ['installation_details'] : []),
                        ...(verify ? ['verify_retained_control'] : [])], 'payload');
                    if (typeof payload.id !== 'string' || detach && typeof payload.owner !== 'string' ||
                        detailed && payload.installation_details !== true || verify && payload.verify_retained_control !== true)
                        throw new PackageError('arguments');
                    const execution = detach ? detachExecution(context.configDir, payload.id, payload.owner as string)
                        : executionStatus(context.configDir, payload.id);
                    if (verify) retainedRunner(context.configDir, execution);
                    return detailed ? execution : basicPackageExecution(execution);
                }
                if(operation==='package_cleanup_review'||operation==='package_cleanup_apply'){
                    requestObject(payload,operation==='package_cleanup_review'?['prefix','offset']:['prefix','revision','ids'],'payload');if(typeof payload.prefix!=='string'||!payload.prefix)throw new PackageError('arguments');return operation==='package_cleanup_review'?reviewHistory(context,payload.prefix,Number(payload.offset)):cleanupHistory(context,payload.prefix,payload.revision,payload.ids);
                }
                if (operation === 'package_status') {
                    const detailed = object(payload) && Object.hasOwn(payload, 'installation_details');
                    requestObject(payload, ['prefix', 'offset', ...(detailed ? ['installation_details'] : [])], 'payload');
                    const offset = safeInteger(payload.offset);
                    if (!(payload.prefix === null || typeof payload.prefix === 'string' && payload.prefix.length > 0 &&
                        payload.prefix.length <= 8192 && !/[\p{Cc}\p{Cs}]/u.test(payload.prefix)) || offset === null || offset < 0 ||
                        detailed && payload.installation_details !== true) throw new PackageError('arguments');
                    const status = inspectPackage(context, payload.prefix as string | null, offset, detailed || payload.prefix === null);
                    if (detailed) return status;
                    const { installation, ...original } = status;
                    return original.execution ? { ...original, execution: basicPackageExecution(original.execution) } : original;
                }
                requestObject(payload,operation==='package_review_start'?['request','owner']:['id','owner'],'payload');
                const job = operation === 'package_review_start' ? startPackageReview(context, payload.request, payload.owner)
                    : packageReviewJob(context, payload.id, payload.owner, operation === 'package_review_cancel');
                return packageReviewForClient(job);
            }catch(error){if(error instanceof ConfigError)throw error;const reason=packageReason(error);throw new ConfigError('package.reason_'+reason,{},reason);}
        }
        if (operation.startsWith('source')) {
            const sources = new SourceService(this.service);
            if (operation === 'sources_read') { requestObject(payload, [], 'payload'); return sources.read(); }
            if (operation === 'sources_apply') return sources.mutate(payload);
            if(operation==='source_bindings_review'){requestObject(payload,['offset'],'payload');return sources.bindings().review(payload.offset);}
            if(operation==='source_bindings_cleanup'){requestObject(payload,['revision','ids'],'payload');return sources.bindings().cleanup(payload.revision,payload.ids);}
            if(operation==='source_draft'){requestObject(payload,['owner','bindings','close'],'payload');if(typeof payload.close!=='boolean')throw new ConfigError('sources.error.invalid');return sources.bindings().pin(payload.owner,payload.bindings,payload.close);}
            if(operation==='source_inspect'){requestObject(payload,['id','context','offset'],'payload');return sources.inspect(payload.id,sourceContext(payload.context),payload.offset);}

            if (operation === 'source_context') {
                requestObject(payload, ['project','session','agent'], 'payload');
                for (const key of ['project','session','agent']) if (payload[key] !== null && typeof payload[key] !== 'string') throw new ConfigError('sources.error.invalid');
                return contextFor(payload.project as string | null ?? process.cwd(), payload.session as string | null, payload.agent as string | null);
            }
            requestObject(payload, operation === 'source_refresh' ? ['id','context','owner'] : operation === 'source_release' ? ['id','owner'] : operation === 'source_diagnose' ? ['id','context'] : ['id'], 'payload');
            if (operation === 'source_review') return sources.review(payload.id);
            if (operation === 'source_status') return sources.job(payload.id);
            if (operation === 'source_release') return sources.release(payload.id,payload.owner);
            if (operation === 'source_cancel') return sources.cancel(payload.id);
            if (operation === 'source_diagnose') return sources.diagnose(payload.id, sourceContext(payload.context));
            return sources.start(payload.id, payload.context, payload.owner);
        }

        if (operation === 'task_details') return this.readTask(payload);
        if (operation === 'profiles_read' || operation === 'profiles_apply' || operation === 'profile_import' || operation === 'profile_export') {
            const profiles = new ProfileService(this.service, this.nextId);
            if (operation === 'profiles_read') {
                if (object(payload) && Object.keys(payload).length === 0) return profiles.read();
                requestObject(payload, ['project_path', 'project_action'], 'payload');
                if (payload.project_action !== 'bind' && payload.project_action !== 'unbind')
                    throw new ConfigError('profiles.error.invalid', { value: '' }, 'invalid_request');
                return profiles.reviewProject(payload.project_path, payload.project_action);
            }
            if (operation === 'profiles_apply') return profiles.mutate(payload);
            requestObject(payload, operation === 'profile_import' ? ['path', ...(object(payload) && Object.hasOwn(payload, 'selection') ? ['draft', 'selection'] : [])] : ['path', 'name', 'display', 'overwrite'], 'payload');
            if (typeof payload.path !== 'string' || !payload.path.trim() || payload.path.includes('\0'))
                throw new ConfigError('errors.protocol.path_must_be_nonempty_text_without_nul', {}, 'invalid_request');
            if (operation === 'profile_import') {
                const imported = profiles.import(payload.path);
                if (!Object.hasOwn(payload, 'selection')) return imported;
                const current = validateDraft(payload.draft, true);
                return { name: imported.name, display: selective(current, { display: imported.display, host: current.host }, payload.selection).display };
            }
            if (typeof payload.name !== 'string' || typeof payload.overwrite !== 'boolean')
                throw new ConfigError('profiles.error.invalid', { value: '' }, 'invalid_request');
            return profiles.export(payload.path, payload.name, payload.display, payload.overwrite);
        }
        if (operation === 'review_reuse') {
            requestObject(payload, ['draft','path','profile','request'], 'payload');
            const base = validateDraft(payload.draft, true);
            if (!(payload.path === null || typeof payload.path === 'string' && payload.path.trim() && !payload.path.includes('\0')) || typeof payload.profile !== 'boolean') throw new ConfigError('reuse.invalid', {}, 'invalid_request');
            const incoming = payload.path === null ? base : payload.profile ? { display: new ProfileService(this.service).import(payload.path as string).display, host: base.host } : importFile(payload.path as string, base);
            try { return reuseDraft(base, incoming, reuseRequest(payload.request), this.nextId, ITEMS, payload.path === null); }
            catch (error) { throw new ConfigError(error instanceof Error && error.message === 'reuse.incompatible' ? 'reuse.incompatible' : 'reuse.invalid', {}, 'invalid_request'); }
        }
        if (operation === 'read_ui_preferences' || operation === 'set_ui_language') {
            requestObject(payload, operation === 'read_ui_preferences' ? [] : ['ui_language'], 'payload');
            const { context, io } = this.service;
            if (operation === 'set_ui_language') return setLanguage(context.configDir, payload.ui_language, io);
            const preferences = readPreferences(context.configDir, io);
            if (pluginEvidence) recordPluginEvidence({ ...context, io }, NATIVE, pluginEvidence, false);
            return preferences;
        }
        if (operation === 'read_editor_shortcuts' || operation === 'set_editor_shortcuts') {
            const { context, io } = this.service;
            requestObject(payload, operation === 'read_editor_shortcuts' ? [] : ['bindings', 'expected_revision'], 'payload');
            return operation === 'read_editor_shortcuts' ? readEditorShortcuts(context.configDir, io) : setEditorShortcuts(context.configDir, payload.bindings, payload.expected_revision, io);
        }
        if (['import', 'review_import', 'export', 'preset'].includes(operation)) {
            requestObject(payload, operation === 'export' ? ['draft', 'path', 'overwrite'] : operation === 'preset' ? ['draft', 'preset'] : ['draft', 'path', ...(object(payload) && Object.hasOwn(payload, 'selection') ? ['selection'] : [])], 'payload');
            const current = validateDraft(payload.draft, true);
            if (operation === 'preset') {
                if (typeof payload.preset !== 'string')
                    throw new ConfigError('errors.protocol.preset_must_be_a_string', {}, 'invalid_request');
                return { draft: { display: applyPreset(current.display, payload.preset, this.nextId), host: current.host } };
            }
            const path = payload.path;
            if (typeof path !== 'string' || !path.trim() || path.includes('\0'))
                throw new ConfigError('errors.protocol.path_must_be_nonempty_text_without_nul', {}, 'invalid_request');
            if (operation === 'import')
                return { draft: object(payload) && Object.hasOwn(payload, 'selection') ? selective(current, importFile(path, current), payload.selection) : importFile(path, current) };
            if (operation === 'review_import') {
                const imported = importFile(path, current), candidate = object(payload) && Object.hasOwn(payload, 'selection') ? selective(current, imported, payload.selection) : imported;
                return { draft: candidate, changes: differences(current, candidate) };
            }
            if (typeof payload.overwrite !== 'boolean')
                throw new ConfigError('errors.protocol.overwrite_must_be_a_boolean', {}, 'invalid_request');
            return { path: exportFile(path, current, this.service.context.configDir, payload.overwrite) };
        }
        if (operation === 'describe') {
            requestObject(payload, [], 'payload');
            return configurationDescription(this.service.context.hostVersion());
        }
        if (operation === 'read') {
            const optional = object(payload) ? ['target', 'active_project'].filter(key => Object.hasOwn(payload, key)) : [];
            requestObject(payload, optional, 'payload');
            const active = optional.includes('active_project') ? summaryProject(payload.active_project) : undefined;
            const effective = optional.includes('target') ? new ProfileService(this.service).readTarget(payload.target, active)
                : active === undefined ? this.service.read() : this.service.readReviewedUser(active);
            const result = this.readResult(effective);
            if (pluginEvidence && result.installed === true) {
                const { context, io } = this.service;
                recordPluginEvidence({ ...context, io }, NATIVE, pluginEvidence, true);
            }
            return result;
        }
        if (operation === 'apply') {
            const optional = object(payload) ? ['target', 'active_project'].filter(key => Object.hasOwn(payload, key)) : [];
            requestObject(payload, ['draft', 'expected_revision', ...optional], 'payload');
            const parsed = validateDraft(payload.draft, true), revision = payload.expected_revision;
            if (typeof revision !== 'string' || !/^[0-9a-f]{64}$/u.test(revision))
                throw new ConfigError('errors.protocol.expected_revision_must_be_the_revision_returned', {}, 'invalid_request');
            const active = optional.includes('active_project') ? summaryProject(payload.active_project) : undefined;
            const result = optional.includes('target') ? new ProfileService(this.service).applyTarget(parsed, revision, payload.target, active)
                : this.service.apply(parsed, revision, undefined, active);
            return { ...this.readResult(result.effective), changed: result.changed, backup_dir: result.backup_dir };
        }
        if(operation==='diagnose_file'){
            requestObject(payload,['draft','path','scope','width',...(object(payload)?['observed_at','include_local'].filter(key=>Object.hasOwn(payload,key)):[])],'payload');
            if(!this.diagnose)throw new Error('Diagnosis adapter has not been bound');
            const file=diagnosticInputFile(payload.path);
            if(payload.scope==='subagent'&&!Object.hasOwn(file.input,'tasks')&&['model','workspace','context_window','cost'].some(key=>Object.hasOwn(file.input,key))||payload.scope==='main'&&Array.isArray(file.input.tasks)&&!['model','workspace','context_window','cost'].some(key=>Object.hasOwn(file.input,key)))throw new ConfigError('diagnose.error.scope',{},'invalid_request');
            return this.diagnose({draft:payload.draft,scope:payload.scope,width:payload.width,input:file.input,source:file.path,observed_at:payload.observed_at??null,include_local:payload.include_local??false});
        }
        if (operation === 'diagnose') {
            if (!this.diagnose) throw new Error('Diagnosis adapter has not been bound');
            return this.diagnose(payload);
        }
        requestObject(payload, [...(operation==='explain'?['draft','scope','width']:['draft','width']), ...(object(payload)&&Object.hasOwn(payload,'scenario')?['scenario']:[])], 'payload');
        const scenario=payload.scenario ?? 'normal';
        if(!isScenario(scenario))throw new ConfigError('preview.invalid_scenario',{},'invalid_request');
        if (operation==='explain' && payload.scope!=='main' && payload.scope!=='subagent') throw new ConfigError('explain.invalid_scope',{},'invalid_request');
        const parsed = validateDraft(payload.draft);
        let width: number;
        try {
            width = safeInteger(payload.width, 2, 10000);
        }
        catch {
            throw new ConfigError('errors.protocol.width_must_be_an_integer_from_2', {}, 'invalid_request');
        }
        if (!this.preview)
            throw new Error('Preview adapter has not been bound');
        if(operation==='explain') {
            const trace=new RenderTrace(parsed.display);
            const preview=this.preview(parsed,width,trace,scenario);
            return explain(parsed,payload.scope as contracts.Scope,width,preview,trace,explanationFacts(this.service));
        }
        return this.preview(parsed, width, undefined, scenario);
    }
    /** An installed older editor can poll a newer execution copied before a
     * downgrade. Only the actual retained package for this record can reply. */
    private compatibleRetainedStatus(request: unknown): contracts.PackageExecution | null {
        if (!object(request) || !isSchema(request.protocol_version, RETAINED_STATUS_PROTOCOL) ||
            request.operation !== 'package_execute_status') return null;
        try {
            requestObject(request, ['protocol_version', 'operation', 'payload'], 'request');
            const payload = request.payload;
            const detailed = object(payload) && Object.hasOwn(payload, 'installation_details');
            requestObject(payload, ['id', ...(detailed ? ['installation_details'] : [])], 'payload');
            if (typeof payload.id !== 'string' || detailed && payload.installation_details !== true) return null;
            const { configDir } = this.service.context;
            // Identify the running module, independent of injected launch
            // settings, environment overrides and request-supplied paths.
            const self = productRoot(fileURLToPath(import.meta.url));
            if (!self || !packageHistoryPaths(configDir, 'executions', payload.id)
                .some(path => normalizedPath(resolvedPath(join(path, 'runner'))) === normalizedPath(self))) return null;
            const execution = executionStatus(configDir, payload.id);
            if (normalizedPath(retainedRunner(configDir, execution)) !== normalizedPath(self)) return null;
            return detailed ? execution : basicPackageExecution(execution);
        } catch {
            return null;
        }
    }

    handle(raw: string, diagnostics: (error: unknown) => void = error => console.error(error)): {
        response: unknown;
        status: number;
    } {
        try {
            const request = readJson(raw, {
                duplicate(field) { throw new ConfigError('errors.protocol.duplicate_json_key', { field }, 'invalid_json'); },
                constant(value) { throw new ConfigError('errors.protocol.non_finite_json_value', { value }, 'invalid_json'); },
            });
            const retained = this.compatibleRetainedStatus(request);
            if (retained) return { response: { protocol_version: RETAINED_STATUS_PROTOCOL, result: retained }, status: 0 };
            return { response: { protocol_version: contracts.PROTOCOL_VERSION, result: this.dispatch(request) }, status: 0 };
        }
        catch (error) {
            let code: string, message: string, localization: ReturnType<typeof text> | null = null;
            if (error instanceof ConfigError) {
                code = error.code;
                const localized = localizedError(error);
                message = localized.fallback;
                if (message !== error.key)
                    localization = localized;
            }
            else if (error instanceof JsonSyntaxError) {
                code = 'invalid_json';
                message = error.message;
            }
            else if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
                code = 'io_error';
                message = errorDescription(error);
            }
            else {
                diagnostics(error);
                code = 'internal_error';
                localization = text('errors.protocol.unexpected_backend_failure_see_stderr_diagnostics');
                message = localization.fallback;
            }
            return { response: { protocol_version: contracts.PROTOCOL_VERSION, error: { code, message, localization } }, status: 2 };
        }
    }
}

function selective(current: Draft, incoming: Draft, selection: unknown): Draft {
    try { return validateDraft(selectImport(current, incoming, selection), true); }
    catch (error) {
        if (error instanceof Error && error.message === 'review.selection.invalid') throw new ConfigError(error.message);
        throw error;
    }
}
