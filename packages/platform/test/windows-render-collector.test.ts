import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import test from 'node:test';
import { RenderCollector } from '../src/windows-render-collector.js';

function worker(body: string) {
    const code = "import { parentPort as port } from 'node:worker_threads';\n" + body;
    return new Worker(new URL('data:text/javascript,' + encodeURIComponent(code)));
}

test('a render owner reuses one collector, hands off overlapping reservations separately and drains before exit',
    { timeout: 15_000 }, async () => {
        let child: Worker | undefined, count = 0;
        const fallback: string[][] = [], ran: string[][] = [];
        const service = new RenderCollector(() => {
            count++;
            child = worker(`
                port.on('message', args => {
                    if (!args) return port.close();
                    port.postMessage(args);
                    port.postMessage('done');
                });
                port.postMessage('ready');
            `);
            child.on('message', value => { if (Array.isArray(value)) ran.push(value); });
            return child;
        }, args => fallback.push(args), () => assert.fail('Healthy isolate retired'));
        service.start(['first']);
        service.start(['other']);
        assert.deepEqual(fallback, [['other']]);
        while ((await once(child!, 'message'))[0] !== 'done') { /* Wait for the first collection to release its lock. */ }
        service.start(['again']);
        await service.close();
        assert.equal(count, 1);
        assert.deepEqual(ran, [['first'], ['again']]);
        assert.equal(child!.threadId, -1);
    });

test('an idle Git thread releases its resources even when the renderer stays alive', { timeout: 15_000 }, async () => {
    const workers: Worker[] = [], fallback: string[][] = [];
    const service = new RenderCollector(() => {
        const thread = worker(`
            port.on('message', args => args ? port.postMessage('done') : port.close());
            port.postMessage('ready');
        `);
        workers.push(thread);
        return thread;
    }, args => fallback.push(args), () => assert.fail('Idle shutdown cannot retire the renderer'), 50);
    service.start(['first']);
    await once(workers[0]!, 'exit');
    service.start(['second']);
    await once(workers[1]!, 'message');
    await service.close();
    assert.deepEqual(fallback, []);
    assert.equal(workers.length, 2);
    assert(workers.every(thread => thread.threadId === -1));
});

test('failure before handoff may fall back, but a handed-off reservation is never launched twice',
    { timeout: 15_000 }, async () => {
        for (const kind of ['create', 'initialization', 'collection'] as const) {
            const fallback: string[][] = [];
            let retired = 0;
            let child: Worker | undefined;
            const service = new RenderCollector(() => {
                if (kind === 'create') throw new Error('no worker');
                return child = worker(kind === 'initialization' ? 'throw new Error("unavailable")' :
                    'port.on("message", () => { throw new Error("failed collection"); }); port.postMessage("ready");');
            }, args => fallback.push(args), () => retired++);
            service.start(['reserved']);
            if (child) await new Promise<void>(resolve => child!.once('exit', () => resolve()));
            await service.close();
            assert.deepEqual(fallback, kind === 'collection' ? [] : [['reserved']]);
            assert.equal(retired, kind === 'collection' ? 1 : 0);
        }
    });

test('closing or expiring during startup never launches an abandoned reservation', { timeout: 15_000 }, async () => {
    for (const immediate of [true, false]) {
        const fallback: string[][] = [];
        const thread = worker('setInterval(() => {}, 1000);');
        const service = new RenderCollector(() => thread, args => fallback.push(args),
            () => assert.fail('An unclaimed request holds no job lock'), 50, 100);
        service.start(['reserved']);
        if (!immediate) await once(thread, 'exit');
        await service.close();
        assert.equal(thread.threadId, -1);
        assert.deepEqual(fallback, []);
    }
});
