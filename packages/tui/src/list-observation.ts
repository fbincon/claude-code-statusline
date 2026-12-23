import type { Editor } from '@fbincon/statusline-core/editor/draft';
import type { ProfileManager } from '@fbincon/statusline-core/editor/profile-manager';
import type { SourceManager } from '@fbincon/statusline-core/editor/source-manager';
import { text, type LocalizedText } from '@fbincon/statusline-core/i18n/messages';
import { IDLE_REFRESH_MS, type RefreshTarget } from './foreground-refresh.js';
import { observeBackend } from './observation-backend.js';
import type { Backend } from './session.js';

type List = SourceManager | ProfileManager;
const changedLists = new WeakMap<List, NonNullable<List['library']>>();

function visibleList(editor: Editor): List | null {
    if (editor.saveState !== 'idle' || editor.packageLocked || editor.profileDecision || editor.itemInspection) return null;
    const view = editor.sources ?? editor.profiles;
    if (!view?.library || view.page !== 'list' || ('closed' in view ? view.closed : view.uncertain)) return null;
    return view;
}

export function listObservationNotice(editor: Editor): LocalizedText | null {
    const view = visibleList(editor);
    if (!view || changedLists.get(view) !== view.library) return null;
    const key = 'jobs' in view ? editor.shortcuts.hint('sources', 'reload-sources') : editor.shortcuts.hint('profiles', 'reload-profiles');
    return text('ui.refresh.changed', { key });
}

/** A successful explicit read clears the notice even when the file changed back. */
export function clearListObservationNotice(view: List): boolean {
    const visible = changedLists.get(view) === view.library;
    return changedLists.delete(view) && visible;
}

export function listObservationTarget(editor: Editor, backend: Backend): RefreshTarget | null {
    const view = visibleList(editor);
    const library = view?.library;
    if (!view || !library || view.effect || view.refreshList) return null;
    const { revision } = library;
    const kind = 'jobs' in view ? 'sources' : 'profiles';
    const operation = kind === 'sources' ? 'sources_read' : 'profiles_read';
    const current = () => visibleList(editor) === view && view.library === library &&
        library.revision === revision && !view.effect && !view.refreshList;
    return {
        owner: view, key: 'list-observation:' + revision, interval: IDLE_REFRESH_MS,
        subscribe: backend.watchList?.bind(backend, kind),
        async read(signal, reason) {
            // Entry already loaded the list. The explicit read target handles R and navigation back.
            if (reason !== 'automatic' || !current()) return () => false;
            const latest = await observeBackend(backend, operation, {}, signal, undefined, { automatic: true });
            return () => {
                if (signal.aborted || !current()) return false;
                if (latest.revision === revision) return clearListObservationNotice(view);
                if (changedLists.get(view) === library) return false;
                changedLists.set(view, library);
                return true;
            };
        },
        // ForegroundRefresh backs off on failures. A failed check cannot clear a known change.
        failed: () => false,
    };
}
