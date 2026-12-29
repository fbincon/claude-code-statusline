import { ArgumentError, configDirectoryArgument, optionToken } from '../config/arguments.js';
import { INSTALLATION_PREFERENCE_KINDS } from '@fbincon/statusline-core/config/backend-preferences';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { HOST_PLUGINS, type HostPlugin, type InstallOptions } from './model.js';
export const FLAGS = {
    'experimental-slash-tui': 'external', 'native-editor': 'native', 'live-metrics': 'liveMetrics', 'native-timing': 'nativeTiming',
} as const;
export const PREFERENCE_ROLES = [...INSTALLATION_PREFERENCE_KINDS, 'ui-language', 'shortcuts'] as const;
export type PreferenceRole = typeof PREFERENCE_ROLES[number];
export interface RepairRequest {
    kind: PreferenceRole;
    /** Only the explicit --expected-revision REV --yes pair authorizes a write. */
    expectedRevision?: string;
}
interface AdministrationOptions extends InstallOptions {
    directory?: string;
    repair?: RepairRequest;
    json?: boolean;
    redact?: boolean;
}
function repairUsage(): never {
    const key = 'install.preferences.arguments';
    throw new ArgumentError(t(key), key, {});
}
export function parseAdministration(command: string, args: readonly string[]): AdministrationOptions {
    const result: AdministrationOptions = {}, seen = new Set<string>();
    const enablePlugins: HostPlugin[] = [];
    let kind: PreferenceRole | undefined, expectedRevision: string | undefined, confirm = false;
    function once(name: string): void {
        if (seen.has(name)) throw new ArgumentError('duplicate ' + name, 'cli.not_allowed', { argument: name });
        seen.add(name);
    }
    for (let i = 0; i < args.length; i++) {
        const arg = args[i]!;
        const directory = configDirectoryArgument(args, i);
        if (directory) {
            if (seen.has('directory'))
                throw new ArgumentError('duplicate --config-dir');
            seen.add('directory');
            result.directory = directory.value;
            i += directory.count - 1;
            continue;
        }
        if (command === 'doctor' && (arg === '--json' || arg === '--redact')) {
            once(arg);
            if (arg === '--json') result.json = true;
            else result.redact = true;
            continue;
        }
        if (arg === '--dry-run' && ['setup', 'install', 'uninstall', 'recover'].includes(command)) {
            if (command === 'recover') once(arg);
            result.dryRun = true;
            continue;
        }
        if (command === 'recover') {
            const flag = arg.split('=', 1)[0]!;
            if (arg === '--yes') {
                once(arg);
                confirm = true;
                continue;
            }
            if (flag === '--repair-preference' || flag === '--expected-revision') {
                once(flag);
                const value = arg === flag ? args[++i] : arg.slice(flag.length + 1);
                if (flag === '--repair-preference') {
                    kind = PREFERENCE_ROLES.find(role => role === value);
                    if (!kind) repairUsage();
                } else {
                    if (!value || !/^[0-9a-f]{64}$/u.test(value)) repairUsage();
                    expectedRevision = value;
                }
                continue;
            }
        }
        if (command === 'uninstall' && arg === '--restore-statusline') {
            once(arg);
            result.restoreStatusLine = true;
            continue;
        }
        if (arg === '--force' && command === 'install') {
            result.force = true;
            continue;
        }
        const flag = arg.split('=', 1)[0]!;
        if ((command === 'install' || command === 'uninstall') && flag === '--expected-revision') {
            once(flag);
            const value = arg === flag ? args[++i] : arg.slice(flag.length + 1);
            if (!value || !/^[a-f0-9]{64}$/u.test(value))
                throw new ArgumentError(t('install.review.revision_argument'), 'install.review.revision_argument', {});
            result.expectedRevision = value;
            continue;
        }
        if (command === 'install' && flag === '--enable-host-plugin') {
            const value = arg === flag ? args[++i] : arg.slice(flag.length + 1);
            const plugin = Object.keys(HOST_PLUGINS).find(name => name === value) as HostPlugin | undefined;
            if (!plugin)
                throw new ArgumentError(t('install.review.enable_plugin_argument'), 'install.review.enable_plugin_argument', {});
            once(flag + '=' + plugin);
            enablePlugins.push(plugin);
            continue;
        }
        const renderer = '--subagent-renderer';
        if (command === 'install' && (arg === renderer || arg.startsWith(renderer + '='))) {
            if (seen.has(renderer))
                throw new ArgumentError('duplicate ' + renderer, 'cli.not_allowed', { argument: renderer });
            seen.add(renderer);
            const value = arg === renderer ? args[++i] : arg.slice(renderer.length + 1);
            if (value === undefined || optionToken(value))
                throw new ArgumentError(renderer + ' requires auto, mod or legacy');
            if (value !== 'auto' && value !== 'mod' && value !== 'legacy')
                throw new ArgumentError('invalid subagent renderer: ' + value, 'cli.invalid_choice', { value, choices: 'auto, mod, legacy' });
            result.subagentRenderer = value;
            continue;
        }
        const disabled = arg.startsWith('--no-'), name = arg.slice(disabled ? 5 : 2);
        if (command === 'install' && arg.startsWith('--') && Object.hasOwn(FLAGS, name)) {
            const field = FLAGS[name as keyof typeof FLAGS];
            if (seen.has(field))
                throw new ArgumentError('not allowed with argument --' + name, 'cli.not_allowed', { argument: '--' + name });
            seen.add(field);
            result[field] = !disabled;
            continue;
        }
        throw new ArgumentError('unrecognized arguments: ' + arg);
    }
    if (kind || expectedRevision || confirm) {
        if (!kind || confirm !== Boolean(expectedRevision) || confirm === Boolean(result.dryRun)) repairUsage();
        result.repair = { kind, expectedRevision };
    }
    if (result.restoreStatusLine && Boolean(result.dryRun) === Boolean(result.expectedRevision)) {
        const key = 'install.takeover.arguments';
        throw new ArgumentError(t(key), key, {});
    }
    if (enablePlugins.length) result.enablePlugins = enablePlugins;
    return result;
}
