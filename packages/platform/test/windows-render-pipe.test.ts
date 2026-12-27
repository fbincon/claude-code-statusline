import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeLoaded } from '../src/native.js';
import { PIPE_LIMIT, requestRender, serveRenders } from '../src/windows-render-pipe.js';

const windows = process.platform === 'win32' && process.arch === 'x64';
const identifier = () => randomBytes(32).toString('hex');

test('render transport rejects unsupported endpoints, sizes and timeouts without opening a pipe', async () => {
    const loaded = nativeLoaded(), key = identifier(), input = Buffer.from('input');
    for (const invalid of ['', '..', 'server/other', key + 'a', key.toUpperCase() + '/']) {
        assert.equal(requestRender(invalid, input, 150).state, 'unavailable');
        await serveRenders(invalid, 1000, async () => assert.fail('Invalid listener'));
    }
    for (const bytes of [Buffer.alloc(0), Buffer.alloc(PIPE_LIMIT + 1)])
        assert.equal(requestRender(key, bytes, 150).state, 'unavailable');
    for (const timeout of [-5, 0, NaN, 1001])
        assert.equal(requestRender(key, input, timeout).state, 'unavailable');
    if (!windows) assert.equal(requestRender(key, input, 100).state, 'unavailable');
    assert.equal(nativeLoaded(), loaded);
});

test('one local listener preserves message boundaries, drops cancelled results and closes after idle', { skip: !windows }, async () => {
    const key = identifier(), input = Buffer.from('中文 & spaces\0\n');
    assert.equal(requestRender(key, input, 500).state, 'missing');
    const module = new URL('../src/windows-render-pipe.js', import.meta.url);
    const source = [
        'import { serveRenders } from ' + JSON.stringify(module.href) + ';',
        'import { setTimeout as delay } from "node:timers/promises";',
        'await serveRenders(process.argv[1], 1800, async bytes => {',
        '  if (bytes.toString() === "slow") await delay(300);',
        '  if (bytes.toString() === "refuse") return null;',
        '  return bytes;',
        '});',
    ].join('\n');
    const child = spawn(process.execPath, ['--input-type=module', '-e', source, key], {
        stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 20_000,
    });
    const exited = once(child, 'close');
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => { output += bytes; });
    const exchange = async (bytes: Buffer) => {
        const until = performance.now() + 5000;
        do {
            const response = requestRender(key, bytes, 800);
            if (response.state === 'ok') {
                assert.deepEqual(response.output, bytes);
                return;
            }
            await delay(25);
        } while (child.exitCode === null && performance.now() < until);
        assert.fail('No verified render reply. ' + output);
    };
    try {
        await exchange(input);
        await serveRenders(key, 100, async () => assert.fail('A second listener took the same name'));
        await exchange(randomBytes(PIPE_LIMIT));
        await delay(50);
        assert.equal(requestRender(key, Buffer.from('slow'), 30).state, 'busy');
        assert.equal(requestRender(key, input, 30).state, 'busy');
        await exchange(Buffer.from('new'));
        await delay(50);
        assert.equal(requestRender(key, Buffer.from('refuse'), 500).state, 'unavailable');
        await exchange(input);
        assert.deepEqual(await exited, [0, null]);
        assert.equal(output, '');
        assert.equal(requestRender(key, input, 150).state, 'missing');
    } finally {
        if (child.exitCode === null) child.kill();
        await exited;
    }
});
