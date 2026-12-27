import { openSync, closeSync, readSync } from 'node:fs';
/** Byte offsets only; incomplete final lines remain behind the published cursor. */
export function readCompleteLines(path: string, start: bigint, visit: (line: Buffer) => void, end?: bigint): bigint {
    if (start < 0n || start > BigInt(Number.MAX_SAFE_INTEGER) ||
        end !== undefined && (end < start || end > BigInt(Number.MAX_SAFE_INTEGER)))
        throw new RangeError('Invalid file cursor');
    const fd = openSync(path, 'r');
    let position = Number(start), cursor = start;
    const stop = end === undefined ? Infinity : Number(end);
    const tail: Buffer[] = [];
    const chunk = Buffer.allocUnsafe(64 * 1024);
    try {
        while (position < stop) {
            const count = readSync(fd, chunk, 0, Math.min(chunk.length, stop - position), position);
            if (!count) {
                if (end !== undefined) throw new Error('Transcript shortened while reading');
                break;
            }
            position += count;
            const raw = Buffer.from(chunk.subarray(0, count));
            let offset = 0, newline: number;
            while ((newline = raw.indexOf(10, offset)) >= 0) {
                // Join a spanning record once, even for very large tool output.
                const piece = raw.subarray(offset, newline + 1);
                const line = tail.length ? Buffer.concat([...tail, piece]) : piece;
                tail.length = 0;
                visit(line);
                cursor += BigInt(line.length);
                offset = newline + 1;
            }
            if (offset < raw.length) tail.push(raw.subarray(offset));
        }
        return cursor;
    }
    finally {
        closeSync(fd);
    }
}
