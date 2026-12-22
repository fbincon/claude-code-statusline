import { bounded, fitIcons, type IconVariant, type Representation } from './fitting.js';
import { effortIdentity, sessionEffortEnabled, subagentEffort, type SubagentEffort } from './subagent-effort.js';
import type { RenderTrace } from './trace.js';
import { sampleAgents, scenarioSource, SAMPLE_NOW, SAMPLE_MODEL, SAMPLE_EFFORT, SAMPLE_PROJECT } from './sample-scenarios.js';
import { BY_SCOPE } from '../config/catalog.js';
import { effortFallback } from '../editor/effort-fallback.js';
import { autoIcon, isAutoIconMode } from '../icons.js';
import type { PreviewScenario } from '../editor/preview-settings.js';
import { foregroundPaint } from './gradients.js';
import { groupedRows } from './groups.js';
import { indicator, adaptiveIndicator } from './indicators.js';
import { externalPresentation } from './extensions.js';
import { separators, type RowSeparators } from './palette.js';
import { fileLink } from '../terminal/links.js';
import { withLink } from './layout.js';
import type { FitObserver } from './trace.js';
import type { DisplayDraft, InstanceDraft, ItemOptionsDraft } from '../contracts/ui.js';
import { int, numeric, object, own, type Data } from '../runtime/values.js';
import { divideIntegers } from '../numbers.js';
import type { RenderEnvironment } from './context.js';
import * as formatters from './formatters.js';
import * as metrics from './metrics.js';
import * as preferences from './preferences.js';
import * as appearance from './appearance.js';
import * as visibility from './visibility.js';
import * as powerline from './powerline.js';
import { componentSeparator, literal, fitRow, type Cell } from './components.js';
import { RESET } from './styles.js';
import { trim } from '../runtime/transcript.js';
export const DEFAULT_COLUMNS = 80;
const ICONS = new Map([['pending', '…'], ['running', '⏱'], ['completed', '✓'], ['failed', '✗'], ['killed', '■'], ['paused', '⏳'], ['waiting', '⏳']]);
const DROP = ['current-dir', 'tokens', 'context-window-size', 'context-tokens', 'context-used', 'context-remaining', 'model-with-effort', 'effort', 'model', 'task'];
type Palette = Record<'status' | 'name' | 'model' | 'context' | 'elapsed' | 'task' | 'tokens' | 'directory' | 'separator' | 'reset', string>;
const DEFAULT: Palette = { status: '\x1b[1;38;2;142;211;211m', name: '\x1b[1;38;2;246;226;183m', model: '\x1b[1;38;2;246;226;183m', context: '\x1b[1;38;2;242;181;144m', elapsed: '\x1b[1;38;2;142;211;211m', task: '\x1b[1;38;2;171;223;167m', tokens: '\x1b[1;38;2;233;144;169m', directory: '\x1b[1;38;2;171;223;167m', separator: '\x1b[90m', reset: RESET };
const ANSI: Palette = { status: '\x1b[1;36m', name: '\x1b[1;33m', model: '\x1b[1;33m', context: '\x1b[1;33m', elapsed: '\x1b[1;36m', task: '\x1b[1;32m', tokens: '\x1b[1;35m', directory: '\x1b[1;32m', separator: '\x1b[90m', reset: RESET };
const EMPTY = Object.fromEntries(Object.keys(DEFAULT).map(key => [key, ''])) as Palette;
interface Part extends IconVariant {
    adaptive?: Representation[];
    item: string;
    semanticGroup?: string;
    priority: number;
    style: string;
    used: number | null;
    type: string;
}
function paletteFor(config: DisplayDraft): Palette { return !config.use_colors ? EMPTY : appearance.themedPalette(config.palette === 'ansi' ? ANSI : DEFAULT, config, true); }
interface Prepared {
    colors: powerline.ColorCursor;
    palette: Palette;
    nodes: Map<string, InstanceDraft>;
    options: Map<string, ReturnType<typeof preferences.optionsFor>>;
    enabled: InstanceDraft[];
    literals: Map<InstanceDraft, string>;
    literalTruncated?: Set<InstanceDraft>;
    legacyFitting: boolean;
    measure: (text: string) => number;
}
function prepare(config: DisplayDraft, trace?:RenderTrace): Prepared {
    const nodes = new Map<string, InstanceDraft>(), options = new Map<string, ReturnType<typeof preferences.optionsFor>>();
    const enabled = config.subagents.enabled ? config.subagents.instances.filter(node => node.enabled) : [];
    const literalTruncated = trace ? new Set<InstanceDraft>() : undefined;
    const literals = new Map<InstanceDraft, string>(), widths = new Map<string, number>();
    for (const node of config.subagents.instances) {
        nodes.set(node.id, node);
        if (!options.has(node.id)) options.set(node.id, [{ ...config.formatting, ...node.options.formatting }, node.options]);
    }
    for (const node of enabled) if (node.type_id === 'text') literals.set(node, literal(node, config, 'subagent', literalTruncated ? () => literalTruncated.add(node) : undefined));
    return { colors: powerline.cursor('subagent',trace), palette: paletteFor(config), nodes, options, enabled, literals, literalTruncated,
        legacyFitting: preferences.legacyFitting(config.subagents.instances.map(node => node.options)),
        measure(text) {
            let width = widths.get(text);
            if (width === undefined) {
                width = formatters.displayWidth(text);
                // Bound retained strings within this render. Always measure the
                // whole string so combining marks across parts remain correct.
                if (widths.size < 1024) widths.set(text, width);
            }
            return width;
        } };
}
function finite(value: unknown): number | null { const n = numeric(value); return n !== null && Number.isFinite(n) ? n : null; }
/** Default Unicode caseless matching; dotted/dotless I and Cherokee retain UCD rules. */
export function caseFold(text: string): string {
    if (/^[\x00-\x7f]*$/u.test(text))
        return text.toLowerCase();
    return [...text].map(char => {
        const code = char.codePointAt(0)!;
        // Python 3.14 uses UCD 16; Node 24's newer casing adds these UCD 17 capitals.
        if ([0x131, 0xa7ce, 0xa7d2, 0xa7d4].includes(code) || code >= 0x16ea0 && code <= 0x16eb8)
            return char;
        return code >= 0x13a0 && code <= 0x13ff || code >= 0xab70 && code <= 0xabbf ? char.toUpperCase() : char.toLowerCase().toUpperCase().toLowerCase();
    }).join('');
}
export function upperFirst(text: string): string {
    const chars = [...text];
    if (!chars.length)
        return '';
    const code = chars[0]!.codePointAt(0)!;
    const unchanged = [0xa7cf, 0xa7d3, 0xa7d5].includes(code) || code >= 0x16ebb && code <= 0x16ed3;
    return (unchanged ? chars[0]! : chars[0]!.toUpperCase()) + chars.slice(1).join('');
}
function model(task: Data): string | null { const value = formatters.sanitizePayloadText(task.model); return value?.replace(/^claude-/u, '') || null; }
function formattedAgentType(value: unknown): string {
    return formatters.sanitizePayloadText(value)?.replace(/[_-]+/gu, ' ').split(/\s+/u).filter(Boolean).map(upperFirst).join(' ') ?? '';
}
function elapsed(task: Data, now: number): string | null {
    if (!['pending', 'running', 'waiting', 'paused'].includes(task.status as string)) {
        const duration = finite(task._frozen_duration_ms);
        return duration !== null && duration >= 0 ? formatters.formatDuration(duration / 1000) : null;
    }
    const start = finite(task.startTime);
    return start === null ? null : formatters.formatDuration(Math.max(0, (now - start) / 1000));
}
function context(task: Data, remaining: boolean, env: RenderEnvironment): string | null {
    const count = finite(task.tokenCount), window = finite(task.contextWindowSize);
    if (count === null || count < 0 || window === null || window <= 0)
        return null;
    const ratio = count * 100 / window;
    if (!Number.isFinite(ratio))
        return null;
    const used = BigInt(Math.trunc(ratio + 0.5)), left = 100n - used;
    return env.language.text(remaining ? 'context.remaining' : 'context.used', { percentage: remaining ? left < 0n ? 0n : left > 100n ? 100n : left : used });
}
function partsFor(task: Data, config: DisplayDraft, now: number, env: RenderEnvironment, prepared: Prepared, session: string | null, project?: unknown, showIcons = true): Part[] {
    const p = prepared.palette, language = env.language, text = (key: string, params: Data) => language.text(key, params);
    let agentName: string | undefined, modelName: string | null | undefined, duration: string | null | undefined;
    let configuredEffort: SubagentEffort | undefined, inheritedEffort: SubagentEffort | undefined;
    const name = () => agentName ??= formatters.sanitizePayloadText(task.name) || formattedAgentType(task.agentType) ||
        formattedAgentType(task.type) || language.text('agent.fallback');
    const taskModel = () => modelName === undefined ? modelName = model(task) : modelName;
    const effort = (options: ItemOptionsDraft) => {
        configuredEffort ??= subagentEffort(task, false, session, undefined, now);
        const selected = effortFallback(options) === 'session' && configuredEffort.status === 'not_observed'
            ? inheritedEffort ??= subagentEffort(task, true, session, env.sessionEffort, Math.round(now))
            : configuredEffort;
        const value = language.value('effort', selected.value) as string | null;
        return value && selected.source === 'inherited_session' ? '~' + value : value;
    };
    const taskElapsed = () => duration === undefined ? duration = elapsed(task, now) : duration;
    let state: string | undefined;
    const status = (separatePaused: boolean) => {
        state ??= caseFold(formatters.sanitizePayloadText(task.status) ?? '');
        return separatePaused && state === 'paused' ? '⏸' : ICONS.get(state) ?? '?';
    };
    const result: Part[] = [];
    for (const node of prepared.enabled) {
        const item = node.type_id;
        if (item === 'spacer') {
            env.trace?.mark('subagent',node.id,'spacer');
            result.push({ item: node.id, text: '', priority: node.options.priority, style: '', used: null, type: item });
            continue;
        }
        if (item === 'text') {
            const value = prepared.literals.get(node)!;
            if(value) env.trace?.mark('subagent',node.id,'visible');
            if(prepared.literalTruncated?.has(node)) env.trace?.mark('subagent',node.id,'truncated');
            if (value) result.push({ item: node.id, text: value, priority: node.options.priority, style: '', used: null, type: item });
            continue;
        }
        const [fmt, options] = prepared.options.get(node.id)!;
        const hasAutoIcon = showIcons && options.icon === null && autoIcon('subagent', item, fmt.icons) !== null;
        const graphical = options.presentation === 'bar' || options.presentation === 'adaptive';
        let iconText: string | undefined, adaptive: Representation[] | undefined;
        let value: string | null, style: string;
        switch (item) {
            case 'external-value': {
                const view = env.source?.(node, task, typeof task.id === 'string' ? task.id : undefined);
                value = externalPresentation(node, view, env, fmt, false, 'subagent').text;
                if (hasAutoIcon) iconText = externalPresentation(node, view, env, fmt, true, 'subagent').text;
                style = p.task; break;
            }
            case 'status': case 'status-elapsed': {
                const duration = item === 'status-elapsed' ? taskElapsed() : null;
                value = status(fmt.icons === 'unicode' || isAutoIconMode(fmt.icons)) + (duration ? ' ' + duration : '');
                style = item === 'status' ? p.status : p.elapsed; break;
            }
            case 'name': value = name(); style = p.name; break;
            case 'model': case 'model-with-effort': {
                value = preferences.modelName(taskModel(), fmt);
                if (item === 'model-with-effort' && value) {
                    const selected = effort(options);
                    if (selected) value += '/' + selected;
                }
                style = p.model; break;
            }
            case 'effort': value = effort(options); style = p.model; break;
            case 'context-tokens': value = metrics.tokenRatio(task.tokenCount, task.contextWindowSize, language, fmt); style = p.context; break;
            case 'context-window-size': {
                const capacity = metrics.tokenCount(task.contextWindowSize);
                const number = fmt.number_format !== 'legacy' ? preferences.number(task.contextWindowSize, fmt) : capacity !== null && capacity !== 0n ? formatters.humanizeTokens(task.contextWindowSize) : null;
                value = number ? text('context.window', { value: number }) : null; style = p.context; break;
            }
            case 'context-remaining': case 'context-used': {
                style = p.context;
                if (options.presentation === 'adaptive') {
                    const base = adaptiveIndicator(task, item, 'subagent', options, fmt, language, now / 1000, false);
                    const decorated = base && hasAutoIcon ? adaptiveIndicator(task, item, 'subagent', options, fmt, language, now / 1000, true) : null;
                    value = base?.text ?? null;
                    iconText = decorated?.text;
                    adaptive = base && decorated ? base.adaptive.map((variant, i) => ({ ...variant, iconText: decorated.adaptive[i]?.text })) : base?.adaptive;
                } else if (options.presentation === 'bar') {
                    value = indicator(task, item, 'subagent', options, fmt, language, now / 1000, false);
                    if (value && hasAutoIcon) iconText = indicator(task, item, 'subagent', options, fmt, language, now / 1000, true) ?? undefined;
                } else value = context(task, item === 'context-remaining', env);
                break;
            }
            case 'elapsed': value = taskElapsed(); style = p.elapsed; break;
            case 'task': {
                const label = formatters.sanitizePayloadText(task.label) || formatters.sanitizePayloadText(task.description);
                value = label && caseFold(label) !== caseFold(name()) ? label : null; style = p.task; break;
            }
            case 'tokens': {
                const tokens = fmt.number_format !== 'legacy' ? preferences.number(metrics.tokenCount(task.tokenCount), fmt) : formatters.humanizeTokens(task.tokenCount);
                value = fmt.number_format !== 'legacy' ? tokens : tokens !== null ? text('tokens.count', { value: tokens }) : null; style = p.tokens; break;
            }
            case 'current-dir': value = formatters.directoryLabel(task.cwd, config.directory_style, project, env); style = p.directory; break;
            default: throw new Error('Unknown subagent component');
        }
        if (!value)
            continue;
        let risk: number | null = null;
        if (options.visibility !== 'always') {
            risk = visibility.usedPercentage(task, item, 0, 'subagent');
            if (!visibility.visible(options, item, risk)) {
                env.trace?.mark('subagent',node.id,'condition_hidden'); continue;
            }
        }
        if (item !== 'external-value' && !graphical) {
            if (hasAutoIcon) iconText = preferences.decorate(value, item, 'subagent', fmt, options, language);
            value = preferences.decorate(value, item, 'subagent', fmt, options, language, undefined, false);
        }
        let maximum = options.max_width;
        if (item === 'task' && config.subagents.task_max_width !== null)
            maximum = maximum ? Math.min(maximum, config.subagents.task_max_width) : config.subagents.task_max_width;
        if (adaptive) {
            const fitting = { text: value, iconText, adaptive, onAdapt: env.trace?.adapt('subagent', node.id) };
            if (maximum !== null) bounded(fitting, maximum);
            ({ text: value, iconText } = fitting);
            if (!value) env.trace?.mark('subagent',node.id,'width_omitted');
        } else if (maximum !== null) {
            if (prepared.measure(value) > maximum) {
                env.trace?.mark('subagent', node.id, 'truncated');
                iconText = undefined;
            }
            if (iconText !== undefined && prepared.measure(iconText) > maximum) iconText = undefined;
            value = formatters.truncateText(value, maximum);
        }
        if (!value) continue;
        env.trace?.mark('subagent',node.id,'visible');
        if (item === 'context-used' || item === 'context-remaining') {
            const count = metrics.tokenCount(task.tokenCount), capacity = metrics.tokenCount(task.contextWindowSize);
            risk = count !== null && capacity ? divideIntegers(count, capacity) * 100 : null;
            const styled = preferences.threshold(style + value, risk, fmt, config, p.context);
            style = styled.slice(0, -value.length);
        }
        if (item === 'current-dir') {
            const target = fileLink(task.cwd);
            value = withLink(value, target, options.link, env.links);
            if (iconText !== undefined) iconText = withLink(iconText, target, options.link, env.links);
        }
        result.push({ item: node.id, text: value, iconText, adaptive, priority: options.priority,
            semanticGroup: item === 'external-value' ? undefined : BY_SCOPE.subagent.get(item)?.group,
            style, used: risk, type: item });
    }
    return result;
}
function joinParts<T extends Pick<Cell, 'type' | 'semanticGroup'>>(parts: readonly T[], separators: RowSeparators, textOf: (part: T) => string): string {
    return parts.map((part, i) => (i ? componentSeparator(parts[i - 1]!, part, separators, 'subagent') : '') + textOf(part)).join('');
}
function fit(parts: Part[], columns: number, measure: Prepared['measure'], plain: (parts: readonly Part[]) => string, observe?: FitObserver): Part[] {
    let measured: number | undefined;
    const width = () => measured ??= measure(plain(parts)), remove = (item: string) => { if(parts.some(p=>p.item===item)) observe?.(item,'width_omitted'); parts = parts.filter(part => part.item !== item); measured = undefined; };
    const shorten = (item: string) => {
        const part = parts.find(p => p.item === item);
        if (!part) return;
        const text = formatters.truncateText(part.text, Math.max(0, measure(part.text) - (width() - columns)));
        if (text === part.text) return;
        observe?.(item, text ? 'truncated' : 'width_omitted');
        parts = text ? parts.map(p => p.item === item ? { ...p, text, iconText: undefined } : p) : parts.filter(p => p.item !== item);
        measured = undefined;
    };
    if (width() <= columns)
        return parts;
    shorten('task');
    for (const item of DROP) {
        if (width() <= columns)
            break;
        remove(item);
    }
    if (width() > columns)
        shorten('name');
    if (parts.some(p => ['status', 'status-elapsed'].includes(p.item)))
        for (const item of ['name', 'elapsed']) {
            if (width() <= columns)
                break;
            remove(item);
        }
    while (parts.length > 1 && width() > columns)
        remove([...parts].reverse().find(p => !['status', 'status-elapsed'].includes(p.item))?.item ?? parts.at(-1)!.item);
    if (parts.length && width() > columns) {
        const text = formatters.truncateText(parts[0]!.text, columns, '');
        observe?.(parts[0]!.item,text?'truncated':'width_omitted');
        parts = text ? [{ ...parts[0]!, text, iconText: undefined }] : [];
    }
    return parts;
}
export function renderTask(task: Data, config: DisplayDraft, env: RenderEnvironment, columns = DEFAULT_COLUMNS, nowMs = env.now() * 1000): string {
    return renderPrepared(task, config, env, columns, nowMs, prepare(config, env.trace), null);
}
function renderPrepared(task: Data, config: DisplayDraft, env: RenderEnvironment, columns: number, nowMs: number, prepared: Prepared, session: string | null): string {
    if (!prepared.enabled.length) return '';
    return drawParts(partsFor(task, config, nowMs, env, prepared, session), config, env, columns, prepared);
}
function drawParts(parts: Part[], config: DisplayDraft, env: RenderEnvironment, columns: number, prepared: Prepared, showIcons = true): string {
    const p = prepared.palette, rowSeparators = separators(config, p);
    const styled = (part: Part, text = part.text) => part.style + text + (part.style ? p.reset : '');
    const cell = (node: InstanceDraft, part: Part | undefined, useAppearance = true): Cell => {
        const { options, type_id: type, id } = node;
        const draw = (text: string | undefined, trace?: RenderTrace) => {
            if (text === undefined || !part) return undefined;
            const body = styled(part, text);
            return useAppearance ? appearance.apply(body, config, type, options, 'subagent', part.used, trace, id) : body;
        };
        return {
            id, type, semanticGroup: part?.semanticGroup,
            text: draw(part?.text, env.trace) ?? '', iconText: showIcons ? draw(part?.iconText) : undefined,
            adaptive: part?.adaptive?.map(variant => ({ ...variant, text: draw(variant.text) ?? '', iconText: showIcons ? draw(variant.iconText) : undefined })),
            onAdapt: part?.adaptive ? env.trace?.adapt('subagent', id) : undefined,
            paint: foregroundPaint(options.foreground_gradient, config, appearance.riskColor(part?.used ?? null, config)),
            priority: options.priority, spacer: type === 'spacer' && node.enabled,
        };
    };
    if (config.subagents.groups.length || config.subagents.instances.some(node => node.options.presentation === 'adaptive')) {
        const byId = new Map(parts.map(part => [part.item, part]));
        const cells = config.subagents.instances.map(node => cell(node, byId.get(node.id)));
        return groupedRows(cells, config.subagents.groups, config, 'subagent', columns, rowSeparators, false, env.trace?.fit('subagent'), prepared.colors).join('');
    }
    if (parts.some(part => part.item !== part.type || part.type === 'text' || part.type === 'spacer')) {
        const cells = parts.map(part => cell(prepared.nodes.get(part.item)!, part, part.type !== 'text' && part.type !== 'spacer'));
        return fitRow(cells, columns, config, side => joinParts(side, rowSeparators, cell => cell.paint?.(cell.text) ?? cell.text), prepared.measure, env.trace?.fit('subagent'), prepared.colors);
    }
    if (config.separator_style === 'powerline') {
        const blocks = parts.map(part => cell(prepared.nodes.get(part.item)!, part));
        return powerline.fit(blocks, columns, config, env.trace?.fit('subagent'), prepared.colors);
    }
    const plainSeparators = config.use_colors ? separators(config, EMPTY) : rowSeparators;
    const plain = (values: readonly Part[]) => joinParts(values, plainSeparators, part => part.text);
    if (prepared.legacyFitting && parts.length > 1 && prepared.measure(plain(parts)) > columns) {
        parts = [...parts];
        while (parts.length > 1 && prepared.measure(plain(parts)) > columns) {
            let victim = 0;
            for (let i = 1; i < parts.length; i++)
                if (parts[i]!.priority <= parts[victim]!.priority)
                    victim = i;
            env.trace?.mark('subagent',parts[victim]!.item,'priority_omitted');
            parts.splice(victim, 1);
        }
    }
    parts = fit(parts, columns, prepared.measure, plain, env.trace?.fit('subagent'));
    const decorated = showIcons ? fitIcons(parts, columns, candidates => prepared.measure(plain(candidates))) : parts;
    const content = joinParts(decorated, rowSeparators, part => {
        const options = prepared.options.get(part.item)![1];
        const value = config.theme !== 'classic' || options.foreground !== null || options.background !== null || options.foreground_gradient ? appearance.apply(styled(part), config, part.type, options, 'subagent', part.used,env.trace,part.item) : styled(part);
        return foregroundPaint(options.foreground_gradient, config, appearance.riskColor(part.used, config))?.(value) ?? value;
    });
    return prepared.measure(content) > columns ? formatters.truncateText(plain(parts), columns) : content;
}
export interface AgentRowPresentation {
    nested?: boolean;
    upstream?: 'hidden' | 'body';
}

interface OrderedTasks {
    tasks: readonly unknown[];
    sessionId: unknown;
    projectDirectory?: unknown;
    columns: number | ReadonlyMap<string, number>;
    presentation?: ReadonlyMap<string, AgentRowPresentation>;
    /** Lower bound on serialized bytes for bounded transports, in UTF-16 code units. */
    maxOutputUnits?: number;
    /** A stream can impose a tighter serialized budget on optional decoration. */
    fitsIconOutput?: (rows: readonly AgentTaskRow[], outputUnits: number) => boolean;
}

interface AgentTaskRow { id: string; content: string }

// Charge for retained strings and parts in addition to the output's hard bound.
const ICON_REPLAY_UNITS = 8 * 1024 * 1024;
function replayUnits(parts: readonly Part[]): number {
    return parts.reduce((sum, part) => sum + 64 + part.text.length + (part.iconText?.length ?? 0) +
        (part.adaptive?.reduce((total, variant) => total + 32 + variant.text.length + (variant.iconText?.length ?? 0), 0) ?? 0), 0);
}

/** Allocate a finite quota by visibility, then paint with the host's row order. */
export function renderOrderedTasks(batch: OrderedTasks, config: DisplayDraft, env: RenderEnvironment, nowMs?: number) {
    const seen = new Set<string>(), rows: AgentTaskRow[] = [];
    type Candidate = { task: Data; columns: number; index: number; row: (typeof rows)[number]; parts?: Part[] };
    const candidates: [Candidate[], Candidate[], Candidate[]] = [[], [], []];
    const upstreamBodies = [0, 0, 0];
    const session = env.sessionEffort ? effortIdentity(batch.sessionId) : null;
    const timed = config.subagents.enabled && config.subagents.instances.some(node => node.enabled && ['elapsed', 'status-elapsed'].includes(node.type_id));
    const { row_limit: limit, visibility, hide_completed: hideCompleted } = config.subagents;
    const maxUnits = batch.maxOutputUnits ?? Infinity;
    const fitsIconOutput = batch.fitsIconOutput;
    let remember = fitsIconOutput !== undefined && config.subagents.instances.some(node => node.enabled &&
        node.options.icon === null && autoIcon('subagent', node.type_id, node.options.formatting.icons ?? config.formatting.icons) !== null);
    let failed = false, idUnits = 0, retained = 0;
    const markHidden = (id: string) => {
        if (!env.trace) return;
        env.trace.select('subagent', id);
        for (const node of config.subagents.instances) if (node.enabled) env.trace.mark('subagent', node.id, 'row_hidden');
    };
    for (const task of batch.tasks) {
        if (!object(task) || typeof task.id !== 'string' || !trim(task.id) || seen.has(task.id))
            continue;
        const id = task.id, index = rows.length, row = { id, content: '' };
        seen.add(id);
        rows.push(row);
        idUnits += id.length;
        if (idUnits > maxUnits) return { rows: [], failed: true };
        env.trace?.begin('subagent', id);
        const columns = typeof batch.columns === 'number' ? batch.columns : batch.columns.get(id);
        const presentation = batch.presentation?.get(id), completed = task.status === 'completed';
        if (columns === undefined) { failed = true; continue; }
        const priority = limit === null ? 0 : completed ? 2 : presentation?.nested ? 1 : 0;
        if (presentation?.upstream === 'body') {
            // An upstream body in this tier may already use one of its slots.
            if (columns > 0) upstreamBodies[priority] = upstreamBodies[priority]! + 1;
            continue;
        }
        if (presentation?.upstream === 'hidden' || visibility === 'running' && task.status !== 'running' || hideCompleted && completed || limit === 0) {
            markHidden(id);
            continue;
        }
        if (columns > 0) candidates[priority].push({ task, columns, index, row });
    }

    // Width and content do not depend on the continuous color index. Retain
    // observations when priority can change the eventual order of those colors.
    const reorderColors = config.use_colors && config.separator_style === 'powerline' &&
        config.powerline.color_mode === 'continuous' && (candidates[1].length > 0 || candidates[2].length > 0);
    const trialEnv = reorderColors && env.trace ? { ...env, trace: undefined } : env;
    let endings: ReturnType<RenderEnvironment['agentEndings']> | undefined;
    let prepared: Prepared | undefined, trial: Prepared | undefined, sampledAt = nowMs;
    const readParts = (task: Data, id: string, rendering: Prepared, showIcons: boolean) => {
        const at = sampledAt ??= env.now() * 1000, start = timed ? finite(task.startTime) : null;
        if (start !== null && start >= 0 && ['completed', 'failed', 'killed', 'interrupted'].includes(task.status as string) &&
            !Object.hasOwn(task, '_frozen_duration_ms') && typeof batch.sessionId === 'string' && batch.sessionId) {
            endings ??= env.agentEndings(batch.sessionId);
            const evidence = own(endings, id);
            const end = typeof evidence === 'number' ? evidence : evidence?.endedAt;
            const turnStart = typeof evidence === 'number' ? evidence : evidence?.startedAt;
            if (end !== undefined && turnStart !== undefined && start <= turnStart && turnStart <= end && end <= at)
                task = { ...task, _frozen_duration_ms: end - start };
        }
        return partsFor(task, config, at, env, rendering, session, batch.projectDirectory, showIcons);
    };
    const draw = (entry: Candidate, showIcons: boolean, final = false) => {
        const { task, columns, row } = entry;
        env.trace?.select('subagent', row.id);
        let layout: Prepared | undefined, colorIndex = 0;
        try {
            const rendering = prepared ??= prepare(config, env.trace);
            if (!rendering.enabled.length) return true;
            const visitEnv = final ? env : trialEnv;
            layout = visitEnv === env ? rendering : trial ??= { ...rendering, colors: powerline.cursor('subagent') };
            colorIndex = layout.colors.index;
            const parts = entry.parts ?? readParts(task, row.id, rendering, showIcons);
            if (remember && entry.parts === undefined) {
                entry.parts = parts;
                retained += replayUnits(parts);
                // Keep the in-flight row's observation and release the cache on the plain pass.
                if (retained > ICON_REPLAY_UNITS) return false;
            }
            row.content = drawParts(parts, config, visitEnv, columns, layout, showIcons);
            if (!remember) {
                if (reorderColors && (row.content || env.trace)) entry.parts = parts;
                else delete entry.parts;
            }
        } catch {
            row.content = '';
            failed = true;
        }
        if (!row.content && layout) layout.colors.index = colorIndex;
        return true;
    };
    const paint = (showIcons: boolean): number | null => {
        let remaining = limit ?? Infinity, outputUnits = idUnits;
        const painted: Candidate[] = [];
        for (const [priority, group] of candidates.entries()) {
            remaining -= upstreamBodies[priority]!;
            for (const entry of group) {
                if (remaining <= 0) {
                    markHidden(entry.row.id);
                    continue;
                }
                if (!draw(entry, showIcons)) return null;
                outputUnits += entry.row.content.length;
                if (outputUnits > maxUnits) return null;
                if (entry.row.content) remaining--;
                if (reorderColors && entry.parts && (entry.row.content || env.trace)) painted.push(entry);
            }
        }
        if (prepared && (trialEnv !== env || painted.some((entry, i) => i > 0 && painted[i - 1]!.index > entry.index))) {
            // Color-dependent trace decisions come only from the final host order.
            prepared.colors.index = 0;
            for (const entry of painted.sort((a, b) => a.index - b.index)) {
                outputUnits -= entry.row.content.length;
                draw(entry, showIcons, true);
                outputUnits += entry.row.content.length;
            }
            if (outputUnits > maxUnits) return null;
        }
        return outputUnits;
    };
    let outputUnits = paint(true);
    if (!failed && remember && (outputUnits === null || !fitsIconOutput!(rows, outputUnits))) {
        // Optional prefixes do not affect the fitted text, row quota or upstream decisions.
        // Replay the same observations through the ordinary painter in host order.
        remember = false;
        if (prepared) prepared.colors.index = 0;
        if (trial) trial.colors.index = 0;
        rows.forEach(row => { row.content = ''; });
        outputUnits = paint(false);
    }
    if (outputUnits === null) return { rows: [], failed: true };
    return { rows, failed };
}
export function renderPayload(data: unknown, config: DisplayDraft, env: RenderEnvironment, nowMs?: number) {
    if (!object(data) || !Array.isArray(data.tasks)) return [];
    const width = int(data.columns), columns = width !== null && width > 0n ? Number(width) : DEFAULT_COLUMNS;
    // The callback keeps the other NDJSON records even if a task fails to render.
    return renderOrderedTasks({
        tasks: data.tasks, sessionId: data.session_id, projectDirectory: formatters.deepGet(data, ['workspace', 'project_dir']), columns,
    }, config, env, nowMs).rows;
}
export function previewRows(config: DisplayDraft, columns: number, env: RenderEnvironment, scenario: PreviewScenario = 'normal'): string[] {
    env={...env,source:scenarioSource(scenario),links:true};
    const tasks = sampleAgents(scenario);
    const session = 'preview-session';
    if (sessionEffortEnabled(config)) {
        env.sessionEffort = () => ({ status: 'observed', observation: {
            session_id: session, model_id: SAMPLE_MODEL, effort_level: SAMPLE_EFFORT, observed_at_ms: SAMPLE_NOW * 1000,
        } });
    }
    return renderPayload({ columns, tasks, session_id: session, workspace: { project_dir: SAMPLE_PROJECT } }, config, env, SAMPLE_NOW * 1000)
        .map(item => item.content).filter(Boolean);
}
