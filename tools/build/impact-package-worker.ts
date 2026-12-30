/** Run one package comparison export in its own worker. */
import assert from 'node:assert/strict';
import { parentPort, workerData } from 'node:worker_threads';
import { buildComparisonPackage } from './impact-package.ts';

assert(parentPort && typeof workerData?.revision === 'string' && typeof workerData?.output === 'string',
    'A package comparison worker requires its revision and output directory');
parentPort.postMessage(buildComparisonPackage(workerData.revision, workerData.output));
