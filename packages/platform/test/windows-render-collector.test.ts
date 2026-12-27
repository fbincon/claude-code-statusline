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

test('failure before handoff may fall back, but a handed-off reservation is never launched twice',
    { timeout: 15_000 }, async () => {
        for (const kind of ['create', 'initialization', 'collection'] as const) {
            const fallback: string[][] = [];
            let retired = 0;
            const service = new RenderCollector(() => {
                if (kind === 'create') throw new Error('no worker');
                return worker(kind === 'initialization' ? 'throw new Error("unavailable")' :
                    'port.on("message", () => { throw new Error("failed collection"); }); port.postMessage("ready");');
            }, args => fallback.push(args), () => retired++);
            service.start(['reserved']);
            await service.close();
            assert.deepEqual(fallback, kind === 'collection' ? [] : [['reserved']]);
            assert.equal(retired, kind === 'collection' ? 1 : 0);
        }
    });
