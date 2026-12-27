import { join, resolve } from 'node:path';
import { homedir } from 'node:os';

export function configDirectory(value = process.env.CLAUDE_CONFIG_DIR ?? '~/.claude'): string {
    return resolve(value === '~' ? homedir() :
        value.startsWith('~/') || value.startsWith('~\\') ? join(homedir(), value.slice(2)) : value);
}
