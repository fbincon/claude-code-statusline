import { performChanges, openSaveConflict } from '@fbincon/statusline-core/editor/change-review';
import { performReuse } from '@fbincon/statusline-core/editor/reuse-manager';
import { performPackage, closePackage } from '@fbincon/statusline-core/editor/package-manager';
import { diagnosisRequest, receiveDiagnosis, receiveDiagnosisFailure, type DiagnosisView } from '@fbincon/statusline-core/editor/diagnosis-view';
import { previewWidth } from '@fbincon/statusline-core/editor/preview-settings';
import { performSourceAction, closeSources, closeSourceDraft } from '@fbincon/statusline-core/editor/source-manager';
import { chooseProfileSaveTarget, performProfileAction } from '@fbincon/statusline-core/editor/profile-manager';
import type { Operation, ResultFor, PackageControl } from '@fbincon/statusline-core/contracts/ui';
import { createReview } from '@fbincon/statusline-core/editor/import-review';
import { text, t, renderMessage, type Language } from '@fbincon/statusline-core/i18n/messages';
import type { Key } from '@fbincon/statusline-core/terminal/key';
import { EDITOR_OUTCOME_MESSAGES, EDITOR_SAVE_UNCONFIRMED, type EditorOutcome } from '@fbincon/statusline-core/terminal/editor-result';
import { terminal, type TerminalOptions } from '@fbincon/statusline-platform/terminal/session';
import { BackendError } from '@fbincon/statusline-core/editor/backend';
import { copyDraft, isSaveConflict, sharedHostSaved } from '@fbincon/statusline-core/editor/draft';
import { defaultShortcuts } from '@fbincon/statusline-core/editor/shortcut-settings';
import { EditorRevoked } from '@fbincon/statusline-platform/terminal/bridge';
import { State } from './state.js';
import { frame, ansiFrame } from './drawing.js';
import { dimensions } from './layout.js';
import { colorCapability } from '@fbincon/statusline-platform/terminal/capabilities';
import { ForegroundRefresh, type RefreshTarget } from './foreground-refresh.js';
import { managerRefresh, manualManagerRefresh, observeSourceExpiry } from './manager-refresh.js';
import { listObservationTarget } from './list-observation.js';
import { packageRefresh, taskRefresh } from './report-refresh.js';
import { EditorPreviewReader, type SubmitEditorUpdate } from './preview-reader.js';
import { observeBackend, type ObserveOperation, type ObserveOptions } from './observation-backend.js';
export type { ObserveOperation, ObserveOptions } from './observation-backend.js';
export interface Backend {
    control?<O extends Operation>(control:PackageControl,operation:O,payload?:unknown):ResultFor<O>|Promise<ResultFor<O>>;
    request<O extends Operation>(operation: O, payload?: unknown): ResultFor<O> | Promise<ResultFor<O>>;
    observe?<O extends ObserveOperation>(operation: O, payload: unknown, signal: AbortSignal, control?: PackageControl,
        options?: ObserveOptions): Promise<ResultFor<O>>;
    watchList?(kind: 'sources' | 'profiles', hint: () => void): () => void;
}
export type Outcome = EditorOutcome;
export const outcome = (kind: Outcome['outcome'], language: Language, exit_code = 0, detail?: string): Outcome => ({
    outcome: kind, exit_code, message: detail ?? t(EDITOR_OUTCOME_MESSAGES[kind], language),
});
const SIGNAL_EXIT_CODES: Partial<Record<NodeJS.Signals, number>> = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129, SIGBREAK: 131 };
export function colorCapacity(env: NodeJS.ProcessEnv = process.env): number {
    return colorCapability({environment:env,platform:process.platform,tty:true,windowsVT:false}).colors;
}
const localFailure = (error: unknown) => error instanceof BackendError && error.localization
    ? error.localization : error instanceof Error ? error.message : String(error);

export class Session {
    private previewSize: readonly [number, number] = [80, 24];
    private readonly previews: EditorPreviewReader;
    private submitTerminal: SubmitEditorUpdate | null = null;
    private diagnosisRead: { view: DiagnosisView; generation: number; controller: AbortController } | null = null;
    constructor(public readonly state: State, public readonly backend: Backend, public readonly guard: () => void = () => { }, public languageOverride?: Language) {
        this.previews = new EditorPreviewReader(state, backend, localFailure);
    }
    static async open(backend: Backend, language?: Language, guard?: () => void, languageOverride?: Language): Promise<Session> {
        const description = await backend.request('describe'), current = await backend.request('read'), preference = await backend.request('read_ui_preferences');
        if (description.backend_version !== current.backend_version)
            throw new BackendError('backend_version_mismatch', text('native.hooks.register.the_backend_changed_while_opening_reopen_the_editor'));
        if (!current.installed)
            throw new BackendError('not_installed', text('ui.session.status_line_is_not_installed_for_this'));
        const state = new State(description, current, language ?? preference.ui_language);
        try { state.editor.shortcuts.snapshot = await backend.request('read_editor_shortcuts'); }
        catch (error) { state.editor.shortcuts.snapshot = defaultShortcuts(text('shortcuts.read-failed', { detail: error instanceof Error ? error.message : String(error) })); }
        const warning = preference.warning ?? state.editor.shortcuts.snapshot.warning;
        if (warning) state.notice(warning);
        return new Session(state, backend, guard, languageOverride);
    }
    async preview(columns: number, rows: number, retryFailed = true): Promise<void> {
        this.previewSize = [columns, rows];
        await this.previews.read(columns, rows, retryFailed);
    }
    private stopDiagnosis(): void {
        const read = this.diagnosisRead;
        this.diagnosisRead = null;
        if (!read) return;
        read.controller.abort();
        read.view.request = null;
        read.view.busy = false;
    }
    private async diagnose(columns: number, rows: number): Promise<void> {
        const editor = this.state.editor, view = editor.diagnosis!;
        const width = previewWidth(dimensions(columns, rows).preview.innerWidth, editor.previewWidth);
        this.stopDiagnosis();
        const payload = diagnosisRequest(editor, width);
        const read = this.diagnosisRead = { view, generation: view.generation, controller: new AbortController() };
        view.busy = true;
        const current = () => this.diagnosisRead === read && this.state.editor === editor &&
            editor.diagnosis === view && view.generation === read.generation;
        const perform = async (): Promise<() => boolean> => {
            let apply: () => void;
            try {
                const result = await observeBackend(this.backend, 'diagnose_file', payload, read.controller.signal);
                if (result.scope !== payload.scope || result.width !== payload.width)
                    throw new BackendError('invalid_response', text('diagnose.error.read'));
                apply = () => receiveDiagnosis(view, result);
            } catch (error) {
                apply = () => receiveDiagnosisFailure(view, localFailure(error));
            }
            return () => {
                if (!current()) return false;
                this.diagnosisRead = null;
                view.busy = false;
                apply();
                return true;
            };
        };
        const submit = this.submitTerminal;
        if (submit) setImmediate(() => { if (current()) void perform().then(submit); });
        else (await perform())();
    }
    private reportVisible(columns: number, rows: number): boolean {
        const state = this.state, e = state.editor;
        return dimensions(columns, rows).available && !state.exitChoice && !state.input && !e.shortcuts.panel &&
            !e.changeReview && !e.reuse && !e.itemInspection && e.saveState !== 'pending';
    }
    private managersVisible(): boolean {
        const e = this.state.editor;
        return !e.packages && !e.taskViewer && !e.packageLocked && !e.diagnosis && !e.colors && !e.iconPicker && !e.alignmentManager && !e.groupManager;
    }
    private refreshTarget(columns: number, rows: number): RefreshTarget | null {
        const e = this.state.editor;
        if ((!e.packages && !e.taskViewer && !e.sources && !e.profiles) || !this.reportVisible(columns, rows)) return null;
        if (e.packages) return packageRefresh(e.packages, this.backend);
        if (e.packageLocked) return null;
        if (e.taskViewer) return taskRefresh(e.taskViewer, this.backend, this.languageOverride);
        if (!this.managersVisible()) return null;
        return managerRefresh(e, this.backend) ?? listObservationTarget(e, this.backend);
    }
    private async readNow(columns: number, rows: number, refresh?: ForegroundRefresh): Promise<void> {
        if (refresh) { refresh.immediate(); return; }
        // Callers that drive the editor one key at a time have no terminal event loop.
        const target = this.refreshTarget(columns, rows);
        if (!target) return;
        try {
            const apply = await target.read(new AbortController().signal, 'manual');
            apply();
        } catch (error) { target.failed(error); }
    }
    private exitResult(kind: Exclude<Outcome['outcome'], 'updated' | 'already-current'>, code = 0, detail?: string): Outcome {
        const { editor, language } = this.state;
        if (editor.saveState === 'idle')
            return outcome(kind, language, code, detail);
        return { ...outcome(kind, language, code, t(EDITOR_SAVE_UNCONFIRMED, language)), save_unconfirmed: true };
    }
    async key(key: Key, columns = 80, rows = 24, refresh?: ForegroundRefresh, redraw?: () => Promise<void>): Promise<'save' | Outcome | null> {
        const state = this.state, e = state.editor;
        const effect = state.key(key, columns, rows);
        if (this.diagnosisRead && (e.diagnosis !== this.diagnosisRead.view || e.diagnosis.generation !== this.diagnosisRead.generation))
            this.stopDiagnosis();
        const transferInput = effect === 'transfer' && state.input?.kind === 'path' ? state.input : null;
        const hasTransferInput = () => state.editor === e && state.input === transferInput;
        if (effect === 'cancel' || effect === 'interrupt')
            return effect === 'cancel' ? this.exitResult('cancelled') : this.exitResult('interrupted', 130);
        try {
            if (effect === 'save') {
                if (!e.profileDecision) return 'save';
                this.guard(); await chooseProfileSaveTarget(e, this.backend); return null;
            }
            if (effect === 'reconcile') { await this.reconcile(); return null; }
            if(!e.packageLocked)this.guard();
            if (effect === 'save-shortcuts' || effect === 'read-shortcuts') {
                await e.shortcuts.perform(effect, async (operation, payload) => this.backend.request(operation, payload));
                return null;
            }
            if ((e.sources || e.profiles) && dimensions(columns, rows).available && manualManagerRefresh(e, key)) {
                await this.readNow(columns, rows, refresh);
                return null;
            }
            if (effect === 'packages' && e.packages) {
                const view = e.packages;
                if (view.effect === 'status') {
                    view.effect = null;
                    await this.readNow(columns, rows, refresh);
                } else {
                    refresh?.invalidate();
                    await performPackage(view, this.backend, e, redraw);
                    if (view.closed) e.packages = null;
                }
                return null;
            }
            if (effect === 'tasks' && e.taskViewer) {
                await this.readNow(columns, rows, refresh);
                return null;
            }
            if (effect === 'diagnoseFile') {
                await this.diagnose(columns, rows);
                return null;
            }
            if (effect === 'changes') {
                if (await performChanges(e, this.backend) === 'target-changed') state.notice('');
                return null;
            }
            if (effect === 'reuse') {await performReuse(e,this.backend);return null;}
            if (effect === 'sources' || effect === 'profiles') refresh?.invalidate();
            if (effect === 'sources') await performSourceAction(e,this.backend);
            if (effect === 'profiles') await performProfileAction(e, this.backend);
            else if (effect === 'language') {
                const result = await this.backend.request('set_ui_language', { ui_language: state.pendingLanguage });
                state.language = result.ui_language;
                if(this.languageOverride)this.languageOverride=result.ui_language;
                state.pendingLanguage = null;
                state.notice('');
            }
            else if (effect === 'transfer') {
                const action = e.pendingTransfer;
                e.pendingTransfer = null;
                if (action === 'import') {
                    const draft = copyDraft(e.draft);
                    const path = e.transferPaths.import;
                    const result = await this.backend.request('review_import', { draft, path });
                    if (!hasTransferInput()) return null;
                    e.review = createReview(result, draft, path);
                    state.input = null;
                    state.notice('');
                }
                else if (action === 'export') {
                    const result = await this.backend.request('export', { draft: copyDraft(e.draft), path: e.transferPaths.export, overwrite: false });
                    if (!hasTransferInput()) return null;
                    state.input = null;
                    state.notice(text('ui.session.exported_current_draft_may_be_unsaved', { value0: result.path }));
                }
            }
        }
        catch (error) {
            if (transferInput && !hasTransferInput()) return null;
            state.pendingLanguage = null;
            e.pendingTransfer = null;
            this.failure(error);
            if(this.state.editor.explanation) this.state.editor.explanation.error=this.state.message;
        } finally {
            if (!refresh) await this.preview(columns, rows, key.key !== 'resize');
        }
        return null;
    }
    failure(error: unknown): void { this.state.notice(localFailure(error)); }
    async reconcile(): Promise<void> {
        const e = this.state.editor, submitted = e.pendingSave;
        if (e.saveState !== 'unknown' || !submitted) return;
        try {
            this.guard();
            e.setSaveState('pending');
            const current = await this.backend.request('read', submitted.target ? { target: submitted.target } : {});
            this.state.notice(e.saveReadbackMessage(e.reconcileSave(current)));
        } catch (error) {
            if (error instanceof BackendError && e.missingProfileReadback(error.code)) {
                await chooseProfileSaveTarget(e, this.backend); return;
            }
            e.setSaveState('unknown');
            const detail = error instanceof BackendError && error.localization ? error.localization
                : error instanceof Error ? error.message : String(error);
            this.state.notice(text('editor.still_unknown', { detail }));
        }
    }
    async save(): Promise<Outcome> {
        const e = this.state.editor;
        this.guard();
        if (!e.acceptNumeric())
            throw new BackendError('invalid_draft', Object.values(e.fieldErrors).join('; '));
        const before = e.baseline.draft;
        const submitted=e.beginSave();
        this.previews.close();
        let result: ResultFor<'apply'>;
        try {
            result = await this.backend.request('apply', { draft: submitted.draft, expected_revision: submitted.revision,
                ...(submitted.target ? { target: submitted.target } : {}) });
            e.committed(result);
        } catch(error) {
            const code = error instanceof BackendError ? error.code : '';
            e.saveFailed(code);
            if (e.profileDecision) await chooseProfileSaveTarget(e, this.backend);
            if (isSaveConflict(code)) {
                openSaveConflict(e);
                await performChanges(e, this.backend);
                if (!this.submitTerminal) await this.preview(...this.previewSize);
            }
            throw error;
        }
        const saved = result.changed && sharedHostSaved(before, result);
        const language = this.state.language;
        const value = outcome(result.changed ? 'updated' : 'already-current', language, 0,
            saved ? renderMessage(saved, language) : undefined);
        if (!saved && result.configuration)
            value.message += ' · ' + (result.configuration.profile_name ?? t('profiles.user', language));
        if (result.backup_dir)
            value.message += t('ui.session.backup', this.state.language, { backup_dir: result.backup_dir });
        return value;
    }
    async run(options: TerminalOptions = {}, colors?: number): Promise<Outcome> {
        let result: Outcome | undefined;
        try {
            result = await this.runTerminal(options, colors);
            return result;
        } finally {
            const { editor } = this.state;
            try {
                if (editor.packages) await closePackage(editor.packages, this.backend);
                if (!editor.packageLocked) {
                    try { await closeSources(editor, this.backend); }
                    finally { await closeSourceDraft(editor, this.backend); }
                }
            } catch (error) {
                // A failed detach must preserve a reported unknown save and the original exit code.
                if (!result?.save_unconfirmed) throw error;
            }
        }
    }
    private async runTerminal(options: TerminalOptions, colors?: number): Promise<Outcome> {
        const output = options.output ?? process.stdout;
        let selectedColors = colors ?? 16;
        const size = () => [output.columns || 80, output.rows || 24] as const;
        let previewChange: 'open' | 'key' | 'resize' | null = 'open';
        const refresh = new ForegroundRefresh(() => this.refreshTarget(...size()), options.now);
        let result: 'save' | Outcome;
        try {
            result = await terminal<'save' | Outcome>({
                ready: capability => { selectedColors = colors ?? capability.colors; },
                draw: (columns, rows) => {
                    const view = this.state.editor.taskViewer;
                    return ansiFrame(frame(this.state, columns, rows, view !== null && refresh.isReading(view)), selectedColors);
                },
                observe: (submit, columns, rows) => {
                    this.submitTerminal = submit;
                    if (previewChange || columns !== this.previewSize[0] || rows !== this.previewSize[1]) {
                        this.previewSize = [columns, rows];
                        this.previews.observe(submit, size, previewChange === 'key');
                        previewChange = null;
                    }
                    refresh.bind(submit);
                    refresh.tick();
                    const editor = this.state.editor;
                    if (editor.sources) observeSourceExpiry(editor, submit, () => this.state.editor === editor &&
                        this.managersVisible() && this.reportVisible(...size()));
                },
                closing: () => {
                    this.submitTerminal = null;
                    this.previews.close();
                    this.stopDiagnosis();
                    refresh.close();
                },
                key: async (key, columns, rows, redraw) => {
                    previewChange = key.key === 'resize' ? 'resize' : 'key';
                    const action=await this.key(key,columns,rows,refresh,redraw);
                    if(action!=='save') return action;
                    try { return await this.save(); }
                    catch(error) {
                        if(error instanceof EditorRevoked) throw error;
                        this.failure(error);return null;
                    }
                },
                guard: () => {if(!this.state.editor.packageLocked)this.guard();},
                interrupted: signal => this.exitResult('interrupted', SIGNAL_EXIT_CODES[signal] ?? 130),
                timeout: () => this.exitResult('timed-out'),
            }, options);
            if (result !== 'save')
                return result;
            if (options.deadline !== undefined && (options.now ?? (() => performance.now()))() >= options.deadline)
                return this.exitResult('timed-out');
            return await this.save();
        }
        catch (error) {
            if (error instanceof EditorRevoked)
                return this.exitResult('interrupted', 130);
            this.failure(error);
            if(this.state.editor.explanation) this.state.editor.explanation.error=this.state.message;
            return this.exitResult('error', 2, this.state.message);
        }
    }
}
