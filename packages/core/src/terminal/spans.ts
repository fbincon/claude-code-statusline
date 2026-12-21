/** Partition complete rows before styling or clipping, including span boundaries. */
import { graphemes, clip, clusterWidth, cellWidth } from '../unicode/index.js';

type Span = { text: string };
const clean = (text: string) => text.replace(/[\p{Cc}\p{Cs}]/gu, ' ');

function joinedSpans(spans: readonly Span[]): { text: string; ends: number[] } {
    let text = '';
    const ends: number[] = [];
    for (const span of spans) {
        text += clean(span.text);
        ends.push(text.length);
    }
    return { text, ends };
}

function styleIndex(ends: readonly number[], index: number, offset: number, cluster: string): number {
    while (offset >= ends[index]!) index++;
    if (offset + cluster.length <= ends[index]!) return index;
    // Across styles, keep the first visible code point's style. A cluster of
    // zero-width characters keeps the style at the start of the cluster.
    let base = offset;
    for (const character of cluster) {
        if (cellWidth(character) > 0) {
            while (base >= ends[index]!) index++;
            break;
        }
        base += character.length;
    }
    return index;
}

export function clusterSpans<T extends Span>(spans: readonly T[]): T[] {
    const { text, ends } = joinedSpans(spans);
    const result: T[] = [];
    let offset = 0, index = 0;
    for (const cluster of graphemes(text)) {
        index = styleIndex(ends, index, offset, cluster);
        result.push({ ...spans[index]!, text: cluster });
        offset += cluster.length;
    }
    return result;
}

function append<T extends Span>(result: T[], source: T, text: string): void {
    const span = { ...source, text }, previous = result.at(-1);
    const keys = Object.keys(span) as (keyof T)[];
    if (previous && Object.keys(previous).length === keys.length && keys.every(key => key === 'text' || previous[key] === span[key]))
        previous.text += text;
    else
        result.push(span);
}

export function clipSpans<T extends Span>(spans: readonly T[], width: number): T[] {
    width = Math.max(0, width);
    if (!width || !spans.length) return [];
    if (spans.length === 1 && Number.isInteger(width)) {
        const span = spans[0]!, visible = clip(clean(span.text), width);
        return visible ? [{ ...span, text: visible }] : [];
    }
    const { text, ends } = joinedSpans(spans);
    const clusters = graphemes(text);
    if (!clusters.length) return [];
    // Remember where an ellipsis would fit while checking the full budget.
    // Only size and style the clusters required to determine the visible row.
    let count = clusters.length, withEllipsis = 0;
    let used = 0;
    for (let i = 0; i < clusters.length; i++) {
        used += clusterWidth(clusters[i]!);
        if (used > width) {
            count = withEllipsis;
            break;
        }
        if (used <= width - 1) withEllipsis = i + 1;
    }
    let index = styleIndex(ends, 0, 0, clusters[0]!);
    if (!count) return [{ ...spans[index]!, text: '…' }];
    const result: T[] = [];
    let offset = 0, start = 0;
    for (let i = 0; i < count; i++) {
        const cluster = clusters[i]!;
        const next = styleIndex(ends, index, offset, cluster);
        if (next !== index) {
            append(result, spans[index]!, text.slice(start, offset));
            start = offset;
            index = next;
        }
        offset += cluster.length;
    }
    append(result, spans[index]!, text.slice(start, offset) + (count < clusters.length ? '…' : ''));
    return result;
}
