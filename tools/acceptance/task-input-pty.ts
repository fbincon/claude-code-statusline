import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rolePath } from '@fbincon/statusline-cli/config/layout';
import { sha256 } from '@fbincon/statusline-platform/hash';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { empty } from '@fbincon/statusline-core/runtime/live/state';
import { taskFixture } from './task-fixture.js';
import { snapshot } from './editor-usability/terminal.js';

interface TaskTerminal {
    key(bytes: string, label: string): Promise<void>;
    clickText(text: string): Promise<void>;
    read(): string;
    until(predicate: (text: string) => boolean, label: string): Promise<void>;
    selected(): string;
    reads(): number;
    readRequests(): number;
    capture(label: string): void;
    resize(columns: number, rows: number): void;
}

function hasControl(screen: string, hotkey: string): boolean {
    return screen.split('\n').some(line => {
        const keys = [...line.matchAll(/(?:^|[\s│])([a-z]): /gu)].map(match => match[1]);
        return keys.includes('m') && keys.includes('q') && keys.includes(hotkey);
    });
}

/** Find an action using the Native pane's visible More button and then use its hotkey. */
export async function nativeTaskControl(terminal: Pick<TaskTerminal, 'key' | 'read'>, hotkey: string, label: string): Promise<void> {
    for (let page = 0; page < 12; page++) {
        const screen = terminal.read();
        if (hasControl(screen, hotkey)) {
            await terminal.key(hotkey, label);
            return;
        }
        assert(hasControl(screen, 'm'), 'Native task controls cannot reach ' + label + '\n' + screen);
        await terminal.key('m', 'show more task controls for ' + label);
    }
    assert.fail('Native task controls do not show ' + label + '\n' + terminal.read());
}

/** Start at the real host prompt and send input only through its terminal. */
export async function taskInputJourney(config: string, terminal: TaskTerminal, compact: boolean): Promise<void> {
    const { key, read, until, reads, readRequests, capture, selected } = terminal;
    const tr = (name: string, params: Record<string, unknown> = {}) => t(name, 'en', params);
    const press = (hotkey: string, label: string) => nativeTaskControl(terminal, hotkey, label);
    const paused = tr('ui.refresh.paused'), completed = tr('task.value.completed');
    const elapsed = tr('task.overview.elapsed', { value: '2.0s' });
    const agents = tr('task.overview.agents', { count: 2 }), failure = tr('task.overview.failures', { count: 1 });
    const sourceTitle = tr('task.sources.agent_title'), taskTitle = tr('task.title');
    const sessionLabel = tr('task.viewer.session_required');
    const field = '⏎ ' + tr('ui.hints.accept'), error = tr('input.limit', { limit: 256 });
    const filter = (query: string, status = tr('task.viewer.all')) => tr('task.viewer.filter', { status, query });
    const child = 'agent-beta', parent = 'agent-alpha';
    const paste = (value: string, label: string) => key('\x1b[200~' + value + '\x1b[201~', label);
    const composer = () => {
        const prompt = read().split('\n').findLast(line => line.startsWith('❯'));
        assert(prompt, 'The visible conversation input must be identifiable');
        return prompt.trimEnd();
    };
    const statusSelected = () => {
        const row = selected();
        return row.includes(completed) && !row.includes(parent) && !row.includes(child);
    };
    const before = composer(), initialReads = reads();
    await key('/statusline-task\r', 'open task from composer');
    await until(screen => reads() > initialReads && hasControl(screen, 'q') &&
        !screen.includes(tr('profiles.loading')), 'task pane is visible and the host session was read');
    assert.equal(composer(), before);
    capture('before');

    if (!compact) {
        await key('\r', 'activate the default task selection from the empty report');
        await until(screen => screen.includes(sessionLabel) && screen.includes('⏎'), 'the default control opens task selection');
        await key('\t', 'move from the session to the task field');
        await key('\t', 'focus the cancel button');
        await key('\r', 'cancel the initial task selection');
        await until(screen => hasControl(screen, 'q') && !screen.includes(sessionLabel), 'the default control returned to reading');
    }

    await press('u', 'pause automatic refresh during the manual read checks');
    await until(screen => screen.includes(paused) && readRequests() === reads(), 'paused report settled');
    const pausedReads = reads();

    const session = compact ? 'task-input-compact' : 'task-input-docked';
    const turns = taskFixture(config, session);
    const live = empty(session), now = Date.now();
    live.current_prompt_id = 'captured-task';
    live.prompts['captured-task'] = { epoch: 'fixture', started_at_ms: now - 2000, updated_at_ms: now, complete: true, terminal: true };
    for (const [id, parentId, status] of [[parent, null, 'completed'], [child, parent, 'failed']] as const) {
        live.agents[id] = { prompt_id: 'captured-task', epoch: 'fixture', started_at_ms: now - 1000,
            ended_at_ms: now, updated_at_ms: now, status, parent_agent_id: parentId };
    }
    const folder = rolePath(config, 'live');
    mkdirSync(folder, { recursive: true });
    const livePath = join(folder, sha256(session) + '.json');
    writeFileSync(livePath, JSON.stringify(live), { mode: 0o600 });
    const files = () => [turns.path, livePath, rolePath(config, 'display'), rolePath(config, 'ui-language')]
        .map(snapshot);
    const original = files();
    const identity = () => until(screen => screen.includes(sessionLabel) && screen.includes('⏎'),
        'the host identity field has focus');

    await press('s', 'open the identity fields');
    await identity();
    await key('\t', 'select task ID');
    await key('unused', 'enter cancelled ID');
    await key('\t', 'select cancel');
    await key('\r', 'cancel identity');
    await until(screen => screen.includes(paused) && !screen.includes(sessionLabel), 'reading screen restored');
    assert.equal(reads(), pausedReads, 'Entering or cancelling fields reread evidence');
    await press('s', 'choose published test session');
    await identity();
    await key('\x05', 'move to the end of the host session field');
    await key('\x7f'.repeat(80), 'clear the host session ID');
    await key(session, 'enter known test session');
    await key('\r', 'read selected session');
    await until(screen => screen.includes('captured-task') && screen.includes(elapsed) &&
        screen.includes(agents) && screen.includes(failure) && statusSelected() && reads() === pausedReads + 1,
        'the first screen shows the completed task, total time and separate subagent failure count');
    assert(!read().includes(tr('task.captured', { value: '' }).trim()));
    capture('overview');
    await press('r', 'refresh the selected task');
    await until(screen => screen.includes(paused) && reads() === pausedReads + 2, 'one additional read completed while paused');
    assert.equal(composer(), before);

    // Search from the button ring before clicking to enter the report body.
    await press('g', 'open search without clicking the report');
    await until(screen => screen.includes(field), 'host search input focused');
    for (const char of ['x', ' ', 'y']) await key(char, 'type ordinary query character');
    const pasted = ' 中 文🚀';
    await paste(pasted, 'paste literal bracketed text');
    await until(screen => screen.includes('x y' + pasted), 'complete search input visible');
    assert.equal(composer(), before, 'Paste reached the conversation');
    await key('\r', 'commit search');
    await until(screen => screen.includes(filter('x y' + pasted)) && screen.includes(tr('task.viewer.no_matches')),
        'an empty search result keeps the applied query visible');
    await press('g', 'reopen the query');
    await key('\x15', 'clear the query');
    await key('\r', 'apply the empty query');
    await until(screen => !screen.includes(filter('x y' + pasted)), 'the empty query removes the active filter');

    await press('p', 'return to the task status');
    await until(statusSelected, 'the task status row is selected');
    await press('j', 'page forward from the status');
    await until(() => selected().includes(parent) || selected().includes(child), 'page forward moved to the next group of rows');
    await press('k', 'page backward to the summary');
    await until(statusSelected, 'page backward restored the first row');
    await press('n', 'select the first subagent');
    await until(() => selected().includes('▾') && selected().includes(parent), 'the expanded parent is selected');
    assert(!read().includes(parent + ' ['), 'An unnamed agent ID was printed twice');
    await press('z', 'fold the selected parent');
    await until(() => selected().includes('▸'), 'the parent is visibly folded');
    await press('z', 'unfold the selected parent');
    await until(() => selected().includes('▾'), 'the parent is visibly expanded');

    await press('f', 'filter to completed subagents');
    await until(screen => screen.includes(filter('—', completed)) && !screen.includes(child), 'the completed filter hides the failed child');
    await press('c', 'clear the completed filter');
    await until(screen => !screen.includes(filter('—', completed)), 'clear removes the filter text');
    if (!selected().includes(parent)) await press('n', 'move back to the parent');
    await until(() => selected().includes(parent), 'the parent remains available after clearing filters');
    await press('n', 'select the child');
    await until(() => selected().includes(child), 'child reachable after clearing filters');
    await press('e', 'open the source records for the child');
    await until(screen => screen.includes(sourceTitle), 'the subagent sources fill the reading pane');
    for (let page = 0; page < 12 && !read().includes('live_store'); page++) await press('j', 'page toward the child source');
    await until(screen => screen.includes('live_store'), 'the child source retains its raw identifier');
    capture('after');

    await terminal.clickText('live_store');
    await key('\x1b[H', 'return to the first row in the clicked sources');
    const firstSource = selected();
    assert(firstSource);
    await key('\x1b[B', 'move down in the clicked source report');
    await until(() => selected() !== firstSource, 'the native sources receive arrow navigation');
    await key('\x1b[A', 'return to the first source row');
    await until(() => selected() === firstSource, 'both reading arrows preserve the host focus');
    await key('e', 'return from the clicked sources pane');
    await until(() => selected().includes(child), 'sources return to the selected child');
    assert.equal(reads(), pausedReads + 2, 'Search, filtering and source navigation requested an observation');
    assert.deepEqual(files(), original);

    terminal.resize(compact ? 140 : 80, compact ? 44 : 24);
    await until(() => selected().includes(child), 'resize retained the same child');
    capture('resized');
    assert.equal(reads(), pausedReads + 2, 'Resizing a paused pane requested a read');
    if (!compact) {
        terminal.resize(140, 44);
        await until(() => selected().includes(child), 'restoring the size retained the same child');
    }
    await terminal.clickText(child);
    await key('/', 'open search from the clicked report');
    await until(screen => screen.includes(field), 'report shortcut focused host search');
    await key(child, 'search for the child');
    await key('\r', 'submit report search');
    await until(screen => screen.includes(filter(child)) && selected().includes(child), 'search selected its first match');
    await terminal.clickText(parent);
    await key('\x1b[A', 'select the path to the matching child');
    await until(() => selected().includes('▾ ' + parent), 'the matching child keeps its expanded parent path');
    await key('\r', 'try to fold the parent while searching');
    await key('\x15', 'clear the search in the report');
    await until(screen => !screen.includes(filter(child)) && screen.includes('▾ ' + parent) && selected().includes(child),
        'clearing the search keeps the former tree and subagent selection');
    await key('/', 'search again with the report focused');
    await until(screen => screen.includes(field), 'the next search can be entered');
    await key(child, 'search for the same child');
    await key('\r', 'apply the query before testing cancellation');
    await until(screen => screen.includes(filter(child)), 'the query is applied before editing it again');
    await press('g', 'open search again from controls');
    await until(screen => screen.includes(field), 'the existing query can be edited');
    await paste('x'.repeat(257), 'paste too much text into the search field');
    await until(screen => screen.includes(error), 'the field reports its own validation error');
    await key('\t', 'focus search cancel');
    await key('\r', 'cancel the invalid entry');
    await until(screen => screen.includes(filter(child)) && !screen.includes(error) &&
        !screen.includes(tr('task.overview.retained', { time: '' }).trim()), 'cancel restores the query and clears validation feedback');
    capture('cancelled-search');
    assert.equal(composer(), before);

    // The composer already contains real unsubmitted text when the person
    // gives the pane the keyboard again. A paste must not append to that draft.
    await key('x', 'type in the conversation');
    await key(' retained chat', 'prepare an unsent chat draft');
    const retained = composer();
    assert(retained.endsWith('x retained chat'));
    await terminal.clickText(child);
    await key('/', 'request the search field with a pending conversation draft');
    await until(screen => screen.includes('Click the field') && !screen.includes(field), 'refused field focus is visible');
    assert.equal(composer(), retained);
    assert(read().includes(child) && !read().includes('xxxxxxxx'), 'Reopening search restored a cancelled host input');
    await key('\x18', 'begin host focus chord');
    await key('\t', 'grant focus to the search field');
    await until(screen => screen.includes(field), 'field focus granted without losing the conversation draft');
    await key('\x15', 'clear the selected search query');
    await paste('中 文🚀', 'paste into the search field while a chat draft is present');
    await key('\r', 'confirm the pasted query');
    await until(screen => screen.includes(filter('中 文🚀')), 'retained query received the paste');
    assert.equal(composer(), retained);
    await press('q', 'close with a retained chat draft');
    await until(screen => !hasControl(screen, 'q') && !screen.includes(taskTitle) &&
        !screen.includes(filter('中 文🚀')), 'task pane closed');
    assert.equal(composer(), retained);
    assert.equal(reads(), pausedReads + 2, 'Input events did not reread the published evidence');
    assert.deepEqual(files(), original);
}
