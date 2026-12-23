import * as fs from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { quoteArgument } from '@fbincon/statusline-platform/commands';
import { isLinkOrReparse } from '@fbincon/statusline-platform/files';
import type { LaunchSpec } from '@fbincon/statusline-platform/launch';
import { BY_SCOPE } from '@fbincon/statusline-core/config/catalog';
import { LANGUAGES, LANGUAGE_NAMES, type Language } from '@fbincon/statusline-core/i18n/registry';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { THEME_IDS } from '@fbincon/statusline-core/editor/themes';
import { jsonBytes } from '../config/storage.js';
import { safeTarget } from './transaction.js';
import { SKILL, EXTERNAL, VERSION, type ModSpec } from './model.js';
const resourceRoot = fileURLToPath(new URL('../../../resources/', import.meta.url));
const argumentHelp = /^<!-- statusline-argument-help:start -->\r?\n([\s\S]+?)^<!-- statusline-argument-help:end -->\r?\n(\r?\n)/mu;
const shortcutHelp = /^<!-- statusline-shortcut-help:start -->\r?\n([\s\S]+?)^<!-- statusline-shortcut-help:end -->\r?\n(\r?\n)/mu;
export const digest = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');
export function wizardGroups(): string {
    const lines: string[] = [];
    for (const [scope, label] of [['main', 'Main'], ['subagent', 'Subagents']] as const) {
        const items = [...BY_SCOPE[scope].values()].filter(item => !['text', 'spacer'].includes(item.id));
        for (const group of new Set(items.map(item => item.group))) {
            const members = items.filter(item => item.group === group);
            for (let offset = 0; offset < members.length; offset += 3)
                lines.push(`   - ${label} / ${group} / page ${offset / 3 + 1}: ` + members.slice(offset, offset + 3).map(item => '`' + item.id + '`').join(', '));
        }
    }
    lines.push('   Use current enabled/position, format_options and excludes from the live listings. Catalog default_enabled is not the current selection.');
    return lines.join('\n');
}
function skillTemplate(external: boolean): string {
    return fs.readFileSync(join(resourceRoot, external ? EXTERNAL : SKILL, 'SKILL.md'), 'utf8');
}
function helpBlock(source: string, block: RegExp, include: boolean): string {
    const help = block.exec(source);
    if (!help)
        throw new Error('Invalid bundled skill argument help');
    return source.slice(0, help.index) + (include ? help[1]! + help[2]! : '') + source.slice(help.index + help[0].length);
}
function renderedSkill(source: string, launch: LaunchSpec, external: boolean, revision: 'current' | 'before-shortcuts' | 'legacy' = 'current'): string {
    // Resolve the nested help blocks before expanding potentially literal launch paths.
    const body = external ? source : helpBlock(source, shortcutHelp, revision === 'current');
    let template = helpBlock(body, argumentHelp, revision !== 'legacy');
    const token = /__CLAUDE_STATUSLINE_([A-Z_]+)__/gu;
    if (template.replace(token, '').includes('__CLAUDE_STATUSLINE_') || external && template.includes('__CLAUDE_STATUSLINE_'))
        throw new Error('Unresolved bundled skill placeholder');
    if (!external) {
        const bash = [launch.executable, ...launch.args].map(quoteArgument).join(' ');
        const powershell = '& ' + [launch.executable, ...launch.args].map(value => "'" + value.replaceAll("'", "''") + "'").join(' ');
        const command = process.platform === 'win32' ? powershell : bash;
        const rules = [`Bash(${bash} config *)`];
        if (process.platform === 'win32')
            rules.push(`PowerShell(${powershell} config *)`);
        const replacements = { ALLOWED_RULES: rules.map(rule => '  - ' + JSON.stringify(rule)).join('\n'), COMMAND: command, ITEM_GROUPS: wizardGroups(), LANGUAGES: LANGUAGES.map(code => `${code} (${LANGUAGE_NAMES[code]})`).join(', '), LANGUAGE_CHOICES: LANGUAGES.join('|'), THEME_CHOICES: THEME_IDS.join('|') };
        // Insert argv literally in one pass: replacement-string $&, $` and $'
        // syntax, or a placeholder-looking path, must never expand as a template.
        template = template.replace(token, (_match, key: string) => {
            if (!Object.hasOwn(replacements, key))
                throw new Error('Unresolved bundled skill placeholder');
            return replacements[key as keyof typeof replacements];
        });
    }
    return template;
}

function withMenuDescription(template: string, describe: (english: string) => string): Buffer {
    const header = /^(---\r?\nname: [^\r\n]+\r?\ndescription: )([^\r\n]+)(?=\r?\n)/u.exec(template);
    if (!header)
        throw new Error('Invalid bundled skill description');
    return Buffer.from(header[1]! + describe(header[2]!) + template.slice(header[0].length));
}

function localizedSkill(template: string, external: boolean, language: Language): Buffer {
    return withMenuDescription(template, english => {
        const description = t(external ? 'slash.tui_description' : 'slash.config_description', language, {}, english);
        if (description === english)
            return english;
        // Quote a translated description as one YAML string without changing the header structure.
        return JSON.stringify(description).replace(/[\u0085\u2028\u2029]/gu, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
    });
}

export function renderSkill(launch: LaunchSpec, external = false, language: Language = 'en'): Buffer {
    return localizedSkill(renderedSkill(skillTemplate(external), launch, external), external, language);
}

/** Check complete installed bytes, including the executable, permission rules and fallback body. */
export function skillMenuStatus(launch: LaunchSpec, external: boolean, language: Language, installed: Buffer | null): 'current' | 'refresh' | 'mismatch' {
    if (installed === null)
        return 'mismatch';
    const source = skillTemplate(external);
    const template = renderedSkill(source, launch, external);
    if (installed.equals(localizedSkill(template, external, language)))
        return 'current';
    if (LANGUAGES.some(code => code !== language && installed.equals(localizedSkill(template, external, code))))
        return 'refresh';
    if (!external) {
        const previous = renderedSkill(source, launch, false, 'before-shortcuts');
        if (LANGUAGES.some(code => installed.equals(localizedSkill(previous, false, code)))) return 'refresh';
    }
    // The older resource predating argument help had an English-only description.
    const legacy = external ? 'Open the local external terminal status line configuration editor.'
        : 'Configure the installed claude-statusline display and Claude Code host settings.';
    return installed.equals(withMenuDescription(renderedSkill(source, launch, external, 'legacy'), () => legacy)) ? 'refresh' : 'mismatch';
}
export interface Inventory {
    schema_version: 1;
    backend_version: string;
    mod_version: string;
    protocol_version: number;
    files: Record<string, string>;
}
export interface Bundle {
    files: Map<string, Buffer>;
    inventory: Inventory;
}
export function inventory(files: ReadonlyMap<string, Buffer>, spec: ModSpec, version = VERSION): Inventory {
    const manifest = JSON.parse(files.get('.claude-plugin/plugin.json')!.toString('utf8'));
    if (manifest.name !== spec.name || manifest.version !== version)
        throw new Error('Bundled Mod/backend identity or version mismatch');
    return { schema_version: 1, backend_version: version, mod_version: version, protocol_version: spec.protocol, files: Object.fromEntries([...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([name, raw]) => [name, digest(raw)])) };
}
export function sourceFiles(root: string): Map<string, Buffer> {
    const names = new Set(['.claude-plugin/plugin.json', 'hooks/hooks.json']);
    function walk(path: string): void {
        if (isLinkOrReparse(path))
            throw new Error('Bundled Mod contains a link or reparse point');
        for (const entry of fs.readdirSync(path, { withFileTypes: true })) {
            const target = join(path, entry.name);
            safeTarget(root, target);
            if (entry.isDirectory())
                walk(target);
            else if (entry.isFile() && entry.name.endsWith('.ts'))
                names.add(relative(root, target).replaceAll('\\', '/'));
        }
    }
    for (const directory of ['hooks', 'lib', 'ui'])
        if (fs.existsSync(join(root, directory)))
            walk(join(root, directory));
    return new Map([...names].sort().map(name => { const path = join(root, name); safeTarget(root, path); return [name, fs.readFileSync(path)]; }));
}
export function bundledFiles(spec: ModSpec, target?: { root: string; version: string }): Bundle {
    const root = target?.root ?? join(resourceRoot, spec.name), path = join(root, 'resource-manifest.json');
    let files: Map<string, Buffer>, record: Inventory;
    if (fs.existsSync(path)) {
        record = JSON.parse(fs.readFileSync(path, 'utf8')) as Inventory;
        files = new Map(Object.keys(record.files).map(name => { safeTarget(root, join(root, name)); return [name, fs.readFileSync(join(root, name))]; }));
        if (JSON.stringify(record) !== JSON.stringify(inventory(files, spec, target?.version ?? VERSION)))
            throw new Error('Bundled resource inventory does not match');
    }
    else {
        if (target) throw new Error('Target package resource manifest is missing');
        const checkout = fileURLToPath(new URL('../../../../../', import.meta.url));
        if (!fs.existsSync(join(checkout, 'tsconfig.tools.json')))
            throw new Error('Bundled resources are missing; reinstall the package');
        files = sourceFiles(join(checkout, 'mods', spec.name));
        record = inventory(files, spec);
    }
    files.set('resource-manifest.json', jsonBytes(record));
    return { files, inventory: record };
}
