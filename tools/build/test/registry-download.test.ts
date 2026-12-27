import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadDependency } from '../pack.js';

const url = 'https://registry.npmjs.org/fixture/-/fixture-1.0.0.tgz';
const failure = (code: string) => new TypeError('fetch failed', { cause: Object.assign(new Error('transport'), { code }) });

test('a lost registry connection restarts at byte zero with the original deadline and redirect policy', async () => {
    const signals: unknown[] = [];
    const output = await downloadDependency('fixture', url, async (target, options) => {
        assert.equal(target, url);
        assert.equal(options?.redirect, 'error');
        signals.push(options?.signal);
        if (signals.length === 1) throw failure('ECONNRESET');
        if (signals.length === 2) return new Response(new ReadableStream({
            start(controller) {
                controller.enqueue(Buffer.from('partial'));
                controller.error(failure('UND_ERR_SOCKET'));
            },
        }));
        return new Response('full');
    });
    assert.equal(output.toString(), 'full');
    assert.equal(signals.length, 3);
    assert(signals[0] instanceof AbortSignal);
    assert.equal(new Set(signals).size, 1);
});

test('certificate failures, redirects and HTTP refusals are final, and repeated resets are bounded', async () => {
    for (const [reason, expected] of [['CERT_HAS_EXPIRED', 1], ['redirect', 1], ['HTTP', 1], ['ECONNRESET', 3]] as const) {
        let calls = 0;
        await assert.rejects(downloadDependency('fixture', url, async () => {
            calls++;
            if (reason === 'HTTP') return new Response(null, { status: 403 });
            throw failure(reason);
        }), reason === 'HTTP' ? /HTTP 403/u : /fetch failed/u);
        assert.equal(calls, expected);
    }
});
