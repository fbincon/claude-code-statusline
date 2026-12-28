import { resolveConfigDirectory } from '@fbincon/statusline-platform/commands';

export function configDirectory(value?: string, environment = process.env, cwd = process.cwd()): string {
    return resolveConfigDirectory(value, environment.CLAUDE_CONFIG_DIR, cwd);
}
