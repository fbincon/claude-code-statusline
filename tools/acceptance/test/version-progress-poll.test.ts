import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, renameSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { progressWaiter } from '../version-management/progress-poll.js';

function manualClock() {
    let time = 0;
    let tick: (() => void) | undefined;
    return {
        now: () => time,
        async sleep(ms: number) { time += ms; tick?.(); },
        onTick(callback: () => void) { tick = callback; },
    };
}

test('missing metadata still prompts a first real read and bounded fallback reads', async () => {
    const clock = manualClock(), wait = progressWaiter(() => { throw new Error('fixture path unavailable'); }, 8000, clock);
    await wait();
    assert.equal(clock.now(), 250);
    await wait();
    assert.equal(clock.now(), 5250);
    await wait();
    assert.equal(clock.now(), 8000);
    await wait();
    assert.equal(clock.now(), 8000);
});

test('an atomic replacement prompts another query before the fallback interval', async t => {
    const folder = mkdtempSync(join(tmpdir(), 'statusline-progress-poll-'));
    t.after(() => { removeTree(folder); assert(!existsSync(folder)); });
    const record = join(folder, 'execution.json');
    const oldTime = new Date(0);
    writeFileSync(record, 'first'); utimesSync(record, oldTime, oldTime);
    const clock = manualClock(), wait = progressWaiter(() => record, 20_000, clock);
    await wait();
    clock.onTick(() => {
        if (clock.now() !== 750) return;
        const stage = join(folder, 'staging');
        writeFileSync(stage, 'later'); utimesSync(stage, oldTime, oldTime);
        renameSync(stage, record);
    });
    await wait();
    assert.equal(clock.now(), 750);
    await wait();
    assert.equal(clock.now(), 5750);
});

test('a terminal result with a live executor is queried promptly even without a new publication', async t => {
    const folder = mkdtempSync(join(tmpdir(), 'statusline-progress-exit-'));
    t.after(() => { removeTree(folder); assert(!existsSync(folder)); });
    const record = join(folder, 'execution.json');
    writeFileSync(record, 'final stage');
    const clock = manualClock(), wait = progressWaiter(() => record, 8000, clock);
    await wait();
    await wait(true);
    assert.equal(clock.now(), 500);
    await wait(true);
    assert.equal(clock.now(), 750);
});
