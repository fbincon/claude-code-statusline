import type { Draft, ExplainResult, PreviewResult, ReadResult } from '@fbincon/statusline-core/contracts/ui';
import { copyDraft, type Editor } from '@fbincon/statusline-core/editor/draft';
import type { ExplanationView } from '@fbincon/statusline-core/editor/explanation';
import { usesFullEditorBody } from '@fbincon/statusline-core/editor/navigation';
import type { PreviewScenario } from '@fbincon/statusline-core/editor/preview-settings';
import { editorPreview } from '@fbincon/statusline-core/editor/preview-view';
import { failPreset, receivePreset, type QuickSetup } from '@fbincon/statusline-core/editor/quick-setup';
import { renderMessage, type LocalizedText } from '@fbincon/statusline-core/i18n/messages';
import { dimensions } from './layout.js';
import { observeBackend } from './observation-backend.js';
import type { Backend } from './session.js';
import type { State } from './state.js';

export type SubmitEditorUpdate = (apply: () => boolean) => void;
interface Viewport {
    submit: SubmitEditorUpdate;
    size: () => readonly [number, number];
    background: boolean;
}
interface Identity {
    editor: Editor;
    baseline: ReadResult;
    owner: object | null;
    key: string;
    draft: Draft;
}
type Preset = Identity & { kind: 'preset'; quick: QuickSetup; request: number; preset: string };
type Sample = Identity & { kind: 'sample'; width: number; scenario: PreviewScenario; explanation: ExplanationView | null };
type Request = Preset | Sample;
interface Work {
    request: Request;
    started: boolean;
    failed?: boolean;
    controller?: AbortController;
}
interface RenderedSample {
    request: Sample;
    preview: PreviewResult;
    explained?: ExplainResult;
}

function sameRequest(a: Request | null, b: Request | null): boolean {
    if (!a || !b) return a === b;
    return a.kind === b.kind && a.editor === b.editor && a.baseline === b.baseline &&
        a.owner === b.owner && a.key === b.key;
}

/** Each channel has one in-flight read. Input replaces its pending request. */
export class EditorPreviewReader {
    private viewport: Viewport | null = null;
    private readonly work: Record<Request['kind'], Work | null> = { preset: null, sample: null };
    private readonly running = new Set<Request['kind']>();
    private cached: RenderedSample | null = null;
    private timer?: ReturnType<typeof setImmediate>;

    constructor(private readonly state: State, private readonly backend: Backend,
        private readonly failure: (error: unknown) => string | LocalizedText) {}

    observe(submit: SubmitEditorUpdate, size: Viewport['size'], retryFailed: boolean): void {
        this.update({ submit, size, background: true }, retryFailed);
        this.schedule();
    }

    async read(columns: number, rows: number, retryFailed: boolean): Promise<void> {
        // Callers driving keys individually also get the corresponding sample.
        this.update({ submit: apply => { apply(); }, size: () => [columns, rows], background: false }, retryFailed);
        for (let next = this.next(); next; next = this.next()) await this.perform(next);
    }

    close(): void {
        this.viewport = null;
        this.replace('sample', null);
        this.replace('preset', null);
        clearImmediate(this.timer);
        this.timer = undefined;
    }

    private desired(viewport: Viewport): { preset: Preset | null; sample: Sample | null } {
        const editor = this.state.editor, { quick, explanation, baseline } = editor;
        const [columns, rows] = viewport.size();
        const size = dimensions(columns, rows, Boolean(quick));
        if (!size.available || this.state.exitChoice !== null || editor.saveState === 'pending' ||
            editor.packageLocked || editor.shortcuts.panel || editor.diagnosis || usesFullEditorBody(editor, rows) ||
            quick && (quick.stale || editor.saveState !== 'idle')) return { preset: null, sample: null };
        const preset: Preset | null = quick?.load === 'pending' ? {
            editor, baseline, owner: quick, kind: 'preset', key: JSON.stringify([quick.preset, quick.request, editor.mutationGeneration]),
            draft: quick.base, quick, request: quick.request, preset: quick.preset,
        } : null;
        if (quick && quick.load !== 'ready' && !quick.compare) return { preset, sample: null };
        const { draft, width, scenario, subject } = editorPreview(editor, size.preview.innerWidth);
        // Picker guidance relabels the same draft. Its caption is local, and
        // the cached sample already contains both main and subagent rows.
        const target = subject === 'whole-draft' ? 'draft' : subject;
        return { preset, sample: {
            editor, baseline, owner: explanation ?? quick, kind: 'sample', draft, width, scenario, explanation,
            key: JSON.stringify([draft, width, scenario, target, explanation?.scope, explanation?.id, quick?.request]),
        } };
    }

    private replace(kind: Request['kind'], request: Request | null, retryFailed = false): boolean {
        const current = this.work[kind];
        if (sameRequest(current?.request ?? null, request) && !(retryFailed && current?.failed)) return false;
        this.work[kind] = request ? { request, started: false } : null;
        current?.controller?.abort();
        return true;
    }

    private update(viewport: Viewport, retryFailed = false): void {
        this.viewport = viewport;
        const { preset, sample } = this.desired(viewport);
        this.replace('preset', preset);
        if (this.replace('sample', sample, retryFailed)) {
            const cached = this.cached;
            if (sample && cached && sameRequest(sample, cached.request)) {
                this.work.sample!.started = true;
                this.publishSample(cached);
            } else {
                this.state.preview = null;
                this.state.previewError = null;
                if (sample?.explanation) {
                    sample.explanation.result = null;
                    sample.explanation.error = '';
                }
            }
        }
    }

    private next(): Work | null {
        for (const kind of ['preset', 'sample'] as const) {
            const work = this.work[kind];
            if (work && !work.started && !this.running.has(kind)) return work;
        }
        return null;
    }

    private schedule(): void {
        if (!this.viewport?.background || this.timer || !this.next()) return;
        // Wait until input navigation has selected its final draft or candidate.
        this.timer = setImmediate(() => {
            this.timer = undefined;
            const viewport = this.viewport;
            if (!viewport?.background) return;
            const desired = this.desired(viewport);
            for (let next = this.next(); next; next = this.next()) {
                if (!sameRequest(next.request, desired[next.request.kind])) return;
                void this.perform(next);
            }
        });
    }

    private publishSample(value: RenderedSample): void {
        const { request, preview, explained } = value;
        if (request.explanation && explained) {
            request.explanation.result = explained;
            request.explanation.error = '';
        }
        this.state.preview = preview;
        this.state.previewError = null;
    }

    private async readSample(request: Sample, draft: Draft, signal: AbortSignal): Promise<RenderedSample> {
        const { width, scenario, explanation } = request, payload = { draft, width, scenario };
        const explained = explanation ? await observeBackend(this.backend, 'explain', { ...payload, scope: explanation.scope }, signal) : undefined;
        if (explained && (explained.scope !== explanation?.scope || explained.width !== width))
            throw new Error('Explanation response does not match the request');
        const preview = explained?.preview ?? await observeBackend(this.backend, 'preview', payload, signal);
        if (!preview || (preview.scenario ?? 'normal') !== scenario) throw new Error('Preview response does not match the request');
        return { request, preview, explained };
    }

    private async perform(work: Work): Promise<void> {
        const request = work.request, controller = work.controller = new AbortController();
        work.started = true;
        this.running.add(request.kind);
        let apply: (() => void) | null = null;
        try {
            const draft = copyDraft(request.draft);
            if (request.kind === 'preset') {
                const result = await observeBackend(this.backend, 'preset', { draft, preset: request.preset }, controller.signal);
                apply = () => receivePreset(request.quick, result.draft, request.request);
            } else {
                const value = await this.readSample(request, draft, controller.signal);
                apply = () => { this.cached = value; this.publishSample(value); };
            }
        } catch (error) {
            if (!controller.signal.aborted) apply = request.kind === 'preset'
                ? () => failPreset(request.quick, request.request)
                : () => {
                    work.failed = true;
                    this.state.preview = null;
                    this.state.previewError = this.failure(error);
                    if (request.explanation) request.explanation.error = renderMessage(this.state.previewError, this.state.language);
                };
        } finally {
            work.controller = undefined;
            this.running.delete(request.kind);
        }
        if (apply && !controller.signal.aborted) this.viewport?.submit(() => {
            const viewport = this.viewport;
            if (!viewport || controller.signal.aborted || this.work[request.kind] !== work ||
                !sameRequest(request, this.desired(viewport)[request.kind])) return false;
            apply();
            this.update(viewport);
            this.schedule();
            return true;
        });
        this.schedule();
    }
}
