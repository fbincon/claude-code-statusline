import { lstatSync, realpathSync, rmdirSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join, toNamespacedPath } from 'node:path';
import { nativeFunction } from './native.js';
import { withLogonSecurity } from './windows-pipe-identity.js';

/** Executable staging never trusts a caller-supplied TEMP, HOME or profile
 * variable. Use the operating system's local account directory or opt out. */
export function renderTemporaryRoot(): string {
    if (process.platform !== 'win32') throw new Error('Windows only');
    const profile = realpathSync.native(userInfo().homedir);
    const folder = join(profile, 'AppData', 'Local', 'Temp');
    if (!/^[a-z]:\\/iu.test(profile) || realpathSync.native(folder) !== folder || !lstatSync(folder).isDirectory())
        throw new Error('No local render directory');
    return folder;
}

export function renderSlot(key: string, slot: string): string {
    if (!/^[0-9a-f]{64}$/u.test(key) || !/^\d{1,12}$/u.test(slot)) throw new Error('Invalid render slot');
    return join(renderTemporaryRoot(), 'claude-statusline-render-' + key + '-' + slot);
}

/** Creating a protected directory doubles as atomic cold-start admission.
 * A killed launcher cannot keep the next time slot occupied. */
export function launchInRenderSlot(key: string, period: number, launch: (slot: string) => void): void {
    const slot = String(Math.floor(Date.now() / period));
    const folder = toNamespacedPath(renderSlot(key, slot));
    const create = nativeFunction('kernel32.dll', 'int32_t CreateDirectoryW(const char16_t *path, void *security)');
    if (!withLogonSecurity(security => create(folder, security), true)) return;
    try { launch(slot); }
    catch (error) { rmdirSync(folder); throw error; }
}
