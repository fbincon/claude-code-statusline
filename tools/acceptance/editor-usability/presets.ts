import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { CONFIG_FILENAME, storageDisplay } from '@fbincon/statusline-core/config/display';
import { PROFILES_FILENAME } from '@fbincon/statusline-core/config/profiles';
import type { ApplyResult, DisplayDraft, Draft, ReadResult, ProfileCollection, TransferResult } from '@fbincon/statusline-core/contracts/ui';
import { GRADIENT_PRESETS } from '@fbincon/statusline-core/editor/gradients';
import { t, type Language } from '@fbincon/statusline-core/i18n/messages';
import { selectSetting } from './navigation.js';
import { back, down, end, enter, pageDown, select, snapshot, up, type EditorJourney } from './terminal.js';
import type { EditorRequest } from './transport.js';

const targetName = 'Preset review target', copyName = 'Preset sample copy';
const quick = '\x10', backspace = '\x7f', left = '\x1b[D', right = '\x1b[C';
const tr = (j: EditorJourney, key: string, params: Record<string, unknown> = {}) => t(key, j.language, params);

export async function openPresetSettings(journey: EditorJourney): Promise<void> {
    await journey.key(journey.external ? '\t\t\t' : '4', 'open editor settings');
    await selectSetting(journey, tr(journey, 'settings.quick-setup'), tr(journey, 'quick.title'));
    await journey.key(enter, 'open the unified preset setting');
}

export function preparePresetTarget(config: string, project: string, language: Language, cli: EditorJourney['cli']): void {
    if (language !== 'zh-CN') return;
    const second = join(project, 'second-project-' + basename(config));
    mkdirSync(second, { mode: 0o700 });
    cli(['config', '--config-dir', config, 'profile', 'save', targetName, '--bind', project, '--json']);
    cli(['config', '--config-dir', config, 'project', 'bind', second, targetName, '--json']);
}

function files(j: EditorJourney) {
    const at = (file: string) => snapshot(join(j.config, file));
    return { display: at(CONFIG_FILENAME), profiles: at(PROFILES_FILENAME), settings: at('settings.json'), ui: at('statusline-ui.json') };
}

function library(file: ReturnType<typeof snapshot>): ProfileCollection {
    return file ? JSON.parse(file.bytes.toString('utf8')) as ProfileCollection : { version: 1, profiles: [], bindings: [] };
}

function successful(j: EditorJourney, operation: string, since = 0): EditorRequest[] {
    return j.requests().slice(since).filter(event => event.operation === operation && event.phase === 'complete' && event.status === 0);
}

function preview(j: EditorJourney, since = 0): EditorRequest | undefined {
    return successful(j, 'preview', since).findLast(event => event.sample && event.payload);
}

async function expanded(j: EditorJourney, id: string, since: number): Promise<Draft> {
    const find = () => successful(j, 'preset', since).findLast(event => event.payload?.preset === id)?.result as TransferResult | undefined;
    await j.until(() => j.selected(tr(j, 'presets.' + id)) && Boolean(find()), 'highlight and expand ' + id);
    return find()!.draft;
}

async function sample(j: EditorJourney, draft: Draft, subject: 'preset' | 'opening-draft' | 'draft', name: string,
    options: { scope?: 'main' | 'subagent'; since?: number; selected?: string; maxWidth?: number; arrow?: 'ascii' | 'solid' } = {}): Promise<void> {
    const { scope = 'main', since = 0, selected, maxWidth = Infinity, arrow } = options;
    const subjectKey = 'preview.subject.' + subject, scopeKey = 'preview.scope.' + scope;
    const captions = [tr(j, subjectKey) + ' · ' + tr(j, scopeKey), tr(j, subjectKey + '.short') + ' ' + tr(j, scopeKey + '.short')];
    await j.until(screen => {
        const recent = preview(j, since), width = recent?.payload?.width;
        if (!recent || typeof width !== 'number' || width > maxWidth || !isDeepStrictEqual(recent.payload?.draft, draft)) return false;
        const rows = recent.sample?.[scope === 'main' ? 'main' : 'subagents'];
        const row = rows?.[0]?.trim();
        if (!row) return false;
        if (arrow === 'solid' && !row.includes('\ue0b0')) return false;
        if (arrow === 'ascii' && (!row.includes('>') || rows?.some(line => /[\ue0b0\ue0b2]/u.test(line)))) return false;
        return screen.includes(row) && (!selected || j.selected(selected)) && screen.split('\n').some(line =>
            captions.some(caption => line.includes(caption)) && line.includes(width + 'c'));
    }, 'render the installed preview for ' + name);
    j.frame(name);
}

function powerlineAppearance(draft: Draft, glyph: DisplayDraft['powerline_glyph'], overrides: Partial<DisplayDraft['powerline']> = {}): Draft {
    return { ...draft, display: { ...draft.display, powerline_glyph: glyph, powerline: { ...draft.display.powerline, ...overrides } } };
}

function combinedPowerline(draft: Draft): Draft {
    return powerlineAppearance(draft, 'powerline', { color_mode: 'continuous', row_background_gradient: null });
}

function hasMessage(screen: string, message: string): boolean {
    const compact = (text: string) => text.replace(/[\s│]+/gu, '');
    const pane = screen.split('\n').map(line => line.slice(line.indexOf('│') + 1)).join('\n');
    return compact(screen).includes(compact(message)) || compact(pane).includes(compact(message));
}

async function verifyDetail(j: EditorJourney, message: string, label: string): Promise<void> {
    for (let page = 0; page < 5 && !hasMessage(j.read(), message); page++) await j.key(pageDown, label);
    assert(hasMessage(j.read(), message), label + '\n' + j.read());
}

async function chooseReview(j: EditorJourney, label: string, movement = ''): Promise<void> {
    await j.key(enter, 'review the highlighted candidate');
    await j.until(() => j.selected(tr(j, 'quick.fine_tune')), 'review defaults to placing the candidate into the draft');
    if (movement) await j.key(movement, 'select ' + label);
    await j.until(() => j.selected(label), 'review highlights ' + label);
}

export async function presetJourney(j: EditorJourney, columns: number, rows: number): Promise<void> {
    const title = tr(j, 'native.ui.client.draw.configure_status_line');
    const configured = tr(j, 'composition.configured_title');
    const initial = files(j);
    const opening = successful(j, 'read')[0]?.result as ReadResult | undefined;
    assert(opening?.installed && opening.configuration, 'The installed editor loaded its target');
    const target = opening.configuration;
    assert.deepEqual(target.target, { kind: 'project', path: j.project });
    const named = j.language === 'zh-CN';
    assert.equal(target.profile_name, named ? targetName : null);
    assert.equal(target.shared_projects.length, named ? 2 : 0);
    const writes = () => [j.requestCount('apply'), j.requestCount('profiles_apply'), j.requestCount('sources_apply')];
    const readOnly = () => {
        assert.deepEqual(writes(), [0, 0, 0]);
        assert.deepEqual(files(j), initial, 'Browser navigation and local draft edits preserve configuration bytes and modes');
    };

    let at = j.requests().length;
    await j.key(' ', 'make an unsaved component edit before opening presets');
    await j.until(screen => screen.includes(title + ' *') && Boolean(preview(j, at)), 'the opening draft has an unsaved display change');
    const dirty = preview(j, at)!.payload!.draft as Draft;
    assert(!isDeepStrictEqual(dirty, opening.draft));
    at = j.requests().length;
    await j.key(quick, 'open quick setup via Ctrl+P');
    const daily = await expanded(j, 'daily-development', at);
    await sample(j, daily, 'preset', 'shortcut-candidate', { since: at });
    await j.until(screen => ['quick.only', 'quick.pending'].every(key => screen.includes(tr(j, key))) &&
        screen.includes(target.profile_name ?? tr(j, 'profiles.user')), 'the browser identifies the preview and the unsaved target');
    await j.key('c', 'compare the candidate with the opening draft');
    await sample(j, dirty, 'opening-draft', 'opening-draft', { since: at });
    await j.key(enter, 'return to the candidate from comparison');
    await sample(j, daily, 'preset', 'candidate-after-comparison', { since: at });
    readOnly();

    at = j.requests().length;
    await j.key(down, 'browse the Powerline scheme');
    const ocean = await expanded(j, 'powerline-daily', at);
    assert.equal(ocean.display.theme, 'ocean');
    assert.equal(ocean.display.powerline_glyph, 'ascii');
    assert.equal(ocean.display.powerline.color_mode, 'semantic');
    assert.deepEqual(ocean.display.powerline.row_background_gradient, GRADIENT_PRESETS.lagoon);
    await sample(j, ocean, 'preset', 'powerline-candidate', { since: at, arrow: 'ascii' });
    await j.key('a', 'open candidate appearance');
    const themeLabel = tr(j, 'fields.global.theme.label');
    const glyphLabel = tr(j, 'quick.powerline.glyph');
    const colorModeLabel = tr(j, 'quick.powerline.colors');
    const combineLabel = tr(j, 'quick.powerline.apply');
    await j.until(() => j.selected(themeLabel), 'appearance opens on the current theme');
    await j.key(left.repeat(2), 'choose the light theme');
    const lightDraft = (draft: Draft): Draft => ({ ...draft, display: { ...draft.display, theme: 'light',
        powerline: { ...draft.display.powerline, row_background_gradient: [...GRADIENT_PRESETS.petal] } } });
    const lightOcean = lightDraft(ocean);
    await sample(j, lightOcean, 'preset', 'theme-and-gradient', { since: at, selected: themeLabel });
    await select(j, glyphLabel);
    at = j.requests().length;
    await j.key(right, 'switch the separator glyph with the gradient in place');
    await sample(j, powerlineAppearance(lightOcean, 'powerline'), 'preset', 'solid-glyph-with-gradient',
        { since: at, selected: glyphLabel, arrow: 'solid' });
    await select(j, colorModeLabel);
    at = j.requests().length;
    await j.key(left, 'restart the color sequence each row while preserving the glyph and gradient');
    const adjusted = (draft: Draft) => powerlineAppearance(lightDraft(draft), 'powerline', { color_mode: 'restart' });
    await sample(j, adjusted(ocean), 'preset', 'independent-color-mode', { since: at, selected: colorModeLabel, arrow: 'solid' });
    readOnly();
    await j.key(backspace, 'return to browsing with this appearance');
    at = j.requests().length;
    await j.key(right.repeat(2) + down, 'browse another category and highlight quota and cost');
    const quota = await expanded(j, 'quota-cost', at);
    assert.equal(quota.display.theme, 'ember');
    assert.deepEqual(quota.display.powerline.row_background_gradient, GRADIENT_PRESETS.copper);
    const adjustedQuota = adjusted(quota);
    await sample(j, adjustedQuota, 'preset', 'appearance-on-another-candidate', { since: at });
    await j.key('\t', 'preview subagent rows');
    await sample(j, adjustedQuota, 'preset', 'subagent-preview', { scope: 'subagent', since: at });
    await j.key('\t', 'return to the main-row preview');

    const wide = preview(j)!.payload!.width as number;
    const compact = j.external ? { columns: 64, rows: 18 } : { columns: 110, rows: 26 };
    const resize = async (width: number, height: number, name: string, maxWidth: number) => {
        const since = j.requests().length;
        j.resize(width, height);
        await sample(j, adjustedQuota, 'preset', name, { since, maxWidth, selected: tr(j, 'presets.quota-cost') });
        return preview(j, since)!.payload!.width as number;
    };
    const commonWidth = j.external ? await resize(80, 24, 'common-candidate', Math.min(80, wide - 1)) : wide;
    const compactWidth = await resize(compact.columns, compact.rows, 'compact-candidate', Math.min(compact.columns, commonWidth - 1));
    await j.until(screen => screen.includes(tr(j, 'quick.choose')), 'the compact candidate still advertises its review action');
    assert.equal(await resize(columns, rows, 'restored-candidate', wide), wide);
    await j.key('a', 'reopen candidate appearance');
    await j.until(() => j.selected(themeLabel), 'reopen the theme control after resizing');
    await select(j, combineLabel);
    await verifyDetail(j, tr(j, 'quick.powerline.disable_gradient'), 'Explain the row gradient change before using the combination');
    const combinedQuota = combinedPowerline(adjustedQuota);
    at = j.requests().length;
    await j.key(enter, 'preview solid arrows and continuous block colors with the row gradient off');
    await sample(j, combinedQuota, 'preset', 'combined-powerline', { since: at, selected: combineLabel, arrow: 'solid' });
    await j.key('\t', 'preview the combination on the subagent rows');
    await sample(j, combinedQuota, 'preset', 'combined-subagent-preview', { since: at, scope: 'subagent', arrow: 'solid' });
    await j.key('\t', 'return to the main-row preview');
    readOnly();
    await j.key(end + up, 'select the appearance reset');
    await j.until(() => j.selected(tr(j, 'quick.reset')), 'reset action is focused');
    await j.key(enter, 'restore the highlighted preset appearance');
    await sample(j, quota, 'preset', 'reset-candidate', { since: at, selected: tr(j, 'quick.reset'), arrow: 'ascii' });
    await j.key(back, 'cancel quick setup');
    await j.until(screen => screen.includes(configured) && screen.includes(title + ' *'), 'cancel leaves the earlier draft in place');
    await sample(j, dirty, 'draft', 'cancel-restores-opening-draft');
    readOnly();

    at = j.requests().length;
    await openPresetSettings(j);
    const fromSettings = await expanded(j, 'daily-development', at);
    assert.deepEqual(fromSettings, daily, 'Settings and Ctrl+P start at the same candidate');
    await sample(j, daily, 'preset', 'settings-candidate', { since: at });
    at = j.requests().length;
    await j.key(down.repeat(3), 'highlight the narrow-terminal scheme');
    const narrow = await expanded(j, 'narrow-terminal', at);
    await sample(j, narrow, 'preset', 'stage-candidate', { since: at });
    await chooseReview(j, tr(j, 'quick.fine_tune'));
    await j.until(screen => hasMessage(screen, tr(j, 'quick.stage_note')), 'the stage review explains the pending save and undo');
    j.frame('stage-review');
    await j.key(enter, 'use the candidate as the active draft');
    const notice = tr(j, 'preset.staged', { preset: tr(j, 'presets.narrow-terminal'), save: j.external ? 'Ctrl+S' : 'S' });
    await j.until(screen => hasMessage(screen, notice), 'staging tells the user how to save the draft');
    await sample(j, narrow, 'draft', 'staged-draft');
    await j.key(j.external ? '\x1a' : '\x1f', 'undo the single preset staging edit');
    await sample(j, dirty, 'draft', 'undo-restores-opening-draft');
    readOnly();

    at = j.requests().length;
    await j.key(quick + end, 'open quick setup and highlight the repeated-metrics example');
    const repeated = await expanded(j, 'repeated-metrics', at);
    const repeatedIds = repeated.display.instances.filter(item => item.type_id === 'input-tokens').map(item => item.id);
    assert.equal(repeatedIds.length, 2);
    assert.equal(new Set(repeatedIds).size, 2);
    await sample(j, repeated, 'preset', 'copy-candidate', { since: at });
    await chooseReview(j, tr(j, 'quick.copy'), down.repeat(2));
    await j.until(screen => hasMessage(screen, tr(j, 'quick.copy_note')), 'copy review explains the separate write');
    await j.key(enter, 'name a separate scheme from the reviewed candidate');
    await j.until(screen => screen.includes(tr(j, 'profiles.field.name')), 'the copy opens a name form');
    await j.key(copyName, 'enter a separate scheme name');
    await j.key(enter, 'review the name and scope of the copy');
    await j.until(screen => screen.includes(tr(j, 'quick.copy_review')) && j.selected(tr(j, 'profiles.cancel')), 'the copy confirmation starts on Cancel');
    readOnly();
    j.frame('copy-review');
    await j.key(up, 'select the reviewed copy confirmation');
    await j.until(() => j.selected(tr(j, 'profiles.confirm_action.save')), 'the copy confirmation is focused');
    await j.key(enter, 'save the separate scheme');
    await j.until(screen => hasMessage(screen, tr(j, 'quick.copy_saved', { name: copyName, preset: tr(j, 'presets.repeated-metrics') })),
        'the copy result names the new scheme and its source candidate');
    await j.until(screen => hasMessage(screen, tr(j, 'profiles.display_saved_pending.display')), 'the copy result reminds the user the original draft needs saving');
    j.frame('copy-saved');
    assert.deepEqual(writes(), [0, 1, 0]);
    const copyRequest = j.requests().find(event => event.operation === 'profiles_apply' && event.phase === 'request')?.payload;
    assert.equal(copyRequest?.name, copyName);
    assert.equal(copyRequest?.bind_path, undefined);
    assert.deepEqual(copyRequest?.display, repeated.display);
    const withCopy = files(j);
    assert.deepEqual({ ...withCopy, profiles: initial.profiles }, initial);
    const copied = library(withCopy.profiles), beforeCopy = library(initial.profiles);
    const copy = copied.profiles.find(profile => profile.name === copyName);
    assert.deepEqual(copy?.display, storageDisplay(repeated.display));
    assert.deepEqual(copied.profiles.filter(profile => profile.name !== copyName), beforeCopy.profiles);
    assert.deepEqual(copied.bindings, beforeCopy.bindings);
    await j.key(back, 'return from the saved copy to the earlier draft');
    await sample(j, dirty, 'draft', 'separate-copy-keeps-opening-draft');

    at = j.requests().length;
    await j.key(quick + right.repeat(2) + down, 'review quota and cost for the current target');
    const freshQuota = await expanded(j, 'quota-cost', at);
    assert.deepEqual(freshQuota, quota, 'A new quick setup session starts with the preset appearance');
    await sample(j, freshQuota, 'preset', 'fresh-powerline-candidate', { since: at, arrow: 'ascii' });
    await j.key('a', 'open the appearance of the preset to save');
    await select(j, combineLabel);
    at = j.requests().length;
    await j.key(enter, 'apply the combination to the default ASCII preset');
    const saved = combinedPowerline(freshQuota);
    await sample(j, saved, 'preset', 'save-candidate', { since: at, arrow: 'solid' });
    await j.key(backspace, 'return to presets with the combined appearance');
    await chooseReview(j, tr(j, j.external ? 'quick.save_exit' : 'quick.save_stay'), down);
    await j.until(screen => hasMessage(screen, target.profile_name ?? tr(j, 'profiles.user')), 'the save review identifies the current target');
    if (named) await verifyDetail(j, tr(j, 'profiles.shared', { count: 2 }), 'Report both bound projects in the save review');
    await verifyDetail(j, tr(j, 'quick.powerline.gradient_off'), 'Report the disabled row gradient in the save review');
    assert.deepEqual(files(j), withCopy);
    assert.deepEqual(writes(), [0, 1, 0]);
    const beforeSave = successful(j, 'read').at(-1)?.result as ReadResult;
    j.frame('save-review');
    at = j.requests().length;
    await j.key(enter, 'save the reviewed candidate to the current target');
    await j.until(() => Boolean(successful(j, 'apply', at)[0]), 'the installed backend completed one display transaction');
    const applied = successful(j, 'apply', at)[0]?.result as ApplyResult;
    const request = j.requests().slice(at).find(event => event.operation === 'apply' && event.phase === 'request')?.payload;
    assert.deepEqual(writes(), [1, 1, 0]);
    assert.deepEqual(request?.target, target.target);
    assert.equal(request?.expected_revision, beforeSave.revision);
    assert.deepEqual(request?.draft, saved);
    assert.deepEqual(applied.draft, saved);
    assert.equal(applied.changed, true);
    const afterSave = files(j), updated = library(afterSave.profiles);
    if (named) {
        assert.deepEqual({ ...afterSave, profiles: withCopy.profiles }, withCopy);
        assert.deepEqual(updated.profiles.find(profile => profile.id === target.profile_id)?.display, storageDisplay(saved.display));
        assert.deepEqual(updated.profiles.filter(profile => profile.id !== target.profile_id), copied.profiles.filter(profile => profile.id !== target.profile_id));
        assert.deepEqual(updated.bindings, copied.bindings);
    } else {
        assert.deepEqual({ ...afterSave, display: withCopy.display }, withCopy);
        assert(afterSave.display && withCopy.display);
        assert.equal(afterSave.display.mode, withCopy.display.mode);
        const persisted = JSON.parse(afterSave.display.bytes.toString('utf8')) as DisplayDraft;
        assert.deepEqual(persisted, storageDisplay(saved.display));
    }

    if (!j.external) {
        await j.until(screen => screen.includes(title) && !screen.includes(title + ' *'), 'Native stays open after saving and clears the dirty mark');
        await j.key('1', 'return to the native component list');
    }
    at = j.requests().length;
    await j.reopenSaved();
    const reopened = successful(j, 'read', at)[0]?.result as ReadResult;
    assert.deepEqual(reopened?.configuration, applied.configuration);
    assert.equal(reopened?.revision, applied.revision);
    assert.deepEqual(reopened?.draft, saved);
    await sample(j, saved, 'draft', 'reopened-saved-target', { since: at, arrow: 'solid' });
    at = j.requests().length;
    await j.key(quick + right.repeat(2) + down, 'select the same built-in scheme over the saved combination');
    const reapplied = await expanded(j, 'quota-cost', at);
    assert.deepEqual(reapplied, quota, 'Selecting a complete scheme again uses its factory appearance');
    await sample(j, reapplied, 'preset', 'reapply-factory-powerline', { since: at, arrow: 'ascii' });
    await j.key(back, 'leave the saved combination in place');
    await sample(j, saved, 'draft', 'reapply-cancel-keeps-saved-target', { arrow: 'solid' });
    assert.deepEqual(writes(), [1, 1, 0]);
    assert.deepEqual(files(j), afterSave);
    j.evidence('preset-workflow', { target, copied_scheme: copyName, opening_preset: 'daily-development', compact,
        preview_columns: { wide, ...(j.external && { common: commonWidth }), compact: compactWidth },
        carried_theme: 'light', carried_gradient: GRADIENT_PRESETS.petal, reset_gradient: GRADIENT_PRESETS.copper,
        saved_powerline: { glyph: saved.display.powerline_glyph, color_mode: saved.display.powerline.color_mode,
            row_background_gradient: saved.display.powerline.row_background_gradient },
        writes: { copy: 1, display: 1 } });
}
