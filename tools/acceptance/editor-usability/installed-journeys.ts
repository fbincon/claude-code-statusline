import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES } from '@fbincon/statusline-core/i18n/registry';
import type { Language } from '@fbincon/statusline-core/i18n/messages';
import { decodeRecord } from '@fbincon/statusline-core/json';
import { sha256 } from '../../build/files.js';

const COLLECTOR_CHECKPOINTS = new Set(['host-ready', 'journey-ready', 'journey-finished', 'host-pane-closed', 'host-exited']);
const IDENTIFIER = /^[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*$/u;
const HOST_VERSION = /^\d+\.\d+\.\d+$/u;

export interface Journey {
    name: string;
    action: string;
    external: boolean;
    language: Language;
    nativeEntry: string;
    evidence: string;
    checkpoints: string[];
}

interface JourneyRegistry {
    hostMinimum: string;
    platforms: Map<string, Map<string, Journey[]>>;
}

export interface JourneyCheckpoint {
    id: string;
    elapsed_ms: number;
}

const object = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === 'string' && IDENTIFIER.test(value);

function identifiers(value: unknown, empty = false): string[] {
    assert(Array.isArray(value) && (empty || value.length) && value.every(identifier) &&
        new Set(value).size === value.length, 'Invalid or repeated installed journey identifiers');
    return value;
}

export function parseInstalledJourneys(value: unknown): JourneyRegistry {
    assert(object(value) && value.schema_version === 1 && value.kind === 'installed-journeys', 'Unsupported installed journey schema');
    const { suites, defaults, host_minimum: hostMinimum } = value;
    assert(typeof hostMinimum === 'string' && HOST_VERSION.test(hostMinimum), 'Invalid installed journey host minimum');
    assert(object(suites) && Object.keys(suites).length && object(defaults), 'Expected installed journey suites and defaults');
    const platforms = new Map<string, Map<string, Journey[]>>();
    for (const [suite, row] of Object.entries(suites)) {
        assert(identifier(suite) && object(row), 'Invalid installed journey suite');
        const actions = identifiers(row.actions), editors = identifiers(row.editors), languages = identifiers(row.languages);
        assert(editors.every(editor => editor === 'native' || editor === 'external'), 'Unknown installed journey editor');
        const activeLanguage = (language: string): language is Language => (LANGUAGES as readonly string[]).includes(language);
        assert(languages.every(activeLanguage), 'Unknown installed journey language');
        const { native_entry: nativeEntry, evidence } = row;
        assert(typeof nativeEntry === 'string' && /^\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(nativeEntry) &&
            identifier(evidence), 'Invalid installed journey entry or evidence kind');
        assert(nativeEntry !== '/statusline-task' || evidence === 'task-details', 'Native task journeys require task-details evidence');
        const checkpoints = identifiers(row.checkpoints, true);
        assert(checkpoints.every(id => !COLLECTOR_CHECKPOINTS.has(id)), 'Installed journey checkpoint belongs to the collector');
        const cases = editors.flatMap(editor => languages.flatMap(language => actions.map(action => ({
            name: editor + '-' + language + '-' + action, action, external: editor === 'external', language, nativeEntry, evidence, checkpoints,
        }))));
        const names = new Set(cases.map(row => row.name));
        assert.equal(names.size, cases.length, 'Installed journey selectors collide in the suite');
        assert(object(row.platforms) && Object.keys(row.platforms).length, 'Expected at least one installed journey platform');
        for (const [platform, scope] of Object.entries(row.platforms)) {
            assert(identifier(platform), 'Invalid installed journey platform');
            const chosen = scope === 'all' ? names : new Set(identifiers(scope));
            assert([...chosen].every(name => names.has(name)), 'Unknown installed journey case on ' + platform);
            const selected = cases.filter(row => chosen.has(row.name));
            assert(!platform.startsWith('win32-') || new Set(selected.map(row => row.name.toLowerCase())).size === selected.length,
                'Installed journey cases collide on Windows');
            const table = platforms.get(platform) ?? new Map<string, Journey[]>();
            table.set(suite, selected);
            platforms.set(platform, table);
        }
    }
    for (const [platform, scope] of Object.entries(defaults)) {
        assert(identifier(platform) && Array.isArray(scope), 'Invalid installed journey defaults');
        const seen = new Set<string>();
        for (const row of scope) {
            assert(object(row) && identifier(row.suite) && identifier(row.case), 'Invalid default installed journey');
            const key = row.suite + '/' + row.case;
            assert(!seen.has(key) && platforms.get(platform)?.get(row.suite)?.some(journey => journey.name === row.case),
                'Unavailable or repeated default installed journey ' + key + ' on ' + platform);
            seen.add(key);
        }
    }
    return { hostMinimum, platforms };
}

export function readInstalledJourneys(root: string): JourneyRegistry & { sha256: string } {
    const capabilityPath = join(root, 'tools/testing/scheduler-capabilities.json');
    const capabilities = decodeRecord(readFileSync(capabilityPath, 'utf8'));
    const relative = object(capabilities) ? capabilities.journeys : null;
    assert(typeof relative === 'string' && relative.endsWith('.json') && !/[\\:\x00-\x1f\x7f]/u.test(relative) &&
        relative.split('/').every(part => part && part !== '.' && part !== '..' && part !== '.git'),
    'Expected a declared repository-relative installed journey manifest');
    const path = join(root, relative);
    assert.equal(realpathSync(path), path, 'Installed journey declaration is redirected');
    const bytes = readFileSync(path);
    return { ...parseInstalledJourneys(decodeRecord(bytes.toString('utf8'))), sha256: sha256(bytes) };
}

export function selectInstalledJourneys(registry: JourneyRegistry, platform: string, suite: string, name?: string): Journey[] {
    const cases = (registry.platforms.get(platform)?.get(suite) ?? []).filter(row => name === undefined || row.name === name);
    assert(cases.length, 'Installed journey ' + suite + '/' + (name ?? '*') + ' is unavailable on ' + platform);
    return cases;
}

export function supportsJourneyHost(version: number[], minimum: string): boolean {
    const expected = minimum.split('.').map(Number);
    for (const [index, actual] of version.entries()) {
        if (actual !== expected[index]) return actual > expected[index]!;
    }
    return true;
}

export function verifyJourneyCheckpoints(events: JourneyCheckpoint[], journey: Journey, windows: boolean): void {
    const required = [
        ...(journey.external ? [] : ['host-ready']), 'journey-ready', ...journey.checkpoints, 'journey-finished',
        ...(windows ? ['host-pane-closed', 'host-exited'] : []),
    ];
    const requiredIds = new Set(required);
    const observed = new Set<string>();
    let previous = 0;
    for (const event of events) {
        assert(identifier(event.id) && !observed.has(event.id) &&
            Number.isSafeInteger(event.elapsed_ms) && event.elapsed_ms >= previous,
        'Invalid, repeated or out-of-order installed journey checkpoint');
        previous = event.elapsed_ms;
        observed.add(event.id);
    }
    assert.deepEqual([...observed].filter(id => requiredIds.has(id)), required, 'Installed journey omitted or reordered a required checkpoint');
    if (windows) assert.equal(events.at(-1)?.id, 'host-exited', 'Installed journey must finish at the host-exited checkpoint');
}
