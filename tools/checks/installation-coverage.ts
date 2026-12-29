import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import ts from 'typescript';
import { FILE_RULES, type FileRole } from '@fbincon/statusline-core/config/file-rules';
import type { SourceReader } from './docs-source-facts.js';

/** Scenario IDs in executable test registrations. TS-04 retains its original IDs. */
const cases = {
    'packages/cli/test/backup-restore.test.ts': [
        'storage-restore-legacy', 'storage-restore-refusal', 'storage-restore-authorization',
        'storage-restore-references', 'storage-restore-interruption', 'storage-restore-takeover',
    ],
    'packages/cli/test/config-directory.test.ts': ['explicit-empty-config'],
    'packages/cli/test/config-layout.test.ts': ['active-layout-config', 'both-layouts-export'],
    'packages/cli/test/export-target.test.ts': ['protected-export', 'local-package-export'],
    'packages/cli/test/git.test.ts': ['storage-cache-synchronous'],
    'packages/cli/test/layout-recovery.test.ts': [
        'layout-recovery-history', 'layout-recovery-current', 'layout-recovery-target', 'layout-recovery-official',
    ],
    'packages/cli/test/migration-integration-paths.test.ts': ['migration-source-claim', 'migration-editor-lease'],
    'packages/cli/test/migration-layout.test.ts': [
        'migration-fresh-install', 'migration-refusal', 'migration-recovery', 'migration-legacy-compatibility',
        'migration-external-runtime', 'migration-runtime-move', 'migration-session-refusal', 'migration-usage-replay',
        'migration-directory-recovery', 'migration-external-recovery',
    ],
    'packages/cli/test/ordinary-backups.test.ts': [
        'storage-backup-legacy', 'storage-backup-alias', 'storage-backup-case-root', 'storage-backup-integrity', 'storage-backup-malformed',
        'storage-backup-absence', 'storage-backup-links', 'storage-backup-permissions',
        'storage-backup-takeover', 'storage-backup-unowned', 'storage-backup-delete-guard',
        'storage-backup-delete-retry', 'storage-backup-delete-recovery',
        'storage-backup-partial-rollback', 'storage-backup-sync-uncertain', 'storage-backup-crash-range',
        'storage-backup-restore-outcome',
    ],
    'packages/cli/test/package-identity.test.ts': [
        'install-identity-conflict', 'install-identity-prefix', 'install-prefix-guard', 'install-shared-prefix',
    ],
    'packages/cli/test/package-layout.test.ts': [
        'package-layout-retained', 'package-layout-pending', 'package-layout-downgrade', 'package-layout-restore',
    ],
    'packages/cli/test/package-management.test.ts': ['package-runtime-refusal', 'package-probe-refusal'],
    'packages/cli/test/package-storage.test.ts': [
        'storage-package-protection', 'storage-package-cleanup', 'storage-package-identity',
        'storage-package-partial', 'storage-package-batch',
    ],
    'packages/cli/test/plugin-migration.test.ts': [
        'plugin-layout-relocation', 'plugin-relocation-recovery', 'plugin-relocation-preserves-cache',
        'plugin-relocation-refusal', 'plugin-relocation-ambiguous',
        'plugin-relocation-installation-evidence', 'plugin-relocation-recovery-review', 'plugin-relocation-recovery-conflict',
    ],
    'packages/cli/test/preference-repair.test.ts': ['preference-repair-conflict', 'unpublished-repair'],
    'packages/cli/test/runtime-file-targets.test.ts': ['runtime-link-refusal', 'runtime-size-and-legacy'],
    'packages/cli/test/runtime-layout-migration.test.ts': [
        'runtime-layout-paths', 'runtime-migration-locks', 'runtime-migration-usage-conflict', 'runtime-migration-replay',
    ],
    'packages/cli/test/source-job-directory.test.ts': ['source-history-refusal'],
    'packages/cli/test/source-observation-storage.test.ts': ['legacy-observation', 'case-distinct-observations'],
    'packages/cli/test/statusline-takeover.test.ts': ['takeover-restore', 'takeover-conflict', 'takeover-migration'],
    'packages/cli/test/storage-cache.test.ts': [
        'storage-cache-refusal', 'storage-cache-cleanup', 'storage-cache-replay', 'storage-cache-layout', 'storage-cache-ownership',
        'storage-cache-aliased-parent', 'storage-cache-case-alias', 'storage-cache-case-identity',
    ],
    'packages/cli/test/storage-command.test.ts': ['storage-cli-refusal', 'storage-editor-review'],
    'packages/cli/test/storage-inventory.test.ts': [
        'storage-cleanup-review', 'storage-cleanup-legacy', 'storage-cleanup-refusal', 'storage-cleanup-recovery',
        'storage-cleanup-package-reference', 'storage-cleanup-budget',
    ],
    'tools/migration/ts-04/test/install-review.test.ts': [
        'install-preview-resources', 'install-plugin-opt-out', 'install-plugin-evidence', 'install-disabled-refresh-callbacks',
    ],
    'tools/migration/ts-04/test/install.test.ts': ['future-preferences'],
    'tools/migration/ts-04/test/mod-install.test.ts': [
        'tests.integration.test_runtime_installer.RuntimeInstallerTests.test_install_migrates_old_preferences_only_in_a_backed_up_transaction',
    ],
    'tools/migration/ts-04/test/mod-transition.test.ts': [
        'package-layout-offline-retirement', 'install-disabled-runtime-rollback',
    ],
} as const;

function parse(path: string, source: string): ts.SourceFile {
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.ESNext, true);
    const diagnostics = (file as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics;
    assert.equal(diagnostics.length, 0, 'Cannot parse installation check input ' + path);
    return file;
}

/** Find direct imports, including aliases and namespace members. */
function imports(file: ts.SourceFile, modules: readonly string[]) {
    const names = new Map<string, string>(), namespaces = new Set<string>();
    for (const statement of file.statements) {
        if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
            !modules.includes(statement.moduleSpecifier.text)) continue;
        const clause = statement.importClause;
        if (!clause || clause.isTypeOnly) continue;
        if (clause.name) namespaces.add(clause.name.text);
        const bindings = clause.namedBindings;
        if (!bindings) continue;
        if (ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
        else for (const binding of bindings.elements) {
            if (!binding.isTypeOnly) names.set(binding.name.text, binding.propertyName?.text ?? binding.name.text);
        }
    }
    return { names, namespaces };
}

function property(node: ts.PropertyName): string | undefined {
    if (ts.isIdentifier(node) || ts.isStringLiteral(node)) return node.text;
    return undefined;
}

function activeTestTitles(file: ts.SourceFile): string[] {
    const { names, namespaces } = imports(file, ['node:test']);
    return file.statements.flatMap(statement => {
        if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return [];
        const call = statement.expression;
        const callee = call.expression;
        if (!ts.isIdentifier(callee) || !namespaces.has(callee.text) && !['test', 'it'].includes(names.get(callee.text) ?? '')) return [];
        const [title] = call.arguments, callback = call.arguments.at(-1);
        if (!title || !ts.isStringLiteralLike(title) || !callback ||
            !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) ||
            ts.isBlock(callback.body) && !callback.body.statements.length) return [];
        const options = call.arguments.length === 3 ? call.arguments[1] : undefined;
        if (options && (!ts.isObjectLiteralExpression(options) || options.properties.some(option =>
            !ts.isPropertyAssignment(option) || ['skip', 'todo', 'only'].includes(property(option.name) ?? '') &&
            option.initializer.kind !== ts.SyntaxKind.FalseKeyword))) return [];
        return [title.text];
    });
}

export function checkInstallationCases(read: SourceReader, paths: readonly string[]): void {
    const titles = new Map<string, string[]>();
    function readTests(path: string): string[] {
        const cached = titles.get(path);
        if (cached) return cached;
        const tests = activeTestTitles(parse(path, read(path)));
        titles.set(path, tests);
        return tests;
    }
    const registered = new Map<string, string>();
    for (const [path, ids] of Object.entries(cases)) {
        const tests = readTests(path);
        for (const id of ids) {
            assert(!registered.has(id), `Duplicate installation scenario [${id}]`);
            registered.set(id, path);
            const matches = id.startsWith('tests.') ? tests.filter(title => title === id)
                : tests.filter(title => title.startsWith('[' + id + '] ') && title.length > id.length + 3);
            assert.equal(matches.length, 1, `${path} requires one active installation scenario [${id}]`);
        }
    }
    for (const path of paths) for (const title of readTests(path)) {
        const id = /^\[([a-z][a-z0-9-]*)\] /u.exec(title)?.[1];
        if (id) assert.equal(registered.get(id), path, `Unregistered installation scenario [${id}] in ${path}`);
    }
}

const CLI_SOURCE = 'packages/cli/src';
const PLATFORM_SOURCE = 'packages/platform/src';
// Check direct file effects and the shared storage and transaction adapters.
// At runtime the transaction allowlist still checks each resolved artifact.
const MANAGED_AREAS = ['config', 'integration', 'recovery', 'sources', 'runtime', 'management', 'migration'];
function walkSources(root: string, relative: string, suffix: string): string[] {
    return readdirSync(join(root, relative), { withFileTypes: true }).flatMap(entry => {
        const path = relative + '/' + entry.name;
        if (entry.isDirectory()) return walkSources(root, path, suffix);
        return entry.isFile() && entry.name.endsWith(suffix) ? [path] : [];
    });
}
export function installationSources(root: string): string[] {
    return [...MANAGED_AREAS.flatMap(area => walkSources(root, CLI_SOURCE + '/' + area, '.ts')),
        ...['layout.ts', 'migration.ts', 'remove-tree.ts', 'storage-footprint.ts', 'terminal/bridge.ts']
            .map(path => PLATFORM_SOURCE + '/' + path)].sort();
}
export function installationCaseSources(root: string): string[] {
    return ['packages/cli/test', 'tools/migration/ts-04/test']
        .flatMap(area => walkSources(root, area, '.test.ts')).sort();
}

type WriterRole = FileRole | 'transaction-files' | 'migration-files' | 'runtime-files' | 'external-export' | 'temporary-launch' | 'owned-tree' | 'probe';
type Writer = { role: WriterRole | readonly WriterRole[]; effects: readonly string[] };
const writers: Readonly<Record<string, Writer>> = {
    'platform/layout.ts#claimLayoutRoot': { role: 'layout', effects: ['atomicWrite', 'mkdirSync', 'rmdirSync'] },
    'platform/migration.ts#migrationParents': { role: ['backups', 'migration-files'], effects: ['mkdirSync'] },
    'platform/migration.ts#publishMigrationFile': { role: 'migration-files', effects: ['atomicWrite', 'durableUnlink'] },
    'platform/migration.ts#saveImmutable': { role: 'backups', effects: ['createPrivateFile', 'writeFileSync'] },
    'platform/remove-tree.ts#remove': { role: 'owned-tree', effects: ['rmdirSync', 'unlinkSync'] },
    'platform/terminal/bridge.ts#cleanup': { role: 'editor-bridge', effects: ['durableUnlink', 'rmdirSync'] },
    'platform/terminal/bridge.ts#prepare': { role: 'editor-bridge', effects: ['atomicWrite', 'chmodSync', 'mkdtempSync'] },
    'platform/terminal/bridge.ts#requestGuard': { role: 'editor-bridge', effects: ['writeFileSync'] },
    'platform/terminal/bridge.ts#writeResult': { role: 'editor-bridge', effects: ['atomicWrite'] },
    'config/layout.ts#ensureLayout': { role: 'layout', effects: ['claimLayoutRoot'] },
    'config/editor-shortcuts.ts#setEditorShortcuts': { role: 'shortcuts', effects: ['commit'] },
    'config/preferences.ts#setLanguage': { role: 'ui-language', effects: ['commit'] },
    'config/profiles.ts#ProfileService.publish': { role: ['profiles', 'display', 'settings', 'statusline-takeover'], effects: ['commit'] },
    'config/service.ts#ConfigurationService.saveDisplay': { role: 'display', effects: ['commit'] },
    'config/service.ts#ConfigurationService.mutate': { role: ['display', 'settings', 'statusline-takeover'], effects: ['commit'] },
    'config/storage.ts#createStorage.write': { role: 'transaction-files', effects: ['atomicWrite'] },
    'config/storage.ts#createStorage.backup': { role: 'backups', effects: ['mkdirSync'] },
    'config/storage.ts#createStorage.backup.snapshot': { role: 'backups', effects: ['createPrivateFile', 'writeFileSync'] },
    'config/transfer.ts#exportBytes': { role: 'external-export', effects: ['writeExport'] },
    'integration/agent-row-evidence.ts#saveEvidence': { role: 'agent-evidence', effects: ['atomicWrite'] },
    'integration/agent-row-session.ts#agentRowReady': { role: ['settings', 'agent-route'], effects: ['commit'] },
    'integration/doctor.ts#storageDiagnostics': { role: 'probe', effects: ['probeDirectory'] },
    'integration/editor-bootstrap.ts#independentEditor': { role: 'temporary-launch', effects: ['chmodSync', 'mkdtempSync', 'removeTree'] },
    'integration/install.ts#changeFiles.run': { role: ['transaction-files', 'statusline-takeover'], effects: ['commit', 'rmdirSync'] },
    'integration/install.ts#settleAgentRowRefresh': { role: ['settings', 'agent-route', 'binding'], effects: ['commit'] },
    'integration/install.ts#recoverAgentRowRoute': { role: ['settings', 'agent-route'], effects: ['commit'] },
    'integration/install.ts#uninstallImpl': { role: 'plugin-preferences', effects: ['commit'] },
    'integration/launcher.ts#launchEditor': { role: 'editor-bridge', effects: ['durableUnlink'] },
    'integration/mod-ownership.ts#prune': { role: 'transaction-files', effects: ['rmdirSync'] },
    'integration/mods.ts#rememberDisabled': { role: 'binding', effects: ['commit'] },
    'integration/mods.ts#stage': { role: 'transaction-files', effects: ['commit'] },
    'integration/mods.ts#suspended': { role: 'transaction-files', effects: ['commit'] },
    'integration/mods.ts#removeResources': { role: 'transaction-files', effects: ['commit'] },
    'integration/plugin-evidence.ts#writePluginEvidence': { role: 'plugin-evidence', effects: ['atomicWrite', 'durableUnlink'] },
    'integration/plugin-preferences.ts#persistPluginChoices': { role: 'plugin-preferences', effects: ['commit'] },
    'integration/preference-repair.ts#repairPreference': { role: ['external-editor', 'native-editor', 'collection'], effects: ['commit'] },
    'recovery/cache.ts#removeReviewedCache.withWriterLocks': { role: ['git-cache', 'usage'], effects: ['durableUnlink'] },
    'recovery/files.ts#commit': { role: 'transaction-files', effects: ['storage.remove', 'storage.write'] },
    'recovery/files.ts#rollBack': { role: 'transaction-files', effects: ['restoreFileMode', 'rmdirSync', 'storage.remove', 'storage.write'] },
    'recovery/inventory.ts#cleanupStorage': { role: 'backups', effects: ['removeTree'] },
    'recovery/journal.ts#complete': { role: 'transactions', effects: ['durableUnlink'] },
    'recovery/journal.ts#persist': { role: 'transactions', effects: ['atomicWrite'] },
    'recovery/restore.ts#restoreBackup': { role: ['transaction-files', 'statusline-takeover'], effects: ['commit'] },

    'migration/journal.ts#checkpoint': { role: 'migration', effects: ['atomicWrite'] },
    'migration/journal.ts#completeMigration': { role: 'migration', effects: ['durableUnlink'] },
    'migration/journal.ts#discardStagingFile': { role: 'migration-files', effects: ['durableUnlink'] },
    'migration/journal.ts#prepareMigration': { role: ['backups', 'migration'], effects: ['atomicWrite', 'saveImmutable'] },
    'migration/journal.ts#select': { role: 'layout', effects: ['atomicWrite'] },
    'migration/service.ts#applyMigration': { role: 'layout', effects: ['claimLayoutRoot'] },
    'migration/service.ts#publish': { role: 'migration-files', effects: ['publishMigrationFile'] },
    'migration/service.ts#startExternal': { role: 'migration-files', effects: ['mkdirSync'] },
    'migration/service.ts#trimEmptyParents': { role: ['migration-files', 'native-mod', 'runtime-mod', 'agent-rows-mod'], effects: ['rmdirSync'] },

    'sources/automatic-state.ts#writeAutomatic': { role: 'source-state', effects: ['atomicWrite'] },
    'sources/bindings.ts#SourceBindings.cleanup': { role: 'sources', effects: ['commit'] },
    'sources/bindings.ts#SourceBindings.reserve': { role: 'source-state', effects: ['atomicWrite'] },
    'sources/job-claim.ts#claimSourceJob': { role: 'source-jobs', effects: ['atomicWrite', 'durableUnlink', 'mkdirSync', 'rmdirSync'] },
    'sources/job-directory.ts#SourceJobDirectory.constructor.write': { role: 'source-state', effects: ['atomicWrite'] },
    'sources/observations.ts#SourceObservations.publish': { role: 'source-observations', effects: ['writeSourceState'] },
    'sources/service.ts#SourceService.mutate': { role: 'sources', effects: ['commit'] },
    'sources/service.ts#SourceService.write': { role: 'source-jobs', effects: ['writeSourceState'] },
    'sources/storage.ts#pruneSourceState': { role: 'source-state', effects: ['unlinkSync'] },
    'sources/storage.ts#writeSourceState': { role: 'source-state', effects: ['atomicWrite'] },

    'runtime/active-subagents.ts#prune': { role: 'active-subagents', effects: ['storage.remove'] },
    'runtime/active-subagents.ts#publish': { role: 'active-subagents', effects: ['atomicWrite'] },
    'runtime/git-display.ts#write': { role: 'git-cache', effects: ['atomicWrite'] },
    'runtime/git.ts#GitCollector.branchDiff': { role: 'git-cache', effects: ['storage.write'] },
    'runtime/git.ts#GitCollector.removePrunable.checked': { role: 'git-cache', effects: ['storage.remove'] },
    'runtime/git.ts#GitCollector.pruneAfterDisplay': { role: 'git-cache', effects: ['storage.write'] },
    'runtime/git.ts#GitCollector.writeCache': { role: 'git-cache', effects: ['storage.write'] },
    'runtime/io.ts#renderRuntimeIO.write': { role: 'runtime-files', effects: ['atomicWrite'] },
    'runtime/io.ts#runtimeIO.write': { role: 'runtime-files', effects: ['atomicWrite'] },
    'runtime/live/durations.ts#AgentDurations.observe': { role: 'agent-durations', effects: ['storage.remove', 'storage.write'] },
    'runtime/live/store.ts#LiveStore.prune': { role: 'live', effects: ['storage.remove'] },
    'runtime/live/store.ts#LiveStore.publish': { role: 'live', effects: ['storage.write'] },
    'runtime/session-effort.ts#publishSessionEffort': { role: 'session-effort', effects: ['atomicWrite'] },
    'runtime/tasks/store.ts#TaskStore.prune': { role: 'turns', effects: ['storage.remove'] },
    'runtime/tasks/store.ts#TaskStore.write': { role: 'turns', effects: ['storage.write'] },
    'runtime/tasks/submissions.ts#SubmissionIndex.time': { role: 'submissions', effects: ['storage.write'] },
    'runtime/usage-display.ts#UsageDisplayWatch.publish': { role: 'usage', effects: ['storage.write'] },
    'runtime/usage-index.ts#UsageIndex.prune': { role: 'usage', effects: ['storage.remove'] },
    'runtime/usage-index.ts#UsageIndex.pruneSessions': { role: 'usage', effects: ['removeTree'] },
    'runtime/usage-index.ts#UsageIndex.writeBytes': { role: 'usage', effects: ['storage.write'] },
    'runtime/usage-replay.ts#queueReplay': { role: 'usage', effects: ['atomicWrite'] },
    'runtime/usage-replay.ts#updateQueue': { role: 'usage', effects: ['atomicWrite'] },
    'runtime/usage.ts#UsageCollector.replay': { role: 'usage', effects: ['storage.remove'] },
    'runtime/usage.ts#UsageCollector.save': { role: 'usage', effects: ['storage.remove', 'storage.write'] },

    'management/bootstrap.ts#bootstrap': { role: 'temporary-launch', effects: ['chmodSync', 'mkdtempSync', 'removeTree'] },
    'management/configuration.ts#saveSnapshot': { role: 'package-state', effects: ['atomicWrite'] },
    'management/execution.ts#detachExecution': { role: 'package-state', effects: ['atomicWrite'] },
    'management/execution.ts#executionWorker': { role: ['package-state', 'editor-reservation'], effects: ['durableUnlink', 'mkdirSync', 'rmdirSync'] },
    'management/execution.ts#startExecution': { role: 'editor-reservation', effects: ['atomicWrite'] },
    'management/execution.ts#writeExecution': { role: 'package-state', effects: ['atomicWrite'] },
    'management/first-entry.ts#firstEntry': { role: ['package-state', 'temporary-launch'], effects: ['atomicWrite', 'chmodSync', 'mkdtempSync', 'removeTree'] },
    'management/integration-runner.ts#receiptFile': { role: 'temporary-launch', effects: ['writeFileSync'] },
    'management/history.ts#removeReviewedMaterial': { role: 'package-state', effects: ['removeTree'] },
    'management/integration.ts#refreshIntegration': { role: 'temporary-launch', effects: ['removeTree'] },
    'management/integration.ts#refreshIntegration.run': { role: 'temporary-launch', effects: ['removeTree', 'writeFileSync'] },
    'management/mod-transition-runner.ts#<module>': { role: 'temporary-launch', effects: ['writeFileSync'] },
    'management/mod-transition.ts#prepareModDowngrade': { role: 'transaction-files', effects: ['commit'] },
    'management/review-jobs.ts#startPackageReview': { role: 'temporary-launch', effects: ['removeTree'] },
    'management/review-jobs.ts#packageReviewJob': { role: 'temporary-launch', effects: ['atomicWrite', 'removeTree'] },
    'management/review-jobs.ts#writeReviewRecord': { role: 'temporary-launch', effects: ['atomicWrite'] },
    'management/restore.ts#restoreConfiguration': { role: ['display', 'profiles', 'settings'], effects: ['commit'] },
    'management/service.ts#manage': { role: ['package-state', 'temporary-launch', 'probe'], effects: ['atomicWrite', 'chmodSync', 'mkdtempSync', 'probeStorageDirectories', 'removeTree', 'renameSync'] },
    'management/shared-bindings.ts#registerSharedBindingUnderPrefixLock': { role: 'prefix-bindings', effects: ['atomicWrite'] },
    'management/store.ts#finishOperation': { role: 'package-reservation', effects: ['durableUnlink'] },
    'management/store.ts#recordInstallation': { role: 'package-state', effects: ['atomicWrite'] },
    'management/store.ts#saveOperation': { role: 'package-state', effects: ['atomicWrite'] },
    'management/store.ts#startOperation': { role: 'package-reservation', effects: ['atomicWrite'] },
};

const FILE_OPERATIONS = new Set([
    'appendFile', 'chmod', 'chown', 'copyFile', 'cp', 'fchmod', 'fchown', 'ftruncate', 'link', 'mkdir', 'mkdtemp',
    'rename', 'rm', 'rmdir', 'symlink', 'truncate', 'unlink', 'utimes', 'write', 'writeFile', 'writev',
]);

function readFlags(flags: ts.Expression | undefined): boolean {
    if (flags === undefined) return true;
    if (ts.isStringLiteralLike(flags)) return flags.text === 'r' || flags.text === 'rs';
    if (ts.isParenthesizedExpression(flags)) return readFlags(flags.expression);
    if (ts.isBinaryExpression(flags) && [ts.SyntaxKind.BarToken, ts.SyntaxKind.QuestionQuestionToken].includes(flags.operatorToken.kind))
        return readFlags(flags.left) && readFlags(flags.right);
    return ts.isPropertyAccessExpression(flags) && ['O_RDONLY', 'O_NOFOLLOW', 'O_NONBLOCK'].includes(flags.name.text) ||
        ts.isNumericLiteral(flags) && flags.text === '0';
}

function namesAround(node: ts.Node): string {
    const names: string[] = [];
    for (let parent = node.parent; parent; parent = parent.parent) {
        if ((ts.isFunctionDeclaration(parent) || ts.isMethodDeclaration(parent) || ts.isClassDeclaration(parent)) && parent.name) {
            const name = property(parent.name);
            if (name) names.unshift(name);
        }
        if ((ts.isArrowFunction(parent) || ts.isFunctionExpression(parent)) && ts.isVariableDeclaration(parent.parent) &&
            ts.isIdentifier(parent.parent.name)) names.unshift(parent.parent.name.text);
        if (ts.isConstructorDeclaration(parent)) names.unshift('constructor');
    }
    return names.join('.') || '<module>';
}

function callName(expression: ts.Expression, bindings: ReturnType<typeof imports>): string | undefined {
    if (ts.isIdentifier(expression)) return bindings.names.get(expression.text);
    if (!ts.isPropertyAccessExpression(expression)) return undefined;
    let receiver = expression.expression;
    if (ts.isPropertyAccessExpression(receiver) && receiver.name.text === 'promises') receiver = receiver.expression;
    if (ts.isIdentifier(receiver) && bindings.namespaces.has(receiver.text)) return expression.name.text;
    return undefined;
}

function relativeImport(importer: string, target: string): string {
    const name = posix.relative(posix.dirname(importer), target);
    return name.startsWith('.') ? name : './' + name;
}

export function installationWriterErrors(paths: readonly string[], read: SourceReader): string[] {
    const errors: string[] = [];
    for (const path of paths) {
        const file = parse(path, read(path));
        const filesystem = imports(file, ['node:fs', 'fs', 'node:fs/promises', 'fs/promises']);
        const platform = imports(file, ['files', 'export-target', 'file-access', 'file-locations', 'remove-tree', 'layout', 'migration']
            .flatMap(name => ['@fbincon/statusline-platform/' + name, relativeImport(path, PLATFORM_SOURCE + '/' + name + '.js')]));
        const sourceStorage = imports(file, [relativeImport(path, CLI_SOURCE + '/sources/storage.js'), '@fbincon/statusline-cli/sources/storage']);
        const transaction = imports(file, ['recovery/files', 'integration/transaction']
            .flatMap(name => ['@fbincon/statusline-cli/' + name, relativeImport(path, CLI_SOURCE + '/' + name + '.js')]));
        const visit = (node: ts.Node) => {
            if (ts.isCallExpression(node)) {
                const expression = node.expression;
                const fsName = callName(expression, filesystem);
                const platformName = callName(expression, platform);
                let effect: string | undefined;
                if (fsName && (FILE_OPERATIONS.has(fsName.replace(/Sync$/u, '')) || fsName === 'createWriteStream' ||
                    (fsName === 'open' || fsName === 'openSync') && !readFlags(node.arguments[1]))) effect = fsName;
                else if (platformName && ['atomicWrite', 'claimLayoutRoot', 'createPrivateFile', 'durableUnlink', 'probeDirectory',
                    'probeStorageDirectories', 'publishMigrationFile', 'removeTree', 'restoreFileMode', 'saveImmutable', 'writeExport'].includes(platformName))
                    effect = platformName;
                else if (callName(expression, sourceStorage) === 'writeSourceState') effect = 'writeSourceState';
                else if (callName(expression, transaction) === 'commit') effect = 'commit';
                else if (ts.isPropertyAccessExpression(expression) && ['write', 'remove'].includes(expression.name.text) &&
                    (ts.isIdentifier(expression.expression) && expression.expression.text === 'io' ||
                        ts.isPropertyAccessExpression(expression.expression) && expression.expression.name.text === 'io'))
                    effect = 'storage.' + expression.name.text;
                if (effect) {
                    const module = path.startsWith(CLI_SOURCE + '/') ? posix.relative(CLI_SOURCE, path)
                        : 'platform/' + posix.relative(PLATFORM_SOURCE, path);
                    const location = module + '#' + namesAround(node);
                    const writer = writers[location];
                    if (!writer?.effects.includes(effect)) errors.push(`Unclassified installation writer ${location} (${effect})`);
                    else for (const role of typeof writer.role === 'string' ? [writer.role] : writer.role) {
                        if (role in FILE_RULES && FILE_RULES[role as FileRole].write === 'read-only')
                            errors.push(`Installation writer ${location} targets the read-only role ${role}`);
                    }
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(file);
    }
    return errors;
}
