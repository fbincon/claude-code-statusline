import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { watchDirectoryEntries } from '../src/directory-watch.js';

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
