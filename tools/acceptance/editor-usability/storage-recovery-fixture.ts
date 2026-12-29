import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { PROTOCOL_VERSION, type Operation, type ResultFor } from '@fbincon/statusline-core/contracts/ui';
import { rolePath } from '@fbincon/statusline-cli/config/layout';
import { atomicWrite, privateDirectory } from '@fbincon/statusline-platform/files';
import { sha256 } from '../../build/files.js';
import { snapshot } from './terminal.js';

type InstalledCommand = (argv: string[], input?: string) => string;

function storageControl(config: string, command: InstalledCommand) {
    return <O extends Operation>(operation: O, payload: Record<string, unknown>): ResultFor<O> => {
        const response = JSON.parse(command(['ui', '--config-dir', config], JSON.stringify({
            protocol_version: PROTOCOL_VERSION, operation, payload,
        })));
        assert.equal(response.protocol_version, PROTOCOL_VERSION);
        assert(Object.hasOwn(response, 'result'), operation + ' did not return a result');
        return response.result as ResultFor<O>;
    };
}

function backupNames(root: string): string[] {
    try { return readdirSync(root).sort(); }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw error;
    }
}

export function storageRecoveryFixture(config: string, command: InstalledCommand) {
    const control = storageControl(config, command);
    const setTheme = (theme: string) => command(['config', '--config-dir', config, 'set', 'theme', theme]);
    const displayPath = rolePath(config, 'display');
    const backups = rolePath(config, 'backups');
    const cacheKey = sha256('installed acceptance Git display sample');
    const cachePath = rolePath(config, 'git-cache', 'display-' + cacheKey + '.json');
    const foreignCachePath = rolePath(config, 'git-cache', 'Unrecognized 用户文件 &.txt');
    const otherFile = join(config, 'Unrelated 用户文件 &.txt');
    const sampleDirectory = dirname(cachePath);

    setTheme('light');
    const original = snapshot(displayPath);
    assert(original, 'The installed CLI must save the baseline display');
    const priorNames = new Set(backupNames(backups));
    setTheme('dark');
    const [name, ...extra] = backupNames(backups).filter(entry => !priorNames.has(entry));
    assert(name && extra.length === 0, 'Changing the theme must create exactly one ordinary backup');
    const backupPath = join(backups, name);
    const beforeName = FILE_RULES.display.path + '.before';
    assert.deepEqual(snapshot(join(backupPath, beforeName))?.bytes, original.bytes, 'The real backup must contain the baseline bytes');

    const start = snapshot(displayPath);
    assert(start, 'The changed display must exist');
    assert.notDeepEqual(start.bytes, original.bytes);

    // The fixture gives the real cleanup operation a settled, format-valid
    // cache entry without starting a rendering worker during the PTY journey.
    privateDirectory(sampleDirectory);
    const checked = Date.now();
    const writeCache = (generation: number) => atomicWrite(cachePath, JSON.stringify({ version: 1, key: cacheKey,
        sample: { checked: checked + generation, status: { kind: 'branch', branch: 'main' }, diff: null }, pending: null }) + '\n');
    writeCache(0);
    atomicWrite(foreignCachePath, 'Cache directory user note.\n');
    atomicWrite(otherFile, 'Unrelated data survives recovery and cleanup.\n');
    const untouched = ['settings', 'profiles', 'sources', 'ui-language', 'shortcuts', 'binding', 'config-lock'] as const;
    const paths = untouched.map(role => rolePath(config, role));
    const independentFiles = () => [...paths, otherFile, foreignCachePath].map(snapshot);
    const independentBefore = independentFiles();
    const unchangedFiles = () => assert.deepEqual(independentFiles(), independentBefore);

    const inventory = (offset = 0, prefix: string | null = null) => control('storage_inventory', { prefix, offset });
    const locate = (path: string, prefix: string | null = null) => {
        for (let offset = 0; ;) {
            const page = inventory(offset, prefix);
            assert.equal(page.offset, offset);
            const row = page.rows.find(item => item.path === path);
            if (row) {
                assert.equal(row.name, basename(path));
                return { row, offset };
            }
            assert(page.rows.length && offset + page.rows.length < page.total, 'Missing storage row for ' + path);
            offset += page.rows.length;
        }
    };
    const backup = locate(backupPath).row, cache = locate(cachePath).row, foreign = locate(foreignCachePath).row;
    assert.equal(backup.kind, 'backup');
    assert.equal(backup.restorable, true);
    assert.equal(cache.kind, 'cache');
    assert.equal(cache.removable, true);
    assert.equal(cache.bytes, statSync(cachePath).size);
    assert.equal(foreign.kind, 'unknown');
    assert.equal(foreign.removable, false);
    assert(foreign.reasons.includes('unrecognized'));

    const restoreReview = () => {
        const review = control('backup_review', { id: backup.id });
        assert.equal(review.id, backup.id);
        assert.deepEqual(review.files.map(({ role, path, state, action }) => ({ role, path, state, action })), [
            { role: 'display', path: displayPath, state: 'before', action: 'replace' },
            { role: 'settings', path: rolePath(config, 'settings'), state: 'before', action: 'unchanged' },
        ]);
        // The installed renderer is part of restore verification, even when
        // the selected backup changes only display preferences.
        const settings = review.files[1]!;
        assert.deepEqual(settings.fields, []);
        assert.equal(settings.current, sha256(snapshot(settings.path)!.bytes));
        assert.equal(settings.proposed, settings.current);
        return review;
    };
    const state = () => ({ display: snapshot(displayPath), cache: snapshot(cachePath), independent: independentFiles(),
        backups: backupNames(backups), originalBackup: [snapshot(join(backupPath, beforeName)), snapshot(join(backupPath, 'metadata.json'))] });

    return { setTheme, beforeName, original, backup, cache, foreign, locate, restoreReview, state, unchangedFiles, writeCache };
}

export type StorageRecoveryFixture = ReturnType<typeof storageRecoveryFixture>;
