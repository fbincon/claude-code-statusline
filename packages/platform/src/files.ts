import * as fs from 'node:fs';
import { dirname, basename, join, resolve, toNamespacedPath } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PRIVATE_DIRECTORY_MODE, PRIVATE_FILE_MODE } from '@fbincon/statusline-core/config/file-rules';
import { nativeApi, nativeFunction, winError } from './native.js';

export class FileChangedError extends Error {
  constructor(message = 'file_changed') { super(message); this.name = 'FileChangedError'; }
}

export class FileLockBusyError extends Error {
  constructor(message = 'File lock is busy') { super(message); this.name = 'FileLockBusyError'; }
}

export type FileIdentity = Pick<fs.BigIntStats, 'dev' | 'ino'>;

function windowsHandleIdentity(handle: unknown, kind: 'file' | 'directory' = 'file'): FileIdentity & { nlink: bigint } {
  // BY_HANDLE_FILE_INFORMATION consists entirely of 32-bit fields.
  const info = Buffer.alloc(52);
  if (!nativeFunction('kernel32.dll', 'bool GetFileInformationByHandle(void *handle, _Out_ void *info)')(handle, info)) throw winError('GetFileInformationByHandle');
  const attributes = info.readUInt32LE(0);
  if (attributes & 0x400 || Boolean(attributes & 0x10) !== (kind === 'directory'))
    throw new Error('Unexpected file type or reparse point while checking identity');
  return {
    dev: BigInt(info.readUInt32LE(28)),
    ino: BigInt(info.readUInt32LE(44)) << 32n | BigInt(info.readUInt32LE(48)),
    nlink: BigInt(info.readUInt32LE(40)),
  };
}

/** Older Windows libuv reports a 64-bit path volume serial but a 32-bit fd
 * serial. Match the low 32 bits, as current libuv does, without rounding IDs
 * through number. POSIX device identifiers retain all their bits. */
export function sameFileIdentity(left: Pick<fs.BigIntStats, 'dev' | 'ino'>, right: Pick<fs.BigIntStats, 'dev' | 'ino'>, windows = process.platform === 'win32'): boolean {
  return left.ino === right.ino && (windows
    ? BigInt.asUintN(32, left.dev) === BigInt.asUintN(32, right.dev)
    : left.dev === right.dev);
}

/** Node 24.0.0/libuv 1.50 can return dev=0 for Windows path stats. Obtain
 * the volume serial from a no-follow native handle instead of accepting an
 * unknown device. Its file index must still match the preceding lstat. */
export function fileIdentity(path: string, stat: Pick<fs.BigIntStats, 'dev' | 'ino'>,
  kind: 'file' | 'directory' = 'file'): Pick<fs.BigIntStats, 'dev' | 'ino'> {
  if (process.platform !== 'win32') return stat;
  const h = nativeFunction('kernel32.dll', 'void *CreateFileW(const char16_t *path, uint32_t access, uint32_t share, void *security, uint32_t disposition, uint32_t flags, void *template)')(
    toNamespacedPath(resolve(path)), 0x80, 7, null, 3, 0x02200000, null);
  if (!h || nativeApi().address(h) === 0xffffffffffffffffn) throw winError('CreateFileW');
  try {
    const identity = windowsHandleIdentity(h, kind);
    if (identity.ino !== stat.ino) throw new FileChangedError('File changed while checking identity');
    return { dev: identity.dev, ino: identity.ino };
  } finally { nativeFunction('kernel32.dll', 'bool CloseHandle(void *handle)')(h); }
}

/** Windows applies filesystem access through its ACL checks. */
export function ownedByCurrentUser(stat: { uid: number | bigint }): boolean {
  return process.platform === 'win32' || Number(stat.uid) === process.geteuid!();
}

function ensureDirectory(path: string, owned: boolean): void {
  let entry = fs.lstatSync(path, { throwIfNoEntry: false });
  if (!entry) {
    fs.mkdirSync(path, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
    entry = fs.lstatSync(path);
  }
  if (!entry.isDirectory() || isLinkOrReparse(path, entry) || (owned && !ownedByCurrentUser(entry)))
    throw new Error('Unsafe directory: ' + path);
}

/** Create private storage without rewriting the mode of an existing directory. */
export function privateDirectory(path: string): void {
  ensureDirectory(path, true);
}

export function isLinkOrReparse(path: string, entry?: Pick<fs.Stats, 'isSymbolicLink'>): boolean {
  try {
    if (entry?.isSymbolicLink()) return true;
    // Let lstat reject invalid strings before passing them to a NUL-terminated
    // Windows API. A caller-supplied observation keeps its existing handling.
    if (process.platform === 'win32' && (entry !== undefined || !path.includes('\0'))) {
      // GetFileAttributesW reads a symbolic link's own attributes. A successful
      // lookup covers the ordinary path without a second filesystem query.
      const attr = nativeFunction('kernel32.dll', 'uint32_t GetFileAttributesW(const char16_t *path)')(toNamespacedPath(resolve(path)));
      if (attr !== 0xffffffff) return Boolean(attr & 0x400);
      // Loss of a previously observed entry is unsafe. For a fresh path,
      // lstat distinguishes a missing entry from a lookup error.
      if (entry !== undefined) return true;
    }
    return entry === undefined && fs.lstatSync(path).isSymbolicLink();
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  return false;
}
const held = new Set<string>();
export function lock(path: string, nonBlocking = false): () => void {
  return trackedLock(path, nonBlocking);
}

function trackedLock(path: string, nonBlocking: boolean, readOnly?: FileIdentity): () => void {
  const key = process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
  if (held.has(key)) {
    if (readOnly) throw new FileLockBusyError();
    throw new Error('Recursive acquisition of a synchronous file lock');
  }
  const release = acquire(path, nonBlocking, readOnly);
  held.add(key);
  let active = true;
  return () => { if (active) { active = false; try { release(); } finally { held.delete(key); } } };
}

export function withLock<T>(path: string, action: () => T, nonBlocking = false): T {
  const release = lock(path, nonBlocking);
  try { return synchronousResult(action()); } finally { release(); }
}

function synchronousResult<T>(result: T): T {
  if (result !== null && typeof result === 'object' && 'then' in result) throw new TypeError('File lock callbacks must be synchronous');
  return result;
}

function safeFileStat(stat: fs.BigIntStats): boolean {
  return stat.isFile() && stat.nlink === 1n && ownedByCurrentUser(stat);
}

function safeFileTarget(path: string, message: string): fs.BigIntStats | undefined {
  const stat = fs.lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (stat && (!safeFileStat(stat) || isLinkOrReparse(path, stat)))
    throw new Error(message);
  return stat;
}

function assertCurrentLock(path: string, identity: FileIdentity): void {
  const current = existingLockIdentity(path);
  if (!current || !sameFileIdentity(identity, current)) throw new FileChangedError();
}

function acquire(path: string, nonBlocking: boolean, readOnly?: FileIdentity): () => void {
  if (!readOnly) ensureDirectory(dirname(path), false);
  const before = readOnly ?? existingLockIdentity(path);
  if (process.platform === 'win32') {
    const h = nativeFunction('kernel32.dll', 'void *CreateFileW(const char16_t *path, uint32_t access, uint32_t share, void *security, uint32_t disposition, uint32_t flags, void *template)')(
      toNamespacedPath(resolve(path)), readOnly ? 0x80000000 : 0xc0000000, 7, null, readOnly ? 3 : 4, 0x00200080, null);
    if (!h || nativeApi().address(h) === 0xffffffffffffffffn) {
      const error = winError('CreateFileW');
      if (readOnly && (error as { winerror?: number }).winerror === 32) throw new FileLockBusyError();
      throw error;
    }
    const close = () => { nativeFunction('kernel32.dll', 'bool CloseHandle(void *handle)')(h); };
    // Same byte-range namespace as Python's msvcrt.locking, including empty files.
    try {
      const opened = windowsHandleIdentity(h);
      if (opened.nlink !== 1n) throw new Error('Unsafe lock target');
      if (before && !sameFileIdentity(before, opened)) throw new FileChangedError();
      const flags = (readOnly ? 0 : 2) | (nonBlocking ? 1 : 0);
      if (!nativeFunction('kernel32.dll', 'bool LockFileEx(void *handle, uint32_t flags, uint32_t reserved, uint32_t low, uint32_t high, _Inout_ void *overlapped)')(h, flags, 0, 1, 0, Buffer.alloc(32))) {
        const error = winError('LockFileEx');
        const winerror = (error as { winerror?: number }).winerror;
        if (nonBlocking && winerror === 33)
          throw readOnly ? new FileLockBusyError() : Object.assign(new FileLockBusyError(error.message), { winerror });
        throw error;
      }
      if (!readOnly) assertCurrentLock(path, opened);
      return close;
    } catch (error) { close(); throw error; }
  }
  const flags = readOnly ? fs.constants.O_RDONLY : fs.constants.O_CREAT | fs.constants.O_RDWR;
  const fd = fs.openSync(path, flags | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK, PRIVATE_FILE_MODE);
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (!safeFileStat(opened)) throw new Error('Unsafe lock target');
    if (before && !sameFileIdentity(before, opened)) throw new FileChangedError();
    const flock = nativeFunction(process.platform === 'darwin' ? '/usr/lib/libSystem.B.dylib' : 'libc.so.6', 'int flock(int fd, int op)');
    if (flock(fd, (readOnly ? 1 : 2) | (nonBlocking ? 4 : 0))) {
      const api = nativeApi();
      if (nonBlocking && api.errno() === api.os.errno.EWOULDBLOCK)
        throw new FileLockBusyError(readOnly ? undefined : 'flock failed');
      throw new Error('flock failed');
    }
    if (!readOnly) assertCurrentLock(path, opened);
    return () => fs.closeSync(fd);
  } catch (error) { fs.closeSync(fd); throw error; }
}

function existingLockIdentity(path: string): FileIdentity | null {
  const stat = safeFileTarget(path, 'Unsafe lock target');
  return stat ? fileIdentity(path, stat) : null;
}

export function sharedLockIfPresent(path: string): (() => void) | null {
  for (const delay of [0, 5, 15]) {
    if (delay) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
    const identity = existingLockIdentity(path);
    if (!identity) return null;
    try {
      const release = trackedLock(path, true, identity);
      return () => {
        try { assertCurrentLock(path, identity); }
        finally { release(); }
      };
    } catch (error) { if (!(error instanceof FileLockBusyError)) throw error; }
  }
  throw new FileLockBusyError();
}

/** Writers keep this lock file after publication. On first use a writer may
 * create it during the optimistic read: discard that result and reread under lock. */
export function readWithExistingLock<T>(path: string, read: (locked: boolean) => T): T {
  let release = sharedLockIfPresent(path);
  if (!release) {
    const candidate = synchronousResult(read(false));
    release = sharedLockIfPresent(path);
    if (!release) return candidate;
  }
  try { return synchronousResult(read(true)); } finally { release(); }
}
export function retryWindows(operation: () => void, windows = process.platform === 'win32',
  sleep: (ms: number) => void = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)): void {
  for (const delay of [10, 20, 40, 80, 160, null]) {
    try { operation(); return; } catch (error) {
      const e = error as NodeJS.ErrnoException & { winerror?: number };
      if (!windows || delay === null || !([5, 32, 33].includes(e.winerror!) || ['EACCES', 'EPERM'].includes(e.code!))) throw error;
      sleep(delay);
    }
  }
}
export function syncDirectory(path: string): boolean | null {
  if (process.platform === 'win32') return null;
  const fd = fs.openSync(dirname(path), 'r');
  try { fs.fsyncSync(fd); return true; }
  catch (e) {
    if (process.platform === 'darwin' && ['EINVAL', 'ENOTSUP', 'EOPNOTSUPP'].includes((e as NodeJS.ErrnoException).code!)) return false;
    throw e;
  } finally { fs.closeSync(fd); }
}

/** A requested POSIX mode is not proof that the volume applied it. Check
 * the still-empty file before sending any private bytes to the descriptor. */
export function createPrivateFile(path: string): number {
  const fd = fs.openSync(path, 'wx', PRIVATE_FILE_MODE);
  if (process.platform === 'win32') return fd;
  try {
    const stat = fs.fstatSync(fd, { bigint: true });
    if (!safeFileStat(stat) || Number(stat.mode & 0o7777n) !== PRIVATE_FILE_MODE)
      throw Object.assign(new Error('Cannot create a private file with mode 0600: ' + path), { code: 'ERR_PRIVATE_FILE_MODE' });
    return fd;
  } catch (error) {
    try { fs.closeSync(fd); } finally { fs.unlinkSync(path); }
    throw error;
  }
}

export interface MigrationWrite {
  mode: number | null;
  /** Record the destination before creating its parents or sibling. */
  reserve(path: string): void;
  created(path: string): void;
}

export function atomicWrite(path: string, content: string | Buffer, stage: (name: string) => void = () => {},
  retrySharing = true, beforeReplace?: () => void, migration?: MigrationWrite): boolean | null {
  const publish = retrySharing ? retryWindows : (operation: () => void) => operation();
  const temporary = join(dirname(path), `.${basename(path)}.statusline-${randomUUID()}.tmp`);
  migration?.reserve(temporary);
  ensureDirectory(dirname(path), false);
  safeFileTarget(path, 'Unsafe publication target');
  let fd: number | undefined = createPrivateFile(temporary);
  try {
    migration?.created(temporary);
    fs.writeFileSync(fd, content); stage('written');
    // A reviewed migration must publish content and the original permissions
    // together, including after an interruption immediately following rename.
    const preserveMode = migration?.mode;
    if (preserveMode != null && process.platform !== 'win32') {
      if (!Number.isInteger(preserveMode) || preserveMode < 0 || preserveMode > 0o777)
        throw new Error('Invalid migration permissions');
      fs.fchmodSync(fd, preserveMode);
      if ((fs.fstatSync(fd).mode & 0o7777) !== preserveMode) throw new Error('Cannot preserve migration permissions');
    }
    fs.fsyncSync(fd); stage('synced'); fs.closeSync(fd); fd = undefined;
    stage('before-replace');
    publish(() => {
      safeFileTarget(path, 'Unsafe publication target');
      // Check the reviewed input after staging and again on every sharing retry.
      beforeReplace?.();
      fs.renameSync(temporary, path);
    });
    stage('replaced');
    return syncDirectory(path);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    try { publish(() => fs.unlinkSync(temporary)); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  }
}

export function durableUnlink(path: string, beforeRemove?: () => void, removed?: () => void): boolean {
  try {
    retryWindows(() => {
      safeFileTarget(path, 'Unsafe deletion target');
      beforeRemove?.();
      fs.unlinkSync(path);
    });
  }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
  removed?.();
  syncDirectory(path);
  return true;
}
