/** These operations can enable a plugin or discard its disabled registration. */
export function mayReplaceOrEnablePlugin(args: readonly string[]): boolean {
    return ['install', 'uninstall', 'update', 'enable'].includes(args[0] ?? '');
}
