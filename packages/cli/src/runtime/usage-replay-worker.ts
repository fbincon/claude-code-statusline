import { isAbsolute } from 'node:path';
import { runtimeContext } from './context.js';
import { renderRuntimeIO } from './io.js';
import { UsageCollector } from './usage.js';

const [directory, digest, ...extra] = process.argv.slice(2);
if (directory && isAbsolute(directory) && digest && /^[a-f0-9]{64}$/u.test(digest) && !extra.length) {
    try {
        const collector = new UsageCollector(runtimeContext(directory), renderRuntimeIO(), { pruneHistory: 'on-create', display: true });
        collector.replay(digest);
    } catch { /* Busy or interrupted refreshes leave the last committed cursors intact. */ }
}
