// A separate process keeps this runner's native adapter out of the target installer's process.
import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { PackageError } from '@fbincon/statusline-core/management/package';
import type { PackageIntegrationProgress } from '@fbincon/statusline-core/contracts/ui';
import { installContext } from '../integration/install.js';
import { layoutOf, layoutRecord } from '../config/layout.js';
import { prepareModDowngrade, type ReviewedModTransition } from './mod-transition.js';
const [requestPath, receipt] = process.argv.slice(2);
let progress: PackageIntegrationProgress | undefined, plan: ReviewedModTransition | undefined;
try {
    const request = JSON.parse(readFileSync(requestPath!, 'utf8'));
    const context = installContext(request.configDir, { executable: process.execPath, args: [request.entry] }, request.host);
    if (layoutOf(request.configDir) !== request.layout || !isDeepStrictEqual(layoutRecord(request.configDir), request.selectedLayout))
        throw new PackageError('conflict');
    const hashes = prepareModDowngrade(context, request.root, request.version, request.hashes, request.dryRun,
        value => { plan = value; }, request.expectedRevision, value => { progress = value; });
    writeFileSync(receipt!, JSON.stringify({ valid: true, hashes, plan, progress }) + '\n', { mode: 0o600 });
} catch (error) {
    writeFileSync(receipt!, JSON.stringify({ valid: false, error: error instanceof PackageError ? error.code : undefined,
        detail: error instanceof PackageError ? error.detail : undefined, progress }) + '\n', { mode: 0o600 });
    process.exitCode = 2;
}
