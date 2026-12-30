import { availableParallelism } from 'node:os';

export function resolveTestWorkers(value: string | undefined, cpuCount = availableParallelism()): number {
    const workers = Number(value ?? 2);
    // Preserve the two-worker default and explicit setting on one-CPU hosts.
    const limit = Math.max(2, cpuCount);
    if (!Number.isSafeInteger(workers) || workers < 1 || workers > limit)
        throw new Error(`STATUSLINE_TEST_WORKERS must be an integer from 1 through ${limit}`);
    return workers;
}

/** Coverage classification changes scheduling, never the selected assertion set. */
export function testResponsibility(path: string): { responsibility: string; serial: boolean } {
    const file = path.replaceAll('\\', '/');
    const acceptanceProcess = file.endsWith('/tools/acceptance/test/version-command-input.test.js');
    const layoutMigrationProcess = file.endsWith('/test/migration-layout.test.js');
    const responsibility = acceptanceProcess ? 'platform' : file.startsWith('packages/core/') ? 'pure-core' :
        file.startsWith('packages/platform/') ? 'platform' : file.startsWith('packages/cli/') ? 'application' :
        file.startsWith('packages/tui/') ? 'terminal' : file.startsWith('dist/typescript/tools/') ? 'repository-tools' : 'unclassified-full';
    // Timing, terminal, native process/lock and destructive-fixture suites retain
    // one-file isolation. Unknown locations always run, conservatively serial.
    const serial = acceptanceProcess || layoutMigrationProcess || responsibility === 'terminal' || responsibility === 'unclassified-full' ||
        /(?:terminal|pty|source-process|storage|processes|windows|transaction|recovery|capture|power|budget|installed|native-capacity|configuration-experience|external|\/git(?:[.-]|\/))/u.test(file) ||
        /tools\/(?:migration|build)\//u.test(file);
    return { responsibility, serial };
}
