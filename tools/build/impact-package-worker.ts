/** Run one package comparison export in its own worker. */
import assert from 'node:assert/strict';
import { parentPort, workerData } from 'node:worker_threads';
import { buildComparisonPackage } from './impact-package.ts';

if (parentPort) {
    assert(typeof workerData?.revision === 'string' && typeof workerData?.output === 'string',
        'A package comparison worker requires its revision and output directory');
    parentPort.postMessage(buildComparisonPackage(workerData.revision, workerData.output));
} else {
    const [revision, output] = process.argv.slice(2);
    assert(process.send && process.argv.length === 4 && revision && output,
        'A package comparison process requires its revision, output directory and parent channel');
    process.send(buildComparisonPackage(revision, output));
}
