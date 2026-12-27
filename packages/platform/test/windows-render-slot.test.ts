import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { RENDER_IDLE_MS } from '@fbincon/statusline-core/runtime/render-refresh';
import { launchInRenderSlot, renderSlot } from '../src/windows-render-slot.js';
import { isolatedRenderThread } from '../src/windows-render-thread.js';
import { removeTree } from '../src/remove-tree.js';

const windows = process.platform === 'win32' && process.arch === 'x64';
const key = () => randomBytes(32).toString('hex');

test('activation addresses are fixed and admission failure releases the empty directory', { skip: !windows }, t => {
    const id = key(), slots: string[] = [];
    t.mock.method(Date, 'now', () => 1000);
    assert.throws(() => renderSlot('../other', '0'));
    assert.throws(() => renderSlot(id, '..'));
    assert.throws(() => launchInRenderSlot(id, 5000, () => { throw new Error('launch failed'); }), /launch failed/u);
    assert(!existsSync(renderSlot(id, '0')));
    try {
        for (let i = 0; i < 3; i++) launchInRenderSlot(id, 5000, slot => slots.push(slot));
        assert.deepEqual(slots, ['0']);
        assert.deepEqual(readdirSync(renderSlot(id, '0')), []);
    } finally {
        if (slots.length) removeTree(renderSlot(id, '0'));
    }
});

for (const [kind, code] of [
    ['initialization failure', 'throw new Error("worker stopped")'],
    ['a stalled renderer', 'setInterval(() => {}, 60000)'],
] as const) {
    test('render thread owner drains and removes the private copy after ' + kind, { skip: !windows, timeout: 25_000 }, async () => {
        const id = key();
        let stamp = '';
        launchInRenderSlot(id, 5000, value => { stamp = value; });
        assert(stamp);
        const folder = renderSlot(id, stamp), entry = new URL('data:text/javascript,' + encodeURIComponent(code));
        assert(existsSync(folder));
        const start = performance.now();
        await isolatedRenderThread(entry, id, stamp, () => assert.fail('No collection requested'));
        if (kind === 'a stalled renderer') assert(performance.now() - start >= RENDER_IDLE_MS);
        assert(!existsSync(folder));
    });
}
