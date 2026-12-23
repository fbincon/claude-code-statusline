import test from 'node:test';
import assert from 'node:assert/strict';
import { clipSpans, clusterSpans } from '../src/terminal/spans.js';
import { displayWidth } from '../src/unicode/index.js';

const span = (text: string, style: string) => ({ text, style });

test('clipping whole clusters keeps the base style across spans and empty runs', () => {
    const spans = [
        span('', 'empty'),
        span('A\u0600', 'prefix'),
        span('', 'empty'),
        span('中👩', 'body'),
        span('🏽‍💻', 'continuation'),
        span('e\u0301', 'body'),
    ];
    assert.deepEqual(clusterSpans(spans), [
        span('A', 'prefix'), span('\u0600中', 'prefix'), span('👩🏽‍💻', 'body'), span('e\u0301', 'body'),
    ]);
    assert.deepEqual(clipSpans(spans, 7), [span('A\u0600中', 'prefix'), span('👩🏽‍💻e\u0301', 'body')]);
    assert.deepEqual(clipSpans(spans, 6), [span('A\u0600中…', 'prefix')]);
    assert.deepEqual(clipSpans(spans, 3), [span('A…', 'prefix')]);
    assert.deepEqual(clipSpans(spans, 0), []);
    const leadingMark = [span('\u0301', 'accent'), span('', 'empty'), span('\u0e33中', 'body')];
    assert.deepEqual(clusterSpans(leadingMark), [span('\u0301\u0e33', 'body'), span('中', 'body')]);
    assert.deepEqual(clipSpans(leadingMark, 2), [span('\u0301\u0e33…', 'body')]);
    assert.deepEqual(clipSpans(leadingMark, 1), [span('…', 'body')]);
    assert.deepEqual(clusterSpans([span('\u0301', 'first'), span('\u0302A', 'second')]), [
        span('\u0301\u0302', 'first'), span('A', 'second'),
    ]);
});

test('clipping sanitizes styles independently and returns fresh runs', () => {
    const spans = [span('A\x1b\ud83d', 'body'), span('\udc69\x9bB', 'body')];
    spans.forEach(part => Object.freeze(part));
    Object.freeze(spans);
    const visible = clipSpans(spans, 6);
    assert.equal(displayWidth(visible.map(part => part.text).join('')), 6);
    assert.deepEqual(visible, [span('A    B', 'body')]);
    visible[0]!.text = 'overwritten';
    assert.deepEqual(clipSpans(spans, 6), [span('A    B', 'body')]);
    assert.deepEqual(clipSpans(spans, 5), [span('A   …', 'body')]);
    assert.deepEqual(clipSpans([span('文e\u0301\n尾', 'body')], 5), [span('文e\u0301 …', 'body')]);
});
