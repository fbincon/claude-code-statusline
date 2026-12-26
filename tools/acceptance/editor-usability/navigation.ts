import assert from 'node:assert/strict';
import type { CatalogItem } from '@fbincon/statusline-core/contracts/ui';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { back, down, end, home, pageDown, up, type EditorJourney } from './terminal.js';

const pageUp = '\x1b[5~';

function selectedLine(screen: string): string | undefined {
    return screen.split('\n').map(line => /(?:^|│)\s*›\s+([^│]+)\s*/u.exec(line)?.[1]?.trimEnd())
        .find(Boolean);
}

function displayedLabel(screen: string): string | undefined {
    return rowLabel(selectedLine(screen) ?? '');
}

function rowLabel(line: string): string | undefined {
    // A clipped label ends in an ellipsis where a complete one would end in a colon.
    const match = /^([^:…]+)(:|…)/u.exec(line);
    if (!match) return undefined;
    return match[2] === ':' ? match[1] : match[0];
}

function matchesLabel(observed: string | undefined, expected: string): boolean {
    return observed === expected || !!observed?.endsWith('…') && expected.startsWith(observed.slice(0, -1));
}

export async function selectSetting(j: EditorJourney, label: string, compact?: string): Promise<void> {
    const focused = (screen: string) => [label, ...(compact ? [compact] : [])]
        .some(expected => matchesLabel(displayedLabel(screen), expected));
    if (focused(j.read())) return;
    await j.key(end, 'go to the last setting');
    for (let step = 0; step < 64 && !focused(j.read()); step++) await j.key(up, 'find setting ' + label);
    await j.until(focused, 'select ' + label);
}

// The order under test comes from the agreed editor behavior, independent of the production row registry.
const commonSettings: readonly (readonly [group: string, ...keys: string[]])[] = [
    ['appearance', 'colors', 'palette', 'field:theme', 'directory-style', 'separator-style', 'scope-labels',
        'field:scope_label_style.text', 'field:scope_label_style.foreground', 'field:scope_label_style.background',
        'field:statusline_language'],
    ['powerline', 'field:powerline_glyph', 'field:powerline.separator', 'field:powerline.padding', 'field:powerline.start_cap',
        'field:powerline.end_cap', 'field:powerline.color_mode', 'field:powerline.row_background_gradient'],
    ['shared-across-schemes', 'padding', 'refresh_interval', 'vim-indicator'],
    ['formatting', 'field:formatting.model_name', 'field:formatting.number_format', 'field:formatting.labels', 'field:formatting.icons',
        'field:formatting.allowance', 'field:formatting.reset_format', 'field:formatting.reset_timezone'],
    ['risk-colors', 'field:formatting.thresholds.enabled', 'field:formatting.thresholds.warning', 'field:formatting.thresholds.critical'],
    ['subagent-rows', 'custom-subagent-rows', 'field:subagents.visibility', 'field:subagents.hide_completed', 'field:subagents.row_limit',
        'field:subagents.task_max_width'],
    ['schemes-and-files', 'quick-setup', 'profiles', 'import-file', 'export-file'],
    ['groups-and-history', 'component-groups', 'reuse-groups', 'change-history'],
    ['data-and-diagnostics', 'field:metrics.branch_diff_base_ref', 'sources', 'diagnose-file'],
    ['preview', 'preview-scenario', 'preview-width'],
    ['inspection', 'package-management'],
    ['interface', 'ui-language', 'keyboard-shortcuts'],
];

function selectedGroup(screen: string): string | undefined {
    let group: string | undefined;
    for (const line of screen.split('\n')) {
        const heading = /(?:^|│)\s*─ (.+?) ─+(?:\s*│|\s*$)/u.exec(line);
        if (heading) group = heading[1];
        if (/(?:^|│)\s*›\s+\S/u.test(line)) return group;
    }
    return undefined;
}

export async function verifySettingsOrder(j: EditorJourney): Promise<void> {
    const tr = (key: string) => t(key, j.language);
    const expected = commonSettings.flatMap(([group, ...keys]) => {
        if (group === 'preview' && !j.external) keys.push('native:preview-background');
        if (group === 'inspection' && j.external) keys.unshift('task-details');
        return keys.map(key => ({
            key, group: tr('groups.' + group),
            label: tr(key.startsWith('field:') ? 'fields.global.' + key.slice(6) + '.label'
                : key.startsWith('native:') ? 'native.settings.' + key.slice(7) : 'settings.' + key),
        }));
    });
    const labelStylePrefix = 'field:scope_label_style.';
    const matchesSetting = (label: string | undefined, row: typeof expected[number]) =>
        matchesLabel(label, row.label) || row.key === 'quick-setup' && label === tr('quick.title') ||
        row.key.startsWith(labelStylePrefix) && matchesLabel(label, tr('settings.scope-label-' + row.key.slice(labelStylePrefix.length) + '-short'));
    const matchesRow = (screen: string, row: typeof expected[number]) =>
        selectedGroup(screen) === row.group && matchesSetting(displayedLabel(screen), row);
    await j.key(j.external ? '\t\t\t' : '4', 'open settings from Main');
    await j.key(home, 'select the first setting');
    const observed = [], pages: string[][] = [];
    for (const [index, row] of expected.entries()) {
        if (index) await j.key(down, 'move one setting down');
        await j.until(screen => matchesRow(screen, row), 'setting ' + (index + 1) + ': ' + row.label);
        const screen = j.read();
        observed.push({ position: index + 1, key: row.key, group: selectedGroup(screen), label: displayedLabel(screen) });
        // The external editor has a fixed table height for the whole settings form.
        if (j.external) {
            const visible = screen.split('\n').flatMap(line => {
                const label = rowLabel(line.replace(/^\s*│?\s*(›\s+)?/u, ''));
                const matches = expected.filter(setting => matchesSetting(label, setting));
                return matches.length === 1 ? [matches[0]!.key] : [];
            });
            assert(visible.includes(row.key), 'The selected setting is within its page');
            const previous = pages.at(-1);
            if (!previous || !previous.includes(row.key)) {
                assert(!previous?.some(key => visible.includes(key)), 'Adjacent settings pages overlap');
                pages.push(visible);
            } else assert.deepEqual(visible, previous, 'The settings page changed within its boundary');
        }
    }
    const last = expected.at(-1)!;
    await j.key(down, 'test the bottom boundary');
    await j.until(screen => matchesRow(screen, last), 'shortcuts are the final basic setting');
    await j.key(home, 'move away from the last setting');
    await j.key(end, 'go directly to the last setting');
    await j.until(screen => matchesRow(screen, last), 'End selects shortcuts');
    await j.key(up, 'select the previous setting');
    await j.until(screen => matchesRow(screen, expected.at(-2)!), 'Up from the shortcuts selects UI language');
    j.frame('settings-interface');
    j.evidence('settings-order', observed);
    if (j.external) {
        assert.deepEqual(pages.flat(), expected.map(row => row.key));
        j.evidence('settings-pages', pages);
    }
    await j.key(j.external ? '\t' : '1', 'return to Main without editing settings');
    await j.until(screen => screen.includes(tr('composition.configured_title')), 'configured Main is visible');
}

function componentRows(screen: string) {
    return screen.split('\n').flatMap(line => {
        const match = /(?:^|│)\s*(›\s+)?\[([x –])\]\s+([^│]+)/u.exec(line);
        return match ? [{ text: match[3]!.trim(), selected: !!match[1] }] : [];
    });
}

export async function verifyCatalogPaging(j: EditorJourney, main: readonly CatalogItem[], columns: number, rows: number): Promise<void> {
    const tr = (key: string) => t(key, j.language);
    const title = '─ ' + tr('composition.picker');
    const currentPage = () => componentRows(j.read()).map(row => row.text);
    const atRow = (index: number) => (screen: string) => screen.includes(title) && componentRows(screen)[index]?.selected === true;
    if (j.external) j.resize(64, 18);
    await j.until(screen => screen.includes(tr('composition.configured_title')), 'configured Main fits the terminal');
    await j.key(j.external ? '\x01' : 'a', 'open the unfiltered component catalog');
    await j.key(home, 'select the first catalog component');
    await j.until(atRow(0), 'first catalog component is selected');
    const first = currentPage(), count = first.length;
    assert(count > 1 && count * 2 <= main.length, 'The fixture needs two full visible pages');
    if (j.external) assert.equal(count, 5, 'The 64×18 window displays five catalog components');
    j.frame('catalog-page-1');
    await j.key(down.repeat(count - 1), 'select the last component of the first page');
    await j.until(atRow(count - 1), 'last row on the first page is selected');
    assert.deepEqual(currentPage(), first);
    await j.key(down, 'move into the second page');
    await j.until(atRow(0), 'crossing the boundary selects the first row of the next page');
    const second = currentPage();
    assert.equal(second.length, count);
    assert(!second.some(row => first.includes(row)), 'Adjacent catalog pages overlap');
    await j.key(down, 'move within the second page');
    await j.until(atRow(1), 'second row of the second page is selected');
    assert.deepEqual(currentPage(), second);
    j.frame('catalog-page-2');
    await j.key(pageUp, 'go one page up');
    await j.until(screen => atRow(1)(screen) && componentRows(screen)[0]?.text === first[0], 'Page Up returns to the same offset on the first page');
    assert.deepEqual(currentPage(), first);
    await j.key(pageDown, 'go one page down');
    await j.until(screen => atRow(1)(screen) && componentRows(screen)[0]?.text === second[0], 'Page Down returns to the same offset on the second page');
    assert.deepEqual(currentPage(), second);
    await j.key(end, 'find the final catalog component');
    const tail = tr('items.main.' + main.at(-1)!.id + '.label');
    const lastCount = main.length % count || count;
    await j.until(screen => atRow(lastCount - 1)(screen) && componentRows(screen).at(-1)?.text.startsWith(tail) === true,
        'End selects the last component on the final page');
    const last = currentPage();
    assert.equal(last.length, lastCount);
    j.evidence('catalog-paging', { count, first, second, last });

    await j.key('\x06', 'open the category chooser');
    const categoryTitle = '─ ' + tr('catalog.search.categories');
    const labels = ['all', ...new Set(main.map(item => item.group))].map(category => tr('catalog.categories.' + category));
    await j.until(screen => screen.includes(categoryTitle) && selectedLine(screen) === labels[0], 'category chooser starts at All categories');
    // The docked Native editor has both the host's pane divider and the list border.
    const visible = j.read().split('\n').flatMap(line => line.split('│'))
        .map(cell => cell.trim().replace(/^›\s*/u, ''))
        .filter(line => labels.includes(line));
    assert.deepEqual(visible, labels.slice(0, visible.length), 'The first category page follows the catalog order');
    if (j.external) assert.equal(visible.length, 7, 'The 64×18 window displays seven categories');
    if (visible.length < labels.length) {
        assert(visible.length > 0, 'No visible category rows were recognized');
        await j.key(pageDown, 'go one category page down');
        await j.until(screen => screen.includes(categoryTitle) && selectedLine(screen) === labels[visible.length], 'Page Down changes category page');
        await j.key(pageUp, 'return to the first category page');
        await j.until(screen => screen.includes(categoryTitle) && selectedLine(screen) === labels[0], 'Page Up restores the first category');
    }
    await j.key(back, 'cancel the category chooser');
    await j.until(screen => screen.includes(title) && !screen.includes(categoryTitle), 'catalog is restored');
    await j.key(home, 'restore the opening selection');
    await j.key(back, 'close the catalog');
    if (j.external) j.resize(columns, rows);
    await j.until(screen => screen.includes(tr('composition.configured_title')), 'configured Main and its opening selection are restored');
}
