/** Bounded display and rendering changes relative to the immutable Python baseline. */
import { LEGACY_DISPLAY_SCHEMA, SCHEMA_VERSION } from '@fbincon/statusline-core/config/display';
import { canonical, decode } from '@fbincon/statusline-core/json';
import { pythonJson } from '@fbincon/statusline-core/json-text';
import { POWERLINE_FIELDS, POWERLINE_OPTIONS, SCOPE_LABEL_FIELDS } from '@fbincon/statusline-core/contracts/ui';
import { LANGUAGES } from '@fbincon/statusline-core/i18n/registry';
import { revision } from '@fbincon/statusline-platform/hash';

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const defaults = { padding: 'both', separator: 'arrow', start_cap: false, end_cap: true, color_mode: 'semantic' };

// Only the 40-cell composition samples lose the literal at the last edge.
// Construct the expected ANSI bytes independently of the production renderer.
const model = '60;53;72';
const agent = '31;65;72';
const reset = '\x1b[0m';
const body = (text: string, bg: string) => '\x1b[1;38;2;244;245;247;48;2;' + bg + 'm' + text + reset;
const padded = (text: string, bg: string) => body(' ', bg) + body(text, bg) + body(' ', bg);
const divider = (bg: string) => '\x1b[38;2;244;245;247;48;2;' + bg + 'm>' + reset;
const arrow = (bg: string, next?: string) => '\x1b[38;2;' + bg + (next ? ';48;2;' + next : '') + 'm\ue0b0' + reset;
const efforts = new Map([['en', 'high'], ['zh-cn', '高'], ['zh-hant', '高'], ['ja', '高'], ['ko', '높음']]);

export function mainPowerlineBaseline(id: string, value: string): string {
    if (!/^production-(en|zh-cn|zh-hant|ja|ko)-40$/u.test(id)) return value;
    const pair = body('claude-ts01', model) + divider(model) + body('Copy claude-ts01', model);
    const original = pair + arrow(model, agent) + body('中文 é 👩🏽‍💻', agent) + reset + '  ' + reset;
    if (value !== original) return value;
    return padded('claude-ts01', model) + divider(model) + padded('Copy claude-ts01', model) +
        arrow(model) + reset + ' '.repeat(7) + reset;
}

function agentPowerlineBaseline(id: string, value: string): string {
    const language = /^subagents-(.+)-40$/u.exec(id)?.[1];
    const effort = language && efforts.get(language);
    if (!effort) return value;
    const label = '探索 é 👩🏽‍💻';
    const engine = 'ts01/' + effort;
    const original = body('⏱ 1m 18s', agent) + divider(agent) + body(label, agent) + arrow(agent, model) + body(engine, model);
    if (value !== original) return value;
    return padded('⏱ 1m 18s', agent) + divider(agent) + padded(label, agent) + arrow(agent, model) + padded(engine, model) + arrow(model);
}

function display(value: unknown, schema: number = SCHEMA_VERSION): unknown {
    if (!object(value) || canonical(value.schema_version) !== canonical(8) ||
        !Array.isArray(value.instances) || Object.hasOwn(value, 'powerline') || Object.hasOwn(value, 'scope_label_style')) return value;
    return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
        if (key === 'schema_version') return [[key, schema], ['groups', []]];
        if (key === 'powerline_glyph') return [[key, item], ['powerline', defaults]];
        if (key === 'scope_labels' && schema === SCHEMA_VERSION)
            return [[key, item], ['scope_label_style', { text: null, foreground: null, background: null }]];
        return [[key, key === 'subagents' && object(item) ? { ...item, groups: [] } : item]];
    }));
}
export function appearanceBaseline(id: string, path: string, value: unknown): unknown {
    // The sample now counts only the running agent. The second agent is completed.
    if (id === 'preview-main-active-agents' && path === '/value/0' &&
        value === '\x1b[1;38;2;142;211;211mMain/Session\x1b[0m\x1b[90m | \x1b[0m\x1b[1;38;2;242;181;144mAgents 2\x1b[0m')
        return value.replace('Agents 2', 'Agents 1');
    if (typeof value === 'string' && path === '/value/0') return mainPowerlineBaseline(id, value);
    if (typeof value === 'string' && path === '/value/0/content') return agentPowerlineBaseline(id, value);
    if (/^display-v[1-8]-read$/u.test(id) && path === '/value/effective') return display(value);
    const read = id === 'ui-read' && path === '/value/response/result' || id === 'transaction-save-conflict-backup' && /^\/value\/(initial|first_save|reopen)\/response\/result$/u.test(path);
    if (read && object(value) && object(value.draft)) {
        const upgraded = display(value.draft.display);
        if (upgraded !== value.draft.display) return { ...value, draft: { ...value.draft, display: upgraded },
            revision: revision({ revision_version: 1, display: upgraded, host: value.draft.host, installation: value.installation }) };
    }
    if (id === 'portable-roundtrip-review-no-save' && /^\/value\/responses\/[12]\/response\/result\/draft\/display$/u.test(path)) return display(value);
    if (id === 'ui-describe' && path === '/value/response/result/editor_fields/global' && Array.isArray(value) && value.length === 18) {
        const fields = value.map(field => field.key === 'statusline_language' ? { ...field, choices: [...LANGUAGES] } : field);
        return [fields[0], ...SCOPE_LABEL_FIELDS, fields[1], ...POWERLINE_FIELDS, ...fields.slice(2)];
    }
    if (id === 'ui-describe' && path === '/value/response/result/options' && object(value) && !Object.hasOwn(value, 'powerline-padding'))
        return { ...value, ...POWERLINE_OPTIONS };
    if (typeof value !== 'string') return value;
    const stored = id === 'transaction-save-conflict-backup' && ['/value/after_first_save/config~1claude-statusline.json','/files_after/config~1claude-statusline.json'].includes(path);
    const portable = id === 'portable-roundtrip-review-no-save' && path === '/value/portable';
    const shown = id === 'cli-config-show' && path === '/value/stdout';
    if (!stored && !portable && !shown) return value;
    const parsed = decode(value);
    if (!object(parsed)) return value;
    const source = stored ? parsed : portable && object(parsed.draft) ? parsed.draft.display : parsed.display;
    const upgraded = display(source, shown ? SCHEMA_VERSION : LEGACY_DISPLAY_SCHEMA);
    if (upgraded === source) return value;
    const next = stored ? upgraded : portable ? { ...parsed, draft: { ...(parsed.draft as object), display: upgraded } } : { ...parsed, display: upgraded };
    return pythonJson(next, { indent: 2, ensureAscii: false }) + '\n';
}
