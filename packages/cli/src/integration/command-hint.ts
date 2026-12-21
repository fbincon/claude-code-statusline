import { sameLaunchEntry, which } from '@fbincon/statusline-platform/commands';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import { shellQuote } from '@fbincon/statusline-platform/terminal/launchers';

/** Render a copyable command for the selected installation without executing it. */
export function cliCommandHint(launch: LaunchSpec, ...args: string[]): string {
    const windows = process.platform === 'win32';
    const quote = windows ? (arg: string) => "'" + arg.replaceAll("'", "''") + "'" : shellQuote;
    const command = windows ? 'claude-statusline.cmd' : 'claude-statusline';
    const entry = which(command);
    const executable = entry && sameLaunchEntry(entry, launch) ? command
        : (windows ? '& ' : '') + [launch.executable, ...launch.args].map(quote).join(' ');
    return [executable, ...args.map(arg => /^[a-z0-9-]+$/iu.test(arg) ? arg : quote(arg))].join(' ');
}
