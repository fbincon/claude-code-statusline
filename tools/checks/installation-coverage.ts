import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import ts from 'typescript';
import { FILE_RULES, type FileRole } from '@fbincon/statusline-core/config/file-rules';
import type { SourceReader } from './docs-source-facts.js';

/** Scenario IDs in executable test registrations. TS-04 retains its original IDs. */
const cases = {
    'explicit-empty-config': 'packages/cli/test/config-directory.test.ts',
    'protected-export': 'packages/cli/test/export-target.test.ts',
    'local-package-export': 'packages/cli/test/export-target.test.ts',
    'future-preferences': 'tools/migration/ts-04/test/install.test.ts',
    'preference-repair-conflict': 'packages/cli/test/preference-repair.test.ts',
    'unpublished-repair': 'packages/cli/test/preference-repair.test.ts',
    'legacy-observation': 'packages/cli/test/source-observation-storage.test.ts',
    'case-distinct-observations': 'packages/cli/test/source-observation-storage.test.ts',
    'source-history-refusal': 'packages/cli/test/source-job-directory.test.ts',
    'runtime-link-refusal': 'packages/cli/test/runtime-file-targets.test.ts',
    'runtime-size-and-legacy': 'packages/cli/test/runtime-file-targets.test.ts',
    'package-runtime-refusal': 'packages/cli/test/package-management.test.ts',
    'package-probe-refusal': 'packages/cli/test/package-management.test.ts',
    'tests.integration.test_runtime_installer.RuntimeInstallerTests.test_install_migrates_old_preferences_only_in_a_backed_up_transaction':
        'tools/migration/ts-04/test/mod-install.test.ts',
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

export function checkInstallationCases(read: SourceReader): void {
    const byFile = new Map<string, string[]>();
    for (const [id, path] of Object.entries(cases)) {
        const ids = byFile.get(path) ?? [];
        ids.push(id);
        byFile.set(path, ids);
    }
    for (const [path, ids] of byFile) {
        const file = parse(path, read(path));
        const { names, namespaces } = imports(file, ['node:test']);
        const tests = file.statements.flatMap(statement => {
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
        for (const id of ids) {
            const matches = id.startsWith('tests.') ? tests.filter(title => title === id)
                : tests.filter(title => title.startsWith('[' + id + '] ') && title.length > id.length + 3);
            assert.equal(matches.length, 1, `${path} requires one active installation scenario [${id}]`);
        }
    }
}

const CLI_SOURCE = 'packages/cli/src';
// Transaction callers share the runtime allowlist. Check direct file effects
// and known storage adapters in the CLI's installation and persistence modules.
const MANAGED_AREAS = ['config', 'integration', 'recovery', 'sources', 'runtime', 'management'];
export function installationSources(root: string): string[] {
    function walk(relative: string): string[] {
        return readdirSync(join(root, relative), { withFileTypes: true }).flatMap(entry => {
            const path = relative + '/' + entry.name;
            if (entry.isDirectory()) return walk(path);
            return entry.isFile() && entry.name.endsWith('.ts') ? [path] : [];
        });
    }
    return MANAGED_AREAS.flatMap(area => walk(CLI_SOURCE + '/' + area)).sort();
}

type WriterRole = FileRole | 'transaction-files' | 'runtime-files' | 'external-export' | 'temporary-launch' | 'probe';
type Writer = { role: WriterRole | readonly WriterRole[]; effects: readonly string[] };
const writers: Readonly<Record<string, Writer>> = {
    'config/storage.ts#createStorage.write': { role: 'transaction-files', effects: ['atomicWrite'] },
    'config/storage.ts#createStorage.backup': { role: 'backups', effects: ['mkdirSync'] },
    'config/storage.ts#createStorage.backup.snapshot': { role: 'backups', effects: ['createPrivateFile', 'writeFileSync'] },
    'config/transfer.ts#exportBytes': { role: 'external-export', effects: ['writeExport'] },
    'integration/agent-row-evidence.ts#saveEvidence': { role: 'agent-evidence', effects: ['atomicWrite'] },
    'integration/doctor.ts#storageDiagnostics': { role: 'probe', effects: ['probeDirectory'] },
    'integration/editor-bootstrap.ts#independentEditor': { role: 'temporary-launch', effects: ['chmodSync', 'mkdtempSync'] },
    'integration/install.ts#changeFiles.run': { role: 'transaction-files', effects: ['rmdirSync'] },
    'integration/launcher.ts#launchEditor': { role: 'editor-bridge', effects: ['durableUnlink'] },
    'integration/mod-ownership.ts#prune': { role: 'transaction-files', effects: ['rmdirSync'] },
    'recovery/files.ts#commit': { role: 'transaction-files', effects: ['storage.remove', 'storage.write'] },
    'recovery/files.ts#recoverFiles': { role: 'transaction-files', effects: ['restoreFileMode', 'rmdirSync', 'storage.remove', 'storage.write'] },
    'recovery/journal.ts#complete': { role: 'transactions', effects: ['durableUnlink'] },
    'recovery/journal.ts#persist': { role: 'transactions', effects: ['atomicWrite'] },

    'sources/automatic-state.ts#writeAutomatic': { role: 'source-state', effects: ['atomicWrite'] },
    'sources/bindings.ts#SourceBindings.reserve': { role: 'source-state', effects: ['atomicWrite'] },
    'sources/job-directory.ts#SourceJobDirectory.constructor.write': { role: 'source-state', effects: ['atomicWrite'] },
    'sources/observations.ts#SourceObservations.publish': { role: 'source-observations', effects: ['writeSourceState'] },
    'sources/service.ts#SourceService.work': { role: 'source-jobs', effects: ['mkdirSync', 'rmdirSync'] },
    'sources/service.ts#SourceService.write': { role: 'source-jobs', effects: ['writeSourceState'] },
    'sources/storage.ts#pruneSourceState': { role: 'source-state', effects: ['unlinkSync'] },
    'sources/storage.ts#writeSourceState': { role: 'source-state', effects: ['atomicWrite'] },

    'runtime/active-subagents.ts#prune': { role: 'active-subagents', effects: ['storage.remove'] },
    'runtime/active-subagents.ts#publish': { role: 'active-subagents', effects: ['atomicWrite'] },
    'runtime/git-display.ts#write': { role: 'git-cache', effects: ['atomicWrite'] },
    'runtime/git.ts#GitCollector.branchDiff': { role: 'git-cache', effects: ['storage.write'] },
    'runtime/git.ts#GitCollector.prune': { role: 'git-cache', effects: ['storage.remove'] },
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
    'runtime/usage-index.ts#UsageIndex.writeBytes': { role: 'usage', effects: ['storage.write'] },
    'runtime/usage-replay.ts#queueReplay': { role: 'usage', effects: ['atomicWrite'] },
    'runtime/usage-replay.ts#updateQueue': { role: 'usage', effects: ['atomicWrite'] },
    'runtime/usage.ts#UsageCollector.replay': { role: 'usage', effects: ['storage.remove'] },
    'runtime/usage.ts#UsageCollector.save': { role: 'usage', effects: ['storage.remove', 'storage.write'] },

    'management/bootstrap.ts#bootstrap': { role: 'temporary-launch', effects: ['chmodSync', 'mkdtempSync'] },
    'management/configuration.ts#saveSnapshot': { role: 'package-state', effects: ['atomicWrite'] },
    'management/execution.ts#detachExecution': { role: 'package-state', effects: ['atomicWrite'] },
    'management/execution.ts#executionWorker': { role: ['package-state', 'editor-reservation'], effects: ['durableUnlink', 'mkdirSync', 'rmdirSync'] },
    'management/execution.ts#startExecution': { role: 'editor-reservation', effects: ['atomicWrite'] },
    'management/execution.ts#writeExecution': { role: 'package-state', effects: ['atomicWrite'] },
    'management/integration-runner.ts#<module>': { role: 'temporary-launch', effects: ['writeFileSync'] },
    'management/integration.ts#refreshIntegration': { role: 'temporary-launch', effects: ['unlinkSync', 'writeFileSync'] },
    'management/mod-transition-runner.ts#<module>': { role: 'temporary-launch', effects: ['writeFileSync'] },
    'management/review-jobs.ts#packageReviewJob': { role: 'temporary-launch', effects: ['atomicWrite'] },
    'management/review-jobs.ts#writeReviewRecord': { role: 'temporary-launch', effects: ['atomicWrite'] },
    'management/service.ts#manage': { role: ['package-state', 'temporary-launch', 'probe'], effects: ['atomicWrite', 'chmodSync', 'mkdtempSync', 'probeStorageDirectories', 'renameSync'] },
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

export function installationWriterErrors(paths: readonly string[], read: SourceReader): string[] {
    const errors: string[] = [];
    for (const path of paths) {
        const file = parse(path, read(path));
        const filesystem = imports(file, ['node:fs', 'fs', 'node:fs/promises', 'fs/promises']);
        const platform = imports(file, ['@fbincon/statusline-platform/files', '@fbincon/statusline-platform/export-target',
            '@fbincon/statusline-platform/file-access', '@fbincon/statusline-platform/file-locations']);
        const relative = posix.relative(posix.dirname(path), CLI_SOURCE + '/sources/storage.js');
        const sourceStorage = imports(file, [relative.startsWith('.') ? relative : './' + relative, '@fbincon/statusline-cli/sources/storage']);
        const visit = (node: ts.Node) => {
            if (ts.isCallExpression(node)) {
                const expression = node.expression;
                const fsName = callName(expression, filesystem);
                const platformName = callName(expression, platform);
                let effect: string | undefined;
                if (fsName && (FILE_OPERATIONS.has(fsName.replace(/Sync$/u, '')) || fsName === 'createWriteStream' ||
                    (fsName === 'open' || fsName === 'openSync') && !readFlags(node.arguments[1]))) effect = fsName;
                else if (platformName && ['atomicWrite', 'createPrivateFile', 'durableUnlink', 'probeDirectory',
                    'probeStorageDirectories', 'restoreFileMode', 'writeExport'].includes(platformName))
                    effect = platformName;
                else if (callName(expression, sourceStorage) === 'writeSourceState') effect = 'writeSourceState';
                else if (ts.isPropertyAccessExpression(expression) && ['write', 'remove'].includes(expression.name.text) &&
                    (ts.isIdentifier(expression.expression) && expression.expression.text === 'io' ||
                        ts.isPropertyAccessExpression(expression.expression) && expression.expression.name.text === 'io'))
                    effect = 'storage.' + expression.name.text;
                if (effect) {
                    const location = path.slice(CLI_SOURCE.length + 1) + '#' + namesAround(node);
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
