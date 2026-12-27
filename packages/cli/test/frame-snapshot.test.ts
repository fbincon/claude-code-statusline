import test, { type TestContext } from 'node:test';
import { RUNTIME_FILENAME } from '@fbincon/statusline-core/config/backend-preferences';
import { numeric } from '@fbincon/statusline-core/runtime/values';
import { renderEnvironment } from '../src/rendering/environment.js';
import { LiveStore } from '../src/runtime/live/store.js';
import { config } from './render-support.js';
import { setup, observation, assert, fs, join, plain } from './runtime-support.js';

const input = { session_id: 's', prompt_id: 'p' };
const display = config(['task-active-timer', 'permission-mode', 'run-state']);

function running(t: TestContext) {
    const f = setup(t);
    f.preferences(true, true);
    f.event('UserPromptSubmit', 1);
    for (const row of [
        observation(),
        observation('prompt', 1, 1000, { prompt: 'p' }),
        observation('turn_start', 2, 2000, { prompt: 'p', turn_id: 'turn' }),
        observation('permission', 3, 2000),
    ]) {
        f.clock(BigInt(Number(row.observed_at_ms) * 1e6));
        f.store.observe([row], { timing: true });
    }
    f.clock(4000000000n);
    return f;
}

for (const first of ['active clock', 'live metrics'] as const)
    test(`the ${first} shares one preferences and live snapshot read with the other render item`, async t => {
        const f = running(t), load = t.mock.method(LiveStore.prototype, 'load');
        const render = () => renderEnvironment(display, input, { runtime: f.context });
        const env = await render();
        const active = () => assert.equal(numeric(env.activePoint(input).value), 2);
        const metrics = () => assert.equal(plain(env.live(input, f.context.nowMs()))['permission-mode'].value, 'plan');
        if (first === 'active clock') active();
        else metrics();

        // A writer may change both files between the two consumers.
        f.preferences(false);
        fs.writeFileSync(f.store.path('s'), '{}');
        if (first === 'active clock') metrics();
        else active();
        assert.deepEqual(load.mock.calls.map(call => call.arguments), [['s']]);
        assert.equal(fs.readFileSync(f.store.path('s'), 'utf8'), '{}');

        const next = await render();
        assert.equal(next.activePoint(input).reason, 'native_timing_disabled');
        assert.equal(plain(next.live(input, f.context.nowMs()))['permission-mode'].reason, 'runtime_disabled');
        assert.equal(load.mock.callCount(), 1);
    });

test('live snapshots stay scoped to the session and preserve absent evidence', async t => {
    const f = running(t), other = { session_id: 'other', prompt_id: 'p' };
    const load = t.mock.method(LiveStore.prototype, 'load');
    const render = () => renderEnvironment(display, input, { runtime: f.context });
    const env = await render();
    assert.equal(numeric(env.activePoint(input).value), 2);
    assert.equal(plain(env.live(other, 4000))['permission-mode'].reason, 'not_observed');
    assert.deepEqual(load.mock.calls.map(call => call.arguments), [['s'], ['other']]);
    assert.equal(env.activePoint(other).reason, 'not_observed');
    assert.equal(plain(env.live(input, 4000))['permission-mode'].value, 'plan');
    assert.equal(load.mock.callCount(), 2);
});

test('live metrics read task history after a clock has loaded the live snapshot', async t => {
    const f = running(t), load = t.mock.method(LiveStore.prototype, 'load');
    const env = await renderEnvironment(display, input, { runtime: f.context });
    assert.equal(numeric(env.activePoint(input).value), 2);
    f.tasks.confirm('s', 'p', 4000000000n, 'transcript_stop');
    const metrics = plain(env.live(input, 4000));
    assert.equal(metrics['run-state'].value, 'completed');
    assert.equal(metrics['run-state'].source, 'task_store');
    assert.equal(load.mock.callCount(), 1);
});

test('an unreadable preferences frame stays unavailable and a new frame retries', async t => {
    const f = running(t), load = t.mock.method(LiveStore.prototype, 'load');
    const file = join(f.root, RUNTIME_FILENAME);
    const invalid = '{"schema_version":2}';
    fs.writeFileSync(file, invalid);
    const render = () => renderEnvironment(display, input, { runtime: f.context });
    const env = await render();
    assert.equal(env.activePoint(input).reason, 'source_unavailable');
    assert.equal(fs.readFileSync(file, 'utf8'), invalid);
    f.preferences(true, true);
    assert.equal(plain(env.live(input, 4000))['permission-mode'].reason, 'source_unavailable');
    assert.equal(load.mock.callCount(), 0);

    const next = await render();
    assert.equal(plain(next.live(input, 4000))['permission-mode'].value, 'plan');
    assert.equal(numeric(next.activePoint(input).value), 2);
    assert.equal(load.mock.callCount(), 1);
});
