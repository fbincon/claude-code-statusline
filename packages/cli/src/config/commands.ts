import { structuralFlags, structuralOperation } from './structural-review.js';
import { reuseFlags, reuseImport } from './reuse.js';
import { editAlignment, parseAlignmentColumns, AlignmentReferenceError } from '@fbincon/statusline-core/editor/alignments';
import { selectiveImport } from './selective-import.js';
import { editGroup, groupScope, type GroupEdit } from '@fbincon/statusline-core/editor/groups';
import { PROTOCOL_VERSION } from '@fbincon/statusline-core/contracts/ui';
import { randomUUID } from 'node:crypto';
import type { DisplayDraft, Draft, Scope } from '@fbincon/statusline-core/contracts/ui';
import { DEFAULT_HOST } from '@fbincon/statusline-core/config/draft';
import { BY_SCOPE } from '@fbincon/statusline-core/config/catalog';
import { clone, ConfigError } from '@fbincon/statusline-core/config/validation';
import { validateItems, validateDisplay } from '@fbincon/statusline-core/config/display';
import { edit, legacyId, scoped } from '@fbincon/statusline-core/config/instances';
import { editItem, editLayout } from '@fbincon/statusline-core/config/editor-fields';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { t, text, renderMessage, type Language } from '@fbincon/statusline-core/i18n/messages';
import { configurationProjectFacts, configurationTargetFacts } from '@fbincon/statusline-core/editor/target-summary';
import { ConfigurationProtocol } from '../ui/protocol.js';
import { ConfigurationService, UNCHANGED, draft, publicConfig, type EffectiveConfig, type MutationResult } from './service.js';
import { displayOption, legacyIds, selectedItems, selection, setOption } from './operations.js';
import { hostOption, settingsWithHost } from './host.js';
import { readPreferences, setLanguage } from './preferences.js';
import { parseConfig, type ConfigArguments } from './arguments.js';
import { splitCommand } from '@fbincon/statusline-platform/commands';
import { exportFile, preflightExport } from './transfer.js';
import { summaryProject } from './target-summary.js';
export function formatMutation(result: MutationResult, language: Language): string {
    return t('config.changed', language, { state: t(result.changed ? 'state.updated' : 'state.current', language) }) + (result.backup_dir ? t('config.backup', language, { path: result.backup_dir }) : '');
}
export function formatEffective(config: EffectiveConfig, language: Language): string {
    const display = config.display, host = config.host;
    const yesNo = (value: boolean) => t(value ? 'config.value.yes' : 'config.value.no', language);
    const option = (value: string) => language === 'en' ? value : t('values.' + value, language, {}, value);
    const items = (nodes: DisplayDraft['instances']) => nodes.filter(node => node.enabled).map(node => node.id).join(', ') || t('config.value.none', language);
    const rowState = config.subagent_statusline.state;
    const values: Record<string, unknown> = {
        scope: t('config.value.user', language), config: config.config_path, installed: yesNo(config.installed),
        items: items(display.instances), colors: option(display.use_colors ? 'on' : 'off'), palette: option(display.palette),
        theme: option(display.theme), powerline_glyph: option(display.powerline_glyph),
        directory_style: option(display.directory_style), separator_style: option(display.separator_style), scope_labels: option(display.scope_labels),
        statusline_language: display.statusline_language, subagent_items: items(display.subagents.instances),
        custom_subagent_rows: option(display.subagents.enabled ? 'on' : 'off'),
        subagent_statusline: t('config.row_state.' + rowState, language, {}, rowState), padding: host.padding,
        refresh_interval: host.refresh_interval === 'event' ? option('event') : host.refresh_interval,
        hide_vim_indicator: yesNo(host.hide_vim_mode_indicator),
    };
    return Object.entries(values).map(([key, value]) => t(`config.show.${key}`, language, { value })).join('\n');
}
export function itemListing(scope: Scope, config: EffectiveConfig): Record<string, unknown>[] {
    const nodes = scoped(config.display, scope).instances, ids = nodes.filter(node => node.enabled).map(node => node.id);
    return [...BY_SCOPE[scope].values()].map(definition => {
        const matching = nodes.filter(node => node.type_id === definition.id), enabled = matching.filter(node => node.enabled);
        return { ...definition, enabled: Boolean(enabled.length), position: enabled.length === 1 ? ids.indexOf(enabled[0]!.id) : null, instance_ids: matching.map(node => node.id), enabled_instance_ids: enabled.map(node => node.id), instance_only: ['text', 'spacer'].includes(definition.id) };
    });
}
function pretty(value: unknown): string { return pythonJson(value, { ensureAscii: false, indent: 2 }); }
function applyFlags(service: ConfigurationService, flags: ConfigArguments['flags'], project: string): MutationResult {
    validateItems(flags.items, 'main');
    if (flags['subagent-items'] !== undefined)
        validateItems(flags['subagent-items'], 'subagent');
    let host = clone(DEFAULT_HOST);
    for (const name of ['padding', 'refresh-interval', 'hide-vim-mode-indicator'])
        host = hostOption(host, name, flags[name]);
    const expected = flags['expected-revision'];
    const review = typeof expected === 'string' ? { expected, project: summaryProject(flags.project ?? project) } : undefined;
    return service.mutate('config-apply', (current, settings) => {
        let display = selectedItems(current, 'main', 'set-items', flags.items as string[]);
        if (flags['subagent-items'] !== undefined)
            display = selectedItems(display, 'subagent', 'set-items', flags['subagent-items'] as string[]);
        for (const name of ['colors', 'palette', 'directory-style', 'separator-style', 'subagent-statusline', 'scope-labels', 'statusline-language'])
            if (flags[name] !== undefined)
                display = displayOption(display, name, flags[name]);
        return [display, settingsWithHost(settings, service.context.launch, host)];
    }, false, review);
}
export function executeConfig(args: ConfigArguments, service: ConfigurationService, language: Language = readPreferences(service.context.configDir, service.io).ui_language,
    nextId: () => string = () => randomUUID().replaceAll('-', ''), project = process.cwd()): string {
    const { action, flags } = args;
    if (action === 'language') {
        if (args.subaction === 'show') {
            const preference = readPreferences(service.context.configDir, service.io);
            return flags.json ? pretty({ schema_version: 1, ui_language: preference.ui_language }) : t('cli.language', language, { language: preference.ui_language });
        }
        const preference = setLanguage(service.context.configDir, args.subaction === 'reset' ? 'en' : args.value, service.io);
        return t('cli.language_saved', language, { language: preference.ui_language });
    }
    if (action === 'show') {
        const includeSummary = flags['target-summary'] || flags.project !== undefined;
        if (flags.json && !includeSummary) return pretty(publicConfig(service.read()));
        const effective = service.readReviewedUser(summaryProject(flags.project ?? project));
        if (flags.json) return pretty({ ...publicConfig(effective), target_summary: effective.target_summary, review_revision: effective.review_revision });
        return [formatEffective(effective, language), ...configurationTargetFacts(effective.target_summary).map(message => renderMessage(message, language)),
            ...(includeSummary ? [t('configuration_target.review_revision', language, { revision: effective.review_revision })] : [])].join('\n');
    }
    if (action === 'list-items' || action === 'subagents' && args.subaction === 'list-items') {
        const scope = action === 'subagents' ? 'subagent' : 'main', listing = itemListing(scope, service.read());
        return flags.json ? pretty(listing) : listing.map(item => `${item.enabled ? '[x]' : '[ ]'} ${item.id}: ` + t(`items.${scope}.${item.id}.description`, language)).join('\n');
    }
    if (action === 'group') {
        const scope = args.scope!;
        if (args.subaction === 'list') return pretty(groupScope(service.read().display, scope).groups);
        const bool = (value: unknown): boolean => { if (value !== 'on' && value !== 'off') throw new ConfigError('composition.groups.invalid'); return value === 'on'; };
        const request: GroupEdit = { action: args.subaction as GroupEdit['action'], id: args.id };
        if (args.subaction === 'create') {
            request.member_ids = typeof flags.members === 'string' ? flags.members.split(',') : [];
            request.primary_id = typeof flags.primary === 'string' ? flags.primary : '';
            if (flags.linked !== undefined) request.link_visibility = bool(flags.linked);
            if (flags.powerline !== undefined) request.shared_powerline = bool(flags.powerline);
        } else if (args.subaction === 'set') {
            if (args.option === 'primary') request.primary_id = args.value;
            else if (args.option === 'members') request.member_ids = args.value!.split(',');
            else if (args.option === 'linked') request.link_visibility = bool(args.value);
            else if (args.option === 'powerline') request.shared_powerline = bool(args.value);
            else throw new ConfigError('composition.groups.invalid');
        } else if (args.subaction === 'move') {
            request.before = flags.before as string | undefined; request.after = flags.after as string | undefined;
        }
        if (structuralFlags(flags)) {
            const result=structuralOperation(service,flags,'config-group-'+args.subaction,config=>editGroup(config,scope,request,nextId));
            return typeof result==='string'?result:formatMutation(result,language);
        }
        const result = service.mutate('config-group-' + args.subaction, config => {
            try { return [validateDisplay(editGroup(config, scope, request, nextId)), UNCHANGED]; }
            catch (error) { if (error instanceof AlignmentReferenceError) throw new ConfigError('alignment.references', { ids: error.ids.join(', ') }); throw new ConfigError('composition.groups.invalid'); }
        });
        return formatMutation(result, language);
    }
    if (action === 'alignment') {
        if (args.subaction === 'list') return pretty(service.read().display.layout.alignments ?? []);
        const result = service.mutate('config-alignment-' + args.subaction, config => {
            try {
                if (args.subaction === 'set' && typeof flags.columns !== 'string') throw new Error('alignment.invalid');
                return [validateDisplay(editAlignment(config, args.id!, args.subaction === 'set' ? parseAlignmentColumns(String(flags.columns)) : undefined)), UNCHANGED];
            } catch (error) { if (error instanceof Error && error.message === 'alignment.invalid') throw new ConfigError('alignment.invalid'); throw error; }
        });
        return formatMutation(result, language);
    }
    if (action === 'instance') {
        if (args.subaction === 'list') {
            const nodes = scoped(service.read().display, args.scope!).instances;
            return flags.json ? pretty(nodes) : nodes.map(node => `${node.enabled ? '[x]' : '[ ]'} ${node.id}  ${node.type_id}`).join('\n');
        }
        let selected: string | null = null;
        if (structuralFlags(flags)) {
            const result=structuralOperation(service,flags,`config-instance-${args.subaction}`,config=>edit(config,args.scope!,{action:args.subaction!,id:args.id,type_id:args.type_id,option:args.option,value:args.value,after:flags.after as string|undefined,before:flags.before as string|undefined,text:flags.text as string|undefined},nextId).config);
            return typeof result==='string'?result:formatMutation(result,language);
        }
        const result = service.mutate(`config-instance-${args.subaction}`, config => {
            const changed = edit(config, args.scope!, { action: args.subaction!, id: args.id, type_id: args.type_id, option: args.option, value: args.value, after: flags.after as string | undefined, before: flags.before as string | undefined, text: flags.text as string | undefined }, nextId);
            selected = changed.selected;
            return [changed.config, UNCHANGED];
        });
        return formatMutation(result, language) + (selected === null ? '' : '\n' + selected);
    }
    if (action === 'subagents' || ['set-items', 'enable', 'disable', 'order'].includes(action))
        return formatMutation(selection(service, action === 'subagents' ? 'subagent' : 'main', args.subaction ?? action, args.items), language);
    if (action === 'set')
        return formatMutation(setOption(service, args.option!, args.value), language);
    if (action === 'apply') {
        const result = applyFlags(service, flags, project);
        return [formatMutation(result, language), ...(result.effective.target_summary ? configurationProjectFacts(result.effective.target_summary)
            .map(message => renderMessage(message, language)) : [])].join('\n');
    }
    if (action === 'export') {
        const { configDir } = service.context;
        const path = args.path!, overwrite = flags.overwrite === true;
        preflightExport(path, configDir, overwrite);
        const written = exportFile(path, service.readDraftForExport(), configDir, overwrite);
        return t('config.exported', language, { path: written });
    }
    if (action === 'preset' || action === 'import') {
        if (action === 'import' && reuseFlags(flags)) return reuseImport(service,args.path!,flags);
        if (action === 'import' && flags.select !== undefined) return selectiveImport(service, args.path!, flags);
        if (action === 'import' && ['user','profile','project'].some(key => flags[key] !== undefined)) throw new ConfigError('review.selection.invalid');
        const current = service.read(), protocol = new ConfigurationProtocol(service, undefined, nextId);
        const payload: Record<string, unknown> = { draft: draft(current) };
        if (action === 'preset')
            payload.preset = args.preset;
        else
            payload.path = args.path;
        const transformed = protocol.dispatch({ protocol_version: PROTOCOL_VERSION, operation: action, payload }) as {
            draft: Draft;
        };
        if (flags['dry-run'])
            return pretty(transformed.draft);
        return formatMutation(service.apply(transformed.draft, current.revision), language);
    }
    if (action === 'item' || action === 'layout') {
        if (action==='layout' && structuralFlags(flags)) {
            const result=structuralOperation(service,flags,'config-layout',config=>{
                let rows=args.rows!.map(row=>row.split(','));
                if(!flags['by-instance']){legacyIds(config,'main',[],true);rows=rows.map(row=>row.map(type=>legacyId(config,'main',type)));}
                return editLayout(config,args.mode!,rows);
            });
            return typeof result==='string'?result:formatMutation(result,language);
        }
        const result = service.mutate(`config-${action}`, config => {
            let updated;
            if (action === 'item')
                updated = editItem(config, args.scope!, legacyId(config, args.scope!, args.id!, true), args.option!, args.value);
            else {
                let rows = args.rows!.map(row => row.split(','));
                if (!flags['by-instance']) {
                    legacyIds(config, 'main', [], true);
                    rows = rows.map(row => row.map(type => legacyId(config, 'main', type)));
                }
                updated = editLayout(config, args.mode!, rows);
            }
            return [updated, UNCHANGED];
        });
        return formatMutation(result, language);
    }
    if (action === 'reset')
        return formatMutation(service.reset(), language);
    throw new ConfigError('errors.commands.unknown_config_action', { action });
}
export function configCommand(argv: readonly string[], service: ConfigurationService, language?: Language): string { return executeConfig(parseConfig(argv), service, language); }
export function parseSlashArguments(raw: string): ConfigArguments {
    const args = splitCommand(raw);
    if (!args)
        throw new ConfigError('errors.commands.invalid_command_arguments', { exc: text('cli.unclosed_quotation') });
    if (args[0] === 'profile' || args[0] === 'project' || args[0] === 'shortcuts') {
        const command = process.platform === 'win32' ? 'claude-statusline.cmd' : 'claude-statusline';
        if (args[0] === 'shortcuts')
            throw new ConfigError('slash.shortcuts_terminal_only', { command: command + ' config shortcuts --help' });
        throw new ConfigError('slash.config_terminal_only', { command: command + ' config ' + args[0] });
    }
    return parseConfig(args);
}
