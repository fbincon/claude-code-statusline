import { isAbsolute } from 'node:path';
import { prepareSourceHistory } from './lifecycle.js';

// Private, single-use entry. The invocation carries only the same absolute
// configuration directory as the validated runtime lifecycle request.
const [directory, ...extra] = process.argv.slice(2);
if (directory && isAbsolute(directory) && !extra.length) {
    try { prepareSourceHistory(directory); }
    catch { /* A busy or retired installation can resume on a later heartbeat. */ }
}
