import * as fs from 'node:fs';
import { dirname, join, resolve, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { PACKAGE_NAME } from '@fbincon/statusline-core/release';
import { PackageError, exactVersion, type PackageIdentity } from '@fbincon/statusline-core/management/package';
import { bundledModProtocols, compatibility, LEGACY_370_SHA256, type PackageCompatibility } from '@fbincon/statusline-core/management/compatibility';
import { equalSettings } from '@fbincon/statusline-core/json-equality';
import { which, normalizedPath, resolvedPath, sameLaunchEntry } from './commands.js';
import { runSourceProcess, type SourceProcessOptions, type SourceProcessResult } from './source-process.js';
import { phaseTimer } from './performance.js';
import { readBoundedRegularFile } from './regular-file.js';
import { FILE_RULES } from '@fbincon/statusline-core/config/file-rules';
import { decodeUtf8 } from './utf8.js';
export interface NpmLayout {
    prefix: string;
    root: string;
    bin: string;
    registry: string;
    npmVersion: string;
    cache: string;
}
export interface RegistryPackage {
    version: string;
    registry: string;
    integrity: string;
    nodeEngine: string;
    compatibility: PackageCompatibility;
    legacy: boolean;
}
export const globalPackageRoot = (prefix: string) => join(prefix, process.platform === 'win32' ? 'node_modules' : 'lib/node_modules', PACKAGE_NAME);
export const globalPackageBin = (prefix: string) => join(prefix, process.platform === 'win32' ? 'claude-statusline.cmd' : 'bin/claude-statusline');
export function globalPrefixForRoot(root: string): string | null {
    let prefix = root;
    for (let i = 0; i < (process.platform === 'win32' ? 3 : 4); i++) prefix = dirname(prefix);
    return normalizedPath(globalPackageRoot(prefix)) === normalizedPath(root) ? prefix : null;
}

function localModules(root: string): string | null {
    const modules = dirname(dirname(root));
    return normalizedPath(join(dirname(modules), 'node_modules', PACKAGE_NAME)) === normalizedPath(root) ? modules : null;
}

/** A global prefix and an offline npm install --prefix can both own a
 * retained binding. Do not run it or search arbitrary parent manifests. */
export function boundPackage(entry: string): { prefix: string | null; package: string } | null {
    if (!isAbsolute(entry) || entry !== resolve(entry)) return null;
    const relativeEntry = 'node_modules/@fbincon/statusline-cli/dist/src/entry.js';
    let root = entry;
    for (const _ of relativeEntry.split('/')) root = dirname(root);
    if (normalizedPath(join(root, relativeEntry)) !== normalizedPath(entry)) return null;
    return localModules(root) ? { prefix: globalPrefixForRoot(root), package: root } : null;
}

/** Windows uses the same node_modules layout for local and global installs.
 * Reserve only the product's launcher names in either possible bin folder. */
export function packageLaunchers(root: string): string[] {
    const modules = localModules(root), prefix = globalPrefixForRoot(root);
    const bases: string[] = [];
    if (prefix) bases.push(process.platform === 'win32' ? join(prefix, 'claude-statusline') : globalPackageBin(prefix));
    if (modules && (!prefix || process.platform === 'win32')) bases.push(join(modules, '.bin', 'claude-statusline'));
    return process.platform === 'win32' ? bases.flatMap(path => [path, path + '.cmd', path + '.ps1']) : bases;
}
function readManifest(path: string, maximum = FILE_RULES['npm-manifest'].maxBytes): Record<string, any> {
    try {
        const bytes = readBoundedRegularFile(path, maximum);
        if (!bytes) throw new Error('missing manifest');
        const value: unknown = JSON.parse(decodeUtf8(bytes));
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid manifest');
        return value as Record<string, any>;
    } catch { throw new PackageError('identity'); }
}
/** Authoritative manifest reads run in the independent worker, after bootstrap. */
export function readPackageManifest(root: string): Record<string, any> { return readManifest(join(root, FILE_RULES['npm-manifest'].path)); }
export function verifyArchive(path: string, target: RegistryPackage): Buffer {
    const finish = phaseTimer('package.verify-archive');
    try { return verifyArchiveBytes(path, target); } finally { finish(); }
}
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
function verifyArchiveBytes(path: string, target: RegistryPackage): Buffer {
    let bytes: Buffer | null;
    try { bytes = readBoundedRegularFile(path, MAX_ARCHIVE_BYTES); }
    catch { throw new PackageError('integrity'); }
    if (!bytes || 'sha512-' + createHash('sha512').update(bytes).digest('base64') !== target.integrity ||
        target.legacy && createHash('sha256').update(bytes).digest('hex') !== LEGACY_370_SHA256)
        throw new PackageError('integrity');
    return bytes;
}

interface TarEntry {
    path: string;
    type: string;
    size: number;
    header?: { path?: string };
    extended?: { path?: string };
    body?: Iterable<Uint8Array>;
    on?(event: 'data', read: (value: Buffer) => void): void;
    on?(event: 'end', end: () => void): void;
}
type ListArchive = (input: Iterable<Buffer>, options: { strict: true;
    maxMetaEntrySize: number; onentry(entry: TarEntry): void }) => void;
const MAX_EXPANDED_BYTES = 256 * 1024 * 1024;
const MAX_INVENTORY_BYTES = 8 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 16000;

function npmArchiveReader(entry: string): ListArchive | null {
    try {
        const require = createRequire(entry);
        const library = require.resolve('tar');
        if (!within(library, join(dirname(dirname(entry)), 'node_modules', 'tar'))) return null;
        const reader = require(library);
        // Feed the exact verified snapshot. tar 6.2.1, bundled with npm
        // 10.5.1, can leave a file descriptor open in its large-file list
        // path. On Windows that prevents removal of a cancelled download.
        if (typeof reader.listSync === 'function')
            return (input, options) => reader.listSync({ ...options, input, platform: 'posix' });
        if (typeof reader.list !== 'function') return null;
        return (input, options) => {
            const parser = reader.list({ ...options, sync: true });
            for (const chunk of input) parser.write(chunk);
            parser.end();
        };
    } catch {
        // Some packaged npm distributions resolve dependencies outside npm's
        // own directory. Their normal offline install still validates the archive.
        return null;
    }
}

function* archiveChunks(bytes: Buffer): Iterable<Buffer> {
    const size = 64 * 1024;
    for (let index = 0; index < bytes.length; index += size) yield bytes.subarray(index, index + size);
}

function verifyFirstEntryContents(list: ListArchive, archive: Buffer, target: RegistryPackage, running: PackageIdentity): void {
    const checkedInventory = readBoundedRegularFile(join(running.root, 'candidate.json'), MAX_INVENTORY_BYTES);
    if (!checkedInventory || createHash('sha256').update(checkedInventory).digest('hex') !== running.inventory_sha256)
        throw new PackageError('identity');
    const inventory = JSON.parse(decodeUtf8(checkedInventory)).files;
    if (!inventory || typeof inventory !== 'object' || Array.isArray(inventory) || Object.hasOwn(inventory, 'candidate.json') ||
        typeof inventory['package.json'] !== 'string') throw new PackageError('identity');
    const expected = new Map(Object.entries(inventory));
    const files = new Map<string, string>(), names = new Map<string, { name: string; directory: boolean }>(), listed = new Set<string>();
    const manifestBytes: Buffer[] = [];
    let count = 0, expanded = 0;
    try {
        if (archive.length > MAX_ARCHIVE_BYTES) throw new PackageError('integrity');
        list(archiveChunks(archive), { strict: true, maxMetaEntrySize: 1024 * 1024, onentry(entry) {
            const directory = entry.type === 'Directory';
            if (++count > MAX_ARCHIVE_ENTRIES || !directory && entry.type !== 'File' ||
                !Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > MAX_ARCHIVE_BYTES ||
                (expanded += entry.size) > MAX_EXPANDED_BYTES || directory && entry.size !== 0)
                throw new PackageError('integrity');
            const path = entry.path;
            if (path.length > 4096 || !path.startsWith('package/') ||
                [path, entry.header?.path, entry.extended?.path].some(name => name?.includes('\\')))
                throw new PackageError('integrity');
            const portable = path.slice('package/'.length);
            const name = directory && portable.endsWith('/') ? portable.slice(0, -1) : portable;
            if (listed.has(name)) throw new PackageError('integrity');
            listed.add(name);
            if (directory && name === '') return;
            const parts = name.split('/');
            let parent = '';
            for (const [index, part] of parts.entries()) {
                if (!part || /[:\p{Cc}\p{Cs}]|[. ]$/u.test(part)) throw new PackageError('integrity');
                parent = parent ? parent + '/' + part : part;
                const isDirectory = directory || index < parts.length - 1;
                const normalized = parent.normalize('NFC').toLowerCase(), prior = names.get(normalized);
                if (prior && (prior.name !== parent || prior.directory !== isDirectory)) throw new PackageError('integrity');
                names.set(normalized, { name: parent, directory: isDirectory });
            }
            if (directory) return;
            if (name === 'package.json' && entry.size > 1024 * 1024 ||
                name === 'candidate.json' && entry.size > MAX_INVENTORY_BYTES)
                throw new PackageError('integrity');
            const hash = createHash('sha256');
            const read = (chunk: Uint8Array) => {
                hash.update(chunk);
                if (name === 'package.json') manifestBytes.push(Buffer.from(chunk));
            };
            const finish = () => files.set(name, hash.digest('hex'));
            if (entry.body) {
                for (const chunk of entry.body) read(chunk);
                finish();
            } else if (entry.on) {
                entry.on('data', read);
                entry.on('end', finish);
            } else {
                throw new PackageError('integrity');
            }
        } });
    } catch {
        throw new PackageError('integrity');
    }
    if (files.get('candidate.json') !== running.inventory_sha256)
        throw new PackageError('first_entry_registry_build');
    files.delete('candidate.json');
    if (files.size !== expected.size || [...expected].some(([name, hash]) => files.get(name) !== hash))
        throw new PackageError('integrity');
    const manifest = JSON.parse(decodeUtf8(Buffer.concat(manifestBytes)));
    if (manifest?.name !== PACKAGE_NAME || manifest.version !== target.version ||
        manifest.bin?.['claude-statusline'] !== 'bin/claude-statusline.js' || manifest.engines?.node !== target.nodeEngine ||
        !equalSettings(compatibility(manifest.statuslineCompatibility, target.version), target.compatibility))
        throw new PackageError('identity');
}

export function within(path: string, root: string): boolean { const normalized = resolvedPath(path), base = resolvedPath(root); return normalized === base || normalized.startsWith(base + (process.platform === 'win32' ? '\\' : '/')); }
export function productRoot(start: string): string | null {
    for (let root = dirname(start), n = 0; n < 12; n++, root = dirname(root)) {
        try {
            if (JSON.parse(fs.readFileSync(join(root, 'package.json'), 'utf8')).name === PACKAGE_NAME)
                return fs.realpathSync.native(root);
        }
        catch { /* Continue to the enclosing public package. */ }
        if (dirname(root) === root)
            break;
    }
    return null;
}
export function productIdentity(root: string, prefix = ''): PackageIdentity | null {
    if (!fs.existsSync(root))
        return null;
    try {
        if (fs.lstatSync(root).isSymbolicLink())
            throw new Error('linked product');
        // Preliminary identity is also used before the bootstrap copy. Do not
        // load the installed native adapter here; the worker verifies manifests.
        const manifest = JSON.parse(fs.readFileSync(join(root, 'package.json'), 'utf8'));
        if (manifest.name !== PACKAGE_NAME || !exactVersion(manifest.version) || manifest.bin?.['claude-statusline'] !== 'bin/claude-statusline.js')
            throw new Error('identity');
        const entry = join(root, 'node_modules/@fbincon/statusline-cli/dist/src/entry.js');
        const inventoryBytes = fs.readFileSync(join(root, 'candidate.json'));
        const inventory = JSON.parse(inventoryBytes.toString('utf8'));
        if (inventory.name !== PACKAGE_NAME || inventory.version !== manifest.version || inventory.application_version !== manifest.version)
            throw new Error('inventory');
        for (const file of ['bin/claude-statusline.js', 'node_modules/@fbincon/statusline-cli/dist/src/entry.js', 'node_modules/@fbincon/statusline-core/dist/src/release.js']) {
            if (fs.lstatSync(join(root, file)).isSymbolicLink() || createHash('sha256').update(fs.readFileSync(join(root, file))).digest('hex') !== inventory.files?.[file])
                throw new Error('bytes');
        }
        return { version: manifest.version, root: fs.realpathSync.native(root), entry: fs.realpathSync.native(entry), prefix, integrity: null, registry: null, inventory_sha256: createHash('sha256').update(inventoryBytes).digest('hex') };
    }
    catch {
        throw new PackageError('identity');
    }
}
/** Skip only this verified origin's npm-exec shim and continue the PATH lookup. */
export function persistentStatuslineEntry(origin: PackageIdentity, cache: string, environment: NodeJS.ProcessEnv): string | null {
    const modules = dirname(dirname(origin.root)), run = dirname(modules);
    if (normalizedPath(dirname(run)) !== normalizedPath(join(cache, '_npx')) ||
        normalizedPath(origin.root) !== normalizedPath(join(run, 'node_modules', PACKAGE_NAME))) {
        return which('claude-statusline', environment);
    }
    const bin = normalizedPath(join(modules, '.bin'));
    const launch = { executable: process.execPath, args: [origin.entry] };
    return which('claude-statusline', environment, path =>
        normalizedPath(resolvedPath(dirname(path))) !== bin || !sameLaunchEntry(path, launch));
}
export function npmEntry(environment: NodeJS.ProcessEnv = process.env): string {
    const found = which('npm', environment);
    const choices = [environment.npm_execpath, found && resolvedPath(found), found && join(dirname(found), 'node_modules/npm/bin/npm-cli.js'),
        join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'), join(dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js')];
    for (const path of choices)
        if (path) {
            try {
                const actual = fs.realpathSync.native(path);
                if (actual.endsWith('npm-cli.js') && JSON.parse(fs.readFileSync(join(dirname(actual), '../package.json'), 'utf8')).name === 'npm')
                    return actual;
            }
            catch { /* Try another standard npm installation. Never execute a batch shim. */ }
        }
    throw new PackageError('npm_missing');
}
function reportedPrefix(value: string): string {
    if (!isAbsolute(value) || /[\0\r\n]/u.test(value))
        throw new PackageError('prefix');
    return resolvedPath(value);
}
/** Local npm configuration only. Editor status has a synchronous, bounded
 * inspection contract; version queries still run in their independent worker. */
export function npmDefaultPrefix(environment: NodeJS.ProcessEnv = process.env): string | null {
    try {
        const result = spawnSync(process.execPath, [npmEntry(environment), 'prefix', '--global'], {
            env: { ...environment, npm_config_update_notifier: 'false', npm_config_logs_max: '0' },
            encoding: 'utf8', timeout: 3000, maxBuffer: 65536, stdio: ['ignore', 'pipe', 'ignore'],
            shell: false, windowsHide: true,
        });
        return result.status === 0 ? reportedPrefix(result.stdout.trim()) : null;
    } catch {
        return null;
    }
}
export function writablePrefix(prefix: string): void {
    let parent = prefix;
    while (!fs.existsSync(parent) && parent !== dirname(parent))
        parent = dirname(parent);
    try {
        if (!fs.statSync(parent).isDirectory())
            throw new Error();
        fs.accessSync(parent, fs.constants.W_OK | (process.platform === 'win32' ? 0 : fs.constants.X_OK));
    }
    catch {
        throw new PackageError('permissions');
    }
}
export class Npm {
    readonly entry: string;
    onProcess?: (pid: number | null) => void;
    constructor(readonly environment: NodeJS.ProcessEnv = process.env, readonly runner: (options: SourceProcessOptions) => Promise<SourceProcessResult> = runSourceProcess, entry?: string, readonly signal?: AbortSignal) { this.entry = entry ?? npmEntry(environment); }
    async run(args: readonly string[], cwd = process.cwd(), timeoutMs = 30000, observeProcess = true): Promise<string> {
        const finish = phaseTimer('npm.' + (['prefix', 'root', '--version', 'config', 'view', 'pack', 'install'].includes(args[0]!) ? args[0] : 'command'));
        try {
        const result = await this.runner({ executable: process.execPath, args: [this.entry, ...args], cwd, input: '', timeoutMs, signal: this.signal, onProcess: observeProcess ? this.onProcess : undefined,
            environment: { ...this.environment, npm_config_update_notifier: 'false', npm_config_audit: 'false', npm_config_fund: 'false',
                ...(observeProcess ? {} : { npm_config_logs_max: '0' }) } });
        if (result.reason !== 'completed') {
            // npm's --json failure object has a stable code. Never forward its
            // free-form detail, which can contain private registry information.
            let code: unknown;
            try {
                code = JSON.parse(result.stdout)?.error?.code;
            }
            catch { /* Not JSON. */ }
            if (code === 'EINTEGRITY')
                throw new PackageError('integrity');
            throw new PackageError(result.reason === 'cancelled' ? 'interrupted' : result.reason === 'timeout' ? 'timeout' : 'npm_failed');
        }
        return result.stdout.trim();
        } finally { finish(); }
    }
    async layout(explicit?: string): Promise<NpmLayout> {
        const prefix = explicit === undefined ? await this.defaultPrefix() : resolvedPath(explicit);
        if (!isAbsolute(prefix) || /[\0\r\n]/u.test(prefix))
            throw new PackageError('prefix');
        // npm invocations share configuration/cache initialization. Serialize
        // preflight, including the native Windows process supervisor startup.
        const moduleRoot=await this.run(['root', '--global', '--prefix', prefix]);
        const npmVersion=await this.run(['--version']);
        let configuration: unknown;
        try { configuration = JSON.parse(await this.run(['config', 'list', '--json'])); }
        catch (error) { if (error instanceof PackageError) throw error; throw new PackageError('metadata'); }
        if (!configuration || typeof configuration !== 'object' || Array.isArray(configuration)) throw new PackageError('metadata');
        const config = configuration as Record<string, unknown>;
        const scoped = config['@fbincon:registry'], cache = config.cache;
        const registry = scoped && scoped !== 'undefined' && scoped !== 'null' ? scoped : config.registry;
        if (typeof registry !== 'string') throw new PackageError('registry');
        if (typeof cache !== 'string') throw new PackageError('prefix');
        try {
            const url = new URL(registry);
            if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
                throw new Error();
        }
        catch {
            throw new PackageError('registry');
        }
        if (!isAbsolute(moduleRoot) || /[\0\r\n]/u.test(moduleRoot))
            throw new PackageError('prefix');
        const expected = process.platform === 'win32' ? join(prefix, 'node_modules') : join(prefix, 'lib/node_modules');
        if (resolvedPath(moduleRoot) !== resolvedPath(expected))
            throw new PackageError('prefix');
        if (!isAbsolute(cache) || within(prefix, cache))
            throw new PackageError('prefix');
        return { prefix, root: join(moduleRoot, PACKAGE_NAME), bin: join(prefix, process.platform === 'win32' ? 'claude-statusline.cmd' : 'bin/claude-statusline'), registry, npmVersion, cache: resolvedPath(cache) };
    }
    async defaultPrefix(): Promise<string> {
        // Prefix discovery is read-only and independent of an already
        // retained package operation or its executor observation.
        return reportedPrefix(await this.run(['prefix', '--global'], process.cwd(), 10000, false));
    }
    async verify(identity: PackageIdentity, bin?: string): Promise<void> {
        if (bin && !sameLaunchEntry(bin, { executable: process.execPath, args: [identity.entry] }))
            throw new PackageError('identity');
        const result = await this.runner({ executable: process.execPath, args: [identity.entry, '--version'], cwd: identity.root, input: '', timeoutMs: 10000, signal: this.signal, environment: this.environment });
        if (result.reason !== 'completed' || result.stdout.trim() !== 'claude-statusline ' + identity.version)
            throw new PackageError('identity');
    }
    async install(version: string, layout: NpmLayout): Promise<void> {
        if (!exactVersion(version))
            throw new PackageError('version');
        await this.run(['install', '--global', '--prefix', layout.prefix, '--registry', layout.registry, '--ignore-scripts', '--bin-links=true', '--no-audit', '--no-fund', PACKAGE_NAME + '@' + version], process.cwd(), 180000);
    }
    async metadata(selector: string, layout: NpmLayout): Promise<RegistryPackage> {
        if (!exactVersion(selector) && !['latest', 'beta'].includes(selector))
            throw new PackageError('version');
        let value: any;
        try {
            value = JSON.parse(await this.run(['view', PACKAGE_NAME + '@' + selector, '--json', '--registry', layout.registry]));
        }
        catch (error) {
            if (error instanceof PackageError)
                throw error;
            throw new PackageError('metadata');
        }
        if (!value || Array.isArray(value) || value.name !== PACKAGE_NAME || !exactVersion(value.version) || exactVersion(selector) && value.version !== selector ||
            typeof value.dist?.integrity !== 'string' || !/^sha512-[A-Za-z0-9+/]{86}==$/u.test(value.dist.integrity) || typeof value.engines?.node !== 'string' || value.engines.node.length > 256 || /[\p{Cc}\p{Cs}]/u.test(value.engines.node))
            throw new PackageError('metadata');
        if (value.version === '3.7.0' && value.statuslineCompatibility !== undefined)
            throw new PackageError('metadata');
        return { version: value.version, registry: layout.registry, integrity: value.dist.integrity, nodeEngine: value.engines.node,
            compatibility: compatibility(value.statuslineCompatibility, value.version), legacy: value.version === '3.7.0' };
    }
    async download(target: RegistryPackage, directory: string): Promise<string> {
        fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
        let result: any;
        try {
            result = JSON.parse(await this.run(['pack', PACKAGE_NAME + '@' + target.version, '--json', '--ignore-scripts', '--registry', target.registry, '--pack-destination', directory], directory, 180000));
        }
        catch (error) {
            if (error instanceof PackageError)
                throw error;
            throw new PackageError('metadata');
        }
        const filename = PACKAGE_NAME.replace('@', '').replace('/', '-') + '-' + target.version + '.tgz';
        if (!Array.isArray(result) || result.length !== 1 || result[0]?.filename !== filename)
            throw new PackageError('metadata');
        const path = join(directory, filename);
        verifyArchive(path, target);
        return path;
    }
    async installArchive(archive: string, prefix: string): Promise<void> {
        await this.run(['install', '--global', '--prefix', prefix, '--offline', '--ignore-scripts', '--bin-links=true', '--engine-strict=true', '--no-audit', '--no-fund', archive], dirname(archive), 180000);
    }
    async nodeCompatible(range: string): Promise<boolean> {
        const program = "const {createRequire}=require('node:module');const semver=createRequire(process.argv[1])('semver');process.stdout.write(String(!!semver.validRange(process.argv[2]) && semver.satisfies(process.versions.node,process.argv[2])));";
        const result = await this.runner({ executable: process.execPath, args: ['-e', program, this.entry, range], cwd: dirname(this.entry), input: '', timeoutMs: 10000, environment: this.environment, signal: this.signal });
        if (result.reason !== 'completed' || !['true', 'false'].includes(result.stdout))
            throw new PackageError('compatibility_unknown');
        return result.stdout === 'true';
    }
    /** Compare exact archive contents on the review path without installing or
     * executing them. A verified archive still goes through offline staging
     * after approval, including verification of npm's actual launcher. */
    reviewFirstEntryArchive(archive: Buffer, target: RegistryPackage, running: PackageIdentity): boolean {
        const list = npmArchiveReader(this.entry);
        if (!list) return false;
        verifyFirstEntryContents(list, archive, target, running);
        return true;
    }
    async validateStaged(prefix: string, target: RegistryPackage): Promise<PackageIdentity> {
        const root = globalPackageRoot(prefix), identity = productIdentity(root, prefix);
        if (!identity || identity.version !== target.version)
            throw new PackageError('identity');
        const manifest = readPackageManifest(root);
        if (manifest.engines?.node !== target.nodeEngine || !equalSettings(compatibility(manifest.statuslineCompatibility, target.version), target.compatibility) || (manifest.statuslineCompatibility === undefined) !== target.legacy)
            throw new PackageError('identity');
        if (target.compatibility.agent_rows_protocol === undefined && fs.existsSync(join(root, 'node_modules/@fbincon/statusline-cli/resources/statusline-agent-rows')))
            throw new PackageError('identity');
        for (const [name, protocol] of Object.entries(bundledModProtocols(target.compatibility))) {
            const resources = join(root, 'node_modules/@fbincon/statusline-cli/resources', name);
            const descriptor = readManifest(join(resources, 'resource-manifest.json'));
            if (descriptor.backend_version !== target.version || descriptor.mod_version !== target.version || descriptor.protocol_version !== protocol ||
                !descriptor.files || typeof descriptor.files !== 'object' || Array.isArray(descriptor.files))
                throw new PackageError('identity');
            if (name === 'statusline-agent-rows') {
                const inventory = readManifest(join(root, 'candidate.json'), 64 * 1024 * 1024);
                const prefix = 'node_modules/@fbincon/statusline-cli/resources/' + name + '/';
                const packaged = Object.fromEntries(Object.entries(inventory.files).filter(([file]) =>
                    file.startsWith(prefix) && file !== prefix + 'resource-manifest.json'
                ).map(([file, hash]) => [file.slice(prefix.length), hash]));
                const plugin = readManifest(join(resources, '.claude-plugin/plugin.json'));
                const hooks = readManifest(join(resources, 'hooks/hooks.json'));
                if (!equalSettings(packaged, descriptor.files) || plugin.name !== name || plugin.version !== target.version || !Object.hasOwn(descriptor.files, '.claude-plugin/plugin.json') ||
                    !Object.hasOwn(descriptor.files, 'hooks/hooks.json') || !Array.isArray(hooks.modules) || !hooks.modules.length ||
                    !hooks.modules.every((entry: unknown) => typeof entry === 'string' && entry.startsWith('./') && Object.hasOwn(descriptor.files, 'hooks/' + entry.slice(2))))
                    throw new PackageError('identity');
            }
            for (const [file, hash] of Object.entries(descriptor.files)) {
                if (file.startsWith('/') || file.includes('\\') || file.split('/').some(part => !part || part === '..' || part === '.') || typeof hash !== 'string' || !/^[a-f0-9]{64}$/u.test(hash))
                    throw new PackageError('identity');
                const bytes = readBoundedRegularFile(join(resources, file), 64 * 1024 * 1024);
                if (!bytes || createHash('sha256').update(bytes).digest('hex') !== hash)
                    throw new PackageError('identity');
            }
        }
        await this.verify(identity, globalPackageBin(prefix));
        return { ...identity, integrity: target.integrity, registry: target.registry };
    }
}
