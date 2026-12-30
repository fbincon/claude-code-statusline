import { roleRelative } from '@fbincon/statusline-core/config/file-rules';
import * as fs from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicWrite, durableUnlink, isLinkOrReparse, ownedByCurrentUser, privateDirectory, fileIdentity, sameFileIdentity } from '../files.js';
import { guardArtifactPath } from '../file-access.js';
import { processAlive, processToken, processMatches } from '../processes.js';
import { decodeUtf8 } from '../utf8.js';
import { decode, isLosslessNumber, safeInteger } from '@fbincon/statusline-core/json';
import type { LaunchSpec } from '@fbincon/statusline-core/integration/binding';
import { isEditorOutcome, isConfirmedEditorSave, type EditorOutcome } from '@fbincon/statusline-core/terminal/editor-result';
export const RESULT_ENV = 'CLAUDE_STATUSLINE_SLASH_RESULT', DEADLINE_ENV = 'CLAUDE_STATUSLINE_SLASH_DEADLINE_SECONDS';
export const REQUEST_ENV = 'CLAUDE_STATUSLINE_EDITOR_REQUEST', NONCE_ENV = 'CLAUDE_STATUSLINE_EDITOR_NONCE';
export const RESULT_LIMIT = 16 * 1024;
export const DEADLINE_SECONDS = 30 * 60;
export const STARTUP_TIMEOUT_MS = 30_000;
const EXIT_GRACE_MS = 15_000;
const BRIDGE_LAYOUTS = ['legacy', 'current'] as const;
type BridgeLayout = typeof BRIDGE_LAYOUTS[number];
const INVOCATION_NAME = /^invocation-[A-Za-z0-9_.-]+$/u;
const NONCE = /^[0-9a-f-]{36}$/u;
const bridgeRoot = (configDir: string, layout: BridgeLayout) => join(configDir, roleRelative('editor-bridge', layout));
export const LAUNCH_TIMEOUT_MS = STARTUP_TIMEOUT_MS + DEADLINE_SECONDS * 1000 + EXIT_GRACE_MS;
export const HOOK_TIMEOUT_SECONDS = (LAUNCH_TIMEOUT_MS + EXIT_GRACE_MS) / 1000;
export type BridgeResult = EditorOutcome & (
    { schema_version: 1; save_unconfirmed?: never } |
    { schema_version: 2; save_unconfirmed: true }
);
export interface Request {
    schema_version: 1;
    nonce: string;
    parent: number;
    parent_token: string;
    startup: number;
    expires: number;
    configDir: string;
    backend: LaunchSpec;
    cwd: string;
}
export class EditorRevoked extends Error {
    constructor() { super('Editor request revoked or parent identity changed'); this.name = 'EditorRevoked'; }
}
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
function strict(raw: Buffer): unknown {
    function value(input: unknown): unknown {
        if (isLosslessNumber(input))
            return safeInteger(input);
        if (Array.isArray(input))
            return input.map(value);
        if (object(input))
            return Object.fromEntries(Object.entries(input).map(([key, item]) => [key, value(item)]));
        return input;
    }
    return value(decode(decodeUtf8(raw)));
}
export function resultPath(configDir: string, raw: string): string {
    const invocation = dirname(raw), parent = dirname(invocation), root = resolve(configDir);
    if (!isAbsolute(raw) || raw !== resolve(raw) || raw.includes('\0') || basename(raw) !== 'result.json' ||
        !BRIDGE_LAYOUTS.some(layout => parent === bridgeRoot(root, layout)) || !INVOCATION_NAME.test(basename(invocation)))
        throw new Error('Invalid slash TUI result path');
    try {
        guardArtifactPath(root, invocation);
        for (let path = invocation; ; path = dirname(path)) {
            if (!fs.lstatSync(path).isDirectory()) throw new Error('Invalid invocation ancestor: ' + path);
            if (path === root) break;
        }
    } catch (error) {
        throw new Error('Invalid slash TUI result directory', { cause: error });
    }
    const stat = fs.lstatSync(invocation);
    if (!ownedByCurrentUser(stat) || process.platform !== 'win32' && (stat.mode & 0o777) !== 0o700)
        throw new Error('Slash TUI result directory is not private');
    return raw;
}
export function readPrivate(path: string, configDir: string): Buffer {
    resultPath(configDir, join(dirname(path), 'result.json'));
    const before = fs.lstatSync(path, { bigint: true });
    if (!before.isFile() || before.nlink !== 1n || !ownedByCurrentUser(before) || isLinkOrReparse(path) || before.size > RESULT_LIMIT)
        throw new Error('Invalid or oversized invocation file');
    if (process.platform !== 'win32' && (before.mode & 0o777n) !== 0o600n)
        throw new Error('Invocation file is not private');
    const identity = fileIdentity(path, before);
    const fd = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
        const after = fs.fstatSync(fd, { bigint: true });
        if (!after.isFile() || after.nlink !== 1n || !ownedByCurrentUser(after) || !sameFileIdentity(identity, after) || after.size > RESULT_LIMIT)
            throw new Error('Invocation file changed while opening');
        const buffer = Buffer.alloc(RESULT_LIMIT + 1);
        let count = 0, read = 0;
        while (count < buffer.length && (read = fs.readSync(fd, buffer, count, buffer.length - count, null)))
            count += read;
        if (count > RESULT_LIMIT)
            throw new Error('Invocation file exceeds 16 KiB');
        return buffer.subarray(0, count);
    }
    finally {
        fs.closeSync(fd);
    }
}
export function readResult(path: string, configDir: string): BridgeResult {
    const value = strict(readPrivate(path, configDir));
    if (!object(value) || !isEditorOutcome(value.outcome) ||
        typeof value.exit_code !== 'number' || !Number.isInteger(value.exit_code) || value.exit_code < 0 || value.exit_code > 255 ||
        typeof value.message !== 'string' || /[\x00-\x08\x0b-\x1f\x7f]/u.test(value.message))
        throw new Error('Invalid interactive editor result');
    const keys = Object.keys(value).sort().join(',');
    const confirmed = isConfirmedEditorSave(value.outcome);
    const legacy = value.schema_version === 1 && keys === 'exit_code,message,outcome,schema_version';
    const unconfirmed = value.schema_version === 2 && keys === 'exit_code,message,outcome,save_unconfirmed,schema_version' &&
        value.save_unconfirmed === true && !confirmed;
    if (!legacy && !unconfirmed)
        throw new Error('Invalid interactive editor result');
    if ((confirmed || value.outcome === 'cancelled' || value.outcome === 'timed-out') && value.exit_code !== 0)
        throw new Error('Successful result has an abnormal exit');
    return value as unknown as BridgeResult;
}
export function writeResult(path: string, configDir: string, outcome: EditorOutcome): void {
    resultPath(configDir, path);
    const body = json({ schema_version: outcome.save_unconfirmed ? 2 : 1, ...outcome });
    if (Buffer.byteLength(body) > RESULT_LIMIT)
        throw new Error('Interactive result exceeds 16 KiB');
    atomicWrite(path, body);
}
export function deadline(env: NodeJS.ProcessEnv, now = performance.now()): number {
    const raw = env[DEADLINE_ENV] ?? '', seconds = Number(raw);
    if (!raw.trim() || !Number.isFinite(seconds) || seconds <= 0 || seconds > DEADLINE_SECONDS)
        throw new Error('Invalid slash TUI deadline');
    return now + seconds * 1000;
}
export function prepare(configDir: string, backend: LaunchSpec, cwd: string, now = Date.now(), layout: BridgeLayout = 'legacy') {
    const base = bridgeRoot(configDir, layout);
    guardArtifactPath(configDir, base);
    const token = processToken(process.pid);
    if (!token)
        throw new Error('Cannot establish launcher parent identity');
    privateDirectory(base);
    guardArtifactPath(configDir, base);
    cleanupStale(base, now, configDir);
    const directory = fs.mkdtempSync(join(base, 'invocation-'));
    if (process.platform !== 'win32')
        fs.chmodSync(directory, 0o700);
    const request: Request = {
        schema_version: 1,
        nonce: randomUUID(),
        parent: process.pid,
        parent_token: token,
        startup: now + STARTUP_TIMEOUT_MS,
        expires: now + LAUNCH_TIMEOUT_MS,
        configDir, backend, cwd,
    };
    const path = join(directory, 'request.json');
    atomicWrite(path, json(request));
    return { directory, path, request, result: join(directory, 'result.json') };
}

const validPid = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const validToken = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 128;
const validNonce = (value: unknown): value is string => typeof value === 'string' && NONCE.test(value);

function requestRecord(raw: Buffer, configDir: string): Request {
    const value = strict(raw);
    if (!object(value) || Object.keys(value).sort().join(',') !== 'backend,configDir,cwd,expires,nonce,parent,parent_token,schema_version,startup' ||
        value.schema_version !== 1 || !validNonce(value.nonce) || value.configDir !== configDir ||
        typeof value.cwd !== 'string' || !isAbsolute(value.cwd) || !validPid(value.parent) || !validToken(value.parent_token) ||
        typeof value.startup !== 'number' || typeof value.expires !== 'number' ||
        !Number.isFinite(value.startup) || !Number.isFinite(value.expires) || value.startup > value.expires ||
        !object(value.backend) || Object.keys(value.backend).sort().join(',') !== 'args,executable' ||
        typeof value.backend.executable !== 'string' || !Array.isArray(value.backend.args) ||
        value.backend.args.some(arg => typeof arg !== 'string'))
        throw new Error('Invalid editor request');
    return value as unknown as Request;
}

export function requestGuard(configDir: string, path: string, nonce: string, backend: LaunchSpec, now = Date.now()): () => void {
    if (basename(path) !== 'request.json' || !validNonce(nonce))
        throw new Error('Invalid editor request');
    const original = readPrivate(path, configDir), value = requestRecord(original, configDir);
    if (value.nonce !== nonce || value.startup < now || value.expires < now || value.expires - now > LAUNCH_TIMEOUT_MS ||
        value.backend.executable !== backend.executable || JSON.stringify(value.backend.args) !== JSON.stringify(backend.args))
        throw new Error('Expired or mismatched editor request');
    const parent = value.parent, token = value.parent_token;
    const guard = () => {
        try {
            if (readPrivate(path, configDir).equals(original) && processMatches(parent, token))
                return;
        }
        catch { /* Missing and replaced requests revoke the lease. */ }
        throw new EditorRevoked();
    };
    guard();
    const ownToken = processToken(process.pid);
    if (!ownToken)
        throw new Error('Cannot establish editor identity');
    fs.writeFileSync(join(dirname(path), 'started.json'), json({ schema_version: 1, nonce, pid: process.pid, token: ownToken }), { mode: 0o600, flag: 'wx' });
    return guard;
}
export function started(directory: string, configDir: string, nonce: string): {
    pid: number;
    token: string;
} {
    const value = startedRecord(readPrivate(join(directory, 'started.json'), configDir));
    if (value.nonce !== nonce)
        throw new Error('Invalid editor handshake');
    return { pid: value.pid, token: value.token };
}
function startedRecord(bytes: Buffer): { nonce: string; pid: number; token: string } {
    const value = strict(bytes);
    if (!object(value) || Object.keys(value).sort().join(',') !== 'nonce,pid,schema_version,token' ||
        value.schema_version !== 1 || !validNonce(value.nonce) || !validPid(value.pid) || !validToken(value.token))
        throw new Error('Invalid editor handshake');
    return { nonce: value.nonce, pid: value.pid, token: value.token };
}

export function cleanup(directory: string, configDir?: string): void {
    if (configDir !== undefined) resultPath(configDir, join(directory, 'result.json'));
    // Only known files of this invocation are removed. Unknown files and links survive.
    for (const name of ['request.json', 'started.json', 'result.json', 'terminal.command']) {
        const path = join(directory, name);
        try {
            if (!isLinkOrReparse(path) && fs.lstatSync(path).isFile())
                durableUnlink(path);
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
                throw error;
        }
    }
    try {
        fs.rmdirSync(directory);
    }
    catch (error) {
        if (!['ENOTEMPTY', 'EEXIST', 'ENOENT'].includes((error as NodeJS.ErrnoException).code ?? ''))
            throw error;
    }
}
function ownerOfBridge(base: string): string | null {
    for (const layout of BRIDGE_LAYOUTS) {
        let owner = base;
        for (const _part of roleRelative('editor-bridge', layout).split('/')) owner = dirname(owner);
        if (bridgeRoot(owner, layout) === base) return owner;
    }
    return null;
}

export function cleanupStale(base: string, now = Date.now(), configDir = ownerOfBridge(base)): void {
    if (configDir === null || !fs.existsSync(base) || isLinkOrReparse(base))
        return;
    for (const entry of fs.readdirSync(base, { withFileTypes: true }).slice(0, 1024)) {
        const path = join(base, entry.name);
        if (!entry.isDirectory() || !INVOCATION_NAME.test(entry.name) || isLinkOrReparse(path) || now - fs.lstatSync(path).mtimeMs < 86400000)
            continue;
        try {
            const names = fs.readdirSync(path);
            if (names.some(name => !['request.json', 'started.json', 'result.json', 'terminal.command'].includes(name) || isLinkOrReparse(join(path, name)) || !fs.lstatSync(join(path, name)).isFile()))
                continue;
            if (names.includes('request.json')) {
                const request = requestRecord(readPrivate(join(path, 'request.json'), configDir), configDir);
                if (processAlive(request.parent, request.parent_token) !== false)
                    continue;
            }
            if (names.includes('started.json')) {
                const editor = startedRecord(readPrivate(join(path, 'started.json'), configDir));
                if (processAlive(editor.pid, editor.token) !== false)
                    continue;
            }
            // Python invocations predate request.json. An old directory containing
            // only known, regular artifacts remains safe to remove.
            cleanup(path, configDir);
        }
        catch { /* Unverifiable ownership is retained. */ }
    }
}

/** Read-only migration preflight. A timed-out lease is still unsafe to move
 * while its parent or editor is alive or cannot be identified. */
export function assertBridgeQuiescent(configDir: string): void {
    for (const layout of BRIDGE_LAYOUTS) {
        const base = bridgeRoot(configDir, layout);
        guardArtifactPath(configDir, base);
        let entries: fs.Dir;
        try { entries = fs.opendirSync(base); }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
            throw error;
        }
        try {
            for (let count = 0; ; count++) {
                const entry = entries.readSync();
                if (!entry) break;
                if (count >= 1024) throw new Error('Too many editor invocations to verify: ' + base);
                if (!INVOCATION_NAME.test(entry.name)) continue;
                const directory = join(base, entry.name);
                resultPath(configDir, join(directory, 'result.json'));
                const read = (name: string) => {
                    const path = join(directory, name);
                    return fs.lstatSync(path, { throwIfNoEntry: false }) ? readPrivate(path, configDir) : null;
                };
                const rawRequest = read('request.json'), rawEditor = read('started.json');
                const request = rawRequest === null ? null : requestRecord(rawRequest, configDir);
                const editor = rawEditor === null ? null : startedRecord(rawEditor);
                if (!request && !editor || request && editor && request.nonce !== editor.nonce)
                    throw new Error('Cannot verify the editor invocation identity: ' + directory);
                if (request && processAlive(request.parent, request.parent_token) !== false ||
                    editor && processAlive(editor.pid, editor.token) !== false)
                    throw new Error('Editor invocation has no confirmed exit: ' + directory);
            }
        } finally { entries.closeSync(); }
    }
}
