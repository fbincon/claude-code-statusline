import type { Scope } from '@fbincon/statusline-core/contracts/ui';
import { OPTIONS } from './operations.js';
import { PALETTE_VALUES, DIRECTORY_STYLE_VALUES, SEPARATOR_STYLE_VALUES, SCOPE_LABELS_VALUES, STATUSLINE_LANGUAGE_VALUES } from '@fbincon/statusline-core/contracts/ui';
import { ROWS } from '@fbincon/statusline-core/config/presets';
import { resolveLanguage } from '@fbincon/statusline-core/i18n/registry';
import { nonBlankPath } from '@fbincon/statusline-core/integration/binding';
export const REUSE_OPTIONS = ['--style-from','--style-to','--style-fields','--groups','--references','--expected-revision','--source-revision'] as const;
export const CONFIG_ACTIONS = ['show', 'list-items', 'set-items', 'enable', 'disable', 'order', 'subagents', 'set',
    'apply', 'item', 'instance', 'group', 'alignment', 'layout', 'preset', 'import', 'export', 'language', 'reset'] as const;
const configActions = new Set<string>(CONFIG_ACTIONS);

export class ArgumentError extends Error {
    constructor(message: string, public readonly key = 'cli.unrecognized', public readonly params: Record<string, unknown> = { arguments: message }, public readonly help?: { unrecognizedOption?: string; pending?: boolean }) {
        super(message);
    }
}
function choiceError(message: string, value: string | undefined, choices: string): ArgumentError {
    return value === undefined
        ? new ArgumentError(message, 'cli.required', { arguments: choices })
        : new ArgumentError(message, 'cli.invalid_choice', { value, choices });
}
/** Help still rejects an invalid command path or an option missing its value.
 * Required final arguments and unrecognized extras are checked after argparse's
 * help action, so they do not prevent help from exiting successfully.
 */
export function validateConfigHelp(argv: readonly string[]): void {
    const end = argv.findIndex(value => value === '--help' || value === '-h');
    let prefix = argv.slice(0, end < 0 ? argv.length : end);
    for (;;) {
        if (!prefix.length || prefix[0] === 'alignment' && prefix.length === 1 || ['language', 'subagents'].includes(prefix[0]!) && prefix.length === 1 || ['instance', 'group'].includes(prefix[0]!) && (prefix.length === 1 || prefix.length === 2 && ['main', 'subagent'].includes(prefix[1]!))) return;
        try { parseConfig(prefix); return; }
        catch (error) {
            if (!(error instanceof ArgumentError)) throw error;
            if (error.help?.unrecognizedOption) {
                const option = error.help.unrecognizedOption;
                prefix = prefix.filter(value => value !== option && !value.startsWith(option + '='));
                continue;
            }
            if (error.key === 'cli.required' || error.help?.pending) return;
            throw error;
        }
    }
}
function positionalChoices(action: string, selected: string | undefined, values: string[]): void {
    const first = values[0];
    if (first === undefined) return;
    if (action === 'set' && !OPTIONS.includes(first)) throw new ArgumentError(`invalid option: ${first}`, 'cli.invalid_choice', { value: first, choices: OPTIONS.join(', ') });
    if (action === 'item' && !['main', 'subagent'].includes(first)) throw choiceError('scope must be main or subagent', first, 'main, subagent');
    if (action === 'layout' && !['auto', 'explicit'].includes(first)) throw choiceError('layout must be auto or explicit', first, 'auto, explicit');
    if (action === 'language' && selected === 'set') {
        const language = resolveLanguage(first);
        if (language === null) throw new ArgumentError('unsupported language', 'preferences.unsupported_language', { language: first });
        values[0] = language;
    }
    if (action === 'preset' && !Object.hasOwn(ROWS, first)) throw choiceError('unknown preset', first, Object.keys(ROWS).join(', '));
}
function applyChoices(flags: ConfigArguments['flags']): void {
    if (flags['statusline-language'] !== undefined) flags['statusline-language'] = resolveLanguage(flags['statusline-language']) ?? flags['statusline-language'];
    const choices: Record<string, readonly string[]> = { colors: ['on', 'off'], palette: PALETTE_VALUES, 'directory-style': DIRECTORY_STYLE_VALUES, 'separator-style': SEPARATOR_STYLE_VALUES, 'scope-labels': SCOPE_LABELS_VALUES, 'statusline-language': STATUSLINE_LANGUAGE_VALUES, 'subagent-statusline': ['on', 'off'], 'hide-vim-mode-indicator': ['on', 'off'] };
    for (const [key, values] of Object.entries(choices)) if (flags[key] !== undefined && !values.includes(flags[key] as string))
        throw new ArgumentError(`invalid value for --${key}`, 'cli.invalid_option_value', { option: '--' + key, value: flags[key], choices: values.join(', ') });
    const expected = flags['expected-revision'];
    if (expected !== undefined && (typeof expected !== 'string' || !/^[a-f0-9]{64}$/u.test(expected)))
        throw new ArgumentError('--expected-revision requires a review revision from config show --target-summary', 'configuration_target.invalid_revision', {});
    if (flags.project !== undefined && expected === undefined)
        throw new ArgumentError('--project requires --expected-revision for config apply', 'cli.required', { arguments: '--expected-revision' });
}
function commandToken(value: string | undefined): void {
    if (value !== undefined && optionToken(value)) throw new ArgumentError(`unrecognized option: ${value}`, 'cli.unrecognized', { arguments: value }, { unrecognizedOption: value });
}
// Python 3.14 argparse uses a negative-looking prefix, not numeric validation.
// Business rules validate the entire value after parsing. Spaces also make an
// otherwise unknown option-looking token positional in the reference parser.
export const optionToken = (value: string) => value.length > 1 && value.startsWith('-') && !/^-\.?\p{Decimal_Number}/u.test(value) && !value.includes(' ');
export const isConfigDirectoryOption = (value?: string): boolean => value === '--config-dir' || value?.startsWith('--config-dir=') === true;

/** Read an option at the position allowed by the owning command. */
export function configDirectoryArgument(args: readonly string[], index: number): { value: string; count: 1 | 2 } | undefined {
    const flag = args[index];
    if (flag === undefined || !isConfigDirectoryOption(flag))
        return undefined;
    const count = flag === '--config-dir' ? 2 : 1;
    const value = nonBlankPath(count === 2 ? args[index + 1] : flag.slice('--config-dir='.length));
    if (value === undefined || count === 2 && optionToken(value))
        throw new ArgumentError('--config-dir requires a path', 'cli.option_requires_value', { option: '--config-dir' });
    return { value, count };
}
export interface ConfigArguments {
    action: string;
    subaction?: string;
    scope?: Scope;
    items: string[];
    option?: string;
    value?: string;
    id?: string;
    type_id?: string;
    mode?: string;
    rows?: string[];
    path?: string;
    preset?: string;
    flags: Record<string, string | string[] | boolean>;
}
export function parseConfigOptions(
    args: readonly string[],
    allowed: Readonly<Record<string, 'boolean' | 'one' | 'many'>>,
): { flags: ConfigArguments['flags']; positional: string[] } {
    const flags: ConfigArguments['flags'] = {};
    const positional: string[] = [];
    let literal = false;
    for (let i = 0; i < args.length; i++) {
        const token = args[i]!;
        if (!literal && token === '--') {
            literal = true;
            continue;
        }
        if (!literal && token.startsWith('--')) {
            const equals = token.indexOf('='), flag = equals < 0 ? token : token.slice(0, equals), inline = equals < 0 ? undefined : token.slice(equals + 1);
            const kind = Object.hasOwn(allowed, flag) ? allowed[flag] : undefined;
            if (!kind)
                throw new ArgumentError(`unrecognized option: ${flag}`, 'cli.unrecognized', { arguments: flag }, { unrecognizedOption: flag });
            const name = flag.slice(2);
            if (kind === 'boolean') {
                if (inline !== undefined)
                    throw new ArgumentError(`${flag} does not take a value`, 'cli.option_takes_no_value', { option: flag });
                flags[name] = true;
            }
            else if (kind === 'one') {
                const value = inline ?? args[++i];
                if (value === undefined || inline === undefined && optionToken(value))
                    throw new ArgumentError(`${flag} requires a value`, 'cli.option_requires_value', { option: flag });
                flags[name] = value;
            }
            else {
                const values = inline === undefined ? [] : [inline];
                if (inline === undefined)
                    while (i + 1 < args.length && !optionToken(args[i + 1]!))
                        values.push(args[++i]!);
                flags[name] = values;
            }
        }
        else if (!literal && optionToken(token))
            throw new ArgumentError(`unrecognized option: ${token}`, 'cli.unrecognized', { arguments: token }, { unrecognizedOption: token });
        else
            positional.push(token);
    }
    return { flags, positional };
}
export function parseConfig(argv: readonly string[]): ConfigArguments {
    const args = [...argv], action = args.shift();
    if (!action)
        throw new ArgumentError('config requires a subcommand');
    commandToken(action);
    if (!configActions.has(action))
        throw new ArgumentError(`unknown config subcommand: ${action}`, 'cli.unrecognized', { arguments: action });
    const result: ConfigArguments = { action, items: [], flags: {} };
    let allowed: Record<string, 'boolean' | 'one' | 'many'> = {}, minimum = 0, maximum = 0;
    if (action === 'subagents' || action === 'language' || action === 'alignment')
        result.subaction = args.shift();
    if (action === 'instance' || action === 'group') {
        const scope = args.shift();
        commandToken(scope);
        if (!['main', 'subagent'].includes(scope ?? ''))
            throw choiceError('scope must be main or subagent', scope, 'main, subagent');
        result.scope = scope as Scope;
        result.subaction = args.shift();
    }
    const selected = action === 'subagents' || action === 'instance' || action === 'group' || action === 'language' || action === 'alignment' ? result.subaction : action;
    commandToken(selected);
    if (action === 'language') {
        if (selected === 'show')
            allowed = { '--json': 'boolean' };
        else if (selected === 'set')
            minimum = maximum = 1;
        else if (selected !== 'reset')
            throw choiceError('language requires show, set or reset', selected, 'show, set, reset');
    }
    else if (action === 'alignment') {
        if (selected === 'list') allowed = { '--json': 'boolean' };
        else if (selected === 'set') { minimum = maximum = 1; allowed = { '--columns': 'one' }; }
        else if (selected === 'remove') minimum = maximum = 1;
        else throw choiceError('alignment requires list, set or remove', selected, 'list, set, remove');
    }
    else if (action === 'group') {
        if (selected === 'list') allowed = { '--json': 'boolean' };
        else if (selected === 'create') { minimum = maximum = 1; allowed = { '--members': 'one', '--primary': 'one', '--linked': 'one', '--powerline': 'one' }; }
        else if (selected === 'set') minimum = maximum = 3;
        else if (selected === 'copy' || selected === 'ungroup') minimum = maximum = 1;
        else if (selected === 'move') { minimum = maximum = 1; allowed = { '--before': 'one', '--after': 'one' }; }
        else throw choiceError('unknown group subcommand', selected, 'list, create, set, copy, ungroup, move');
    }
    else if (action === 'instance') {
        if (selected === 'list')
            allowed = { '--json': 'boolean' };
        else if (selected === 'add') {
            minimum = maximum = 1;
            allowed = { '--after': 'one', '--text': 'one' };
        }
        else if (['copy', 'remove', 'enable', 'disable'].includes(selected ?? ''))
            minimum = maximum = 1;
        else if (selected === 'set')
            minimum = maximum = 3;
        else if (selected === 'move') {
            minimum = maximum = 1;
            allowed = { '--before': 'one', '--after': 'one' };
        }
        else
            throw choiceError('unknown instance subcommand', selected, 'list, add, copy, remove, enable, disable, set, move');
    }
    else if (action === 'show')
        allowed = { '--json': 'boolean', '--target-summary': 'boolean', '--project': 'one' };
    else if (selected === 'list-items')
        allowed = { '--json': 'boolean' };
    else if (['set-items', 'enable', 'disable', 'order'].includes(selected ?? '')) {
        minimum = ['enable', 'disable'].includes(selected!) ? 1 : 0;
        maximum = Infinity;
    }
    else if (action === 'set')
        minimum = maximum = 2;
    else if (action === 'apply') {
        allowed = { '--items': 'many', '--colors': 'one', '--palette': 'one', '--directory-style': 'one', '--separator-style': 'one', '--padding': 'one', '--refresh-interval': 'one', '--hide-vim-mode-indicator': 'one', '--subagent-items': 'many', '--subagent-statusline': 'one', '--scope-labels': 'one', '--statusline-language': 'one', '--expected-revision': 'one', '--project': 'one' };
    }
    else if (['preset', 'import', 'export'].includes(action)) {
        minimum = maximum = 1;
        allowed = action === 'export' ? { '--overwrite': 'boolean' } : { '--dry-run': 'boolean', ...(action === 'import' ? { '--select': 'one' as const, '--user': 'boolean' as const, '--profile': 'one' as const, '--project': 'one' as const } : {}) };
    }
    else if (action === 'item')
        minimum = maximum = 4;
    else if (action === 'layout') {
        minimum = 1;
        maximum = Infinity;
        allowed = { '--by-instance': 'boolean' };
    }
    else if (action === 'subagents')
        throw choiceError('unknown config subcommand: subagents', selected, 'list-items, set-items, enable, disable, order');
    if (action === 'import') {
        for (const option of REUSE_OPTIONS) allowed[option] = 'one';
        allowed['--explicit-layout'] = 'boolean'; allowed['--profile-file'] = 'boolean';
    }
    if (action === 'layout' || ['instance','group'].includes(action) && selected !== 'list') Object.assign(allowed, {'--dry-run':'boolean','--expected-revision':'one','--accept-alignments':'one'});
    const { flags, positional } = parseConfigOptions(args, allowed);
    result.flags = flags;
    positionalChoices(action, selected, positional);
    if (action === 'apply') applyChoices(result.flags);
    if ((action === 'instance' || action === 'group') && selected === 'move' && Object.hasOwn(result.flags, 'before') && Object.hasOwn(result.flags, 'after')) throw new ArgumentError('move requires exactly one of --before and --after', 'cli.move_requires_one_position');
    if (positional.length < minimum)
        throw new ArgumentError(`invalid arguments for config ${selected}`, 'cli.required', { arguments: `config ${selected}` });
    if (positional.length > maximum)
        throw new ArgumentError(`invalid arguments for config ${selected}`, 'cli.unrecognized', { arguments: positional.slice(maximum).join(' ') }, { pending: true });
    if (action === 'language')
        result.value = positional[0];
    else if (action === 'alignment') result.id = positional[0];
    else if (action === 'instance' || action === 'group') {
        if (selected === 'add')
            result.type_id = positional[0];
        else
            result.id = positional[0];
        if (selected === 'set') {
            result.option = positional[1];
            result.value = positional[2];
        }
        if (selected === 'move' && Object.hasOwn(result.flags, 'before') === Object.hasOwn(result.flags, 'after'))
            throw new ArgumentError('move requires exactly one of --before and --after', 'cli.move_requires_one_position', {}, { pending: !Object.hasOwn(result.flags, 'before') });
    }
    else if (action === 'set') {
        result.option = positional[0];
        result.value = positional[1];
    }
    else if (action === 'item') {
        result.scope = positional[0] as Scope;
        result.id = positional[1];
        result.option = positional[2];
        result.value = positional[3];
    }
    else if (action === 'layout') {
        result.mode = positional[0];
        result.rows = positional.slice(1);
    }
    else if (action === 'preset')
        result.preset = positional[0];
    else if (action === 'import' || action === 'export')
        result.path = positional[0];
    else
        result.items = positional;
    if (action === 'apply')
        for (const name of ['items', 'colors', 'palette', 'directory-style', 'separator-style', 'padding', 'refresh-interval', 'hide-vim-mode-indicator'])
            if (!Object.hasOwn(result.flags, name))
                throw new ArgumentError(`required option: --${name}`, 'cli.required', { arguments: '--' + name });
    return result;
}
