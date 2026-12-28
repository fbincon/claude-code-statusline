import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { watchDirectoryEntries, watchNestedDirectoryEntries } from '../src/directory-watch.js';
import { removeTree } from '../src/remove-tree.js';

test('directory hints include named replacements and ignore unrelated or late events', t => {
    let closes = 0, hints = 0;
    const events = new EventEmitter();
    const watcher = Object.assign(events, { close() { closes++; events.emit('close'); } });
    t.mock.method(fs, 'watch', (path: fs.PathLike, options: fs.WatchOptions, listener: fs.WatchListener<string>) => {
        assert.equal(path, 'config');
        assert.deepEqual(options, { persistent: false });
        return watcher.on('change', listener);
    });
    syncBuiltinESMExports();
    try {
        const stop = watchDirectoryEntries('config', ['registry.json'], () => { hints++; });
        watcher.emit('change', 'rename', 'registry.json.tmp');
        watcher.emit('change', 'change', 'diagnostic.jsonl');
        watcher.emit('change', 'rename', null);
        assert.equal(hints, 0);
        watcher.emit('change', 'rename', 'registry.json');
        watcher.emit('change', 'change', 'registry.json');
        assert.equal(hints, 2);

        watcher.emit('error', new Error('watch interrupted'));
        stop();
        watcher.emit('change', 'rename', 'registry.json');
        assert.equal(closes, 1);
        assert.equal(hints, 2);
    } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
    }
});

test('an unavailable directory watch can be disposed without interrupting polling', t => {
    t.mock.method(fs, 'watch', () => { throw new Error('watch unavailable'); });
    syncBuiltinESMExports();
    try {
        watchDirectoryEntries('missing', ['registry.json'], () => assert.fail('hint from unavailable watch'))();
    } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
    }
});

test('configuration watches follow a newly created layout directory and a replaced file', t => {
    const root = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'statusline watch ')));
    t.after(() => { removeTree(root); assert.equal(fs.existsSync(root), false); });
    const product = join(root, 'claude-statusline'), config = join(product, 'config');
    const events = new Map<string, EventEmitter>();
    t.mock.method(fs, 'watch', (path: fs.PathLike, _options: fs.WatchOptions, listener: fs.WatchListener<string>) => {
        assert.equal(typeof path, 'string');
        const directory = path as string;
        if (!fs.existsSync(directory)) throw new Error('missing directory');
        const watcher = Object.assign(new EventEmitter(), { close() { events.delete(directory); } });
        watcher.on('change', listener);
        events.set(directory, watcher);
        return watcher;
    });
    syncBuiltinESMExports();
    try {
        let hints = 0;
        const stop = watchNestedDirectoryEntries(root, new Map([[root, ['settings.json']], [product, ['layout.json']], [config, ['sources.json']]]),
            () => { hints++; });
        assert.deepEqual([...events.keys()], [root]);
        fs.mkdirSync(config, { recursive: true });
        events.get(root)?.emit('change', 'rename', 'claude-statusline');
        assert.deepEqual([...events.keys()], [root, product, config]);
        events.get(product)?.emit('change', 'rename', 'layout.json');
        events.get(config)?.emit('change', 'rename', 'sources.json');
        events.get(config)?.emit('change', 'rename', 'sources.json.tmp');
        assert.equal(hints, 3);
        stop();
        assert.equal(events.size, 0);
    } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
    }
});
