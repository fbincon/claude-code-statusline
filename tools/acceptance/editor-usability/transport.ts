/** Loaded with node --import only inside an installed editor acceptance fixture. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PreviewResult, ProfileCollection } from '@fbincon/statusline-core/contracts/ui';

export const dropBeforeApplyFile = 'editor-audit-drop-before-apply';
export const dropApplyReplyFile = 'editor-audit-drop-apply';
export const beforeProjectReadFile = 'editor-audit-before-project-read.json';

export interface EditorRequest {
    operation: string | null;
    phase: string;
    status?: number;
    payload?: Record<string, any>;
    result?: any;
    error_code?: string;
    sample?: { main: string[]; subagents: string[] };
}

function consume(path: string): boolean {
    try { renameSync(path, path + '.used'); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}

/** A second process completes its real transaction before allowing the editor's read. */
function beforeProjectRead(config: string, bin: string, path: string, target: { kind: string; path?: string } | undefined,
    record: (event: EditorRequest) => void): boolean {
    const marker = join(config, beforeProjectReadFile);
    if (target?.kind !== 'project' || !existsSync(marker)) return false;
    const { root, expectedProfile, rebindTo, failRead } = JSON.parse(readFileSync(marker, 'utf8'));
    if (target.path !== root || !existsSync(path)) return false;
    const library = () => JSON.parse(readFileSync(path, 'utf8')) as ProfileCollection;
    const current = (collection: ProfileCollection) => {
        const id = collection.bindings.find(binding => binding.root === root)?.profile_id;
        const name = collection.profiles.find(profile => profile.id === id)?.name;
        return { id, name };
    };
    const beforeLibrary = library(), before = current(beforeLibrary);
    if (before.name !== expectedProfile || !consume(marker)) return false;
    const argv = rebindTo ? [bin, 'config', '--config-dir', config, 'project', 'bind', root, rebindTo, '--overwrite', '--json'] : [];
    const env = { ...process.env };
    delete env.NODE_OPTIONS;
    delete env.STATUSLINE_EDITOR_PROBE_ENTRY;
    const child = rebindTo ? spawnSync(process.execPath, argv, { encoding: 'utf8', env, timeout: 30000 }) : null;
    const afterLibrary = library(), after = current(afterLibrary), exitCode = child?.status ?? null;
    writeFileSync(marker + '.result.json', JSON.stringify({ root, before, after, beforeLibrary, afterLibrary,
        exitCode, argv, stderr: child?.stderr ?? '', error: child?.error?.message ?? null }, null, 2) + '\n', { mode: 0o600 });
    if (child) {
        record({ operation: 'project-bind', phase: 'concurrent-bind', status: exitCode ?? undefined, payload: { root, before, after } });
        assert.equal(exitCode, 0, 'The independent installed CLI could not rebind the project: ' + child.stderr);
        assert.equal(after.name, rebindTo);
    }
    return failRead === true;
}

const entry = process.env.STATUSLINE_EDITOR_PROBE_ENTRY;
const configDir = process.env.CLAUDE_CONFIG_DIR;
const invoked = process.argv[1] ?? '';
const worker = basename(invoked) === 'editor-worker-entry.js' || basename(invoked) === 'observation-worker.js';
const command = worker ? basename(invoked) : process.argv[2];
if (entry && configDir && (command === 'ui' || command === 'configure' || worker)) {
    const log = join(configDir, 'backend.jsonl');
    const record = (event: EditorRequest) => appendFileSync(log, JSON.stringify({ ...event, command, pid: process.pid }) + '\n');
    const bin = process.env.STATUSLINE_EDITOR_PROBE_BIN!;
    const src = worker ? dirname(dirname(invoked)) : dirname(entry);
    const { ConfigurationProtocol } = await import(pathToFileURL(join(src, 'ui/protocol.js')).href);
    const layoutModule = join(src, 'config/layout.js');
    const profiles = existsSync(layoutModule)
        ? (await import(pathToFileURL(layoutModule).href)).rolePath(configDir, 'profiles')
        : join(configDir, 'claude-statusline-profiles.json');
    const handle = ConfigurationProtocol.prototype.handle;
    const auditPresets = process.env.STATUSLINE_EDITOR_PROBE_PRESETS === '1';
    const auditPreviews = auditPresets || process.env.STATUSLINE_EDITOR_PROBE_PREVIEWS === '1';
    const auditStorage = process.env.STATUSLINE_EDITOR_PROBE_STORAGE === '1';
    const auditDiagnosis = process.env.STATUSLINE_EDITOR_PROBE_DIAGNOSIS === '1';
    ConfigurationProtocol.prototype.handle = function (input: string, diagnostics?: (error: unknown) => void) {
        const { operation, payload } = JSON.parse(input);
        const storage = auditStorage && ['storage_inventory', 'storage_cleanup', 'backup_review', 'backup_restore'].includes(operation);
        const diagnosis = auditDiagnosis && operation === 'diagnose_file';
        const detailed = storage || ['apply', 'read', 'profiles_apply', 'sources_apply', 'source_review', 'source_draft', 'source_context', 'task_details'].includes(operation);
        const preset = auditPresets && operation === 'preset', preview = auditPreviews && operation === 'preview';
        record({ operation, phase: 'request', ...((detailed || preset) && { payload }) });
        if (operation === 'read' && beforeProjectRead(configDir, bin, profiles, payload?.target, record)) {
            record({ operation, phase: 'project-read-dropped' });
            return { status: 2, response: null };
        }
        if (operation === 'apply' && consume(join(configDir, dropBeforeApplyFile))) {
            record({ operation, phase: 'request-dropped' });
            return { status: 2, response: null };
        }
        const returned = handle.call(this, input, diagnostics);
        const result = returned.response?.result;
        let sample: EditorRequest['sample'];
        if (preview && returned.status === 0 && result) {
            const previewResult = result as PreviewResult;
            const lines = (rows: PreviewResult['main']) => rows.map(row => row.map(span => span.text).join(''));
            sample = { main: lines(previewResult.main), subagents: lines(previewResult.subagents) };
        }
        record({ operation, phase: 'complete', status: returned.status, ...((detailed || preset || diagnosis) && { result }),
            ...((preview || preset || storage && operation === 'storage_inventory') && { payload }), ...(sample && { sample }),
            ...(diagnosis && { payload: { scope: payload?.scope, width: payload?.width } }),
            ...(storage && returned.response?.error && { error_code: returned.response.error.code }) });
        if (operation === 'apply' && returned.status === 0 && consume(join(configDir, dropApplyReplyFile))) {
            record({ operation, phase: 'reply-dropped' });
            return { ...returned, response: null };
        }
        return returned;
    };
}
