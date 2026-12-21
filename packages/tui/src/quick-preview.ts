import type { Draft, ReadResult } from '@fbincon/statusline-core/contracts/ui';
import { copyDraft, type Editor } from '@fbincon/statusline-core/editor/draft';
import { failPreset, receivePreset, type QuickSetup } from '@fbincon/statusline-core/editor/quick-setup';
import type { PreviewScenario } from '@fbincon/statusline-core/editor/preview-settings';
import { editorPreview } from '@fbincon/statusline-core/editor/preview-view';
import type { LocalizedText } from '@fbincon/statusline-core/i18n/messages';
import { dimensions } from './layout.js';
import type { Backend } from './session.js';
import type { State } from './state.js';

type Submit = (apply: () => boolean) => void;
interface Viewport {
    submit: Submit;
    size: () => readonly [number, number];
    background: boolean;
}
interface Identity {
    editor: Editor;
    baseline: ReadResult;
    generation: number;
    quick: QuickSetup;
    request: number;
    draft: Draft;
}
type Read = Identity & { started: boolean } & (
    { kind: 'preset'; preset: string } |
    { kind: 'preview'; width: number; scenario: PreviewScenario }
);

function sameRead(a: Read | null, b: Read | null): boolean {
    if (!a || !b) return a === b;
    if (a.editor !== b.editor || a.baseline !== b.baseline || a.generation !== b.generation ||
        a.quick !== b.quick || a.request !== b.request || a.draft !== b.draft) return false;
    if (a.kind === 'preset') return b.kind === 'preset' && a.preset === b.preset;
    return b.kind === 'preview' && a.width === b.width && a.scenario === b.scenario;
}

/** Keep candidate reads and their rendering off the terminal input queue.
 * One obsolete response can remain in flight while reading the latest choice.
 */
export class QuickPreviewReader {
    private viewport: Viewport | null = null;
    private preset: Read | null = null;
    private preview: Read | null = null;
    private timer?: ReturnType<typeof setImmediate>;
    private running = 0;

    constructor(private readonly state: State, private readonly backend: Backend,
        private readonly failure: (error: unknown) => string | LocalizedText) {}

    observe(submit: Submit, size: Viewport['size']): void {
        this.update({ submit, size, background: true });
    }

    async read(columns: number, rows: number): Promise<void> {
        // Session.key serves non-interactive callers as well as the live terminal.
        this.update({ submit: apply => { apply(); }, size: () => [columns, rows], background: false });
        for (let read = this.next(); read; read = this.next()) await this.perform(read);
    }

    close(): void {
        this.viewport = this.preset = this.preview = null;
        clearImmediate(this.timer);
        this.timer = undefined;
    }

    private desired(viewport: Viewport): { preset: Read | null; preview: Read | null } {
        const editor = this.state.editor, quick = editor.quick;
        const size = dimensions(...viewport.size());
        if (!size.available || !quick || quick.stale || editor.saveState !== 'idle' || editor.packageLocked)
            return { preset: null, preview: null };
        const identity = { editor, quick, request: quick.request, baseline: editor.baseline, generation: editor.mutationGeneration };
        const preset: Read | null = quick.load === 'pending'
            ? { ...identity, kind: 'preset', draft: quick.base, preset: quick.preset, started: false } : null;
        if (quick.load !== 'ready' && !quick.compare) return { preset, preview: null };
        const { draft, width, scenario } = editorPreview(editor, size.preview.innerWidth);
        return { preset, preview: { ...identity, kind: 'preview', draft, width, scenario, started: false } };
    }

    private update(viewport: Viewport): void {
        this.viewport = viewport;
        const { preset, preview } = this.desired(viewport);
        if (!sameRead(this.preset, preset)) this.preset = preset;
        if (!sameRead(this.preview, preview) || !preview) {
            this.preview = preview;
            this.state.preview = null;
            this.state.previewError = null;
        }
        this.schedule();
    }

    private next(): Read | null {
        if (this.running >= 2) return null;
        if (this.preset && !this.preset.started) return this.preset;
        return this.preview && !this.preview.started ? this.preview : null;
    }

    private schedule(): void {
        if (!this.viewport?.background || this.timer || !this.next()) return;
        // Deferring even a synchronous backend lets one chunk of arrow keys select its final row.
        this.timer = setImmediate(() => {
            this.timer = undefined;
            for (let read = this.next(); read; read = this.next()) void this.perform(read);
        });
    }

    private async perform(read: Read): Promise<void> {
        read.started = true;
        this.running++;
        let apply: () => void;
        try {
            const draft = copyDraft(read.draft);
            if (read.kind === 'preset') {
                const result = await this.backend.request('preset', { draft, preset: read.preset });
                apply = () => receivePreset(read.quick, result.draft, read.request);
            } else {
                const result = await this.backend.request('preview', { draft, width: read.width, scenario: read.scenario });
                if (result.scenario && result.scenario !== read.scenario) throw new Error('Preview response does not match the request');
                apply = () => {
                    this.state.preview = result;
                    this.state.previewError = null;
                };
            }
        } catch (error) {
            apply = read.kind === 'preset' ? () => failPreset(read.quick, read.request) : () => {
                this.state.preview = null;
                this.state.previewError = this.failure(error);
            };
        } finally {
            this.running--;
        }
        this.viewport?.submit(() => {
            const viewport = this.viewport;
            if (!viewport || this[read.kind] !== read || !sameRead(read, this.desired(viewport)[read.kind])) return false;
            apply();
            this.update(viewport);
            return true;
        });
        this.schedule();
    }
}
