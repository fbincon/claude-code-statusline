import { bounded, fitIcons, limitIcon, type IconVariant, type Representation } from './fitting.js';
import { foregroundPaint, segmentPaint, type Paint } from './gradients.js';
import { alignedRows } from './alignment.js';
import { groupedRows } from './groups.js';
import { scopeLabelCondition } from './scope-label.js';
import { indicator, adaptiveIndicator } from './indicators.js';
import { externalPresentation } from './extensions.js';
import { BY_SCOPE } from '../config/catalog.js';
import { autoIcon } from '../icons.js';
import { fileLink, safeLink } from '../terminal/links.js';
import type { DisplayDraft, FormattingDraft, InstanceDraft } from '../contracts/ui.js';
import { int, numeric, truth, string, object, own, type Data } from '../runtime/values.js';
import { roundedInteger } from '../runtime/transcript.js';
import type { RenderEnvironment, UsageObservation, TaskObservation } from './context.js';
import type { Palette } from './palette.js';
import { paletteFor, separators } from './palette.js';
import { deepGet, directoryLabel, sanitizePayloadText, formatDuration, humanizeApiTokens } from './formatters.js';
import { renderTaskTimer } from './timer.js';
import * as metrics from './metrics.js';
import { worktreeEvidence, cacheMissText } from './host-fields.js';
import * as preferences from './preferences.js';
import * as visibility from './visibility.js';
import * as git from './git.js';
import * as live from './live.js';
import * as appearance from './appearance.js';
import * as layout from './layout.js';
import * as powerline from './powerline.js';
import { literal, fitRow, sameSemanticGroup, type Cell } from './components.js';
import { DEFAULT_ITEM } from '../config/defaults.js';
export interface RenderedItem extends IconVariant {
    adaptive?: Representation[];
    onAdapt?: (stage: Representation['stage']) => void;
    paint?: Paint;
    group?: string | null;
    prefer_slash_breaks?: boolean;
}
const RATE_LIMIT_ITEMS: Record<string, readonly [
    string,
    string
]> = { 'five-hour-limit': ['five_hour', '5h'], 'weekly-limit': ['seven_day', 'weekly'], 'spend-limit': ['spend_limit', 'spend'] };
const RESET_ITEMS: Record<string, readonly [
    string,
    string
]> = { 'five-hour-reset': ['five_hour', '5h'], 'weekly-reset': ['seven_day', 'weekly'] };
const LIVE_ITEMS = new Set(['run-state', 'permission-mode', 'active-agents', 'task-progress', 'last-tool', 'ttft', 'output-rate', 'prompt-input-tokens', 'prompt-output-tokens', 'prompt-cost']);
const SESSION_ITEMS = new Set(['session-cost', 'session-duration', 'api-duration', 'lines-changed']);
const CACHE_ITEMS = new Set(['cache-state', 'cache-expires', 'cache-misses', 'api-requests']);
const GIT_ITEMS = new Set(['git-branch', 'git-changes', 'git-ahead-behind']);
const SPEND_ITEMS = new Set(['spend-amount', 'spend-period']);
export function liveDirectory(data: unknown): string | null {
    for (const path of [['workspace', 'current_dir'], ['cwd'], ['worktree', 'path'], ['workspace', 'project_dir']]) {
        const value = deepGet(data, path);
        if (typeof value === 'string' && value)
            return value;
    }
    return null;
}
export function enabledIds(config: DisplayDraft): string[] { return config.instances.filter(node => node.enabled).map(node => node.id); }
export class RenderState {
    readonly data: Data;
    readonly liveDir: string | null;
    readonly instances: Map<string, InstanceDraft>;
    fmt: FormattingDraft;
    private gitValue: Data | null | undefined;
    private usageValue: UsageObservation | null | undefined;
    private liveValue: Data | undefined;
    private timeValue: number | undefined;
    private branchValue: Data | undefined;
    private activeValue: Data | undefined;
    private taskValue: TaskObservation | null | undefined;
    constructor(data: unknown, readonly config: DisplayDraft, readonly palette: Palette, readonly inner: string, readonly env: RenderEnvironment) {
        this.data = object(data) ? data : {};
        this.liveDir = liveDirectory(data);
        this.instances = new Map(config.instances.map(node => [node.id, node]));
        this.fmt = config.formatting;
    }
    text(key: string, params: Data = {}): string { return this.env.language.text(key, params); }
    now(): number { return this.timeValue ??= this.env.now(); }
    styled(text: string | null | undefined, style: string, group: string | null = null): RenderedItem | null { return text ? { text: style + text + this.palette.reset, group } : null; }
    liveData(): Data { return this.liveValue ??= this.env.live(this.data, this.now() * 1000); }
    branchData(): Data { return this.branchValue ??= this.env.branchDiff(this.liveDir, this.config.metrics.branch_diff_base_ref); }
    totals(): UsageObservation | null { if (this.usageValue === undefined)
        this.usageValue = this.env.usage(this.data); return this.usageValue; }
    rawTotals() { return this.totals()?.counts ?? null; }
    scopeLabelEligible(): boolean { return scopeLabelCondition(this.config, this.env, this.data) === 'active'; }
    gitData(): Data | null { if (!this.liveDir)
        return null; if (this.gitValue === undefined)
        this.gitValue = this.env.git(this.liveDir, this.data.session_id ?? null); return this.gitValue; }
    git(): RenderedItem | null { const result = this.gitData(), text = result ? git.segment(result, this.palette, this.env.language, this.env.compactStaged) : null; return text ? { text, group: 'repo' } : null; }
    hostname(): RenderedItem | null { const name = sanitizePayloadText(this.env.hostname()); return this.styled(name ? this.text('host', { value: name }) : null, this.palette.directory, 'location'); }
    promptTimer(): RenderedItem | null {
        if (this.taskValue === undefined)
            this.taskValue = this.env.taskSnapshot ?? this.env.task(this.data);
        const observation = this.taskValue;
        if (!observation) return null;
        const text = renderTaskTimer(observation.state, observation.sample, (key, params) => this.text(key.replace(/^statusline\./u, ''), params),
            this.palette, observation.displaySeconds);
        return text ? { text } : null;
    }
    activeTimer(): RenderedItem | null {
        const point = this.activeValue ??= this.env.activePoint(this.data);
        if (point.pending === true)
            return this.styled(this.text('active', { value: '…' }), this.palette.timer);
        if (point.value == null)
            return null;
        return this.styled(this.text('active', { value: formatDuration(point.displaySeconds ?? point.value) }), this.palette.timer);
    }
    private rateLimit(field: string, label: string): RenderedItem | null {
        const window = metrics.liveRateWindow(this.data, field, this.now());
        if (!window)
            return null;
        const used = window.used_percentage, integer = int(used), number = numeric(used);
        if (number === null || (integer === null && !Number.isFinite(number)) || number < 0)
            return null;
        const left = integer !== null ? integer >= 100n ? 0n : 100n - integer : number >= 100 ? 0n : roundedInteger(100 - number), value = this.fmt.allowance === 'used' ? integer ?? roundedInteger(number) : left;
        const names: Record<string, string> = { '5h': 'five_hour', weekly: 'weekly', spend: 'spend' };
        const phrase = this.text(this.fmt.allowance === 'used' ? 'limit.used' : 'limit.remaining', { label: names[label] ? this.text('limit.' + names[label]) : label, value });
        return this.styled(phrase, this.palette.percentage, 'limits');
    }
    private renderType(item: string): RenderedItem | null {
        const { palette: p, data, fmt, env } = this;
        if (LIVE_ITEMS.has(item))
            return this.styled(live.metric(this.liveData(), item, fmt, env.language), p.percentage, 'activity');
        if (SESSION_ITEMS.has(item))
            return this.styled(metrics.sessionMetric(data.cost, item, fmt, env.language), p.percentage, 'usage');
        if (CACHE_ITEMS.has(item))
            return this.styled(metrics.cacheMetric(data.prompt_cache, item, this.now(), fmt, env.language), p.tokens, 'usage');
        if (SPEND_ITEMS.has(item))
            return this.styled(metrics.spendMetric(metrics.liveRateWindow(data, 'spend_limit', this.now()), item, fmt, env.language), p.percentage, 'limits');
        if (GIT_ITEMS.has(item)) {
            const result = this.gitData();
            return this.styled(git.component(result, item, env.language, env.compactStaged), result?.kind === 'error' ? p.git_error : p.branch, 'repo');
        }
        if (Object.hasOwn(RATE_LIMIT_ITEMS, item))
            return this.rateLimit(...RATE_LIMIT_ITEMS[item]!);
        if (Object.hasOwn(RESET_ITEMS, item)) {
            const [field, label] = RESET_ITEMS[item]!, window = metrics.liveRateWindow(data, field, this.now());
            const value = window ? preferences.resetTime(window.resets_at, this.now(), fmt, metrics.countdown, env.formatDate) : null;
            return this.styled(value ? this.text('reset', { label: this.text(label === '5h' ? 'limit.five_hour' : 'limit.weekly'), value }) : null, p.percentage, 'limits');
        }
        if (item === 'model' || item === 'model-with-effort') {
            const model = preferences.modelName(metrics.modelName(data), fmt);
            if (!model)
                return null;
            const effort = item === 'model-with-effort' ? sanitizePayloadText(deepGet(data, ['effort', 'level'])) : null;
            return this.styled(model + (effort ? ' ' + string(env.language.value('effort', effort)) : ''), p.model, 'model');
        }
        if (item === 'effort')
            return this.styled(env.language.value('effort', sanitizePayloadText(deepGet(data, ['effort', 'level']))) as string | null, p.model, 'model');
        if (item === 'current-dir') {
            const label = directoryLabel(this.liveDir, this.config.directory_style, deepGet(data, ['workspace', 'project_dir']), env);
            return label ? { text: p.directory + label + p.reset, group: 'location', prefer_slash_breaks: true } : null;
        }
        if (item === 'project-name') {
            const value = deepGet(data, ['workspace', 'project_dir']);
            if (typeof value !== 'string' || !value)
                return null;
            const name = sanitizePayloadText(env.basename(value));
            return this.styled(name ? this.text('project', { value: name }) : null, p.directory, 'location');
        }
        if (item === 'hostname')
            return this.hostname();
        if (item === 'git')
            return this.git();
        if (item === 'branch-diff') {
            const value = this.branchData().value;
            return this.styled(value === null ? this.text('diff.empty') : this.text('diff', value as Data), p.branch, 'repo');
        }
        if (item === 'context-remaining' || item === 'context-used') {
            const remaining = item === 'context-remaining';
            const value = metrics.contextPercentage(deepGet(data, ['context_window', remaining ? 'remaining_percentage' : 'used_percentage']));
            if (value === null) return null;
            const label = this.text(remaining ? 'context.remaining' : 'context.used', { percentage: roundedInteger(value) });
            return this.styled(label, p.percentage, 'context');
        }
        if (item === 'context-window-size') {
            const capacity = metrics.tokenCount(deepGet(data, ['context_window', 'context_window_size']));
            if (!capacity) return null;
            const value = preferences.number(capacity, fmt);
            return this.styled(value ? this.text('context.window', { value }) : null, p.size, 'context');
        }
        if (item === 'context-tokens')
            return this.styled(metrics.contextTokens(data.context_window, env.language, fmt), p.percentage, 'context');
        if (item === 'tokens') {
            const totals = this.totals();
            if (!totals)
                return null;
            let values: (string | null)[] = [totals.hit, totals.miss, totals.out];
            const counts = this.rawTotals();
            if (fmt.number_format !== 'legacy' && counts)
                values = [counts.hit, counts.miss, counts.out].map(value => preferences.number(value, fmt));
            const labels = ['hit', 'miss', 'out'];
            const parts = values.flatMap((value, i) => value === null ? [] : [p.tokens + this.text('tokens.' + labels[i], { value }) + p.reset]);
            return parts.length ? { text: parts.join(this.inner), group: 'usage' } : null;
        }
        if (item === 'input-tokens' || item === 'output-tokens') {
            const counts = this.rawTotals(), value = counts ? item === 'input-tokens' ? counts.input_tokens : counts.out : null;
            return metrics.tokenCount(value) === null ? null : this.styled(this.text(item === 'input-tokens' ? 'tokens.in' : 'tokens.out', { value: preferences.number(value, fmt, humanizeApiTokens) }), p.tokens, 'usage');
        }
        if (item === 'task-timer')
            return this.promptTimer();
        if (item === 'task-active-timer')
            return this.activeTimer();
        if (item === 'version')
            return typeof data.version === 'string' && data.version ? { text: p.model + 'v' + data.version + p.reset } : null;
        if (item === 'session') {
            const name = sanitizePayloadText(data.session_name), sid = sanitizePayloadText(data.session_id), value = name || (sid ? [...sid].slice(0, 8).join('') : null);
            return this.styled(value ? this.text('session', { value }) : null, p.model);
        }
        if (item === 'session-name') {
            const value = sanitizePayloadText(data.session_name);
            return this.styled(value ? this.text('session', { value }) : null, p.model);
        }
        if (item === 'session-id' || item === 'session-id-short') {
            let value = sanitizePayloadText(data.session_id);
            if (value && item === 'session-id-short')
                value = [...value].slice(0, 8).join('');
            return this.styled(value ? this.text('session.id', { value }) : null, p.model);
        }
        if (item === 'output-style') {
            const value = sanitizePayloadText(deepGet(data, ['output_style', 'name']));
            return this.styled(value ? this.text('style', { value }) : null, p.model);
        }
        if (item === 'cost') {
            const cost = data.cost;
            if (!object(cost))
                return null;
            const usd = numeric(cost.total_cost_usd);
            if (usd === null || !Number.isFinite(usd))
                return null;
            const parts = [p.percentage + this.text('cost.total', { value: preferences.money(usd, fmt) }) + p.reset], ms = numeric(cost.total_duration_ms);
            if (ms !== null && ms > 0) {
                const duration = formatDuration(ms / 1000);
                if (duration)
                    parts.push(p.percentage + duration + p.reset);
            }
            const valid = (v: unknown) => { const n = int(v); return n !== null && n >= 0n ? n : 0n; }, added = valid(cost.total_lines_added), removed = valid(cost.total_lines_removed);
            if (added || removed)
                parts.push(p.percentage + `+${added}/-${removed}` + p.reset);
            return { text: parts.join(this.inner) };
        }
        if (item === 'cache-miss-reason') return this.styled(cacheMissText(data.prompt_cache, env.language), p.tokens, 'usage');
        if (item === 'prompt-cache') {
            const cache = data.prompt_cache;
            if (!object(cache))
                return null;
            const parts: string[] = [], ratio = numeric(cache.hit_ratio);
            if (ratio !== null && Number.isFinite(ratio) && ratio >= 0 && ratio <= 1)
                parts.push(p.tokens + this.text('cache.ratio', { percentage: roundedInteger(ratio * 100) }) + p.reset);
            const written = preferences.number(cache.cache_write_tokens, fmt);
            if (written && written !== '0')
                parts.push(p.tokens + this.text('cache.write', { value: written }) + p.reset);
            return parts.length ? { text: parts.join(this.inner), group: 'usage' } : null;
        }
        if (item === 'fast-mode' || item === 'thinking')
            return truth(item === 'fast-mode' ? data.fast_mode : deepGet(data, ['thinking', 'enabled'])) ? this.styled(this.text(item === 'fast-mode' ? 'fast' : 'thinking'), p.model, 'model') : null;
        if (item === 'agent' || item === 'vim-mode') {
            const value = deepGet(data, item === 'agent' ? ['agent', 'name'] : ['vim', 'mode']);
            return typeof value === 'string' && value ? this.styled(item === 'agent' ? this.text('agent', { value }) : 'vim ' + value, p.timer) : null;
        }
        if (item === 'pr') {
            const pr = data.pr;
            if (!object(pr))
                return null;
            const value = pr.number;
            if (!(typeof value === 'string' && value || int(value) !== null))
                return null;
            let text = p.branch + (pr.kind === 'mr' ? 'MR !' : 'PR #') + string(value);
            if (typeof pr.review_state === 'string' && pr.review_state)
                text += this.inner + string(env.language.value('review', pr.review_state));
            return { text: text + p.reset, group: 'repo' };
        }
        if (item === 'worktree') {
            const evidence = worktreeEvidence(data), value = evidence.session_name ?? evidence.git_name;
            return value ? this.styled(this.text(evidence.session_name ? 'worktree' : 'git_worktree', { value }), p.branch) : null;
        }
        if (item === 'repo') {
            const repo = deepGet(data, ['workspace', 'repo']);
            return object(repo) && typeof repo.owner === 'string' && repo.owner && typeof repo.name === 'string' && repo.name ? this.styled(this.text('repo', { value: repo.owner + '/' + repo.name }), p.branch, 'repo') : null;
        }
        throw new Error('Unknown render item: ' + item);
    }
    render(id: string): RenderedItem | null {
        const [fmt, options] = preferences.optionsFor(this.config, id);
        this.fmt = fmt;
        const node = this.instances.get(id);
        if (node && (!node.enabled || node.type_id === 'spacer'))
            return null;
        const item = node?.type_id ?? id;
        if (item === 'text') {
            const text = literal(node!, this.config, 'main', this.env.trace ? () => this.env.trace!.mark('main',id,'truncated') : undefined);
            if(text) this.env.trace?.mark('main',id,'visible');
            return text ? { text, ...(foregroundPaint(options.foreground_gradient, this.config) ? { paint: foregroundPaint(options.foreground_gradient, this.config) } : {}) } : null;
        }
        let used: number | null = null;
        if (options.visibility !== 'always' || fmt.thresholds.enabled) {
            used = visibility.usedPercentage(this.data, item, Object.hasOwn(RATE_LIMIT_ITEMS, item) ? this.now() : 0);
            if (!visibility.visible(options, item, used, options.visibility === 'git-dirty' ? this.gitData() : null, options.visibility === 'nonzero' ? this.liveData()[item] : null)) {
                this.env.trace?.mark('main',id,'condition_hidden'); return null;
            }
        }
        const hasAutoIcon = options.icon === null && autoIcon('main', item, fmt.icons) !== null;
        const sourceNode = node && ['external-value','github-pr','github-ci'].includes(item) ? node : null;
        const view = sourceNode ? this.env.source?.(sourceNode, this.data) : undefined;
        const external = sourceNode ? externalPresentation(sourceNode, view, this.env, fmt, false) : null;
        const adaptive = options.presentation === 'adaptive' ? adaptiveIndicator(this.data, item, 'main', options, fmt, this.env.language, this.now(), false) : null;
        if (options.presentation === 'adaptive' && !adaptive) return null;
        const graphical = adaptive !== null || options.presentation === 'bar';
        const externalStyle = external ? this.palette[appearance.itemRole(item, 'main')]! : '';
        const rendered = graphical
            ? this.styled(adaptive?.text ?? indicator(this.data, item, 'main', options, fmt, this.env.language, this.now(), false), this.palette.percentage, BY_SCOPE.main.get(item)?.group)
            : external ? this.styled(external.text, externalStyle)
            : item === 'session-cost-rate' ? this.styled(metrics.costRate(this.data.cost, options.cost_rate_basis ?? 'session', fmt, this.env.language), this.palette.percentage, 'usage')
            : this.renderType(item);
        if (!rendered)
            return null;
        const style = (value: string, withAutoIcon = false) => {
            const trace = withAutoIcon ? undefined : this.env.trace;
            let text = preferences.threshold(value, used, fmt, this.config, this.palette.percentage, trace, id);
            if (!external && !graphical) text = preferences.decorate(text, item, 'main', fmt, options, this.env.language, undefined, withAutoIcon);
            if (this.config.theme !== 'classic' || this.config.separator_style === 'powerline' || options.foreground !== null || options.background !== null || options.foreground_gradient || options.background_gradient)
                text = appearance.apply(text, this.config, item, options, 'main', used, trace, id);
            return text;
        };
        const barText = (value: string) => this.palette.percentage + value + this.palette.reset;
        const iconAdaptive = hasAutoIcon && adaptive ? adaptiveIndicator(this.data, item, 'main', options, fmt, this.env.language, this.now()) : null;
        let iconValue: string | null = null;
        if (hasAutoIcon) {
            if (sourceNode) iconValue = externalStyle + externalPresentation(sourceNode, view, this.env, fmt).text + this.palette.reset;
            else if (graphical) {
                const iconBar = iconAdaptive?.text ?? indicator(this.data, item, 'main', options, fmt, this.env.language, this.now());
                if (iconBar) iconValue = barText(iconBar);
            }
            else iconValue = rendered.text;
        }
        const result: RenderedItem = { text: style(rendered.text), ...(iconValue === null ? {} : { iconText: style(iconValue, true), priority: options.priority }), ...(adaptive ? {
            adaptive: adaptive.adaptive.map((part, index) => {
                const iconPart = iconAdaptive?.adaptive[index];
                return {
                    stage: part.stage,
                    text: style(barText(part.text)),
                    ...(iconPart ? { iconText: style(barText(iconPart.text), true) } : {}),
                };
            }),
            onAdapt: this.env.trace?.adapt('main', id),
        } : {}) };
        if (options.max_width !== null) {
            if (adaptive) { bounded(result, options.max_width); if (!result.text) this.env.trace?.mark('main',id,'width_omitted'); }
            else {
                if (layout.displayWidth(result.text) > options.max_width) this.env.trace?.mark('main', id, 'truncated');
                result.text = layout.truncateStyled(result.text, options.max_width);
                limitIcon(result, options.max_width);
            }
        }
        const target = external?.target ?? (item === 'current-dir' ? fileLink(this.liveDir) : item === 'project-name' ? fileLink(deepGet(this.data, ['workspace','project_dir'])) : item === 'pr' ? safeLink(deepGet(this.data, ['pr','url'])) : null);
        result.text = layout.withLink(result.text, target, options.link, this.env.links);
        if (result.iconText) result.iconText = layout.withLink(result.iconText, target, options.link, this.env.links);
        if (result.text) this.env.trace?.mark('main', id, 'visible');
        const paint = foregroundPaint(options.foreground_gradient, this.config, appearance.riskColor(used, this.config));
        return { ...rendered, ...result, ...(paint ? { paint } : {}) };
    }
}
export type StateFactory = (data: unknown, config: DisplayDraft, palette: Palette, inner: string, env: RenderEnvironment) => RenderState;
interface MainSegment extends layout.LayoutSegment { iconParts?: readonly RenderedItem[] }
export function coalesce(items: readonly RenderedItem[], inner: string): MainSegment[] {
    const segments: MainSegment[] = [];
    let current: RenderedItem | null = null, parts: RenderedItem[] = [];
    const emit = () => {
        if (!current) return;
        const paint = segmentPaint(parts);
        segments.push({
            text: current.text,
            prefer_slash_breaks: current.prefer_slash_breaks,
            ...(paint ? { paint } : {}),
            ...(parts.some(part => part.iconText) ? { iconParts: parts } : {}),
        });
    };
    for (const item of items) {
        if (current !== null && sameSemanticGroup(current.group, item.group)) {
            current.text += inner + item.text; parts.push({ text: inner }, item);
        } else { emit(); current = { ...item }; parts = [item]; }
    }
    emit(); return segments;
}
const paintSegment = (segment: layout.LayoutSegment) => segment.paint?.(segment.text, 0) ?? segment.text;
function fitAutomaticIcons(row: readonly MainSegment[], columns: number, separator: string): readonly MainSegment[] {
    if (!row.some(segment => segment.iconParts)) return row;
    const parts: RenderedItem[] = [];
    const ranges = row.map((segment, index) => {
        if (index) parts.push({ text: separator });
        const start = parts.length;
        if (segment.iconParts) parts.push(...segment.iconParts);
        else parts.push({ text: segment.text });
        return { start, end: parts.length };
    });
    const joined = (values: readonly RenderedItem[]) => values.map(value => value.text).join('');
    const fitted = fitIcons(parts, columns, values => layout.displayWidth(joined(values)));
    if (fitted === parts) return row;
    return row.map((segment, index) => {
        if (!segment.iconParts) return segment;
        const { start, end } = ranges[index]!;
        const members = fitted.slice(start, end);
        return { text: joined(members), paint: segmentPaint(members) };
    });
}
export function configuredRows(
    data: unknown, config: DisplayDraft, width: number, env: RenderEnvironment,
    factory: StateFactory = (d, c, p, i, e) => new RenderState(d, c, p, i, e),
    colors = powerline.cursor('main', env.trace), includeAutoIcons = true,
): string[] {
    const usePowerline = config.separator_style === 'powerline';
    if (usePowerline && width < 1)
        return [];
    const fittingWidth = usePowerline ? width : Math.max(layout.MIN_CONTENT_WIDTH, width);
    const palette = paletteFor(config), rowSeparators = separators(config, palette), [outer, inner] = rowSeparators;
    const iconColumns = Math.min(width, env.mainIconColumns ?? width);
    const state = factory(data, config, palette, inner, env), rows: string[] = [];
    const render = (id: string) => {
        const value = state.render(id);
        if (includeAutoIcons || !value || (!value.iconText && !value.adaptive?.some(part => part.iconText))) return value;
        const base = { ...value };
        delete base.iconText;
        if (base.adaptive) base.adaptive = base.adaptive.map(({ stage, text }) => ({ stage, text }));
        return base;
    };
    const scope = () => config.scope_labels === 'always' || config.scope_labels === 'when-subagents' && state.scopeLabelEligible();
    let prefix: powerline.Block | null | undefined;
    const label = () => {
        if (rows.length) return undefined;
        if (prefix !== undefined) return prefix ?? undefined;
        prefix = null;
        if (!scope()) return undefined;
        const { text, foreground, background } = config.scope_label_style;
        const name = text ?? env.language.text('scope.main');
        if (!layout.displayWidth(name)) return undefined;
        const body = usePowerline ? name : palette.timer + name + palette.reset;
        const styled = usePowerline || foreground !== null
            ? appearance.apply(body, config, '', { ...DEFAULT_ITEM, foreground, background: usePowerline ? background : null })
            : body;
        prefix = { text: styled, sequence: false, background_override: usePowerline && background !== null };
        return prefix;
    };
    const nodes = new Map(config.instances.map(node => [node.id, node]));
    if(config.layout.alignments?.length) {
        const cache=new Map<string,RenderedItem|null>(), cached=Object.create(state) as RenderState;
        cached.render=id=>{if(!cache.has(id))cache.set(id,render(id));const value=cache.get(id)!;return value?{...value}:null;};
        const scopeLabel = label();
        const plain = { ...config, scope_labels: 'off' as const, layout: { ...config.layout, alignments: [] } };
        const unitConfig = { ...plain, powerline: { ...plain.powerline,
            color_mode: plain.powerline.color_mode === 'restart' ? 'continuous' as const : plain.powerline.color_mode } };
        return alignedRows(config,fittingWidth,rowSeparators,scopeLabel,colors,
            (ids, cursor, withIcons) => {
                const text = configuredRows(data, { ...unitConfig, layout: { ...unitConfig.layout, rows: [ids] } }, 10000, env, () => cached, cursor, includeAutoIcons && withIcons).join('');
                return {
                    text,
                    semanticGroup: ids.length === 1 ? cache.get(ids[0]!)?.group : undefined,
                    hasIcons: includeAutoIcons && ids.some(id => {
                        const item = cache.get(id);
                        return Boolean(item?.iconText || item?.adaptive?.some(part => part.iconText));
                    }),
                };
            },
            (ids, first, cursor) => configuredRows(data, { ...plain, scope_labels: first && scopeLabel ? 'always' : 'off',
                layout: { ...plain.layout, rows: [ids] } }, width, env, () => cached, cursor, includeAutoIcons),
            (ids,collapsed)=>ids.forEach(id=>env.trace?.alignment(id,collapsed)), iconColumns);
    }
    if (config.groups.length || config.instances.some(node => node.options.presentation === 'adaptive')) {
        for (const ids of config.layout.mode === 'auto' ? [config.instances.map(n => n.id)] : config.layout.rows) {
            const cells: Cell[] = ids.map(id => {
                const node = nodes.get(id)!, item = node.enabled ? render(id) : null;
                return {
                    id, text: item?.text ?? '', iconText: item?.iconText, semanticGroup: item?.group, paint: item?.paint,
                    adaptive: item?.adaptive, onAdapt: item?.onAdapt, priority: node.options.priority,
                    spacer: node.type_id === 'spacer' && node.enabled,
                };
            });
            rows.push(...groupedRows(cells, config.groups, config, 'main', width, rowSeparators, config.layout.mode === 'auto',
                env.trace?.fit('main'), colors, iconColumns, cells.some(c => c.text) ? label() : undefined));
        }
        return rows;
    }
    if (config.instances.some(node => node.enabled && node.type_id === 'spacer')) {
        for (const row of config.layout.rows) {
            const cells: Cell<RenderedItem>[] = [];
            for (const id of row) {
                const node = nodes.get(id)!;
                if (!node.enabled)
                    continue;
                if (node.type_id === 'spacer') {
                    env.trace?.mark('main',id,'spacer');
                    cells.push({ id, text: '', priority: 50, spacer: true });
                }
                else {
                    const item = render(id);
                    if (item?.text)
                        cells.push({ id, text: item.text, iconText: item.iconText, priority: node.options.priority, payload: item, paint: item.paint, adaptive: item.adaptive });
                }
            }
            if (!cells.some(c => c.text))
                continue;
            const value = fitRow(cells, fittingWidth, config, side => coalesce(side.map(c => ({ ...c.payload!, text: c.text })), inner)
                .map(paintSegment).join(outer), layout.displayWidth, env.trace?.fit('main'), colors, iconColumns, label(), outer);
            if (value)
                rows.push(value);
        }
        return rows;
    }
    if (usePowerline) {
        for (const ids of config.layout.mode === 'auto' ? [enabledIds(config)] : config.layout.rows) {
            const blocks: powerline.Block[] = [];
            for (const id of ids) {
                const rendered = render(id);
                if (rendered?.text)
                    blocks.push({ ...rendered, id, priority: preferences.optionsFor(config, id)[1].priority });
            }
            if (!blocks.length)
                continue;
            if (config.layout.mode === 'auto') {
                rows.push(...powerline.wrap(blocks, width, config, colors, iconColumns, label()));
                continue;
            }
            const row = powerline.fit(blocks, width, config, env.trace?.fit('main'), colors, iconColumns, label());
            if (row)
                rows.push(row);
        }
        return rows;
    }
    if (config.layout.mode === 'auto') {
        const rendered = enabledIds(config).map(render).filter((item): item is RenderedItem => item !== null && Boolean(item.text));
        const segments = coalesce(rendered, inner);
        const prefix = segments.length ? label() : undefined;
        let firstWidth = fittingWidth;
        if (prefix) {
            // Keep the first complete segment and its chosen icons with the label.
            const [first] = fitAutomaticIcons([segments[0]!], iconColumns, outer);
            const body = paintSegment(first!);
            const together = layout.withRowPrefix(body, prefix.text, outer, iconColumns);
            if (together !== body) {
                segments[0] = { text: together };
                firstWidth = iconColumns;
            }
        }
        return layout.layoutSegments(segments, width, outer, palette.reset, row => fitAutomaticIcons(row, iconColumns, outer), firstWidth);
    }
    width = fittingWidth;
    for (const row of config.layout.rows) {
        const selected: {
            id: string;
            item: RenderedItem;
        }[] = row.flatMap(id => { const item = render(id); return item?.text ? [{ id, item }] : []; });
        if (!selected.length)
            continue;
        const joined = (items: readonly RenderedItem[] = selected.map(v => v.item)) => coalesce(items, inner).map(paintSegment).join(outer);
        let text = joined();
        while (selected.length > 1 && layout.displayWidth(text) > width) {
            const priority = (i: number) => preferences.optionsFor(config, selected[i]!.id)[1].priority;
            let victim = 0;
            for (let i = 1; i < selected.length; i++)
                if (priority(i) <= priority(victim))
                    victim = i;
            env.trace?.mark('main', selected[victim]!.id, 'priority_omitted');
            selected.splice(victim, 1);
            text = joined();
        }
        if (layout.displayWidth(text) > width) {
            if (selected[0]?.id) env.trace?.mark('main', selected[0].id, 'truncated');
            if (selected[0]?.item.paint) {
                selected[0].item = { ...selected[0].item, text: layout.truncateStyled(selected[0].item.text, width) };
                text = joined();
            }
        } else if (selected.some(value => value.item.iconText)) {
            const original = selected.map(value => value.item);
            const fitted = fitIcons(original, iconColumns, items => layout.displayWidth(joined(items)));
            if (fitted !== original) text = joined(fitted);
        }
        const fitted = layout.ensureReset(layout.truncateStyled(text, width), palette.reset);
        rows.push(layout.withRowPrefix(fitted, label()?.text, outer, iconColumns));
    }
    return rows;
}
