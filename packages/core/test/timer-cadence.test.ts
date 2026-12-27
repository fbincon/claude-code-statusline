import assert from 'node:assert/strict';
import test from 'node:test';
import { TimerCadence } from '../src/rendering/timer-cadence.js';
import { newRecord } from '../src/runtime/tasks/model.js';
import { StatusTimer, taskElapsed } from '../src/timing/timer.js';

function at(ms: number) {
    const ns = BigInt(ms) * 1_000_000n;
    return { wall_ns: ns, boot_ns: ns, boot_id: 'boot' };
}

test('one-second presentation handles a late callback without advancing either clock early', () => {
    const cadence = new TimerCadence(), turn = newRecord('task', at(0));
    turn.active_clock = StatusTimer.start(at(1000)).toDict();
    const saved = structuredClone(turn);
    const shown = [2980, 4030, 4990, 6000, 7040, 7980, 11200].map(ms => {
        cadence.begin();
        const total = cadence.display('total', turn, at(ms)) ?? Math.floor(ms / 1000);
        const active = cadence.display('active', turn, at(ms)) ?? Math.floor(ms / 1000) - 1;
        assert(total * 1000 <= ms && (active + 1) * 1000 <= ms);
        assert.equal(taskElapsed(turn, at(ms)), BigInt(ms) * 1_000_000n);
        cadence.delivered();
        return [total, active];
    });
    assert.deepEqual(shown, [[2, 1], [3, 2], [4, 3], [5, 4], [6, 5], [7, 6], [11, 10]]);
    assert.deepEqual(turn, saved);
});

test('tool and stream jitter can cross a second boundary without hiding longer gaps', () => {
    const turn = newRecord('task', at(0));
    turn.active_clock = StatusTimer.start(at(1000)).toDict();
    for (const kind of ['total', 'active'] as const) {
        for (const [before, after] of [[2980, 4149], [2980, 4204], [2999, 4249]] as const) {
            const cadence = new TimerCadence();
            cadence.begin();
            cadence.display(kind, turn, at(before));
            cadence.delivered();
            cadence.begin();
            assert.equal(cadence.display(kind, turn, at(after)), kind === 'total' ? 3 : 2);
            cadence.delivered();
            cadence.begin();
            assert.equal(cadence.display(kind, turn, at(4990)), undefined);
            cadence.delivered();
            cadence.begin();
            assert.equal(cadence.display(kind, turn, at(6241)), undefined);
        }
    }
});

test('presentation never bridges a real gap, an undelivered frame, a different clock or a task transition', () => {
    const turn = newRecord('task', at(0)), timer = StatusTimer.start(at(0));
    turn.active_clock = timer.toDict();
    const start = () => {
        const cadence = new TimerCadence();
        cadence.begin();
        for (const kind of ['total', 'active'] as const) cadence.display(kind, turn, at(2980));
        cadence.delivered();
        cadence.begin();
        return cadence;
    };
    for (const kind of ['total', 'active'] as const) {
        for (const record of [{ ...turn, status: 'completed' }, { ...turn, phase: 'stop_pending' },
            { ...turn, phase: 'resuming_main' }, { ...turn, prompt_id: 'another' }])
            assert.equal(start().display(kind, record, at(4030)), undefined);
        assert.equal(start().display(kind, turn, at(4300)), undefined);
        assert.equal(start().display(kind, turn, { ...at(4030), boot_id: 'reboot' }), undefined);
        const cancelled = start();
        assert.equal(cancelled.display(kind, turn, at(4030)), 3);
        cancelled.begin();
        assert.equal(cancelled.display(kind, turn, at(5010)), undefined);
    }
    for (const clock of [timer.pause('user', at(4000)), timer.finish(at(4000)),
        timer.pause('user', at(3500)).resume('user', at(3510))])
        assert.equal(start().display('active', { ...turn, active_clock: clock.toDict() }, at(4030)), undefined);
});
